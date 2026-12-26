/**
 * INPUT:  Host commands configuring deferred/ordered/failing Real-mode Execution Node RPC responses
 *         for `review_evidence`, `git_status`, `worktree_detect`, `worktree_branches`, and `fs_list`,
 *         switching between Git workspace A (`ws-git-a`) and non-Git workspace B (`ws-nongit-b`),
 *         and simulating account epoch bumps.
 * OUTPUT: Headless UI E2E harness mounting production `<AppShell />` + `<AppToastHost />` with
 *         Right Sidebar open across Diff & Files tabs so `diff007WorkspaceGitStatus.test.ts` verifies
 *         real UI rendering (branch, files, diff panels) under out-of-order, A->B->A, and error races.
 * POS:    Test-only fixture for `src/protocol/diff007WorkspaceGitStatus.test.ts`.
 */
import { host, mount, signal, Text, View } from "nsh";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import {
  activeSessionId,
  activeWorkspaceId,
  appMode,
  bumpAuthEpoch,
  connectionMode,
  credentials,
  filesEntries,
  filesLoadError,
  gitStatusFiles,
  messagesBySession,
  reviewEvidence,
  rightSidebarOpen,
  rightSidebarTab,
  sessions,
  settingsOpen,
  workspaces,
} from "../../state/app/coreSignals";
import { refreshReviewEvidence, selectWorkspace } from "../../state/app/workspaceActions";
import {
  homeUsageDashboardEnabled,
  soloView,
  worktreeBranch,
  worktreeBranchesCurrent,
  worktreeBranchesList,
  worktreeDetectData,
  worktreeEnabled,
} from "../../state/m3Store";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";
import type { AwbSessionCredentials } from "../../transport/types";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);
worktreeEnabled.set(false);

const TEST_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.diff007.test",
  nodeId: "node-diff007",
  nodeUrl: "https://node.diff007.test",
  nodeAccessToken: "tok-diff007",
  nodeExpiresAt: Date.now() + 3_600_000,
  userId: "u-diff007",
  username: "diff007-user",
  displayName: "Diff007 Operator",
};

interface PendingGate {
  tag: string;
  method: string;
  workspace: string;
  resolve: () => void;
}

const stateTick = signal(0);
const pendingGates: PendingGate[] = [];
const heldTags = new Set<string>();
const failWorkspaces = new Set<string>();
const workspaceVariants: Record<string, { branch: string; file: string; diffText: string }> = {
  "ws-git-a": {
    branch: "feat/alpha-only",
    file: "alpha-only.ts",
    diffText: "diff --git a/alpha-only.ts b/alpha-only.ts\n--- a/alpha-only.ts\n+++ b/alpha-only.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n",
  },
};
const settledTags: string[] = [];

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function waitGate(tag: string, method: string, workspace: string): Promise<void> {
  if (!heldTags.has(tag)) return;
  await new Promise<void>((resolve) => {
    pendingGates.push({ tag, method, workspace, resolve });
    stateTick.set(stateTick() + 1);
  });
}

globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (!url.startsWith("https://node.diff007.test/rpc")) {
    return jsonResponse({ result: {} });
  }
  const body = init?.body ? (JSON.parse(String(init.body)) as { method?: string; params?: Record<string, unknown> }) : {};
  const method = String(body.method ?? "");
  const params = body.params ?? {};
  const ws = String(params.workspace ?? "");
  const tag = `${ws}:${method}`;

  // Capture variant snapshot at request start so a delayed A#1 retains stale v1 even if variant updates to v2!
  const variantSnap = workspaceVariants[ws] ? { ...workspaceVariants[ws] } : null;
  const shouldFailSnap = failWorkspaces.has(ws);

  await waitGate(tag, method, ws);
  // Also support holding an entire workspace with `${ws}:*`
  await waitGate(`${ws}:*`, method, ws);

  settledTags.push(tag);
  stateTick.set(stateTick() + 1);

  if (shouldFailSnap && (method === "review_evidence" || method === "git_status" || method === "worktree_detect" || method === "fs_list")) {
    return jsonResponse({ error: { code: "internal_error", message: `simulated ${method} failure for ${ws}` } }, 500);
  }

  if (method === "review_evidence") {
    if (ws === "ws-git-a" && variantSnap) {
      return jsonResponse({
        result: {
          is_git_repo: true,
          dirty: true,
          branch_name: variantSnap.branch,
          head_oid: "1234567890abcdef",
          staged_files: [],
          unstaged_files: [variantSnap.file],
          untracked_files: [],
          diffs: { staged: "", unstaged: variantSnap.diffText },
        },
      });
    }
    return jsonResponse({
      result: {
        is_git_repo: false,
        dirty: false,
        branch_name: "",
        staged_files: [],
        unstaged_files: [],
        untracked_files: [],
        diffs: { staged: "", unstaged: "" },
      },
    });
  }

  if (method === "git_status") {
    if (ws === "ws-git-a" && variantSnap) {
      return jsonResponse({
        result: {
          is_git_repo: true,
          files: [{ path: variantSnap.file, kind: "modified" }],
          truncated: false,
        },
      });
    }
    return jsonResponse({
      result: { is_git_repo: false, files: [], truncated: false },
    });
  }

  if (method === "worktree_detect") {
    if (ws === "ws-git-a") {
      return jsonResponse({
        result: { git_installed: true, is_git_repo: true, is_inside_worktree: false },
      });
    }
    return jsonResponse({
      result: { git_installed: true, is_git_repo: false, is_inside_worktree: false },
    });
  }

  if (method === "worktree_branches") {
    if (ws === "ws-git-a" && variantSnap) {
      return jsonResponse({
        result: { current: variantSnap.branch, branches: [variantSnap.branch, "main"] },
      });
    }
    return jsonResponse({ result: { current: "", branches: [] } });
  }

  if (method === "fs_list") {
    if (ws === "ws-git-a" && variantSnap) {
      return jsonResponse({
        result: {
          entries: [{ name: variantSnap.file, type: "file", size: 120 }],
        },
      });
    }
    return jsonResponse({
      result: {
        entries: [{ name: "notes-nongit-b.txt", type: "file", size: 42 }],
      },
    });
  }

  if (method === "savepoint_list") {
    return jsonResponse({ result: { savepoints: [] } });
  }

  return jsonResponse({ result: {} });
}) as typeof fetch;

