/**
 * INPUT:  NSH test runner (`open`, `expect`, `test`), `App.tsx`, `fileEditorDraftStore`,
 *         `authLifecycle` (`signOut`), and `persistence`.
 * OUTPUT: Permanent Batch 12 Supplemental regression suite covering F01–F08:
 *         - F01: normal save, close/reopen exact match, save button disappears, failure -> retry
 *         - F02: typing v2 during slow v1 save preserves v2 + dirty, second save writes v2
 *         - F03/F04: cross-workspace isolation (`local -> SSH`, `SSH -> local`, same-filename `shared.txt`)
 *         - F05: slow save failure on A after switching to B never pollutes B; A error+draft retryable; stale failure cannot overwrite newer save
 *         - F06: same-path close/reopen, tab switch, detach/merge, and strictly serialized same-file write order
 *         - F07: sign-out/re-login (`authEpoch`), same-name workspace (`rootUri`), delete during slow save, and explicit rename-while-saving policy
 *         - F08: undo back to original baseline during slow save + external remote change conflict detection (pre-write, mid-flight, reload vs force overwrite)
 * POS:    Permanent protocol & UI regression suite (`src/protocol/batch12SlowSaveLifecycle.test.ts`).
 */
import { expect, open, test } from "nsh/test";
import {
  discardFileEditorDraft,
  enqueueFileSave,
  getFileEditorViewState,
  normalizeFileLineEndings,
  recordFileEditorInput,
  renameFileEditorScope,
  resetFileEditorDraftStore,
  serializeFileContentForBaseline,
  syncLoadedFileContent,
} from "../state/fileEditorDraftStore";
import { accountNamespace, scopedStorageKey } from "../state/persistence";

const CP_URL = "http://127.0.0.1:48231";
const NODE_URL = "http://127.0.0.1:48232";
const SLOW_DELAY_MS = 1200;

