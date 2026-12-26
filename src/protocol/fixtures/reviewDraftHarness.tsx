/**
 * [INPUT] 生产会话动作和模拟的文件选取与上传
 * [OUTPUT] 输出草稿、发送载荷和上传状态
 * [POS] 第五批隔离复核夹具
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
/**
 * INPUT:  Host messages configuring Execution Node RPC failure injection, attachment staging,
 *         and simulated cold-restart SQLite reload.
 * OUTPUT: Headless UI E2E harness mounting production `<AppShell />` + `<AppToastHost />`
 *         in Real mode with deterministic JSON-RPC & `/cc-mgr` NDJSON transport and an isolated
 *         `BeatriceStore` SQLite instance for verifying the full `DIFF-002` draft lifecycle.
 * POS:    Test-only fixture for `src/protocol/diff002DraftLifecycle.test.ts`.
 */
import { host, mount, signal, Text, View } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import { composerInputFocused } from "../../components/new-chat/composerEditorBus";
import {
  activeSessionId,
  activeWorkspaceId,
  appMode,
  bumpAuthEpoch,
  composerDraft,
  connectionMode,
  credentials,
  isStreaming,
  messagesBySession,
  realPersister,
  resetAccountScopedStores,
  rightSidebarOpen,
  sessions,
  setNativeStoreForTesting,
  spaces,
  activeSpaceId,
  workspaces,
} from "../../state/app/coreSignals";
import { createSoloSession, sessionsForWorkspace } from "../../state/app/workspaceActions";
import { closeAllLiveAgents } from "../../agent/agentManager";
import {
  composerAttachments,
  homeUsageDashboardEnabled,
  worktreeDetectData,
  worktreeEnabled,
} from "../../state/m3Store";
import {
  accountNamespace,
  hydrateRealAccountState,
  persistRealAccountState,
  setActivePersistenceOwner,
} from "../../state/persistence";
import { setBeatriceSocketOpenerForTesting } from "../../transport/wsAdapter";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";
import type { AwbSessionCredentials, ComposerAttachment } from "../../transport/types";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);
worktreeEnabled.set(false);
worktreeDetectData.set({ isGitRepo: false, currentBranch: null, gitInstalled: true, isInsideWorktree: false });

const TEST_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.diff002.test",
  nodeId: "node-diff002",
  nodeUrl: "https://node.diff002.test",
  nodeAccessToken: "tok-diff002",
  nodeExpiresAt: Date.now() + 3_600_000,
  userId: "u-diff002",
  username: "diff002-user",
  displayName: "Diff002 Operator",
};

const TEST_OWNER = accountNamespace(TEST_CREDS);
const memStore = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(memStore);

interface SessionCreateLogEntry {
  workspace: string;
  title: string;
  engine: string;
  succeeded: boolean;
  serverSessionId?: string;
}

interface QuerySendLogEntry {
  sessionId: string;
  content: string;
}

let failNextSessionCreateCount = 0;
let serverSessionSeq = 0;
let sessionCreateLog: SessionCreateLogEntry[] = [];
let querySendLog: QuerySendLogEntry[] = [];
const stateTick = signal(0);
const shellMounted = signal(true);

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

  if (url.startsWith("https://node.diff002.test/rpc")) {
    const body = init?.body ? JSON.parse(String(init.body)) as { method?: string; params?: Record<string, unknown> } : {};
    const method = String(body.method ?? "");
    const params = body.params ?? {};

    if (method === "session_create") {
      const workspace = String(params.workspace ?? "");
      const title = String(params.title ?? "");
      const engine = String(params.engine ?? "");
      if (failNextSessionCreateCount > 0) {
        failNextSessionCreateCount -= 1;
        sessionCreateLog.push({ workspace, title, engine, succeeded: false });
        stateTick.set(stateTick() + 1);
        return jsonResponse(
          { error: { code: "internal_error", message: "simulated first-send session_create failure" } },
          500,
        );
      }
      serverSessionSeq += 1;
      const sid = `srv-sess-${serverSessionSeq}`;
      sessionCreateLog.push({ workspace, title, engine, succeeded: true, serverSessionId: sid });
      stateTick.set(stateTick() + 1);
      return jsonResponse({ result: { id: sid } });
    }

    if (method === "workspace_get") {
      const name = String(params.name ?? "alpha");
      return jsonResponse({ result: { id: name, name, path: `/workspaces/${name}` } });
    }

    if (method === "session_get") {
      const sid = String(params.session_id ?? "");
      return jsonResponse({
        result: { id: sid, workspace_name: activeWorkspaceId(), engine: "claude", resume_id: `sdk-${sid}` },
      });
    }

    if (method === "session_set_resume" || method === "session_set_engine") {
      return jsonResponse({ result: { ok: true } });
    }

    if (method === "fs_list") {
      return jsonResponse({ result: { entries: [] } });
    }

    if (method === "git_status" || method === "git_diff") {
      return jsonResponse({ result: { is_git_repo: false, dirty: false, branch: "" } });
    }

    if (method === "worktree_detect") {
      return jsonResponse({ result: { is_git_repo: false, current_branch: null } });
    }

    if (method === "savepoint_list") {
      return jsonResponse({ result: { savepoints: [] } });
    }

    if (method === "image_tool_probe") {
      return jsonResponse({ result: { available: false } });
    }

    return jsonResponse({ result: {} });
  }

  // Control Plane Team endpoints (for Solo <-> Team mode switch without network noise)
  if (url.startsWith("https://cp.diff002.test/team/v1/")) {
    if (url.includes("/inbox")) return jsonResponse({ items: [], total: 0 });
    if (url.includes("/issues")) return jsonResponse({ items: [], total: 0 });
    if (url.includes("/projects")) return jsonResponse({ items: [], total: 0 });
    if (url.includes("/employees")) return jsonResponse({ items: [], total: 0 });
    if (url.includes("/channels")) return jsonResponse({ items: [], total: 0 });
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: true });
}) as typeof fetch;

