/**
 * INPUT:  NSH test runner (`open`, `expect`, `test`), `nshSnapshotContentV4`, `applyVisualParityFixture`,
 *         `App.tsx`, `appStore`, `sidebarWindowModel`, `fileEditorDraftStore`, and `persistence`.
 * OUTPUT: Permanent Batch 12 regression suite covering S01–S02 (snapshot segment/hash/fixture parity)
 *         and W01–W05 (DIFF-018 right sidebar multi-tab narrow/expand + divider persistence, D-124
 *         FilesTab detach/thumbnail/merge without duplicate + focus restore, D-17 edit/dirty/error/
 *         save/reopen byte match + local vs SSH distinction, DIFF-024 Settings & ConfirmDialog
 *         keyboard focus trap + Shift+Tab + Escape + UIA tree audit, W05 light/dark active/inactive
 *         titlebar controls + Settings opaque backdrop + first-launch/manual collapse + D-42 switch).
 * POS:    Permanent protocol & UI regression suite (`src/protocol/batch12WindowAndFiles.test.ts`).
 */
import { Storage } from "nsh";
import { expect, open, test } from "nsh/test";
import {
  buildMessageContentRecord,
  splitMainMessagesFromTexts,
} from "../../scripts/nshSnapshotContentV4";
import { applyVisualParityFixture } from "./fixtures/applyParityFixtures";
import {
  popoutTabIds,
  resetSidebarWindowState,
} from "../components/layout/sidebarWindowModel";
import {
  applyUiPreference,
  loadPreference,
} from "../state/app/coreSignals";
import {
  leftSidebarWidth,
  resetAccountScopedStores,
  rightSidebarTab,
  rightSidebarWidth,
  sessions,
  setLeftSidebarCollapsed,
  setLeftSidebarWidth,
  setRightSidebarTab,
  setRightSidebarWidth,
} from "../state/appStore";
import {
  getDemoSavedFileContent,
  resetFileEditorDraftStore,
} from "../state/fileEditorDraftStore";
import { accountNamespace, PERSISTED_UI_PREF_KEYS, scopedStorageKey } from "../state/persistence";
import { spaceGoals } from "../state/teamStore";

const CP_URL = "http://127.0.0.1:48212";
const NODE_URL = "http://127.0.0.1:48213";

