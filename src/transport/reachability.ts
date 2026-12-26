/**
 * [INPUT]:  Every request to the server and the nodes, as it is answered or fails.
 * [OUTPUT]: `serverFetch`: `fetch` that notes both; `onServerReachable` hears when one of them is out of reach and when all are
 *           back; `knockAgain` tries those that were not there; `isUnreachableError`: whether an error means that there is no way to it.
 * [POS]:    `src/transport/`, a leaf. Upstream: `main/awb/reachability.ts`. Any answer, also 4xx and 5xx, says that the
 *           server is there. The connections of conversations have no part in it: they come and go and reconnect by themselves.
 */
import { reportSilentError } from "../utils/diagnostics";

/** A connection that was cut says nothing: a kept one the server just closed does so too, and the next request goes through. */
const NO_WAY = /ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ENETDOWN|EHOSTDOWN|ENOTFOUND|EAI_AGAIN|host not found|connection failed|connection refused|timeout: (?:resolve|connect)\b|failed to fetch/i;
/** The same of Windows, Linux and macOS by number: their texts are in the language of the system. */
const NO_WAY_NUMBERS = new Set([10050, 10051, 10060, 10061, 10064, 10065, 11001, 11002, 100, 101, 110, 111, 112, 113, 50, 51, 60, 61, 64, 65]);

export function isUnreachableError(err: unknown): boolean {
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  const text = `${typeof code === "string" ? code : ""} ${typeof message === "string" ? message : String(err ?? "")}`;
  const number = /\(os error (\d+)\)/.exec(text)?.[1];
  return NO_WAY.test(text) || (number !== undefined && NO_WAY_NUMBERS.has(Number(number)));
}

/** The server and a node may be on different machines: one that answers says nothing of the other. */
const outOfReach = new Map<string, { healthUrl: string; headers?: Record<string, string> }>();
export type ReachabilityReason = "response" | "reset";
const listeners = new Set<(reachable: boolean, reason: ReachabilityReason) => void>();

export const FILE_TRANSFER_TIMEOUT_MS = 120_000;
export const HEALTH_CHECK_TIMEOUT_MS = 10_000;

function readHeaderValue(headers: HeadersInit | undefined, targetName: string): string {
  if (!headers) return "";
  const lowerTarget = targetName.toLowerCase();
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    return (headers.get(targetName) ?? "").trim();
  }
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      if (k.toLowerCase() === lowerTarget) return String(v).trim();
    }
    return "";
  }
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (k.toLowerCase() === lowerTarget && typeof v === "string") return v.trim();
  }
  return "";
}

function endpointOf(
  url: string,
  init?: RequestInit,
): { key: string; healthUrl: string; headers?: Record<string, string> } | null {
  const origin = /^[a-z]+:\/\/[^/?#]+/i.exec(url)?.[0];
  if (origin) {
    return { key: origin, healthUrl: `${origin}/health` };
  }
  if (url === "/_cp" || url.startsWith("/_cp/") || url.startsWith("/_cp?")) {
    const target = readHeaderValue(init?.headers, "X-Target-Control-Plane");
    return {
      key: target ? `/_cp::${target}` : "/_cp",
      healthUrl: "/_cp/health",
      ...(target ? { headers: { "X-Target-Control-Plane": target } } : {}),
    };
  }
  if (url === "/_node" || url.startsWith("/_node/") || url.startsWith("/_node?")) {
    const target = readHeaderValue(init?.headers, "X-Target-Node");
    return {
      key: target ? `/_node::${target}` : "/_node",
      healthUrl: "/_node/health",
      ...(target ? { headers: { "X-Target-Node": target } } : {}),
    };
  }
  return null;
}

function note(url: string, init: RequestInit | undefined, reachable: boolean): void {
  const endpoint = endpointOf(url, init);
  if (!endpoint) return;
  const before = outOfReach.size;
  if (reachable) outOfReach.delete(endpoint.key);
  else outOfReach.set(endpoint.key, { healthUrl: endpoint.healthUrl, headers: endpoint.headers });
  if ((before === 0) === (outOfReach.size === 0)) return;
  for (const listener of listeners) listener(outOfReach.size === 0, "response");
}

/** Asks those out of reach once more; answers whether all are back. */
export async function knockAgain(): Promise<boolean> {
  await Promise.all(
    [...outOfReach.values()].map((target) =>
      withFetchTimeout(HEALTH_CHECK_TIMEOUT_MS, (signal) =>
        serverFetch(target.healthUrl, {
          ...(target.headers ? { headers: target.headers } : {}),
          ...(signal ? { signal } : {}),
        }),
      ).catch((err) => reportSilentError("transport.knockAgain", err)),
    ),
  );
  return outOfReach.size === 0;
}

/** Another account may have another server. */
export function forgetReachability(): void {
  const hadOutOfReach = outOfReach.size > 0;
  outOfReach.clear();
  if (!hadOutOfReach) return;
  for (const listener of listeners) listener(true, "reset");
}

/** Tells of changes only; answers how to stop. */
export function onServerReachable(listener: (reachable: boolean, reason: ReachabilityReason) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Wraps a `serverFetch` + response body read inside an `AbortController` timeout scope. */
export async function withFetchTimeout<T>(
  timeoutMs: number,
  run: (signal: AbortSignal | undefined) => Promise<T>,
): Promise<T> {
  if (typeof AbortController === "undefined" || timeoutMs <= 0) {
    return run(undefined);
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await run(controller.signal);
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error(`Request timed out after ${timeoutMs}ms`) as Error & { code?: string };
      timeoutErr.code = "request_timeout";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function serverFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    const response = await fetch(url, init);
    note(url, init, true);
    return response;
  } catch (err) {
    if (isUnreachableError(err)) note(url, init, false);
    throw err;
  }
}