setBeatriceSocketOpenerForTesting(async (opts) => {
  const match = opts.path.match(/session_id=([^&]+)/);
  const awbSessionId = match ? decodeURIComponent(match[1]) : "srv-sess-unknown";
  return {
    async sendText(data: string): Promise<void> {
      const lines = data.split("\n").map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        const frame = JSON.parse(line) as {
          type?: string;
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
        };
        if (frame.type !== "request" || typeof frame.id !== "number") continue;
        if (frame.method === "protocol/hello") {
          queueMicrotask(() => {
            opts.onText?.(`${JSON.stringify({ type: "response", id: frame.id, result: { ok: true } })}\n`);
          });
        } else if (frame.method === "query/start") {
          queueMicrotask(() => {
            opts.onText?.(
              `${JSON.stringify({
                type: "response",
                id: frame.id,
                result: { sessionId: awbSessionId, sdkSessionId: `sdk-${awbSessionId}` },
              })}\n`,
            );
          });
        } else if (frame.method === "query/send") {
          const msgOuter = frame.params?.message as { message?: { content?: unknown } } | undefined;
          const content = String(
            msgOuter?.message?.content ?? frame.params?.content ?? frame.params?.text ?? "",
          );
          querySendLog.push({ sessionId: awbSessionId, content });
          stateTick.set(stateTick() + 1);
          queueMicrotask(() => {
            opts.onText?.(`${JSON.stringify({ type: "response", id: frame.id, result: { ok: true } })}\n`);
            opts.onText?.(
              `${JSON.stringify({
                type: "notification",
                method: "query/event",
                params: {
                  message: {
                    type: "stream_event",
                    event: {
                      type: "content_block_delta",
                      delta: { type: "text_delta", text: `确认收到：${content}` },
                    },
                  },
                },
              })}\n`,
            );
            opts.onText?.(
              `${JSON.stringify({
                type: "notification",
                method: "query/event",
                params: {
                  message: {
                    type: "result",
                    subtype: "success",
                    usage: { input_tokens: 48, output_tokens: 18 },
                  },
                },
              })}\n`,
            );
            stateTick.set(stateTick() + 1);
          });
        } else {
          queueMicrotask(() => {
            opts.onText?.(`${JSON.stringify({ type: "response", id: frame.id, result: { ok: true } })}\n`);
          });
        }
      }
    },
    async close(): Promise<void> {
      // Closed cleanly
    },
  };
});

function readSqliteSnapshot() {
  const rawSessions = JSON.parse(memStore.listSessionsForOwnerJson(TEST_OWNER)) as Array<{
    id: string;
    workspace_id: string;
    title: string;
  }>;
  const msgCounts: Record<string, number> = {};
  for (const row of rawSessions) {
    const msgs = JSON.parse(memStore.listMessagesForOwnerJson(TEST_OWNER, row.id)) as unknown[];
    msgCounts[row.id] = msgs.length;
  }
  return { sessions: rawSessions, msgCounts };
}