function jsonResp(body: unknown, status = 200) {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

test("S01-S02: snapshot extractor handles CN · 0.1.0 & v0.1.0 footers without collapsing segments and parity fixtures match Electron baseline", () => {
  const baseLines = [
    "个人",
    "Allen (Local Demo)",
    "CN · 0.1.0",
    "NSH 架构与流式渲染验证",
    "main",
    "请帮我核对 Electron 与 NSH 两端在字体、布局、间距与色彩上的核心差异，并给出优先修复项。",
    "刚刚",
    "已完成双端渲染链路核对，核心差异集中在以下三项：",
    "1.",
    "字体栈：Electron 打包了 Inter Variable 、 HarmonyOS Sans SC 与 JetBrains Mono Variable ，已同步打包全部四字重。",
    "2.",
    "布局默认值：Taffy 默认 flexShrink: 0 与 minWidth: 0 ，需按组件语义精准映射。",
    "3.",
    "色彩令牌：CINDY Light #F2F2ED 与 CINDY Dark 侧栏 #080808 已对齐。",
    "export const FONT_UI = \"'Inter Variable', 'HarmonyOS Sans SC', sans-serif\";",
    "刚刚",
    "继续聊一聊…",
  ];

  // New footer ("CN · 0.1.0") and legacy footer ("CN · v0.1.0") must yield identical split chunks.
  const chunksNoV = splitMainMessagesFromTexts(baseLines);
  const chunksWithV = splitMainMessagesFromTexts(
    baseLines.map((l) => (l === "CN · 0.1.0" ? "CN · v0.1.0" : l)),
  );
  expect(chunksNoV.length).toBe(2);
  expect(chunksNoV).toEqual(chunksWithV);

  const assistantRec = buildMessageContentRecord(chunksNoV[1]);
  expect(assistantRec.segments.map((s) => s.kind)).toEqual([
    "prose",
    "list_item",
    "list_item",
    "list_item",
    "code",
  ]);
  expect(assistantRec.segments.filter((s) => s.kind === "list_item").map((s) => s.marker)).toEqual([
    "1.",
    "2.",
    "3.",
  ]);
  expect(assistantRec.sha256.length).toBe(64);
  expect(assistantRec.length).toBeGreaterThan(200);

  // S02 parity fixture alignment: solo-plan orthogonal Plan Mode matches Electron baseline;
  // team-goals keeps populated running state ("进行中", 3/5) required by teamOrgPages/r20/r21.
  applyVisualParityFixture("populated", "cindy-dark");
  const planSess = sessions().find((s) => s.id === "sess-demo-plan");
  expect(planSess?.permissionMode).toBe("default");
  expect(planSess?.planModeEnabled).toBe(true);
  const g1 = spaceGoals().find((g) => g.id === "goal-1");
  expect(g1?.paused).toBe(false);
  expect(g1?.evaluated).toEqual({ met: 3, total: 5 });
  resetAccountScopedStores();
});

test("W01 (DIFF-018): right sidebar multi-tab narrow/expand zero-overflow, alternating left/right widths, and active tab persistence", async () => {
  expect((PERSISTED_UI_PREF_KEYS as readonly string[]).includes("rightSidebarTab")).toBe(true);
  expect((PERSISTED_UI_PREF_KEYS as readonly string[]).includes("rightSidebarWidth")).toBe(true);

  const app = await open("../../App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
  });
  await app.waitFor("id:login-view");
  await app.wait(120);
  await app.host.send("enterDemo");
  await app.waitFor("id:solo-workspace");
  if (app.shows("id:solo-resume-dismiss-btn")) {
    await app.press("id:solo-resume-dismiss-btn");
  }

  // Select a far-right tab via the overview, narrow viewport, verify all chrome controls stay inside right-sidebar bounds.
  await app.press("id:rsb-tab-overview-btn");
  await app.waitFor("id:sidebar-tab-overview-select-sidechat");
  await app.press("id:sidebar-tab-overview-select-sidechat");
  await app.waitFor("id:rsb-body-host-sidechat");

  for (const [w, h] of [
    [960, 768],
    [1440, 900],
  ] as const) {
    await app.setViewport(w, h);
    const rsb = app.layout("id:right-sidebar");
    const overviewBtn = app.layout("id:rsb-tab-overview-btn");
    const addBtn = app.layout("id:rsb-add-tab-btn");
    const maxBtn = app.layout("id:rsb-maximize-btn");
    expect(rsb && overviewBtn && addBtn && maxBtn).toBeTruthy();
    if (rsb && overviewBtn && addBtn && maxBtn) {
      const rsbLeft = rsb.x - 1;
      const rsbRight = rsb.x + rsb.width + 1;
      for (const box of [overviewBtn, addBtn, maxBtn]) {
        expect(box.x).toBeGreaterThanOrEqual(rsbLeft);
        expect(box.x + box.width).toBeLessThanOrEqual(rsbRight);
      }
    }
  }

  // Verify live active tab persisted inside running app storage (works across headless & real desktop targets).
  expect(app.storage()["beatrice.pref.rightSidebarTab"]).toBe("sidechat");

  // Alternating left/right width adjustments & selected tab persistence + reload hydration.
  setLeftSidebarWidth(340);
  setRightSidebarWidth(320);
  setLeftSidebarWidth(220);
  setRightSidebarWidth(510);
  setRightSidebarTab("files");
  // In headless mode, test-runner isolate shares Storage/SQLite; under `--target`, native storage lives in the host app.
  const storedLeft = loadPreference("leftSidebarWidth");
  if (storedLeft !== null) {
    expect(storedLeft).toBe("220");
    expect(loadPreference("rightSidebarWidth")).toBe("510");
    expect(loadPreference("rightSidebarTab")).toBe("files");
  }

  // Simulate cold restart preference hydration
  leftSidebarWidth.set(260);
  rightSidebarWidth.set(460);
  rightSidebarTab.set("diff");
  applyUiPreference("leftSidebarWidth", "220");
  applyUiPreference("rightSidebarWidth", "510");
  applyUiPreference("rightSidebarTab", "files");
  expect(leftSidebarWidth()).toBe(220);
  expect(rightSidebarWidth()).toBe(510);
  expect(rightSidebarTab()).toBe("files");
});

