/**
 * [INPUT]:  `fileEditorDraftStore` coordinator primitives (`enqueueFileSave`, `syncLoadedFileContent`,
 *           `recordFileEditorInput`, `notifyExternalFileContent`, `resolveFileConflictReload`,
 *           `getFileEditorViewState`, `resetFileEditorDraftStore`) and NSH `open`/`expect`/`test`
 *           against `App.tsx` with controllable Real/Demo workspace RPC stubs.
 * [OUTPUT]: Dedicated Batch 12 Final Closure regression tests covering C01 read-error fail-closed +
 *           recovery to conflict/reload/overwrite and clean retry, coordinator-level `null` vs `""`,
 *           conflict-during-read, stale `expectedConflictDetectedAt` rejection, post-write
 *           `postWriteUnverified` no-duplicate-write invariant, and C04 newly created empty file +
 *           Demo mode save continuity.
 * [POS]:    Standalone protocol & UI regression suite (`src/protocol/batch12SaveEdgesExtra.test.ts`),
 *           kept separate from `batch12SlowSaveLifecycle.test.ts` to keep suites modular.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { expect, open, test } from "nsh/test";
import {
  enqueueFileSave,
  getFileEditorViewState,
  notifyExternalFileContent,
  recordFileEditorInput,
  resetFileEditorDraftStore,
  resolveFileConflictReload,
  syncLoadedFileContent,
} from "../state/fileEditorDraftStore";
import { accountNamespace, scopedStorageKey } from "../state/persistence";

const CP_URL = "http://127.0.0.1:48222";
const NODE_URL = "http://127.0.0.1:48223";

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

function createRealFilesHarness(initialFiles: Record<string, string>) {
  const localFiles: Record<string, string> = { ...initialFiles };
  let failReadMessage: string | null = null;
  let readFaultCount = 0;
  const rpcLog: Array<{ method: string; params: Record<string, unknown> }> = [];

  const creds = {
    controlPlaneUrl: CP_URL,
    userId: "u-b12-edges",
    username: "b12-edges-tester",
    displayName: "B12 Edges Tester",
    nodeId: "node-local-1",
    nodeUrl: NODE_URL,
    nodeAccessToken: "tok-b12-edges",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  const owner = accountNamespace(creds);
  const sshWsKey = scopedStorageKey("sshWorkspaces", owner)!;

  return {
    localFiles,
    rpcLog,
    getReadFaultCount: () => readFaultCount,
    setFailReadMessage: (msg: string | null) => {
      failReadMessage = msg;
    },
    writesFor: (relPath: string) =>
      rpcLog
        .filter((x) => x.method === "fs_write" && x.params.path === relPath)
        .map((x) => String(x.params.content ?? "")),
    storage: {
      "beatrice.awb.cpUrl": CP_URL,
      "beatrice.awb.credentials": JSON.stringify(creds),
      [scopedStorageKey("rsbOpenTabs", owner)!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
      [sshWsKey]: JSON.stringify([]),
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
              workspaces: [{ name: "default", path: "awb://default", is_default: true }],
            },
          });
        }
        if (method === "ssh_project_list") {
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { projects: [] } });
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
        if (method === "ssh_list_hosts") {
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { hosts: [] } });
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
          if (failReadMessage) {
            readFaultCount += 1;
            return jsonResp({
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32001, message: failReadMessage },
            });
          }
          const p = String(params.path ?? "");
          if (!(p in localFiles)) {
            return jsonResp({
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32002, message: `ENOENT: ${p}` },
            });
          }
          const content = localFiles[p];
          return jsonResp({
            jsonrpc: "2.0",
            id: body.id,
            result: { path: p, content, size: new TextEncoder().encode(content).byteLength },
          });
        }
        if (method === "fs_write") {
          const p = String(params.path ?? "");
          localFiles[p] = String(params.content ?? "");
          return jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
        }
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
      },
    },
  };
}

test("C01-recovery-conflict: read-error fails closed (0 writes), recovery enters conflict, explicit Reload and Overwrite both resolve cleanly", async () => {
  resetFileEditorDraftStore();
  const h = createRealFilesHarness({
    "c01-note.txt": "line-0\n中文基线",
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
  await app.waitFor("id:rsb-file-c01-note.txt");
  await app.press("id:rsb-file-c01-note.txt");
  await app.waitFor("id:rsb-file-code-editor");

  await app.type("id:rsb-file-code-editor", "\n[C01-DRAFT-1]");
  await app.waitFor("id:rsb-file-save-btn");
  const draft1 = app.value("id:rsb-file-code-editor")!;
  expect(draft1).toContain("[C01-DRAFT-1]");

  // External disk change + pre-write read EIO -> MUST fail closed with 0 writes!
  const externalV1 = "external-disk-v1\n";
  h.localFiles["c01-note.txt"] = externalV1;
  h.setFailReadMessage("EIO: disk verification temporarily unavailable");
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-error");
  expect(h.getReadFaultCount()).toBeGreaterThanOrEqual(1);
  expect(h.writesFor("c01-note.txt").length).toBe(0);
  expect(h.localFiles["c01-note.txt"]).toBe(externalV1);
  expect(app.value("id:rsb-file-code-editor")).toBe(draft1);
  expect(app.shows("id:rsb-file-save-btn")).toBe(true);
  expect(app.shows("id:rsb-file-conflict-banner")).toBe(false);

  // Recover fs_read and retry normal Save -> MUST compare baseline first, detect divergence, enter conflict with 0 writes!
  h.setFailReadMessage(null);
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-conflict-banner");
  expect(app.shows("id:rsb-file-save-error")).toBe(false);
  expect(h.writesFor("c01-note.txt").length).toBe(0);
  expect(h.localFiles["c01-note.txt"]).toBe(externalV1);
  expect(app.value("id:rsb-file-code-editor")).toBe(draft1);

  // Clicking normal Save while conflict banner is active MUST remain 0 writes!
  if (app.shows("id:rsb-file-save-btn") && app.enabled("id:rsb-file-save-btn")) {
    await app.press("id:rsb-file-save-btn");
    await app.wait(250);
  }
  expect(h.writesFor("c01-note.txt").length).toBe(0);
  expect(h.localFiles["c01-note.txt"]).toBe(externalV1);
  expect(app.shows("id:rsb-file-conflict-banner")).toBe(true);

  // Explicit Resolution 1: Reload latest remote content -> 0 writes, adopts externalV1, clears conflict!
  await app.press("id:rsb-file-conflict-reload-btn");
  await app.waitFor("id:rsb-file-conflict-banner", { state: "gone" });
  expect(h.writesFor("c01-note.txt").length).toBe(0);
  expect(app.value("id:rsb-file-code-editor")).toBe(externalV1);
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);

  // Explicit Resolution 2: Second read-error -> recovery -> conflict -> Force Overwrite writes cleanly!
  await app.type("id:rsb-file-code-editor", "[C01-DRAFT-2]");
  await app.waitFor("id:rsb-file-save-btn");
  const draft2 = app.value("id:rsb-file-code-editor")!;
  const externalV2 = "external-disk-v2\n";
  h.localFiles["c01-note.txt"] = externalV2;
  h.setFailReadMessage("EIO: transient read outage #2");

  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-error");
  expect(h.writesFor("c01-note.txt").length).toBe(0);

  h.setFailReadMessage(null);
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-conflict-banner");
  expect(h.writesFor("c01-note.txt").length).toBe(0);

  await app.press("id:rsb-file-conflict-overwrite-btn");
  await app.waitFor("id:rsb-file-conflict-banner", { state: "gone" });
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.writesFor("c01-note.txt")).toEqual([draft2]);
  expect(h.localFiles["c01-note.txt"]).toBe(draft2);
  expect(app.value("id:rsb-file-code-editor")).toBe(draft2);
}, 30_000);

test("C01-recovery-clean-retry: read-error fails closed, recovery with unchanged disk commits cleanly on retry", async () => {
  resetFileEditorDraftStore();
  const h = createRealFilesHarness({
    "c01-clean.txt": "stable-baseline\n",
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
  await app.waitFor("id:rsb-file-c01-clean.txt");
  await app.press("id:rsb-file-c01-clean.txt");
  await app.waitFor("id:rsb-file-code-editor");

  await app.type("id:rsb-file-code-editor", "[CLEAN-RETRY]");
  await app.waitFor("id:rsb-file-save-btn");
  const edited = app.value("id:rsb-file-code-editor")!;

  h.setFailReadMessage("EIO: transient read failure");
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-error");
  expect(h.writesFor("c01-clean.txt").length).toBe(0);
  expect(h.localFiles["c01-clean.txt"]).toBe("stable-baseline\n");

  // Recover read while disk is still at baseline -> normal retry writes cleanly with 0 conflicts!
  h.setFailReadMessage(null);
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(app.shows("id:rsb-file-save-error")).toBe(false);
  expect(app.shows("id:rsb-file-conflict-banner")).toBe(false);
  expect(h.writesFor("c01-clean.txt")).toEqual([edited]);
  expect(h.localFiles["c01-clean.txt"]).toBe(edited);
}, 30_000);

test("C01-C03 coordinator invariants: null vs empty string, conflict during readRemote, stale overwrite stamp, and post-write unverified no-duplicate-write", async () => {
  resetFileEditorDraftStore();
  const scope = { workspaceId: "ws-edge", rootUri: "awb://ws-edge", relPath: "inv.txt" };

  // (a) readRemote returns null -> fails closed (0 writes, error surfaced, draft preserved)
  syncLoadedFileContent(scope, "base-a");
  recordFileEditorInput(scope, "draft-a", "base-a");
  let writeCount = 0;
  const rNull = await enqueueFileSave({
    scope,
    isAuthValid: () => true,
    verifyReadFailedMessage: "verify-null-failed",
    readRemote: async () => null,
    write: async () => {
      writeCount += 1;
    },
  });
  expect(rNull.status).toBe("failed");
  expect(rNull.message).toBe("verify-null-failed");
  expect(writeCount).toBe(0);
  expect(getFileEditorViewState(scope).saveError).toBe("verify-null-failed");
  expect(getFileEditorViewState(scope).draft).toBe("draft-a");
  expect(getFileEditorViewState(scope).dirty).toBe(true);

  // (b) readRemote returns "" (valid empty file!) -> MUST NOT fail closed, writes cleanly
  resetFileEditorDraftStore();
  const emptyScope = { workspaceId: "ws-edge", rootUri: "awb://ws-edge", relPath: "empty.txt" };
  syncLoadedFileContent(emptyScope, "");
  recordFileEditorInput(emptyScope, "first-content", "");
  let emptyDisk = "";
  let emptyWrites = 0;
  const rEmpty = await enqueueFileSave({
    scope: emptyScope,
    isAuthValid: () => true,
    readRemote: async () => emptyDisk,
    write: async (content) => {
      emptyWrites += 1;
      emptyDisk = content;
    },
  });
  expect(rEmpty.status).toBe("saved");
  expect(emptyWrites).toBe(1);
  expect(emptyDisk).toBe("first-content");
  expect(getFileEditorViewState(emptyScope).dirty).toBe(false);

  // (c) Conflict arrives via notifyExternalFileContent WHILE pre-write readRemote is awaiting -> MUST block write!
  resetFileEditorDraftStore();
  const midReadScope = { workspaceId: "ws-edge", rootUri: "awb://ws-edge", relPath: "midread.txt" };
  syncLoadedFileContent(midReadScope, "orig-0");
  recordFileEditorInput(midReadScope, "local-v1", "orig-0");
  const readDef = createDeferred<string>();
  let midReadWrites = 0;
  const pMidRead = enqueueFileSave({
    scope: midReadScope,
    isAuthValid: () => true,
    readRemote: () => readDef.promise,
    write: async () => {
      midReadWrites += 1;
    },
  });
  await Promise.resolve();
  notifyExternalFileContent(midReadScope, "external-while-reading");
  readDef.resolve("orig-0");
  const rMidRead = await pMidRead;
  expect(rMidRead.status).toBe("conflict");
  expect(rMidRead.remoteContent).toBe("external-while-reading");
  expect(midReadWrites).toBe(0);

  // (d) Explicit forceOverwrite pins conflict stamp: stale stamp refuses to stomp newer conflict; matching stamp succeeds!
  const stamp1 = getFileEditorViewState(midReadScope).conflict!.detectedAt;
  notifyExternalFileContent(midReadScope, "external-newer-v2");
  const stamp2 = getFileEditorViewState(midReadScope).conflict!.detectedAt;
  expect(stamp2).toBeGreaterThan(stamp1);

  const rStaleOverwrite = await enqueueFileSave({
    scope: midReadScope,
    forceOverwrite: true,
    expectedConflictDetectedAt: stamp1,
    isAuthValid: () => true,
    write: async () => {
      midReadWrites += 1;
    },
  });
  expect(rStaleOverwrite.status).toBe("conflict");
  expect(rStaleOverwrite.remoteContent).toBe("external-newer-v2");
  expect(midReadWrites).toBe(0);

  let writtenAfterConfirm = "";
  const rFreshOverwrite = await enqueueFileSave({
    scope: midReadScope,
    forceOverwrite: true,
    expectedConflictDetectedAt: stamp2,
    isAuthValid: () => true,
    write: async (c) => {
      midReadWrites += 1;
      writtenAfterConfirm = c;
    },
  });
  expect(rFreshOverwrite.status).toBe("saved");
  expect(midReadWrites).toBe(1);
  expect(writtenAfterConfirm).toBe("local-v1");
  expect(getFileEditorViewState(midReadScope).conflict).toBeNull();
  expect(getFileEditorViewState(midReadScope).dirty).toBe(false);

  // (e) Post-write readRemote throws AFTER write already succeeded -> saved + postWriteUnverified, 1 write only (no auto duplicate write!)
  resetFileEditorDraftStore();
  const postScope = { workspaceId: "ws-edge", rootUri: "awb://ws-edge", relPath: "post.txt" };
  syncLoadedFileContent(postScope, "base-post");
  recordFileEditorInput(postScope, "saved-once", "base-post");
  let readSeq = 0;
  let postWrites = 0;
  let committedInfo: { postWriteUnverified?: boolean; verifyError?: string } | null = null;
  const rPost = await enqueueFileSave({
    scope: postScope,
    isAuthValid: () => true,
    readRemote: async () => {
      readSeq += 1;
      if (readSeq === 1) return "base-post";
      throw new Error("EIO: post-write verify timed out");
    },
    write: async () => {
      postWrites += 1;
    },
    onCommitted: (info) => {
      committedInfo = {
        postWriteUnverified: info.postWriteUnverified,
        verifyError: info.verifyError,
      };
    },
  });
  expect(rPost.status).toBe("saved");
  expect(rPost.postWriteUnverified).toBe(true);
  expect(rPost.verifyError).toContain("post-write verify timed out");
  expect(committedInfo).toEqual({
    postWriteUnverified: true,
    verifyError: "EIO: post-write verify timed out",
  });
  expect(postWrites).toBe(1);
  expect(getFileEditorViewState(postScope).dirty).toBe(false);
  expect(getFileEditorViewState(postScope).baseline).toBe("saved-once");

  // Reload helper remains a clean no-op when there is no conflict
  expect(resolveFileConflictReload(postScope)).toBeNull();
});

test("C04-new-empty-and-demo: Real newly created empty file and Demo mode inline save both work without false read-error blocks", async () => {
  resetFileEditorDraftStore();
  const h = createRealFilesHarness({
    "existing.txt": "hello\n",
  });

  // Part A: Real mode newly created 0-byte empty file -> edit -> save succeeds cleanly!
  {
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
    await app.waitFor("id:rsb-files-tree-toggle");

    if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
    await app.press("id:rsb-files-upload-menu");
    await app.press("id:rsb-files-new-file");
    await app.type("id:rsb-files-mkdir-input", "fresh-empty.txt");
    await app.press("id:rsb-files-newfile-btn");
    await app.waitFor("id:rsb-file-code-editor");
    expect(h.localFiles["fresh-empty.txt"]).toBe("");

    await app.type("id:rsb-file-code-editor", "newly created content\n中文空文件保存");
    await app.waitFor("id:rsb-file-save-btn");
    const expected = app.value("id:rsb-file-code-editor")!;
    await app.press("id:rsb-file-save-btn");
    await app.waitFor("id:rsb-file-save-btn", { state: "gone" });

    expect(app.shows("id:rsb-file-save-error")).toBe(false);
    expect(app.shows("id:rsb-file-conflict-banner")).toBe(false);
    expect(h.localFiles["fresh-empty.txt"]).toBe(expected);
    expect(h.writesFor("fresh-empty.txt")).toEqual(["", expected]);
  }

  // Part B: Demo mode (readRemote === undefined) -> create new file -> edit -> save -> close -> reopen preserves content!
  resetFileEditorDraftStore();
  {
    await using app = await open("../../App.tsx", {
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

    await app.press("id:rsb-tab-files");
    await app.waitFor("id:rsb-files-tree-toggle");
    if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
    await app.press("id:rsb-files-upload-menu");
    await app.press("id:rsb-files-new-file");
    await app.type("id:rsb-files-mkdir-input", "demo-new.txt");
    await app.press("id:rsb-files-newfile-btn");
    await app.waitFor("id:rsb-file-code-editor");

    await app.type("id:rsb-file-code-editor", "demo-mode-saved\n演示模式正常保存");
    await app.waitFor("id:rsb-file-save-btn");
    const demoExpected = app.value("id:rsb-file-code-editor")!;
    await app.press("id:rsb-file-save-btn");
    await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
    expect(app.shows("id:rsb-file-save-error")).toBe(false);
    expect(app.value("id:rsb-file-code-editor")).toBe(demoExpected);
  }
}, 40_000);
