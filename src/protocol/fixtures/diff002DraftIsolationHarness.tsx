/**
 * INPUT:  Host commands controlling staged/deferred `/fs/upload` responses, file picker triggers,
 *         mention-chip insertion, user/assistant message forks, and account switches.
 * OUTPUT: Headless UI E2E harness mounting production `<AppShell />` + `<AppToastHost />`
 *         in Real mode to verify all Batch 5 supplemental draft-isolation invariants:
 *         file-picker & paste upload ownership (same-workspace, cross-workspace, same-workspace
 *         session switch, multi-file staged batch, mid-upload send, account switch/sign-out)
 *         and user/assistant fork draft preservation + focus + lineage boundaries.
 * POS:    Test-only fixture for `src/protocol/diff002DraftIsolation.test.ts`.
 */
import { host, mount, Picker, signal, Text, View } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import { composerInputFocused } from "../../components/new-chat/composerEditorBus";
import { composerHasAtomChips } from "../../state/composerDraftStore";
import { insertComposerMentionChip } from "../../components/new-chat/composerEditorCommands";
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
  workspaces,
} from "../../state/app/coreSignals";
import {
  attachFilesToComposer,
  createSoloSession,
  deleteSoloSession,
  sessionsForWorkspace,
} from "../../state/app/workspaceActions";
import { forkSessionAtMessage } from "../../state/app/soloInteractiveActions";
import { sessionLineageMap } from "../../state/soloInteractionStore";
import { closeAllLiveAgents } from "../../agent/agentManager";
import {
  composerAttachments,
  homeUsageDashboardEnabled,
  worktreeDetectData,
  worktreeEnabled,
} from "../../state/m3Store";
import { accountNamespace, setActivePersistenceOwner } from "../../state/persistence";
import { setBeatriceSocketOpenerForTesting } from "../../transport/wsAdapter";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";
import type { AwbSessionCredentials, ComposerAttachment } from "../../transport/types";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);
worktreeEnabled.set(false);
worktreeDetectData.set({ isGitRepo: false, currentBranch: null, gitInstalled: true, isInsideWorktree: false });

function makeCreds(userId: string, displayName: string): AwbSessionCredentials {
  return {
    controlPlaneUrl: "https://cp.isolation5.test",
    nodeId: "node-iso5",
    nodeUrl: "https://node.isolation5.test",
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3_600_000,
    userId,
    username: userId,
    displayName,
  };
}

const memStore = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(memStore);

interface PendingUploadGate {
  id: number;
  workspace: string;
  relPath: string;
  name: string;
  resolve: () => void;
}

let nextUploadId = 0;
let autoResolveUploads = false;
let pendingUploads: PendingUploadGate[] = [];
let uploadLog: Array<{ workspace: string; relPath: string; name: string }> = [];
let pickerStatus = "idle";
let serverSessionSeq = 0;
let sessionCreateLog: Array<{ workspace: string; title: string; serverSessionId: string }> = [];
let querySendLog: Array<{ sessionId: string; content: string }> = [];
const stateTick = signal(0);
const shellMounted = signal(true);

function bumpTick(): void {
  stateTick.set(stateTick() + 1);
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

  if (url.includes("/fs/upload?")) {
    const parsed = new URL(url);
    const workspace = parsed.searchParams.get("workspace") ?? "";
    const relPath = parsed.searchParams.get("path") ?? "";
    const name = relPath.split("/").pop() ?? relPath;
    uploadLog.push({ workspace, relPath, name });
    bumpTick();

    if (!autoResolveUploads) {
      const gateId = ++nextUploadId;
      await new Promise<void>((resolve) => {
        pendingUploads.push({ id: gateId, workspace, relPath, name, resolve });
        bumpTick();
      });
    }
    return jsonResponse({ ok: true });
  }

  if (url.startsWith("https://node.isolation5.test/rpc")) {
    const body = init?.body
      ? (JSON.parse(String(init.body)) as { method?: string; params?: Record<string, unknown> })
      : {};
    const method = String(body.method ?? "");
    const params = body.params ?? {};

    if (method === "session_create") {
      serverSessionSeq += 1;
      const sid = `srv-iso-${serverSessionSeq}`;
      sessionCreateLog.push({
        workspace: String(params.workspace ?? ""),
        title: String(params.title ?? ""),
        serverSessionId: sid,
      });
      bumpTick();
      return jsonResponse({ result: { id: sid } });
    }
    if (method === "workspace_get") {
      const name = String(params.name ?? "alpha-project");
      return jsonResponse({ result: { id: name, name, path: `/workspaces/${name}` } });
    }
    if (method === "session_get") {
      const sid = String(params.session_id ?? "");
      const activeWsName = workspaces().find((w) => w.id === activeWorkspaceId())?.name ?? "alpha-project";
      return jsonResponse({
        result: { id: sid, workspace_name: activeWsName, engine: "claude", resume_id: `sdk-${sid}` },
      });
    }
    if (method === "session_set_resume" || method === "session_set_engine") {
      return jsonResponse({ result: { ok: true } });
    }
    if (method === "fs_list") return jsonResponse({ result: { entries: [] } });
    if (method === "git_status" || method === "git_diff") {
      return jsonResponse({ result: { is_git_repo: false, dirty: false, branch: "" } });
    }
    if (method === "worktree_detect") {
      return jsonResponse({ result: { is_git_repo: false, current_branch: null } });
    }
    if (method === "savepoint_list") return jsonResponse({ result: { savepoints: [] } });
    if (method === "image_tool_probe") return jsonResponse({ result: { available: false } });
    return jsonResponse({ result: {} });
  }

  return jsonResponse({ ok: true });
}) as typeof fetch;