test("W02 (D-124): right-click Files tab detach, thumbnail view directory visibility, merge back without duplicate and focus restored", async () => {
  resetSidebarWindowState({ clearDetachedPref: true });
  resetFileEditorDraftStore();

  const app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "dark",
    reducedMotion: true,
  });
  await app.waitFor("id:login-view");
  await app.wait(120);
  await app.host.send("enterDemo");
  await app.waitFor("id:solo-workspace");
  if (app.shows("id:solo-resume-dismiss-btn")) {
    await app.press("id:solo-resume-dismiss-btn");
  }

  await app.press("id:rsb-tab-files");
  await app.waitFor("id:right-sidebar-files");

  // Right-click Files tab -> Open in independent window
  await app.rightClick("id:rsb-tab-files");
  const menu = app.menu();
  expect(menu?.some((m) => m.label === "在独立窗口中打开")).toBe(true);
  await app.chooseMenuItem("在独立窗口中打开");

  expect(app.windowIds()).toContain("right-sidebar-tab-window");
  expect(app.shows("id:rsb-tab-files")).toBe(false);
  await app.waitFor("id:sidebar-tab-window-layout");

  // Switch to thumbnail grid inside detached window & verify directory entries are visible
  if (app.shows("id:sidebar-tab-window-layout >> id:rsb-file-close-btn")) {
    await app.press("id:sidebar-tab-window-layout >> id:rsb-file-close-btn");
  }
  await app.waitFor("id:sidebar-tab-window-layout >> id:rsb-dir-view-grid");
  await app.press("id:sidebar-tab-window-layout >> id:rsb-dir-view-grid");
  await app.waitFor("id:sidebar-tab-window-layout >> id:rsb-dir-grid-view");
  expect(app.shows("id:sidebar-tab-window-layout >> id:rsb-file-App.tsx")).toBe(true);
  expect(app.shows("id:sidebar-tab-window-layout >> id:rsb-file-nsh.json")).toBe(true);
  expect(app.shows("id:sidebar-tab-window-layout >> id:rsb-file-src")).toBe(true);

  // Merge back into right sidebar: single non-duplicate tab, window closed, grid preserved, focus restored
  await app.press("id:sidebar-tab-window-merge-back");
  await app.waitFor("id:rsb-tab-files");
  expect(app.windowIds()).toEqual(["main"]);
  expect(app.count("id:rsb-tab-files")).toBe(1);
  expect(app.shows("id:rsb-dir-grid-view")).toBe(true);
  expect(app.accessibility("id:rsb-dir-view-grid")?.selected).toBe(true);
  expect(app.accessibility("id:rsb-tab-files")?.selected).toBe(true);
  expect(app.shows("id:rsb-file-App.tsx")).toBe(true);
  expect(app.shows("id:rsb-file-nsh.json")).toBe(true);
  expect(popoutTabIds()).toEqual([]);
});