function seedScenario(opts?: { withExistingAlphaSession?: boolean }): void {
  shellMounted.set(false);
  void closeAllLiveAgents();
  realPersister.cancel();
  failNextSessionCreateCount = 0;
  serverSessionSeq = 0;
  sessionCreateLog = [];
  querySendLog = [];

  // Wipe previous owner rows in SQLite so each scenario starts completely isolated.
  const prevRows = JSON.parse(memStore.listSessionsForOwnerJson(TEST_OWNER)) as Array<{ id: string }>;
  for (const r of prevRows) {
    memStore.deleteSessionForOwner(TEST_OWNER, r.id);
  }

  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set({ ...TEST_CREDS });
  setActivePersistenceOwner(TEST_OWNER);
  appMode.set("solo");
  rightSidebarOpen.set(false);
  homeUsageDashboardEnabled.set(false);
  worktreeEnabled.set(false);
  worktreeDetectData.set({ isGitRepo: false, currentBranch: null, gitInstalled: true, isInsideWorktree: false });

  const now = 1_800_000_000_000;
  workspaces.set([
    { id: "ws-alpha", name: "alpha-project", kind: "awb", rootUri: "awb://alpha-project", updatedAt: now },
    { id: "ws-beta", name: "beta-project", kind: "awb", rootUri: "awb://beta-project", updatedAt: now - 1000 },
  ]);
  spaces.set([
    {
      id: "space-team-1",
      name: "Core Team",
      slug: "core-team",
      issue_prefix: "CT",
      role: "owner",
      unread_count: 0,
    },
  ]);
  activeSpaceId.set("space-team-1");
  activeWorkspaceId.set("ws-alpha");

  if (opts?.withExistingAlphaSession) {
    const existing = {
      id: "sess-existing-alpha",
      workspaceId: "ws-alpha",
      title: "历史对话 Alpha",
      engine: "claude-code" as const,
      model: "claude-sonnet-4-6",
      permissionMode: "default" as const,
      pinned: false,
      ephemeralDraft: false,
      serverSessionId: "srv-existing-alpha",
      updatedAt: now - 5000,
    };
    sessions.set([existing]);
    messagesBySession.set({
      "sess-existing-alpha": [
        {
          id: "msg-existing-1",
          sessionId: "sess-existing-alpha",
          role: "user",
          content: "旧对话首条消息",
          createdAt: now - 5000,
        },
        {
          id: "msg-existing-2",
          sessionId: "sess-existing-alpha",
          role: "assistant",
          content: "旧对话回复内容",
          createdAt: now - 4900,
        },
      ],
    });
    persistRealAccountState(TEST_OWNER, memStore, sessions(), messagesBySession());
  } else {
    sessions.set([]);
    messagesBySession.set({});
  }

  createSoloSession("ws-alpha");
  shellMounted.set(true);
  stateTick.set(stateTick() + 1);
}

async function simulateColdRestartReload(): Promise<void> {
  realPersister.flush();
  shellMounted.set(false);
  await closeAllLiveAgents();

  // Clear all in-memory stores exactly as a fresh process boot does.
  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set({ ...TEST_CREDS });
  setActivePersistenceOwner(TEST_OWNER);
  appMode.set("solo");
  rightSidebarOpen.set(false);
  homeUsageDashboardEnabled.set(false);
  worktreeEnabled.set(false);
  worktreeDetectData.set({ isGitRepo: false, currentBranch: null, gitInstalled: true, isInsideWorktree: false });

  const now = 1_800_000_000_000;
  const wsList = [
    { id: "ws-alpha", name: "alpha-project", kind: "awb" as const, rootUri: "awb://alpha-project", updatedAt: now },
    { id: "ws-beta", name: "beta-project", kind: "awb" as const, rootUri: "awb://beta-project", updatedAt: now - 1000 },
  ];
  workspaces.set(wsList);

  const hydrated = await hydrateRealAccountState(TEST_OWNER, memStore, wsList);
  const loadedSessions = hydrated?.sessions ?? [];
  const loadedMsgs = hydrated?.messagesBySession ?? {};
  sessions.set(loadedSessions);
  messagesBySession.set(loadedMsgs);
  if (loadedSessions.length > 0) {
    activeWorkspaceId.set(loadedSessions[0].workspaceId);
    activeSessionId.set(loadedSessions[0].id);
  } else {
    activeWorkspaceId.set("ws-alpha");
    createSoloSession("ws-alpha");
  }
  shellMounted.set(true);
  stateTick.set(stateTick() + 1);
}

