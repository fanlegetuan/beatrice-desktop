/**
 * [INPUT]:  `App.tsx`, `fileEditorDraftStore` (`surfaceId` dual-entry & shared physical-file FIFO lock),
 *           `WorkdirBrowseView.tsx`, `FilesTab.tsx`, `readWorkspaceFileWithLargeFallback`, and NSH test harness.
 * [OUTPUT]: Comprehensive Batch 13 regression tests covering B01 (open EIO fail-closed + retry + empty file),
 *           B02 (fullscreen conflict reload/overwrite + pre-write read failure), B03 (right-sidebar & fullscreen
 *           dual-entry draft isolation + shared physical-file write lock + CRLF + auth/reopen isolation),
 *           F01 (Chinese subdir AWB + colliding SSH filename routing), and F02 (3.2 MB D-2216 large-file
 *           read-only preview + failure recovery + W02 detach/thumbnail/merge).
 * [POS]:    Permanent Batch 13 file & browse regression suite (`src/protocol/batch13BrowseAndFiles.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { expect, open, test } from "nsh/test";
import {
  discardFileEditorDraft,
  enqueueFileSave,
  getFileEditorViewState,
  recordFileEditorInput,
  resetFileEditorDraftStore,
  syncLoadedFileContent,
} from "../state/fileEditorDraftStore";
import { accountNamespace, scopedStorageKey } from "../state/persistence";

const CP_URL = "http://127.0.0.1:48312";
const NODE_URL = "http://127.0.0.1:48313";

function jsonResp(body: unknown, status = 200) {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface BrowseHarnessOptions {
  awbFiles: Record<string, string>;
  sshFiles?: Record<string, string>;
  sshDir?: string;
  awbWorkspaceName?: string;
}

function createBatch13FilesHarness(opts: BrowseHarnessOptions) {
  const awbName = opts.awbWorkspaceName ?? "default";
  const sshDir = opts.sshDir ?? "/srv/中文项目";
  const awbFiles: Record<string, string> = { ...opts.awbFiles };
  const sshFiles: Record<string, string> = { ...(opts.sshFiles ?? {}) };
  let failReadMessage: string | null = null;
  let failDownloadStatus: number | null = null;
  let readFaults = 0;
  let downloadCalls = 0;
  const rpcLog: Array<{ method: string; params: Record<string, unknown> }> = [];

  const creds = {
    controlPlaneUrl: CP_URL,
    userId: "u-b13-files",
    username: "b13-tester",
    displayName: "B13 Tester",
    nodeId: "node-b13-1",
    nodeUrl: NODE_URL,
    nodeAccessToken: "tok-b13-files",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  const owner = accountNamespace(creds);
  const sshWsKey = scopedStorageKey("sshWorkspaces", owner)!;

  function listDirEntries(filesMap: Record<string, string>, dirPath: string) {
    const cleanDir = dirPath.replace(/^\/+|\/+$/g, "");
    const prefix = cleanDir ? `${cleanDir}/` : "";
    const dirs = new Set<string>();
    const entries: Array<{ name: string; path: string; type: "dir" | "file"; size: number }> = [];
    for (const [rel, text] of Object.entries(filesMap)) {
      if (prefix && !rel.startsWith(prefix)) continue;
      const rest = prefix ? rel.slice(prefix.length) : rel;
      if (!rest) continue;
      const slash = rest.indexOf("/");
      if (slash >= 0) {
        const sub = rest.slice(0, slash);
        if (!dirs.has(sub)) {
          dirs.add(sub);
          entries.push({ name: sub, path: prefix ? `${prefix}${sub}` : sub, type: "dir", size: 0 });
        }
      } else {
        entries.push({
          name: rest,
          path: rel,
          type: "file",
          size: new TextEncoder().encode(text).byteLength,
        });
      }
    }
    return entries;
  }

  return {
    awbFiles,
    sshFiles,
    rpcLog,
    getReadFaults: () => readFaults,
    getDownloadCalls: () => downloadCalls,
    setFailReadMessage: (msg: string | null) => {
      failReadMessage = msg;
    },
    setFailDownloadStatus: (status: number | null) => {
      failDownloadStatus = status;
    },
    writesForAwb: (relPath: string) =>
      rpcLog
        .filter((x) => x.method === "fs_write" && x.params.path === relPath)
        .map((x) => String(x.params.content ?? "")),
    writesForSsh: (fullPath: string) =>
      rpcLog
        .filter((x) => x.method === "ssh_fs_write" && x.params.path === fullPath)
        .map((x) => String(x.params.content ?? "")),
    storage: {
      "beatrice.awb.cpUrl": CP_URL,
      "beatrice.awb.credentials": JSON.stringify(creds),
      [scopedStorageKey("rsbOpenTabs", owner)!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
      [sshWsKey]: JSON.stringify([
        {
          id: "ws-ssh-b13",
          name: "ssh-b13-remote",
          kind: "ssh",
          rootUri: `ssh://dev-box${sshDir}`,
          sshHost: "dev-box",
          sshDir,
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
      [`GET ${NODE_URL}/fs/download*`]: (req: { url?: string }) => {
        downloadCalls += 1;
        if (failDownloadStatus) {
          return {
            status: failDownloadStatus,
            headers: { "content-type": "text/plain" },
            body: "download failed",
          };
        }
        const parsed = new URL(req.url ?? `${NODE_URL}/fs/download`);
        const rel = parsed.searchParams.get("path") ?? "";
        const content = awbFiles[rel];
        if (content === undefined) {
          return { status: 404, headers: { "content-type": "text/plain" }, body: "not found" };
        }
        return {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
          body: content,
        };
      },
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
              workspaces: [{ name: awbName, path: `awb://${awbName}`, is_default: awbName === "default" }],
            },
          });
        }
        if (method === "ssh_project_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { projects: [{ host: "dev-box", dir: sshDir, name: "ssh-b13-remote" }] },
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
        if (method === "ssh_list_hosts" || method === "ssh_host_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { hosts: [{ id: "dev-box", name: "dev-box", host: "10.0.0.8", user: "dev" }] },
          });
        }
        if (method === "fs_tree") {
          const items = Object.keys(awbFiles).map((relPath) => ({
            name: relPath.split("/").pop() ?? relPath,
            relPath,
            type: "file",
          }));
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { items, truncated: false } });
        }
        if (method === "fs_list") {
          const dir = String(params.path ?? "");
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { entries: listDirEntries(awbFiles, dir) },
          });
        }
        if (method === "fs_stat") {
          const p = String(params.path ?? "");
          const text = awbFiles[p];
          const size = text !== undefined ? new TextEncoder().encode(text).byteLength : 0;
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { path: p, type: "file", size } });
        }
        if (method === "fs_read") {
          if (failReadMessage) {
            readFaults += 1;
            return jsonResp({
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32001, message: failReadMessage },
            });
          }
          const p = String(params.path ?? "");
          const content = awbFiles[p];
          if (content === undefined) {
            return jsonResp({
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32002, message: `fs_not_found: ${p}` },
            });
          }
          const size = new TextEncoder().encode(content).byteLength;
          // Enforce real Execution Node 2 MiB inline fs_read cap (awb_node/workspace/fs.py:4000).
          if (size > 2 * 1024 * 1024) {
            return jsonResp({
              jsonrpc: "2.0",
              id: body.id,
              error: {
                code: -32000,
                message: `file too large (${size} > 2097152)`,
                data: { code: "fs_too_large" },
              },
            });
          }
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { path: p, content, size } });
        }
        if (method === "fs_write") {
          const p = String(params.path ?? "");
          awbFiles[p] = String(params.content ?? "");
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
        }
        if (method === "ssh_fs_list") {
          const dir = String(params.path ?? sshDir).replace(/\/+$/, "");
          const entries = Object.entries(sshFiles)
            .filter(([full]) => full.startsWith(`${dir}/`))
            .map(([full, text]) => {
              const name = full.slice(dir.length + 1);
              return { name, path: name, type: "file", size: new TextEncoder().encode(text).byteLength };
            });
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { entries } });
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
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
      },
    },
  };
}

test("B01: fullscreen open EIO never injects error into editor, retry recovers real text, and empty 0-byte file opens & saves cleanly", async () => {
  resetFileEditorDraftStore();
  const h = createBatch13FilesHarness({
    awbFiles: {
      "b01-note.txt": "line-1\n中文原文",
      "empty.txt": "",
    },
  });

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: h.storage,
    network: h.network,
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-files-open-browse");
  await app.press("id:rsb-files-open-browse");
  await app.waitFor("id:solo-workdir-browse-view");
  await app.waitFor("id:browse-tree-item-b01-note.txt");

  // 1) Initial read throws EIO -> explicit error & retry, NO editor, NO save button, 0 writes!
  h.setFailReadMessage("EIO: disk read failed");
  await app.press("id:browse-tree-item-b01-note.txt");
  await app.waitFor("id:browse-load-error");
  await app.waitFor("id:browse-load-retry-btn");
  expect(app.shows("id:browse-code-editor")).toBe(false);
  expect(app.shows("id:browse-save-btn")).toBe(false);
  expect(h.writesForAwb("b01-note.txt").length).toBe(0);
  expect(h.awbFiles["b01-note.txt"]).toBe("line-1\n中文原文");

  // 2) Recover read and click Retry -> loads real content, edit + save + close + reopen matches!
  h.setFailReadMessage(null);
  await app.press("id:browse-load-retry-btn");
  await app.waitFor("id:browse-code-editor");
  expect(app.shows("id:browse-load-error")).toBe(false);
  expect(app.value("id:browse-code-editor")).toBe("line-1\n中文原文");

  await app.type("id:browse-code-editor", "\n[B01-SAVED]");
  await app.waitFor("id:browse-save-btn");
  const expected = app.value("id:browse-code-editor")!;
  await app.press("id:browse-save-btn");
  await app.waitFor("id:browse-save-btn", { state: "gone" });
  expect(h.writesForAwb("b01-note.txt")).toEqual([expected]);
  expect(h.awbFiles["b01-note.txt"]).toBe(expected);

  await app.press("id:browse-tab-close-b01-note.txt");
  await app.waitFor("id:browse-code-editor", { state: "gone" });
  await app.press("id:browse-tree-item-b01-note.txt");
  await app.waitFor("id:browse-code-editor");
  expect(app.value("id:browse-code-editor")).toBe(expected);

  // 3) Valid 0-byte empty file ("") MUST open as ready editor (not load error!) and save cleanly.
  await app.press("id:browse-tree-item-empty.txt");
  await app.waitFor("id:browse-code-editor");
  expect(app.shows("id:browse-load-error")).toBe(false);
  expect(app.value("id:browse-code-editor")).toBe("");
  await app.type("id:browse-code-editor", "first line in empty file");
  await app.waitFor("id:browse-save-btn");
  await app.press("id:browse-save-btn");
  await app.waitFor("id:browse-save-btn", { state: "gone" });
  expect(h.awbFiles["empty.txt"]).toBe("first line in empty file");
}, 30_000);

test("B02: fullscreen pre-write read failure fails closed, conflict blocks normal save, and explicit Reload / Overwrite both resolve cleanly", async () => {
  resetFileEditorDraftStore();
  const h = createBatch13FilesHarness({
    awbFiles: { "b02-conflict.txt": "base-v0\n原文" },
  });

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: h.storage,
    network: h.network,
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-files-open-browse");
  await app.press("id:rsb-files-open-browse");
  await app.waitFor("id:browse-tree-item-b02-conflict.txt");
  await app.press("id:browse-tree-item-b02-conflict.txt");
  await app.waitFor("id:browse-code-editor");

  await app.type("id:browse-code-editor", "\n[LOCAL-V1]");
  await app.waitFor("id:browse-save-btn");
  const draft1 = app.value("id:browse-code-editor")!;

  // Pre-write read EIO -> 0 writes, error shown, draft & external disk preserved
  const ext1 = "external-v1\n";
  h.awbFiles["b02-conflict.txt"] = ext1;
  h.setFailReadMessage("EIO: cannot verify baseline");
  await app.press("id:browse-save-btn");
  await app.waitFor("id:browse-save-error");
  expect(h.writesForAwb("b02-conflict.txt").length).toBe(0);
  expect(h.awbFiles["b02-conflict.txt"]).toBe(ext1);
  expect(app.value("id:browse-code-editor")).toBe(draft1);

  // Recover read -> retry Save -> detects external divergence -> 0 writes, conflict banner shown
  h.setFailReadMessage(null);
  await app.press("id:browse-save-btn");
  await app.waitFor("id:browse-conflict-banner");
  expect(h.writesForAwb("b02-conflict.txt").length).toBe(0);
  expect(h.awbFiles["b02-conflict.txt"]).toBe(ext1);

  // Normal Save during conflict MUST stay 0 writes
  if (app.shows("id:browse-save-btn") && app.enabled("id:browse-save-btn")) {
    await app.press("id:browse-save-btn");
    await app.wait(250);
  }
  expect(h.writesForAwb("b02-conflict.txt").length).toBe(0);
  expect(app.shows("id:browse-conflict-banner")).toBe(true);

  // Explicit Reload -> 0 writes, adopts external content
  await app.press("id:browse-conflict-reload-btn");
  await app.waitFor("id:browse-conflict-banner", { state: "gone" });
  expect(h.writesForAwb("b02-conflict.txt").length).toBe(0);
  expect(app.value("id:browse-code-editor")).toBe(ext1);
  expect(app.shows("id:browse-save-btn")).toBe(false);

  // Second conflict -> explicit Overwrite sends strictly 1 write!
  await app.type("id:browse-code-editor", "[LOCAL-V2]");
  await app.waitFor("id:browse-save-btn");
  const draft2 = app.value("id:browse-code-editor")!;
  h.awbFiles["b02-conflict.txt"] = "external-v2\n";
  await app.press("id:browse-save-btn");
  await app.waitFor("id:browse-conflict-banner");
  expect(h.writesForAwb("b02-conflict.txt").length).toBe(0);

  await app.press("id:browse-conflict-overwrite-btn");
  await app.waitFor("id:browse-conflict-banner", { state: "gone" });
  await app.waitFor("id:browse-save-btn", { state: "gone" });
  expect(h.writesForAwb("b02-conflict.txt")).toEqual([draft2]);
  expect(h.awbFiles["b02-conflict.txt"]).toBe(draft2);
}, 30_000);

test("B03: right-sidebar and fullscreen keep separate drafts for same file, serialize writes on shared physical lock, preserve CRLF, and propagate conflict without clobbering", async () => {
  resetFileEditorDraftStore();
  // Baseline uses CRLF (\r\n) with no trailing newline to verify exact EOL preservation!
  const crlfBaseline = "line1-crlf\r\nline2-中文";
  const h = createBatch13FilesHarness({
    awbFiles: { "dual.txt": crlfBaseline },
  });

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: h.storage,
    network: h.network,
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-dual.txt");
  await app.press("id:rsb-file-dual.txt");
  await app.waitFor("id:rsb-file-code-editor");

  // Draft A in right sidebar (unsaved)
  await app.type("id:rsb-file-code-editor", "[SIDEBAR-A]");
  await app.waitFor("id:rsb-file-save-btn");
  const sidebarDraft = app.value("id:rsb-file-code-editor")!;
  expect(sidebarDraft).toContain("[SIDEBAR-A]");

  // Open fullscreen browse for the SAME file -> MUST load disk baseline without silently merging Draft A!
  await app.press("id:rsb-files-open-browse");
  await app.waitFor("id:browse-tree-item-dual.txt");
  await app.press("id:browse-tree-item-dual.txt");
  await app.waitFor("id:browse-code-editor");
  expect(app.value("id:browse-code-editor")).not.toContain("[SIDEBAR-A]");

  // Draft B in fullscreen browse -> Save from fullscreen -> preserves CRLF on disk!
  await app.type("id:browse-code-editor", "[BROWSE-B]");
  await app.waitFor("id:browse-save-btn");
  const browseDraft = app.value("id:browse-code-editor")!;
  expect(browseDraft).toContain("[BROWSE-B]");
  await app.press("id:browse-save-btn");
  await app.waitFor("id:browse-save-btn", { state: "gone" });
  expect(h.writesForAwb("dual.txt").length).toBe(1);
  // CRLF (\r\n) preserved and NO fabricated trailing newline
  expect(h.awbFiles["dual.txt"]).toContain("\r\n");
  expect(h.awbFiles["dual.txt"].endsWith("\n")).toBe(false);
  expect(h.awbFiles["dual.txt"]).toContain("[BROWSE-B]");

  // Return to chat -> right sidebar MUST still hold Draft A AND show conflict banner (no silent clobber!)
  await app.press("id:browse-back-chat-btn");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe(sidebarDraft);
  await app.waitFor("id:rsb-file-conflict-banner");

  // Normal Save in right sidebar MUST NOT overwrite fullscreen's saved content!
  if (app.shows("id:rsb-file-save-btn") && app.enabled("id:rsb-file-save-btn")) {
    await app.press("id:rsb-file-save-btn");
    await app.wait(250);
  }
  expect(h.writesForAwb("dual.txt").length).toBe(1);
  expect(h.awbFiles["dual.txt"]).toContain("[BROWSE-B]");

  // Coordinator-level deterministic proof: queued dual-entry write waits behind in-flight write, then halts on conflict;
  // sign-out & close/reopen isolate late replies completely.
  resetFileEditorDraftStore();
  const sidebarScope = { workspaceId: "ws1", rootUri: "awb://ws1", relPath: "shared.txt" };
  const browseScope = { workspaceId: "ws1", rootUri: "awb://ws1", relPath: "shared.txt", surfaceId: "browse" };
  syncLoadedFileContent(sidebarScope, "orig\r\nend");
  syncLoadedFileContent(browseScope, "orig\r\nend");
  recordFileEditorInput(sidebarScope, "sidebar-edit\nend");
  recordFileEditorInput(browseScope, "browse-edit\nend");

  const w1 = createDeferred<void>();
  const events: string[] = [];
  let disk = "orig\r\nend";
  let authOk = true;

  const pBrowse = enqueueFileSave({
    scope: browseScope,
    isAuthValid: () => authOk,
    readRemote: async () => disk,
    write: async (content) => {
      events.push(`browse-start:${content}`);
      await w1.promise;
      disk = content;
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(events.length).toBe(1);

  const pSidebar = enqueueFileSave({
    scope: sidebarScope,
    isAuthValid: () => authOk,
    readRemote: async () => disk,
    write: async (content) => {
      events.push(`sidebar-start:${content}`);
      disk = content;
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  // Sidebar write MUST wait behind browse write on shared physical-file lock!
  expect(events.length).toBe(1);

  w1.resolve();
  const rBrowse = await pBrowse;
  const rSidebar = await pSidebar;
  expect(rBrowse.status).toBe("saved");
  expect(rSidebar.status).toBe("conflict");
  expect(events.length).toBe(1);
  expect(disk).toBe("browse-edit\r\nend");
  expect(getFileEditorViewState(sidebarScope).draft).toBe("sidebar-edit\nend");
  expect(getFileEditorViewState(sidebarScope).conflict?.remoteContent).toBe("browse-edit\r\nend");

  // Close & reopen browse instance + sign-out invalidation
  discardFileEditorDraft(browseScope);
  authOk = false;
  syncLoadedFileContent(browseScope, disk);
  recordFileEditorInput(browseScope, "after-logout");
  const rStale = await enqueueFileSave({
    scope: browseScope,
    isAuthValid: () => authOk,
    write: async () => {
      events.push("should-not-run");
    },
  });
  expect(rStale.status).toBe("stale");
  expect(events.length).toBe(1);
}, 35_000);

test("F01: Chinese subdirectory in AWB and colliding filename in SSH route to exact isolated RPC targets", async () => {
  resetFileEditorDraftStore();
  const h = createBatch13FilesHarness({
    awbFiles: {
      "中文目录/说明.txt": "awb-chinese-orig\r\n第一行",
    },
    sshFiles: {
      "/srv/中文项目/说明.txt": "ssh-chinese-orig\n远端首行",
    },
    sshDir: "/srv/中文项目",
  });

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: h.storage,
    network: h.network,
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-中文目录");
  await app.press("id:rsb-file-中文目录");
  await app.waitFor("id:rsb-file-说明.txt");
  await app.press("id:rsb-file-说明.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe("awb-chinese-orig\n第一行");

  await app.type("id:rsb-file-code-editor", "\n[AWB-EDIT]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.writesForAwb("中文目录/说明.txt").length).toBe(1);
  expect(h.awbFiles["中文目录/说明.txt"]).toContain("\r\n");
  expect(h.awbFiles["中文目录/说明.txt"]).toContain("[AWB-EDIT]");

  // Switch to SSH workspace with colliding filename 说明.txt
  await app.press("id:solo-ws-ws-ssh-b13");
  await app.waitFor("id:rsb-file-说明.txt");
  await app.press("id:rsb-file-说明.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe("ssh-chinese-orig\n远端首行");

  await app.type("id:rsb-file-code-editor", "\n[SSH-EDIT]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.writesForSsh("/srv/中文项目/说明.txt").length).toBe(1);
  expect(h.sshFiles["/srv/中文项目/说明.txt"]).toContain("[SSH-EDIT]");
  expect(h.awbFiles["中文目录/说明.txt"]).not.toContain("[SSH-EDIT]");
}, 30_000);

test("F02: 3.2 MB text file (D-2216) previews leading head read-only without truncating original, recovers from download error, and supports detach/thumbnail/merge", async () => {
  resetFileEditorDraftStore();
  const headMarker = "ACC-BIG-HEAD-B13-MARKER";
  const filler = "acc filler line 0123456789abcdef\n".repeat(100_000); // ~3.3 MB > 2 MiB server fs_read limit!
  const bigContent = `${headMarker}\n${filler}`;
  expect(bigContent.length).toBeGreaterThan(3_100_000);

  const h = createBatch13FilesHarness({
    awbFiles: {
      "big-3mb.log": bigContent,
      "small.txt": "small ok\n",
    },
  });

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: h.storage,
    network: h.network,
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-big-3mb.log");

  // 1) Download fallback fails with HTTP 500 -> explicit error + retry button (0 writes, no editor!)
  h.setFailDownloadStatus(500);
  await app.press("id:rsb-file-big-3mb.log");
  await app.waitFor("id:rsb-file-load-error");
  await app.waitFor("id:rsb-file-load-retry-btn");
  expect(app.shows("id:rsb-file-code-editor")).toBe(false);
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);

  // 2) Recover download -> click Retry -> previews leading marker read-only, NO error text, NO writable editor/save!
  h.setFailDownloadStatus(null);
  await app.press("id:rsb-file-load-retry-btn");
  await app.waitFor("id:rsb-file-truncated-banner");
  await app.waitFor("id:rsb-file-truncated-preview");
  const allTexts = app.texts().join("\n");
  expect(allTexts).toContain(headMarker);
  expect(allTexts).not.toContain("读取文件失败");
  expect(allTexts).not.toContain("file too large");
  expect(app.shows("id:rsb-file-code-editor")).toBe(false);
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);
  expect(h.writesForAwb("big-3mb.log").length).toBe(0);
  expect(h.awbFiles["big-3mb.log"].length).toBe(bigContent.length);

  // 3) Fullscreen WorkdirBrowseView ALSO opens the 3.2 MB file read-only without truncation writes!
  await app.press("id:rsb-files-open-browse");
  await app.waitFor("id:browse-tree-item-big-3mb.log");
  await app.press("id:browse-tree-item-big-3mb.log");
  await app.waitFor("id:browse-truncated-banner");
  await app.waitFor("id:browse-truncated-preview");
  expect(app.texts().join("\n")).toContain(headMarker);
  expect(app.shows("id:browse-code-editor")).toBe(false);
  expect(app.shows("id:browse-save-btn")).toBe(false);
  expect(h.writesForAwb("big-3mb.log").length).toBe(0);
  await app.press("id:browse-back-chat-btn");
  await app.waitFor("id:right-sidebar-files");

  // 4) W02/D-124 detach -> return from file preview to dir -> thumbnail grid -> merge back without duplicates
  await app.rightClick("id:rsb-tab-files");
  await app.chooseMenuItem("在独立窗口中打开");
  await app.waitFor("id:sidebar-tab-window-layout");
  expect(app.windowIds()).toContain("right-sidebar-tab-window");
  await app.press("id:sidebar-tab-window-layout >> id:rsb-file-close-btn");
  await app.waitFor("id:sidebar-tab-window-layout >> id:rsb-dir-view-grid");
  await app.press("id:sidebar-tab-window-layout >> id:rsb-dir-view-grid");
  await app.waitFor("id:sidebar-tab-window-layout >> id:rsb-dir-grid-view");
  await app.waitFor("id:sidebar-tab-window-layout >> id:rsb-file-big-3mb.log");
  await app.press("id:sidebar-tab-window-merge-back");
  await app.waitFor("id:right-sidebar-files");
  expect(app.windowIds()).not.toContain("right-sidebar-tab-window");
  expect(h.awbFiles["big-3mb.log"].length).toBe(bigContent.length);
}, 35_000);
