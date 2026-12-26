import { expect, open, test } from "nsh/test";

async function enterDemo(app: Awaited<ReturnType<typeof open>>) {
  await app.waitFor("id:login-view");
  await app.host.send("enterDemo");
}

test("shows validation error on missing credentials or invalid control plane URL", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
  });

  expect(app.shows("id:login-view")).toBe(true);
  await app.press("id:login-submit-btn");
  expect(app.shows("id:login-error-banner")).toBe(true);
  expect(app.texts().join("\n")).toContain("请输入用户名和密码");

  await app.clear("id:login-cp-url");
  await app.type("id:login-cp-url", "ftp://invalid");
  await app.press("id:login-submit-btn");
  expect(app.texts().join("\n")).toContain("http://");
});

test("signs in against Control Plane HTTP + full Node RPCs (both engines, FS, diff, quota, SSH) + ADR-0030 Team catalog", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
    network: {
      "POST http://127.0.0.1:8000/auth/login": {
        status: 200,
        body: {
          result: {
            user: { id: "u-1", username: "allen", display_name: "Allen" },
            node: { id: "node-1", url: "https://node.test" },
            node_token: "tok-123",
            node_token_expires_at: Date.now() + 3600_000,
          },
        },
      },
      "POST https://node.test/rpc": (req) => {
        const parsed = JSON.parse(req.body || "{}") as {
          method: string;
          params?: Record<string, unknown>;
        };
        if (parsed.method === "workspace_list") {
          return { status: 200, body: { result: { workspaces: [{ name: "beatrice-ws" }] } } };
        }
        if (parsed.method === "agent_capabilities") {
          const agent = parsed.params?.agent;
          if (agent === "codex") {
            return {
              status: 200,
              body: {
                result: {
                  defaultModel: "gpt-5.4",
                  availableModels: [{ id: "gpt-5.4", displayName: "GPT-5.4 Server" }],
                  permissionModes: ["default", "acceptEdits", "plan"],
                },
              },
            };
          }
          return {
            status: 200,
            body: {
              result: {
                defaultModel: "claude-sonnet-4-6",
                availableModels: [{ id: "claude-sonnet-4-6", displayName: "Claude Sonnet 4.6" }],
                permissionModes: ["default", "acceptEdits", "plan"],
                hasFastMode: true,
              },
            },
          };
        }
        if (parsed.method === "quota_status") {
          return {
            status: 200,
            body: { result: { limit: 100, used: 12.5, resetsAt: null, exceeded: false } },
          };
        }
        if (parsed.method === "ssh_host_list") {
          return {
            status: 200,
            body: {
              result: {
                hosts: [{ id: "lab-227", host: "192.0.2.11", port: 22, user: "root", auth: "key" }],
              },
            },
          };
        }
        if (parsed.method === "fs_list") {
          return {
            status: 200,
            body: {
              result: {
                entries: [
                  { name: "src", type: "dir", size: 0 },
                  { name: "README.md", type: "file", size: 512 },
                ],
              },
            },
          };
        }
        if (parsed.method === "fs_read") {
          return {
            status: 200,
            body: {
              result: { path: "README.md", content: "# Live Server File Content", size: 26 },
            },
          };
        }
        if (parsed.method === "review_evidence") {
          return {
            status: 200,
            body: {
              result: {
                is_git_repo: true,
                dirty: true,
                branch_name: "feat/m1",
                staged_files: ["a.ts"],
                unstaged_files: ["b.ts"],
                untracked_files: [],
                diffs: {
                  staged: "--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new",
                  unstaged: "--- a/b.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-x\n+y",
                },
              },
            },
          };
        }
        return { status: 200, body: { result: {} } };
      },
      "GET http://127.0.0.1:8000/team/v1/spaces": {
        status: 200,
        body: {
          spaces: [{ id: "sp-1", name: "Engineering", slug: "eng", role: "owner", issue_prefix: "BEA" }],
        },
      },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/members": {
        status: 200,
        body: { members: [{ id: "u-1", name: "allen", display_name: "Allen" }] },
      },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/employees*": {
        status: 200,
        body: { employees: [{ id: "emp-1", name: "amadeus", display_name: "Amadeus Catalog Name" }] },
      },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/squads": { status: 200, body: { squads: [] } },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/statuses": { status: 200, body: { statuses: [] } },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/labels": { status: 200, body: { labels: [] } },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/projects": {
        status: 200,
        body: { projects: [{ id: "p-1", name: "Real Project", status: "active", open_issues: 1 }] },
      },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/issues": {
        status: 200,
        body: {
          issues: [
            {
              id: "iss-9",
              space_id: "sp-1",
              identifier: "BEA-99",
              title: "Real REST Issue Item",
              status_name: "Open",
              priority: "high",
              assignee_id: "emp-1",
              assignee_type: "employee",
            },
          ],
        },
      },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/goals": { status: 200, body: { goals: [] } },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/autopilots": {
        status: 200,
        body: { autopilots: [{ id: "ap-9", name: "Nightly Cron", cron: "0 2 * * *", enabled: true }] },
      },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/skills": { status: 200, body: { skills: [] } },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/chats": { status: 200, body: { chats: [] } },
      "GET http://127.0.0.1:8000/team/v1/spaces/sp-1/inbox": {
        status: 200,
        body: {
          items: [
            {
              id: "inb-1",
              issue_id: "iss-9",
              unread: true,
              issue: {
                id: "iss-9",
                title: "Verify Control Plane auth session",
                identifier: "BEA-9",
                status_name: "Open",
                priority: "high",
                description: "Real HTTP + SSE check",
              },
            },
          ],
        },
      },
      "GET http://127.0.0.1:8000/team/v1/issues/iss-9": {
        status: 200,
        body: {
          id: "iss-9",
          space_id: "sp-1",
          identifier: "BEA-9",
          title: "Verify Control Plane auth session",
          description: "Real HTTP + SSE check",
          status_name: "Open",
          priority: "high",
          assignee_id: "emp-1",
          assignee_type: "employee",
          assignee_name: "Stale Assignee Name",
          updated_at: "just now",
        },
      },
      "GET http://127.0.0.1:8000/team/v1/issues/iss-9/comments": {
        status: 200,
        body: { comments: [] },
      },
      "GET http://127.0.0.1:8000/team/v1/events": {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: 'data: {"type":"ready"}\n\n',
        open: true,
      },
      "POST http://127.0.0.1:8000/auth/logout": { status: 200, body: { ok: true } },
    },
  });

  await app.type("id:login-username", "allen");
  await app.type("id:login-password", "secret-pass");
  await app.press("id:login-submit-btn");

  await app.waitFor("id:app-shell");
  expect(app.shows("id:solo-workspace")).toBe(true);
  await app.waitUntil(
    () => {
      const t = app.texts().join("\n");
      return t.includes("beatrice-ws") && t.includes("12.5 / 100");
    },
    { timeout: 5000 },
  );
  expect(app.texts().join("\n")).toContain("beatrice-ws");
  expect(app.texts().join("\n")).toContain("12.5 / 100");

  // R24 real-mode regressions:
  // 1) AWB 0-message session stays nested under its workspace folder (never leaks into unclassified drafts)
  expect(app.shows("id:solo-unclassified-drafts")).toBe(false);
  await app.waitFor("id:solo-ws-beatrice-ws");
  await app.waitFor("beatrice-ws 会话");
  // Security (Critical #1): initial session ID must not be deterministic `sess-beatrice-ws`
  expect(app.shows("id:solo-session-sess-beatrice-ws")).toBe(false);
  const realWsRect = app.layout("id:solo-ws-beatrice-ws");
  const realSessRect = app.layout("beatrice-ws 会话");
  expect(Boolean(realWsRect && realSessRect && realSessRect.y > realWsRect.y)).toBe(true);
  // 2) Real-mode AWB ModelSelector opens StandardModelDropdown without "+ Configure models"
  await app.press("id:solo-model-select");
  await app.waitFor("id:standard-model-panel");
  expect(app.shows("id:model-selector-connect-btn")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:standard-model-panel"), { timeout: 2000 });

  // Verify real FS listing + read in Right Sidebar Files tab (Real mode opens sidebar on demand)
  if (!app.shows("id:right-sidebar")) {
    await app.press("id:toggle-right-sidebar-btn");
    await app.waitFor("id:right-sidebar");
  }
  if (app.shows("id:rsb-tab-files")) {
    await app.press("id:rsb-tab-files");
  } else if (app.shows("id:rsb-empty-open-files")) {
    await app.press("id:rsb-empty-open-files");
  } else {
    await app.press("id:rsb-add-tab-btn");
    await app.waitFor("id:rsb-add-tab-item-files");
    await app.press("id:rsb-add-tab-item-files");
  }
  await app.waitFor("id:rsb-file-README.md");
  await app.press("id:rsb-file-README.md");
  await app.waitUntil(() => app.texts().join("\n").includes("Live Server File Content"));

  // Verify real Diff review_evidence branch badge (maximize Review so BranchSwitcher shows in toolbar)
  if (app.shows("id:rsb-tab-diff")) {
    await app.press("id:rsb-tab-diff");
  } else {
    await app.press("id:rsb-add-tab-btn");
    await app.waitFor("id:rsb-add-tab-item-diff");
    await app.press("id:rsb-add-tab-item-diff");
  }
  await app.press("id:rsb-maximize-btn");
  await app.waitFor("id:rsb-diff-branch-btn");
  expect(app.texts().join("\n")).toContain("feat/m1");
  await app.press("id:rsb-maximize-btn");

  // Verify Team ADR-0030 catalog actor resolution + real Issues/Autopilots REST load
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switch-team");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-issue-detail");
  expect(app.texts().join("\n")).toContain("Amadeus Catalog Name");

  await app.press("id:team-nav-issues");
  await app.waitFor("id:team-issues-board");
  expect(app.texts().join("\n")).toContain("Real REST Issue Item");

  await app.press("id:team-nav-autopilots");
  await app.waitFor("id:team-autopilots-list");
  expect(app.texts().join("\n")).toContain("Nightly Cron");
});

