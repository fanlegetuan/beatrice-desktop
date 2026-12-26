import { platform } from "nsh";
import { reportSilentError } from "../utils/diagnostics";
import websocket from "websocket";
import { Protocol, Utf8FrameDecoder } from "beatrice-native";
import { messageOf } from "../utils/errors";

export const BRIDGE_AUTH_SETTLE_MS = 100;
export const WS_CONNECT_TIMEOUT_MS = 20_000;

export interface BeatriceSocketHandle {
  sendText(data: string): Promise<void>;
  close(code?: number, reason?: string): Promise<void>;
}

export interface OpenBeatriceSocketOptions {
  nodeUrl: string;
  path: string;
  token: string;
  settleMs?: number;
  connectTimeoutMs?: number;
  onText?: (text: string, isBinary?: boolean) => void;
  onClose?: (code: number, reason: string) => void;
  onError?: (err: Error) => void;
}

export interface WebProxyOriginEnv {
  location?: { protocol?: string; host?: string } | null;
  parentLocation?: { protocol?: string; host?: string } | null;
  realmBase?: string | null;
  realmEntry?: string | null;
  moduleUrl?: string | null;
}

function originFromLocationLike(
  loc: { protocol?: string; host?: string } | null | undefined,
): { proto: "ws:" | "wss:"; host: string } | null {
  if (!loc) return null;
  const host = typeof loc.host === "string" ? loc.host.trim() : "";
  if (!host) return null;
  if (loc.protocol === "https:") return { proto: "wss:", host };
  if (loc.protocol === "http:") return { proto: "ws:", host };
  return null;
}

function originFromUrlString(raw: string | null | undefined): { proto: "ws:" | "wss:"; host: string } | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return originFromLocationLike(new URL(raw.trim()));
  } catch {
    // Malformed origin URL cannot be resolved.
    return null;
  }
}

/**
 * Resolves the browser origin hosting the Web app. NSH executes `app.*.js`
 * inside an isolated `about:blank` iframe realm (`__nsh_browser_realm`), so
 * `globalThis.location` is `about:blank` with an empty host; fall back to
 * `parent.location`, `__nsh_browser_realm.{base,entry}`, and `import.meta.url`
 * before defaulting to `127.0.0.1:8780`.
 */
export function resolveWebProxyOrigin(
  envOverride?: WebProxyOriginEnv,
): { proto: "ws:" | "wss:"; host: string } {
  if (envOverride) {
    return (
      originFromLocationLike(envOverride.location) ??
      originFromLocationLike(envOverride.parentLocation) ??
      originFromUrlString(envOverride.realmBase) ??
      originFromUrlString(envOverride.realmEntry) ??
      originFromUrlString(envOverride.moduleUrl) ??
      { proto: "ws:", host: "127.0.0.1:8780" }
    );
  }

  const g = globalThis as {
    location?: { protocol?: string; host?: string };
    parent?: { location?: { protocol?: string; host?: string } };
    __nsh_browser_realm?: { base?: string; entry?: string };
  };

  let parentLocation: { protocol?: string; host?: string } | null = null;
  try {
    parentLocation = g.parent?.location ?? null;
  } catch {
    parentLocation = null;
  }

  let moduleUrl: string | null = null;
  try {
    moduleUrl = import.meta.url;
  } catch {
    moduleUrl = null;
  }

  return (
    originFromLocationLike(g.location) ??
    originFromLocationLike(parentLocation) ??
    originFromUrlString(g.__nsh_browser_realm?.base) ??
    originFromUrlString(g.__nsh_browser_realm?.entry) ??
    originFromUrlString(moduleUrl) ??
    { proto: "ws:", host: "127.0.0.1:8780" }
  );
}

export function buildWebProxyWsUrl(
  nodeUrl: string,
  path: string,
  token: string,
  envOverride?: WebProxyOriginEnv,
): string {
  const { proto, host } = resolveWebProxyOrigin(envOverride);
  const sep = path.includes("?") ? "&" : "?";
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${proto}//${host}/_node${cleanPath}${sep}_node=${encodeURIComponent(nodeUrl)}&token=${encodeURIComponent(token)}`;
}

function toNodeWsUrl(nodeUrl: string, path: string): string {
  let parsed: URL;
  try {
    parsed = new URL(nodeUrl.trim());
  } catch {
    throw new Error(`Invalid node URL: ${nodeUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported node URL scheme: ${parsed.protocol}`);
  }
  const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
  const basePath = parsed.pathname.replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${wsProto}//${parsed.host}${basePath}${cleanPath}`;
}

export class UnauthorizedNodeSocketError extends Error {
  constructor(message = "node_unauthorized") {
    super(message);
    this.name = "UnauthorizedNodeSocketError";
  }
}

export type BeatriceSocketOpener = (
  opts: OpenBeatriceSocketOptions,
) => Promise<BeatriceSocketHandle>;

