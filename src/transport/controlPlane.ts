import { platform } from "nsh";
import type { AwbSessionCredentials, AwbSignedOutReason } from "./types";
import { serverFetch } from "./reachability";

export class ControlPlaneError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code = "control_plane_error", status = 0) {
    super(message);
    this.name = "ControlPlaneError";
    this.code = code;
    this.status = status;
  }
}

const CONTROL_PLANE_TIMEOUT_MS = 30_000;

const IPV4_LOOPBACK_RE = /^127(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    lower === "localhost" ||
    lower === "::1" ||
    lower === "0.0.0.0" ||
    IPV4_LOOPBACK_RE.test(lower)
  );
}

export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw new ControlPlaneError("Invalid Control Plane URL", "invalid_url", 0);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ControlPlaneError("Invalid Control Plane URL", "invalid_url", 0);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ControlPlaneError("Invalid Control Plane URL scheme", "invalid_url", 0);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new ControlPlaneError("Control Plane URL must not include credentials, query, or fragment", "invalid_url", 0);
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

export function normalizeNodeUrl(raw: string, controlPlaneUrl?: string): string {
  const normalized = normalizeUrl(raw);
  if (controlPlaneUrl) {
    try {
      const cpParsed = new URL(controlPlaneUrl);
      const nodeParsed = new URL(normalized);
      if (cpParsed.protocol === "https:" && nodeParsed.protocol === "http:" && !isLoopbackHostname(nodeParsed.hostname)) {
        throw new ControlPlaneError(
          "Refusing insecure HTTP execution node URL from HTTPS Control Plane",
          "insecure_node_url",
          0,
        );
      }
    } catch (err) {
      if (err instanceof ControlPlaneError) throw err;
    }
  }
  return normalized;
}

export function assertSameAuthAccount(
  origin: AwbSessionCredentials,
  next: AwbSessionCredentials,
): AwbSessionCredentials {
  const norm = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  if (
    !next ||
    origin.userId !== next.userId ||
    norm(origin.controlPlaneUrl) !== norm(next.controlPlaneUrl) ||
    norm(origin.nodeUrl) !== norm(next.nodeUrl)
  ) {
    throw new ControlPlaneError(
      "Active account changed during token refresh; aborting request replay",
      "auth_account_mismatch",
      401,
    );
  }
  return next;
}

export function signedOutReasonForCode(code: string | undefined): AwbSignedOutReason {
  if (code === "auth_user_disabled") return "account-unavailable";
  if (code === "auth_session_revoked") return "session-revoked";
  return "expired";
}

function asObject(val: unknown, label: string): Record<string, unknown> {
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    throw new ControlPlaneError(`invalid control plane response: ${label}`, "bad_response");
  }
  return val as Record<string, unknown>;
}

function reqString(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  if (typeof val !== "string" || !val.trim()) {
    throw new ControlPlaneError(`invalid control plane response: ${key}`, "bad_response");
  }
  return val.trim();
}

function reqExpiry(obj: Record<string, unknown>, key: string): number {
  const val = obj[key];
  const parsed =
    typeof val === "number"
      ? val
      : typeof val === "string" && val.trim()
        ? Date.parse(val)
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ControlPlaneError(`invalid control plane response: ${key}`, "bad_response");
  }
  return parsed;
}

export function parseControlSession(raw: unknown, controlPlaneUrl: string): AwbSessionCredentials {
  const root = asObject(raw, "envelope");
  const result = asObject(root.result, "result");
  const user = asObject(result.user, "user");
  const node = asObject(result.node, "node");
  const normalizedCp = normalizeUrl(controlPlaneUrl);
  const normalizedNode = normalizeNodeUrl(reqString(node, "url"), normalizedCp);
  return {
    controlPlaneUrl: normalizedCp,
    userId: reqString(user, "id"),
    username: reqString(user, "username"),
    displayName: reqString(user, "display_name"),
    nodeId: reqString(node, "id"),
    nodeUrl: normalizedNode,
    nodeAccessToken: reqString(result, "node_token"),
    nodeExpiresAt: reqExpiry(result, "node_token_expires_at"),
  };
}