test("walks through Solo M1 interactions, Right Sidebar FS navigation, WebView modal guard, AWB Settings, Team RichEditor, and Logout", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
  });

  // 1. Explicit Local Interactive Demo entry + ResizablePanelGroup layout
  await enterDemo(app);
  await app.waitFor("id:solo-workspace");
  expect(app.shows("id:app-resizable-layout")).toBe(true);
  expect(app.shows("id:mermaid-diagram-card")).toBe(true);

  // 2. Completed turn folds thinking + tools into one work group above the reply (upstream WorkGroupBlock),
  //    then Collapsible Thinking Card + ToolCall + Approval (Allow for session)
  expect(app.shows("id:solo-work-group-msg-demo-a1")).toBe(true);
  expect(app.shows("id:thinking-toggle-msg-demo-a1:thinking-0")).toBe(false);
  await app.press("id:solo-work-group-toggle-msg-demo-a1");
  await app.waitFor("id:solo-work-group-body-msg-demo-a1");
  await app.press("id:thinking-toggle-msg-demo-a1:thinking-0");
  expect(app.shows("id:thinking-body-msg-demo-a1:thinking-0")).toBe(true);
  await app.press("id:tool-toggle-tc-1");
  await app.waitFor("id:rsb-file-preview");
  await app.press("id:solo-approve-session-btn");
  expect(app.shows("id:solo-approval-card")).toBe(false);

  // 3. Empty session renders NewChatHomeView + suggestions, Create Workspace & switch back
  await app.press("id:solo-session-sess-demo-2");
  await app.waitFor("id:solo-home-view");
  expect(app.shows("id:home-brand-lockup")).toBe(true);
  await app.press("id:home-suggestion-0");
  await app.press("id:solo-pinned-sess-demo-1");
  await app.waitFor("id:mermaid-diagram-card");

  await app.press("id:solo-projects-add-btn");
  await app.waitFor("id:solo-new-ws-input");
  await app.type("id:solo-new-ws-input", "ws-new-nsh");
  await app.press("id:solo-new-ws-btn");
  await app.waitFor("id:solo-ws-ws-new-nsh");
  expect(app.shows("id:solo-ws-ws-new-nsh")).toBe(true);

  // 3b. Workspace archive/files demo import + workspace delete confirmation
  await app.press("id:solo-projects-add-btn");
  await app.waitFor("id:solo-import-ws-btn");
  await app.press("id:solo-import-ws-btn");
  await app.waitFor("id:solo-import-ws-name");
  await app.type("id:solo-import-ws-name", "demo-import-ws");
  await app.press("id:solo-import-ws-demo-btn");
  await app.waitFor("id:solo-ws-demo-import-ws");

  await app.hover("id:solo-ws-demo-import-ws");
  await app.press("id:solo-ws-menu-demo-import-ws");
  await app.waitFor("id:solo-ws-delete-demo-import-ws");
  await app.press("id:solo-ws-delete-demo-import-ws");
  await app.waitFor("id:solo-awb-delete-confirm-input");
  await app.type("id:solo-awb-delete-confirm-input", "demo-import-ws");
  await app.press("id:solo-awb-delete-submit");
  await app.waitFor("id:solo-ws-demo-import-ws", { state: "gone" });
  expect(app.shows("id:solo-ws-demo-import-ws")).toBe(false);

  await app.press("id:solo-ws-ws-beatrice");
  await app.press("id:solo-pinned-sess-demo-1");

  // 3c. Task Tags assign, create, and cross-project sidebar filter (D-56 context menu -> 260px editor)
  expect(app.shows("id:solo-session-tags-sess-demo-1")).toBe(true);
  await app.rightClick("id:solo-pinned-sess-demo-1");
  await app.waitFor("id:session-menu-tag-more");
  await app.press("id:session-menu-tag-more");
  await app.waitFor("id:session-tag-editor-add-btn");
  await app.press("id:session-tag-editor-add-btn");
  await app.waitFor("id:session-tag-editor-create-input");
  await app.press("id:session-tag-editor-color-teal");
  await app.type("id:session-tag-editor-create-input", "NSH-Release");
  await app.press("id:session-tag-editor-create-submit");
  expect(app.texts().join("\n")).toContain("NSH-Release");
  await app.press("id:session-tag-editor-done-btn");
  await app.press("id:solo-projects-filter-btn");
  await app.waitFor("id:solo-tag-filter-bar");
  expect(app.shows("id:solo-tag-filter-bar")).toBe(true);
  await app.press("id:solo-tag-filter-tag-bug");
  expect(app.shows("id:solo-pinned-sess-demo-1")).toBe(false);
  await app.press("id:solo-tag-filter-clear");
  expect(app.shows("id:solo-pinned-sess-demo-1")).toBe(true);
  if (app.shows("id:solo-tag-filter-bar")) {
    await app.keyboard.press("escape");
  }

  // 3d. Find-in-Page bar toggle, match counter, and close
  await app.keyboard.press("control+f");
  await app.waitFor("id:solo-find-bar");
  await app.type("id:find-in-page-input", "Mermaid");
  await app.waitFor("id:find-in-page-count");
  await app.press("id:find-next-btn");
  await app.press("id:find-close-btn");
  expect(app.shows("id:solo-find-bar")).toBe(false);
  expect(app.shows("id:find-match-badge-msg-2")).toBe(false);

  // 4. Solo Goal Banner + Worktree Toggle + Slash Palette + IME composition + Streaming
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:composer-plus-goal-btn");
  await app.press("id:composer-plus-goal-btn");
  await app.type("id:solo-goal-input", "验证 M3 目标卡与快照链路");
  await app.press("id:solo-goal-save-btn");
  await app.waitFor("id:solo-goal-banner");

  await app.type("id:solo-composer-input", "/");
  await app.waitFor("id:composer-slash-palette");
  expect(app.shows("id:composer-slash-palette")).toBe(true);
  await app.press("id:composer-slash-item-plan");
  await app.clear("id:solo-composer-input");

  await app.press("id:composer-worktree-toggle");

  await app.compose("id:solo-composer-input", "nihao");
  // As upstream: the input says nothing of its own while pinyin is being typed.
  expect(app.shows("id:solo-ime-indicator")).toBe(false);
  await app.compose("id:solo-composer-input", "");

  await app.clear("id:solo-composer-input");
  await app.type("id:solo-composer-input", "[slow-demo] 验证中文流式输出");
  await app.press("id:solo-send-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("验证中文流式输出"), {
    timeout: 5000,
  });
  await app.waitFor("id:solo-running-token-pill");
  await app.press("id:solo-stop-btn");
  await app.waitUntil(() => !app.shows("id:solo-running-token-pill"), {
    timeout: 3000,
  });

  // 4b. Automations & Plugins/Skills Views (D-23 / A01: SSH hides script/prehook, explains limit, auto-sanitizes to valid agent task)
  await app.press("id:solo-nav-automations");
  await app.waitFor("id:solo-automations-view");
  await app.press("id:auto-new-toggle-btn");
  await app.press("id:auto-new-mode-script");
  await app.type("id:auto-new-name", "SSH Gate Test");
  await app.type("id:auto-new-prompt", "ls -la");
  await app.press("id:auto-new-ws");
  await app.press("text:ssh://dev-227/srv/beatrice (ssh)");
  expect(app.shows("id:auto-new-mode-script")).toBe(false);
  expect(app.shows("id:auto-new-prehook")).toBe(false);
  expect(app.shows("id:auto-ssh-unsupported-notice")).toBe(true);
  await app.press("id:auto-new-submit");
  await app.waitUntil(() => !app.shows("id:auto-form-panel"), { timeout: 2000 });
  expect(app.texts().join("\n")).toContain("SSH Gate Test");

  await app.press("id:solo-nav-plugins");
  await app.waitFor("id:solo-plugins-view");
  await app.press("id:plugins-tab-codex");
  expect(app.texts().join("\n")).toContain("codex-refactor-kit");
  await app.press("id:plugins-tab-skills");
  await app.waitFor("id:skills-add-btn");
  await app.press("id:skills-add-btn");
  await app.waitFor("id:add-pkg-method-manual");
  await app.press("id:add-pkg-method-manual");
  await app.waitFor("id:skill-new-name");
  await app.type("id:skill-new-name", "nsh-custom-skill");
  await app.clear("id:skill-new-content");
  await app.type("id:skill-new-content", "# NSH Custom Skill\nVerify dual-engine parity.");
  await app.press("id:skill-new-submit");
  await app.waitFor("id:skill-card-nsh-custom-skill");
  expect(app.shows("id:skill-card-nsh-custom-skill")).toBe(true);
  await app.waitFor("id:app-toast-stack");

  // 4c. ConfirmDialog cancels cleanly & confirms destructive Skill uninstall
  await app.press("id:skill-uninstall-nsh-custom-skill");
  await app.waitFor("id:confirm-dialog");
  await app.press("id:confirm-dialog-cancel");
  expect(app.shows("id:confirm-dialog")).toBe(false);
  expect(app.shows("id:skill-card-nsh-custom-skill")).toBe(true);

  await app.press("id:skill-uninstall-nsh-custom-skill");
  await app.waitFor("id:confirm-dialog");
  await app.press("id:confirm-dialog-confirm");
  expect(app.shows("id:skill-card-nsh-custom-skill")).toBe(false);

  await app.press("id:solo-pinned-sess-demo-1");
  await app.waitFor("id:solo-session-more-btn");
  await app.press("id:solo-session-more-btn");
  await app.waitFor("id:solo-menu-pin");
  await app.press("id:solo-menu-pin");

  // 5. Right sidebar: Diff (+ git status & branch switch), Savepoints (+ preview & delete), Files (+ grep/download), Subagents, Tasks (no agent!), SideChat, WebView modal guard
  await app.press("id:rsb-tab-diff");
  expect(app.shows("id:right-sidebar-diff")).toBe(true);
  // The tree needs a wide panel (trigger moves into More menu when narrow).
  if (app.shows("id:rsb-diff-files-trigger")) {
    await app.press("id:rsb-diff-files-trigger");
  } else {
    await app.press("id:rsb-diff-more-btn");
    await app.waitFor("id:rsb-diff-more-tree");
    await app.press("id:rsb-diff-more-tree");
  }
  expect(app.shows("id:rsb-diff-git-status")).toBe(false);
  await app.press("id:rsb-maximize-btn");
  await app.waitFor("id:rsb-diff-git-status");
  await app.press("id:rsb-maximize-btn");
  await app.press("id:solo-header-branch-btn");
  await app.waitFor("id:rsb-diff-branch-opt-feat/nsh-parity");
  await app.press("id:rsb-diff-branch-opt-feat/nsh-parity");
  expect(app.texts().join("\n")).toContain("feat/nsh-parity");
  await app.press("id:rsb-diff-source-btn");
  await app.press("id:rsb-diff-source-staged");
  expect(app.shows("id:right-sidebar-diff")).toBe(true);

  await app.press("id:rsb-tab-savepoints");
  await app.waitFor("id:right-sidebar-savepoints");
  await app.type("id:savepoint-label-input", "M3 Before Refactor");
  await app.press("id:savepoint-capture-btn");
  expect(app.texts().join("\n")).toContain("M3 Before Refactor");
  await app.press("id:savepoint-preview-sp-9a4e12c");
  await app.waitFor("id:savepoint-preview-card");
  await app.press("id:savepoint-preview-close");
  await app.press("id:savepoint-delete-sp-3f18b01");
  await app.waitFor("id:confirm-dialog");
  await app.press("id:confirm-dialog-confirm");
  expect(app.shows("id:savepoint-item-sp-3f18b01")).toBe(false);

  await app.press("id:rsb-tab-files");
  // The project tree opens above the list, with search in file contents; a row opens the file.
  await app.press("id:rsb-files-tree-toggle");
  await app.waitFor("id:rsb-tree-row-src");
  await app.press("id:rsb-tree-toggle-src");
  await app.waitFor("id:rsb-tree-row-src/protocol");
  await app.press("id:rsb-tree-search-btn");
  await app.type("id:rsb-files-grep-input", "Beatrice");
  await app.waitFor("id:rsb-grep-file-App.tsx");
  await app.press("id:rsb-files-grep-clear");
  await app.press("id:rsb-files-tree-toggle");
  expect(app.shows("id:rsb-files-tree")).toBe(false);
  await app.press("id:rsb-file-App.tsx");
  await app.waitFor("id:rsb-file-preview");
  await app.press("id:rsb-file-download-btn");
  await app.press("id:rsb-file-close-btn");
  expect(app.shows("id:rsb-file-preview")).toBe(false);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-new-folder");
  await app.type("id:rsb-files-mkdir-input", "tmp-nsh-dir");
  await app.press("id:rsb-files-mkdir-btn");
  expect(app.shows("id:rsb-file-tmp-nsh-dir")).toBe(true);
  await app.press("id:rsb-file-src");
  await app.waitFor("id:rsb-files-up-btn");
  expect(app.shows("id:rsb-file-protocol")).toBe(true);
  await app.press("id:rsb-files-up-btn");
  expect(app.shows("id:rsb-file-App.tsx")).toBe(true);

  // Subagents and background tasks are those of the open task: this one has none.
  await app.press("id:rsb-tab-subagents");
  await app.waitFor("id:rsb-subagents-empty");
  await app.press("id:rsb-tab-tasks");
  await app.waitFor("id:rsb-tasks-empty");

  await app.press("id:rsb-tab-sidechat");
  await app.waitFor("id:right-sidebar-sidechat");
  await app.type("id:sidechat-input", "解释下当前工作区架构");
  await app.press("id:sidechat-send-btn");
  await app.waitFor("id:sidechat-msg-assistant");

  await app.press("id:rsb-tab-webview");
  expect(app.shows("id:right-sidebar-webview")).toBe(true);

  // ConfirmDialog also hides WebView overlay via hasOpenModal()
  await app.press("id:rsb-tab-savepoints");
  await app.press("id:rsb-tab-webview");
  expect(app.shows("id:right-sidebar-webview")).toBe(true);
  await app.press("id:solo-session-more-btn");
  await app.waitFor("id:solo-menu-delete");
  await app.press("id:solo-menu-delete");
  await app.waitFor("id:confirm-dialog");
  expect(app.shows("id:webview-modal-hidden-notice")).toBe(true);
  expect(app.shows("id:right-sidebar-webview")).toBe(false);
  await app.press("id:confirm-dialog-cancel");
  expect(app.shows("id:right-sidebar-webview")).toBe(true);

  // 6. Full-page Settings + Search + AWB-visible tabs, NO Cindy-hidden tabs
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  expect(app.shows("id:webview-modal-hidden-notice")).toBe(true);
  expect(app.shows("id:right-sidebar-webview")).toBe(false);
  expect(app.shows("id:settings-tab-im-bot")).toBe(false);
  expect(app.shows("id:settings-tab-voice-input")).toBe(false);
  expect(app.shows("id:settings-tab-billing")).toBe(false);

  await app.press("id:settings-tab-general");
  expect(app.shows("id:settings-general-panel")).toBe(true);

  await app.press("id:settings-tab-personalization");
  expect(app.shows("id:settings-personalization-panel")).toBe(true);
  await app.press("id:settings-tab-shortcuts");
  expect(app.shows("id:settings-shortcuts-panel")).toBe(true);
  await app.press("id:settings-tab-builtin-tools");
  expect(app.shows("id:settings-builtin-tools-panel")).toBe(true);
  await app.press("id:settings-tab-about");
  expect(app.shows("id:settings-about-panel")).toBe(true);

  await app.type("id:settings-search-input", "ssh");
  await app.waitFor("id:settings-deep-search-results");
  await app.press("id:settings-search-hit-ssh-hosts");
  expect(app.shows("id:settings-ssh-panel")).toBe(true);
  await app.clear("id:settings-search-input");

  await app.press("id:settings-tab-providers");
  expect(app.shows("id:settings-providers-panel")).toBe(true);
  await app.press("id:providers-engine-codex");
  expect(app.texts().join("\n")).toContain("GPT-5.4 (Codex)");

  await app.press("id:settings-tab-remote-control");
  expect(app.shows("id:settings-ssh-panel")).toBe(true);
  await app.press("id:ssh-add-toggle-btn");
  await app.waitFor("id:ssh-add-form-card");
  expect(app.shows("id:ssh-add-port")).toBe(true);
  expect(app.shows("id:ssh-add-auth-password")).toBe(true);
  expect(app.shows("id:ssh-add-secret")).toBe(true);
  await app.press("id:ssh-add-cancel-btn");
  expect(app.texts().join("\n")).toContain("dev-227");
  await app.press("id:ssh-edit-dev-227");
  await app.waitFor("id:ssh-add-form-card");
  await app.clear("id:ssh-add-host");
  await app.type("id:ssh-add-host", "192.0.2.99");
  await app.press("id:ssh-add-submit");
  expect(app.texts().join("\n")).toContain("192.0.2.99");
  await app.press("id:ssh-test-dev-227");

  await app.press("id:settings-tab-usage");
  await app.waitFor("id:settings-usage-panel");
  expect(app.shows("id:settings-usage-daily-bars-card")).toBe(true);

  await app.press("id:settings-tab-appearance");
  await app.press("id:settings-theme-family-trigger");
  await app.press("id:theme-option-solarized-light");
  await app.press("id:wallpaper-pick-window");
  await app.waitFor("id:wallpaper-mode-static");
  await app.press("id:wallpaper-mode-static");
  await app.waitFor("id:wallpaper-static-image");
  expect(app.shows("id:wallpaper-static-image")).toBe(true);

  await app.press("id:settings-tab-general");
  await app.press("id:settings-language-select-btn");
  await app.waitFor("id:settings-lang-opt-en-US");
  await app.press("id:settings-lang-opt-en-US");
  await app.waitUntil(() => app.texts().join("\n").includes("Settings"));
  await app.press("id:settings-language-select-btn");
  await app.waitFor("id:settings-lang-opt-zh-CN");
  await app.press("id:settings-lang-opt-zh-CN");
  expect(app.texts().join("\n")).toContain("设置");

  await app.press("id:settings-close-btn");
  expect(app.shows("id:right-sidebar-webview")).toBe(true);
  expect(app.shows("id:solo-stream-comfortable")).toBe(true);

  // 7. Full Team M2/M3 Parity: Command Palette, Inbox, Pin, Issue Runs, Multi-view Issues, RichEditor, Goals/Projects/Autopilots/Usage CRUD
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switch-team");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-workspace");
  await app.press("id:team-search-btn");
  await app.waitFor("id:command-palette");
  await app.type("id:command-palette-input", "BEA-101");
  await app.waitFor("id:command-palette-item-issue-iss-101");
  await app.press("id:command-palette-item-issue-iss-101");
  expect(app.shows("id:command-palette")).toBe(false);
  await app.waitFor("id:team-issue-pin-btn");
  await app.press("id:team-issue-pin-btn");
  expect(app.shows("id:team-pin-nav-iss-101")).toBe(true);
  await app.waitFor("id:team-issue-runs-panel");
  if (!app.shows("id:team-issue-run-irun-101-1")) {
    await app.press("id:team-issue-section-hdr-execution");
  }
  await app.waitFor("id:team-issue-run-irun-101-1");
  await app.hover("id:team-issue-run-irun-101-1");
  await app.press("id:team-issue-run-cancel-irun-101-1");
  await app.hover("id:team-issue-run-irun-101-1");
  await app.waitFor("id:team-issue-run-retry-irun-101-1");
  await app.press("id:team-issue-run-retry-irun-101-1");

  await app.press("id:team-nav-inbox");
  await app.press("id:team-inbox-item-iss-102");
  expect(app.texts().join("\n")).toContain("BEA-102");
  await app.press("id:team-inbox-item-iss-101");

  await app.press("id:team-comment-seed-btn");
  await app.press("id:team-comment-submit-btn");
  await app.waitUntil(
    () => app.texts().join("\n").includes("确认 Windows IME 与 RichEditor 验证通过"),
    { timeout: 3000 },
  );

  await app.press("id:team-nav-issues");
  await app.waitFor("id:team-issues-board");
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-list");
  await app.press("id:team-view-list");
  expect(app.shows("id:team-issues-list")).toBe(true);

  // Wave C: Multi-select issue batch update (checkbox lives in List/Table views)
  await app.press("id:team-issue-select-iss-102");
  await app.waitFor("id:team-issues-batch-bar");
  await app.press("id:team-batch-urgent-btn");
  expect(app.shows("id:team-issues-batch-bar")).toBe(false);

  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-table");
  await app.press("id:team-view-table");
  expect(app.shows("id:team-issues-table")).toBe(true);
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-swimlanes");
  await app.press("id:team-view-swimlanes");
  expect(app.shows("id:team-issues-swimlanes")).toBe(true);
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-board");
  await app.press("id:team-view-board");

  // Wave C: Issue detail labels, quick action, sub-issue, wakeup, PR, meta (Electron inspector triggers)
  await app.press("id:team-issue-card-iss-101");
  await app.waitFor("id:team-issue-aside");
  await app.press("id:team-issue-add-field-btn");
  await app.waitFor("id:team-issue-add-field-start_date");
  await app.press("id:team-issue-add-field-start_date");
  await app.waitFor("id:team-issue-prop-start_date-picker-popover");
  await app.press("id:team-issue-prop-start_date-picker-none");

  await app.press("id:team-issue-qa-run-qa-review");

  await app.press("id:team-subissue-toggle-btn");
  await app.waitFor("id:team-subissue-input");
  await app.type("id:team-subissue-input", "Verify Wave C Sub-issue");
  await app.press("id:team-subissue-add-btn");
  expect(app.texts().join("\n")).toContain("Verify Wave C Sub-issue");

  await app.press("id:team-issue-wakeup-toggle-add");
  await app.waitFor("id:team-wakeup-step2-form");
  await app.press("id:team-wakeup-cond-trigger");
  await app.waitFor("id:team-wakeup-cond-opt-at");
  await app.press("id:team-wakeup-cond-opt-at");
  await app.waitFor("id:team-wakeup-prompt-input");
  await app.type("id:team-wakeup-prompt-input", "Check build matrix");
  await app.press("id:team-wakeup-create-submit");
  await app.waitFor("id:team-wakeup-step2-form", { state: "gone" });

  await app.press("id:team-issue-link-mr-btn");
  await app.waitFor("id:team-pr-url-input");
  await app.type("id:team-pr-url-input", "https://github.com/example/beatrice-client-nsh/pull/99");
  await app.press("id:team-pr-link-btn");
  expect(app.texts().join("\n")).toContain("pull/99");

  await app.press("id:team-sidebar-new-issue-btn");
  await app.waitFor("id:team-new-issue-title");
  await app.type("id:team-new-issue-title", "NSH Team Parity Check");
  await app.press("id:team-new-issue-submit");
  await app.waitUntil(() => app.texts().join("\n").includes("NSH Team Parity Check"));

  await app.type("id:team-comment-editor", "@amadeus");
  await app.waitFor("id:team-comment-mention-palette");
  await app.press("id:team-comment-mention-item-emp-amadeus");
  await app.type("id:team-comment-editor", "/done ");
  await app.press("id:team-comment-submit-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("/done"));

  await app.press("id:team-nav-goals");
  await app.waitFor("id:team-goals-list");
  await app.press("id:team-new-goal-trigger");
  await app.waitFor("id:team-new-goal-title");
  await app.type("id:team-new-goal-title", "Milestone 3 验收闭环");
  await app.press("id:team-new-goal-submit");
  expect(app.texts().join("\n")).toContain("Milestone 3 验收闭环");
  await app.press("id:team-goal-toggle-goal-1");
  await app.press("id:team-goal-detail-btn-goal-1");
  await app.waitFor("id:team-goal-detail-panel");
  await app.type("id:team-goal-comment-input", "Wave C 目标评论已接入");
  await app.press("id:team-goal-comment-submit");
  expect(app.texts().join("\n")).toContain("Wave C 目标评论已接入");
  await app.press("id:team-goal-cancel-btn");
  await app.waitFor("id:confirm-dialog-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitFor("id:team-goal-cancel-btn", { state: "gone" });
  await app.press("id:team-goal-detail-close-btn");

  await app.press("id:team-nav-projects");
  await app.waitFor("id:team-projects-list");
  await app.press("id:team-new-project-trigger");
  await app.waitFor("id:team-new-project-name");
  await app.type("id:team-new-project-name", "NSH Native Packaging");
  await app.press("id:team-new-project-submit");
  expect(app.texts().join("\n")).toContain("NSH Native Packaging");
  await app.press("id:team-project-detail-btn-proj-nsh");
  await app.waitFor("id:team-project-detail-panel");
  await app.press("id:team-proj-properties-btn");
  await app.waitFor("id:team-proj-member-input");
  await app.type("id:team-proj-member-input", "bob-eng");
  await app.press("id:team-proj-member-add");
  expect(app.texts().join("\n")).toContain("bob-eng");

  await app.press("id:team-nav-autopilots");
  await app.waitFor("id:team-autopilots-list");
  await app.press("id:team-ap-new-toggle");
  await app.waitFor("id:team-ap-schedule-next");
  expect(app.value("id:team-ap-schedule-time-hour")).toBe("09");
  await app.type("id:team-new-autopilot-name", "Nightly NSH Check");
  // Nobody is chosen without being asked.
  await app.press("id:team-new-autopilot-submit");
  await app.waitFor("id:team-ap-executor-missing");
  await app.press("id:team-ap-executor-trigger");
  await app.waitFor("id:team-ap-executor-option-employee:emp-amadeus");
  await app.press("id:team-ap-executor-option-employee:emp-amadeus");
  await app.press("id:team-new-autopilot-submit");
  await app.waitFor("id:team-create-autopilot-dialog", { state: "gone" });
  // The new one opens.
  await app.waitFor("id:team-autopilot-detail-panel");
  expect(app.texts().join("\n")).toContain("Nightly NSH Check");
  await app.press("id:team-ap-back");
  await app.press("id:autopilot-switch-ap-1");
  await app.press("id:team-ap-open-detail-ap-1");
  await app.waitFor("id:team-autopilot-detail-panel");
  await app.press("id:team-ap-stop-apr-run-1");
  await app.press("id:team-ap-replay-apr-run-0");

  await app.press("id:team-nav-usage");
  await app.waitFor("id:team-usage-panel");
  expect(app.shows("id:team-usage-run-counts")).toBe(false);
  expect(app.texts().join("\n")).toContain("Amadeus (数字员工)");

  await app.press("id:team-nav-squads");
  await app.waitFor("id:team-squads-list");
  expect(app.texts().join("\n")).toContain("Amadeus (数字员工)");
  await app.press("id:team-squad-sq-core");
  await app.waitFor("id:team-squad-members");

  await app.press("id:team-nav-skills");
  await app.waitFor("id:team-skills-panel");
  await app.press("id:team-skill-sk-1");
  await app.waitFor("id:team-skill-files");
  await app.press("id:team-skill-history-btn");
  await app.waitFor("id:team-skill-versions");
  await app.press("id:team-skill-diff-v1");
  await app.waitFor("id:team-skill-restore-v1");
  await app.press("id:team-skill-restore-v1");
  await app.waitFor("id:team-skill-history-restore-submit");
  await app.press("id:team-skill-history-restore-submit");
  await app.waitUntil(() => app.texts().join("\n").includes("已把第 1 版恢复为第 3 版"), { timeout: 3000 });
  if (app.shows("id:team-skill-history-close")) {
    await app.press("id:team-skill-history-close");
  }

  await app.press("id:team-search-btn");
  await app.waitFor("id:command-palette-input");
  await app.type("id:command-palette-input", "templates");
  await app.waitFor("id:command-palette-item-team-nav-templates");
  await app.press("id:command-palette-item-team-nav-templates");
  await app.waitFor("id:team-settings-templates-tab");
  await app.press("id:team-template-row-tpl-eng-core");
  await app.waitFor("id:team-template-drawer");
  await app.press("id:team-template-install");
  await app.waitFor("id:team-template-install-dialog");
  await app.waitFor("id:template-preview-row-e1");
  await app.press("id:team-install-cancel");
  await app.press("id:settings-close-btn");

  await app.press("id:team-nav-employees");
  await app.waitFor("id:team-employees-list");
  await app.press("id:team-new-emp-toggle");
  await app.waitFor("id:team-new-emp-form");
  await app.press("id:team-new-emp-avatar");
  await app.waitFor("id:team-new-emp-avatar-ai-models/Claude");
  await app.press("id:team-new-emp-avatar-ai-models/Claude");
  await app.type("id:team-new-emp-name", "WaveB QA Bot");
  await app.press("id:team-new-emp-engine-codex");
  await app.type("id:team-new-emp-desc", "Automated Parity Verifier");
  await app.press("id:team-new-emp-submit");
  await app.waitFor("id:team-emp-detail-panel");
  expect(app.texts().join("\n")).toContain("WaveB QA Bot");
  await app.press("id:team-emp-sec-settings");
  await app.waitFor("id:team-emp-sub-env");
  await app.press("id:team-emp-sub-env");
  await app.waitFor("id:team-emp-env-add-btn");
  await app.press("id:team-emp-env-add-btn");
  await app.waitFor("id:team-emp-env-key-0");
  await app.type("id:team-emp-env-key-0", "PARITY_MODE");
  await app.type("id:team-emp-env-val-0", "strict");
  await app.press("id:team-emp-env-save");
  // Security (H-09): saved env values stay masked by default until explicitly revealed
  await app.waitFor("id:team-emp-env-reveal-0");
  await app.press("id:team-emp-env-reveal-0");
  expect(app.value("id:team-emp-env-val-0")).toBe("strict");
  await app.press("label:更多操作");
  await app.waitFor("text:归档");
  await app.press("text:归档");
  await app.waitFor("id:confirm-dialog-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitFor("id:team-emp-banner-restore-btn");
  await app.press("id:team-emp-banner-restore-btn");
  await app.waitFor("id:team-emp-archived-banner", { state: "gone" });

  // 7b. Wave B: Pin Space, Create New Space popover, and Space Settings 6 sub-tabs
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:team-pin-space-btn");
  await app.press("id:team-pin-space-btn");
  await app.press("id:team-new-space-btn");
  await app.waitFor("id:team-onboarding-view");
  await app.type("id:team-onboarding-name-input", "Wave B Ops");
  await app.press("id:team-onboarding-submit-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("Wave B Ops"), { timeout: 3000 });

  await app.press("id:team-search-btn");
  await app.waitFor("id:command-palette-input");
  await app.type("id:command-palette-input", "space settings");
  await app.waitFor("id:command-palette-item-team-nav-settings");
  await app.press("id:command-palette-item-team-nav-settings");
  await app.waitFor("id:settings-team-space-nav");
  await app.press("id:settings-team-tab-members");
  await app.waitFor("id:team-settings-members");
  await app.press("id:team-member-open-add-btn");
  await app.waitFor("id:team-member-add-modal");
  await app.type("id:team-member-user-input", "alice-dev");
  await app.press("id:team-member-add-done");

  await app.press("id:settings-team-tab-labels");
  await app.waitFor("id:team-settings-labels");
  await app.press("id:team-label-new-btn");
  await app.waitFor("id:team-label-dialog");
  await app.type("id:team-label-name-input", "WaveB-Label");
  await app.press("id:team-label-submit");
  expect(app.texts().join("\n")).toContain("WaveB-Label");

  await app.press("id:settings-team-tab-workflows");
  await app.waitFor("id:team-settings-workflows");
  await app.press("id:team-status-open-create-btn");
  await app.waitFor("id:team-status-editor-modal");
  await app.type("id:team-settings-status-name", "QA Review");
  await app.press("id:team-settings-status-submit");
  expect(app.texts().join("\n")).toContain("QA Review");

  await app.press("id:settings-team-tab-quick-actions");
  await app.waitFor("id:team-settings-quick-actions");
  await app.press("id:team-qa-new-btn");
  await app.waitFor("id:team-qa-dialog");
  await app.type("id:team-qa-name-input", "Run Parity Gate");
  await app.press("id:team-qa-target-none");
  await app.type("id:team-qa-prompt-input", "Execute full test suite and report results.");
  await app.press("id:team-qa-submit");
  expect(app.texts().join("\n")).toContain("Run Parity Gate");

  await app.press("id:settings-team-tab-mcp");
  await app.waitFor("id:team-settings-mcp");
  await app.press("id:team-mcp-new-btn");
  await app.waitFor("id:team-mcp-dialog");
  await app.type("id:team-mcp-name-input", "waveb-mcp");
  await app.type("id:team-mcp-command-input", "npx");
  await app.press("id:team-mcp-submit");
  expect(app.texts().join("\n")).toContain("waveb-mcp");
  await app.press("id:settings-close-btn");

  await app.press("id:team-nav-employees");
  await app.waitFor("id:team-employees-list");
  await app.press("id:team-emp-menu-emp-codex");
  await app.waitFor("id:team-emp-menu-manage-emp-codex");
  await app.keyboard.press("escape");
  await app.press("id:team-nav-chat");
  await app.waitFor("id:team-chat-view");

  await app.press("id:team-chat-more-menu-btn");
  await app.waitFor("id:team-chat-pin-btn");
  await app.press("id:team-chat-pin-btn");
  await app.press("id:team-chat-more-menu-btn");
  await app.waitFor("id:team-chat-menu-rename-btn");
  await app.keyboard.press("escape");
  await app.type("id:team-chat-input", "请同步 Codex 适配进度");
  await app.press("id:team-chat-send-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("已收到指令"));

  // 8. About Diagnostics + Logout
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:settings-about-panel");
  await app.press("id:diagnostics-upload-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("需要先登录服务器才能上传日志"), { timeout: 3000 });
  await app.press("id:settings-tab-general");
  await app.press("id:settings-logout-btn");
  await app.waitFor("id:login-view");
  expect(app.shows("id:app-shell")).toBe(false);
}, 90_000);

test("exercises all P1 depth workflows across Solo, Right Sidebar, Team, and Settings", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. Solo P1: AskUserQuestion Wizard (/ask), Plan Viewer (/plan), Sticky Todo (/todos), Branch Tree, Workdir Browse, Orca
  await app.type("id:solo-composer-input", "/ask");
  await app.press("id:solo-send-btn");
  await app.waitFor("id:solo-ask-wizard-card");
  await app.press("id:solo-ask-opt-0");
  await app.press("id:solo-ask-next-btn");
  await app.press("id:solo-ask-opt-0");
  await app.press("id:solo-ask-submit-btn");
  expect(app.shows("id:solo-ask-wizard-card")).toBe(false);

  await app.type("id:solo-composer-input", "/plan");
  await app.press("id:solo-send-btn");
  await app.waitFor("id:solo-plan-viewer-card");
  await app.press("id:solo-plan-mode-edit");
  expect(app.shows("id:solo-plan-editor")).toBe(true);
  await app.press("id:solo-plan-mode-expanded");
  await app.press("id:solo-plan-approve-btn");
  expect(app.shows("id:solo-plan-viewer-card")).toBe(false);

  await app.type("id:solo-composer-input", "/todos");
  await app.press("id:solo-send-btn");
  await app.waitFor("id:solo-sticky-todo-bar");
  await app.press("id:solo-sticky-todo-toggle");
  expect(app.shows("id:solo-sticky-todo-list")).toBe(true);

  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-files-open-browse");
  await app.press("id:rsb-files-open-browse");
  await app.waitFor("id:solo-workdir-browse-view");
  await app.press("id:browse-back-chat-btn");
  await app.waitFor("id:solo-workspace");

  if (!app.shows("id:rsb-tab-orca")) {
    await app.press("id:composer-extra-dirs-btn");
    await app.waitFor("id:composer-plus-collab-btn");
    await app.press("id:composer-plus-collab-btn");
    await app.waitFor("id:orca-create-worker-modal");
    await app.press("id:orca-modal-submit");
  }
  await app.waitFor("id:rsb-tab-orca");
  await app.press("id:rsb-tab-orca");
  await app.waitFor("id:orca-collab-panel");
  if (app.shows("id:orca-seed-demo-btn")) {
    await app.press("id:orca-seed-demo-btn");
  }
  await app.waitFor("id:orca-focused-worker-card");
  await app.type("id:orca-worker-msg-input", "Run wire check");
  await app.press("id:orca-worker-send-btn");
  expect(app.texts().join("\n")).toContain("Run wire check");

  // 2. Right Sidebar P1: Diff split + whitespace + commit box, Multi-tab Terminal, WebView Visual Commenting
  await app.press("id:rsb-tab-diff");
  await app.waitFor("id:right-sidebar-diff");
  await app.press("id:rsb-diff-layout-split");
  await app.press("id:rsb-diff-more-btn");
  await app.press("id:rsb-diff-whitespace-btn");
  await app.press("id:rsb-diff-commit-trigger");
  expect(app.shows("id:rsb-diff-commit-box")).toBe(true);
  await app.press("id:rsb-diff-commit-suggest");

  // Right sidebar maximize (upstream RightSidebarMaximize): fills the chat area, same button restores.
  await app.press("id:rsb-maximize-btn");
  expect(app.shows("id:right-sidebar")).toBe(true);
  await app.press("id:rsb-maximize-btn");
  expect(app.shows("id:solo-workspace")).toBe(true);

  // Terminal defaults to the bottom dock (upstream useTerminalDock DEFAULT_DOCK): no right sidebar tab there.
  expect(app.shows("id:rsb-tab-terminal")).toBe(false);
  await app.press("id:solo-terminal-toggle-btn");
  await app.waitFor("id:terminal-dock-bottom");
  await app.press("id:terminal-dock-add-tab");
  expect(app.shows("id:terminal-dock-tab-1")).toBe(true);
  // Move to the right sidebar: the strip unmounts, the sidebar shows the same two terminals.
  await app.press("id:terminal-dock-move-sidebar");
  await app.waitFor("id:rsb-terminal-dock");
  expect(app.shows("id:terminal-dock-bottom")).toBe(false);
  expect(app.shows("id:rsb-term-tab-1")).toBe(true);
  // And back to the bottom, then collapse it with its own hide button (terminals keep running).
  await app.press("id:rsb-term-dock-toggle");
  await app.waitFor("id:terminal-dock-bottom");
  expect(app.shows("id:rsb-tab-terminal")).toBe(false);
  await app.press("id:terminal-dock-hide-btn");
  expect(app.shows("id:terminal-dock-bottom")).toBe(false);
  await app.press("id:solo-terminal-toggle-btn");
  await app.waitFor("id:terminal-dock-tab-1");
  await app.press("id:terminal-dock-hide-btn");

  await app.press("id:rsb-tab-webview");
  await app.waitFor("id:right-sidebar-webview");
  // Nothing to comment on without a page.
  expect(app.enabled("id:rsb-webview-annotate-btn")).toBe(false);

  // 3. Team P1: Issue Timeline/Deliverables/Blockers, Gantt + Saved Views, Project Cloud Files, 12 Space Settings Tabs, Employee Workspace/Skills, Usage Errors
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switch-team");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-issue-detail");

  await app.press("id:team-nav-issues");
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-save-current");
  await app.press("id:team-view-save-current");
  await app.waitFor("id:team-saved-view-name-input");
  await app.type("id:team-saved-view-name-input", "P1 Sprint View");
  await app.press("id:team-saved-view-save-submit");
  expect(app.texts().join("\n")).toContain("P1 Sprint View");
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-gantt");
  await app.press("id:team-view-gantt");
  await app.waitFor("id:team-issues-gantt-view");
  await app.press("id:team-gantt-zoom-month");

  await app.press("id:team-nav-projects");
  await app.waitFor("id:team-projects-list");
  await app.press("id:team-project-detail-btn-proj-nsh");
  await app.waitFor("id:team-project-resources-proj-nsh");
  await app.press("id:team-proj-open-add-resource-btn");
  await app.waitFor("id:team-proj-res-label-input");
  expect(app.shows("id:team-proj-res-kind-svn")).toBe(false);
  await app.type("id:team-proj-res-label-input", "Design Docs");
  await app.press("id:team-proj-res-add-btn");
  expect(app.texts().join("\n")).toContain("Design Docs");

  await app.press("id:team-nav-employees");
  await app.waitFor("id:team-employees-list");
  await app.press("id:team-emp-manage-emp-amadeus");
  await app.waitFor("id:team-emp-detail-panel");
  await app.press("id:team-emp-sec-workspace");
  await app.waitFor("id:team-emp-workspace-section");
  await app.waitFor("id:team-emp-ws-files");
  await app.waitFor("id:rsb-file-App.tsx");
  await app.press("id:rsb-file-App.tsx");

  await app.press("id:team-nav-usage");
  await app.waitFor("id:team-usage-subtab-errors");
  await app.press("id:team-usage-subtab-errors");
  await app.waitFor("id:team-usage-errors-panel");
  await app.press("id:team-errors-sort-rate");

  await app.press("id:team-search-btn");
  await app.waitFor("id:command-palette-input");
  await app.type("id:command-palette-input", "space settings");
  await app.waitFor("id:command-palette-item-team-nav-settings");
  await app.press("id:command-palette-item-team-nav-settings");
  await app.waitFor("id:settings-team-space-nav");
  await app.press("id:settings-team-tab-members");
  await app.press("id:settings-team-tab-wakeups");
  expect(app.shows("id:team-settings-wakeups-tab")).toBe(true);
  await app.press("id:settings-team-tab-properties");
  expect(app.shows("id:team-settings-properties")).toBe(true);
  await app.press("id:settings-team-tab-preferences");
  expect(app.shows("id:team-settings-preferences-tab")).toBe(true);
  await app.press("id:settings-team-tab-notifications");
  expect(app.shows("id:team-settings-notifications-tab")).toBe(true);
  await app.press("id:settings-team-tab-code");
  expect(app.shows("id:team-settings-code-tab")).toBe(true);
  await app.press("id:settings-close-btn");

  // 4. Settings P1: Built-in Tools & Custom MCP, Interactive Keybinding Recorder, Help Assistant
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-builtin-tools");
  await app.waitFor("id:settings-builtin-tools-p1");
  await app.waitFor("id:settings-custom-mcp-panel");
  await app.press("id:settings-mcp-open-dialog-btn");
  await app.waitFor("id:settings-mcp-dialog");
  await app.type("id:settings-mcp-name-input", "linear-mcp");
  await app.type("id:settings-mcp-url-input", "https://mcp.linear.app/mcp");
  await app.press("id:settings-mcp-submit");
  expect(app.shows("id:settings-mcp-row-custom_linear-mcp")).toBe(true);

  await app.press("id:settings-tab-shortcuts");
  await app.waitFor("id:settings-keybinding-recorder");
  await app.press("id:settings-shortcut-unbind-command-palette");
  await app.waitFor("id:settings-shortcuts-reset-all");
  await app.press("id:settings-shortcut-record-command-palette");
  await app.waitFor("id:settings-shortcut-recorder");
  await app.press("id:settings-shortcuts-reset-all");

  await app.press("id:settings-tab-help");
  await app.press("id:settings-help-open-assistant-btn");
  await app.waitFor("id:settings-help-assistant");
  await app.type("id:settings-help-input", "如何使用快捷键？");
  await app.press("id:settings-help-ask-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("帮助指引"), { timeout: 3000 });
});

test("exercises P2 full wire & UI parity panels across Solo, Team, and Settings", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. Settings P2: Subscription Quotas + Personal/Node Usage, SSH Host Secret/Projects, Account Server Profile, About Feedback Tracker
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");

  await app.press("id:settings-tab-usage");
  await app.waitFor("id:settings-usage-panel");
  if (app.shows("id:toast-dismiss-toast-1")) {
    await app.press("id:toast-dismiss-toast-1");
    await app.waitFor("id:app-toast-toast-1", { state: "gone" });
  }

  await app.press("id:settings-tab-remote-control");
  await app.waitFor("id:settings-ssh-panel");

  await app.press("id:settings-tab-general");
  await app.press("id:settings-profile-edit-btn");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "Parity Lead");
  await app.press("id:settings-profile-edit-save-btn");

  await app.press("id:settings-tab-about");
  await app.waitFor("id:settings-about-panel");

  await app.press("id:settings-close-btn");

  // 2. Team Electron-parity UI check: verify no internal P2 debug panels leak onto production Team views
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switch-team");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-workspace");
  await app.press("id:team-nav-inbox");
  await app.press("id:team-inbox-more-trigger");
  expect(app.shows("id:team-inbox-p2-panel")).toBe(false);
  await app.press("id:team-inbox-more-trigger");

  await app.press("id:team-nav-issues");
  await app.press("id:team-issues-header-new-btn");
  await app.waitFor("id:team-new-issue-panel");
  expect(app.shows("id:team-issues-quick-create-bar")).toBe(false);
  await app.press("id:team-new-issue-cancel");
  await app.waitFor("id:team-new-issue-panel", { state: "gone" });

  await app.press("id:team-nav-employees");
  await app.waitFor("id:team-employees-list");
  await app.press("id:team-emp-manage-emp-amadeus");
  await app.waitFor("id:team-emp-detail-panel");
  expect(app.shows("id:emp-p2-actions-emp-amadeus")).toBe(false);

  await app.press("id:team-nav-employees");
  await app.waitFor("id:team-employees-list");
  await app.press("id:team-emp-menu-emp-codex");
  await app.waitFor("id:team-emp-menu-manage-emp-codex");
  await app.keyboard.press("escape");
  await app.press("id:team-nav-chat");
  await app.waitFor("id:team-chat-view");
  // When wakeups/queue/interactions are present in demo seed, contextual ChatWakeupsPanel expands cleanly
  if (app.shows("id:chat-p2-expand-btn")) {
    await app.press("id:chat-p2-expand-btn");
    await app.waitFor("id:chat-p2-expanded-drawer");
  }

  await app.press("id:team-search-btn");
  await app.waitFor("id:command-palette-input");
  await app.type("id:command-palette-input", "space settings");
  await app.waitFor("id:command-palette-item-team-nav-settings");
  await app.press("id:command-palette-item-team-nav-settings");
  await app.waitFor("id:settings-team-space-nav");
  await app.press("id:settings-close-btn");

  await app.press("id:team-search-btn");
  await app.waitFor("id:command-palette-input");
  await app.type("id:command-palette-input", "templates");
  await app.waitFor("id:command-palette-item-team-nav-templates");
  await app.press("id:command-palette-item-team-nav-templates");
  await app.waitFor("id:team-settings-templates-tab");
});