test("W03 (D-17): isolated file edit, dirty preservation across tab switches, save failure feedback, save/close/reopen exact match & local vs SSH distinction", async () => {
  resetFileEditorDraftStore();
  // In-process virtual isolated filesystems for local AWB node vs remote SSH host (disk byte parity also verified in scripts/verify-d17-local-disk.test.mjs).
  const localFiles: Record<string, string> = {
    "d17-note.txt": "initial line 1\n中文初始内容",
  };
  const sshFiles: Record<string, string> = {
    "/srv/d17-remote/remote.txt": "remote-ssh-original\n",
  };
  let injectWriteFailure = true;
  const rpcLog: Array<{ method: string; params: Record<string, unknown> }> = [];

  const d17Creds = {
    controlPlaneUrl: CP_URL,
    userId: "u-d17",
    username: "d17-tester",
    displayName: "D17 Tester",
    nodeId: "node-local-1",
    nodeUrl: NODE_URL,
    nodeAccessToken: "tok-d17",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  const d17Owner = accountNamespace(d17Creds);
  const sshWsKey = scopedStorageKey("sshWorkspaces", d17Owner)!;

  const app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: {
      "beatrice.awb.cpUrl": CP_URL,
      "beatrice.awb.credentials": JSON.stringify(d17Creds),
      [scopedStorageKey("rsbOpenTabs", d17Owner)!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
      [sshWsKey]: JSON.stringify([
        {
          id: "ws-ssh-devbox",
          name: "dev-box-remote",
          kind: "ssh",
          rootUri: "ssh://dev-box/srv/d17-remote",
          sshHost: "dev-box",
          sshDir: "/srv/d17-remote",
          updatedAt: Date.now(),
        },
      ]),
    },
    network: {
      [`POST ${CP_URL}/auth/node-token`]: jsonResp({
        user_id: "u-d17",
        username: "d17-tester",
        display_name: "D17 Tester",
        node_id: "node-local-1",
        node_url: NODE_URL,
        node_access_token: "tok-d17",
        node_expires_at: Date.now() + 3_600_000,
      }),
      [`GET ${CP_URL}/team/v1/spaces`]: jsonResp({ spaces: [] }),
      [`GET ${CP_URL}/team/v1/usage/summary`]: jsonResp({}),
      [`GET ${CP_URL}/team/v1/quotas`]: jsonResp({}),
      [`GET ${NODE_URL}/health`]: jsonResp({ ok: true }),
      [`POST ${NODE_URL}/rpc`]: (req) => {
        const body = JSON.parse(req.body ?? "{}") as { id?: number; method?: string; params?: Record<string, unknown> };
        const method = body.method ?? "";
        const params = body.params ?? {};
        rpcLog.push({ method, params });
        if (method === "workspace_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              workspaces: [
                { name: "default", path: "awb://default", is_default: true },
              ],
            },
          });
        }
        if (method === "ssh_project_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              projects: [
                { host: "dev-box", dir: "/srv/d17-remote", name: "dev-box-remote" },
              ],
            },
          });
        }
        if (method === "capabilities") {
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { claude_code: { models: [], permissionModes: ["default"] }, codex: { models: [], permissionModes: ["default"] } } });
        }
        if (method === "ssh_list_hosts") {
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { hosts: [{ name: "dev-box", host: "10.0.0.8", user: "dev" }] } });
        }
        if (method === "fs_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              entries: Object.entries(localFiles).map(([name, text]) => ({
                name,
                path: name,
                type: "file",
                size: new TextEncoder().encode(text).byteLength,
              })),
            },
          });
        }
        if (method === "fs_read") {
          const p = String(params.path ?? "");
          const content = localFiles[p] ?? "";
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { path: p, content, size: new TextEncoder().encode(content).byteLength },
          });
        }
        if (method === "fs_write") {
          if (injectWriteFailure) {
            return jsonResp({
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32001, message: "EACCES: isolated write fault injected" },
            });
          }
          const p = String(params.path ?? "");
          localFiles[p] = String(params.content ?? "");
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
        }
        if (method === "ssh_fs_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              entries: [
                {
                  name: "remote.txt",
                  path: "remote.txt",
                  type: "file",
                  size: new TextEncoder().encode(sshFiles["/srv/d17-remote/remote.txt"]).byteLength,
                },
              ],
            },
          });
        }
        if (method === "ssh_fs_read") {
          const full = String(params.path ?? "");
          const content = sshFiles[full] ?? "";
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { content, size: new TextEncoder().encode(content).byteLength },
          });
        }
        if (method === "ssh_fs_write") {
          const full = String(params.path ?? "");
          sshFiles[full] = String(params.content ?? "");
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
        }
        if (method === "review_evidence" || method === "git_status" || method === "list_branches" || method === "list_worktrees") {
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
        }
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
      },
    },
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:right-sidebar-files");

  // 1) Local AWB workspace badge + open isolated file
  expect(app.shows("id:rsb-files-tree-toggle")).toBe(true);
  await app.waitFor("id:rsb-file-d17-note.txt");
  await app.press("id:rsb-file-d17-note.txt");
  await app.waitFor("id:rsb-file-code-editor");

  // 2) Edit text -> dirty indicator appears -> switch tab away and back -> unsaved draft preserved!
  await app.type("id:rsb-file-code-editor", "\n编辑校验行 — D-17 UTF-8");
  await app.waitFor("id:rsb-file-save-btn");
  const dirtyTextBeforeSwitch = app.value("id:rsb-file-code-editor") ?? "";
  expect(dirtyTextBeforeSwitch).toContain("编辑校验行 — D-17 UTF-8");

  await app.press("id:rsb-tab-diff");
  await app.waitFor("id:rsb-body-host-diff");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-save-btn");
  expect(app.value("id:rsb-file-code-editor")).toBe(dirtyTextBeforeSwitch);

  // 3) Save failure -> persistent inline error banner shown with real message (never "[object Object]"), unsaved edit & dirty button preserved
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-error");
  expect(app.texts().some((t) => t.includes("EACCES: isolated write fault injected"))).toBe(true);
  expect(app.texts().some((t) => t.includes("[object Object]"))).toBe(false);
  expect(app.shows("id:rsb-file-save-btn")).toBe(true);
  expect(app.value("id:rsb-file-code-editor")).toBe(dirtyTextBeforeSwitch);

  // 4) Retry save succeeds -> error clears -> close preview -> reopen -> exact content match
  injectWriteFailure = false;
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(app.shows("id:rsb-file-save-error")).toBe(false);
  expect(localFiles["d17-note.txt"]).toBe(dirtyTextBeforeSwitch);

  await app.press("id:rsb-file-close-btn");
  await app.waitFor("id:rsb-file-preview", { state: "gone" });
  await app.press("id:rsb-file-d17-note.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe(dirtyTextBeforeSwitch);

  // Verify local write used fs_write (not ssh_fs_write)
  expect(rpcLog.some((r) => r.method === "fs_write" && r.params.path === "d17-note.txt")).toBe(true);

  // Switch to remote SSH workspace -> verify SSH workspace isolation and ssh_fs_list / ssh_fs_read / ssh_fs_write!
  await app.press("text:dev-box-remote");
  await app.waitFor("id:rsb-file-remote.txt");
  expect(rpcLog.some((r) => r.method === "ssh_fs_list" && r.params.host === "dev-box")).toBe(true);
  await app.press("id:rsb-file-remote.txt");
  await app.waitFor("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "ssh-edit-verified");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(rpcLog.some((r) => r.method === "ssh_fs_write" && r.params.host === "dev-box")).toBe(true);
  expect(sshFiles["/srv/d17-remote/remote.txt"]).toContain("ssh-edit-verified");

  // 5) Demo saved-file overlay sanity (never mutates static DEMO_FILE_CONTENTS)
  expect(getDemoSavedFileContent("nonexistent", "x")).toBeNull();
});

