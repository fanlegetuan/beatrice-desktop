/**
 * [INPUT]:  A Codex conversation. Its agent does not run where the questions to this computer are passed on.
 * [OUTPUT]: `openCallbackBridge`: a connection only for those questions, which comes back by itself, and the environment
 *           the programs on the server need to find it.
 * [POS]:    `src/agent/desktop/`. Claude needs none: its own connection carries them. Upstream: `awb/ccBridge.ts`
 *           (`openAwbCcCallbackBridge`).
 */
import { reportSilentError } from "../../utils/diagnostics";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import type { AwbSessionCredentials } from "../../transport/types";
import type { BeatriceSocketHandle } from "../../transport/wsAdapter";
import { NdjsonParser, connectNodeSocketWithRefresh } from "../types";
import type { DesktopSession } from "./desktopSession";

const PROTOCOL_VERSION = 6;
const RPC_TIMEOUT_MS = 20_000;
const MAX_RETRY_MS = 15_000;

export interface CallbackBridge {
  env: Record<string, string>;
  close(): void;
}

export async function openCallbackBridge(opts: {
  creds: AwbSessionCredentials;
  getCreds?: () => AwbSessionCredentials | null;
  refreshToken?: RefreshTokenFn;
  serverSessionId: string;
  desktop: DesktopSession;
  connectSocket?: typeof connectNodeSocketWithRefresh;
  retryMs?: number;
}): Promise<CallbackBridge> {
  let closed = false;
  let socket: BeatriceSocketHandle | null = null;
  let liveCreds = opts.creds;

  const isTerminalCallbackError = (err: unknown): boolean => {
    const obj = (err && typeof err === "object" ? err : {}) as { status?: number; code?: string; name?: string; message?: string };
    const status = typeof obj.status === "number" ? obj.status : 0;
    if (status === 401 || status === 403 || status === 404 || (status >= 400 && status < 500 && status !== 408 && status !== 429)) {
      return true;
    }
    if (obj.name === "UnauthorizedNodeSocketError") return true;
    const code = typeof obj.code === "string" ? obj.code.toLowerCase() : "";
    if (code === "not_signed_in" || code === "auth_session_changed" || code === "session_not_found" || code === "unauthorized") {
      return true;
    }
    const msg = typeof obj.message === "string" ? obj.message : String(err ?? "");
    return /session_not_found|not signed in|session changed during token refresh|does not pass questions on to this client/i.test(msg);
  };

  /** Connects, says who asks and takes over the questions of the conversation. */
  async function attach(): Promise<Record<string, string>> {
    const parser = new NdjsonParser();
    const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void }>();
    let own: BeatriceSocketHandle | null = null;
    let nextId = 1;
    let attached = false;
    const send = (frame: unknown) => own!.sendText(`${JSON.stringify(frame)}\n`);
    const ask = (method: string, params: unknown) =>
      new Promise<unknown>((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => waiting.get(id)?.reject(new Error(`timed out: ${method}`)), RPC_TIMEOUT_MS);
        const settle = <T,>(use: (value: T) => void) => (value: T) => {
          clearTimeout(timer);
          waiting.delete(id);
          use(value);
        };
        waiting.set(id, { resolve: settle(resolve), reject: settle(reject) });
        send({ type: "request", id, method, params }).catch((err: unknown) => waiting.get(id)?.reject(err instanceof Error ? err : new Error(String(err))));
      });
    const take = (frame: unknown): void => {
      const message = frame as { type?: string; id?: unknown; method?: string; params?: unknown; result?: unknown; error?: { message?: string; code?: string } };
      if (message?.type === "response" && typeof message.id === "number") {
        const caller = waiting.get(message.id);
        if (message.error) caller?.reject(new Error(message.error.message ?? message.error.code ?? "failed"));
        else caller?.resolve(message.result);
        return;
      }
      if (message?.type !== "request" || typeof message.method !== "string") return;
      const { id, method } = message;
      const answer = opts.desktop.answer(method, (message.params ?? {}) as Record<string, unknown>);
      if (!answer) {
        send({ type: "response", id, error: { code: "UNKNOWN_METHOD", message: `unsupported method: ${method}` } }).catch(
          (err) => reportSilentError("agent.callbackBridge.unknownMethod", err),
        );
        return;
      }
      void answer.then((result) => send({ type: "response", id, result })).catch((err) => reportSilentError("agent.callbackBridge.answer", err));
    };
    const currentCreds = opts.getCreds?.() ?? liveCreds;
    own = await (opts.connectSocket ?? connectNodeSocketWithRefresh)({
      creds: currentCreds,
      getCreds: opts.getCreds,
      onCredsRefreshed: (next) => {
        liveCreds = next;
      },
      path: "/cc-mgr?role=callback",
      refreshToken: opts.refreshToken,
      onText: (chunk) => parser.push(chunk).forEach(take),
      onClose: () => {
        for (const caller of [...waiting.values()]) caller.reject(new Error("connection closed"));
        if (attached && !closed) void comeBack();
      },
      onError: () => {},
    });
    try {
      await ask("protocol/hello", { protocolVersion: PROTOCOL_VERSION, clientId: "beatrice-nsh" });
      const { env } = ((await ask("callback/attach", { sessionId: opts.serverSessionId })) ?? {}) as { env?: Record<string, string> };
      if (typeof env?.CC_MGR_SOCK !== "string") throw new Error("the server does not pass questions on to this client");
      if (closed) throw new Error("closed");
      attached = true;
      socket = own;
      return env;
    } catch (err) {
      await own.close().catch(() => {
        // Best-effort cleanup of failed callback socket before rethrowing.
      });
      throw err;
    }
  }

  /** A restart of the node takes minutes; without this connection the conversation loses the tools for good. */
  async function comeBack(): Promise<void> {
    for (let wait = opts.retryMs ?? 1_000; !closed; wait = Math.min(wait * 2, MAX_RETRY_MS)) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (closed) return;
      try {
        await attach();
        return;
      } catch (err) {
        reportSilentError("agent.callbackBridge", err);
        if (isTerminalCallbackError(err)) {
          closed = true;
          return;
        }
      }
    }
  }

  const env = await attach();
  return {
    env,
    close() {
      closed = true;
      void socket?.close().catch(() => {
        // Socket may already be closed during teardown.
      });
    },
  };
}