test("deterministic visual-baseline Demo scenarios render long thread, plan viewer, and error retry banner", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  await app.press("id:solo-session-sess-demo-long");
  await app.waitFor("id:solo-msg-assistant");
  expect(app.texts().join("\n")).toContain("长对话与多工具工作流验证");

  await app.press("id:solo-session-sess-demo-plan");
  await app.waitFor("id:solo-plan-viewer-card");
  await app.waitFor("id:solo-sticky-todo-bar");

  await app.press("id:solo-session-sess-demo-error");
  await app.waitFor("id:solo-error-retry-banner");
  expect(app.texts().join("\n")).toContain("504 Gateway Timeout");
});

test("M2 Batch 1: MarkdownTable modal sort/filter/copy, MarkdownMermaidBlock source/lightbox toggle, and MarkdownDiffBlock", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. MarkdownMermaidBlock on sess-demo-1: toggle source <-> diagram, copy, and lightbox source toggle
  await app.waitFor("id:mermaid-diagram-card");
  await app.press("id:mermaid-toggle-source-btn");
  await app.waitFor("id:mermaid-source-view");
  await app.press("id:mermaid-toggle-source-btn");
  await app.waitFor("id:mermaid-diagram-surface");
  await app.press("id:mermaid-copy-btn");

  await app.press("id:mermaid-open-lightbox-btn");
  await app.waitFor("id:media-lightbox-modal");
  await app.waitFor("id:lightbox-zoom-in");
  await app.press("id:lightbox-zoom-in");
  await app.waitFor("text:120%");
  await app.press("id:lightbox-zoom-out");
  await app.waitFor("text:100%");
  await app.keyboard.press("escape");
  expect(app.shows("id:media-lightbox-modal")).toBe(false);

  // 2. MarkdownTable expand modal on sess-demo-1: sticky header, sort, filter, empty match, copy MD/CSV, Escape close
  await app.hover("id:markdown-table");
  await app.press("id:markdown-table-expand");
  await app.waitFor("id:markdown-table-modal");
  await app.waitFor("id:markdown-table-sticky-header");
  await app.waitFor("id:markdown-table-expanded");
  await app.press("id:markdown-table-sort-col-0");
  await app.type("id:markdown-table-filter-input", "Mermaid");
  expect(app.texts().join("\n")).toContain("mermaid-rs-renderer");
  await app.press("id:markdown-table-clear-filter-btn");
  await app.type("id:markdown-table-filter-input", "no-such-row-xyz");
  await app.waitFor("id:markdown-table-empty");
  await app.press("id:markdown-table-clear-filter-btn");
  await app.press("id:markdown-table-copy-md-btn");
  await app.press("id:markdown-table-copy-csv-btn");
  await app.keyboard.press("escape");
  expect(app.shows("id:markdown-table-modal")).toBe(false);

  // 3. MarkdownDiffBlock on sess-demo-long
  await app.press("id:solo-session-sess-demo-long");
  await app.waitFor("id:markdown-diff-block");
});

