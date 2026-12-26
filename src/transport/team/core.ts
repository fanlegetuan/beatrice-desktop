import { recordRequest } from "../../utils/diagnostics";
import { assertSameAuthAccount, buildCpFetchTarget } from "../controlPlane";
import type { RefreshTokenFn } from "../nodeClient";
import type { AgentEngine, AwbSessionCredentials } from "../types";
import { serverFetch } from "../reachability";

export type TeamEventFrame =
  | { type: "connection"; state: "open" | "closed" }
  | { type: "reset" }
  | { type: string; space_id?: string; payload?: Record<string, unknown>; [key: string]: unknown };

const MAX_SSE_EVENT_CHARS = 64 * 1024 * 1024;
const TEAM_REQUEST_TIMEOUT_MS = 60_000;
/** Of an answer of many megabytes. */
const TEAM_BODY_TIMEOUT_MS = 180_000;

/**
 * Reads the event stream of `/team/v1/events` as it comes in. A picture an employee made comes as one event of several megabytes, in
 * hundreds of pieces: each is looked at once, and put together with the others only at the end of its line.
 */
export function createSseParser(onFrame: (frame: TeamEventFrame) => void): (chunk: string) => void {
  let line: string[] = [];
  let data: string[] = [];
  let size = 0;

  function endLine(): void {
    const text = (line.length === 1 ? line[0]! : line.join("")).replace(/\r$/, "");
    line = [];
    if (text.startsWith("data:")) data.push(text.slice(5).trimStart());
    if (text) return;
    const event = data;
    const whole = size <= MAX_SSE_EVENT_CHARS;
    data = [];
    size = 0;
    if (!event.length || !whole) return;
    try {
      onFrame(JSON.parse(event.join("\n")) as TeamEventFrame);
    } catch {
      // Ignore malformed SSE payload
    }
  }

  return (chunk) => {
    let from = 0;
    for (let at = chunk.indexOf("\n"); at >= 0; at = chunk.indexOf("\n", from)) {
      size += at - from;
      line.push(chunk.slice(from, at));
      from = at + 1;
      endLine();
    }
    size += chunk.length - from;
    // Too large a one is dropped; its number is missed then, and it is read from the server.
    if (size > MAX_SSE_EVENT_CHARS) line = ["-"];
    else if (from < chunk.length) line.push(chunk.slice(from));
  };
}

export function isTeamRequestCanceledError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; name?: string; status?: number };
  return e.code === "request_canceled" || e.status === 499 || e.name === "AbortError";
}

function makeCanceledTeamError(method: string, path: string): Error & { status: number; code: string } {
  const err = new Error(`Team request canceled: ${method} ${path}`) as Error & {
    status: number;
    code: string;
  };
  err.status = 499;
  err.code = "request_canceled";
  return err;
}

/** Coalesces concurrent identical GET requests (e.g. startup/space-switch overlap) to a single HTTP roundtrip. */
const inFlightTeamGetText = new Map<string, Promise<string>>();

