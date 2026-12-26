/**
 * INPUT:  Synthetic dual-Git workspace state and in-memory fetch mock intercepting all Node RPCs
 *         (`git_exec`, `model_oneshot`, `review_evidence`, `git_status`, `fs_list`, `worktree_*`).
 * OUTPUT: Real `<AppShell />` + `<AppToastHost />` test harness with deterministic `lastGitReviewOp`
 *         completion telemetry, hold/release gates, branch mutation, failure injection, and account switch.
 * POS:    Test fixture (`src/protocol/fixtures/`) for `batch7Supplemental.test.ts` (zero real Git or network).
 */
import { host, mount, signal, Text, View } from "nsh";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import { initI18n } from "../../i18n";
import {
  activeSessionId,
  activeWorkspaceId,
  appMode,
  bumpAuthEpoch,
  connectionMode,
  credentials,
  messagesBySession,
  resetAccountScopedStores,
  reviewEvidence,
  rightSidebarOpen,
  rightSidebarTab,
  sessions,
  settingsOpen,
  workspaces,
} from "../../state/app/coreSignals";
import { refreshReviewEvidence } from "../../state/appStore";
import { getGitCommitDraft, lastGitReviewOp } from "../../state/gitCommitDraftStore";
import { homeUsageDashboardEnabled, soloView, worktreeEnabled } from "../../state/m3Store";
import { accountNamespace } from "../../state/persistence";
import { initThemeSystem } from "../../theme/themeStore";
import type { AwbSessionCredentials } from "../../transport/types";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);
worktreeEnabled.set(false);

const ACCOUNT_A: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.b7supp.test",
  nodeId: "node-b7supp",
  nodeUrl: "https://node.b7supp.test",
  nodeAccessToken: "tok-a",
  nodeExpiresAt: Date.now() + 3_600_000,
  userId: "user-alpha",
  username: "alpha",
  displayName: "Alpha User",
};

const ACCOUNT_B: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.b7supp.test",
  nodeId: "node-b7supp",
  nodeUrl: "https://node.b7supp.test",
  nodeAccessToken: "tok-b",
  nodeExpiresAt: Date.now() + 3_600_000,
  userId: "user-beta",
  username: "beta",
  displayName: "Beta User",
};

interface PendingGate {
  tag: string;
  resolve: () => void;
}

const stateTick = signal(0);
const pendingGates: PendingGate[] = [];
const heldTags = new Set<string>();
let failNextGitCommit = false;
let failNextReviewEvidence = false;
let suggestReplyText = "feat(alpha): generated commit message for A";

const workspaceVariants: Record<string, { branch: string; file: string; diffText: string }> = {
  "ws-git-a": {
    branch: "feat/alpha-only",
    file: "alpha-only.ts",
    diffText:
      "diff --git a/alpha-only.ts b/alpha-only.ts\n--- a/alpha-only.ts\n+++ b/alpha-only.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n",
  },
  "ws-git-b": {
    branch: "feat/beta-only",
    file: "beta-only.ts",
    diffText:
      "diff --git a/beta-only.ts b/beta-only.ts\n--- a/beta-only.ts\n+++ b/beta-only.ts\n@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n",
  },
};

const writeRequests: Array<{ ws: string; op: string; ref: string; includeUnstaged: boolean }> = [];

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function waitGate(tag: string): Promise<void> {
  if (!heldTags.has(tag)) return;
  await new Promise<void>((resolve) => {
    pendingGates.push({ tag, resolve });
    stateTick.set(stateTick() + 1);
  });
}

globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (!url.startsWith("https://node.b7supp.test/rpc")) {
    return jsonResponse({ result: {} });
  }
  const body = init?.body ? (JSON.parse(String(init.body)) as { method?: string; params?: Record<string, unknown> }) : {};
  const method = String(body.method ?? "");
  const params = body.params ?? {};
  const ws = String(params.workspace ?? "");

  let isReadOnlyGit = false;
  if (method === "git_exec") {
    const cmds = params.commands as Array<{ argv: string[] }> | undefined;
    const argv = (params.argv ?? []) as string[];
    const firstArg = String(cmds?.[0]?.argv?.[0] ?? argv[0] ?? "");
    isReadOnlyGit =
      firstArg === "status" ||
      firstArg === "rev-parse" ||
      firstArg === "for-each-ref" ||
      firstArg === "symbolic-ref" ||
      firstArg === "config" ||
      firstArg === "log" ||
      firstArg === "diff" ||
      firstArg === "remote";
    if (!isReadOnlyGit) {
      const isCommit = Boolean(cmds?.some((c) => c.argv[0] === "commit"));
      writeRequests.push({
        ws,
        op: isCommit ? "commit" : String(argv[0] ?? ""),
        ref: argv[0] === "push" ? String(argv[argv.length - 1] ?? "") : "",
        includeUnstaged: Boolean(cmds?.some((c) => c.argv[0] === "add")),
      });
      stateTick.set(stateTick() + 1);
    }
  }

  const tag = isReadOnlyGit ? (ws ? `${ws}:git_exec_read` : "git_exec_read") : ws ? `${ws}:${method}` : method;
  const variantSnap = workspaceVariants[ws] ? { ...workspaceVariants[ws] } : null;
  const failCommitSnap = method === "git_exec" && failNextGitCommit;
  const failEvidenceSnap = method === "review_evidence" && failNextReviewEvidence;
  if (failEvidenceSnap) failNextReviewEvidence = false;
  const suggestSnap = suggestReplyText;

  await waitGate(tag);
  if (method === "model_oneshot") {
    await waitGate("model_oneshot");
    return jsonResponse({ result: { text: suggestSnap } });
  }

  if (failEvidenceSnap) {
    return jsonResponse(
      { error: { code: "internal_error", message: "simulated review_evidence read failure" } },
      500,
    );
  }

  if (method === "git_exec") {
    const list = params.commands as Array<{ argv: string[] }> | undefined;
    const argv = (params.argv ?? []) as string[];
    const stdoutFor = (cmdArgv: string[]): string => {
      if (cmdArgv[0] === "status" && cmdArgv.includes("--porcelain=2")) {
        const branch = variantSnap?.branch ?? "";
        return branch ? `# branch.head ${branch}\0` : "# branch.head (detached)\0";
      }
      if (cmdArgv[0] === "remote") return "origin\n";
      return cmdArgv[0] === "commit" ? "abcdef12\n" : "";
    };
    const toB64 = (s: string): string => {
      if (!s) return "";
      const bytes = new TextEncoder().encode(s);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
      return btoa(bin);
    };
    if (failCommitSnap) {
      failNextGitCommit = false;
      return jsonResponse({
        result: list
          ? { results: list.map((_, idx) => ({ exitCode: idx === list.length - 1 ? 1 : 0, stderr: "simulated pre-commit hook rejected" })) }
          : { exitCode: 1, stderr: "simulated git error" },
      });
    }
    return jsonResponse({
      result: list
        ? { results: list.map((c) => ({ exitCode: 0, stdoutBase64: toB64(stdoutFor(c.argv)) })) }
        : { exitCode: 0, stdoutBase64: toB64(stdoutFor(argv)) },
    });
  }

  if (method === "review_evidence" && variantSnap) {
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

  if (method === "git_status" && variantSnap) {
    return jsonResponse({
      result: {
        is_git_repo: true,
        files: [{ path: variantSnap.file, kind: "modified" }],
        truncated: false,
      },
    });
  }

  if (method === "worktree_detect" && variantSnap) {
    return jsonResponse({
      result: { git_installed: true, is_git_repo: true, is_inside_worktree: false },
    });
  }

  if (method === "worktree_branches" && variantSnap) {
    return jsonResponse({
      result: { current: variantSnap.branch, branches: variantSnap.branch ? [variantSnap.branch, "main"] : ["main"] },
    });
  }

  if (method === "fs_list" && variantSnap) {
    return jsonResponse({
      result: { entries: [{ name: variantSnap.file, type: "file", size: 120 }] },
    });
  }

  if (method === "savepoint_list") {
    return jsonResponse({ result: { savepoints: [] } });
  }

  return jsonResponse({ result: {} });
}) as typeof fetch;