test("M2 Batch 2: MessageNavRail hover preview & jump, PrevMessageJumpChip & JumpToBottomChip, Settings toggle/reset, and narrow gutter auto-hide", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // sess-demo-1 has < 4 user turns -> rail stays hidden
  expect(app.shows("id:message-nav-rail")).toBe(false);

  // Switch to sess-demo-long (5 user turns): with right sidebar open by default at 1440px,
  // center pane is ~760px (< 880 + 88px), so nav rail hides and PrevMessageJumpChip takes over.
  await app.press("id:solo-session-sess-demo-long");
  await app.waitFor("id:solo-msg-assistant");
  expect(app.shows("id:message-nav-rail")).toBe(false);

  // Scroll upward -> PrevMessageJumpChip appears in TopRightChipStack; clicking jumps & suppresses it
  await app.scroll("id:solo-message-scroll", -320);
  await app.waitFor("id:solo-prev-msg-jump-chip");
  await app.press("id:solo-prev-msg-jump-chip");
  expect(app.shows("id:solo-prev-msg-jump-chip")).toBe(false);

  // Scroll downward while away from bottom -> JumpToBottomChip appears; pressing returns to bottom
  await app.scroll("id:solo-message-scroll", 120);
  await app.waitFor("id:solo-jump-to-bottom-chip");
  await app.press("id:solo-jump-to-bottom-chip");
  expect(app.shows("id:solo-jump-to-bottom-chip")).toBe(false);

  // Collapse right sidebar -> center pane widens to ~1180px (gutter ~150px >= 44px) -> MessageNavRail shows
  await app.press("id:toggle-right-sidebar-btn");
  await app.waitFor("id:message-nav-rail");
  await app.waitFor("id:nav-rail-tick-msg-long-u1");

  // Hovering a tick displays prompt + answer excerpt preview card
  await app.hover("id:nav-rail-tick-msg-long-u1");
  await app.waitFor("id:message-nav-rail-preview-card");

  // Pressing a tick jumps to that turn
  await app.press("id:nav-rail-tick-msg-long-u1");

  // Toggle MessageNavRail off in Settings -> Personalization, verify Custom badge + reset button
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-personalization");
  await app.waitFor("id:settings-navrail-row");
  await app.press("id:settings-navrail-switch");
  await app.waitFor("id:settings-navrail-customized-badge");
  await app.waitFor("id:settings-navrail-reset-btn");
  await app.press("id:settings-close-btn");
  expect(app.shows("id:message-nav-rail")).toBe(false);

  // Re-open Settings and restore default (enabled)
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-personalization");
  await app.press("id:settings-navrail-reset-btn");
  await app.press("id:settings-close-btn");
  await app.waitFor("id:message-nav-rail");

  // Narrow viewport (820px width -> left gutter < 44px) auto-hides MessageNavRail
  const narrow = await open("./App.tsx", {
    width: 820,
    height: 768,
    platform: "windows",
  });
  await enterDemo(narrow);
  await narrow.waitFor("id:solo-workspace");
  await narrow.press("id:solo-session-sess-demo-long");
  await narrow.waitFor("id:solo-msg-assistant");
  expect(narrow.shows("id:message-nav-rail")).toBe(false);
});

test("M2 Batch 3: MessageActionBar hover + More menu, UserMessageEditBox Esc/submit, QuoteChip, and Delete confirm", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");
  await app.waitFor("id:solo-msg-assistant");

  // Hover assistant message -> MessageActionBar reveals compact tokens + More menu
  await app.hover("id:solo-msg-assistant");
  await app.waitFor("id:solo-msg-actions-msg-demo-a1");
  await app.waitFor("text:1.6k tokens");

  // Copy button click succeeds without crash
  await app.press("id:solo-msg-copy-msg-demo-a1");

  // Open More menu -> Add message link to current task populates composer
  await app.press("id:solo-msg-more-msg-demo-a1");
  await app.waitFor("id:solo-msg-add-to-chat-msg-demo-a1");
  await app.press("id:solo-msg-add-to-chat-msg-demo-a1");

  // Hover last user message -> open inline UserMessageEditBox -> Escape cancels cleanly
  await app.hover("id:solo-user-row-msg-demo-u1");
  await app.waitFor("id:solo-msg-edit-msg-demo-u1");
  await app.press("id:solo-msg-edit-msg-demo-u1");
  await app.waitFor("id:user-message-edit-box");
  await app.waitFor("id:solo-edit-msg-input");
  await app.keyboard.press("escape");
  expect(app.shows("id:user-message-edit-box")).toBe(false);

  // Re-open Edit -> modify text -> click Send -> replaces & resends cleanly
  await app.hover("id:solo-user-row-msg-demo-u1");
  await app.press("id:solo-msg-edit-msg-demo-u1");
  await app.waitFor("id:user-message-edit-box");
  await app.clear("id:solo-edit-msg-input");
  await app.type("id:solo-edit-msg-input", "编辑后的新问题");
  await app.press("id:solo-edit-msg-submit");
  expect(app.shows("id:user-message-edit-box")).toBe(false);
  await app.waitFor("text:编辑后的新问题");

  // Send a composer-quoted message -> renders QuoteChip inside UserMessageBubble
  await app.clear("id:solo-composer-input");
  await app.type(
    "id:solo-composer-input",
    "> <!-- cindy-composer-quote -->\n> 验证 QuoteChip 胶囊\n> — source: src/App.tsx#L1-L4\n\n请检查这段代码",
  );
  await app.press("id:solo-send-btn");
  await app.waitFor("id:chat-quote-chip");

  // SideChat tab: sending a quoted prompt renders QuoteChip without leaking raw marker comment
  await app.press("id:rsb-tab-sidechat");
  await app.waitFor("id:sidechat-input");
  await app.type(
    "id:sidechat-input",
    "> <!-- cindy-composer-quote -->\n> 辅助对话引用内容\n\n帮我解释一下",
  );
  await app.press("id:sidechat-send-btn");
  await app.waitFor("id:sidechat-msg-user");
  expect(app.texts().join("\n")).not.toContain("cindy-composer-quote");

  // Switch to sess-demo-long (5 turns) -> hover last user turn -> More -> Delete -> confirm removes row
  await app.press("id:solo-session-sess-demo-long");
  await app.waitFor("id:solo-user-row-msg-long-u5");
  await app.hover("id:solo-user-row-msg-long-u5");
  await app.waitFor("id:solo-msg-more-msg-long-u5");
  await app.press("id:solo-msg-more-msg-long-u5");
  await app.waitFor("id:solo-msg-delete-msg-long-u5");
  await app.press("id:solo-msg-delete-msg-long-u5");
  await app.waitFor("id:confirm-dialog-confirm");
  await app.press("id:confirm-dialog-confirm");
  expect(app.shows("id:solo-user-row-msg-long-u5")).toBe(false);
});

test("M2 Batch 4: TodoListCard pill/flyout/Esc/dismiss, InlinePlanCard, GeneratedFilesCard, AgentTaskCard, SessionHandoffCard, and SystemCard slash commands", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. Switch to sess-demo-plan -> renders InlinePlanCard, AgentTaskCard, GeneratedFilesCard, SessionHandoffCard, and floating TodoListCard pill
  await app.press("id:solo-session-sess-demo-plan");
  await app.waitFor("id:solo-sticky-todo-bar");
  await app.waitFor("id:solo-inline-plan-msg-plan-a1");
  await app.waitFor("id:solo-agent-task-card-task-demo-sub-1");
  await app.waitFor("id:solo-agent-task-card-task-demo-wf-1");
  await app.waitFor("id:solo-generated-files-msg-plan-a1");
  await app.waitFor("id:solo-handoff-card-msg-plan-handoff-1");

  // 2. InlinePlanCard toggle collapses rows -> shows 2px progress bar -> re-expands
  await app.press("id:solo-inline-plan-msg-plan-a1-toggle");
  await app.waitFor("id:solo-inline-plan-msg-plan-a1-progress");
  await app.press("id:solo-inline-plan-msg-plan-a1-toggle");
  await app.waitFor("id:solo-inline-plan-msg-plan-a1-rows");

  // 3. Floating TodoListCard pill: click pins flyout -> Escape closes flyout -> re-pin -> dismiss hides pill
  await app.press("id:solo-sticky-todo-toggle");
  await app.waitFor("id:solo-sticky-todo-list");
  await app.keyboard.press("escape");
  expect(app.shows("id:solo-sticky-todo-list")).toBe(false);
  await app.press("id:solo-sticky-todo-toggle");
  await app.waitFor("id:solo-sticky-todo-dismiss");
  await app.press("id:solo-sticky-todo-dismiss");
  expect(app.shows("id:solo-sticky-todo-bar")).toBe(false);

  // 4. GeneratedFilesCard: 7 files collapse to 6 + Show 1 more -> expand -> Show less -> click file opens Files tab
  await app.waitFor("id:generated-files-show-more");
  await app.press("id:generated-files-show-more");
  await app.waitFor("id:generated-file-chip-report-extra.txt");
  await app.waitFor("id:generated-files-show-less");
  await app.press("id:generated-files-show-less");
  expect(app.shows("id:generated-file-chip-report-extra.txt")).toBe(false);
  await app.press("id:generated-file-chip-App.tsx");
  await app.waitFor("text:/Beatrice NSH Desktop/");

  // 5. AgentTaskCard: Stop button stops running subagent task; clicking Workflow card opens tasks panel
  await app.waitFor("id:agent-task-stop-task-demo-sub-1");
  await app.press("id:agent-task-stop-task-demo-sub-1");
  expect(app.shows("id:agent-task-stop-task-demo-sub-1")).toBe(false);
  await app.press("id:agent-task-open-task-demo-wf-1");
  await app.waitFor("id:right-sidebar-tasks");

  // 6. SessionHandoffCard click navigates directly to sess-demo-long
  await app.press("id:solo-handoff-card-msg-plan-handoff-1");
  await app.waitFor("id:solo-user-row-msg-long-u1");

  // 7. SystemCard slash commands (/help, /pwd, /cost, /status, /context, /compact)
  for (const [cmd, expectedText] of [
    ["/help", "可用命令"],
    ["/pwd", "awb://beatrice-client-nsh"],
    ["/cost", "任务用量"],
    ["/status", "任务状态"],
    ["/context", "上下文用量"],
    ["/compact", "手动压缩"],
  ] as const) {
    await app.clear("id:solo-composer-input");
    await app.type("id:solo-composer-input", cmd);
    await app.press("id:solo-send-btn");
    await app.waitFor(`text:${expectedText}`);
  }
});

test("M2 Batch 5: ErrorMessageCard, ProviderErrorExplanation link open, ErrorBanner details redaction, Diagnose toggle, and Escape dismiss", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. Switch to sess-demo-error -> shows both persisted ErrorMessageCard and live ErrorBanner
  await app.press("id:solo-session-sess-demo-error");
  await app.waitFor("id:error-message-card");
  await app.waitFor("id:solo-error-retry-banner");
  await app.waitFor("id:solo-error-retry-btn");
  await app.waitFor("id:provider-error-explanation");

  // 2. Clicking safe URL in ProviderErrorExplanation opens external browser via openUrl
  await app.waitFor("id:provider-error-link-1");
  await app.press("id:provider-error-link-1");
  expect(app.openedUrls()).toContain("https://status.example.com/incident/42");

  // 3. Diagnose button is hidden until Error Details are expanded, and raw details redact secrets
  expect(app.shows("id:solo-error-retry-banner-diagnose-btn")).toBe(false);
  await app.press("id:solo-error-retry-banner-details-toggle");
  await app.waitFor("id:solo-error-retry-banner-details-body");
  await app.waitFor("id:solo-error-retry-banner-diagnose-btn");
  await app.waitFor("text:/\\[REDACTED/");
  expect(app.shows("text:/sk-live-secret-99887766/")).toBe(false);

  // 4. Collapsing details hides details body and Diagnose button
  await app.press("id:solo-error-retry-banner-details-toggle");
  expect(app.shows("id:solo-error-retry-banner-details-body")).toBe(false);
  expect(app.shows("id:solo-error-retry-banner-diagnose-btn")).toBe(false);

  // 5. Escape dismisses the visible live ErrorBanner cleanly while persisted ErrorMessageCard stays
  await app.keyboard.press("escape");
  expect(app.shows("id:solo-error-retry-banner")).toBe(false);
  expect(app.shows("id:error-message-card")).toBe(true);

  // 6. Persisted ErrorMessageCard expands its own redacted details without a Retry button
  await app.press("id:error-message-card-details-toggle");
  await app.waitFor("id:error-message-card-details-body");
  expect(app.shows("text:/sk-demo-secret-12345678/")).toBe(false);
});

test("M2 Batch 6a: ChatImageView lightbox, ChatAudioCard, VideoSitePreview, ToolPayloadLightbox, and TextLightbox", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. Expand WorkGroup & click Read tool row on sess-demo-1 (opens file in sidebar);
  //    paste long block -> open ToolPayloadLightbox -> Escape closes
  await app.press("id:solo-work-group-toggle-msg-demo-a1");
  await app.waitFor("id:tool-toggle-tc-1");
  await app.press("id:tool-toggle-tc-1");
  await app.waitFor("id:rsb-file-preview");

  const longPayload = Array.from({ length: 26 }, (_, i) => `{"line": ${i + 1}}`).join("\n");
  await app.paste("id:solo-composer-input", { text: longPayload });
  await app.waitFor("id:composer-pasted-text-chip");
  await app.press("id:composer-pasted-text-chip");
  await app.waitFor("id:tool-payload-lightbox");
  await app.waitFor("id:tool-payload-lightbox-text-editor");
  await app.keyboard.press("escape");
  expect(app.shows("id:tool-payload-lightbox")).toBe(false);
  await app.clear("id:solo-composer-input");

  // 2. Switch to sess-demo-plan -> verify ChatImageView, ChatAudioCard, and VideoSitePreview
  await app.press("id:solo-session-sess-demo-plan");
  await app.waitFor("id:solo-media-image-demo-img-1");
  await app.waitFor("id:solo-media-audio-demo-audio-1");
  await app.waitFor("id:solo-media-site-demo-site-1");

  // Click image -> opens MediaLightboxModal -> preview image + copy/save/annotate tools + keyboard zoom -> Escape closes
  await app.press("id:solo-media-image-demo-img-1");
  await app.waitFor("id:media-lightbox-modal");
  await app.waitFor("id:lightbox-preview-image");
  expect(app.shows("id:lightbox-copy-btn")).toBe(true);
  await app.keyboard.press("plus");
  await app.keyboard.press("minus");
  await app.keyboard.press("0");
  await app.keyboard.press("escape");
  expect(app.shows("id:media-lightbox-modal")).toBe(false);

  // Audio card shows duration 2:55 and copy description button works
  await app.waitFor("text:2:55");
  await app.press("id:chat-audio-copy-desc-btn");
  expect(app.clipboard()).toBe("ambient, warm synth, lo-fi coding session");

  // VideoSitePreview source link opens YouTube watch URL
  await app.press("id:video-site-source-link");
  expect(app.openedUrls()).toContain("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30");
});

test("M2 Batch 6b: SessionLinkChip, ProjectLinkChip, SettingsLinkChip, SentAgentReferenceChip, UserMessageUrlLink, and RichAnswer", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // Switch to sess-demo-plan where Batch 6b user links, SentAgentReferenceChip, and RichAnswer are seeded
  await app.press("id:solo-session-sess-demo-plan");
  await app.waitFor("id:solo-user-refs-msg-plan-u1");

  // 1. SentAgentReferenceChip renders persisted browser-tab and project references
  expect(app.shows("id:solo-user-ref-msg-plan-u1-0")).toBe(true);
  expect(app.shows("id:solo-user-ref-msg-plan-u1-1")).toBe(true);

  // 2. UserMessageUrlLink opens the external docs URL cleanly
  await app.press("id:user-url-msg-plan-u1-5");
  expect(app.openedUrls()).toContain("https://docs.example.com/m2-spec");

  // 3. SettingsLinkChip opens Settings modal directly on built-in tools tab, then closes via Escape
  await app.press("id:user-settings-chip-msg-plan-u1-3");
  await app.waitFor("id:settings-dialog");
  await app.waitFor("id:settings-builtin-tools-p1");
  await app.press("id:settings-close-btn");
  expect(app.shows("id:settings-dialog")).toBe(false);

  // 4. RichAnswer renders interactive tabs, stat, check toggle, and bar chart
  await app.waitFor("id:rich-stat-stat-batches");
  await app.waitFor("text:6 / 6");
  await app.press("id:rich-check-chk-audit");
  await app.press("id:rich-tab-btn-tab-metrics");
  await app.waitFor("id:rich-chart-bar-chart-m2");
  await app.waitFor("text:Media+Rich");
  await app.press("id:rich-tab-btn-tab-overview");
  await app.waitFor("id:rich-stat-stat-batches");

  // 5. SessionLinkChip navigates directly to the referenced session (sess-demo-long)
  await app.press("id:user-session-chip-msg-plan-u1-1");
  await app.waitUntil(() => app.texts().join("\n").includes("长对话与多工具工作流验证"), { timeout: 3000 });
});