async function teamRequestRawText(
  creds: AwbSessionCredentials,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  refreshToken?: RefreshTokenFn,
  reqOpts?: { signal?: AbortSignal },
): Promise<string> {
  if (reqOpts?.signal?.aborted) {
    throw makeCanceledTeamError(method, path);
  }
  const { url, extraHeaders } = buildCpFetchTarget(creds.controlPlaneUrl, path);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${creds.nodeAccessToken}`,
    ...extraHeaders,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timedOut = false;
  const externalSignal = reqOpts?.signal;
  const onExternalAbort = () => {
    controller?.abort();
  };
  if (externalSignal && controller) {
    if (externalSignal.aborted) {
      throw makeCanceledTeamError(method, path);
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timeoutId = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TEAM_REQUEST_TIMEOUT_MS)
    : null;
  const startedAt = Date.now();
  let res: Response;
  try {
    res = await serverFetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(controller ? { signal: controller.signal } : {}),
    });
    recordRequest("server", `${method} ${path}`, startedAt, res.status);
  } catch (err) {
    recordRequest("server", `${method} ${path}`, startedAt, "failed");
    if (externalSignal?.aborted) {
      throw makeCanceledTeamError(method, path);
    }
    if (timedOut || controller?.signal.aborted) {
      const timeoutErr = new Error(`Team request timed out: ${method} ${path}`) as Error & {
        status?: number;
        code?: string;
      };
      timeoutErr.status = 0;
      timeoutErr.code = "request_timeout";
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    if (externalSignal && controller) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
  if (externalSignal?.aborted) {
    throw makeCanceledTeamError(method, path);
  }
  if (res.status === 401 && refreshToken) {
    const next = assertSameAuthAccount(creds, await refreshToken(creds.nodeAccessToken));
    return teamRequestRawText(next, method, path, body, undefined, reqOpts);
  }
  // Someone waits for this answer, also when nothing more of it comes.
  let bodyTimedOut = false;
  if (externalSignal && controller) {
    if (externalSignal.aborted) {
      throw makeCanceledTeamError(method, path);
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const bodyTimer = controller
    ? setTimeout(() => {
        bodyTimedOut = true;
        controller.abort();
      }, TEAM_BODY_TIMEOUT_MS)
    : null;
  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    if (externalSignal?.aborted) {
      throw makeCanceledTeamError(method, path);
    }
    if (bodyTimedOut) {
      const timeoutErr = new Error(`Team response body timed out: ${method} ${path}`) as Error & {
        status?: number;
        code?: string;
      };
      timeoutErr.status = 0;
      timeoutErr.code = "request_timeout";
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (bodyTimer !== null) clearTimeout(bodyTimer);
    if (externalSignal && controller) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
  if (!res.ok) {
    let json: Record<string, unknown> | null = null;
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = null;
      }
    }
    const detailObj =
      json?.detail && typeof json.detail === "object" && !Array.isArray(json.detail)
        ? (json.detail as Record<string, unknown>)
        : null;
    const msg =
      (typeof detailObj?.error === "string" && detailObj.error) ||
      (typeof json?.error === "string" && json.error) ||
      (typeof json?.detail === "string" && json.detail) ||
      `Team HTTP ${res.status}`;
    const err = new Error(msg) as Error & {
      status?: number;
      code?: string;
      data?: Record<string, unknown>;
    };
    err.status = res.status;
    const code = detailObj?.code ?? json?.code;
    if (typeof code === "string") err.code = code;
    const innerData = detailObj?.data ?? json?.data;
    if (innerData && typeof innerData === "object" && !Array.isArray(innerData)) {
      err.data = innerData as Record<string, unknown>;
    } else if (detailObj || json) {
      err.data = detailObj ?? json ?? undefined;
    }
    throw err;
  }
  return text;
}

/**
 * Only coalesce strictly read-only telemetry endpoints that startup & space-switch
 * fanout fire simultaneously in parallel (`loadRealTeamDomain` + `loadTeamUsageAndActivity`).
 * Never coalesce mutable refreshes (`/messages`, `/issues`, `/chats`, `/inbox`), where a newer
 * refresh must always hit the wire and supersede any slower earlier request.
 */
function isCoalesceableReadOnlyTeamPath(path: string): boolean {
  const clean = path.split("?")[0] ?? path;
  return (
    clean.endsWith("/usage") ||
    clean.endsWith("/employees/run-counts") ||
    clean.endsWith("/employees/activity")
  );
}

export async function teamRequest<T>(
  creds: AwbSessionCredentials,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  refreshToken?: RefreshTokenFn,
  reqOpts?: { signal?: AbortSignal },
): Promise<T> {
  const canCoalesce =
    method === "GET" &&
    body === undefined &&
    !reqOpts?.signal &&
    isCoalesceableReadOnlyTeamPath(path);
  let text: string;
  if (canCoalesce) {
    const dedupeKey = `${creds.controlPlaneUrl.trim()}::${creds.username ?? ""}::${creds.nodeAccessToken.slice(-16)}::${path}`;
    let pending = inFlightTeamGetText.get(dedupeKey);
    if (!pending) {
      pending = teamRequestRawText(creds, method, path, undefined, refreshToken, undefined).finally(() => {
        if (inFlightTeamGetText.get(dedupeKey) === pending) {
          inFlightTeamGetText.delete(dedupeKey);
        }
      });
      inFlightTeamGetText.set(dedupeKey, pending);
    }
    text = await pending;
  } else {
    text = await teamRequestRawText(creds, method, path, body, refreshToken, reqOpts);
  }
  let json: Record<string, unknown> | null = null;
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
  }
  return unwrapTeamResult<T>(json);
}

/** Every Control Plane team route answers `{"result": ...}` (`team/core.py` `ok`). */
export function unwrapTeamResult<T>(json: unknown): T {
  return (json && typeof json === "object" && !Array.isArray(json) && "result" in json ? json.result : json) as T;
}

export function extractList<T>(raw: unknown, key: string): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === "object") {
    const val = (raw as Record<string, unknown>)[key];
    if (Array.isArray(val)) return val as T[];
  }
  return [];
}

export const TEAM_SSE_KEEPALIVE_TIMEOUT_MS = 45_000;

export function startTeamEventStream(
  getCreds: () => AwbSessionCredentials | null,
  refreshToken: RefreshTokenFn,
  onFrame: (frame: TeamEventFrame) => void,
  idleTimeoutMs = TEAM_SSE_KEEPALIVE_TIMEOUT_MS,
): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffResolve: (() => void) | null = null;
  let backoffMs = 500;
  let needsReset = false;

  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const clearBackoffTimer = () => {
    if (backoffTimer !== null) {
      clearTimeout(backoffTimer);
      backoffTimer = null;
    }
    if (backoffResolve) {
      const fn = backoffResolve;
      backoffResolve = null;
      fn();
    }
  };

  const armIdleTimer = (activeController: AbortController) => {
    clearIdleTimer();
    if (idleTimeoutMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      activeController.abort();
    }, idleTimeoutMs);
  };

  const connect = async () => {
    let consecutive401 = 0;
    let overrideCreds: AwbSessionCredentials | null = null;
    while (!stopped) {
      const creds = overrideCreds ?? getCreds();
      overrideCreds = null;
      if (!creds) return;
      const activeController = new AbortController();
      controller = activeController;
      try {
        const { url, extraHeaders } = buildCpFetchTarget(creds.controlPlaneUrl, "/team/v1/events");
        armIdleTimer(activeController);
        const res = await serverFetch(url, {
          method: "GET",
          headers: {
            Accept: "text/event-stream",
            Authorization: `Bearer ${creds.nodeAccessToken}`,
            ...extraHeaders,
          },
          signal: activeController.signal,
        });
        if (res.status === 401) {
          clearIdleTimer();
          consecutive401 += 1;
          const refreshed = assertSameAuthAccount(creds, await refreshToken(creds.nodeAccessToken));
          if (stopped) return;
          if (consecutive401 <= 1 && refreshed.nodeAccessToken !== creds.nodeAccessToken) {
            overrideCreds = refreshed;
            continue;
          }
          // Fall through to exponential backoff instead of tight-looping on persistent 401s.
          throw new Error("SSE HTTP 401 after token refresh");
        }
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }
        consecutive401 = 0;
        backoffMs = 500;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const read = createSseParser((frame) => {
          if (frame.type === "ready") {
            onFrame({ type: "connection", state: "open" });
            if (needsReset) {
              needsReset = false;
              onFrame({ type: "reset" });
            }
          } else {
            onFrame(frame);
          }
        });
        for (;;) {
          armIdleTimer(activeController);
          const { value, done } = await reader.read();
          if (done || stopped) break;
          armIdleTimer(activeController);
          read(decoder.decode(value, { stream: true }));
        }
      } catch {
        // Reconnect with exponential backoff below (including 45s keepalive timeout abort)
      } finally {
        clearIdleTimer();
      }
      if (stopped) break;
      needsReset = true;
      onFrame({ type: "connection", state: "closed" });
      await new Promise<void>((resolve) => {
        backoffResolve = resolve;
        const jitteredMs = Math.max(250, Math.round(backoffMs * (0.7 + Math.random() * 0.6)));
        backoffTimer = setTimeout(() => {
          backoffTimer = null;
          backoffResolve = null;
          resolve();
        }, jitteredMs);
      });
      backoffMs = Math.min(backoffMs * 2, 10_000);
    }
  };

  void connect();
  return () => {
    stopped = true;
    clearIdleTimer();
    clearBackoffTimer();
    controller?.abort();
  };
}

/** Control Plane `/team/v1/spaces/{id}/employees` uses `"claude" | "codex"` on the wire. */
export function toTeamEmployeeWireEngine(engine: AgentEngine): "claude" | "codex" {
  return engine === "codex" ? "codex" : "claude";
}

export function fromTeamEmployeeWireEngine(raw: unknown): AgentEngine {
  return raw === "codex" ? "codex" : "claude-code";
}