seedScenario({ withExistingAlphaSession: true });

host.on<{ withExistingAlphaSession?: boolean }>("reset", (msg) => {
  seedScenario({ withExistingAlphaSession: Boolean(msg?.withExistingAlphaSession) });
});

host.on<{ count?: number }>("fail-next-session-create", (msg) => {
  failNextSessionCreateCount = msg?.count ?? 1;
});

host.on<{ attachment: ComposerAttachment }>("add-attachment", (msg) => {
  if (msg?.attachment) {
    composerAttachments.update((list) => [...list, msg.attachment]);
    stateTick.set(stateTick() + 1);
  }
});

host.on("flush-persist", () => {
  realPersister.flush();
  persistRealAccountState(TEST_OWNER, memStore, sessions(), messagesBySession());
  stateTick.set(stateTick() + 1);
});

host.on("cold-restart", () => {
  void simulateColdRestartReload();
});


import { Picker } from "nsh";
import { attachFilesToComposer } from "../../state/app/workspaceActions";
import { forkSessionAtMessage } from "../../state/app/soloInteractiveActions";

const reviewState = signal("ready");
let finishUpload: (() => void) | undefined;
const previousFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = String(input?.url ?? input);
  if (!url.includes("/fs/upload?")) return previousFetch(input, init);
  await new Promise<void>(resolve => {
    finishUpload = resolve;
    reviewState.set("waiting-" + new URL(url).searchParams.get("workspace"));
  });
  reviewState.set("done");
  return jsonResponse({});
}) as typeof fetch;

host.on("review-pick", () => {
  const saved = Picker.pickFiles;
  Picker.pickFiles = async () => [{
    name: "alpha-only.txt", type: "text/plain", size: 1, status: "ok",
    file: { arrayBuffer: async () => new Uint8Array([65]).buffer },
  }] as unknown as Awaited<ReturnType<typeof Picker.pickFiles>>;
  void attachFilesToComposer().catch((err) => reviewState.set(String(err))).finally(() => { Picker.pickFiles = saved; });
});
host.on("review-finish", () => finishUpload?.());
host.on("review-fork", () => {
  forkSessionAtMessage("sess-existing-alpha", "msg-existing-2");
});

export default function Diff002DraftLifecycleHarness() {
  const probeJson = () => {
    void stateTick();
    const sid = activeSessionId();
    const curSess = sessions().find((s) => s.id === sid) ?? null;
    const curMsgs = sid ? (messagesBySession()[sid] ?? []) : [];
    const sqlite = readSqliteSnapshot();
    return JSON.stringify({
      appMode: appMode(), review: reviewState(),
      activeWorkspaceId: activeWorkspaceId(),
      activeSessionId: sid,
      activeSessionTitle: curSess?.title ?? null,
      activeSessionEphemeral: Boolean(curSess?.ephemeralDraft),
      activeServerSessionId: curSess?.serverSessionId ?? null,
      totalSessionsInStore: sessions().length,
      sidebarAlphaCount: sessionsForWorkspace("ws-alpha").length,
      sidebarBetaCount: sessionsForWorkspace("ws-beta").length,
      sidebarAlphaIds: sessionsForWorkspace("ws-alpha").map((s) => s.id),
      sidebarBetaIds: sessionsForWorkspace("ws-beta").map((s) => s.id),
      composerDraft: composerDraft(),
      composerAttachments: composerAttachments().map((a) => ({ id: a.id, name: a.name, remotePath: a.remotePath })),
      composerFocused: composerInputFocused(),
      isStreaming: isStreaming(),
      activeMessages: curMsgs.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        hasError: Boolean(m.errorRecord),
      })),
      sessionCreateLog,
      querySendLog,
      sqliteSessionIds: sqlite.sessions.map((s) => s.id),
      sqliteSessionTitles: sqlite.sessions.map((s) => ({ id: s.id, title: s.title, ws: s.workspace_id })),
      sqliteMsgCounts: sqlite.msgCounts,
    });
  };

  return (
    <View testID="diff002-harness-root" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <Text testID="diff002-probe-json" style={{ height: 1, opacity: 0.01, fontSize: 1 }}>
        {probeJson()}
      </Text>
      <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
        <If when={shellMounted()}>
          <AppShell />
        </If>
      </View>
      <AppToastHost />
    </View>
  );
}

mount(Diff002DraftLifecycleHarness);