test("M3 Batch 1: Standard ModelSelector (Electron default), UnifiedModelPanel + Rail + Flyout, EffortSlider, and VendorSegmentedSwitcher", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. Open Electron-default StandardModelDropdown from composer toolbar pill (non-collapsed height + VendorSegmentedSwitcher)
  await app.waitFor("id:solo-model-select");
  await app.press("id:solo-model-select");
  await app.waitFor("id:standard-model-panel");
  await app.waitFor("id:standard-model-list");
  await app.waitFor("id:model-selector-vendor-switcher");
  await app.waitFor("id:model-effort-footer");
  const stdListRect = app.layout("id:standard-model-list");
  expect(stdListRect && stdListRect.height >= 120).toBe(true);

  // 2. Select Claude Opus 4.6 -> closes panel & updates trigger pill, then update EffortSlider footer to max
  await app.press("id:standard-model-row-claude-opus-4-6");
  await app.waitUntil(() => !app.shows("id:standard-model-panel"), { timeout: 2000 });
  await app.waitFor("text:Claude Opus 4.6");

  await app.press("id:solo-model-select");
  await app.waitFor("id:model-effort-footer-slider");
  await app.drag("id:model-effort-footer-slider >> label:推理强度", { x: 140, y: 0 });
  await app.waitFor("text:最高");

  // 3. Two-step VendorSegmentedSwitcher to Codex in a session with history prompts cross-engine confirm -> select GPT-5.3 Codex
  await app.press("id:model-selector-vendor-switcher-codex");
  await app.waitFor("id:cross-engine-switch-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitFor("id:standard-model-row-gpt-5.3-codex");
  await app.press("id:standard-model-row-gpt-5.3-codex");
  await app.waitUntil(() => !app.shows("id:standard-model-panel"), { timeout: 2000 });
  await app.waitFor("text:GPT-5.3 Codex");

  // 4. AgentSelect dropdown in Automations modal toggles Claude <-> Codex cleanly
  await app.press("id:solo-nav-automations");
  await app.press("id:auto-new-toggle-btn");
  await app.waitFor("id:auto-new-engine");
  await app.press("id:auto-new-engine");
  await app.waitFor("id:agent-select-option-codex");
  await app.press("id:agent-select-option-codex");
  await app.waitUntil(() => !app.shows("id:agent-select-panel"), { timeout: 2000 });
  await app.press("id:auto-new-engine");
  await app.waitFor("id:agent-select-option-cc");
  await app.press("id:agent-select-option-cc");
  await app.waitUntil(() => !app.shows("id:agent-select-panel"), { timeout: 2000 });

  // 5. Dedicated UnifiedModelPanel harness verifies Rail, Favorites, Flyout, Escape, and non-collapsed Taffy Scroll height
  const unifiedApp = await open("./src/protocol/fixtures/unifiedModelPanelHarness.tsx", {
    width: 1024,
    height: 768,
    platform: "windows",
  });
  await unifiedApp.press("id:unified-harness-trigger");
  await unifiedApp.waitFor("id:unified-model-panel");
  await unifiedApp.waitFor("id:unified-model-rail");
  await unifiedApp.waitFor("id:unified-model-list");
  const unifiedListRect = unifiedApp.layout("id:unified-model-list");
  expect(unifiedListRect && unifiedListRect.height >= 160).toBe(true);

  await unifiedApp.press("id:unified-rail-favorites");
  await unifiedApp.waitFor("id:unified-model-empty");
  await unifiedApp.press("id:unified-rail-all");
  await unifiedApp.waitFor("id:unified-row-model::awb-server::claude-opus-4-6");

  await unifiedApp.press("id:unified-row-star-model::awb-server::claude-opus-4-6");
  await unifiedApp.press("id:unified-rail-favorites");
  await unifiedApp.waitFor("id:unified-section-favorites");
  await unifiedApp.press("id:unified-rail-all");

  await unifiedApp.press("id:unified-row-customize-model::awb-server::gpt-5.4");
  await unifiedApp.waitFor("id:unified-model-config-flyout");
  await unifiedApp.waitFor("id:flyout-engine-cc");
  await unifiedApp.waitFor("id:flyout-engine-codex");
  await unifiedApp.press("id:flyout-engine-cc");
  await unifiedApp.waitFor("id:flyout-reset-btn");
  await unifiedApp.press("id:flyout-reset-btn");
  await unifiedApp.waitUntil(() => !unifiedApp.shows("id:flyout-reset-btn"), { timeout: 2000 });
  await unifiedApp.keyboard.press("escape");
  await unifiedApp.waitUntil(() => !unifiedApp.shows("id:unified-model-config-flyout"), { timeout: 2000 });
  expect(unifiedApp.shows("id:unified-model-panel")).toBe(true);
});

test("M3 Batch 2: PermissionSelector, FullAccessConfirmContent, PlanModeIndicator, AgentSelect, FastModeToggle, and SendButton", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. PermissionSelector: open popover, select Plan mode -> PlanModeIndicator appears above composer, exit restores Default
  await app.press("id:solo-permission-select");
  await app.waitFor("id:permission-selector-panel");
  await app.press("id:permission-option-plan");
  await app.waitFor("id:plan-mode-indicator");
  await app.press("id:plan-mode-exit-btn");
  await app.waitUntil(() => !app.shows("id:plan-mode-indicator"), { timeout: 2000 });

  // 2. Full access upgrade opens FullAccessConfirmContent with 3 checklist rows; Cancel keeps default, Confirm switches to Full access
  await app.press("id:solo-permission-select");
  await app.waitFor("id:permission-option-bypassPermissions");
  await app.press("id:permission-option-bypassPermissions");
  await app.waitFor("id:full-access-confirm-dialog");
  await app.waitFor("id:full-access-confirm-content");
  await app.waitFor("id:full-access-item-files");
  await app.waitFor("id:full-access-item-commands");
  await app.waitFor("id:full-access-item-network");
  await app.press("id:confirm-dialog-cancel");
  await app.waitUntil(() => !app.shows("id:full-access-confirm-dialog"), { timeout: 2000 });
  expect(app.texts()).toContain("默认权限");

  await app.press("id:solo-permission-select");
  await app.press("id:permission-option-bypassPermissions");
  await app.waitFor("id:full-access-confirm-dialog");
  await app.press("id:confirm-dialog-confirm");
  await app.waitUntil(() => !app.shows("id:full-access-confirm-dialog"), { timeout: 2000 });
  await app.waitFor("text:完全访问");

  // 3. New Session (home variant): AgentSelect pill switches Claude -> Codex (normalizing Codex permission options) & SendButton disables when empty
  await app.press("id:solo-new-session-btn");
  await app.waitFor("id:solo-engine-select");
  expect(app.enabled("id:solo-send-btn")).toBe(false);

  await app.press("id:solo-engine-select");
  await app.waitFor("id:agent-select-panel");
  await app.press("id:agent-select-option-codex");
  await app.waitUntil(() => !app.shows("id:agent-select-panel"), { timeout: 2000 });

  // On Codex, PermissionSelector hides Claude-only acceptEdits & plan
  await app.press("id:solo-permission-select");
  await app.waitFor("id:permission-selector-panel");
  expect(app.shows("id:permission-option-acceptEdits")).toBe(false);
  expect(app.shows("id:permission-option-plan")).toBe(false);
  expect(app.shows("id:permission-option-auto")).toBe(true);
  await app.press("id:permission-option-auto");

  // Typing enables SendButton
  await app.type("id:solo-composer-input", "hello batch 2");
  expect(app.enabled("id:solo-send-btn")).toBe(true);

  // 4. AutomationsView renders shared FastModeToggle when engine has Fast capability
  await app.press("id:solo-nav-automations");
  await app.press("id:auto-new-toggle-btn");
  await app.waitFor("id:auto-new-fast-toggle");
  await app.press("id:auto-new-fast-toggle");
});

test("M3 Batch 3: NewGoalDialog + GoalAdvancedLimits, GoalIndicator pause/resume/edit/clear, PlanViewerCard 4 states & PlanActionCard", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. NewGoalDialog + GoalAdvancedLimits (max turns = 20, budget = 1M) -> GoalIndicator mounts above composer
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:composer-plus-goal-btn");
  await app.press("id:composer-plus-goal-btn");
  await app.waitFor("id:solo-new-goal-dialog");
  await app.press("id:new-goal-limits-toggle");
  await app.waitFor("id:new-goal-limits-body");
  await app.press("id:new-goal-limits-max-turns");
  await app.waitFor("id:new-goal-limits-max-turns-opt-20");
  await app.press("id:new-goal-limits-max-turns-opt-20");
  await app.press("id:new-goal-limits-budget-tokens");
  await app.waitFor("id:new-goal-limits-budget-tokens-opt-1000000");
  await app.press("id:new-goal-limits-budget-tokens-opt-1000000");
  await app.type("id:solo-goal-input", "完成 M3 Batch 3 目标与计划卡片对齐");
  await app.press("id:solo-goal-save-btn");
  await app.waitUntil(() => !app.shows("id:solo-new-goal-dialog"), { timeout: 2000 });
  await app.waitFor("id:solo-goal-banner");
  expect(app.texts().join("\n")).toContain("0 / 20 轮");
  await app.waitFor("id:solo-goal-elapsed");

  // 2. GoalIndicator: Pause -> Resume -> EditGoalDialog -> Clear
  await app.press("id:solo-goal-pause-btn");
  await app.waitFor("id:solo-goal-resume-btn");
  expect(app.shows("id:solo-goal-elapsed")).toBe(false);
  await app.press("id:solo-goal-resume-btn");
  await app.waitFor("id:solo-goal-pause-btn");

  await app.press("id:solo-goal-edit-btn");
  await app.waitFor("id:solo-edit-goal-dialog");
  await app.clear("id:solo-edit-goal-input");
  await app.type("id:solo-edit-goal-input", "更新后的目标内容");
  await app.press("id:solo-edit-goal-save-btn");
  await app.waitUntil(() => !app.shows("id:solo-edit-goal-dialog"), { timeout: 2000 });
  expect(app.texts().join("\n")).toContain("更新后的目标内容");

  await app.press("id:solo-goal-clear-btn");
  await app.waitUntil(() => !app.shows("id:solo-goal-banner"), { timeout: 2000 });

  // 3. PlanViewerCard 4-state cycle + restore lastExpandedState ("edit") + composer mutually hidden + PlanActionCard Esc & submit
  await app.press("id:solo-session-sess-demo-plan");
  await app.waitFor("id:solo-plan-viewer-card");
  await app.waitFor("id:solo-plan-outline");
  await app.waitFor("id:solo-plan-action-card");
  expect(app.shows("id:solo-composer-input")).toBe(false);
  expect(app.shows("id:solo-plan-approve-enter-hint")).toBe(true);

  // half -> expanded -> edit -> minimized -> restore directly back to edit -> exit edit
  await app.press("id:solo-plan-mode-expanded");
  await app.press("id:solo-plan-mode-edit");
  await app.waitFor("id:solo-plan-editor");
  await app.press("id:solo-plan-mode-minimized");
  await app.waitFor("id:solo-plan-minimized-bar");
  await app.press("id:solo-plan-mode-restore");
  await app.waitFor("id:solo-plan-editor");
  await app.press("id:solo-plan-mode-expanded");
  await app.waitFor("id:solo-plan-outline");

  // PlanActionCard feedback editor: Escape collapses & clears draft without cancelling plan, then re-open & submit
  await app.press("id:solo-plan-feedback-toggle");
  await app.waitFor("id:solo-plan-feedback-input");
  expect(app.shows("id:solo-plan-approve-enter-hint")).toBe(false);
  expect(app.enabled("id:solo-plan-feedback-send")).toBe(false);
  await app.type("id:solo-plan-feedback-input", "临时草稿");
  await app.keyboard.press("escape");
  await app.waitFor("id:solo-plan-feedback-toggle");
  expect(app.shows("id:solo-plan-viewer-card")).toBe(true);
  expect(app.shows("id:solo-plan-approve-enter-hint")).toBe(true);

  await app.press("id:solo-plan-feedback-toggle");
  await app.waitFor("id:solo-plan-feedback-input");
  await app.type("id:solo-plan-feedback-input", "请把第 2 步拆分为两个独立任务");
  expect(app.enabled("id:solo-plan-feedback-send")).toBe(true);
  await app.press("id:solo-plan-feedback-send");
  await app.waitUntil(() => !app.shows("id:solo-plan-viewer-card"), { timeout: 2000 });
  await app.waitFor("id:solo-composer-input");
});

test("M3 Batch 4a-1: WorktreeChipsRow branch search/toggle, SendDeliveryTip right-click swap/send, and PendingQueuePanel collapse/edit/pause/resume", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. WorktreeChipsRow: open branch dropdown, filter branches, pick feat/nsh-parity, toggle worktree checkbox
  await app.waitFor("id:create-agent-branch-worktree");
  await app.press("id:create-agent-branch-chip");
  await app.waitFor("id:worktree-branch-search-input");
  await app.type("id:worktree-branch-search-input", "nsh");
  await app.waitFor("id:worktree-branch-opt-feat/nsh-parity");
  await app.press("id:worktree-branch-opt-feat/nsh-parity");
  expect(app.texts().join("\n")).toContain("feat/nsh-parity");
  await app.press("id:composer-worktree-toggle");

  // 2. Start a streaming Demo turn -> enqueue 5 real follow-up messages -> verify 3-row collapse + "还有 2 条"
  await app.type("id:solo-composer-input", "[slow-demo] 开始验证排队与投递提示");
  await app.press("id:solo-send-btn");
  await app.waitFor("id:solo-stop-btn");

  for (let i = 1; i <= 5; i += 1) {
    await app.type("id:solo-composer-input", `队列任务 ${i}`);
    await app.waitFor("id:solo-queue-send-btn");
    await app.press("id:solo-queue-send-btn");
  }

  await app.waitFor("id:solo-pending-queue-bar");
  await app.waitFor("id:solo-queue-footer");
  expect(app.shows("id:solo-queue-item-2")).toBe(true);
  expect(app.shows("id:solo-queue-item-3")).toBe(false);
  expect(app.texts().join("\n")).toContain("还有 2 条");

  // Expand to 5 rows then collapse back to 3
  await app.press("id:solo-queue-toggle-all");
  await app.waitFor("id:solo-queue-item-4");
  await app.press("id:solo-queue-toggle-all");
  expect(app.shows("id:solo-queue-item-4")).toBe(false);

  // Edit row 0 in composer (upstream PendingQueuePanel: in-conversation queue bubbles show action icons & edit in composer) + save, then delete row 0
  await app.waitFor("id:solo-queue-edit-0");
  await app.press("id:solo-queue-edit-0");
  await app.waitFor("id:solo-queue-edit-save");
  await app.clear("id:solo-composer-input");
  await app.type("id:solo-composer-input", "已编辑队列任务 1");
  await app.press("id:solo-queue-edit-save");
  await app.waitUntil(() => app.texts().join("\n").includes("已编辑队列任务 1"), { timeout: 2000 });
  await app.waitFor("id:solo-queue-del-0");
  await app.press("id:solo-queue-del-0");
  await app.waitUntil(() => !app.texts().join("\n").includes("已编辑队列任务 1"), { timeout: 2000 });

  // 3. SendDeliveryTip: right-click running-turn SendButton -> swap default (shows "已设为默认") -> send via row
  await app.type("id:solo-composer-input", "通过投递浮层插话");
  await app.waitFor("id:solo-queue-send-btn");
  await app.rightClick("id:solo-queue-send-btn");
  await app.waitFor("id:send-delivery-swap-btn");
  await app.press("id:send-delivery-swap-btn");
  expect(app.texts().join("\n")).toContain("已设为默认");
  await app.press("id:send-delivery-row-default");
  await app.waitUntil(() => app.texts().join("\n").includes("[Steer] 通过投递浮层插话"), {
    timeout: 3000,
  });

  // 4. Stop pauses remaining queued items -> shows paused footer + Continue sending pill -> Resume
  await app.press("id:solo-stop-btn");
  await app.waitFor("id:solo-queue-paused-label");
  await app.waitFor("id:solo-queue-pause-resume");
  await app.press("id:solo-queue-pause-resume");
  await app.waitUntil(() => !app.shows("id:solo-queue-paused-label"), { timeout: 2000 });

  // 5. Switching to ssh:// remote workspace completely hides WorktreeChipsRow (capability gate)
  await app.press("text:Codex 远端工作区路径映射");
  await app.waitUntil(() => !app.shows("id:create-agent-branch-worktree"), { timeout: 2000 });
});

test("M3 Batch 4a-2: FolderPickerPopover, AddRemoteProjectDialog (Existing/Browse/mkdir), ExtraDirsButton, AtMentionPanel, and SlashCommandPalette", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. FolderPickerPopover -> AddRemoteProjectDialog (Existing tab + Browse tab navigation + submit)
  await app.waitFor("id:composer-folder-picker-trigger");
  await app.press("id:composer-folder-picker-trigger");
  await app.waitFor("id:folder-picker-popover");
  await app.waitFor("id:folder-picker-add-remote-btn");
  await app.press("id:folder-picker-add-remote-btn");

  await app.waitFor("id:add-remote-project-dialog");
  await app.waitFor("id:add-remote-existing-beatrice");
  await app.press("id:add-remote-tab-browse");
  await app.waitFor("id:add-remote-entry-projects");
  await app.press("id:add-remote-entry-projects");
  await app.waitFor("id:add-remote-entry-api-gateway");
  await app.press("id:add-remote-entry-api-gateway");
  await app.press("id:add-remote-submit-btn");
  await app.waitUntil(() => !app.shows("id:add-remote-project-dialog"), { timeout: 3000 });
  expect(app.texts().join("\n")).toContain("ssh://dev-227/home/dev/projects/api-gateway");

  // 2. AddRemoteProjectDialog missing remote directory triggers confirm + mkdirP
  await app.press("id:composer-folder-picker-trigger");
  await app.waitFor("id:folder-picker-add-remote-btn");
  await app.press("id:folder-picker-add-remote-btn");
  await app.waitFor("id:add-remote-project-dialog");
  await app.press("id:add-remote-tab-browse");
  await app.waitFor("id:add-remote-path-input");
  await app.clear("id:add-remote-path-input");
  await app.type("id:add-remote-path-input", "/home/dev/fresh-proj");
  await app.press("id:add-remote-submit-btn");
  await app.waitFor("id:add-remote-mkdir-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitUntil(() => !app.shows("id:add-remote-project-dialog"), { timeout: 3000 });
  expect(app.texts().join("\n")).toContain("ssh://dev-227/home/dev/fresh-proj");

  // 3. ExtraDirsButton (+) -> embedded AtMentionPanel search + add/remove reference directory with ×1 badge
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:extra-dirs-at-mention-panel");
  await app.waitFor("id:at-mention-search-input");
  await app.type("id:at-mention-search-input", "App");
  await app.clear("id:at-mention-search-input");
  await app.waitFor("id:at-mention-action-add-ref-dir");
  await app.press("id:at-mention-action-add-ref-dir");
  await app.waitFor("id:extra-dir-add-input");
  await app.type("id:extra-dir-add-input", "/opt/shared-docs");
  await app.press("id:extra-dir-add-confirm-btn");
  await app.waitFor("id:extra-dir-row-shared-docs");
  await app.waitFor("id:composer-extra-dirs-count");
  expect(app.texts().join("\n")).toContain("×1");
  await app.hover("id:extra-dir-row-shared-docs");
  await app.waitFor("id:extra-dir-remove-shared-docs");
  await app.press("id:extra-dir-remove-shared-docs");
  await app.waitUntil(() => !app.shows("id:composer-extra-dirs-count"), { timeout: 2000 });
  await app.press("id:composer-extra-dirs-btn");

  // 4. SlashCommandPalette grouped sections (Skills / 应用 / Agent) + 280px side description card
  await app.clear("id:solo-composer-input");
  await app.type("id:solo-composer-input", "/");
  await app.waitFor("id:composer-slash-palette");
  await app.waitFor("id:slash-palette-group-app");
  await app.waitFor("id:slash-palette-group-agent");
  await app.waitFor("id:slash-palette-tooltip-card");
  await app.press("id:composer-slash-item-help");
  await app.waitUntil(() => !app.shows("id:composer-slash-palette"), { timeout: 2000 });

  // 5. Standalone @ AtMentionPanel in composer
  await app.clear("id:solo-composer-input");
  await app.type("id:solo-composer-input", "@");
  await app.waitFor("id:composer-mention-palette");
  await app.press("id:at-mention-action-add-files");
});

