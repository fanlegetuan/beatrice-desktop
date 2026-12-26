/**
 * A node with Claude on it, as far as this client can tell: it answers what the client asks, says what the test wants
 * said, and calls the tools of this computer like the program on the server does.
 */
import { closeAllLiveAgents, setAgentConnectSocketForTesting } from "../../agent/agentManager";
import type { connectNodeSocketWithRefresh } from "../../agent/types";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../../state/app/coreSignals";
import { activeSessionId, activeWorkspaceId, capabilitiesByEngine, connectionMode, credentials, messagesBySession, resetAccountScopedStores, sessions, workspaces } from "../../state/appStore";
import { resetSoloInteractionState } from "../../state/soloInteractionStore";
import type { AwbSessionCredentials, ServerModelInfo, SoloSessionItem } from "../../transport/types";
import { setModelCatalog } from "../../state/modelCatalogStore";

type Frame = Record<string, unknown>;

export interface FakeAgent {
  /** Of the server. */
  sessionId: string;
  start: Frame;
  /** What it was told, turn by turn. */
  heard: string[];
  interrupted: number;
  closed: boolean;
  say(text: string): void;
  finish(): void;
  fail(message: string): void;
  tools(set: string): Promise<Array<{ name: string }>>;
  call(set: string, tool: string, input?: Frame): Promise<{ ok: boolean; [field: string]: unknown }>;
  submitFeedback(input: Frame): Promise<Frame>;
}

export const wait = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const model = (id: string, engine: "claude-code" | "codex"): ServerModelInfo => ({ id, label: id, engine, effortLevels: ["low", "high"], defaultEffort: "high" });

const UNCHANGED_FOLDER = {
  ...{ dirty: false, total_files: 0, staged_files: 0, unstaged_files: 0, untracked_files: 0, disabled_reason: null, sensitive_files_omitted: 0 },
  ...{ diffs: { staged: [], unstaged: [] }, capped: { staged: null, unstaged: null }, branch: null, head_oid: "abc", branch_name: "main" },
};

export async function withClaudeNode(run: (node: { agents: FakeAgent[]; rpc: Array<{ method: string; params: Frame }>; lead: SoloSessionItem }) => Promise<void>): Promise<void> {
  const agents: FakeAgent[] = [];
  const rpc: Array<{ method: string; params: Frame }> = [];
  let made = 0;
  let asked = 0;

  const connect = (async (opts: { onText: (text: string) => void }) => {
    const waiting = new Map<unknown, (result: Frame) => void>();
    const emit = (frame: Frame) => opts.onText(`${JSON.stringify(frame)}\n`);
    const event = (message: Frame) => emit({ type: "notification", method: "query/event", params: { message } });
    const ask = (params: Frame, method = "mcpProxy/call") =>
      new Promise<Frame>((resolve) => {
        const id = `ask-${(asked += 1)}`;
        waiting.set(id, resolve);
        emit({ type: "request", id, method, params: { sessionId: agent.sessionId, ...params } });
      });
    const agent: FakeAgent = {
      sessionId: "",
      start: {},
      heard: [],
      interrupted: 0,
      closed: false,
      say: (text) => event({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } }),
      finish: () => event({ type: "result", is_error: false, usage: { input_tokens: 1, output_tokens: 1 } }),
      fail: (message) => event({ type: "result", is_error: true, result: message, subtype: "error" }),
      tools: async (server) => ((await ask({ server, op: "listTools" })).payload as { tools?: Array<{ name: string }> } | undefined)?.tools ?? [],
      async call(server, name, input = {}) {
        const answer = await ask({ server, op: "callTool", params: { name, arguments: input } });
        if (answer.ok !== true) throw new Error(JSON.stringify(answer));
        return JSON.parse((answer.payload as { content: Array<{ text: string }> }).content[0]!.text) as { ok: boolean };
      },
      submitFeedback: (input) => ask(input, "issue/submit"),
    };
    return {
      sendText: async (raw: string) => {
        const frame = JSON.parse(raw) as { type: string; id: unknown; method?: string; params?: Frame; result?: Frame };
        if (frame.type === "response") return waiting.get(frame.id)?.(frame.result ?? {});
        const params = frame.params ?? {};
        let result: Frame = {};
        if (frame.method === "query/start") {
          Object.assign(agent, { sessionId: String(params.sessionId), start: params });
          agents.push(agent);
          result = { sessionId: params.sessionId, sdkSessionId: `sdk-${String(params.sessionId)}` };
        } else if (frame.method === "query/send") {
          agent.heard.push(((params.message as Frame).message as { content: string }).content);
        } else if (frame.method === "query/interrupt") {
          agent.interrupted += 1;
        }
        emit({ type: "response", id: frame.id, result });
      },
      close: async () => {
        agent.closed = true;
      },
    };
  }) as unknown as typeof connectNodeSocketWithRefresh;

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { id?: number; method?: string; params?: Frame };
    const method = String(body.method ?? "");
    const params = body.params ?? {};
    rpc.push({ method, params });
    const result =
      method === "workspace_get"
        ? { name: params.name, path: `/srv/${String(params.name)}` }
        : method === "session_create"
          ? { id: `srv-${(made += 1)}`, workspace_name: params.workspace, engine: "claude", resume_id: null }
          : method === "session_get"
            ? { id: params.id ?? params.session_id, workspace_name: "proj", engine: "claude", resume_id: null }
            : method === "worktree_create"
              ? { branch: `beatrice/${String(params.name)}`, rel: `.beatrice-worktrees/${String(params.name)}` }
              : method === "issue_create"
                ? { number: 7, url: "https://git/7", title: params.title, type: params.type, state: "open" }
                : method === "review_evidence"
                  ? UNCHANGED_FOLDER
                  : method === "session_interrupted_resume_candidates"
                    ? { session_ids: (params.session_ids as string[]).filter((id) => !id.endsWith("refused")) }
                  : method === "model_oneshot"
                    ? { text: "Add tests." }
                    : {};
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  const reset = async () => {
    await closeAllLiveAgents();
    resetAccountScopedStores();
    resetSoloInteractionState();
    bumpAuthEpoch();
  };
  try {
    setAgentConnectSocketForTesting(connect);
    await reset();
    connectionMode.set("real");
    credentials.set({ controlPlaneUrl: "https://cp.test", nodeId: "n", nodeUrl: "https://node.test", nodeAccessToken: "t", nodeExpiresAt: Date.now() + 3_600_000, userId: "u", username: "u", displayName: "U" } as AwbSessionCredentials);
    const capabilities = capabilitiesByEngine();
    setModelCatalog("claude-code", { ...capabilities["claude-code"], availableModels: [model("claude-a", "claude-code"), model("claude-b", "claude-code")] });
    setModelCatalog("codex", { ...capabilities.codex, availableModels: [model("gpt-a", "codex")] });
    const lead = { id: "lead-1", workspaceId: "ws-proj", title: "Lead", engine: "claude-code", model: "claude-a", permissionMode: "default", updatedAt: Date.now() } as SoloSessionItem;
    workspaces.set([{ id: "ws-proj", name: "proj", rootUri: "awb://proj", kind: "awb", updatedAt: Date.now() }]);
    activeWorkspaceId.set("ws-proj");
    sessions.set([lead]);
    messagesBySession.set({ [lead.id]: [] });
    activeSessionId.set(lead.id);
    await run({ agents, rpc, lead });
  } finally {
    globalThis.fetch = realFetch;
    setAgentConnectSocketForTesting(undefined);
    await reset();
    setNativeStoreForTesting(null);
  }
}
