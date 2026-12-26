/**
 * [INPUT]:  `App.tsx`, `workspaceFsApi.ts` (`planWorkspaceBatchUpload`, `inspectUploadTargetPaths`),
 *           `FilesTab.tsx`, `SoloSidebarContent.tsx`, `workspaceActions.ts`, and controllable mock
 *           AWB/SSH RPC & `/fs/upload` endpoints.
 * [OUTPUT]: Permanent Batch 13 Final Closure (`C01` + `C02`) anti-overwrite edge regression suite:
 *           - Exact verbatim filename matching (leading/trailing spaces, Unicode, distinct names);
 *           - Shared parent-directory query deduplication & verified missing-subdir ancestor check;
 *           - First-upload fail-closed on AWB & mock SSH list errors, recovery, skip/confirm overwrite,
 *             and pre-flight workspace-switch isolation;
 *           - Right-sidebar retry & directory-import retry re-verification: partial success (never
 *             re-uploading succeeded items), list-error hold & recovery, explicit skip vs confirm
 *             overwrite, conflict-removed recovery, and auth-epoch invalidation stop.
 * [POS]:    Permanent Batch 13 Final Closure regression suite
 *           (`src/protocol/batch13FinalUploadGuard.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { expect, open, test } from "nsh/test";
import {
  inspectUploadTargetPaths,
  planWorkspaceBatchUpload,
} from "../transport/nodeM3/workspaceFsApi";
import { accountNamespace, scopedStorageKey } from "../state/persistence";
import { base64ToBytes } from "../utils/base64";
import type { WorkspaceFsEntry } from "../transport/types";

const CP_URL = "http://127.0.0.1:48323";
const NODE_URL = "http://127.0.0.1:48324";

function jsonResp(body: unknown, status = 200) {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function decodeMockReqBody(body: unknown): string {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  return "";
}

function makeCreds(userId = "u-b13f", username = "b13f-tester") {
  return {
    controlPlaneUrl: CP_URL,
    userId,
    username,
    displayName: "B13F Tester",
    nodeId: "node-b13f-1",
    nodeUrl: NODE_URL,
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3_600_000,
  };
}

const enc = (s: string) => new TextEncoder().encode(s);

test("C01+C02 unit: exact leading/trailing-space matching, shared single-query per parentDir, missing-subdir ancestor verification, and auth-epoch abort", async () => {
  const creds = makeCreds();

  // 1) planWorkspaceBatchUpload must preserve leading/trailing spaces verbatim (no .trim() collision leak)
  const plan = planWorkspaceBatchUpload(
    [
      { name: " 甲方.txt", bytes: enc("A") },
      { name: "甲方.txt", bytes: enc("B") },
      { name: "甲方.txt ", bytes: enc("C") },
    ],
    "docs",
    [" 甲方.txt"],
  );
  expect(plan.existingCollisions.map((c) => c.name)).toEqual([" 甲方.txt"]);
  expect(plan.accepted.map((a) => ({ name: a.cleanName, exists: a.existsInTarget }))).toEqual([
    { name: " 甲方.txt", exists: true },
    { name: "甲方.txt", exists: false },
    { name: "甲方.txt ", exists: false },
  ]);

  // 2) inspectUploadTargetPaths shares ONE query per unique parentDir
  const listCalls: string[] = [];
  const res1 = await inspectUploadTargetPaths({
    creds,
    rootUri: "awb://ws-a",
    items: [
      { relPath: "中文目录/说明.txt", id: 1 },
      { relPath: "中文目录/附录.txt", id: 2 },
      { relPath: "中文目录/ 前导空格.txt", id: 3 },
      { relPath: "sub/nested.txt", id: 4 },
    ],
    listDirFn: async (_c, _w, dir): Promise<WorkspaceFsEntry[]> => {
      listCalls.push(dir);
      if (dir === "中文目录") {
        return [
          { name: "说明.txt", path: "中文目录/说明.txt", type: "file", size: 5 },
          { name: " 前导空格.txt", path: "中文目录/ 前导空格.txt", type: "file", size: 5 },
        ];
      }
      return [];
    },
  });
  expect(listCalls).toEqual(["中文目录", "sub"]);
  expect(res1.aborted).toBe(false);
  expect(res1.collisions.map((c) => c.cleanRelPath)).toEqual([
    "中文目录/说明.txt",
    "中文目录/ 前导空格.txt",
  ]);
  expect(res1.ready.map((r) => r.cleanRelPath)).toEqual(["中文目录/附录.txt", "sub/nested.txt"]);
  expect(res1.unverified.length).toBe(0);

  // 3) allowMissingNestedDir verifies readable ancestor before treating fs_not_found subdir as absent
  const ancestorCalls: string[] = [];
  const resMissingOk = await inspectUploadTargetPaths({
    creds,
    rootUri: "awb://acc-review",
    items: [{ relPath: "中文目录/说明.txt" }],
    allowMissingNestedDir: true,
    listDirFn: async (_c, _w, dir): Promise<WorkspaceFsEntry[]> => {
      ancestorCalls.push(dir);
      if (dir === "中文目录") throw new Error("fs_not_found: path not found");
      return [{ name: "hello.txt", path: "hello.txt", type: "file", size: 10 }];
    },
  });
  expect(ancestorCalls).toEqual(["中文目录", ""]);
  expect(resMissingOk.ready.map((r) => r.cleanRelPath)).toEqual(["中文目录/说明.txt"]);
  expect(resMissingOk.unverified.length).toBe(0);

  // 4) If ancestor listing ALSO fails (or parent segment is a file), MUST fail closed!
  const resMissingBlocked = await inspectUploadTargetPaths({
    creds,
    rootUri: "awb://acc-review",
    items: [{ relPath: "中文目录/说明.txt" }],
    allowMissingNestedDir: true,
    listDirFn: async (_c, _w, dir): Promise<WorkspaceFsEntry[]> => {
      if (dir === "中文目录") throw new Error("fs_not_found: path not found");
      throw new Error("read unavailable");
    },
  });
  expect(resMissingBlocked.ready.length).toBe(0);
  expect(resMissingBlocked.unverified.length).toBe(1);
  expect(resMissingBlocked.unverified[0].error).toContain("read unavailable");

  const resParentIsFile = await inspectUploadTargetPaths({
    creds,
    rootUri: "awb://acc-review",
    items: [{ relPath: "中文目录/说明.txt" }],
    allowMissingNestedDir: true,
    listDirFn: async (_c, _w, dir): Promise<WorkspaceFsEntry[]> => {
      if (dir === "中文目录") throw new Error("fs_not_found: path not found");
      return [{ name: "中文目录", path: "中文目录", type: "file", size: 4 }];
    },
  });
  expect(resParentIsFile.ready.length).toBe(0);
  expect(resParentIsFile.unverified.length).toBe(1);

  // 5) Auth invalidation immediately aborts verification with 0 remaining queries
  let alive = true;
  const abortCalls: string[] = [];
  const resAborted = await inspectUploadTargetPaths({
    creds,
    rootUri: "awb://ws-a",
    items: [{ relPath: "a/1.txt" }, { relPath: "b/2.txt" }],
    shouldContinue: () => alive,
    listDirFn: async (_c, _w, dir): Promise<WorkspaceFsEntry[]> => {
      abortCalls.push(dir);
      alive = false;
      return [];
    },
  });
  expect(resAborted.aborted).toBe(true);
  expect(abortCalls).toEqual(["a"]);
  expect(resAborted.ready.length).toBe(0);
});

test("C01 UI (AWB & mock SSH): list-error aborts with 0 writes + recovery retry, leading-space skip vs explicit confirm overwrite, and pre-flight workspace-switch isolation", async () => {
  const creds = makeCreds("u-c01-ui", "c01-ui");
  const owner = accountNamespace(creds);
  const sshKey = scopedStorageKey("sshWorkspaces", owner)!;

  const awbDisk: Record<string, Map<string, string>> = {
    "ws-a": new Map<string, string>([
      [" 甲方.txt", "OTHER-SPACE"],
      ["甲方.txt", "OTHER-PLAIN"],
    ]),
    "ws-b": new Map<string, string>([["b-keep.txt", "KEEP-B"]]),
  };
  const sshDisk = new Map<string, string>([["/srv/review/远端.txt", "SSH-OTHER"]]);

  let awbListDelayMs = 0;
  let sshListError = false;
  const awbUploadCalls: Array<{ ws: string; path: string; body: string }> = [];
  const sshWriteCalls: Array<{ path: string; body: string }> = [];
  let slowListStarted = 0;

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
      [sshKey]: JSON.stringify([
        {
          id: "ws-ssh-c01",
          name: "ssh://dev-box/srv/review",
          kind: "ssh",
          rootUri: "ssh://dev-box/srv/review",
          updatedAt: Date.now(),
        },
      ]),
    },
    network: {
      [`GET ${CP_URL}/*`]: () => jsonResp({ spaces: [], items: [], messages: [] }),
      [`POST ${CP_URL}/*`]: () => jsonResp({ ok: true }),
      [`POST ${NODE_URL}/fs/upload*`]: (req) => {
        const u = new URL(req.url);
        const ws = u.searchParams.get("workspace") ?? "ws-a";
        const p = u.searchParams.get("path") ?? "";
        const bodyText = decodeMockReqBody(req.body);
        awbUploadCalls.push({ ws, path: p, body: bodyText });
        (awbDisk[ws] ??= new Map()).set(p, bodyText);
        return jsonResp({ ok: true, path: p });
      },
      [`POST ${NODE_URL}/rpc`]: (req) => {
        const body = JSON.parse(typeof req.body === "string" ? req.body : "{}") as {
          id: number;
          method: string;
          params?: Record<string, unknown>;
        };
        const { id, method, params = {} } = body;
        if (method === "workspace_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id,
            result: {
              workspaces: [
                { name: "ws-a", path: "awb://ws-a" },
                { name: "ws-b", path: "awb://ws-b" },
              ],
            },
          });
        }
        if (method === "ssh_project_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id,
            result: { projects: [{ host: "dev-box", dir: "/srv/review", name: "ssh://dev-box/srv/review" }] },
          });
        }
        if (method === "ssh_host_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id,
            result: { hosts: [{ id: "dev-box", host: "127.0.0.1", port: 22, user: "dev", auth: "key" }] },
          });
        }
        if (method === "fs_list") {
          const ws = String(params.workspace ?? "ws-a");
          const map = awbDisk[ws] ?? new Map<string, string>();
          const entries = [...map.entries()].map(([name, v]) => ({
            name,
            path: name,
            type: "file" as const,
            size: v.length,
          }));
          const delay = ws === "ws-a" ? awbListDelayMs : 0;
          if (delay > 0) slowListStarted += 1;
          const resp = jsonResp({ jsonrpc: "2.0", id, result: { entries } });
          return delay > 0 ? { ...resp, delay } : resp;
        }
        if (method === "ssh_fs_list") {
          if (sshListError) {
            return jsonResp({ jsonrpc: "2.0", id, error: { code: -32000, message: "ssh dir unavailable" } });
          }
          const dir = String(params.path ?? "/srv/review").replace(/\/+$/, "");
          const prefix = `${dir}/`;
          const entries = [...sshDisk.entries()]
            .filter(([k]) => k.startsWith(prefix))
            .map(([k, v]) => ({
              name: k.slice(prefix.length),
              path: k,
              type: "file" as const,
              size: v.length,
            }));
          return jsonResp({ jsonrpc: "2.0", id, result: { path: dir, entries } });
        }
        if (method === "ssh_fs_write_chunk") {
          const absPath = String(params.path ?? "");
          const text = new TextDecoder().decode(base64ToBytes(String(params.data_b64 ?? "")));
          sshWriteCalls.push({ path: absPath, body: text });
          sshDisk.set(absPath, text);
          return jsonResp({ jsonrpc: "2.0", id, result: { ok: true } });
        }
        return jsonResp({ jsonrpc: "2.0", id, result: {} });
      },
    },
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-甲方.txt");

  // 1) Leading-space collision skips ONLY " 甲方.txt" while uploading distinct "新文件.txt"
  app.onPick(() => [
    { name: " 甲方.txt", type: "text/plain", data: enc("LOCAL-SPACE-SKIP") },
    { name: "新文件.txt", type: "text/plain", data: enc("LOCAL-NEW") },
  ]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-overwrite-confirm");
  await app.press("id:confirm-dialog-cancel");
  await app.waitFor("id:rsb-file-新文件.txt");
  expect(awbDisk["ws-a"].get(" 甲方.txt")).toBe("OTHER-SPACE");
  expect(awbDisk["ws-a"].get("甲方.txt")).toBe("OTHER-PLAIN");
  expect(awbDisk["ws-a"].get("新文件.txt")).toBe("LOCAL-NEW");
  expect(awbUploadCalls.length).toBe(1);

  // 2) Explicit confirm overwrite on " 甲方.txt" writes strictly ONCE & leaves "甲方.txt" untouched
  app.onPick(() => [{ name: " 甲方.txt", type: "text/plain", data: enc("LOCAL-SPACE-CONFIRMED") }]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-overwrite-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitUntil(() => awbUploadCalls.length === 2, { timeout: 2000 });
  expect(awbDisk["ws-a"].get(" 甲方.txt")).toBe("LOCAL-SPACE-CONFIRMED");
  expect(awbDisk["ws-a"].get("甲方.txt")).toBe("OTHER-PLAIN");

  // 3) Pre-flight workspace switch during slow fs_list aborts cleanly (0 writes, 0 stray dialog)
  awbListDelayMs = 800;
  slowListStarted = 0;
  app.onPick(() => [{ name: "迟到检查.txt", type: "text/plain", data: enc("STALE-PREFLIGHT") }]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitUntil(() => slowListStarted >= 1, { timeout: 2000 });
  await app.press("id:solo-ws-ws-b");
  await app.waitFor("id:rsb-file-b-keep.txt");
  awbListDelayMs = 0;
  await app.wait(950);
  expect(app.shows("id:rsb-upload-overwrite-confirm")).toBe(false);
  expect(awbUploadCalls.length).toBe(2);
  expect(awbDisk["ws-a"].has("迟到检查.txt")).toBe(false);
  expect(awbDisk["ws-b"].has("迟到检查.txt")).toBe(false);

  // 4) Mock SSH list-error aborts with 0 writes, keeps retry batch with reason, and recovers cleanly
  await app.press("text:ssh://dev-box/srv/review");
  await app.waitFor("id:rsb-file-远端.txt");
  sshListError = true;
  app.onPick(() => [{ name: "远端.txt", type: "text/plain", data: enc("SSH-LOCAL-TRY") }]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-partial-error");
  expect(sshWriteCalls.length).toBe(0);
  expect(sshDisk.get("/srv/review/远端.txt")).toBe("SSH-OTHER");

  // Recover SSH listing -> click Retry -> detects existing 远端.txt -> Skip leaves SSH-OTHER intact!
  sshListError = false;
  await app.press("id:rsb-upload-retry-btn");
  await app.waitFor("id:rsb-upload-overwrite-confirm");
  await app.press("id:confirm-dialog-cancel");
  await app.wait(120);
  expect(sshWriteCalls.length).toBe(0);
  expect(sshDisk.get("/srv/review/远端.txt")).toBe("SSH-OTHER");
  expect(app.shows("id:rsb-upload-partial-error")).toBe(false);
}, 30_000);

test("C02 UI (Right Sidebar & Directory Import Retries): partial success, single-query parent check, list-error hold, skip vs explicit confirm overwrite, and conflict-cleared retry", async () => {
  const creds = makeCreds("u-c02-ui", "c02-ui");
  const serverWorkspaces: Array<{ name: string; path: string }> = [
    { name: "ws-a", path: "awb://ws-a" },
  ];
  const serverFiles: Record<string, Map<string, string>> = {
    "ws-a": new Map<string, string>(),
  };
  const uploadCalls: Array<{ ws: string; path: string; body: string }> = [];
  const listDirLog: Array<{ ws: string; dir: string }> = [];
  const failOnceKeys = new Set<string>();
  let failListDir: string | null = null;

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
      [`GET ${CP_URL}/*`]: () => jsonResp({ spaces: [], items: [], messages: [] }),
      [`POST ${CP_URL}/*`]: () => jsonResp({ ok: true }),
      [`POST ${NODE_URL}/fs/upload*`]: (req) => {
        const u = new URL(req.url);
        const ws = u.searchParams.get("workspace") ?? "ws-a";
        const p = u.searchParams.get("path") ?? "";
        const bodyText = decodeMockReqBody(req.body);
        uploadCalls.push({ ws, path: p, body: bodyText });
        const key = `${ws}:${p}`;
        if (failOnceKeys.has(key)) {
          failOnceKeys.delete(key);
          return jsonResp({ error: "injected transient 500" }, 500);
        }
        (serverFiles[ws] ??= new Map()).set(p, bodyText);
        return jsonResp({ ok: true, workspace: ws, path: p });
      },
      [`POST ${NODE_URL}/rpc`]: (req) => {
        const body = JSON.parse(typeof req.body === "string" ? req.body : "{}") as {
          id: number;
          method: string;
          params?: Record<string, unknown>;
        };
        const { id, method, params = {} } = body;
        if (method === "workspace_list") {
          return jsonResp({ jsonrpc: "2.0", id, result: { workspaces: serverWorkspaces } });
        }
        if (method === "workspace_create") {
          const name = String(params.name ?? "").trim();
          if (!serverWorkspaces.some((w) => w.name === name)) {
            serverWorkspaces.push({ name, path: `awb://${name}` });
            serverFiles[name] = new Map();
          }
          return jsonResp({ jsonrpc: "2.0", id, result: { id: name, name } });
        }
        if (method === "ssh_project_list" || method === "ssh_host_list") {
          return jsonResp({ jsonrpc: "2.0", id, result: { projects: [], hosts: [] } });
        }
        if (method === "fs_list") {
          const ws = String(params.workspace ?? "ws-a");
          const dir = String(params.path ?? "");
          listDirLog.push({ ws, dir });
          if (failListDir !== null && dir === failListDir) {
            return jsonResp({ jsonrpc: "2.0", id, error: { code: -32000, message: "dir list EIO" } });
          }
          const map = serverFiles[ws] ?? new Map<string, string>();
          const prefix = dir ? `${dir}/` : "";
          const entries: Array<{ name: string; path: string; type: "file" | "dir"; size: number }> = [];
          const seen = new Set<string>();
          for (const [k, v] of map.entries()) {
            if (!k.startsWith(prefix)) continue;
            const rest = k.slice(prefix.length);
            const slash = rest.indexOf("/");
            if (slash > 0) {
              const d = rest.slice(0, slash);
              if (!seen.has(`d:${d}`)) {
                seen.add(`d:${d}`);
                entries.push({ name: d, path: prefix + d, type: "dir", size: 0 });
              }
            } else if (rest && !seen.has(`f:${rest}`)) {
              seen.add(`f:${rest}`);
              entries.push({ name: rest, path: prefix + rest, type: "file", size: v.length });
            }
          }
          return jsonResp({ jsonrpc: "2.0", id, result: { entries } });
        }
        return jsonResp({ jsonrpc: "2.0", id, result: {} });
      },
    },
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-files-tree-toggle");

  // --- PART A: Right-Sidebar Retry ---
  // 1) Partial failure: ok.txt succeeds; fail1.txt & fail2.txt fail once
  failOnceKeys.add("ws-a:fail1.txt");
  failOnceKeys.add("ws-a:fail2.txt");
  app.onPick(() => [
    { name: "ok.txt", type: "text/plain", data: enc("OK-ORIG") },
    { name: "fail1.txt", type: "text/plain", data: enc("LOCAL-F1") },
    { name: "fail2.txt", type: "text/plain", data: enc("LOCAL-F2") },
  ]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-partial-error");
  expect(serverFiles["ws-a"].get("ok.txt")).toBe("OK-ORIG");
  expect(uploadCalls.length).toBe(3);

  // 2) External creates fail1.txt AND fs_list temporarily fails -> retry issues 0 writes & keeps batch
  serverFiles["ws-a"].set("fail1.txt", "EXT-F1");
  failListDir = "";
  await app.press("id:rsb-upload-retry-btn");
  await app.wait(150);
  expect(uploadCalls.length).toBe(3);
  expect(serverFiles["ws-a"].get("fail1.txt")).toBe("EXT-F1");
  expect(app.shows("id:rsb-upload-partial-error")).toBe(true);

  // 3) Recover fs_list -> retry pops confirm for fail1.txt -> Skip uploads ONLY fail2.txt (never re-uploads ok.txt!)
  failListDir = null;
  await app.press("id:rsb-upload-retry-btn");
  await app.waitFor("id:rsb-upload-overwrite-confirm");
  await app.press("id:confirm-dialog-cancel");
  await app.waitFor("id:rsb-file-fail2.txt");
  expect(uploadCalls.length).toBe(4);
  expect(uploadCalls[3]).toEqual({ ws: "ws-a", path: "fail2.txt", body: "LOCAL-F2" });
  expect(serverFiles["ws-a"].get("fail1.txt")).toBe("EXT-F1");
  expect(uploadCalls.filter((c) => c.path === "ok.txt").length).toBe(1);

  // 4) Explicit confirm overwrite on retry writes strictly ONCE; conflict-removed retry succeeds without dialog
  failOnceKeys.add("ws-a:ov.txt");
  app.onPick(() => [{ name: "ov.txt", type: "text/plain", data: enc("LOCAL-OV") }]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-retry-btn");
  serverFiles["ws-a"].set("ov.txt", "EXT-OV");
  await app.press("id:rsb-upload-retry-btn");
  await app.waitFor("id:rsb-upload-overwrite-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitUntil(() => serverFiles["ws-a"].get("ov.txt") === "LOCAL-OV", { timeout: 2000 });
  expect(uploadCalls.filter((c) => c.path === "ov.txt").length).toBe(2); // 1 failed + 1 confirmed overwrite

  failOnceKeys.add("ws-a:vanish.txt");
  app.onPick(() => [{ name: "vanish.txt", type: "text/plain", data: enc("LOCAL-VANISH") }]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-retry-btn");
  serverFiles["ws-a"].set("vanish.txt", "TEMP-EXT");
  serverFiles["ws-a"].delete("vanish.txt"); // Conflict disappears before retry!
  await app.press("id:rsb-upload-retry-btn");
  await app.waitUntil(() => serverFiles["ws-a"].get("vanish.txt") === "LOCAL-VANISH", { timeout: 2000 });
  expect(app.shows("id:rsb-upload-overwrite-confirm")).toBe(false);

  // --- PART B: Directory-Import Retry ---
  // 5) Partial failure across 2 files in same subdir '中文目录' + 1 file in 'sub'
  failOnceKeys.add("proj-c02:中文目录/说明.txt");
  failOnceKeys.add("proj-c02:中文目录/附录.txt");
  failOnceKeys.add("proj-c02:sub/nested.txt");
  await app.host.send("test:setFolderPicker", [
    { relativePath: "proj-c02/hello.txt", data: Array.from(enc("HELLO-OK")) },
    { relativePath: "proj-c02/中文目录/说明.txt", data: Array.from(enc("LOCAL-ZH-1")) },
    { relativePath: "proj-c02/中文目录/附录.txt", data: Array.from(enc("LOCAL-ZH-2")) },
    { relativePath: "proj-c02/sub/nested.txt", data: Array.from(enc("LOCAL-SUB")) },
  ]);
  await app.press("id:solo-projects-add-btn");
  await app.waitFor("id:solo-open-folder-btn");
  await app.press("id:solo-open-folder-btn");
  await app.waitFor("id:solo-folder-import-retry-bar");
  expect(serverFiles["proj-c02"].get("hello.txt")).toBe("HELLO-OK");

  // External creates 中文目录/说明.txt -> retry queries '中文目录' ONCE, opens confirm, Skip uploads ONLY 附录.txt + sub/nested.txt
  serverFiles["proj-c02"].set("中文目录/说明.txt", "EXT-ZH-KEEP");
  const listBeforeDirRetry = listDirLog.length;
  const uploadsBeforeDirRetry = uploadCalls.length;
  await app.press("id:solo-folder-import-retry-btn");
  await app.waitFor("id:solo-folder-import-overwrite-confirm");
  const dirQueries = listDirLog
    .slice(listBeforeDirRetry)
    .filter((l) => l.ws === "proj-c02")
    .map((l) => l.dir);
  expect(dirQueries.filter((d) => d === "中文目录").length).toBe(1); // Shared single query!
  expect(dirQueries.filter((d) => d === "sub").length).toBe(1);
  expect(uploadCalls.length).toBe(uploadsBeforeDirRetry); // 0 writes while confirm dialog open!

  await app.press("id:confirm-dialog-cancel");
  await app.waitUntil(() => serverFiles["proj-c02"].get("sub/nested.txt") === "LOCAL-SUB", { timeout: 2000 });
  const addedUploads = uploadCalls.slice(uploadsBeforeDirRetry);
  expect(addedUploads.map((c) => c.path)).toEqual(["中文目录/附录.txt", "sub/nested.txt"]);
  expect(serverFiles["proj-c02"].get("中文目录/说明.txt")).toBe("EXT-ZH-KEEP");
  expect(uploadCalls.filter((c) => c.ws === "proj-c02" && c.path === "hello.txt").length).toBe(1); // Never re-uploaded!
  expect(app.shows("id:solo-folder-import-retry-bar")).toBe(false);

  // 6) Directory-import retry with list error -> holds entry with 0 writes; recover + confirm overwrite -> writes once
  failOnceKeys.add("proj-c02-2:sub/ov2.txt");
  await app.host.send("test:setFolderPicker", [
    { relativePath: "proj-c02/sub/ov2.txt", data: Array.from(enc("LOCAL-OV2")) },
  ]);
  await app.press("id:solo-projects-add-btn");
  await app.waitFor("id:solo-open-folder-btn");
  await app.press("id:solo-open-folder-btn");
  await app.waitFor("id:solo-folder-import-retry-bar");
  serverFiles["proj-c02-2"].set("sub/ov2.txt", "EXT-OV2");

  failListDir = "sub";
  const uploadsBeforeBlocked = uploadCalls.length;
  await app.press("id:solo-folder-import-retry-btn");
  await app.wait(150);
  expect(uploadCalls.length).toBe(uploadsBeforeBlocked);
  expect(serverFiles["proj-c02-2"].get("sub/ov2.txt")).toBe("EXT-OV2");
  expect(app.shows("id:solo-folder-import-retry-bar")).toBe(true);

  failListDir = null;
  await app.press("id:solo-folder-import-retry-btn");
  await app.waitFor("id:solo-folder-import-overwrite-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.waitUntil(() => serverFiles["proj-c02-2"].get("sub/ov2.txt") === "LOCAL-OV2", { timeout: 2000 });
  expect(uploadCalls.length).toBe(uploadsBeforeBlocked + 1);
  expect(app.shows("id:solo-folder-import-retry-bar")).toBe(false);
}, 35_000);