function seedRealWorkspaces(): void {
  const now = Date.now();
  connectionMode.set("real");
  credentials.set({ ...TEST_CREDS });
  appMode.set("solo");
  soloView.set("chat");
  settingsOpen.set(false);
  workspaces.set([
    {
      id: "ws-git-a",
      name: "git-repo-a",
      kind: "awb",
      rootUri: "awb://ws-git-a",
      updatedAt: now - 1000,
    },
    {
      id: "ws-nongit-b",
      name: "nongit-folder-b",
      kind: "awb",
      rootUri: "awb://ws-nongit-b",
      updatedAt: now - 2000,
    },
  ]);
  sessions.set([
    {
      id: "sess-a",
      workspaceId: "ws-git-a",
      title: "Git A 会话",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 1000,
    },
    {
      id: "sess-b",
      workspaceId: "ws-nongit-b",
      title: "NonGit B 会话",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now - 2000,
    },
  ]);
  messagesBySession.set({
    "sess-a": [{ id: "ma-1", sessionId: "sess-a", role: "user", content: "A", createdAt: now - 1000 }],
    "sess-b": [{ id: "mb-1", sessionId: "sess-b", role: "user", content: "B", createdAt: now - 2000 }],
  });
  activeWorkspaceId.set("ws-nongit-b");
  activeSessionId.set("sess-b");
  rightSidebarOpen.set(true);
  rightSidebarTab.set("diff");
  stateTick.set(stateTick() + 1);
}

seedRealWorkspaces();

host.on("hold", (raw) => {
  for (const tag of Array.isArray(raw) ? raw : [raw]) {
    heldTags.add(String(tag));
  }
  stateTick.set(stateTick() + 1);
});

host.on("unhold", (raw) => {
  for (const tag of Array.isArray(raw) ? raw : [raw]) {
    heldTags.delete(String(tag));
  }
  stateTick.set(stateTick() + 1);
});

host.on("release", (raw) => {
  const target = String(raw ?? "");
  heldTags.delete(target);
  const keep: PendingGate[] = [];
  for (const g of pendingGates) {
    if (g.tag === target || target === "*") {
      g.resolve();
    } else {
      keep.push(g);
    }
  }
  pendingGates.length = 0;
  pendingGates.push(...keep);
  stateTick.set(stateTick() + 1);
});

host.on("set-variant-a", (raw) => {
  const v = (raw ?? {}) as { branch: string; file: string; diffText?: string };
  workspaceVariants["ws-git-a"] = {
    branch: v.branch,
    file: v.file,
    diffText:
      v.diffText ??
      `diff --git a/${v.file} b/${v.file}\n--- a/${v.file}\n+++ b/${v.file}\n@@ -1,1 +1,2 @@\n const x = 1;\n+const y = 2;\n`,
  };
  stateTick.set(stateTick() + 1);
});

host.on("set-fail-workspace", (raw) => {
  const { ws, fail } = (raw ?? {}) as { ws: string; fail: boolean };
  if (fail) failWorkspaces.add(ws);
  else failWorkspaces.delete(ws);
  stateTick.set(stateTick() + 1);
});

host.on("select-ws", (raw) => {
  selectWorkspace(String(raw ?? ""));
  stateTick.set(stateTick() + 1);
});

host.on("refresh-review", () => {
  void refreshReviewEvidence();
  stateTick.set(stateTick() + 1);
});

host.on("set-rsb-tab", (raw) => {
  rightSidebarTab.set(raw === "files" ? "files" : "diff");
  stateTick.set(stateTick() + 1);
});

host.on("bump-epoch", () => {
  bumpAuthEpoch();
  stateTick.set(stateTick() + 1);
});

function probeJson(): string {
  stateTick();
  const ev = reviewEvidence();
  return JSON.stringify({
    activeWorkspaceId: activeWorkspaceId(),
    rightSidebarTab: rightSidebarTab(),
    reviewBranch: ev.branch,
    reviewIsGitRepo: ev.isGitRepo,
    reviewDisabledReason: ev.disabledReason ?? null,
    reviewUnstagedFiles: ev.unstagedFiles,
    gitStatusPaths: gitStatusFiles().map((f) => f.path),
    filesEntryNames: filesEntries().map((e) => e.name),
    filesLoadError: filesLoadError(),
    wtIsGitRepo: worktreeDetectData()?.isGitRepo ?? null,
    wtCurrentBranch: worktreeBranchesCurrent(),
    wtBranches: worktreeBranchesList(),
    wtBranch: worktreeBranch(),
    pendingCount: pendingGates.length,
    pendingTags: pendingGates.map((g) => `${g.workspace}:${g.method}`),
    settledCount: settledTags.length,
  });
}

function Harness() {
  return (
    <View style={{ flex: 1, width: "100%", height: "100%" }}>
      <AppShell />
      <AppToastHost />
      <Text testID="diff007-probe" style={{ height: 1, fontSize: 1, opacity: 0.01 }}>
        {() => probeJson()}
      </Text>
    </View>
  );
}

mount(() => <Harness />);