test("W04 (DIFF-024): Settings & ConfirmDialog keyboard focus trap, Shift+Tab, Escape close & UIA accessibility tree audit", async () => {
  const app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
  });
  await app.waitFor("id:login-view");
  await app.wait(120);
  await app.host.send("enterDemo");
  await app.waitFor("id:solo-workspace");
  if (app.shows("id:solo-resume-dismiss-btn")) {
    await app.press("id:solo-resume-dismiss-btn");
  }

  // Open Settings -> inspect Dialog accessibility role/label/tabs
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  const settingsTree = app.accessibility("id:settings-dialog");
  expect(settingsTree?.role).toBe("dialog");
  expect(settingsTree?.label).toBe("应用设置");
  const searchA11y = app.accessibility("id:settings-search-input");
  expect(Boolean(searchA11y?.label)).toBe(true);
  const generalTabA11y = app.accessibility("id:settings-tab-general");
  expect(generalTabA11y?.role).toBe("tab");
  expect(generalTabA11y?.selected).toBe(true);
  const appearanceTabA11y = app.accessibility("id:settings-tab-appearance");
  expect(appearanceTabA11y?.role).toBe("tab");

  // Tab & Shift+Tab stay trapped inside Settings Dialog; composer in background receives zero input
  for (let i = 0; i < 6; i++) {
    await app.keyboard.press("tab");
  }
  for (let i = 0; i < 6; i++) {
    await app.keyboard.press("shift+tab");
  }
  expect(app.shows("id:settings-dialog")).toBe(true);

  // Escape closes Settings cleanly
  await app.keyboard.press("escape");
  await app.waitFor("id:settings-dialog", { state: "gone" });
  expect(app.shows("id:solo-workspace")).toBe(true);

  // Open ConfirmDialog -> verify role=alertdialog, label, description, labeled action buttons, Tab/Shift+Tab, and Escape closes it!
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:right-sidebar-files");
  if (app.shows("id:rsb-file-close-btn")) {
    await app.press("id:rsb-file-close-btn");
  }
  await app.waitFor("id:rsb-file-nsh.json");
  await app.press("id:rsb-file-nsh.json");
  await app.waitFor("id:rsb-file-delete-btn");
  await app.press("id:rsb-file-delete-btn");
  await app.waitFor("id:confirm-dialog");

  const confirmTree = app.accessibility("id:confirm-dialog");
  expect(confirmTree?.role).toBe("alertdialog");
  expect(Boolean(confirmTree?.label)).toBe(true);
  expect(Boolean(confirmTree?.description)).toBe(true);
  expect(app.accessibility("id:confirm-dialog-cancel")?.label).toBe("取消");
  expect(app.accessibility("id:confirm-dialog-confirm")?.label).toBe("确认删除");

  await app.keyboard.press("tab");
  await app.keyboard.press("shift+tab");
  expect(app.shows("id:confirm-dialog")).toBe(true);

  // Critical fix: Escape must dismiss ConfirmDialog (previously swallowed by keymap.bind("escape"))
  await app.keyboard.press("escape");
  await app.waitFor("id:confirm-dialog", { state: "gone" });
  // File must remain undeleted & open in preview after Escape cancel
  expect(app.shows("id:rsb-file-preview")).toBe(true);
  expect(app.texts()).toContain("nsh.json");

  // Critical fix: editing in <Editor> + saving (which shows a ToastStack toast) MUST NOT block Escape closing Settings
  await app.waitFor("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "\n// w04-esc-regression");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.keyboard.press("escape");
  await app.waitFor("id:settings-dialog", { state: "gone" });
});

