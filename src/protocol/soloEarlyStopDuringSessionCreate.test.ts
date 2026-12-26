/**
 * [INPUT]: 现有 batch9TurnLifecycle 的模拟 RPC、模拟套接字和生产发送动作
 * [OUTPUT]: 对比建会话期间停止、立即续发和正常发送后的请求数
 * [POS]: 仅在测试副本 src/protocol 中运行。未接入真实引擎
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import { BeatriceStore } from "beatrice-native";
import { closeAllLiveAgents, setAgentConnectSocketForTesting } from "../agent/agentManager";
import type { connectNodeSocketWithRefresh } from "../agent/types";
import type { BeatriceSocketHandle } from "../transport/wsAdapter";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../state/app/coreSignals";
import {
  activeSessionId,
  activeWorkspaceId,
  connectionMode,
  credentials,
  isStreaming,
  messagesBySession,
  resetAccountScopedStores,
  sendSoloMessage,
  sessions,
  stopStreaming,
  workspaces,
} from "../state/appStore";
import {
  resetSoloInteractionState,
} from "../state/soloInteractionStore";
import {
  resetRemoteHistoryHydrationCache,
} from "../state/app/soloSessionHistory";
import type { AgentEngine, AwbSessionCredentials, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor<T>(fn: () => T, pred: (v: T) => boolean, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let val = fn();
  while (!pred(val) && Date.now() < deadline) {
    await sleep(10);
    val = fn();
  }
  return val;
}

function makeCreds(tag: string): AwbSessionCredentials {
  return {
    controlPlaneUrl: "https://cp.b9-sim.test",
    nodeId: `node-${tag}`,
    nodeUrl: "https://node.b9-sim.test",
    nodeAccessToken: `tok-${tag}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId: `usr-${tag}`,
    username: `user-${tag}`,
    displayName: `User ${tag}`,
  };
}

interface FakeSocketController {
  path: string;
  sentFrames: Record<string, unknown>[];
  emitFrame: (frame: unknown) => void;
  dropUnexpected: (reason?: string) => void;
  closed: boolean;
}

function createSimHarness(opts: {
  engine: AgentEngine;
  kind: "awb" | "ssh";
  tag: string;
  transcriptJsonl: () => string;
}) {
  const sockets: FakeSocketController[] = [];
  const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const serverSessionId = `srv-sess-${opts.tag}`;
  const resumeId = opts.engine === "claude-code" ? `sdk-res-${opts.tag}` : `thr-res-${opts.tag}`;
  let turnSeq = 0;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/rpc")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
      };
      const method = String(body.method ?? "");
      const params = (body.params ?? {}) as Record<string, unknown>;
      rpcCalls.push({ method, params });

      let result: unknown = {};
      if (method === "workspace_get") {
        result = { name: String(params.name ?? "ws"), path: `/srv/workspaces/${String(params.name ?? "ws")}` };
      } else if (method === "workspace_create") {
        result = { ok: true };
      } else if (method === "session_create") {
        result = { id: serverSessionId, workspace_name: String(params.workspace ?? "ws"), engine: opts.engine, resume_id: null };
      } else if (method === "session_get") {
        result = { id: serverSessionId, workspace_name: "proj-b9", engine: opts.engine, resume_id: resumeId };
      } else if (method === "session_set_resume" || method === "ssh_target_set") {
        result = { ok: true };
      } else if (method === "image_tool_probe") {
        result = { available: false };
      } else if (method === "transcript_list") {
        const path =
          opts.engine === "claude-code"
            ? `/home/awb/.claude/projects/proj/${resumeId}.jsonl`
            : `/home/awb/.codex/sessions/2026/12/18/rollout-${resumeId}.jsonl`;
        result = { files: [{ path, size: 1024, mtimeMs: Date.now() }] };
      } else if (method === "transcript_read") {
        const content = opts.transcriptJsonl();
        const bytes = new TextEncoder().encode(content).byteLength;
        const reqPath = String(params.path ?? "");
        result = {
          transcript: {
            path: reqPath,
            size: bytes,
            mtimeMs: Date.now(),
            offset: 0,
            nextOffset: bytes,
            eof: true,
            reset: false,
            content,
          },
        };
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const connectSocket: typeof connectNodeSocketWithRefresh = async (args) => {
    const sentFrames: Record<string, unknown>[] = [];
    const ctrl: FakeSocketController = {
      path: args.path,
      sentFrames,
      closed: false,
      emitFrame(frame: unknown) {
        if (ctrl.closed) return;
        args.onText?.(`${JSON.stringify(frame)}\n`);
      },
      dropUnexpected(reason = "network drop") {
        if (ctrl.closed) return;
        ctrl.closed = true;
        args.onClose?.(1006, reason);
      },
    };
    sockets.push(ctrl);

    const handle: BeatriceSocketHandle = {
      async sendText(raw: string) {
        if (ctrl.closed) throw new Error("socket closed");
        const frame = JSON.parse(raw.trim()) as Record<string, unknown>;
        sentFrames.push(frame);

        if (opts.engine === "claude-code") {
          const method = String(frame.method ?? "");
          const id = frame.id as number;
          if (method === "protocol/hello") {
            ctrl.emitFrame({ type: "response", id, result: { ok: true, protocolVersion: 6 } });
          } else if (method === "query/start") {
            ctrl.emitFrame({
              type: "response",
              id,
              result: { sessionId: serverSessionId, sdkSessionId: resumeId },
            });
          } else if (method === "query/send" || method === "query/interrupt" || method === "query/close") {
            ctrl.emitFrame({ type: "response", id, result: { ok: true } });
          }
        } else {
          const method = String(frame.method ?? "");
          const id = frame.id as number;
          if (method === "initialize") {
            ctrl.emitFrame({ id, result: { serverInfo: { name: "codex-sim" } } });
          } else if (method === "thread/start" || method === "thread/resume") {
            ctrl.emitFrame({ id, result: { thread: { id: resumeId } } });
          } else if (method === "turn/start") {
            const tid = `cx-turn-${++turnSeq}`;
            ctrl.emitFrame({ id, result: { turn: { id: tid } } });
            ctrl.emitFrame({ method: "turn/started", params: { threadId: resumeId, turnId: tid } });
          } else if (method === "turn/interrupt" || method === "turn/steer") {
            ctrl.emitFrame({ id, result: { ok: true } });
          }
        }
      },
      async close() {
        ctrl.closed = true;
      },
    };
    return handle;
  };

  return { sockets, rpcCalls, mockFetch, connectSocket, serverSessionId, resumeId };
}


for (const engine of ["claude-code","codex"] as const) {
  for (const kind of ["awb","ssh"] as const) {
    for (const action of ["normal","stop","follow"]) {
      test("建会话期间 "+engine+" "+kind+" "+action, async () => {
        const combo = {kind,engine};
        const origFetch = globalThis.fetch;
        const tag = engine+"-"+kind+"-"+action;
        const sim = createSimHarness({engine, kind, tag, transcriptJsonl:()=>""});
        const store1 = BeatriceStore.openPath(":memory:");
        let held=false;
        let release!:()=>void;
        const gate=new Promise<void>(r=>{release=r});
      try {
        globalThis.fetch = (async (input, init) => {
          if (JSON.parse(String(init?.body ?? "{}")).method === "session_create" && !held) {
            held = true;
            await gate;
            const id = JSON.parse(String(init?.body ?? "{}")).id;
            return new Response(JSON.stringify({jsonrpc:"2.0",id,result:{
              id:"delayed-session",workspace_name:"proj-b9",engine,resume_id:null
            }}),{status:200,headers:{"content-type":"application/json"}});

          }
          return sim.mockFetch(input,init);
        }) as typeof fetch;
        setAgentConnectSocketForTesting(sim.connectSocket);
        setNativeStoreForTesting(store1);
        await closeAllLiveAgents();
        resetAccountScopedStores();
        resetSoloInteractionState();
        resetRemoteHistoryHydrationCache();
        bumpAuthEpoch();

        const creds = makeCreds(tag);
        connectionMode.set("real");
        credentials.set(creds);

        const ws: SoloWorkspaceItem = {
          id: `ws-${tag}`,
          name: "proj-b9",
          rootUri: combo.kind === "ssh" ? "ssh://dev-host/srv/proj-b9" : "/workspace/proj-b9",
          kind: combo.kind,
          updatedAt: Date.now(),
        };
        const sessMain: SoloSessionItem = {
          id: `sess-main-${tag}`,
          workspaceId: ws.id,
          title: "New Session",
          engine: combo.engine,
          model: combo.engine === "claude-code" ? "claude-sonnet-4-6" : "gpt-5.4",
          permissionMode: "default",
          ephemeralDraft: true,
          updatedAt: Date.now(),
        };
        const sessOther: SoloSessionItem = {
          id: `sess-other-${tag}`,
          workspaceId: ws.id,
          title: "Other Session",
          engine: combo.engine,
          model: sessMain.model,
          permissionMode: "default",
          ephemeralDraft: false,
          updatedAt: Date.now() - 1000,
        };
        workspaces.set([ws]);
        activeWorkspaceId.set(ws.id);
        sessions.set([sessMain, sessOther]);
        messagesBySession.set({ [sessMain.id]: [], [sessOther.id]: [] });
        activeSessionId.set(sessMain.id);


        const first=sendSoloMessage("OLD_REQUEST");
        await waitFor(()=>held,Boolean);
        expect(held).toBe(true);
        expect(isStreaming()).toBe(true);
        expect(sim.sockets.length).toBe(0);
        if(action!=="normal"){
          stopStreaming();
          expect(isStreaming()).toBe(false);
        }
        if(action==="follow")await sendSoloMessage("NEW_REQUEST");
        const bound=()=>sessions().find(s=>s.id===sessMain.id)?.serverSessionId;
        const beforeRelease=bound();
        release();
        await first;
        await sleep(20);
        const sent=sim.sockets.flatMap(s=>s.sentFrames).filter(f=>f.method==="query/send"||f.method==="turn/start");
        const old=sent.filter(f=>JSON.stringify(f).includes("OLD_REQUEST")).length;
        const next=sent.filter(f=>JSON.stringify(f).includes("NEW_REQUEST")).length;
        console.log("EARLY="+JSON.stringify({engine,kind,action,old,next,beforeRelease,afterRelease:bound(),streaming:isStreaming(),sockets:sim.sockets.length}));
        if(action==="follow")expect(bound()).toBe(beforeRelease);
        expect(old).toBe(action==="normal"?1:0);
        expect(next).toBe(action==="follow"?1:0);
      } finally {
        release();
        globalThis.fetch = origFetch;
        setAgentConnectSocketForTesting(undefined);
        await closeAllLiveAgents();
        resetAccountScopedStores();
        resetSoloInteractionState();
        resetRemoteHistoryHydrationCache();
        setNativeStoreForTesting(null);

      }
      },15000);
    }
  }
}