test("M3 Batch 4b: HomeUsageDashboard collapse/expand, UsageHeatmap, UsageDailyBars, and Settings token heatmap", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. Navigate to New Chat Home screen -> verify HomeUsageDashboard, 5 stat cells, UsageHeatmap, and UsageDailyBars
  await app.press("id:solo-new-session-btn");
  await app.waitFor("id:solo-home-view");
  await app.waitFor("id:home-usage-dashboard");
  await app.waitFor("id:home-usage-expanded-body");
  expect(app.shows("id:home-usage-stat-today")).toBe(true);
  expect(app.shows("id:home-usage-stat-tokens")).toBe(true);
  expect(app.shows("id:home-usage-stat-monthly")).toBe(true);
  expect(app.shows("id:home-usage-stat-streak")).toBe(true);
  expect(app.shows("id:home-usage-stat-last30d")).toBe(true);
  expect(app.shows("id:usage-heatmap")).toBe(true);
  expect(app.shows("id:usage-daily-bars")).toBe(true);
  expect(app.shows("id:usage-heatmap-cell-2026-12-11")).toBe(true);
  expect(app.shows("id:usage-daily-bar-2026-12-11")).toBe(true);

  // 2. Collapse -> single-line summary visible & expanded body hidden; click collapsed bar -> expands back
  await app.press("id:home-usage-toggle-btn");
  await app.waitFor("id:home-usage-collapsed-summary");
  expect(app.shows("id:home-usage-expanded-body")).toBe(false);
  await app.press("id:home-usage-toggle-btn");
  await app.waitFor("id:home-usage-expanded-body");
  expect(app.shows("id:home-usage-collapsed-summary")).toBe(false);

  // 3. Settings -> Usage tab mounts token-only clickable UsageHeatmap with scoped cell testID & selected-day summary
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-usage");
  await app.waitFor("id:settings-usage-token-heatmap");
  await app.press("id:settings-usage-token-heatmap-cell-2026-12-11");
  await app.press("id:settings-close-btn");
});

test("M3 Batch 5: MentionChipNode, PastedTextChipNode (paste + lightbox edit), ComposerQuoteNode, and ListComposerTextarea", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");
  await app.waitFor("id:solo-composer-input");

  // 1. Long paste (>= 24 lines) collapses into atomic PastedTextChipNode -> click opens editable
  //    ToolPayloadLightbox -> short non-empty edit updates the chip in place (`ChatInput.tsx:2955-2980`),
  //    and clearing to empty deletes the chip.
  const longBlock = Array.from({ length: 26 }, (_, i) => `log line ${i + 1}`).join("\n");
  await app.paste("id:solo-composer-input", { text: longBlock });
  await app.waitFor("id:composer-pasted-text-chip");
  expect(app.texts().join("\n")).toContain("粘贴的文本(26 行)");

  await app.press("id:composer-pasted-text-chip");
  await app.waitFor("id:tool-payload-lightbox");
  await app.waitFor("id:tool-payload-lightbox-text-editor");
  await app.clear("id:tool-payload-lightbox-text-editor");
  await app.type("id:tool-payload-lightbox-text-editor", "short edited paste");
  await app.press("id:tool-payload-lightbox-save-btn");
  await app.waitUntil(() => !app.shows("id:tool-payload-lightbox"));
  expect(app.shows("id:composer-pasted-text-chip")).toBe(true);
  expect(app.texts().join("\n")).toContain("粘贴的文本(1 行)");

  await app.press("id:composer-pasted-text-chip");
  await app.waitFor("id:tool-payload-lightbox-text-editor");
  await app.clear("id:tool-payload-lightbox-text-editor");
  await app.press("id:tool-payload-lightbox-save-btn");
  await app.waitUntil(() => !app.shows("id:tool-payload-lightbox"));
  expect(app.shows("id:composer-pasted-text-chip")).toBe(false);

  // 1b. ComposerRichInput caret-aware list continuation: structured orderedList (`Shift+Enter` -> `2.`)
  //     plus plain-text `> ` quote prefix continuation + single Backspace exit
  await app.clear("id:solo-composer-input");
  await app.type("id:solo-composer-input", "1. 列表项");
  await app.keyboard.press("shift+enter");
  expect(app.texts()).toContain("2.");
  await app.keyboard.press("backspace");
  expect(app.texts()).not.toContain("2.");

  await app.clear("id:solo-composer-input");
  await app.type("id:solo-composer-input", "> 引用行");
  await app.keyboard.press("shift+enter");
  expect(app.texts().join("\n")).toContain("> 引用行\n> ");
  await app.keyboard.press("backspace");
  expect(app.texts().join("\n")).not.toContain("> 引用行\n> ");

  // 2. Pasting a session deep link inserts an atomic session MentionChipNode inline
  await app.clear("id:solo-composer-input");
  await app.paste("id:solo-composer-input", { text: "beatrice://session/sess-demo-1" });
  await app.waitFor("id:composer-mention-chip-session");

  // 3. Typing `@` and selecting a workspace file inserts an atomic file MentionChipNode inline
  await app.clear("id:solo-composer-input");
  await app.type("id:solo-composer-input", "@");
  await app.waitFor("id:composer-mention-palette");
  await app.press("id:composer-mention-item-App.tsx");
  await app.waitFor("id:composer-mention-chip-file");

  // 4. Pasting a composer-quoted block renders inline ComposerQuoteNode inside RichEditor, and message Add-to-Chat inserts session MentionChipNode
  await app.clear("id:solo-composer-input");
  await app.paste("id:solo-composer-input", {
    text: "> <!-- cindy-composer-quote -->\n> 验证行内引用芯片\n> — source: src/App.tsx#L1-L2\n\n请检查",
  });
  await app.waitFor("id:composer-quote-chip");
  expect(app.texts().join("\n")).toContain("验证行内引用芯片");

  await app.clear("id:solo-composer-input");
  await app.hover("id:solo-msg-assistant");
  await app.waitFor("id:solo-msg-more-msg-demo-a1");
  await app.press("id:solo-msg-more-msg-demo-a1");
  await app.waitFor("id:solo-msg-add-to-chat-msg-demo-a1");
  await app.press("id:solo-msg-add-to-chat-msg-demo-a1");
  await app.waitFor("id:composer-mention-chip-session");

  // 5. ListComposerTextarea inside NewGoalDialog: Shift+Enter continues numbered list, Backspace exits empty item, Alt+Enter inserts newline without submitting
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:composer-plus-goal-btn");
  await app.press("id:composer-plus-goal-btn");
  await app.waitFor("id:solo-goal-input");
  await app.clear("id:solo-goal-input");
  await app.type("id:solo-goal-input", "1. 第一步");
  await app.keyboard.press("shift+enter");
  expect(app.value("id:solo-goal-input")).toBe("1. 第一步\n2. ");
  await app.keyboard.press("backspace");
  expect(app.value("id:solo-goal-input")).toBe("1. 第一步\n");
  await app.keyboard.press("alt+enter");
  expect(app.value("id:solo-goal-input")).toBe("1. 第一步\n\n");
  expect(app.shows("id:solo-new-goal-dialog")).toBe(true);
  await app.keyboard.press("escape");
});

test("M1 Batch 1: ChromeActions, MenuButton, ContentHeader, FadeSwitcher, and Win/Mac WindowControls", async () => {
  // 1. Windows shell chrome: persistent top-left ChromeActions + top-right toggles + WindowControls
  const winApp = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
  });
  await enterDemo(winApp);
  await winApp.waitFor("id:solo-workspace");
  await winApp.waitFor("id:chrome-actions");
  await winApp.waitFor("id:solo-content-header");
  await winApp.waitFor("id:solo-route-fade-switcher");
  await winApp.waitFor("id:window-chrome-top-right");
  await winApp.waitFor("id:window-controls");
  expect(winApp.shows("id:window-control-minimize")).toBe(true);
  expect(winApp.shows("id:window-control-maximize")).toBe(true);
  expect(winApp.shows("id:window-control-close")).toBe(true);
  // Windows RightSidebar uses 2-row header (46px drag strip + 36px TabBar)
  expect(winApp.shows("id:rsb-win-drag-strip")).toBe(true);
  expect(winApp.shows("id:rsb-tab-bar")).toBe(true);
  expect(winApp.shows("id:rsb-chrome-right-spacer")).toBe(false);
  // Demo feedback updates surface unread dot on MenuButton
  expect(winApp.shows("id:chrome-menu-unread-dot")).toBe(true);

  // Persistent toggle-left-sidebar-btn collapses and re-expands sidebar cleanly
  await winApp.press("id:toggle-left-sidebar-btn");
  expect(winApp.shows("id:beatrice-sidebar")).toBe(false);
  expect(winApp.shows("id:toggle-left-sidebar-btn")).toBe(true);
  await winApp.press("id:toggle-left-sidebar-btn");
  await winApp.waitFor("id:beatrice-sidebar");

  // Leaving Solo chat (Automations) hides RightSidebar cleanly while preserving preference on return
  await winApp.press("id:solo-nav-automations");
  await winApp.waitFor("id:solo-automations-view");
  expect(winApp.shows("id:right-sidebar")).toBe(false);
  await winApp.press("id:solo-pinned-sess-demo-1");
  await winApp.waitFor("id:right-sidebar");

  // MenuButton shows unread issues badge, opens Settings (with 46px drag bar, hiding ChromeActions while keeping WindowControls)
  await winApp.press("id:chrome-menu-btn");
  await winApp.waitFor("id:chrome-menu-settings");
  expect(winApp.shows("id:chrome-menu-issues-badge")).toBe(true);
  await winApp.press("id:chrome-menu-settings");
  await winApp.waitFor("id:settings-dialog");
  expect(winApp.shows("id:settings-drag-bar")).toBe(true);
  expect(winApp.shows("id:chrome-actions")).toBe(false);
  expect(winApp.shows("id:window-controls")).toBe(true);
  await winApp.press("id:settings-close-btn");
  await winApp.waitFor("id:chrome-actions");

  // MenuButton Help Manual opens external /help/ URL
  await winApp.press("id:chrome-menu-btn");
  await winApp.waitFor("id:chrome-menu-help-manual");
  await winApp.press("id:chrome-menu-help-manual");
  expect(winApp.openedUrls()).toContain("https://demo.beatrice.local/help/");

  // Team mode ContentHeader + MenuButton Settings opens unified Settings with Team Space section (upstream useSettingsPath)
  await winApp.press("id:mode-switcher-trigger");
  await winApp.waitFor("id:mode-switch-team");
  await winApp.press("id:mode-switch-team");
  await winApp.waitFor("id:team-content-header");
  await winApp.waitFor("id:team-route-fade-switcher");
  await winApp.press("id:chrome-menu-btn");
  await winApp.waitFor("id:chrome-menu-settings");
  await winApp.press("id:chrome-menu-settings");
  await winApp.waitFor("id:settings-dialog");
  await winApp.waitFor("id:settings-team-space-nav");
  await winApp.waitFor("id:team-settings-panel-content");

  // Closing the window keeps the app in the tray until Settings say to quit; then the close caption quits
  await winApp.press("id:settings-tab-general");
  await winApp.press("id:settings-close-behavior-quit");
  await winApp.press("id:window-control-close");
  expect(winApp.shows("id:app-shell")).toBe(false);

  // 2. macOS shell chrome: no Windows caption buttons, merged single-row RightSidebar with spacer
  const macApp = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "macos",
  });
  await enterDemo(macApp);
  await macApp.waitFor("id:solo-workspace");
  await macApp.waitFor("id:chrome-actions");
  await macApp.waitFor("id:window-chrome-top-right");
  expect(macApp.shows("id:window-controls")).toBe(false);
  expect(macApp.shows("id:toggle-right-sidebar-btn")).toBe(true);
  expect(macApp.shows("id:solo-terminal-toggle-btn")).toBe(true);
  expect(macApp.shows("id:rsb-win-drag-strip")).toBe(false);
  expect(macApp.shows("id:rsb-chrome-right-spacer")).toBe(true);
});

test("M1 Batch 2: SidebarTopNav search collapse, pinned reorder, collapsed Peek drawer, and Rail L1/L2 hover panels + preview card", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
  });
  await enterDemo(app);
  await app.waitFor("id:solo-workspace");
  await app.waitFor("id:sidebar-top-nav");

  // 1. SidebarTopNav hides Automations & Plugins rows while search query is active
  expect(app.shows("id:solo-nav-automations")).toBe(true);
  expect(app.shows("id:solo-nav-plugins")).toBe(true);
  await app.type("id:solo-search-input", "NSH");
  expect(app.shows("id:solo-nav-automations")).toBe(false);
  expect(app.shows("id:solo-nav-plugins")).toBe(false);
  await app.press("id:solo-search-clear-btn");
  await app.waitFor("id:solo-nav-automations");
  expect(app.shows("id:solo-nav-plugins")).toBe(true);

  // 2. Pinning a second session via row more menu exposes pinned up/down reorder buttons synced with manualPinnedOrder
  await app.hover("id:solo-session-sess-demo-long");
  await app.press("id:solo-session-more-sess-demo-long");
  await app.waitFor("id:solo-row-menu-pin-sess-demo-long");
  await app.press("id:solo-row-menu-pin-sess-demo-long");
  await app.waitFor("id:solo-pinned-sess-demo-long");
  await app.hover("id:solo-pinned-sess-demo-1");
  expect(app.shows("id:solo-pinned-down-sess-demo-1") || app.shows("id:solo-pinned-down-sess-demo-long")).toBe(true);

  // 3. Collapsed sidebar hover-peek drawer opens on toggle hover (after unlock) and closes on Escape
  await app.press("id:toggle-left-sidebar-btn");
  expect(app.shows("id:beatrice-sidebar")).toBe(false);
  // Move pointer away first to unlock hoverLock, then hover toggle button (>120ms open delay)
  await app.hover("id:solo-content-header");
  await app.hover("id:toggle-left-sidebar-btn");
  await app.waitFor("id:sidebar-peek-drawer");
  expect(app.shows("id:beatrice-sidebar-peek")).toBe(true);
  await app.keyboard.press("escape");
  expect(app.shows("id:sidebar-peek-drawer")).toBe(false);
  await app.press("id:toggle-left-sidebar-btn");
  await app.waitFor("id:beatrice-sidebar");

  // 4. 78px Rail mode: pinned tile hover preview card + Projects L1 -> L2 + Dialogues L1 + Escape close
  const railApp = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
    storage: {
      "beatrice.pref.leftSidebarRail": "1",
    },
  });
  await enterDemo(railApp);
  await railApp.waitFor("id:sidebar-rail-nav");
  await railApp.waitFor("id:rail-pinned-sess-demo-1");

  // Hovering pinned tile displays 208px SessionPreviewCard overlay
  await railApp.hover("id:rail-pinned-sess-demo-1");
  await railApp.waitFor("id:rail-session-preview-card");

  // Projects L1 -> L2 workspace sessions panel -> first Escape closes L2 only, keeping L1 open
  await railApp.press("id:rail-projects-btn");
  await railApp.waitFor("id:rail-panel-l1");
  await railApp.waitFor("id:rail-panel-project-ws-beatrice");
  await railApp.press("id:rail-panel-project-ws-beatrice");
  await railApp.waitFor("id:rail-panel-l2");
  await railApp.waitFor("id:rail-panel-project-new-ws-beatrice");
  await railApp.keyboard.press("escape");
  expect(railApp.shows("id:rail-panel-l2")).toBe(false);
  expect(railApp.shows("id:rail-panel-l1")).toBe(true);

  // Dialogues L1 panel + click-outside backdrop closes cleanly
  await railApp.press("id:rail-dialogues-btn");
  await railApp.waitFor("id:rail-panel-new-dialogue-btn");
  await railApp.waitFor("id:rail-panel-backdrop");
  await railApp.press("id:rail-panel-backdrop");
  expect(railApp.shows("id:rail-panel-l1")).toBe(false);
});

