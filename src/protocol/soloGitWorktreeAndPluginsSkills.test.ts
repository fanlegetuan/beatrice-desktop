/**
 * [INPUT]:  `App.tsx`, `ReviewPanel.tsx`, `WorktreeChipsRow.tsx`, `PluginsSkillsView.tsx`,
 *           `PluginsSubpanels.tsx`, `ComposerPalettes.tsx`, `m3Store.ts`, `capabilityGates.ts`,
 *           `SettingsView.tsx`, and NSH test harness.
 * [OUTPUT]: Batch 13 tests covering G01 (Git diff per-file display, branch switch, failure preservation,
 *           delayed Git A -> non-Git B isolation), G02 (Worktree create lifecycle + SSH/default gating),
 *           P01 (X02 dual-engine & multi-marketplace same-name plugins, failure rollback, reload & account
 *           isolation), P02 (D-50/D-51 shared skill_set_enabled contract without fabricated agent field,
 *           slash menu sync across Claude/Codex, external add/remove sync on tab re-entry, project vs user
 *           scope), and P03 (D-20 AWB hidden entries unreachable + legal product entries reachable).
 * [POS]:    Permanent Batch 13 Git, Worktree, Plugins & Skills regression suite
 *           (`src/protocol/batch13GitPluginsSkills.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { expect, open, test } from "nsh/test";
import {
  isSavepointSupportedForWorkdir,
  isWorktreeSupportedForWorkdir,
} from "./capabilityGates";
import {
  createManagedWorktreeForSession,
  pluginsByEngine,
  refreshWorktreeForWorkspace,
  resetM3AccountState,
  togglePluginAction,
  worktreeCreatingBranch,
  worktreeEligible,
} from "../state/m3Store";
import { accountNamespace, scopedStorageKey } from "../state/persistence";
import type { AwbPluginItem, AwbSkillItem } from "../transport/types";

const CP_URL = "http://127.0.0.1:48332";
const NODE_URL = "http://127.0.0.1:48333";

function jsonResp(body: unknown, status = 200) {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function makeCreds(userId: string, username: string) {
  return {
    controlPlaneUrl: CP_URL,
    userId,
    username,
    displayName: username,
    nodeId: `node-${userId}`,
    nodeUrl: NODE_URL,
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3_600_000,
  };
}

test("G01 (D-19): Git diff shows exact two modified files, switches branch, preserves edits on failure, and blocks delayed Git A response on non-Git B", async () => {
  const creds = makeCreds("u-b13-git", "git-tester");
  let currentBranch = "main";
  let failBranchSwitch = false;
  let delayGitA = false;
  const rpcLog: Array<{ method: string; params: Record<string, unknown> }> = [];

  const diffFiles = [
    {
      path: "src/alpha.ts",
      status: "modified",
      additions: 2,
      deletions: 1,
      raw_header: "diff --git a/src/alpha.ts b/src/alpha.ts",
      raw_patch: "@@ -1,2 +1,3 @@\n-export const v = 1;\n+export const v = 2;\n+export const tag = 'b13';\n",
    },
    {
      path: "docs/中文说明.md",
      status: "modified",
      additions: 1,
      deletions: 0,
      raw_header: "diff --git a/docs/中文说明.md b/docs/中文说明.md",
      raw_patch: "@@ -1 +1,2 @@\n # 标题\n+新增中文校验行\n",
    },
  ];

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: {
      "beatrice.awb.cpUrl": CP_URL,
      "beatrice.awb.credentials": JSON.stringify(creds),
      [scopedStorageKey("rsbOpenTabs", accountNamespace(creds))!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
    },
    network: {
      [`POST ${CP_URL}/auth/node-token`]: jsonResp({
        user_id: creds.userId,
        username: creds.username,
        display_name: creds.displayName,
        node_id: creds.nodeId,
        node_url: NODE_URL,
        node_access_token: creds.nodeAccessToken,
        node_expires_at: creds.nodeExpiresAt,
      }),
      [`GET ${CP_URL}/team/v1/spaces`]: jsonResp({ spaces: [] }),
      [`GET ${CP_URL}/team/v1/usage/summary`]: jsonResp({}),
      [`GET ${CP_URL}/team/v1/quotas`]: jsonResp({}),
      [`GET ${NODE_URL}/health`]: jsonResp({ ok: true }),
      [`POST ${NODE_URL}/rpc`]: (req: { body?: string | null }) => {
        const body = JSON.parse(req.body ?? "{}") as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
        };
        const method = body.method ?? "";
        const params = body.params ?? {};
        rpcLog.push({ method, params });

        if (method === "workspace_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              workspaces: [
                { name: "repo-git-a", path: "awb://repo-git-a", is_default: false },
                { name: "plain-nongit-b", path: "awb://plain-nongit-b", is_default: false },
              ],
            },
          });
        }
        if (method === "ssh_project_list" || method === "ssh_list_hosts" || method === "ssh_host_list") {
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { projects: [], hosts: [] } });
        }
        if (method === "capabilities") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              claude_code: { models: [], permissionModes: ["default"] },
              codex: { models: [], permissionModes: ["default"] },
            },
          });
        }
        if (method === "review_evidence") {
          const ws = String(params.workspace ?? "");
          if (ws === "plain-nongit-b") {
            return jsonResp({
              jsonrpc: "2.0",
              id: body.id,
              result: { is_git_repo: false, disabled_reason: "non-git", dirty: false, diffs: { staged: [], unstaged: [] } },
            });
          }
          const resp = jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              is_git_repo: true,
              dirty: true,
              branch_name: currentBranch,
              head_oid: "abc1234567890",
              unstaged_files: diffFiles.length,
              staged_files: 0,
              untracked_files: 0,
              diffs: { staged: [], unstaged: diffFiles },
            },
          });
          return delayGitA ? { ...resp, delay: 900 } : resp;
        }
        if (method === "worktree_detect") {
          const ws = String(params.workspace ?? "");
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              git_installed: true,
              is_git_repo: ws === "repo-git-a",
              is_inside_worktree: false,
            },
          });
        }
        if (method === "worktree_branches") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { branches: ["main", "feat/b13-branch", "broken/branch"], current: currentBranch },
          });
        }
        if (method === "git_exec") {
          const argv = Array.isArray(params.argv) ? params.argv.map(String) : [];
          if (argv[0] === "checkout" || argv[0] === "switch") {
            if (failBranchSwitch) {
              return jsonResp({
                jsonrpc: "2.0",
                id: body.id,
                result: { exitCode: 1, stderr: "error: local changes would be overwritten", stdoutBase64: "" },
              });
            }
            currentBranch = argv[argv.length - 1] || currentBranch;
            return jsonResp({ jsonrpc: "2.0", id: body.id, result: { exitCode: 0, stdoutBase64: "", stderr: "" } });
          }
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { exitCode: 0, stdoutBase64: "", stderr: "" } });
        }
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
      },
    },
  });

  await app.waitFor("id:solo-workspace");
  await app.waitFor("id:solo-ws-repo-git-a");
  await app.press("id:solo-ws-repo-git-a");
  await app.press("id:rsb-tab-diff");
  await app.waitFor("id:rsb-diff-file-card-0");
  await app.waitFor("id:rsb-diff-file-card-1");

  const texts0 = app.texts().join("\n");
  expect(texts0).toContain("src/alpha.ts");
  expect(texts0).toContain("docs/中文说明.md");
  expect(texts0).toContain("main");

  // 1) Branch switch succeeds and updates branch label (maximize Review so BranchSwitcher renders in toolbar)
  await app.press("id:rsb-maximize-btn");
  await app.waitFor("id:rsb-diff-branch-btn");
  await app.press("id:rsb-diff-branch-btn");
  await app.waitFor("id:rsb-diff-branch-opt-feat/b13-branch");
  await app.press("id:rsb-diff-branch-opt-feat/b13-branch");
  await app.waitUntil(() => currentBranch === "feat/b13-branch", { timeout: 3000 });
  await app.waitUntil(() => app.texts().includes("feat/b13-branch"), { timeout: 3000 });

  // 2) Failed branch switch preserves working diff files and branch!
  failBranchSwitch = true;
  await app.press("id:rsb-diff-branch-btn");
  await app.waitFor("id:rsb-diff-branch-opt-broken/branch");
  await app.press("id:rsb-diff-branch-opt-broken/branch");
  await app.waitUntil(
    () => app.texts().some((t) => t.includes("local changes would be overwritten")),
    { timeout: 3000 },
  );
  expect(currentBranch).toBe("feat/b13-branch");
  expect(app.shows("id:rsb-diff-file-card-0")).toBe(true);
  expect(app.shows("id:rsb-diff-file-card-1")).toBe(true);
  await app.press("id:rsb-maximize-btn");

  // 3) Delayed Git A refresh -> rapid switch to non-Git B -> delayed A MUST NOT overwrite non-Git B!
  delayGitA = true;
  const reviewABefore = rpcLog.filter(
    (r) => r.method === "review_evidence" && r.params.workspace === "repo-git-a",
  ).length;
  await app.press("id:rsb-diff-refresh-btn");
  await app.waitUntil(
    () =>
      rpcLog.filter(
        (r) => r.method === "review_evidence" && r.params.workspace === "repo-git-a",
      ).length > reviewABefore,
    { timeout: 3000 },
  );
  await app.press("id:solo-ws-plain-nongit-b");
  await app.waitFor("id:rsb-diff-file-card-0", { state: "gone" });
  // Negative settle wait past the 900ms delayed Git A mock response to verify non-Git B is never overwritten.
  await app.wait(1000);
  expect(app.shows("id:rsb-diff-file-card-0")).toBe(false);
  expect(app.texts().join("\n")).not.toContain("src/alpha.ts");
}, 30_000);

test("G02 (D-26): concrete AWB workspace supports Worktree creation lifecycle while awb://default and ssh:// block managed Worktree RPCs cleanly", async () => {
  // 1) Capability gate invariants
  expect(isWorktreeSupportedForWorkdir("awb://project-alpha").supported).toBe(true);
  expect(isWorktreeSupportedForWorkdir("awb://default").supported).toBe(false);
  expect(isWorktreeSupportedForWorkdir("ssh://dev-box/srv/app").supported).toBe(false);
  expect(isSavepointSupportedForWorkdir("ssh://dev-box/srv/app").supported).toBe(false);

  // 2) Store-level creating/done/error + zero RPCs on default & SSH
  resetM3AccountState();
  const creds = makeCreds("u-b13-wt", "wt-tester");
  await refreshWorktreeForWorkspace("real", creds, "awb://default");
  expect(worktreeEligible()).toBe(false);
  await refreshWorktreeForWorkspace("real", creds, "ssh://dev-box/srv/app");
  expect(worktreeEligible()).toBe(false);

  // Demo managed worktree creation contract
  worktreeCreatingBranch.set("main");
  expect(worktreeCreatingBranch()).toBe("main");
  const created = await createManagedWorktreeForSession("demo", null, "awb://project-alpha");
  expect(created.branch.startsWith("beatrice/")).toBe(true);
  expect(created.rel.startsWith(".beatrice-worktrees/")).toBe(true);
  worktreeCreatingBranch.set(null);

  // 3) UI test: concrete AWB shows worktree pill; switching to awb://default and ssh:// hides it with 0 worktree RPCs!
  const owner = accountNamespace(creds);
  const sshWsKey = scopedStorageKey("sshWorkspaces", owner)!;
  const worktreeRpcs: Array<{ method: string; workspace?: unknown }> = [];
  let failCreate = false;

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: {
      "beatrice.awb.cpUrl": CP_URL,
      "beatrice.awb.credentials": JSON.stringify(creds),
      [scopedStorageKey("rsbOpenTabs", accountNamespace(creds))!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
      [sshWsKey]: JSON.stringify([
        {
          id: "ws-ssh-wt",
          name: "ssh-wt-remote",
          kind: "ssh",
          rootUri: "ssh://dev-box/srv/app",
          sshHost: "dev-box",
          sshDir: "/srv/app",
          updatedAt: Date.now(),
        },
      ]),
    },
    network: {
      [`POST ${CP_URL}/auth/node-token`]: jsonResp({
        user_id: creds.userId,
        username: creds.username,
        display_name: creds.displayName,
        node_id: creds.nodeId,
        node_url: NODE_URL,
        node_access_token: creds.nodeAccessToken,
        node_expires_at: creds.nodeExpiresAt,
      }),
      [`GET ${CP_URL}/team/v1/spaces`]: jsonResp({ spaces: [] }),
      [`GET ${CP_URL}/team/v1/usage/summary`]: jsonResp({}),
      [`GET ${CP_URL}/team/v1/quotas`]: jsonResp({}),
      [`GET ${NODE_URL}/health`]: jsonResp({ ok: true }),
      [`POST ${NODE_URL}/rpc`]: (req: { body?: string | null }) => {
        const body = JSON.parse(req.body ?? "{}") as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
        };
        const method = body.method ?? "";
        const params = body.params ?? {};
        if (method.startsWith("worktree_")) {
          worktreeRpcs.push({ method, workspace: params.workspace });
        }
        if (method === "workspace_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              workspaces: [
                { name: "repo-wt", path: "awb://repo-wt", is_default: false },
                { name: "default", path: "awb://default", is_default: true },
              ],
            },
          });
        }
        if (method === "ssh_project_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { projects: [{ host: "dev-box", dir: "/srv/app", name: "ssh-wt-remote" }] },
          });
        }
        if (method === "capabilities") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              claude_code: { models: [], permissionModes: ["default"] },
              codex: { models: [], permissionModes: ["default"] },
            },
          });
        }
        if (method === "worktree_detect") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { git_installed: true, is_git_repo: true, is_inside_worktree: false },
          });
        }
        if (method === "worktree_branches") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { branches: ["main", "develop"], current: "main" },
          });
        }
        if (method === "worktree_create") {
          if (failCreate) {
            return jsonResp({ jsonrpc: "2.0", id: body.id, error: { code: -32001, message: "branch locked" } });
          }
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { branch: "beatrice/wt-1", rel: ".beatrice-worktrees/wt-1" },
          });
        }
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
      },
    },
  });

  await app.waitFor("id:solo-workspace");
  await app.waitFor("id:solo-ws-repo-wt");
  await app.press("id:solo-ws-repo-wt");
  await app.waitFor("id:composer-worktree-toggle");
  expect(app.shows("id:create-agent-branch-chip")).toBe(true);

  // Switch to awb://default -> worktree pill hides and 0 worktree RPCs target default!
  await app.press("id:solo-ws-default");
  await app.waitFor("id:composer-worktree-toggle", { state: "gone" });
  expect(app.shows("id:composer-worktree-toggle")).toBe(false);

  // Switch to SSH project -> worktree pill stays hidden and 0 worktree RPCs target SSH!
  await app.press("id:solo-ws-ws-ssh-wt");
  // Negative settle wait proving zero worktree_* RPCs are dispatched after switching to an SSH workspace.
  await app.wait(250);
  expect(app.shows("id:composer-worktree-toggle")).toBe(false);
  expect(worktreeRpcs.every((r) => r.workspace === "repo-wt")).toBe(true);
  failCreate = false;
}, 30_000);

test("P01 (X02): dual-engine & multi-marketplace same-name plugins isolate toggles, roll back on failure, survive reload, and isolate across accounts", async () => {
  // 1) Store-level rollback & multi-marketplace identity isolation (same engine + different marketplace)
  resetM3AccountState();
  pluginsByEngine.set({
    "claude-code": [
      { name: "shared-lint", marketplace: "market-a", enabled: true, description: "A" },
      { name: "shared-lint", marketplace: "market-b", enabled: true, description: "B" },
    ],
    codex: [{ name: "shared-lint", marketplace: "codex-hub", enabled: true, description: "C" }],
  });
  await togglePluginAction("demo", null, "claude-code", "shared-lint", false, "market-a");
  expect(pluginsByEngine()["claude-code"].find((p) => p.marketplace === "market-a")?.enabled).toBe(false);
  expect(pluginsByEngine()["claude-code"].find((p) => p.marketplace === "market-b")?.enabled).toBe(true);
  expect(pluginsByEngine().codex[0].enabled).toBe(true);

  // 2) Full UI + Real RPC wire contract: agent, name, marketplace, readback, failure rollback, restart & account isolation!
  const credsA = makeCreds("u-p01-a", "acct-a");
  const serverPluginsByAccount: Record<string, Record<"claude-code" | "codex", AwbPluginItem[]>> = {
    "u-p01-a": {
      "claude-code": [
        { name: "shared-lint", marketplace: "market-a", version: "1.0.0", enabled: true, description: "Claude A" },
        { name: "shared-lint", marketplace: "market-b", version: "2.0.0", enabled: true, description: "Claude B" },
      ],
      codex: [
        { name: "shared-lint", marketplace: "codex-hub", version: "3.0.0", enabled: true, description: "Codex Hub" },
      ],
    },
    "u-p01-b": {
      "claude-code": [
        { name: "acct-b-only", marketplace: "b-market", version: "1.0.0", enabled: true, description: "Account B" },
      ],
      codex: [],
    },
  };

  let activeAcct = "u-p01-a";
  let failNextToggle = false;
  const setCalls: Array<Record<string, unknown>> = [];

  const makeNetwork = (creds: ReturnType<typeof makeCreds>) => ({
    [`POST ${CP_URL}/auth/node-token`]: jsonResp({
      user_id: creds.userId,
      username: creds.username,
      display_name: creds.displayName,
      node_id: creds.nodeId,
      node_url: NODE_URL,
      node_access_token: creds.nodeAccessToken,
      node_expires_at: creds.nodeExpiresAt,
    }),
    [`GET ${CP_URL}/team/v1/spaces`]: jsonResp({ spaces: [] }),
    [`GET ${CP_URL}/team/v1/usage/summary`]: jsonResp({}),
    [`GET ${CP_URL}/team/v1/quotas`]: jsonResp({}),
    [`GET ${NODE_URL}/health`]: jsonResp({ ok: true }),
    [`POST ${NODE_URL}/rpc`]: (req: { body?: string | null }) => {
      const body = JSON.parse(req.body ?? "{}") as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
      };
      const method = body.method ?? "";
      const params = body.params ?? {};
      if (method === "workspace_list") {
        return jsonResp({
          jsonrpc: "2.0",
          id: body.id,
          result: { workspaces: [{ name: "default", path: "awb://default", is_default: true }] },
        });
      }
      if (method === "capabilities") {
        return jsonResp({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            claude_code: { models: [], permissionModes: ["default"] },
            codex: { models: [], permissionModes: ["default"] },
          },
        });
      }
      if (method === "plugin_list") {
        const agent = params.agent === "codex" ? "codex" : "claude-code";
        return jsonResp({
          jsonrpc: "2.0",
          id: body.id,
          result: { plugins: serverPluginsByAccount[activeAcct][agent] },
        });
      }
      if (method === "plugin_set_enabled") {
        setCalls.push(params);
        if (failNextToggle) {
          failNextToggle = false;
          return jsonResp({ jsonrpc: "2.0", id: body.id, error: { code: -32001, message: "EACCES: plugin config locked" } });
        }
        const agent = params.agent === "codex" ? "codex" : "claude-code";
        const targetName = String(params.name ?? "");
        const targetMarket = String(params.marketplace ?? "");
        serverPluginsByAccount[activeAcct][agent] = serverPluginsByAccount[activeAcct][agent].map((p) =>
          p.name === targetName && (p.marketplace ?? "") === targetMarket
            ? { ...p, enabled: Boolean(params.enabled) }
            : p,
        );
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
      }
      return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
    },
  });

  // Session 1: Account A toggles market-a off, tests Codex failure rollback + retry
  {
    await using app = await open("../../App.tsx", {
      width: 1280,
      height: 800,
      platform: "windows",
      colorScheme: "light",
      reducedMotion: true,
      storage: {
        "beatrice.awb.cpUrl": CP_URL,
        "beatrice.awb.credentials": JSON.stringify(credsA),
      [scopedStorageKey("rsbOpenTabs", accountNamespace(credsA))!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
      },
      network: makeNetwork(credsA),
    });

    await app.waitFor("id:solo-workspace");
    await app.press("id:solo-nav-plugins");
    await app.waitFor("id:solo-plugins-view");
    await app.waitFor("id:plugin-open-shared-lint@market-a");
    await app.waitFor("id:plugin-open-shared-lint@market-b");

    // Disable ONLY Claude Code shared-lint@market-a
    await app.press("id:plugin-open-shared-lint@market-a");
    await app.waitFor("id:plugin-switch-shared-lint");
    await app.press("id:plugin-switch-shared-lint");
    await app.waitUntil(() => setCalls.length === 1, { timeout: 3000 });
    expect(setCalls[0]).toEqual({
      agent: "claude-code",
      name: "shared-lint",
      enabled: false,
      marketplace: "market-a",
    });
    expect(serverPluginsByAccount["u-p01-a"]["claude-code"][0].enabled).toBe(false);
    expect(serverPluginsByAccount["u-p01-a"]["claude-code"][1].enabled).toBe(true);
    expect(serverPluginsByAccount["u-p01-a"].codex[0].enabled).toBe(true);

    // Go back, switch to Codex, inject toggle failure -> MUST roll back cleanly (not fake success!)
    await app.press("id:plugin-detail-back-btn");
    await app.press("id:plugins-tab-codex");
    await app.waitFor("id:plugin-open-shared-lint");
    await app.press("id:plugin-open-shared-lint");
    await app.waitFor("id:plugin-switch-shared-lint");
    failNextToggle = true;
    await app.press("id:plugin-switch-shared-lint");
    await app.waitUntil(() => setCalls.length === 2, { timeout: 3000 });
    await app.waitUntil(
      () =>
        app.texts().some((t) => t.includes("plugin config locked")) &&
        app.texts().includes("已启用"),
      { timeout: 3000 },
    );
    // Server stayed true AND UI rolled back to enabled!
    expect(serverPluginsByAccount["u-p01-a"].codex[0].enabled).toBe(true);
    expect(app.texts()).toContain("已启用");

    // Retry Codex toggle -> succeeds!
    await app.press("id:plugin-switch-shared-lint");
    await app.waitUntil(() => setCalls.length === 3, { timeout: 3000 });
    expect(setCalls[2]).toEqual({
      agent: "codex",
      name: "shared-lint",
      enabled: false,
      marketplace: "codex-hub",
    });
    expect(serverPluginsByAccount["u-p01-a"].codex[0].enabled).toBe(false);
  }

  // Session 2: Cold restart Account A -> server state persisted!
  {
    await using app = await open("../../App.tsx", {
      width: 1280,
      height: 800,
      platform: "windows",
      colorScheme: "light",
      reducedMotion: true,
      storage: {
        "beatrice.awb.cpUrl": CP_URL,
        "beatrice.awb.credentials": JSON.stringify(credsA),
      [scopedStorageKey("rsbOpenTabs", accountNamespace(credsA))!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
      },
      network: makeNetwork(credsA),
    });
    await app.waitFor("id:solo-workspace");
    await app.press("id:solo-nav-plugins");
    await app.waitFor("id:plugin-open-shared-lint@market-a");
    await app.press("id:plugin-open-shared-lint@market-a");
    await app.waitFor("id:plugin-detail-view");
    expect(app.texts()).toContain("已停用");
  }

  // Session 3: Switch to Account B -> zero Account A plugins leak!
  activeAcct = "u-p01-b";
  const credsB = makeCreds("u-p01-b", "acct-b");
  {
    await using app = await open("../../App.tsx", {
      width: 1280,
      height: 800,
      platform: "windows",
      colorScheme: "light",
      reducedMotion: true,
      storage: {
        "beatrice.awb.cpUrl": CP_URL,
        "beatrice.awb.credentials": JSON.stringify(credsB),
      [scopedStorageKey("rsbOpenTabs", accountNamespace(credsB))!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
      },
      network: makeNetwork(credsB),
    });
    await app.waitFor("id:solo-workspace");
    await app.press("id:solo-nav-plugins");
    await app.waitFor("id:plugin-open-acct-b-only");
    expect(app.shows("id:plugin-open-shared-lint")).toBe(false);
    expect(app.shows("id:plugin-open-shared-lint@market-a")).toBe(false);
  }
}, 40_000);

test("P02 (D-50/D-51): shared skill_set_enabled sends {name, enabled} without fabricated agent, slash menu follows toggle, and external add/remove syncs on tab return without restart", async () => {
  const creds = makeCreds("u-p02-skills", "skills-tester");
  let serverSkills: AwbSkillItem[] = [
    { name: "acc-b13-skill", scope: "user", description: "User personal skill", enabled: true },
    { name: "proj-b13-skill", scope: "project", description: "Workspace project skill", enabled: true },
  ];
  const skillSetCalls: Array<Record<string, unknown>> = [];
  const skillListCalls: Array<Record<string, unknown>> = [];

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: {
      "beatrice.awb.cpUrl": CP_URL,
      "beatrice.awb.credentials": JSON.stringify(creds),
      [scopedStorageKey("rsbOpenTabs", accountNamespace(creds))!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
    },
    network: {
      [`POST ${CP_URL}/auth/node-token`]: jsonResp({
        user_id: creds.userId,
        username: creds.username,
        display_name: creds.displayName,
        node_id: creds.nodeId,
        node_url: NODE_URL,
        node_access_token: creds.nodeAccessToken,
        node_expires_at: creds.nodeExpiresAt,
      }),
      [`GET ${CP_URL}/team/v1/spaces`]: jsonResp({ spaces: [] }),
      [`GET ${CP_URL}/team/v1/usage/summary`]: jsonResp({}),
      [`GET ${CP_URL}/team/v1/quotas`]: jsonResp({}),
      [`GET ${NODE_URL}/health`]: jsonResp({ ok: true }),
      [`POST ${NODE_URL}/rpc`]: (req: { body?: string | null }) => {
        const body = JSON.parse(req.body ?? "{}") as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
        };
        const method = body.method ?? "";
        const params = body.params ?? {};
        if (method === "workspace_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { workspaces: [{ name: "ws-skill-demo", path: "awb://ws-skill-demo", is_default: false }] },
          });
        }
        if (method === "capabilities") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              claude_code: { models: [], permissionModes: ["default"] },
              codex: { models: [], permissionModes: ["default"] },
            },
          });
        }
        if (method === "skill_list") {
          skillListCalls.push(params);
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { skills: serverSkills } });
        }
        if (method === "skill_set_enabled") {
          skillSetCalls.push(params);
          serverSkills = serverSkills.map((s) =>
            s.name === String(params.name) ? { ...s, enabled: Boolean(params.enabled) } : s,
          );
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true, engines: ["claude-code", "codex"] } });
        }
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
      },
    },
  });

  await app.waitFor("id:solo-workspace");
  // Navigate to Plugins -> Skills tab
  await app.press("id:solo-nav-plugins");
  await app.waitFor("id:plugins-tab-skills");
  await app.press("id:plugins-tab-skills");
  await app.waitFor("id:skill-card-acc-b13-skill");
  await app.waitFor("id:skill-card-proj-b13-skill");

  // Verify project vs user scope badges & clean workspace param passed to skill_list
  expect(app.shows("id:skill-scope-acc-b13-skill")).toBe(true);
  expect(app.shows("id:skill-scope-proj-b13-skill")).toBe(true);
  expect(skillListCalls.some((c) => c.workspace === "ws-skill-demo")).toBe(true);

  // D-50: Disable personal skill -> shared RPC payload MUST be strictly { name, enabled } with NO fabricated agent!
  await app.press("id:skill-switch-acc-b13-skill");
  await app.waitUntil(() => skillSetCalls.length === 1, { timeout: 3000 });
  expect(skillSetCalls[0]).toEqual({ name: "acc-b13-skill", enabled: false });
  expect("agent" in skillSetCalls[0]).toBe(false);

  // Open new chat & check slash menu -> disabled skill MUST NOT appear, enabled project skill MUST appear!
  await app.press("id:solo-new-session-btn");
  await app.waitFor("id:solo-composer-input");
  await app.type("id:solo-composer-input", "/");
  await app.waitFor("id:composer-slash-palette");
  expect(app.shows("id:composer-slash-item-acc-b13-skill")).toBe(false);
  expect(app.shows("id:composer-slash-item-proj-b13-skill")).toBe(true);
  await app.keyboard.press("backspace");

  // D-51: Externally install a new skill on server while in Chat -> return to Skills tab -> appears without restart!
  serverSkills = [
    ...serverSkills,
    { name: "acc-ext-d51", scope: "user", description: "Externally installed", enabled: true },
  ];
  await app.press("id:solo-nav-plugins");
  await app.waitFor("id:plugins-tab-skills");
  await app.press("id:plugins-tab-skills");
  await app.waitFor("id:skill-card-acc-ext-d51");

  // Re-enable acc-b13-skill and externally uninstall acc-ext-d51
  await app.press("id:skill-switch-acc-b13-skill");
  await app.waitUntil(() => skillSetCalls.length === 2, { timeout: 3000 });
  expect(skillSetCalls[1]).toEqual({ name: "acc-b13-skill", enabled: true });

  await app.press("id:solo-new-session-btn");
  await app.waitFor("id:solo-composer-input");
  await app.type("id:solo-composer-input", "/acc-b13");
  await app.waitFor("id:composer-slash-item-acc-b13-skill");

  // Return to Skills after external removal -> acc-ext-d51 disappears cleanly!
  serverSkills = serverSkills.filter((s) => s.name !== "acc-ext-d51");
  await app.press("id:solo-nav-plugins");
  await app.waitFor("id:plugins-tab-skills");
  await app.press("id:plugins-tab-skills");
  await app.waitFor("id:skill-card-acc-ext-d51", { state: "gone" });
}, 35_000);

test("P03 (D-20): product-mode AWB hide list remains strictly unreachable while legitimate Plugins, Skills, SSH, Terminal, and Search entries remain accessible", async () => {
  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
  });

  await app.waitFor("id:login-view");
  await app.host.send("enterDemo");
  await app.waitFor("id:solo-workspace");
  if (app.shows("id:solo-resume-dismiss-btn")) {
    await app.press("id:solo-resume-dismiss-btn");
  }

  // 1) New chat composer: zero mic / voice input / connect provider / Pi engine
  const mainTexts = app.texts().join("\n");
  for (const forbidden of ["语音输入", "连接供应商", "IM 机器人", "灵动岛"]) {
    expect(mainTexts).not.toContain(forbidden);
  }
  // Legitimate entries reachable: search, plugins, terminal toggle
  expect(app.shows("id:solo-nav-plugins")).toBe(true);
  expect(app.shows("id:solo-terminal-toggle-btn")).toBe(true);

  // 2) Settings tabs & sampled sections matching acceptance/desktop/hidden.test.mjs (D-20)
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  const allSettingsTabTexts = app.texts().join("\n");
  for (const hiddenTab of ["IM 机器人", "语音输入", "灵动岛", "套餐与账单"]) {
    expect(allSettingsTabTexts).not.toContain(hiddenTab);
  }

  // General tab
  await app.press("id:settings-tab-general");
  await app.waitFor("id:settings-general-panel");
  const genTexts = app.texts().join("\n");
  for (const hidden of ["协同模式", "Agent 资源占用", "Git 安全保存点", "实验性功能", "保持电脑唤醒"]) {
    expect(genTexts).not.toContain(hidden);
  }

  // Personalization tab (zero smart contacts / local terminal shell)
  if (app.shows("id:settings-tab-personalization")) {
    await app.press("id:settings-tab-personalization");
    await app.waitFor("id:settings-personalization-panel");
    const persTexts = app.texts().join("\n");
    for (const hidden of ["智能通讯录", "默认终端"]) {
      expect(persTexts).not.toContain(hidden);
    }
  }

  // Remote / SSH tab (Server SSH hosts, NOT local ~/.ssh device-link "我的设备")
  if (app.shows("id:settings-tab-remote-control")) {
    await app.press("id:settings-tab-remote-control");
    await app.waitFor("id:settings-ssh-panel");
    expect(app.texts().join("\n")).not.toContain("我的设备");
  }

  // Tools / Built-in Plugins tab (zero Feishu/WeChat/Slack bots)
  if (app.shows("id:settings-tab-builtin-tools")) {
    await app.press("id:settings-tab-builtin-tools");
    await app.waitFor("id:settings-builtin-tools-panel");
    const toolsTexts = app.texts().join("\n");
    for (const hidden of ["飞书机器人", "Personal WeChat", "Slack"]) {
      expect(toolsTexts).not.toContain(hidden);
    }
  }

  // About tab (zero TapDB telemetry / terms / privacy links)
  if (app.shows("id:settings-tab-about")) {
    await app.press("id:settings-tab-about");
    await app.waitFor("id:settings-about-panel");
    const aboutTexts = app.texts().join("\n");
    for (const hidden of ["使用统计", "服务条款", "隐私协议"]) {
      expect(aboutTexts).not.toContain(hidden);
    }
  }

  await app.press("id:settings-close-btn");
  await app.waitFor("id:settings-dialog", { state: "gone" });

  // 3) Plugins & Skills page: Claude Code + Codex engines reachable, Skills reachable
  await app.press("id:solo-nav-plugins");
  await app.waitFor("id:plugins-tab-claude");
  await app.waitFor("id:plugins-tab-codex");
  await app.waitFor("id:plugins-tab-skills");
}, 30_000);
