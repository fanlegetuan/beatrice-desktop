/**
 * [INPUT]:  The address a Chromium browser on this computer listens on for the DevTools protocol.
 * [OUTPUT]: `openCdp`: one connection for the browser and all its pages, with calls, events and an end.
 * [POS]:    `src/agent/browser/`. Pages are attached "flat": their messages carry the id of their session.
 */
import websocket from "websocket";

export type CdpEvent = (method: string, params: Record<string, unknown>, sessionId: string | undefined) => void;

export interface Cdp {
  send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, sessionId?: string, timeoutMs?: number): Promise<T>;
  /** Returns how to stop listening. */
  on(listener: CdpEvent): () => void;
  readonly closed: boolean;
  onClose(run: () => void): void;
  close(): void;
}

export interface CdpSocket {
  write(text: string): Promise<void>;
  /** `null` at the end. */
  read(): Promise<string | Uint8Array | null>;
  close(): Promise<void>;
}

const CALL_MS = 30_000;
let connect: (url: string) => Promise<CdpSocket> = (url) => websocket.connect(url) as Promise<CdpSocket>;

export async function openCdp(url: string): Promise<Cdp> {
  const socket = await connect(url);
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (err: Error) => void }>();
  const listeners = new Set<CdpEvent>();
  const endings: Array<() => void> = [];
  let nextId = 1;
  let closed = false;

  const end = (): void => {
    if (closed) return;
    closed = true;
    for (const caller of waiting.values()) caller.reject(new Error("the browser has been closed"));
    waiting.clear();
    listeners.clear();
    for (const run of endings) run();
  };
  const take = (raw: string | Uint8Array): void => {
    let message: { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)) as typeof message;
    } catch {
      // Ignore malformed CDP JSON frame without terminating the active socket reader loop.
      return;
    }
    if (!message || typeof message !== "object") return;
    if (message.id !== undefined) {
      const caller = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) caller?.reject(new Error(message.error.message ?? "failed"));
      else caller?.resolve(message.result as never);
    } else if (message.method) {
      for (const listener of [...listeners]) listener(message.method, message.params ?? {}, message.sessionId);
    }
  };
  void (async () => {
    try {
      for (let raw = await socket.read(); raw !== null; raw = await socket.read()) take(raw);
    } catch {
      // The end is the same for whoever waits.
    }
    end();
  })();

  return {
    send(method, params = {}, sessionId, timeoutMs = CALL_MS) {
      if (closed) return Promise.reject(new Error("the browser has been closed"));
      return new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`timed out: ${method}`));
        }, timeoutMs);
        waiting.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
        });
        socket.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })).catch((err: unknown) => {
          waiting.get(id)?.reject(err instanceof Error ? err : new Error(String(err)));
          waiting.delete(id);
        });
      });
    },
    on(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get closed() {
      return closed;
    },
    onClose: (run) => void endings.push(run),
    close() {
      void socket.close().catch(() => {
        // Socket may already be closed during teardown.
      });
      end();
    },
  };
}