let testSocketOpenerOverride: BeatriceSocketOpener | null = null;

/** Test-only override for `openBeatriceSocket` to simulate Execution Node WS frames deterministically. */
export function setBeatriceSocketOpenerForTesting(opener: BeatriceSocketOpener | null): void {
  testSocketOpenerOverride = opener;
}

/** Fast JS pre-filter so 99.99% of normal WS frames skip crossing into Rust FFI. */
function isUnauthorizedWsFrame(text: string): boolean {
  if (text.length < 16) return false;
  const first = text.charCodeAt(0);
  if (first !== 123 /* '{' */ && first !== 32 && first !== 9 && first !== 10 && first !== 13) {
    return false;
  }
  if (!text.includes("auth_required") && !text.includes("unauthorized")) {
    return false;
  }
  return Protocol.isUnauthorizedWsPayload(text);
}

/**
 * Opens a WebSocket to an Execution Node endpoint with Bearer auth and a 100ms
 * post-open auth-settle window (detecting post-accept 4401 / auth_required kicks).
 */
export async function openBeatriceSocket(
  opts: OpenBeatriceSocketOptions,
): Promise<BeatriceSocketHandle> {
  if (testSocketOpenerOverride) {
    return testSocketOpenerOverride(opts);
  }
  const settleMs = opts.settleMs ?? BRIDGE_AUTH_SETTLE_MS;
  const connectTimeoutMs = opts.connectTimeoutMs ?? WS_CONNECT_TIMEOUT_MS;
  const decoder = new Utf8FrameDecoder();

  if (platform.os === "web") {
    const url = buildWebProxyWsUrl(opts.nodeUrl, opts.path, opts.token);
    const endpointLabel = opts.path.split("?")[0] || opts.path;
    let safeNodeOrigin = opts.nodeUrl;
    try {
      safeNodeOrigin = new URL(opts.nodeUrl).origin;
    } catch {
      // Keep nodeUrl fallback if non-standard
    }
    let targetHint = `${endpointLabel} -> ${safeNodeOrigin}`;
    try {
      const parsed = new URL(url);
      targetHint = `${parsed.protocol}//${parsed.host}${parsed.pathname} -> ${safeNodeOrigin}`;
    } catch {
      // Fallback already formatted cleanly
    }

    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let rejectedOpen = false;
      let sawError = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let errorTimer: ReturnType<typeof setTimeout> | undefined;
      let connectTimer: ReturnType<typeof setTimeout> | undefined;
      const cleanupHandshake = () => {
        if (timer !== undefined) clearTimeout(timer);
        if (errorTimer !== undefined) clearTimeout(errorTimer);
        if (connectTimer !== undefined) clearTimeout(connectTimer);
      };
      if (connectTimeoutMs > 0) {
        connectTimer = setTimeout(() => {
          if (!settled) {
            settled = true;
            rejectedOpen = true;
            cleanupHandshake();
            try {
              ws.close();
            } catch {
              // Ignore close error on timed-out handshake
            }
            reject(new Error(`WebSocket connect timeout [${targetHint}]`));
          }
        }, connectTimeoutMs);
      }
      ws.addEventListener("open", () => {
        if (connectTimer !== undefined) {
          clearTimeout(connectTimer);
          connectTimer = undefined;
        }
        timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            cleanupHandshake();
            resolve();
          }
        }, settleMs);
      });
      ws.addEventListener("message", (rawEv) => {
        if (rejectedOpen) return;
        const ev = rawEv as unknown as { data?: unknown };
        if (typeof ev.data === "string" && isUnauthorizedWsFrame(ev.data)) {
          if (!settled) {
            settled = true;
            rejectedOpen = true;
            cleanupHandshake();
            ws.close();
            reject(new UnauthorizedNodeSocketError(ev.data));
          } else {
            ws.close(4401, "unauthorized");
            opts.onError?.(new UnauthorizedNodeSocketError(ev.data));
          }
          return;
        }
        if (typeof ev.data === "string") {
          opts.onText?.(ev.data, false);
        } else if (ev.data instanceof ArrayBuffer) {
          const text = decoder.push(new Uint8Array(ev.data));
          if (text) opts.onText?.(text, true);
        }
      });
      ws.addEventListener("close", (rawEv) => {
        if (rejectedOpen) return;
        const ev = rawEv as unknown as { code?: number; reason?: string };
        const code = ev.code ?? 1006;
        const reason = ev.reason ?? "";
        if (!settled) {
          settled = true;
          rejectedOpen = true;
          cleanupHandshake();
          if (code === 4401) {
            reject(new UnauthorizedNodeSocketError(reason || "close 4401"));
          } else {
            reject(
              new Error(
                `WebSocket closed (${code}): ${reason || (sawError ? "connection error" : "closed")} [${targetHint}]`,
              ),
            );
          }
          return;
        }
        const tail = decoder.flush();
        if (tail) opts.onText?.(tail, true);
        opts.onClose?.(code, reason);
      });
      ws.addEventListener("error", () => {
        if (rejectedOpen) return;
        if (!settled) {
          sawError = true;
          if (errorTimer === undefined) {
            errorTimer = setTimeout(() => {
              if (!settled) {
                settled = true;
                rejectedOpen = true;
                cleanupHandshake();
                try {
                  ws.close();
                } catch {
                  // Ignore close error on failed handshake
                }
                reject(new Error(`WebSocket connection error [${targetHint}]`));
              }
            }, 150);
          }
          return;
        }
        // `close` follows and says it.
      });
    });

    return {
      async sendText(data: string) {
        ws.send(data);
      },
      async close(code = 1000, reason = "") {
        ws.close(code, reason);
      },
    };
  }

  // Native desktop host: direct connection using NSH's built-in websocket module with Bearer header
  const wsUrl = toNodeWsUrl(opts.nodeUrl, opts.path);
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let connectTimedOut = false;
  const connectPromise = websocket.connect(wsUrl, {
    headers: { Authorization: `Bearer ${opts.token}` },
  });
  void connectPromise.then(
    (lateConn) => {
      if (connectTimedOut) {
        void lateConn.close().catch((err) => reportSilentError("transport.wsAdapter.lateClose", err));
      }
    },
    () => {
      // Rejection is surfaced by awaiting connectPromise below unless timeout already rejected.
    },
  );
  const conn =
    connectTimeoutMs > 0
      ? await Promise.race([
          connectPromise,
          new Promise<never>((_, reject) => {
            connectTimer = setTimeout(() => {
              connectTimedOut = true;
              const label = opts.path.split("?")[0] || opts.path;
              reject(new Error(`WebSocket connect timeout [${label}]`));
            }, connectTimeoutMs);
          }),
        ]).finally(() => {
          if (connectTimer !== undefined) clearTimeout(connectTimer);
        })
      : await connectPromise;

  const bufferedInitial: Array<{ text: string; isBinary: boolean }> = [];
  let closed = false;
  let settleExpired = false;
  let pendingRead: Promise<string | Uint8Array | null> | null = conn.read();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const firstFrame = await Promise.race([
    (async () => {
      const readPromise = pendingRead!;
      const msg = await readPromise;
      if (settleExpired) {
        return "settled" as const;
      }
      if (pendingRead === readPromise) pendingRead = null;
      if (msg === null) {
        const code = conn.closeCode ?? 1006;
        if (code === 4401) {
          throw new UnauthorizedNodeSocketError(conn.closeReason || "close 4401");
        }
        throw new Error(`WebSocket closed (${code})`);
      }
      const isBinary = typeof msg !== "string";
      const text = isBinary ? decoder.push(msg) : msg;
      if (!isBinary && isUnauthorizedWsFrame(text)) {
        await conn.close().catch((err) => reportSilentError("transport.wsAdapter", err));
        throw new UnauthorizedNodeSocketError(text);
      }
      if (text) bufferedInitial.push({ text, isBinary });
      return "frame" as const;
    })(),
    new Promise<"settled">((resolve) => {
      settleTimer = setTimeout(() => {
        settleExpired = true;
        resolve("settled");
      }, settleMs);
    }),
  ]).finally(() => {
    if (settleTimer !== undefined) clearTimeout(settleTimer);
  });

  if (firstFrame === "frame") {
    for (const chunk of bufferedInitial) opts.onText?.(chunk.text, chunk.isBinary);
  }

  void (async () => {
    try {
      while (!closed) {
        const nextPromise = pendingRead ?? conn.read();
        pendingRead = null;
        const next = await nextPromise;
        if (next === null) {
          const tail = decoder.flush();
          if (tail) opts.onText?.(tail, true);
          opts.onClose?.(conn.closeCode ?? 1000, conn.closeReason ?? "");
          break;
        }
        const isBinary = typeof next !== "string";
        const text = isBinary ? decoder.push(next) : next;
        if (!isBinary && isUnauthorizedWsFrame(text)) {
          closed = true;
          await conn.close().catch((err) => reportSilentError("transport.wsAdapter", err));
          opts.onError?.(new UnauthorizedNodeSocketError(text));
          opts.onClose?.(4401, text);
          break;
        }
        if (text) opts.onText?.(text, isBinary);
      }
    } catch (err) {
      // A connection that breaks fails its read instead of closing. For whoever uses it both are the end of it,
      // and what lets a conversation reconnect.
      if (!closed) opts.onClose?.(conn.closeCode ?? 1006, messageOf(err));
    }
  })();

  return {
    async sendText(data: string) {
      await conn.write(data);
    },
    async close(code = 1000, reason = "") {
      closed = true;
      await conn.close(code, reason);
    },
  };
}