setBeatriceSocketOpenerForTesting(async (opts) => {
  const match = opts.path.match(/session_id=([^&]+)/);
  const awbSessionId = match ? decodeURIComponent(match[1]) : "srv-iso-unknown";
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
          bumpTick();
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
                      delta: { type: "text_delta", text: `已收到：${content}` },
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
                    usage: { input_tokens: 32, output_tokens: 12 },
                  },
                },
              })}\n`,
            );
            bumpTick();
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

function releaseAllPendingUploads(): void {
  const list = pendingUploads;
  pendingUploads = [];
  for (const gate of list) {
    gate.resolve();
  }
  bumpTick();
}

function seedAccount(userId: string, displayName: string): void {
  shellMounted.set(false);
  void closeAllLiveAgents();
  realPersister.cancel();
  releaseAllPendingUploads();
  autoResolveUploads = false;
  uploadLog = [];
  pickerStatus = "idle";
  serverSessionSeq = 0;
  sessionCreateLog = [];
  querySendLog = [];

  const creds = makeCreds(userId, displayName);
  const owner = accountNamespace(creds);
  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set(creds);
  setActivePersistenceOwner(owner);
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
  activeWorkspaceId.set("ws-alpha");

  sessions.set([
    {
      id: "sess-existing-alpha",
      workspaceId: "ws-alpha",
      title: "历史对话 Alpha",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      pinned: false,
      ephemeralDraft: false,
      serverSessionId: "srv-existing-alpha",
      resumeId: "res-existing-alpha",
      updatedAt: now - 5000,
    },
  ]);
  messagesBySession.set({
    "sess-existing-alpha": [
      {
        id: "msg-existing-1",
        sessionId: "sess-existing-alpha",
        role: "user",
        content: "第一条提问内容",
        createdAt: now - 5000,
      },
      {
        id: "msg-existing-2",
        sessionId: "sess-existing-alpha",
        role: "assistant",
        content: "第一条助手回复",
        createdAt: now - 4900,
      },
      {
        id: "msg-existing-3",
        sessionId: "sess-existing-alpha",
        role: "user",
        content: "待改写的第二条提问",
        createdAt: now - 4800,
      },
      {
        id: "msg-existing-4",
        sessionId: "sess-existing-alpha",
        role: "assistant",
        content: "第二条助手回复",
        createdAt: now - 4700,
      },
    ],
  });

  createSoloSession("ws-alpha");
  shellMounted.set(true);
  bumpTick();
}

seedAccount("acct-a", "Account A");

host.on<{ autoResolve?: boolean }>("reset", (msg) => {
  seedAccount("acct-a", "Account A");
  autoResolveUploads = Boolean(msg?.autoResolve);
  bumpTick();
});

host.on<{ autoResolve: boolean }>("set-auto-resolve-uploads", (msg) => {
  autoResolveUploads = Boolean(msg?.autoResolve);
  bumpTick();
});

host.on<{ files: Array<{ name: string; type?: string; text?: string }> }>("pick-files", (msg) => {
  const files = msg?.files ?? [];
  const saved = Picker.pickFiles;
  pickerStatus = "running";
  bumpTick();
  Picker.pickFiles = async () =>
    files.map((f) => {
      const bytes = new TextEncoder().encode(f.text ?? `payload:${f.name}`);
      return {
        name: f.name,
        type: f.type ?? "text/plain",
        size: bytes.byteLength,
        status: "ok",
        file: {
          arrayBuffer: async () => bytes.buffer,
        },
      };
    }) as unknown as Awaited<ReturnType<typeof Picker.pickFiles>>;
  void attachFilesToComposer()
    .then(
      () => {
        pickerStatus = "done";
      },
      (err) => {
        pickerStatus = `error:${String(err)}`;
      },
    )
    .finally(() => {
      Picker.pickFiles = saved;
      bumpTick();
    });
});

host.on("release-next-upload", () => {
  const next = pendingUploads.shift();
  if (next) {
    next.resolve();
  }
  bumpTick();
});

host.on("release-all-uploads", () => {
  releaseAllPendingUploads();
});

host.on<{ attachment: ComposerAttachment }>("add-attachment", (msg) => {
  if (msg?.attachment) {
    composerAttachments.update((list) => [...list, msg.attachment]);
    bumpTick();
  }
});

host.on<{ path: string; label?: string }>("insert-mention", (msg) => {
  insertComposerMentionChip({
    kind: "file",
    label: msg?.label ?? "App.tsx",
    path: msg?.path ?? "src/App.tsx",
  });
  bumpTick();
});

host.on<{ sessionId: string; messageId: string }>("fork-at", (msg) => {
  forkSessionAtMessage(msg.sessionId, msg.messageId);
  bumpTick();
});

host.on<{ sessionId: string }>("delete-session", (msg) => {
  deleteSoloSession(msg.sessionId);
  bumpTick();
});

host.on<{ userId?: string; displayName?: string }>("switch-account", (msg) => {
  shellMounted.set(false);
  const uid = msg?.userId ?? "acct-b";
  const name = msg?.displayName ?? "Account B";
  const creds = makeCreds(uid, name);
  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set(creds);
  setActivePersistenceOwner(accountNamespace(creds));
  appMode.set("solo");
  homeUsageDashboardEnabled.set(false);
  worktreeEnabled.set(false);
  worktreeDetectData.set({ isGitRepo: false, currentBranch: null, gitInstalled: true, isInsideWorktree: false });
  const now = 1_800_000_000_000;
  workspaces.set([
    { id: "ws-alpha", name: "alpha-project", kind: "awb", rootUri: "awb://alpha-project", updatedAt: now },
  ]);
  activeWorkspaceId.set("ws-alpha");
  sessions.set([]);
  messagesBySession.set({});
  createSoloSession("ws-alpha");
  shellMounted.set(true);
  bumpTick();
});

host.on("sign-out", () => {
  shellMounted.set(false);
  resetAccountScopedStores();
  bumpAuthEpoch();
  credentials.set(null);
  setActivePersistenceOwner(null);
  homeUsageDashboardEnabled.set(false);
  bumpTick();
});

export default function Diff002DraftIsolationHarness() {
  const probeJson = () => {
    void stateTick();
    const sid = activeSessionId();
    const curMsgs = sid ? (messagesBySession()[sid] ?? []) : [];
    const lineage = sid ? (sessionLineageMap()[sid] ?? null) : null;
    return JSON.stringify({
      userId: credentials()?.userId ?? null,
      activeWorkspaceId: activeWorkspaceId(),
      activeSessionId: sid,
      sidebarAlphaIds: sessionsForWorkspace("ws-alpha").map((s) => s.id),
      sidebarBetaIds: sessionsForWorkspace("ws-beta").map((s) => s.id),
      composerDraft: composerDraft(),
      composerHasAtomChips: composerHasAtomChips(),
      composerFocused: composerInputFocused(),
      composerAttachments: composerAttachments().map((a) => ({
        id: a.id,
        name: a.name,
        remotePath: a.remotePath,
      })),
      isStreaming: isStreaming(),
      activeMessages: curMsgs.map((m) => ({ id: m.id, role: m.role, content: m.content })),
      activeLineage: lineage
        ? {
            parentSessionId: lineage.parentSessionId,
            forkedAtMessageId: lineage.forkedAtMessageId,
            forkedFromResumeId: lineage.forkedFromResumeId ?? null,
            pendingNativeFork: Boolean(sessions().find((s) => s.id === sid)?.pendingBranch),
          }
        : null,
      pickerStatus,
      pendingUploads: pendingUploads.map((u) => ({
        id: u.id,
        workspace: u.workspace,
        name: u.name,
      })),
      uploadLog,
      sessionCreateLog,
      querySendLog,
    });
  };

  return (
    <View testID="diff002-iso-root" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <Text testID="diff002-iso-probe" style={{ height: 1, opacity: 0.01, fontSize: 1 }}>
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

mount(Diff002DraftIsolationHarness);