test("M1 Batch 3: RightSidebarDetach, SidebarTabWindowLayout (whole & tab popout), cold-restart restore, and AwbOfflineBanner", async () => {
  // 1) Windows: inline TabBar chip detach -> secondary window -> OS close -> toggle reopen -> merge-back -> single-tab popout
  const winApp = await open("./App.tsx", { width: 1280, height: 800, platform: "windows" });
  await enterDemo(winApp);
  await winApp.waitFor("id:right-sidebar");
  expect(winApp.windowIds()).toEqual(["main"]);
  expect(winApp.shows("id:rsb-detach-btn")).toBe(true);

  // Detach whole sidebar into dedicated secondary window; inline right sidebar unmounts (single-owner invariant)
  await winApp.press("id:rsb-detach-btn");
  expect(winApp.windowIds()).toContain("right-sidebar-window");
  expect(winApp.shows("id:right-sidebar")).toBe(false);

  // Closing the secondary window via OS close keeps detached preference; right sidebar toggle wakes it
  await winApp.window("right-sidebar-window").pressClose();
  expect(winApp.windowIds()).toEqual(["main"]);
  expect(winApp.shows("id:right-sidebar")).toBe(false);
  await winApp.press("id:toggle-right-sidebar-btn");
  expect(winApp.windowIds()).toContain("right-sidebar-window");

  // Bottom terminal dock + detached window enforces single-host invariant (no terminal tab in detached window)
  await winApp.press("id:solo-terminal-toggle-btn");
  await winApp.waitFor("id:terminal-dock-bottom");
  expect(winApp.shows("id:detached-rsb-tab-terminal")).toBe(false);
  await winApp.press("id:solo-terminal-toggle-btn");

  // Toggle button closes & re-opens detached window; merge back restores inline right sidebar
  await winApp.press("id:toggle-right-sidebar-btn");
  expect(winApp.windowIds()).toEqual(["main"]);
  await winApp.press("id:toggle-right-sidebar-btn");
  expect(winApp.windowIds()).toContain("right-sidebar-window");
  await winApp.press("id:sidebar-window-merge-back");
  expect(winApp.windowIds()).toEqual(["main"]);
  await winApp.waitFor("id:right-sidebar");

  // Single-tab popout into SidebarTabWindowLayout keeps inline sidebar without double-mounting popped tab
  await winApp.press("id:rsb-tab-files");
  await winApp.rightClick("id:rsb-tab-files");
  await winApp.chooseMenuItem("在独立窗口中打开");
  expect(winApp.windowIds()).toContain("right-sidebar-tab-window");
  expect(winApp.shows("id:right-sidebar")).toBe(true);
  expect(winApp.shows("id:rsb-tab-files")).toBe(false);
  await winApp.press("id:sidebar-tab-window-merge-back");
  expect(winApp.windowIds()).toEqual(["main"]);
  expect(winApp.shows("id:rsb-tab-files")).toBe(true);

  // 2) Real-mode cold-restart restore on macOS: stays closed on Login, restores AFTER loadRealWorkspaceAndTeam reset, and closes on logout
  const realRestoreApp = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "macos",
    storage: {
      "beatrice.pref.rightSidebarDetached": "1",
      "beatrice.pref.rightSidebarWindowLastOpen": "1",
      "beatrice.awb.credentials": JSON.stringify({
        controlPlaneUrl: "http://127.0.0.1:8000",
        userId: "u-1",
        username: "allen",
        displayName: "Allen",
        nodeId: "node-1",
        nodeUrl: "https://node.test",
        nodeAccessToken: "tok-123",
        nodeAccessTokenExpiresAt: Date.now() + 3600_000,
      }),
    },
    network: {
      "POST https://node.test/rpc": (req) => {
        const parsed = JSON.parse(req.body || "{}") as { method?: string };
        if (parsed.method === "workspace_list") {
          return { status: 200, body: { result: { workspaces: [{ name: "beatrice-ws" }] } } };
        }
        if (parsed.method === "quota_status") {
          return { status: 200, body: { result: { limit: 100, used: 1, resetsAt: null, exceeded: false } } };
        }
        return { status: 200, body: { result: { hosts: [], items: [], entries: [] } } };
      },
      "GET http://127.0.0.1:8000/team/v1/events": {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: 'data: {"type":"ready"}\n\n',
        open: true,
      },
      "GET http://127.0.0.1:8000/team/v1/*": { status: 200, body: { items: [], spaces: [] } },
      "POST http://127.0.0.1:8000/auth/logout": { status: 200, body: { ok: true } },
    },
  });
  await realRestoreApp.waitFor("id:app-shell");
  await realRestoreApp.waitUntil(() => realRestoreApp.windowIds().includes("right-sidebar-window"));
  // Merge back restores macOS detach button & right spacer
  await realRestoreApp.press("id:sidebar-window-merge-back");
  expect(realRestoreApp.windowIds()).toEqual(["main"]);
  await realRestoreApp.waitFor("id:rsb-detach-btn");
  expect(realRestoreApp.shows("id:rsb-chrome-right-spacer")).toBe(true);
  // Detach again, open Settings -> followPlaceholder appears -> sign out closes detached secondary window cleanly
  await realRestoreApp.press("id:rsb-detach-btn");
  expect(realRestoreApp.windowIds()).toContain("right-sidebar-window");
  await realRestoreApp.press("id:chrome-menu-btn");
  await realRestoreApp.waitFor("id:chrome-menu-settings");
  await realRestoreApp.press("id:chrome-menu-settings");
  await realRestoreApp.waitFor("id:settings-tab-general");
  expect(realRestoreApp.shows("id:sidebar-window-follow-placeholder")).toBe(true);
  await realRestoreApp.press("id:settings-tab-general");
  await realRestoreApp.waitFor("id:settings-logout-btn");
  await realRestoreApp.press("id:settings-logout-btn");
  await realRestoreApp.waitFor("id:login-submit-btn");
  expect(realRestoreApp.windowIds()).toEqual(["main"]);

  // 3) Real mode on macOS: AwbOfflineBanner appears on unreachable node, opens macOS Local Network settings, and clears on retry recovery
  let quotaShouldSucceed = false;
  const offlineApp = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "macos",
    network: {
      "POST http://127.0.0.1:8000/auth/login": {
        status: 200,
        body: {
          result: {
            user: { id: "u-1", username: "allen", display_name: "Allen" },
            node: { id: "node-1", url: "https://node.test" },
            node_token: "tok-123",
            node_token_expires_at: Date.now() + 3600_000,
          },
        },
      },
      "GET https://node.test/health": () =>
        quotaShouldSucceed
          ? { status: 200, body: { ok: true } }
          : { status: 503, body: { error: { message: "service unavailable" } } },
      "GET https://node.test/whoami": () =>
        quotaShouldSucceed
          ? { status: 200, body: { user_id: "u-1" } }
          : { status: 503, body: { error: { message: "service unavailable" } } },
      "POST https://node.test/rpc": (req) => {
        const parsed = JSON.parse(req.body || "{}") as { method?: string };
        if (parsed.method === "quota_status" && quotaShouldSucceed) {
          return { status: 200, body: { result: { limit: 100, used: 1, resetsAt: null, exceeded: false } } };
        }
        return { status: 503, body: { error: { message: "service unavailable" } } };
      },
      "GET http://127.0.0.1:8000/team/v1/events": {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: 'data: {"type":"ready"}\n\n',
        open: true,
      },
      "GET http://127.0.0.1:8000/team/v1/*": { status: 200, body: { items: [], spaces: [] } },
    },
  });
  await offlineApp.waitFor("id:login-username");
  await offlineApp.type("id:login-username", "allen");
  await offlineApp.type("id:login-password", "secret");
  await offlineApp.press("id:login-submit-btn");
  await offlineApp.waitFor("id:awb-offline-banner");
  expect(offlineApp.shows("id:awb-offline-local-network-btn")).toBe(true);
  await offlineApp.press("id:awb-offline-local-network-btn");
  expect(offlineApp.openedUrls()).toContain(
    "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?privacy-localnetwork",
  );
  quotaShouldSucceed = true;
  await offlineApp.press("id:awb-offline-retry-btn");
  await offlineApp.waitUntil(() => !offlineApp.shows("id:awb-offline-banner"));

  // 4) Real mode on Windows: AwbOfflineBanner omits macOS Local Network link and dismisses cleanly
  const winOfflineApp = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
    network: {
      "POST http://127.0.0.1:8000/auth/login": {
        status: 200,
        body: {
          result: {
            user: { id: "u-1", username: "allen", display_name: "Allen" },
            node: { id: "node-1", url: "https://node.test" },
            node_token: "tok-123",
            node_token_expires_at: Date.now() + 3600_000,
          },
        },
      },
      "POST https://node.test/rpc": { status: 503, body: { error: { message: "down" } } },
      "GET http://127.0.0.1:8000/team/v1/events": {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: 'data: {"type":"ready"}\n\n',
        open: true,
      },
      "GET http://127.0.0.1:8000/team/v1/*": { status: 200, body: { items: [], spaces: [] } },
    },
  });
  await winOfflineApp.waitFor("id:login-username");
  await winOfflineApp.type("id:login-username", "allen");
  await winOfflineApp.type("id:login-password", "secret");
  await winOfflineApp.press("id:login-submit-btn");
  await winOfflineApp.waitFor("id:awb-offline-banner");
  expect(winOfflineApp.shows("id:awb-offline-local-network-btn")).toBe(false);
  await winOfflineApp.press("id:awb-offline-dismiss-btn");
  expect(winOfflineApp.shows("id:awb-offline-banner")).toBe(false);
});

test("M4 Batch 1: Right Sidebar TabOverview search/close, Close-All -> EmptyState, AddTabDropdown singleton & bottom terminal, and popout sync", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, platform: "windows" });
  await enterDemo(app);
  await app.waitFor("id:right-sidebar");

  // 1) Pinned far-left TabOverview search (unified upstream label "审查") & row × close
  await app.waitFor("id:rsb-tab-overview-btn");
  await app.press("id:rsb-tab-overview-btn");
  await app.waitFor("id:sidebar-tab-overview");
  await app.type("id:sidebar-tab-overview-search", "审查");
  await app.waitFor("id:sidebar-tab-overview-row-diff");
  expect(app.shows("id:sidebar-tab-overview-row-files")).toBe(false);
  await app.press("id:rsb-tab-overview-btn");
  await app.press("id:rsb-tab-overview-btn");
  await app.waitFor("id:sidebar-tab-overview-row-webview");
  await app.press("id:sidebar-tab-overview-close-webview");
  await app.waitUntil(() => !app.shows("id:sidebar-tab-overview-row-webview"));
  await app.press("id:sidebar-tab-overview-select-files");
  expect(app.shows("id:sidebar-tab-overview")).toBe(false);
  expect(app.shows("id:rsb-tab-webview")).toBe(false);

  // 2) Close all tabs -> EmptyState renders with Terminal action even in bottom-dock mode -> open Terminal & Files
  await app.rightClick("id:rsb-tab-files");
  await app.chooseMenuItem("关闭所有");
  await app.waitFor("id:rsb-empty-state");
  await app.waitFor("id:rsb-empty-open-terminal");
  await app.press("id:rsb-empty-open-terminal");
  await app.waitFor("id:bottom-dock-terminal");
  await app.press("id:rsb-empty-open-files");
  await app.waitFor("id:rsb-tab-files");
  expect(app.shows("id:rsb-empty-state")).toBe(false);

  // 3) AddTabDropdown "+" adds Review (diff), keeps Terminal entry available, and shows singleton "Open" badge
  await app.press("id:rsb-add-tab-btn");
  await app.waitFor("id:rsb-add-tab-item-terminal");
  await app.waitFor("id:rsb-add-tab-item-diff");
  await app.press("id:rsb-add-tab-item-diff");
  await app.waitFor("id:rsb-tab-diff");
  await app.press("id:rsb-add-tab-btn");
  await app.waitFor("id:rsb-add-tab-open-badge-diff");
  await app.press("id:rsb-add-tab-btn");

  // 4) Popout sync: pop out diff -> close all inline tabs -> merge back restores diff in main;
  //    pop out diff again -> closing tab inside popout truly closes it without resurrecting in main
  await app.rightClick("id:rsb-tab-diff");
  await app.chooseMenuItem("在独立窗口中打开");
  await app.waitUntil(() => app.windowIds().includes("right-sidebar-tab-window"));
  await app.rightClick("id:rsb-tab-files");
  await app.chooseMenuItem("关闭所有");
  await app.waitFor("id:rsb-empty-state");
  await app.press("id:sidebar-tab-window-merge-back");
  await app.waitUntil(() => !app.windowIds().includes("right-sidebar-tab-window"));
  await app.waitFor("id:rsb-tab-diff");

  await app.rightClick("id:rsb-tab-diff");
  await app.chooseMenuItem("在独立窗口中打开");
  await app.waitUntil(() => app.windowIds().includes("right-sidebar-tab-window"));
  await app.hover("id:detached-rsb-tab-diff");
  await app.press("id:detached-rsb-tab-close-diff");
  await app.waitUntil(() => !app.windowIds().includes("right-sidebar-tab-window"));
  expect(app.shows("id:rsb-tab-diff")).toBe(false);
  await app.waitFor("id:rsb-empty-state");

  // 5) AddTabDropdown "+" reopens a closed tab cleanly from EmptyState
  await app.press("id:rsb-add-tab-btn");
  await app.waitFor("id:rsb-add-tab-item-diff");
  await app.press("id:rsb-add-tab-item-diff");
  await app.waitFor("id:rsb-tab-diff");
});

test("M4 Batch 2: DiffTab PlainUnifiedDiff/wrap/word-diff/hunk-action + FilesTab DirectoryContents grid/filter & InlineHtmlPreview", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, platform: "windows" });
  await enterDemo(app);
  await app.waitFor("id:right-sidebar");

  // 1) Review DiffTab: PlainUnifiedDiff unified/split, word-wrap, word-diff toggles, and hunk action button
  await app.press("id:rsb-tab-diff");
  await app.waitFor("id:right-sidebar-diff");
  await app.waitFor("id:rsb-diff-file-card-0");
  // Files start closed.
  expect(app.shows("id:review-plain-unified-diff")).toBe(false);
  await app.press("id:rsb-diff-file-toggle-0");
  await app.waitFor("id:review-plain-unified-diff");
  await app.press("id:rsb-diff-layout-split");
  await app.waitFor("id:rsb-diff-file-card-0");
  for (const item of ["wrap", "worddiff", "worddiff"]) {
    await app.press("id:rsb-diff-more-btn");
    await app.press(`id:rsb-diff-${item}-btn`);
  }
  await app.press("id:rsb-diff-layout-unified");
  await app.hover("id:review-plain-unified-diff");
  await app.press("id:review-hunk-action-plus-0");
  await app.hover("id:review-plain-unified-diff");
  await app.press("id:review-hunk-action-revert-0");
  await app.waitFor("id:confirm-dialog");
  await app.press("id:confirm-dialog-cancel");
  await app.waitFor("id:confirm-dialog", { state: "gone" });

  // 2) FilesTab: DirectoryContents list/grid toggle + inline filter + clear
  await app.press("id:rsb-tab-files");
  if (app.shows("id:rsb-file-close-btn")) {
    await app.press("id:rsb-file-close-btn");
  }
  await app.waitFor("id:rsb-directory-contents");
  await app.press("id:rsb-dir-view-grid");
  await app.waitFor("id:rsb-dir-grid-view");
  await app.press("id:rsb-dir-view-list");
  expect(app.shows("id:rsb-dir-grid-view")).toBe(false);
  await app.type("id:rsb-dir-filter-input", "zzz-no-such-file");
  await app.waitFor("id:rsb-dir-empty-state");
  await app.press("id:rsb-dir-filter-clear");
  expect(app.shows("id:rsb-dir-empty-state")).toBe(false);

  // 3) Create preview.html -> opens in InlineHtmlPreview by default -> toggle to code editor -> back to preview
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-new-file");
  await app.type("id:rsb-files-mkdir-input", "preview.html");
  await app.press("id:rsb-files-newfile-btn");
  await app.waitFor("id:rsb-inline-html-preview");
  await app.waitFor("id:rsb-inline-html-webview");
  await app.press("id:rsb-inline-html-reload-btn");
  await app.waitFor("id:rsb-inline-html-webview");
  await app.press("id:rsb-file-preview-toggle");
  await app.waitFor("id:rsb-file-code-editor");
  await app.press("id:rsb-file-preview-toggle");
  await app.waitFor("id:rsb-inline-html-preview");
});

test("M4 Batch 3: Subagents DetailView/ToolCard, Tasks WorkflowProgressTree (+ AWB agent exclusion), BrowserChrome, TerminalTabs, and Command Palette ResourceUsage", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, platform: "windows" });
  await enterDemo(app);
  await app.waitFor("id:right-sidebar");

  // 1) Subagents: the open task's own, by row; a run opens its detail, and Back leads to the list
  await app.press("id:solo-session-sess-demo-plan");
  await app.waitFor("id:agent-task-open-task-demo-wf-1");
  await app.press("id:rsb-tab-subagents");
  await app.waitFor("id:rsb-subagent-task-demo-sub-1");
  await app.press("id:rsb-subagent-task-demo-sub-1");
  await app.waitFor("id:rsb-subagent-detail-view");
  await app.press("id:rsb-subagent-detail-back");
  await app.waitFor("id:rsb-subagent-task-demo-sub-1");

  // 2) Background tasks: the workflow with its steps, no subagent
  await app.press("id:rsb-tab-tasks");
  await app.waitFor("id:rsb-task-task-demo-wf-1");
  expect(app.shows("id:rsb-task-task-demo-sub-1")).toBe(false);
  await app.press("id:rsb-task-task-demo-wf-1");
  await app.waitFor("id:rsb-task-workflow-tree");

  // 3) BrowserChrome: navigate -> Back -> Forward -> More menu Copy Link
  await app.press("id:rsb-tab-webview");
  await app.waitFor("id:rsb-browser-chrome");
  expect(app.enabled("id:rsb-webview-back-btn")).toBe(false);
  await app.clear("id:rsb-webview-url");
  await app.type("id:rsb-webview-url", "example.com");
  await app.submit("id:rsb-webview-url");
  expect(app.enabled("id:rsb-webview-back-btn")).toBe(true);
  await app.press("id:rsb-webview-back-btn");
  expect(app.enabled("id:rsb-webview-forward-btn")).toBe(true);
  await app.press("id:rsb-webview-forward-btn");
  await app.press("id:rsb-webview-more-btn");
  await app.chooseMenuItem("复制链接");
  expect(app.clipboard()).toBe("https://example.com");

  // 4) Resource Usage tab: hidden from AddTabDropdown, opened cleanly via Command Palette
  await app.press("id:rsb-add-tab-btn");
  expect(app.shows("id:rsb-add-tab-item-resource-usage")).toBe(false);
  await app.press("id:rsb-add-tab-btn");
  await app.keyboard.press("ctrl+shift+p");
  await app.waitFor("id:command-palette");
  await app.type("id:command-palette-input", "resource");
  await app.waitFor("id:command-palette-item-act-open-resource-usage");
  await app.press("id:command-palette-item-act-open-resource-usage");
  await app.waitFor("id:right-sidebar-resource-usage");
  await app.waitFor("id:rsb-resource-row-41204");

  // 5) WorkspaceTerminalTabs: bottom dock renders workspace-terminal-tabs & add tab
  await app.press("id:solo-terminal-toggle-btn");
  await app.waitFor("id:terminal-dock-panel");
  await app.waitFor("id:workspace-terminal-tabs");
  await app.press("id:terminal-dock-add-tab");
  await app.waitFor("id:terminal-dock-tab-1");
});

test("M5 Batch 1: NotificationSection 3-way, WindowBehaviorSection (AWB no keepAwake), Settings search -> LinkOpenSection Rule-20 & sidebar link open", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, platform: "windows" });
  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1) Open Settings -> General tab shows NotificationSection (3 modes) & WindowBehaviorSection (Windows close behavior, NO keepAwake)
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-general");
  await app.waitFor("id:settings-notifications-section");
  await app.press("id:settings-notifications-mode-unfocused");
  expect(app.texts().join("\n")).toContain("只有切到其他软件后才弹出角色和提示音。");
  await app.press("id:settings-notifications-mode-always");

  await app.waitFor("id:settings-window-behavior-section");
  await app.waitFor("id:settings-window-behavior-close-card");
  await app.press("id:settings-close-behavior-tray");
  expect(app.texts().join("\n")).not.toContain("保持电脑唤醒");

  // 2) Settings Search jumps directly to LinkOpenSection on Personalization tab; customize web -> sidebar
  await app.type("id:settings-search-input", "链接打开方式");
  await app.waitFor("id:settings-search-hit-link-open >> nth=0");
  await app.press("id:settings-search-hit-link-open >> nth=0");
  await app.waitFor("id:settings-link-open-section");
  expect(app.shows("id:settings-link-open-badge-web")).toBe(false);
  await app.press("id:settings-link-open-web-sidebar");
  await app.waitFor("id:settings-link-open-badge-web");
  await app.press("id:settings-close-btn");

  // 3) Clicking UserMessageUrlLink now honors web="sidebar" and opens URL inside right-sidebar WebView
  await app.press("id:solo-session-sess-demo-plan");
  await app.waitFor("id:user-url-msg-plan-u1-5");
  await app.press("id:user-url-msg-plan-u1-5");
  await app.waitFor("id:rsb-browser-chrome");
  expect(app.value("id:rsb-webview-url")).toBe("https://docs.example.com/m2-spec");

  // 4) Restore default -> badge disappears
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-personalization");
  await app.waitFor("id:settings-link-open-reset-web");
  await app.press("id:settings-link-open-reset-web");
  await app.waitUntil(() => !app.shows("id:settings-link-open-badge-web"), { timeout: 2000 });
  await app.press("id:settings-close-btn");
});