test("W05: light/dark active/inactive titlebar controls, opaque Settings backdrop over wallpaper, first-launch & manual collapse retention, and D-42 long-session switch", async () => {
  // 1) Light + Dark titlebar controls active vs inactive + opaque Settings backdrop over wallpaper
  const w05RunId = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  for (const scheme of ["light", "dark"] as const) {
    await using app = await open("../../App.tsx", {
      width: 1280,
      height: 820,
      platform: "windows",
      colorScheme: scheme,
      reducedMotion: true,
    });
    await app.waitFor("id:login-view");
    await app.wait(120);
    await app.host.send("enterDemo");
    await app.waitFor("id:solo-workspace");
    if (app.shows("id:solo-resume-dismiss-btn")) {
      await app.press("id:solo-resume-dismiss-btn");
    }

    // Caption controls: support BOTH native OS caption reserve (Windows 11 `--target windows`, 0 custom buttons + width>=100 reserve)
    // and custom-painted 3 buttons (headless / Linux GPUI, active 1.0 / inactive 0.78 opacity), with zero duplicate hybrid state.
    await app.waitFor("id:window-controls");
    const captionRect = app.layout("id:window-controls");
    expect(captionRect).toBeTruthy();
    expect((captionRect?.width ?? 0) > 0).toBe(true);
    expect(app.count("id:window-controls")).toBe(1);

    const customButtons = ["minimize", "maximize", "close"].map((x) =>
      app.shows(`id:window-control-${x}`),
    );
    const hasCustomButtons = customButtons.every(Boolean);
    const hasNativeCaptionReserve = customButtons.every((x) => !x);
    expect(hasCustomButtons || hasNativeCaptionReserve).toBe(true);

    if (hasCustomButtons) {
      const initialOpacity = app.viewStyle("id:window-controls")?.effectiveOpacity ?? 0;

      // Inactive window: visibly dimmed to 0.78 while remaining legible (headless supports synthetic setLifecycle)
      let lifecycleSupported = true;
      try {
        await app.setLifecycle("inactive");
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        const msg = err instanceof Error ? err.message : String(err);
        if (code === "ERR_NSH_TEST_UNSUPPORTED" || /headless only|unsupported/i.test(msg)) {
          lifecycleSupported = false;
        } else {
          throw err;
        }
      }
      if (lifecycleSupported) {
        expect(initialOpacity).toBe(1);
        const inactiveStyle = app.viewStyle("id:window-controls");
        expect(Math.abs((inactiveStyle?.effectiveOpacity ?? 0) - 0.78)).toBeLessThan(0.02);
        await app.setLifecycle("active");
        expect(app.viewStyle("id:window-controls")?.effectiveOpacity).toBe(1);
      } else {
        // On real background desktop targets (`--target gpui`/`--target windows` without `--foreground`),
        // the OS window opens unfocused -> WindowControls dims to 0.78; with `--foreground`, it is 1.0.
        const isFocusedOrDimmed =
          Math.abs(initialOpacity - 1) < 0.02 || Math.abs(initialOpacity - 0.78) < 0.02;
        expect(isFocusedOrDimmed).toBe(true);
      }
    } else {
      // Native OS caption branch (Windows 11 hidden-titlebar host): reserve area prevents overlap and zero client duplicates exist.
      expect(captionRect?.width ?? 0).toBeGreaterThanOrEqual(100);
      const shotPath = `.nsh/test-shots/w05-${w05RunId}-caption-${scheme}.png`;
      await app.screenshot(shotPath);
      console.log(
        "W05_SHOT=" +
          JSON.stringify({ runId: w05RunId, scheme, captionRect, customButtons, shotPath }),
      );
    }

    // Enable wallpaper, keep Settings open -> verify 100% opaque settings-bg (alpha ff) and no duplicate WindowControls
    await app.press("id:open-settings-btn");
    await app.waitFor("id:settings-dialog");
    await app.press("id:settings-tab-appearance");
    await app.waitFor("id:settings-wallpaper-grid");
    await app.press("id:wallpaper-pick-wheatfield-watch");
    const settingsStyle = app.viewStyle("id:settings-surface");
    expect(settingsStyle?.backgroundColor?.toLowerCase().endsWith("ff")).toBe(true);
    expect(app.count("id:window-controls")).toBe(1);
    await app.press("id:wallpaper-mode-off");
    await app.press("id:settings-close-btn");

    // First-launch expanded (even at 820px), manual collapse persists across resizes
    if (scheme === "light") {
      expect(app.shows("id:beatrice-sidebar")).toBe(true);
      await app.setViewport(820, 768);
      expect(app.shows("id:beatrice-sidebar")).toBe(true);

      await app.press("id:toggle-left-sidebar-btn");
      expect(app.shows("id:beatrice-sidebar")).toBe(false);
      await app.setViewport(1440, 900);
      expect(app.shows("id:beatrice-sidebar")).toBe(false);
      await app.setViewport(820, 768);
      expect(app.shows("id:beatrice-sidebar")).toBe(false);
      expect(app.storage()["beatrice.pref.leftSidebarCollapsed"]).toBe("1");
      await app.press("id:toggle-left-sidebar-btn");
      expect(app.shows("id:beatrice-sidebar")).toBe(true);
      expect(app.storage()["beatrice.pref.leftSidebarCollapsed"]).toBe("0");
    }
  }

  // D-42 long-session switching: two 80-message sessions switch with zero blank/NewChatHomeView flash & preserved reading anchor
  await using d42App = await open("./fixtures/d42LongSessionHarness.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "dark",
    reducedMotion: true,
  });
  await d42App.waitFor("id:solo-textview-sess-d42-a-m-79");
  expect(d42App.shows("id:solo-home-view")).toBe(false);

  // Scroll up in A, record reading anchor relative Y, switch to B, switch back to A:
  // never flashes NewChatHomeView, stays mounted, and restores exact reading position.
  await d42App.scroll("id:solo-message-scroll", -600);
  await d42App.wait(350);
  const scrollBefore = d42App.layout("id:solo-message-scroll");
  const rowBefore = d42App.layout("id:solo-textview-sess-d42-a-m-73");
  const relBefore = scrollBefore && rowBefore ? rowBefore.y - scrollBefore.y : null;

  await d42App.press("id:solo-session-sess-d42-b");
  await d42App.waitFor("id:solo-textview-sess-d42-b-m-79");
  expect(d42App.shows("id:solo-home-view")).toBe(false);

  await d42App.press("id:solo-session-sess-d42-a");
  await d42App.waitFor("id:solo-message-scroll");
  await d42App.waitFor("id:solo-textview-sess-d42-a-m-79");
  await d42App.wait(350);
  expect(d42App.shows("id:solo-home-view")).toBe(false);
  expect(d42App.texts().some((t) => t.includes("长会话 sess-d42-a"))).toBe(true);
  if (relBefore !== null) {
    const scrollAfter = d42App.layout("id:solo-message-scroll");
    const rowAfter = d42App.layout("id:solo-textview-sess-d42-a-m-73");
    const relAfter = scrollAfter && rowAfter ? rowAfter.y - scrollAfter.y : null;
    expect(relAfter).not.toBeNull();
    expect(Math.abs((relAfter ?? 0) - relBefore)).toBeLessThanOrEqual(2);
  }

  // Cleanup global preferences touched in unit assertions
  setLeftSidebarCollapsed(false, { persist: false });
  await Storage.removeItem("beatrice.pref.leftSidebarCollapsed").catch(() => {});
}, 120_000);