export function buildCpFetchTarget(
  controlPlaneUrl: string,
  path: string,
): { url: string; extraHeaders: Record<string, string> } {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (platform.os === "web") {
    return {
      url: `/_cp${normalizedPath}`,
      extraHeaders: { "X-Target-Control-Plane": controlPlaneUrl },
    };
  }
  return {
    url: `${controlPlaneUrl.replace(/\/+$/, "")}${normalizedPath}`,
    extraHeaders: {},
  };
}

async function controlJsonRequest(
  controlPlaneUrl: string,
  path: string,
  token: string | null,
  body: Record<string, unknown>,
): Promise<unknown> {
  const { url, extraHeaders } = buildCpFetchTarget(controlPlaneUrl, path);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...extraHeaders,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller
    ? setTimeout(() => {
        controller.abort();
      }, CONTROL_PLANE_TIMEOUT_MS)
    : null;
  let res: Response;
  let text: string;
  try {
    res = await serverFetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {}),
    });
    text = await res.text();
  } catch (err) {
    if (controller?.signal.aborted) {
      throw new ControlPlaneError("Control plane request timed out", "request_timeout", 0);
    }
    throw err;
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const detail = (json?.detail && typeof json.detail === "object"
      ? (json.detail as Record<string, unknown>)
      : json) as Record<string, unknown> | null;
    const code = typeof detail?.code === "string" ? detail.code : `http_${res.status}`;
    const msg =
      typeof detail?.error === "string"
        ? detail.error
        : typeof detail?.message === "string"
          ? detail.message
          : `Control plane HTTP ${res.status}`;
    throw new ControlPlaneError(msg, code, res.status);
  }
  return json;
}

export async function loginAwb(
  username: string,
  password: string,
  controlPlaneUrlRaw: string,
): Promise<AwbSessionCredentials> {
  const controlPlaneUrl = normalizeUrl(controlPlaneUrlRaw);
  const raw = await controlJsonRequest(controlPlaneUrl, "/auth/login", null, {
    username: username.trim(),
    password,
  });
  return parseControlSession(raw, controlPlaneUrl);
}

let refreshEpoch = 0;
let inflightRefresh: {
  epoch: number;
  token: string;
  userId: string;
  controlPlaneUrl: string;
  promise: Promise<AwbSessionCredentials>;
} | null = null;

/** Invalidates any in-flight token refresh so logout/account-switch can never be clobbered. */
export function invalidateInflightRefresh(): void {
  refreshEpoch += 1;
  inflightRefresh = null;
}

export async function refreshAwbSession(
  current: AwbSessionCredentials,
  onSave: (next: AwbSessionCredentials) => void,
  onExpired: (reason: AwbSignedOutReason) => void,
): Promise<AwbSessionCredentials> {
  const epoch = refreshEpoch;
  if (
    inflightRefresh &&
    inflightRefresh.epoch === epoch &&
    inflightRefresh.token === current.nodeAccessToken &&
    inflightRefresh.userId === current.userId &&
    inflightRefresh.controlPlaneUrl === current.controlPlaneUrl
  ) {
    return inflightRefresh.promise;
  }
  let promise!: Promise<AwbSessionCredentials>;
  promise = (async () => {
    try {
      const raw = await controlJsonRequest(
        current.controlPlaneUrl,
        "/auth/node-token",
        current.nodeAccessToken,
        {},
      );
      const next = parseControlSession(raw, current.controlPlaneUrl);
      if (epoch !== refreshEpoch) {
        throw new ControlPlaneError("Session changed during token refresh", "auth_session_changed", 401);
      }
      onSave(next);
      return next;
    } catch (err) {
      if (epoch === refreshEpoch && err instanceof ControlPlaneError && err.status === 401) {
        onExpired(signedOutReasonForCode(err.code));
      }
      throw err;
    } finally {
      if (inflightRefresh?.promise === promise) {
        inflightRefresh = null;
      }
    }
  })();
  inflightRefresh = {
    epoch,
    token: current.nodeAccessToken,
    userId: current.userId,
    controlPlaneUrl: current.controlPlaneUrl,
    promise,
  };
  return promise;
}

export async function logoutAwbSession(credentials: AwbSessionCredentials): Promise<void> {
  invalidateInflightRefresh();
  try {
    await controlJsonRequest(
      credentials.controlPlaneUrl,
      "/auth/logout",
      credentials.nodeAccessToken,
      {},
    );
  } catch {
    // Best-effort server revocation on sign out
  }
}