function seedAccount(creds: AwbSessionCredentials): void {
  const now = Date.now();
  connectionMode.set("real");
  credentials.set({ ...creds });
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
      id: "ws-git-b",
      name: "git-repo-b",
      kind: "awb",
      rootUri: "awb://ws-git-b",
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
      workspaceId: "ws-git-b",
      title: "Git B 会话",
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
  activeWorkspaceId.set("ws-git-b");
  activeSessionId.set("sess-b");
  rightSidebarOpen.set(true);
  rightSidebarTab.set("diff");
  void refreshReviewEvidence();
  stateTick.set(stateTick() + 1);
}

seedAccount(ACCOUNT_A);

host.on("hold", (raw) => {
  for (const tag of Array.isArray(raw) ? raw : [raw]) {
    heldTags.add(String(tag));
  }
  stateTick.set(stateTick() + 1);
});

host.on("release", (raw) => {
  const target = String(raw ?? "");
  heldTags.delete(target);
  const keep: PendingGate[] = [];
  for (const g of pendingGates) {
    if (g.tag === target || target === "*") g.resolve();
    else keep.push(g);
  }
  pendingGates.length = 0;
  pendingGates.push(...keep);
  stateTick.set(stateTick() + 1);
});

host.on("set-branch", (raw) => {
  const { ws, branch, liveAlso } = raw as { ws: string; branch: string; liveAlso?: boolean };
  if (workspaceVariants[ws]) {
    workspaceVariants[ws].branch = branch;
  }
  if (liveAlso) {
    reviewEvidence.update((ev) => ({ ...ev, branch }));
    void refreshReviewEvidence();
  }
  stateTick.set(stateTick() + 1);
});

host.on("set-git-fail", (flag) => {
  failNextGitCommit = Boolean(flag);
  stateTick.set(stateTick() + 1);
});

host.on("set-evidence-fail", (flag) => {
  failNextReviewEvidence = Boolean(flag);
  stateTick.set(stateTick() + 1);
});

host.on("set-suggest-text", (text) => {
  suggestReplyText = String(text ?? "");
  stateTick.set(stateTick() + 1);
});

host.on("switch-account", (which) => {
  bumpAuthEpoch();
  resetAccountScopedStores();
  if (which === "logout") {
    credentials.set(null);
  } else {
    seedAccount(which === "b" ? ACCOUNT_B : ACCOUNT_A);
  }
  stateTick.set(stateTick() + 1);
});

host.on("clear-writes", () => {
  writeRequests.length = 0;
  stateTick.set(stateTick() + 1);
});

function Harness() {
  const stateJson = () => {
    stateTick();
    const creds = credentials();
    const owner = creds ? accountNamespace(creds) : "demo";
    const wsId = activeWorkspaceId();
    const draft = getGitCommitDraft(owner, wsId);
    const ev = reviewEvidence();
    return JSON.stringify({
      userId: creds?.userId ?? null,
      activeWorkspaceId: wsId,
      reviewBranch: ev.branch,
      draftMessage: draft.message,
      includeUnstaged: draft.includeUnstaged,
      pendingCount: pendingGates.length,
      pendingTags: pendingGates.map((g) => g.tag),
      writeRequests,
      lastOp: lastGitReviewOp(),
    });
  };

  return (
    <View style={{ flex: 1, width: "100%", height: "100%" }}>
      <AppShell />
      <AppToastHost />
      <Text testID="b7-supp-state" style={{ fontSize: 1, height: 1, opacity: 0.01 }}>
        {stateJson()}
      </Text>
    </View>
  );
}

mount(Harness);