test("M5 Batch 2: Appearance Fonts (FontFamilyPicker + sizes), LayoutResetControl, and General SoloTaskPreferencesSection", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, platform: "windows" });
  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1) Open Settings -> switch to Appearance tab: Fonts card + LayoutResetControl visible
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-appearance");
  await app.waitFor("id:settings-appearance-fonts-section");
  await app.waitFor("id:settings-layout-reset-section");

  // Select JetBrains Mono for Code font & reset back
  await app.press("id:settings-font-code-family-trigger");
  await app.waitFor("id:settings-font-code-family-preset-jetbrainsMono");
  await app.press("id:settings-font-code-family-preset-jetbrainsMono");
  expect(app.texts().join("\n")).toContain("JetBrains Mono");
  await app.press("id:settings-font-code-family-reset");

  // Trigger LayoutResetControl and confirm toast
  await app.press("id:settings-layout-reset-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("已恢复默认面板布局"), { timeout: 2000 });

  // 2) Settings search jumps to SoloTaskPreferencesSection on General tab
  await app.type("id:settings-search-input", "自动归档");
  await app.waitFor("id:settings-search-hit-solo-tasks");
  await app.press("id:settings-search-hit-solo-tasks");
  await app.waitFor("id:settings-solo-tasks-section");
  await app.press("id:settings-solo-idle-archive-trigger");
  await app.waitFor("id:settings-solo-idle-archive-opt-14");
  await app.press("id:settings-solo-idle-archive-opt-14");
  expect(app.texts().join("\n")).toContain("闲置 14 天");

  // Reset idle archive back to Off
  await app.press("id:settings-solo-idle-archive-trigger");
  await app.waitFor("id:settings-solo-idle-archive-opt-default");
  await app.press("id:settings-solo-idle-archive-opt-default");
  await app.press("id:settings-close-btn");
});

test("M5 Batch 3: General QuotaRetrySection, Personalization Compaction & TipsSection, and Remote SSH AwbSshBrowseDialog", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, platform: "windows" });
  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1) Open Settings -> General tab: QuotaRetrySection (solo) toggle
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-general");
  await app.waitFor("id:settings-quota-retry-solo");
  await app.press("id:settings-quota-retry-solo-switch");
  await app.press("id:settings-quota-retry-solo-switch");

  // 2) Personalization tab: CompactionSection + unified TipsSection (PromptRec, SilentRetry, MessageNavRail; zero ChatEmbedding)
  await app.press("id:settings-tab-personalization");
  await app.waitFor("id:settings-compaction-section");
  await app.waitFor("id:settings-tips-section");
  await app.waitFor("id:settings-navrail-row");
  expect(app.texts().join("\n")).not.toContain("语义索引");
  await app.press("id:settings-silent-retry-switch");
  await app.waitFor("id:settings-silent-retry-customized-badge");
  await app.press("id:settings-silent-retry-reset-btn");
  await app.waitUntil(() => !app.shows("id:settings-silent-retry-customized-badge"), { timeout: 2000 });

  // 3) Remote Control tab: SSH host row Browse button opens AwbSshBrowseDialog above Settings and registers project
  await app.press("id:settings-tab-remote-control");
  await app.waitFor("id:settings-ssh-panel");
  await app.waitFor("id:ssh-browse-dev-227");
  await app.press("id:ssh-browse-dev-227");
  await app.waitFor("id:awb-ssh-browse-dialog");
  await app.waitFor("id:awb-ssh-browse-entry-demo-platform");
  await app.press("id:awb-ssh-browse-entry-demo-platform");
  await app.waitUntil(() => app.value("id:awb-ssh-browse-path-input") === "/home/deploy/demo-platform", { timeout: 2000 });
  await app.press("id:awb-ssh-browse-confirm-btn");
  await app.waitUntil(() => !app.shows("id:awb-ssh-browse-dialog"), { timeout: 2000 });
  await app.waitUntil(() => app.texts().join("\n").includes("已添加为项目"), { timeout: 2000 });

  await app.press("id:settings-close-btn");
});

test("M6 Batch 1: ModeSwitcher dropdown/compact collapsed trigger, collapsible Team NavGroups, and TeamInboxPane views/filters/compact/bulk", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 800, platform: "macos" });
  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1) Unified ModeSwitcher switches Solo -> Team
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switcher-popover");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-workspace");
  await app.waitFor("id:team-inbox-list");

  // 2) Collapsing sidebar reveals compact ModeSwitcher next to ChromeActions
  await app.press("id:toggle-left-sidebar-btn");
  await app.waitFor("id:mode-switcher-compact-trigger");
  await app.press("id:toggle-left-sidebar-btn");
  await app.waitFor("id:team-left-sidebar");

  // 3) Collapsible NavGroup hides/shows children (and shows active page when collapsed)
  await app.press("id:team-nav-issues");
  await app.press("id:team-nav-group-work");
  await app.waitUntil(() => !app.shows("id:team-nav-issues"), { timeout: 2000 });
  await app.press("id:team-nav-group-work");
  await app.waitFor("id:team-nav-issues");

  // 4) TeamInboxPane views (Inbox / Snoozed empty / Archived), Filter popover, Compact toggle, Mark all read
  await app.press("id:team-nav-inbox");
  await app.waitFor("id:team-inbox-view-inbox");
  await app.press("id:team-inbox-view-snoozed");
  await app.waitFor("id:team-inbox-empty-state");
  await app.press("id:team-inbox-view-archived");
  await app.waitFor("id:team-inbox-view-archived");
  await app.press("id:team-inbox-view-inbox");
  await app.waitFor("id:team-inbox-item-iss-101");

  // Filter popover: unread only filters out read BEA-102, then Clear restores both
  await app.press("id:team-inbox-filter-trigger");
  await app.waitFor("id:team-inbox-filter-popover");
  await app.press("id:team-inbox-filter-unread");
  await app.waitFor("id:team-inbox-filter-count");
  await app.press("id:team-inbox-filter-all");
  await app.waitUntil(() => !app.shows("id:team-inbox-filter-count"), { timeout: 2000 });

  // More menu: compact toggle & mark-all-read
  await app.press("id:team-inbox-more-trigger");
  await app.waitFor("id:team-inbox-more-popover");
  await app.press("id:team-inbox-compact-toggle");
  await app.press("id:team-inbox-bulk-mark-all-read");
  await app.waitUntil(() => app.texts().join("\n").includes("已全部标为已读"), { timeout: 2000 });
});

test("M6 Batch 2: IssuesPage & MyIssuesPage 5 views, scope tabs, Filter/Display menus, Saved View dirty save, and Gantt undated bucket", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "macos",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switcher-popover");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-workspace");

  // 1) IssuesPage: scope tabs filter members vs digital employees
  await app.press("id:team-nav-issues");
  await app.waitFor("id:team-issues-board");
  await app.waitFor("id:team-issues-scope-tabs");
  await app.press("id:team-scope-tab-employees");
  await app.waitUntil(() => !app.shows("id:team-issue-card-iss-101") && app.shows("id:team-issue-card-iss-103"), { timeout: 2000 });
  await app.press("id:team-scope-tab-all");
  await app.waitFor("id:team-issue-card-iss-101");

  // 2) Filter popover + FilterChipsBar clear
  await app.press("id:team-issues-filter-btn");
  await app.waitFor("id:team-filter-dim-priority");
  await app.press("id:team-filter-dim-priority");
  await app.waitFor("id:team-filter-prio-urgent");
  await app.press("id:team-filter-prio-urgent");
  await app.waitFor("id:team-chip-priority");
  // Which ones, not how many.
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  await app.waitFor("id:team-filter-prio-urgent", { state: "gone" });
  expect(app.texts()).toContain("紧急");
  await app.press("id:team-clear-filters-btn");
  await app.waitUntil(() => !app.shows("id:team-issues-filter-chips"), { timeout: 2000 });

  // 3) Display popover: collapse empty columns collapses "Done" column
  await app.press("id:team-issues-display-btn");
  await app.waitFor("id:team-display-collapse-empty");
  await app.press("id:team-display-collapse-empty");
  await app.waitFor("id:team-board-col-collapsed-done");

  // 4) Switch across Table, Swimlanes, and Gantt (verifies dated bars + undated bucket)
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-table");
  await app.press("id:team-view-table");
  await app.waitFor("id:team-issues-table");
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-swimlanes");
  await app.press("id:team-view-swimlanes");
  await app.waitFor("id:team-issues-swimlanes");
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-gantt");
  await app.press("id:team-view-gantt");
  await app.waitFor("id:team-issues-gantt-view");
  expect(app.shows("id:team-gantt-row-iss-101")).toBe(true);
  expect(app.shows("id:team-gantt-undated")).toBe(true);
  expect(app.shows("id:team-gantt-row-iss-103")).toBe(true);

  // 5) Saved View create + modify -> dirty Save button updates view
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-save-current");
  await app.press("id:team-view-save-current");
  await app.waitFor("id:team-saved-view-name-input");
  await app.type("id:team-saved-view-name-input", "Sprint Gantt");
  await app.press("id:team-saved-view-save-submit");
  await app.press("id:team-view-mode-trigger");
  await app.waitFor("id:team-view-list");
  await app.press("id:team-view-list");
  await app.waitFor("id:team-saved-view-update-btn");
  await app.press("id:team-saved-view-update-btn");
  await app.waitUntil(() => !app.shows("id:team-saved-view-update-btn"), { timeout: 2000 });

  // 6) MyIssuesPage: 4 scope tabs (all / assigned / created / involved)
  await app.press("id:team-nav-my-issues");
  await app.waitFor("id:team-my-issues-scope-tabs");
  await app.press("id:team-my-scope-involved");
  await app.waitUntil(() => app.shows("id:team-issue-card-iss-103") && !app.shows("id:team-issue-card-iss-101"), { timeout: 2000 });
  await app.press("id:team-my-scope-all");
});

test("M6 Batch 3: IssueDetailPage header Find/Customize/More, inline title/desc edit, reactions, /note hint & sticky CommentEditor", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "macos",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switcher-popover");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-workspace");
  await app.waitFor("id:team-issue-detail");

  // 1) In-page Find bar finds text in active issue
  await app.keyboard.press("cmd+f");
  await app.waitFor("id:team-issue-find-bar");
  await app.type("id:team-issue-find-input", "Windows");
  await app.waitFor("id:team-issue-find-hit-preview");
  await app.press("id:team-issue-find-close");

  // 2) Sidebar Customize popover has zero SVN section & toggles Details visibility
  await app.press("id:team-issue-sidebar-customize-btn");
  await app.waitFor("id:team-issue-sidebar-customize-popover");
  expect(app.shows("id:team-sidebar-sec-toggle-svn")).toBe(false);
  await app.press("id:team-sidebar-sec-toggle-details");
  await app.waitUntil(() => !app.shows("id:team-issue-details-section"), { timeout: 2000 });
  await app.press("id:team-sidebar-sec-reset");
  await app.waitFor("id:team-issue-details-section");
  await app.press("id:team-issue-sidebar-customize-btn");

  // 3) Inline Title edit + 8-emoji reactions bar
  await app.waitFor("id:team-issue-title-input");
  await app.type("id:team-issue-title-input", " [M6B3]");
  await app.submit("id:team-issue-title-input");
  await app.waitUntil(() => app.value("id:team-issue-title-input")?.endsWith(" [M6B3]") === true);
  await app.waitFor("id:team-issue-reactions-bar");
  await app.press("id:team-issue-react-toggle-btn");
  await app.waitFor("id:team-issue-react-pick-👍");
  await app.press("id:team-issue-react-pick-👍");

  // 4) CommentEditor /note hint & sticky bottom composer toggle
  await app.waitFor("id:team-comment-sticky-footer");
  await app.type("id:team-comment-editor", "/note ");
  await app.waitFor("id:team-comment-note-hint");
});

test("M6 Batch 4: EmployeesPage scopes/filters/batch, EmployeeDetailPage 5 sections (no integrations) & ChatPage/ChatWindow depth", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "macos",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switcher-popover");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-workspace");

  // 1) EmployeesPage: scope tabs, search, Display sort/columns popover
  await app.press("id:team-nav-employees");
  await app.waitFor("id:team-employees-list");
  await app.waitFor("id:team-emp-scope-bar");
  await app.press("id:team-emp-display-btn");
  await app.waitFor("id:team-emp-display-panel");
  await app.press("id:team-emp-sort-name");
  await app.press("id:team-emp-display-btn");

  // 2) EmployeeDetailPage: 5 sections, strict zero integrations sub-tab, Work issues & Instructions edit
  await app.press("id:team-emp-manage-emp-amadeus");
  await app.waitFor("id:team-emp-detail-panel");
  await app.press("id:team-emp-sec-work");
  await app.waitFor("id:team-emp-view-work");
  await app.press("id:team-emp-sec-capabilities");
  await app.waitFor("id:team-emp-view-instructions");
  expect(app.shows("id:team-emp-sub-integrations")).toBe(false);
  await app.type("id:team-emp-instructions-editor", "\n- Always check wire contracts.");
  await app.press("id:team-emp-instructions-save");
  await app.waitFor("id:team-emp-instructions-saved");

  // 3) ChatPage & ChatWindow: QuickEmployeeBar, click-to-rename, project context, archive -> unarchive
  await app.press("id:team-nav-chat");
  await app.waitFor("id:team-chat-view");
  await app.waitFor("id:team-chat-quick-bar");
  await app.press("id:team-chat-title-btn");
  await app.waitFor("id:team-chat-rename-input");
  await app.clear("id:team-chat-rename-input");
  await app.type("id:team-chat-rename-input", "M6B4 Renamed Thread");
  await app.press("id:team-chat-rename-save");
  expect(app.texts().join("\n")).toContain("M6B4 Renamed Thread");

  await app.press("id:team-chat-project-btn");
  await app.waitFor("id:team-chat-project-picker");
  await app.press("id:team-chat-project-btn-project-sub-trigger");
  await app.waitFor("id:team-chat-project-opt-proj-nsh");
  await app.press("id:team-chat-project-opt-proj-nsh");

  await app.press("id:team-chat-new-btn");
  await app.waitFor("id:team-chat-new-picker");
  await app.press("id:team-chat-new-pick-emp-codex");
  await app.waitFor("id:team-chat-onboarding");
  await app.press("id:team-chat-starter-0");
  await app.press("id:team-chat-send-btn");
  await app.waitUntil(() => app.texts().join("\n").includes("已收到指令"), { timeout: 2000 });
});

test("Full-window wallpaper veil/slider, archived inbox deep-link from Settings, and Solo Chibi completion toast E2E", async () => {
  await using app = await open("./App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
  });

  await enterDemo(app);
  await app.waitFor("id:solo-workspace");

  // 1. Solo reply completion opens the native transparent floating Chibi overlay window (or fallback overlay)
  await app.type("id:solo-composer-input", "你好");
  await app.press("id:solo-send-btn");
  await app.waitUntil(
    () =>
      app.windowIds().includes("chibi-completion-toast-window") ||
      app.shows("id:chibi-completion-toast"),
    { timeout: 6000 },
  );
  if (app.windowIds().includes("chibi-completion-toast-window")) {
    const chibiWin = app.window("chibi-completion-toast-window");
    const st = chibiWin.state();
    expect(st?.visible).toBe(true);
    expect(st?.bounds.size.width).toBe(228);
    expect(st?.bounds.size.height).toBe(292);
    await chibiWin.pressClose();
    await app.waitUntil(() => !app.windowIds().includes("chibi-completion-toast-window"), { timeout: 2000 });
  } else {
    expect(app.shows("id:chibi-completion-toast-image")).toBe(true);
    expect(app.shows("id:chibi-completion-toast-card")).toBe(true);
    await app.press("id:chibi-completion-toast");
    await app.waitUntil(() => !app.shows("id:chibi-completion-toast"), { timeout: 2000 });
  }

  // 2. Appearance wallpaper activates full-window surface veil & visibility slider
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switcher-popover");
  await app.press("id:mode-switch-team");
  await app.waitFor("id:team-workspace");
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-appearance");
  await app.waitFor("id:wallpaper-pick-window");
  await app.press("id:wallpaper-pick-window");
  await app.waitFor("id:wallpaper-surface-veil");
  expect(app.shows("id:settings-wallpaper-visibility-slider")).toBe(true);
  expect(app.shows("id:settings-wallpaper-visibility-value")).toBe(true);

  // 3. Team Space Settings -> Notifications -> "查看已归档收件箱 →" closes Settings & lands on Archived Inbox
  await app.press("id:settings-team-tab-notifications");
  await app.waitFor("id:team-notif-open-archived-inbox");
  await app.press("id:team-notif-open-archived-inbox");
  await app.waitUntil(() => !app.shows("id:settings-dialog"), { timeout: 2000 });
  await app.waitFor("id:team-inbox-root");
  await app.waitUntil(() => app.texts().join("\n").includes("已归档"), { timeout: 2000 });

  // 4. QuickChat right-docked drawer matches Electron header + workspace picker popover + composer
  await app.press("id:mode-switcher-trigger");
  await app.waitFor("id:mode-switcher-popover");
  await app.press("id:mode-switch-solo");
  await app.waitFor("id:solo-workspace");
  await app.press("id:quick-chat-ask-btn");
  await app.waitFor("id:solo-quick-chat-panel");
  expect(app.shows("id:quick-chat-history-btn")).toBe(true);
  expect(app.shows("id:quick-chat-workspace-trigger")).toBe(true);
  expect(app.shows("id:quick-chat-model-trigger")).toBe(true);
  await app.press("id:quick-chat-workspace-trigger");
  await app.waitFor("id:quick-chat-ws-dialogue");
  expect(app.shows("id:quick-chat-ws-open-folder")).toBe(true);
  expect(app.shows("id:quick-chat-ws-add-remote")).toBe(true);
  await app.press("id:quick-chat-ws-dialogue");
  await app.press("id:quick-chat-close-btn");
  await app.waitFor("id:solo-quick-chat-panel", { state: "gone" });

  // 5. Context ring popover exposes "压缩上下文", and header "..." menu exposes real "在新窗口打开"
  //    (header menu "压缩上下文" is Codex-only per upstream SessionContentHeader)
  await app.press("id:solo-context-capacity-chip");
  await app.waitFor("id:solo-context-compact-btn");
  await app.press("id:solo-context-capacity-chip");
  await app.press("id:solo-session-more-btn");
  await app.waitFor("id:solo-menu-open-window");
  expect(app.shows("id:solo-menu-compact")).toBe(false);
  await app.press("id:solo-menu-open-window");
  await app.waitUntil(
    () => app.windowIds().some((id) => id.startsWith("solo-window-")),
    { timeout: 3000 },
  );
  const popoutId = app.windowIds().find((id) => id.startsWith("solo-window-"))!;
  await app.window(popoutId).pressClose();
  await app.waitUntil(() => !app.windowIds().includes(popoutId), { timeout: 2000 });
}, 40_000);