function jsonResp(body: unknown, status = 200) {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface WriteRecord {
  seq: number;
  method: "fs_write" | "ssh_fs_write";
  target: string;
  content: string;
  delayMs: number;
  error: string | null;
  startedAt: number;
}

interface HarnessOptions {
  localFiles?: Record<string, string>;
  sshFiles?: Record<string, string>;
  localWorkspaceName?: string;
  sshWorkspaceName?: string;
  sshDir?: string;
  writeDelayMs?: number;
  userId?: string;
  username?: string;
}

function createDualWorkspaceHarness(opts: HarnessOptions = {}) {
  const localWsName = opts.localWorkspaceName ?? "default";
  const sshWsName = opts.sshWorkspaceName ?? "dev-box-remote";
  const sshDir = opts.sshDir ?? "/srv/d17-remote";
  const userId = opts.userId ?? "u-b12-supp";
  const username = opts.username ?? "supp-tester";

  const localFiles: Record<string, string> = {
    ...(opts.localFiles ?? { "alpha.txt": "[LOCAL-ORIG-A]\nline-2\n" }),
  };
  const sshFiles: Record<string, string> = {
    ...(opts.sshFiles ?? { [`${sshDir}/beta.txt`]: "[SSH-ORIG-B]\nremote-2\n" }),
  };

  let activeAccountTag = "acct1";
  const acct2Files: Record<string, string> = {
    "doc.txt": "[F07-ACCT2-CLEAN]\n",
  };
  let writeDelayMs = opts.writeDelayMs ?? 0;
  let failNextWriteMessage: string | null = null;
  let mutateLocalAfterWriteReceive: { path: string; content: string } | null = null;
  const writeLog: WriteRecord[] = [];
  const rpcLog: Array<{ method: string; params: Record<string, unknown> }> = [];

  const creds = {
    controlPlaneUrl: CP_URL,
    userId,
    username,
    displayName: `User ${username}`,
    nodeId: "node-local-1",
    nodeUrl: NODE_URL,
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  const owner = accountNamespace(creds);
  const sshWsKey = scopedStorageKey("sshWorkspaces", owner)!;

  const storage: Record<string, string> = {
    "beatrice.awb.cpUrl": CP_URL,
    "beatrice.awb.credentials": JSON.stringify(creds),
      [scopedStorageKey("rsbOpenTabs", owner)!]: JSON.stringify(["terminal", "diff", "files", "savepoints", "webview", "subagents", "tasks", "sidechat"]),
    [sshWsKey]: JSON.stringify([
      {
        id: "ws-ssh-devbox",
        name: sshWsName,
        kind: "ssh",
        rootUri: `ssh://dev-box${sshDir}`,
        sshHost: "dev-box",
        sshDir,
        updatedAt: Date.now(),
      },
    ]),
  };

  const network = {
    [`POST ${CP_URL}/auth/login`]: (req: { body?: string | null }) => {
      const body = JSON.parse(req.body ?? "{}") as { username?: string };
      if (body.username === "acct2") {
        activeAccountTag = "acct2";
        return jsonResp({
          result: {
            user: { id: "u-acct-2", username: "acct2", display_name: "Account Two" },
            node: { id: "node-local-1", url: NODE_URL },
            node_token: "tok-acct2",
            node_token_expires_at: Date.now() + 3_600_000,
          },
        });
      }
      activeAccountTag = "acct1";
      return jsonResp({
        result: {
          user: { id: userId, username, display_name: `User ${username}` },
          node: { id: "node-local-1", url: NODE_URL },
          node_token: `tok-${userId}`,
          node_token_expires_at: Date.now() + 3_600_000,
        },
      });
    },
    [`POST ${CP_URL}/auth/node-token`]: () =>
      activeAccountTag === "acct2"
        ? jsonResp({
            user_id: "u-acct-2",
            username: "acct2",
            display_name: "Account Two",
            node_id: "node-local-1",
            node_url: NODE_URL,
            node_access_token: "tok-acct2",
            node_expires_at: Date.now() + 3_600_000,
          })
        : jsonResp({
            user_id: userId,
            username,
            display_name: `User ${username}`,
            node_id: "node-local-1",
            node_url: NODE_URL,
            node_access_token: `tok-${userId}`,
            node_expires_at: Date.now() + 3_600_000,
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
            workspaces: [{ name: localWsName, path: `awb://${localWsName}`, is_default: true }],
          },
        });
      }
      if (method === "ssh_project_list") {
        return jsonResp({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            projects: [{ host: "dev-box", dir: sshDir, name: sshWsName }],
          },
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
      if (method === "ssh_list_hosts") {
        return jsonResp({
          jsonrpc: "2.0",
          id: body.id,
          result: { hosts: [{ name: "dev-box", host: "10.0.0.8", user: "dev" }] },
        });
      }
      if (method === "fs_list") {
        const filesMap = activeAccountTag === "acct2" ? acct2Files : localFiles;
        return jsonResp({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            entries: Object.entries(filesMap).map(([name, text]) => ({
              name,
              path: name,
              type: "file",
              size: new TextEncoder().encode(text).byteLength,
            })),
          },
        });
      }
      if (method === "fs_read") {
        const filesMap = activeAccountTag === "acct2" ? acct2Files : localFiles;
        const p = String(params.path ?? "");
        const content = filesMap[p] ?? "";
        return jsonResp({
          jsonrpc: "2.0",
          id: body.id,
          result: { path: p, content, size: new TextEncoder().encode(content).byteLength },
        });
      }
      if (method === "fs_write") {
        const p = String(params.path ?? "");
        const content = String(params.content ?? "");
        const delay = writeDelayMs;
        const errMsg = failNextWriteMessage;
        failNextWriteMessage = null;
        writeLog.push({
          seq: writeLog.length + 1,
          method: "fs_write",
          target: p,
          content,
          delayMs: delay,
          error: errMsg,
          startedAt: Date.now(),
        });
        if (errMsg) {
          const resp = jsonResp({ jsonrpc: "2.0", id: body.id, error: { code: -32001, message: errMsg } });
          return delay > 0 ? { ...resp, delay } : resp;
        }
        localFiles[p] = content;
        if (mutateLocalAfterWriteReceive && mutateLocalAfterWriteReceive.path === p) {
          localFiles[p] = mutateLocalAfterWriteReceive.content;
          mutateLocalAfterWriteReceive = null;
        }
        const resp = jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
        return delay > 0 ? { ...resp, delay } : resp;
      }
      if (method === "fs_rename") {
        const fromPath = String(params.from_path ?? "");
        const toPath = String(params.to_path ?? "");
        if (fromPath in localFiles) {
          localFiles[toPath] = localFiles[fromPath];
          delete localFiles[fromPath];
        }
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
      }
      if (method === "fs_delete") {
        const p = String(params.path ?? "");
        delete localFiles[p];
        return jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
      }
      if (method === "ssh_fs_list") {
        const prefix = `${sshDir}/`;
        return jsonResp({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            entries: Object.entries(sshFiles)
              .filter(([full]) => full.startsWith(prefix))
              .map(([full, text]) => {
                const name = full.slice(prefix.length);
                return {
                  name,
                  path: name,
                  type: "file",
                  size: new TextEncoder().encode(text).byteLength,
                };
              }),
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
        const content = String(params.content ?? "");
        const delay = writeDelayMs;
        const errMsg = failNextWriteMessage;
        failNextWriteMessage = null;
        writeLog.push({
          seq: writeLog.length + 1,
          method: "ssh_fs_write",
          target: full,
          content,
          delayMs: delay,
          error: errMsg,
          startedAt: Date.now(),
        });
        if (errMsg) {
          const resp = jsonResp({ jsonrpc: "2.0", id: body.id, error: { code: -32001, message: errMsg } });
          return delay > 0 ? { ...resp, delay } : resp;
        }
        sshFiles[full] = content;
        const resp = jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
        return delay > 0 ? { ...resp, delay } : resp;
      }
      return jsonResp({ jsonrpc: "2.0", id: body.id, result: {} });
    },
  };

  return {
    localFiles,
    sshFiles,
    rpcLog,
    writeLog,
    storage,
    network,
    setWriteDelayMs: (ms: number) => {
      writeDelayMs = ms;
    },
    setFailNextWrite: (msg: string | null) => {
      failNextWriteMessage = msg;
    },
    setMutateLocalAfterWriteReceive: (next: { path: string; content: string } | null) => {
      mutateLocalAfterWriteReceive = next;
    },
  };
}

test("F01+F02: normal save/close/reopen exact match + typing v2 during slow v1 save preserves v2 and writes v1 then v2", async () => {
  resetFileEditorDraftStore();
  const h = createDualWorkspaceHarness({
    localFiles: { "f01-f02.txt": "[F01-ORIG]\n第二行中文\n" },
    writeDelayMs: 0,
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
  await app.waitFor("id:rsb-file-f01-f02.txt");
  await app.press("id:rsb-file-f01-f02.txt");
  await app.waitFor("id:rsb-file-code-editor");

  // F01: normal save -> close -> reopen exact match
  await app.type("id:rsb-file-code-editor", "[F01-SAVED]");
  await app.waitFor("id:rsb-file-save-btn");
  const f01Expected = app.value("id:rsb-file-code-editor")!;
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.localFiles["f01-f02.txt"]).toBe(f01Expected);

  await app.press("id:rsb-file-close-btn");
  await app.waitFor("id:rsb-file-preview", { state: "gone" });
  await app.press("id:rsb-file-f01-f02.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe(f01Expected);
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);

  // F02: submit v1 (slow), type v2 before reply, wait for v1 reply, assert v2 kept & dirty, save v2, reopen -> v2
  h.setWriteDelayMs(SLOW_DELAY_MS);
  await app.type("id:rsb-file-code-editor", "[F02-V1]");
  await app.waitFor("id:rsb-file-save-btn");
  const v1Text = app.value("id:rsb-file-code-editor")!;
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 2, { timeout: 2000 });
  expect(h.writeLog[1].method).toBe("fs_write");
  expect(h.writeLog[1].content).toBe(v1Text);

  await app.type("id:rsb-file-code-editor", "[F02-V2]");
  const v2Text = app.value("id:rsb-file-code-editor")!;
  expect(v2Text).toContain("[F02-V2]");
  expect(v2Text).not.toBe(v1Text);

  // Wait for slow v1 reply -> disk has v1, UI preserves v2 & remains dirty!
  await app.wait(SLOW_DELAY_MS + 350);
  expect(h.localFiles["f01-f02.txt"]).toBe(v1Text);
  expect(app.value("id:rsb-file-code-editor")).toBe(v2Text);
  expect(app.shows("id:rsb-file-save-btn")).toBe(true);
  expect(app.enabled("id:rsb-file-save-btn")).toBe(true);

  // Second save writes v2 -> clean -> close & reopen verifies v2
  h.setWriteDelayMs(0);
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.localFiles["f01-f02.txt"]).toBe(v2Text);

  await app.press("id:rsb-file-close-btn");
  await app.waitFor("id:rsb-file-preview", { state: "gone" });
  await app.press("id:rsb-file-f01-f02.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe(v2Text);

  console.log(
    "F01_F02=" +
      JSON.stringify({
        f01Expected,
        v1Write: h.writeLog[1].content,
        v2FinalDisk: h.localFiles["f01-f02.txt"],
        reopened: app.value("id:rsb-file-code-editor"),
      }),
  );
}, 30_000);

test("F03+F04: reverse switch (SSH -> local) AND local -> SSH with colliding same-filename shared.txt stay 100% isolated", async () => {
  resetFileEditorDraftStore();
  const h = createDualWorkspaceHarness({
    localFiles: { "shared.txt": "[LOCAL-SHARED-ORIG]\nlocal-body\n" },
    sshFiles: { "/srv/d17-remote/shared.txt": "[SSH-SHARED-ORIG]\nssh-body\n" },
    writeDelayMs: SLOW_DELAY_MS,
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
  await app.waitFor("id:right-sidebar-files");

  // Part 1: Reverse direction (SSH -> local) on identical filename `shared.txt`!
  await app.press("text:dev-box-remote");
  await app.waitFor("id:rsb-file-shared.txt");
  await app.press("id:rsb-file-shared.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe("[SSH-SHARED-ORIG]\nssh-body\n");

  await app.type("id:rsb-file-code-editor", "[SSH-MARKER-A]");
  await app.waitFor("id:rsb-file-save-btn");
  const sshSubmitted = app.value("id:rsb-file-code-editor")!;
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 1, { timeout: 2000 });
  expect(h.writeLog[0].method).toBe("ssh_fs_write");

  // Switch back to local workspace `default` (rendered as "对话" in zh-CN) and open local `shared.txt` BEFORE SSH write finishes
  await app.press("id:solo-ws-default");
  await app.waitFor("id:rsb-file-shared.txt");
  await app.press("id:rsb-file-shared.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe("[LOCAL-SHARED-ORIG]\nlocal-body\n");
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);

  // Wait for SSH's late response while local `shared.txt` is open!
  await app.wait(SLOW_DELAY_MS + 350);
  expect(h.sshFiles["/srv/d17-remote/shared.txt"]).toBe(sshSubmitted);
  expect(app.value("id:rsb-file-code-editor")).toBe("[LOCAL-SHARED-ORIG]\nlocal-body\n");
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);
  expect(app.shows("id:rsb-file-save-error")).toBe(false);

  // Edit & save local `shared.txt` -> must contain ONLY local original + local edit, ZERO SSH markers!
  h.setWriteDelayMs(0);
  await app.type("id:rsb-file-code-editor", "[LOCAL-EDIT-B]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  const localAfter = h.localFiles["shared.txt"];
  expect(localAfter).toContain("[LOCAL-SHARED-ORIG]");
  expect(localAfter).toContain("[LOCAL-EDIT-B]");
  expect(localAfter.includes("[SSH-MARKER-A]")).toBe(false);
  expect(localAfter.includes("[SSH-SHARED-ORIG]")).toBe(false);

  // Part 2: Forward direction (local -> SSH) on the SAME filename `shared.txt`!
  h.setWriteDelayMs(SLOW_DELAY_MS);
  await app.type("id:rsb-file-code-editor", "[LOCAL-SLOW-A2]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 3, { timeout: 2000 });
  expect(h.writeLog[2].method).toBe("fs_write");

  await app.press("text:dev-box-remote");
  await app.waitFor("id:rsb-file-shared.txt");
  await app.press("id:rsb-file-shared.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe(sshSubmitted);

  await app.wait(SLOW_DELAY_MS + 350);
  expect(app.value("id:rsb-file-code-editor")).toBe(sshSubmitted);
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);

  h.setWriteDelayMs(0);
  await app.type("id:rsb-file-code-editor", "[SSH-EDIT-B2]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  const sshAfter = h.sshFiles["/srv/d17-remote/shared.txt"];
  expect(sshAfter).toContain("[SSH-SHARED-ORIG]");
  expect(sshAfter).toContain("[SSH-EDIT-B2]");
  expect(sshAfter.includes("[LOCAL-SLOW-A2]")).toBe(false);
  expect(sshAfter.includes("[LOCAL-SHARED-ORIG]")).toBe(false);

  await app.press("id:rsb-file-close-btn");
  await app.waitFor("id:rsb-file-preview", { state: "gone" });
  await app.press("id:rsb-file-shared.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe(sshAfter);

  console.log("F03_F04=" + JSON.stringify({ localAfter, sshAfter }));
}, 30_000);

test("F05: delayed save failure on A while editing B never leaks error onto B; switching back to A shows error & retries cleanly", async () => {
  resetFileEditorDraftStore();
  const h = createDualWorkspaceHarness({
    localFiles: { "a-fail.txt": "[F05-A-ORIG]\n" },
    sshFiles: { "/srv/d17-remote/b-clean.txt": "[F05-B-ORIG]\n" },
    writeDelayMs: SLOW_DELAY_MS,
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
  await app.waitFor("id:rsb-file-a-fail.txt");
  await app.press("id:rsb-file-a-fail.txt");
  await app.waitFor("id:rsb-file-code-editor");

  h.setFailNextWrite("EIO: F05 delayed fault on A");
  await app.type("id:rsb-file-code-editor", "[F05-A-DRAFT]");
  await app.waitFor("id:rsb-file-save-btn");
  const aDraft = app.value("id:rsb-file-code-editor")!;
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 1, { timeout: 2000 });

  // Switch to B and edit B while A's failing write is still in flight
  await app.press("text:dev-box-remote");
  await app.waitFor("id:rsb-file-b-clean.txt");
  await app.press("id:rsb-file-b-clean.txt");
  await app.waitFor("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "[F05-B-EDIT]");
  const bDraft = app.value("id:rsb-file-code-editor")!;

  // Wait for A's delayed write failure while viewing B!
  await app.wait(SLOW_DELAY_MS + 350);

  // B must show ZERO error banner and keep B's edit untouched
  expect(app.shows("id:rsb-file-save-error")).toBe(false);
  expect(app.texts().some((t) => t.includes("F05 delayed fault on A"))).toBe(false);
  expect(app.value("id:rsb-file-code-editor")).toBe(bDraft);

  // Save B cleanly
  h.setWriteDelayMs(0);
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.sshFiles["/srv/d17-remote/b-clean.txt"]).toBe(bDraft);

  // Switch back to A -> A MUST show its persistent error AND preserve A's draft for retry!
  await app.press("id:solo-ws-default");
  await app.waitFor("id:rsb-file-a-fail.txt");
  await app.press("id:rsb-file-a-fail.txt");
  await app.waitFor("id:rsb-file-save-error");
  expect(app.texts().some((t) => t.includes("EIO: F05 delayed fault on A"))).toBe(true);
  expect(app.value("id:rsb-file-code-editor")).toBe(aDraft);
  expect(app.shows("id:rsb-file-save-btn")).toBe(true);

  // Retry A -> succeeds, error clears, disk matches aDraft!
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(app.shows("id:rsb-file-save-error")).toBe(false);
  expect(h.localFiles["a-fail.txt"]).toBe(aDraft);

  // Coordinator-level check: an older failure settling before/against a queued newer save never overwrites newer state
  resetFileEditorDraftStore();
  const scope = { workspaceId: "ws-f05", rootUri: "awb://ws-f05", relPath: "order.txt" };
  syncLoadedFileContent(scope, "v0");
  recordFileEditorInput(scope, "v1", "v0");
  const w1 = createDeferred<void>();
  const w2 = createDeferred<void>();
  const writeOrder: string[] = [];
  const p1 = enqueueFileSave({
    scope,
    isAuthValid: () => true,
    write: (content) => {
      writeOrder.push(`w1:${content}`);
      return w1.promise;
    },
  });
  await Promise.resolve();
  recordFileEditorInput(scope, "v2", "v0");
  const p2 = enqueueFileSave({
    scope,
    isAuthValid: () => true,
    write: (content) => {
      writeOrder.push(`w2:${content}`);
      return w2.promise;
    },
  });
  expect(writeOrder).toEqual(["w1:v1"]);
  w1.reject(new Error("old-w1-failure"));
  await p1;
  await Promise.resolve();
  expect(writeOrder).toEqual(["w1:v1", "w2:v2"]);
  w2.resolve();
  const r2 = await p2;
  expect(r2.status).toBe("saved");
  const st = getFileEditorViewState(scope);
  expect(st.saveError).toBeNull();
  expect(st.dirty).toBe(false);
  expect(st.baseline).toBe("v2");
}, 30_000);

test("F06: same-path close/reopen, tab switch, detach/merge, and queued writes stay strictly ordered without clobbering newer instance", async () => {
  resetFileEditorDraftStore();
  const h = createDualWorkspaceHarness({
    localFiles: { "f06-reopen.txt": "[F06-ORIG]\n" },
    writeDelayMs: SLOW_DELAY_MS,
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
  await app.waitFor("id:rsb-file-f06-reopen.txt");
  await app.press("id:rsb-file-f06-reopen.txt");
  await app.waitFor("id:rsb-file-code-editor");

  // Part A: Start slow save v1 -> switch tab away & back -> detach Files window -> type v2 -> merge back -> v1 finishes -> save v2
  await app.type("id:rsb-file-code-editor", "[F06-V1]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 1, { timeout: 2000 });

  await app.press("id:rsb-tab-diff");
  await app.waitFor("id:rsb-body-host-diff");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-code-editor");

  await app.rightClick("id:rsb-tab-files");
  await app.chooseMenuItem("在独立窗口中打开");
  await app.waitFor("id:sidebar-tab-window-layout");
  expect(app.windowIds()).toContain("right-sidebar-tab-window");
  const detachedEditor = "id:sidebar-tab-window-layout >> id:rsb-file-code-editor";
  await app.waitFor(detachedEditor);
  await app.type(detachedEditor, "[F06-V2-DETACHED]");
  const v2Detached = app.value(detachedEditor)!;
  expect(v2Detached).toContain("[F06-V2-DETACHED]");

  await app.press("id:sidebar-tab-window-merge-back");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe(v2Detached);

  await app.wait(SLOW_DELAY_MS + 350);
  expect(app.value("id:rsb-file-code-editor")).toBe(v2Detached);
  expect(app.shows("id:rsb-file-save-btn")).toBe(true);

  h.setWriteDelayMs(0);
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.localFiles["f06-reopen.txt"]).toBe(v2Detached);

  // Part B: Close & reopen during slow failing save, edit v3, click Save BEFORE slow save finishes -> strictly serialized!
  // Hold write #3 long enough (6000ms) for slower Windows native UI close+confirm+reopen+type (~2.3s), and explicitly assert
  // BOTH that Save #4 was clicked BEFORE write #3 settled AND that write #4 genuinely waited behind write #3.
  const F06_REOPEN_HOLD_MS = 6000;
  h.setWriteDelayMs(F06_REOPEN_HOLD_MS);
  h.setFailNextWrite("stale closed-instance failure");
  await app.type("id:rsb-file-code-editor", "[F06-SLOW-OLD]");
  await app.waitFor("id:rsb-file-save-btn");
  const slowOld = app.value("id:rsb-file-code-editor")!;
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 3, { timeout: 2000 });
  const write3StartedAt = h.writeLog[2].startedAt;
  expect(h.writeLog[2].content).toBe(slowOld);

  // Close preview (confirm discard) and immediately reopen same path while write #3 is still in flight!
  await app.press("id:rsb-file-close-btn");
  await app.waitFor("id:confirm-dialog-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitFor("id:rsb-file-preview", { state: "gone" });

  h.setWriteDelayMs(0);
  await app.press("id:rsb-file-f06-reopen.txt");
  await app.waitFor("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "[F06-REOPEN-V3]");
  await app.waitFor("id:rsb-file-save-btn");
  const reopenV3 = app.value("id:rsb-file-code-editor")!;
  const beforeSave4ClickAt = Date.now();
  const elapsedBeforeSave4Ms = beforeSave4ClickAt - write3StartedAt;
  expect(elapsedBeforeSave4Ms).toBeLessThan(F06_REOPEN_HOLD_MS - 400);
  await app.press("id:rsb-file-save-btn");

  // Save #4 for reopened instance MUST wait behind in-flight write #3 (serialized per path!)
  await app.wait(120);
  const elapsedAfterSave4Ms = Date.now() - write3StartedAt;
  expect(elapsedAfterSave4Ms).toBeLessThan(F06_REOPEN_HOLD_MS - 150);
  expect(h.writeLog.length).toBe(3);

  // Once write #3 settles with its stale failure, write #4 immediately runs next, succeeds, and NO stale error appears!
  await app.waitFor("id:rsb-file-save-btn", { state: "gone", timeout: F06_REOPEN_HOLD_MS + 4000 });
  expect(h.writeLog.length).toBe(4);
  const write3To4GapMs = h.writeLog[3].startedAt - write3StartedAt;
  const waitedAfterClickMs = h.writeLog[3].startedAt - beforeSave4ClickAt;
  console.log(
    "F06_TIMING=" +
      JSON.stringify({
        holdMs: F06_REOPEN_HOLD_MS,
        elapsedBeforeSave4Ms,
        elapsedAfterSave4Ms,
        write3To4GapMs,
        waitedAfterClickMs,
        writeCountAfterClick: 3,
        finalWriteCount: h.writeLog.length,
      }),
  );
  expect(h.writeLog[3].content).toBe(reopenV3);
  expect(write3To4GapMs).toBeGreaterThanOrEqual(F06_REOPEN_HOLD_MS - 150);
  expect(waitedAfterClickMs).toBeGreaterThanOrEqual(200);
  expect(app.shows("id:rsb-file-save-error")).toBe(false);
  expect(h.localFiles["f06-reopen.txt"]).toBe(reopenV3);
  expect(app.value("id:rsb-file-code-editor")).toBe(reopenV3);

  // Part C: Coordinator-level controllable Promise proof (zero wall-clock dependence!)
  // Hold write #1 open indefinitely -> close -> reopen -> submit write #2 -> prove 0 premature write #2 -> release #1 failure -> #2 runs & succeeds cleanly.
  resetFileEditorDraftStore();
  const cScope = { workspaceId: "ws-f06-ctrl", rootUri: "awb://ws-f06-ctrl", relPath: "reopen.txt" };
  syncLoadedFileContent(cScope, "orig-0");
  recordFileEditorInput(cScope, "v1-closed-instance", "orig-0");
  const w1Def = createDeferred<void>();
  const w2Def = createDeferred<void>();
  const events: string[] = [];
  let diskVal = "orig-0";

  const p1 = enqueueFileSave({
    scope: cScope,
    isAuthValid: () => true,
    readRemote: async () => diskVal,
    write: async (content) => {
      events.push(`start:1:${content}`);
      await w1Def.promise;
      diskVal = content;
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(events).toEqual(["start:1:v1-closed-instance"]);

  // Close & reopen while write #1 is STILL held open
  discardFileEditorDraft(cScope);
  syncLoadedFileContent(cScope, diskVal);
  recordFileEditorInput(cScope, "v2-reopened-instance", diskVal);

  const p2 = enqueueFileSave({
    scope: cScope,
    isAuthValid: () => true,
    readRemote: async () => diskVal,
    write: async (content) => {
      events.push(`start:2:${content}`);
      await w2Def.promise;
      diskVal = content;
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  // Before releasing write #1, write #2 MUST NOT start!
  expect(events).toEqual(["start:1:v1-closed-instance"]);

  w1Def.reject(new Error("stale closed-instance failure"));
  const r1 = await p1;
  expect(r1.status).toBe("failed");
  await Promise.resolve();
  await Promise.resolve();
  // Reopened instance sees ZERO stale error and write #2 begins only after #1 settled
  expect(getFileEditorViewState(cScope).saveError).toBeNull();
  expect(events).toEqual(["start:1:v1-closed-instance", "start:2:v2-reopened-instance"]);

  w2Def.resolve();
  const r2 = await p2;
  expect(r2.status).toBe("saved");
  expect(diskVal).toBe("v2-reopened-instance");
  expect(getFileEditorViewState(cScope).saveError).toBeNull();
  expect(getFileEditorViewState(cScope).dirty).toBe(false);
}, 45_000);

test("F07: sign-out/re-login, same-name workspace (different rootUri), delete during slow save, and explicit rename-while-saving policy", async () => {
  resetFileEditorDraftStore();
  const h = createDualWorkspaceHarness({
    localWorkspaceName: "same-name",
    sshWorkspaceName: "same-name",
    sshDir: "/srv/same-name",
    localFiles: {
      "rename-me.txt": "[F07-RENAME-ORIG]\n",
      "delete-me.txt": "[F07-DELETE-ORIG]\n",
      "doc.txt": "[F07-LOCAL-SAMENAME]\n",
    },
    sshFiles: {
      "/srv/same-name/doc.txt": "[F07-SSH-SAMENAME]\n",
    },
    writeDelayMs: SLOW_DELAY_MS,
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
  await app.waitFor("id:rsb-file-rename-me.txt");

  // Part A: Explicit rename-while-saving policy
  await app.press("id:rsb-file-rename-me.txt");
  await app.waitFor("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "[F07-REN-EDIT]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 1, { timeout: 2000 });

  await app.press("id:rsb-file-rename-btn");
  await app.waitFor("id:rsb-file-rename-input");
  await app.clear("id:rsb-file-rename-input");
  await app.type("id:rsb-file-rename-input", "renamed-ok.txt");
  await app.press("id:rsb-file-rename-submit");
  await app.wait(100);
  // Rename MUST be blocked while saving: fs_rename NOT called, file remains `rename-me.txt`
  expect(h.rpcLog.some((r) => r.method === "fs_rename")).toBe(false);
  expect("rename-me.txt" in h.localFiles).toBe(true);

  // Wait for save to finish -> now rename succeeds cleanly!
  await app.waitFor("id:rsb-file-save-btn", { state: "gone", timeout: 4000 });
  await app.press("id:rsb-file-rename-btn");
  await app.waitFor("id:rsb-file-rename-input");
  await app.clear("id:rsb-file-rename-input");
  await app.type("id:rsb-file-rename-input", "renamed-ok.txt");
  await app.press("id:rsb-file-rename-submit");
  await app.waitUntil(() => h.rpcLog.some((r) => r.method === "fs_rename"), { timeout: 3000 });
  expect("renamed-ok.txt" in h.localFiles).toBe(true);

  // Part B: Delete during slow failing save -> late response MUST NOT resurrect draft/error!
  h.setFailNextWrite("ENOENT: deleted during slow save");
  await app.press("id:rsb-file-close-btn");
  await app.waitFor("id:rsb-file-delete-me.txt");
  await app.press("id:rsb-file-delete-me.txt");
  await app.waitFor("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "[F07-DEL-EDIT]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 2, { timeout: 2000 });

  await app.press("id:rsb-file-delete-btn");
  await app.waitFor("id:confirm-dialog-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitFor("id:rsb-file-preview", { state: "gone" });
  expect("delete-me.txt" in h.localFiles).toBe(false);

  // Wait past slow response arrival -> zero resurrected draft or error!
  await app.wait(SLOW_DELAY_MS + 350);
  expect(app.shows("id:rsb-file-preview")).toBe(false);
  const deletedScope = { workspaceId: "same-name", rootUri: "awb://same-name", relPath: "delete-me.txt" };
  expect(getFileEditorViewState(deletedScope).saveError).toBeNull();
  expect(getFileEditorViewState(deletedScope).dirty).toBe(false);

  // Part C: Same-name workspace isolation (`awb://same-name` vs `ssh://dev-box/srv/same-name`) + Sign-out (`authEpoch`) invalidation!
  h.setFailNextWrite("stale-account1-error");
  await app.press("id:rsb-file-doc.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe("[F07-LOCAL-SAMENAME]\n");
  await app.type("id:rsb-file-code-editor", "[F07-ACCT1-EDIT]");
  await app.waitFor("id:rsb-file-save-btn");
  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 3, { timeout: 2000 });

  const sshSameNameScope = {
    workspaceId: "ws-ssh-devbox",
    rootUri: "ssh://dev-box/srv/same-name",
    relPath: "doc.txt",
  };
  expect(getFileEditorViewState(sshSameNameScope).saving).toBe(false);
  expect(getFileEditorViewState(sshSameNameScope).dirty).toBe(false);

  // Sign out Account 1 via REAL UI while write #3 is still pending, then sign in as Account 2 on the SAME workspace name + filename `doc.txt`!
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-general");
  await app.waitFor("id:settings-logout-btn");
  await app.press("id:settings-logout-btn");
  await app.waitFor("id:login-view");

  // Sign in as Account 2 before/across Account 1's delayed reply
  await app.clear("id:login-username");
  await app.type("id:login-username", "acct2");
  await app.clear("id:login-password");
  await app.type("id:login-password", "pass2");
  await app.press("id:login-submit-btn");
  await app.waitFor("id:solo-workspace");

  // Wait past Account 1's slow save error arrival -> Account 2 must see ZERO Account 1 draft or error!
  await app.wait(SLOW_DELAY_MS + 350);
  if (!app.shows("id:rsb-tab-files")) {
    await app.press("id:rsb-add-tab-btn");
    await app.waitFor("id:rsb-add-tab-item-files");
    await app.press("id:rsb-add-tab-item-files");
  }
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-doc.txt");
  await app.press("id:rsb-file-doc.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe("[F07-ACCT2-CLEAN]\n");
  expect(app.shows("id:rsb-file-save-error")).toBe(false);
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);
  expect(app.texts().some((t) => t.includes("stale-account1-error"))).toBe(false);

  // Defensive unit checks:
  // 1) Account reset invalidates in-flight SUCCESS callback so it never resurrects a record
  resetFileEditorDraftStore();
  const acctResetScope = { workspaceId: "same-name", rootUri: "awb://same-name", relPath: "doc.txt" };
  syncLoadedFileContent(acctResetScope, "v0");
  recordFileEditorInput(acctResetScope, "v1-acct1", "v0");
  const wAcct = createDeferred<void>();
  const acctSave = enqueueFileSave({
    scope: acctResetScope,
    isAuthValid: () => true,
    write: () => wAcct.promise,
  });
  await Promise.resolve();
  resetFileEditorDraftStore();
  wAcct.resolve();
  const acctRes = await acctSave;
  expect(acctRes.status).toBe("stale");
  expect(getFileEditorViewState(acctResetScope).hasRecord).toBe(false);

  // 2) Programmatic rename invalidates stale `fromPath` in-flight callback
  resetFileEditorDraftStore();
  const fromScope = { workspaceId: "ws-ren", rootUri: "awb://ws-ren", relPath: "old.txt" };
  const toScope = { workspaceId: "ws-ren", rootUri: "awb://ws-ren", relPath: "new.txt" };
  syncLoadedFileContent(fromScope, "orig");
  recordFileEditorInput(fromScope, "edited", "orig");
  const wDef = createDeferred<void>();
  const staleSave = enqueueFileSave({
    scope: fromScope,
    isAuthValid: () => true,
    write: () => wDef.promise,
  });
  await Promise.resolve();
  renameFileEditorScope(fromScope, "new.txt");
  wDef.resolve();
  const staleRes = await staleSave;
  expect(staleRes.status).toBe("stale");
  expect(getFileEditorViewState(fromScope).hasRecord).toBe(false);
  expect(getFileEditorViewState(toScope).draft).toBe("edited");
}, 45_000);

test("F08: undo back to original baseline during slow save stays dirty & writes v0; external remote changes surface conflict banner without silent overwrite", async () => {
  resetFileEditorDraftStore();
  expect(normalizeFileLineEndings("a\r\nb\r\n")).toBe("a\nb\n");
  expect(serializeFileContentForBaseline("a\r\nb\r\n", "a\nc\n")).toBe("a\r\nc\r\n");
  expect(serializeFileContentForBaseline("a\nb\n", "a\nc\n")).toBe("a\nc\n");

  const h = createDualWorkspaceHarness({
    localFiles: {
      "undo.txt": "undo-origin-v0",
      "conflict.txt": "ext-origin-v0\n",
    },
    writeDelayMs: SLOW_DELAY_MS,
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
  await app.waitFor("id:rsb-file-undo.txt");

  // Part A: Undo back to exact original baseline `v0` while `v1` save is in-flight!
  await app.press("id:rsb-file-undo.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe("undo-origin-v0");

  await app.type("id:rsb-file-code-editor", "V1-");
  await app.waitFor("id:rsb-file-save-btn");
  expect(app.value("id:rsb-file-code-editor")).toBe("V1-undo-origin-v0");

  await app.press("id:rsb-file-save-btn");
  await app.waitUntil(() => h.writeLog.length === 1, { timeout: 2000 });
  expect(h.writeLog[0].content).toBe("V1-undo-origin-v0");

  // Revert editor back to exact original `undo-origin-v0` BEFORE v1 reply returns!
  await app.clear("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "undo-origin-v0");
  expect(app.value("id:rsb-file-code-editor")).toBe("undo-origin-v0");

  // Wait for v1 reply -> disk has `V1-undo-origin-v0`, editor MUST keep `undo-origin-v0` AND stay dirty!
  await app.wait(SLOW_DELAY_MS + 350);
  expect(h.localFiles["undo.txt"]).toBe("V1-undo-origin-v0");
  expect(app.value("id:rsb-file-code-editor")).toBe("undo-origin-v0");
  expect(app.shows("id:rsb-file-save-btn")).toBe(true);
  expect(app.enabled("id:rsb-file-save-btn")).toBe(true);

  // Clicking Save again commits the reverted `undo-origin-v0` back to disk!
  h.setWriteDelayMs(0);
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.localFiles["undo.txt"]).toBe("undo-origin-v0");

  // Part B: External remote modification BEFORE save -> conflict banner, remote untouched, Reload adopts remote!
  await app.press("id:rsb-file-close-btn");
  await app.waitFor("id:rsb-file-conflict.txt");
  await app.press("id:rsb-file-conflict.txt");
  await app.waitFor("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "[USER-DRAFT-1]");
  const userDraft1 = app.value("id:rsb-file-code-editor")!;
  h.localFiles["conflict.txt"] = "external-agent-update-v2\n";

  const writesBeforeConflict = h.writeLog.length;
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-conflict-banner");
  // Pre-write check MUST abort fs_write, protect external content, and preserve user draft!
  expect(h.writeLog.length).toBe(writesBeforeConflict);
  expect(h.localFiles["conflict.txt"]).toBe("external-agent-update-v2\n");
  expect(app.value("id:rsb-file-code-editor")).toBe(userDraft1);

  await app.press("id:rsb-file-conflict-reload-btn");
  await app.waitFor("id:rsb-file-conflict-banner", { state: "gone" });
  expect(app.value("id:rsb-file-code-editor")).toBe("external-agent-update-v2\n");
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);

  // Part C: External remote modification DURING slow save before reply returns -> conflict detected, Force Overwrite succeeds!
  h.setWriteDelayMs(SLOW_DELAY_MS);
  h.setMutateLocalAfterWriteReceive({
    path: "conflict.txt",
    content: "external-mid-flight-writer-v9\n",
  });
  await app.type("id:rsb-file-code-editor", "[USER-MID-FLIGHT]");
  const userMid = app.value("id:rsb-file-code-editor")!;
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-conflict-banner", { timeout: 4000 });
  expect(app.value("id:rsb-file-code-editor")).toBe(userMid);
  expect(h.localFiles["conflict.txt"]).toBe("external-mid-flight-writer-v9\n");

  h.setWriteDelayMs(0);
  await app.press("id:rsb-file-conflict-overwrite-btn");
  await app.waitFor("id:rsb-file-conflict-banner", { state: "gone" });
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(h.localFiles["conflict.txt"]).toBe(userMid);
}, 35_000);
