/**
 * [INPUT]:  `App.tsx`, `workspaceFsApi.ts` (`uploadWorkspaceFile`, `planWorkspaceBatchUpload`,
 *           `normalizePickedFolderEntries`, `importDirectoryIntoNewWorkspace`, `importFilesIntoNewWorkspace`,
 *           `assertSafeUploadFileName`, `assertSafeUploadRelPath`), `TerminalTab.tsx`, and controllable
 *           local network/picker mocks (`app.onPick`).
 * [OUTPUT]: Permanent Batch 13 Supplemental regression suite covering:
 *           - `I01`: Lossless Unicode/punctuation/space filenames across AWB & mock SSH, strict path
 *             rejection, same-batch collision blocking, existing-target confirm/skip, partial-failure
 *             retry (strictly failed items only), and mid-upload workspace-switch ownership isolation;
 *           - `I02`: Real D-03 `"打开文件夹"` UI entry (`Picker.pickFolder`) importing `acc-review`
 *             (`hello.txt`, `sub/nested.txt`, `中文目录/说明.txt`, `a/config.json`, `b/config.json`),
 *             duplicate workspace naming, single-file failure retry, cold restart readback, plus
 *             preserving ZIP archive extraction & ordinary attachment naming;
 *           - `I03`: Real D-04 create simulated SSH project from empty SSH list, browse directory,
 *             verify `seed.txt` in file tree, refresh, switch to AWB and return;
 *           - `I04`: Light/Dark Demo terminal welcome header uses default foreground (no yellow ANSI
 *             `\x1b[33m`) while preserving real PTY ANSI output unmodified.
 * [POS]:    Permanent Batch 13 Supplemental protocol & UI regression suite
 *           (`src/protocol/batch13SupplementalF01.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { expect, open, test } from "nsh/test";
import {
  assertSafeUploadFileName,
  assertSafeUploadRelPath,
  importDirectoryIntoNewWorkspace,
  importFilesIntoNewWorkspace,
  planWorkspaceBatchUpload,
  uploadWorkspaceFile,
} from "../transport/nodeM3/workspaceFsApi";
import { formatDemoTerminalWelcomeBanner } from "../features/right-sidebar/TerminalTab";
import { openNodeTermSession } from "../transport/nodeClient";
import {
  setBeatriceSocketOpenerForTesting,
  type OpenBeatriceSocketOptions,
} from "../transport/wsAdapter";
import { accountNamespace, scopedStorageKey } from "../state/persistence";
import { base64ToBytes } from "../utils/base64";

const CP_URL = "http://127.0.0.1:48313";
const NODE_URL = "http://127.0.0.1:48314";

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

function makeCreds(userId = "u-b13s", username = "b13s-tester") {
  return {
    controlPlaneUrl: CP_URL,
    userId,
    username,
    displayName: "B13S Tester",
    nodeId: "node-b13s-1",
    nodeUrl: NODE_URL,
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3_600_000,
  };
}

test("I01 (unit & wire): lossless Unicode/punctuation filenames on AWB & SSH, strict path rejection, batch collisions, and preserved ZIP/attachment conventions", async () => {
  const creds = makeCreds();
  const specialNames = [
    "甲方.txt",
    "乙方.txt",
    "abc.txt",
    "方案（终版）、说明【一】.md",
    "my report - 2026_v1.txt",
    "日本語テスト.txt",
    "한글_파일.txt",
    "café-résumé.txt",
  ];

  // 1) Strict filename & path rejection (never lossily mangles invalid/unsafe inputs)
  for (const bad of ["", "   ", ".", "..", "a/b.txt", "a\\b.txt", "bad\x00name.txt", "a".repeat(256)]) {
    expect(() => assertSafeUploadFileName(bad)).toThrow();
  }
  for (const badRel of ["/etc/passwd", "../escape.txt", "a/../../b.txt", "C:/Windows/win.ini", "a\\b", "a//b.txt", "a/./b.txt"]) {
    expect(() => assertSafeUploadRelPath(badRel, false)).toThrow();
  }
  expect(assertSafeUploadRelPath("中文目录/子目录", true)).toBe("中文目录/子目录");
  expect(assertSafeUploadRelPath("", true)).toBe("");

  // 2) Same-batch duplicate collision & existing-target detection
  const plan = planWorkspaceBatchUpload(
    [
      { name: "甲方.txt", bytes: new Uint8Array([1]) },
      { name: "甲方.txt", bytes: new Uint8Array([2]) },
      { name: "乙方.txt", bytes: new Uint8Array([3]) },
      { name: "../bad.txt", bytes: new Uint8Array([4]) },
    ],
    "docs",
    ["乙方.txt"],
  );
  expect(plan.accepted.map((a) => a.targetRelPath)).toEqual(["docs/甲方.txt", "docs/乙方.txt"]);
  expect(plan.batchCollisions.map((c) => c.targetRelPath)).toEqual(["docs/甲方.txt"]);
  expect(plan.existingCollisions.map((c) => c.targetRelPath)).toEqual(["docs/乙方.txt"]);
  expect(plan.invalid.map((b) => b.name)).toEqual(["../bad.txt"]);

  // 3) Lossless AWB + mock SSH exactName upload for all 8 Unicode/punctuation/space filenames
  const origFetch = globalThis.fetch;
  try {
    for (const scheme of ["awb", "ssh"] as const) {
      const stored = new Map<string, string>();
      const paths: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const u = new URL(input instanceof Request ? input.url : String(input));
        if (u.pathname === "/fs/upload") {
          const p = u.searchParams.get("path")!;
          paths.push(p);
          stored.set(p, new TextDecoder().decode(init?.body as Uint8Array));
          return new Response("{}", { status: 200 });
        }
        if (u.pathname === "/rpc") {
          const body = JSON.parse(String(init?.body));
          if (body.method === "ssh_fs_write_chunk") {
            const p = String(body.params.path);
            paths.push(p);
            stored.set(p, new TextDecoder().decode(base64ToBytes(String(body.params.data_b64))));
            return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { ok: true } }), { status: 200 });
          }
          if (body.method === "fs_extract_archive") {
            return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { files_extracted: 2 } }), { status: 200 });
          }
        }
        throw new Error(`Unexpected request ${u.pathname}`);
      }) as typeof fetch;

      const root = scheme === "awb" ? "awb://review" : "ssh://dev-box/srv/review";
      const prefix = scheme === "awb" ? "docs/" : "/srv/review/docs/";
      for (let i = 0; i < specialNames.length; i += 1) {
        const marker = `CONTENT-${scheme}-${i}-${specialNames[i]}`;
        await uploadWorkspaceFile(
          creds,
          root,
          specialNames[i],
          new TextEncoder().encode(marker),
          "text/plain",
          undefined,
          { targetDir: "docs", exactName: true },
        );
      }
      expect(paths).toEqual(specialNames.map((n) => `${prefix}${n}`));
      expect(stored.size).toBe(specialNames.length);
      for (let i = 0; i < specialNames.length; i += 1) {
        expect(stored.get(`${prefix}${specialNames[i]}`)).toBe(`CONTENT-${scheme}-${i}-${specialNames[i]}`);
      }
      // Reject absolute targetDir
      await expect(
        uploadWorkspaceFile(creds, root, "ok.txt", new Uint8Array([1]), "text/plain", undefined, {
          targetDir: "/etc",
          exactName: true,
        }),
      ).rejects.toThrow();
    }

    // 4) Ordinary composer attachment & ZIP archive extraction conventions stay intact
    const attachPaths: string[] = [];
    const extracted: Array<{ path: string; dest: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = new URL(input instanceof Request ? input.url : String(input));
      if (u.pathname === "/fs/upload") {
        attachPaths.push(u.searchParams.get("path")!);
        return new Response("{}", { status: 200 });
      }
      if (u.pathname === "/rpc") {
        const body = JSON.parse(String(init?.body));
        if (body.method === "fs_extract_archive") {
          extracted.push({ path: body.params.path, dest: body.params.dest_prefix });
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { files_extracted: 3 } }), { status: 200 });
        }
      }
      throw new Error(`Unexpected ${u.pathname}`);
    }) as typeof fetch;

    const att = await uploadWorkspaceFile(creds, "awb://demo", "甲方报告.txt", new Uint8Array([65]), "text/plain");
    expect(/^uploads\/\d+-甲方报告\.txt$/.test(att.remotePath)).toBe(true);
    const zipRes = await importFilesIntoNewWorkspace(
      creds,
      "zip-pack",
      [{ name: "bundle.zip", bytes: new Uint8Array([80, 75, 5, 6]), mimeType: "application/zip" }],
      async () => {},
    );
    expect(zipRes.extractedCount).toBe(3);
    expect(extracted.length).toBe(1);
    expect(/^uploads\/\d+-bundle\.zip$/.test(extracted[0].path)).toBe(true);
    expect(extracted[0].dest).toBe("");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("I01 (FilesTab UI): Chinese batch upload, existing-file skip vs confirm overwrite, partial failure retry (failed only), and mid-upload workspace switch isolation", async () => {
  const creds = makeCreds("u-i01-ui", "i01-ui");
  const diskByWs: Record<string, Map<string, string>> = {
    "ws-a": new Map<string, string>(),
    "ws-b": new Map<string, string>([["b-only.txt", "KEEP-B"]]),
  };
  const uploadCalls: Array<{ ws: string; path: string; body: string }> = [];
  let failOncePath: string | null = null;
  let slowDelayMs = 0;
  let slowUploadStarted = 0;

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
        const delay = slowDelayMs;
        if (delay > 0) {
          slowUploadStarted += 1;
        }
        uploadCalls.push({ ws, path: p, body: bodyText });
        if (failOncePath && p === failOncePath) {
          failOncePath = null;
          return jsonResp({ error: "transient EIO on target" }, 500);
        }
        (diskByWs[ws] ??= new Map()).set(p, bodyText);
        const resp = jsonResp({ ok: true, path: p });
        return delay > 0 ? { ...resp, delay } : resp;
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
        if (method === "ssh_project_list" || method === "ssh_host_list") {
          return jsonResp({ jsonrpc: "2.0", id, result: { projects: [], hosts: [] } });
        }
        if (method === "fs_list") {
          const ws = String(params.workspace ?? "ws-a");
          const dir = String(params.path ?? "");
          const map = diskByWs[ws] ?? new Map<string, string>();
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
        if (method === "fs_read") {
          const ws = String(params.workspace ?? "ws-a");
          const p = String(params.path ?? "");
          const content = diskByWs[ws]?.get(p) ?? "";
          return jsonResp({ jsonrpc: "2.0", id, result: { content, path: p } });
        }
        return jsonResp({ jsonrpc: "2.0", id, result: {} });
      },
    },
  });

  await app.waitFor("id:solo-workspace");
  await app.waitFor("id:rsb-tab-files");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-files-tree-toggle");

  const enc = (s: string) => new TextEncoder().encode(s);

  // 1) Upload 3 distinct Chinese/ASCII files in ws-a
  app.onPick(() => [
    { name: "甲方.txt", type: "text/plain", data: enc("BODY-JIA-V1") },
    { name: "乙方.txt", type: "text/plain", data: enc("BODY-YI-V1") },
    { name: "abc.txt", type: "text/plain", data: enc("BODY-ABC-V1") },
  ]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-file-甲方.txt");
  expect(diskByWs["ws-a"].get("甲方.txt")).toBe("BODY-JIA-V1");
  expect(diskByWs["ws-a"].get("乙方.txt")).toBe("BODY-YI-V1");
  expect(diskByWs["ws-a"].get("abc.txt")).toBe("BODY-ABC-V1");
  expect(uploadCalls.length).toBe(3);

  // 2) Upload existing 甲方.txt + new 丁方.txt -> confirm dialog -> Skip existing (0 overwrite on 甲方.txt!)
  app.onPick(() => [
    { name: "甲方.txt", type: "text/plain", data: enc("SHOULD-NOT-OVERWRITE") },
    { name: "丁方.txt", type: "text/plain", data: enc("BODY-DING-V1") },
  ]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-overwrite-confirm");
  await app.press("id:confirm-dialog-cancel");
  await app.waitFor("id:rsb-file-丁方.txt");
  expect(diskByWs["ws-a"].get("甲方.txt")).toBe("BODY-JIA-V1");
  expect(diskByWs["ws-a"].get("丁方.txt")).toBe("BODY-DING-V1");
  expect(uploadCalls.length).toBe(4); // ONLY 丁方.txt uploaded; 甲方.txt was skipped!

  // 3) Upload existing 甲方.txt again -> explicitly Confirm overwrite -> overwrites once
  app.onPick(() => [{ name: "甲方.txt", type: "text/plain", data: enc("BODY-JIA-V2-CONFIRMED") }]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-overwrite-confirm");
  await app.press("id:confirm-dialog-confirm");
  await app.wait(120);
  expect(diskByWs["ws-a"].get("甲方.txt")).toBe("BODY-JIA-V2-CONFIRMED");
  expect(uploadCalls.length).toBe(5);

  // 4) Partial failure: 戊方.txt succeeds, 己方.txt fails once -> Retry retries ONLY 己方.txt
  failOncePath = "己方.txt";
  app.onPick(() => [
    { name: "戊方.txt", type: "text/plain", data: enc("BODY-WU") },
    { name: "己方.txt", type: "text/plain", data: enc("BODY-JI") },
  ]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitFor("id:rsb-upload-partial-error");
  expect(diskByWs["ws-a"].get("戊方.txt")).toBe("BODY-WU");
  expect(diskByWs["ws-a"].has("己方.txt")).toBe(false);
  const callsBeforeRetry = uploadCalls.length;
  await app.press("id:rsb-upload-retry-btn");
  await app.waitFor("id:rsb-file-己方.txt");
  expect(uploadCalls.length).toBe(callsBeforeRetry + 1); // Strictly 1 retry call!
  expect(uploadCalls[uploadCalls.length - 1].path).toBe("己方.txt");
  expect(diskByWs["ws-a"].get("己方.txt")).toBe("BODY-JI");
  expect(app.shows("id:rsb-upload-partial-error")).toBe(false);

  // 5) Mid-upload workspace switch: start slow upload in ws-a, switch to ws-b while 慢传一.txt is
  //    in-flight & BEFORE 慢传二.txt is even sent -> both files go strictly to ws-a, 0 writes to ws-b,
  //    and ws-b keeps its own b-only.txt file list!
  slowDelayMs = 900;
  slowUploadStarted = 0;
  app.onPick(() => [
    { name: "慢传一.txt", type: "text/plain", data: enc("SLOW-A-1") },
    { name: "慢传二.txt", type: "text/plain", data: enc("SLOW-A-2") },
  ]);
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  await app.waitUntil(() => slowUploadStarted >= 1, { timeout: 2000 });
  // Switch away to ws-b BEFORE 慢传一.txt finishes and BEFORE 慢传二.txt is even sent!
  expect(diskByWs["ws-a"].has("慢传二.txt")).toBe(false);
  await app.press("id:solo-ws-ws-b");
  await app.waitFor("id:rsb-file-b-only.txt");
  // Wait for 慢传一.txt response (900ms) -> 慢传二.txt request (while ws-b is active!) -> completion
  slowDelayMs = 0;
  await app.waitUntil(() => diskByWs["ws-a"].has("慢传二.txt"), { timeout: 4000 });
  await app.wait(120);
  expect(diskByWs["ws-b"].has("慢传一.txt")).toBe(false);
  expect(diskByWs["ws-b"].has("慢传二.txt")).toBe(false);
  expect(diskByWs["ws-a"].get("慢传一.txt")).toBe("SLOW-A-1");
  expect(diskByWs["ws-a"].get("慢传二.txt")).toBe("SLOW-A-2");
  expect(app.shows("id:rsb-file-b-only.txt")).toBe(true);
  expect(app.shows("id:rsb-file-慢传一.txt")).toBe(false);
}, 30_000);

test("I02 (D-03): real '打开文件夹' UI entry imports acc-review preserving hierarchy, handles duplicate name + single-file retry + cold restart readback", async () => {
  const creds = makeCreds("u-i02-d03", "i02-d03");
  const serverWorkspaces: Array<{ name: string; path: string }> = [
    { name: "default", path: "awb://default" },
  ];
  const serverFiles: Record<string, Map<string, string>> = {
    default: new Map(),
  };
  const uploadRequests: Array<{ workspace: string; path: string }> = [];
  let failOnceKey: string | null = null;

  const makeNetwork = () => ({
    [`GET ${CP_URL}/*`]: () => jsonResp({ spaces: [], items: [], messages: [] }),
    [`POST ${CP_URL}/*`]: () => jsonResp({ ok: true }),
    [`POST ${NODE_URL}/fs/upload*`]: (req: { url: string; body?: string | Uint8Array | null }) => {
      const u = new URL(req.url);
      const ws = u.searchParams.get("workspace") ?? "";
      const p = u.searchParams.get("path") ?? "";
      const text = decodeMockReqBody(req.body);
      uploadRequests.push({ workspace: ws, path: p });
      if (failOnceKey === `${ws}:${p}`) {
        failOnceKey = null;
        return jsonResp({ error: "injected single-file upload failure" }, 500);
      }
      (serverFiles[ws] ??= new Map()).set(p, text);
      return jsonResp({ ok: true, workspace: ws, path: p });
    },
    [`POST ${NODE_URL}/rpc`]: (req: { body?: string | Uint8Array | null }) => {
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
        const ws = String(params.workspace ?? "default");
        const dir = String(params.path ?? "");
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
      if (method === "fs_read") {
        const ws = String(params.workspace ?? "default");
        const p = String(params.path ?? "");
        return jsonResp({ jsonrpc: "2.0", id, result: { content: serverFiles[ws]?.get(p) ?? "", path: p } });
      }
      return jsonResp({ jsonrpc: "2.0", id, result: {} });
    },
  });

  const enc = (s: string) => new TextEncoder().encode(s);
  const folderFiles = [
    { relativePath: "acc-review/hello.txt", data: enc("MARK-HELLO-ROOT") },
    { relativePath: "acc-review/sub/nested.txt", data: enc("MARK-SUB-NESTED") },
    { relativePath: "acc-review/中文目录/说明.txt", data: enc("MARK-ZH-NOTE") },
    { relativePath: "acc-review/a/config.json", data: enc('{"dir":"a"}') },
    { relativePath: "acc-review/b/config.json", data: enc('{"dir":"b"}') },
  ];

  // Session 1: Walk real sidebar `+` -> "打开文件夹" entry
  {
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
      network: makeNetwork(),
    });

    await app.waitFor("id:solo-workspace");
    await app.press("id:rsb-tab-files");
    await app.waitFor("id:right-sidebar-files");

    await app.host.send(
      "test:setFolderPicker",
      folderFiles.map((f) => ({ relativePath: f.relativePath, data: Array.from(f.data) })),
    );
    await app.press("id:solo-projects-add-btn");
    await app.waitFor("id:solo-open-folder-btn");
    await app.press("id:solo-open-folder-btn");
    await app.waitFor("id:solo-ws-acc-review");
    await app.waitFor("id:rsb-file-hello.txt");

    // Verify exact 5 paths preserved verbatim (no uploads/<ts>- flattening!)
    expect(uploadRequests.map((r) => `${r.workspace}:${r.path}`)).toEqual([
      "acc-review:hello.txt",
      "acc-review:sub/nested.txt",
      "acc-review:中文目录/说明.txt",
      "acc-review:a/config.json",
      "acc-review:b/config.json",
    ]);
    expect(app.shows("id:rsb-file-sub")).toBe(true);
    expect(app.shows("id:rsb-file-中文目录")).toBe(true);
    expect(app.shows("id:rsb-file-a")).toBe(true);
    expect(app.shows("id:rsb-file-b")).toBe(true);

    // Second import of same folder name with 1 injected failure -> allocates `acc-review-2` + retries ONLY failed file!
    failOnceKey = "acc-review-2:中文目录/说明.txt";
    await app.press("id:solo-projects-add-btn");
    await app.waitFor("id:solo-open-folder-btn");
    await app.press("id:solo-open-folder-btn");
    await app.waitFor("id:solo-ws-acc-review-2");
    await app.waitFor("id:solo-folder-import-retry-bar");
    expect(serverFiles["acc-review-2"].has("中文目录/说明.txt")).toBe(false);
    expect(serverFiles["acc-review-2"].get("a/config.json")).toBe('{"dir":"a"}');
    expect(serverFiles["acc-review-2"].get("b/config.json")).toBe('{"dir":"b"}');

    const countBeforeRetry = uploadRequests.length;
    await app.press("id:solo-folder-import-retry-btn");
    await app.wait(150);
    expect(uploadRequests.length).toBe(countBeforeRetry + 1);
    expect(uploadRequests[uploadRequests.length - 1]).toEqual({
      workspace: "acc-review-2",
      path: "中文目录/说明.txt",
    });
    expect(serverFiles["acc-review-2"].get("中文目录/说明.txt")).toBe("MARK-ZH-NOTE");
    expect(app.shows("id:solo-folder-import-retry-bar")).toBe(false);
    expect(serverWorkspaces.map((w) => w.name)).toEqual(["default", "acc-review", "acc-review-2"]);
  }

  // Session 2: Cold restart reads back acc-review & nested files from Server verbatim
  {
    await using app2 = await open("../../App.tsx", {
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
      network: makeNetwork(),
    });
    await app2.waitFor("id:solo-workspace");
    await app2.waitFor("id:solo-ws-acc-review");
    await app2.press("id:solo-ws-acc-review");
    await app2.press("id:rsb-tab-files");
    await app2.waitFor("id:rsb-file-hello.txt");
    await app2.press("id:rsb-file-hello.txt");
    await app2.waitFor("id:rsb-file-code-editor");
    expect(app2.value("id:rsb-file-code-editor")).toBe("MARK-HELLO-ROOT");
    await app2.press("id:rsb-file-close-btn");
    await app2.waitFor("id:rsb-file-中文目录");
    await app2.press("id:rsb-file-中文目录");
    await app2.waitFor("id:rsb-file-说明.txt");
    await app2.press("id:rsb-file-说明.txt");
    await app2.wait(100);
    expect(app2.value("id:rsb-file-code-editor")).toBe("MARK-ZH-NOTE");
  }

  // Also check unit fail-closed rejection on duplicate or traversal folder paths
  await expect(
    importDirectoryIntoNewWorkspace(
      creds,
      "bad-ws",
      [{ relPath: "../escape.txt", bytes: enc("x") }],
      async () => {
        throw new Error("should not create workspace on invalid path");
      },
    ),
  ).rejects.toThrow();
}, 30_000);

test("I03 (D-04): create simulated SSH project from empty SSH list via real UI, verify seed.txt, refresh, switch to AWB and return", async () => {
  const creds = makeCreds("u-i03-d04", "i03-d04");
  const addedProjects: Array<{ host: string; dir: string }> = [];
  const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const remoteSeedContent = "SSH-SEED-MARKER-2026\n中文远端验证\n";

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
      [`POST ${NODE_URL}/rpc`]: (req) => {
        const body = JSON.parse(typeof req.body === "string" ? req.body : "{}") as {
          id: number;
          method: string;
          params?: Record<string, unknown>;
        };
        const { id, method, params = {} } = body;
        rpcCalls.push({ method, params });
        if (method === "workspace_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id,
            result: { workspaces: [{ name: "default", path: "awb://default" }] },
          });
        }
        if (method === "ssh_host_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id,
            result: {
              hosts: [
                {
                  id: "dev-box",
                  host: "127.0.0.1",
                  port: 22,
                  user: "tester",
                  auth: "key",
                },
              ],
            },
          });
        }
        if (method === "ssh_project_list") {
          // Starts EMPTY (zero pre-seeded SSH projects!)
          return jsonResp({ jsonrpc: "2.0", id, result: { projects: addedProjects } });
        }
        if (method === "ssh_fs_list") {
          const p = String(params.path ?? "~");
          if (p === "~" || p === "/srv") {
            return jsonResp({
              jsonrpc: "2.0",
              id,
              result: {
                path: "/srv",
                entries: [{ name: "acc-sshproj", type: "dir", size: 0 }],
              },
            });
          }
          if (p === "/srv/acc-sshproj") {
            return jsonResp({
              jsonrpc: "2.0",
              id,
              result: {
                path: "/srv/acc-sshproj",
                entries: [{ name: "seed.txt", type: "file", size: remoteSeedContent.length }],
              },
            });
          }
          return jsonResp({ jsonrpc: "2.0", id, result: { path: p, entries: [] } });
        }
        if (method === "ssh_fs_stat") {
          const p = String(params.path ?? "");
          return jsonResp({ jsonrpc: "2.0", id, result: { type: "dir", path: p } });
        }
        if (method === "ssh_project_add") {
          addedProjects.push({ host: String(params.host ?? ""), dir: String(params.dir ?? "") });
          return jsonResp({ jsonrpc: "2.0", id, result: { ok: true } });
        }
        if (method === "ssh_fs_read") {
          if (params.host === "dev-box" && params.path === "/srv/acc-sshproj/seed.txt") {
            return jsonResp({ jsonrpc: "2.0", id, result: { content: remoteSeedContent, path: params.path } });
          }
          return jsonResp({ jsonrpc: "2.0", id, result: { content: "", path: params.path } });
        }
        if (method === "fs_list") {
          return jsonResp({
            jsonrpc: "2.0",
            id,
            result: { entries: [{ name: "awb-readme.md", path: "awb-readme.md", type: "file", size: 12 }] },
          });
        }
        return jsonResp({ jsonrpc: "2.0", id, result: {} });
      },
    },
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-awb-readme.md");

  // Confirm initial sidebar has zero SSH projects before creation
  expect(app.texts().join("\n")).not.toContain("ssh://dev-box/srv/acc-sshproj");

  // Walk real UI: `+` -> "添加远程项目" -> Browse tab -> select `acc-sshproj` -> Submit
  await app.press("id:solo-projects-add-btn");
  await app.waitFor("id:solo-add-remote-project-btn");
  await app.press("id:solo-add-remote-project-btn");
  await app.waitFor("id:add-remote-project-dialog");
  await app.press("id:add-remote-tab-browse");
  await app.waitFor("id:add-remote-entry-acc-sshproj");
  await app.press("id:add-remote-entry-acc-sshproj");
  await app.wait(100);
  await app.press("id:add-remote-submit-btn");
  await app.wait(150);

  // Verify `ssh_project_add` payload, new SSH workspace row, and remote `seed.txt`
  expect(addedProjects).toEqual([{ host: "dev-box", dir: "/srv/acc-sshproj" }]);
  expect(app.shows("id:add-remote-project-dialog")).toBe(false);
  await app.waitFor("id:rsb-file-seed.txt");
  expect(app.texts().join("\n")).toContain("ssh://dev-box/srv/acc-sshproj");

  // Refresh Files tree -> switch back to AWB `default` -> switch back to SSH project & read `seed.txt`
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-refresh-btn");
  await app.waitFor("id:rsb-file-seed.txt");
  await app.press("id:solo-ws-default");
  await app.waitFor("id:rsb-file-awb-readme.md");
  expect(app.shows("id:rsb-file-seed.txt")).toBe(false);

  await app.press("text:ssh://dev-box/srv/acc-sshproj");
  await app.waitFor("id:rsb-file-seed.txt");
  await app.press("id:rsb-file-seed.txt");
  await app.waitFor("id:rsb-file-code-editor");
  expect(app.value("id:rsb-file-code-editor")).toBe(remoteSeedContent);
  expect(
    rpcCalls.some(
      (c) =>
        c.method === "ssh_fs_read" &&
        c.params.host === "dev-box" &&
        c.params.path === "/srv/acc-sshproj/seed.txt",
    ),
  ).toBe(true);
}, 30_000);

test("I04: real PTY ANSI sequences (including \\x1b[33m) pass through unmodified while Demo welcome banner uses high-contrast default foreground", async () => {
  // 1) App-generated Demo welcome header omits low-contrast ANSI yellow (\x1b[33m) and uses bold default foreground (\x1b[1m)
  const demoBanner = formatDemoTerminalWelcomeBanner("Beatrice", 1, "awb://beatrice-client-nsh");
  expect(demoBanner).toContain("\x1b[1mBeatrice Terminal 1\x1b[0m");
  expect(demoBanner.includes("\x1b[33m")).toBe(false);
  expect(demoBanner).toContain("CJK/UTF-8 ready.");

  // 2) Real PTY ANSI yellow passes through openNodeTermSession verbatim without modification
  const received: string[] = [];
  const rawYellowAnsi = "\x1b[33mREAL-PTY-YELLOW\x1b[0m\r\n";

  setBeatriceSocketOpenerForTesting(async (opts: OpenBeatriceSocketOptions) => {
    setTimeout(() => {
      opts.onText?.(JSON.stringify({ type: "ready", pid: 4242 }), false);
      opts.onText?.(rawYellowAnsi, true);
    }, 0);
    return {
      sendText: async () => {},
      close: async () => {},
    };
  });
  try {
    const handle = await openNodeTermSession(makeCreds(), {
      workdir: "awb://default",
      cols: 80,
      rows: 24,
      onData: (chunk) => received.push(chunk),
    });
    await new Promise((r) => setTimeout(r, 30));
    await handle.close();
    expect(received.join("")).toBe(rawYellowAnsi);
  } finally {
    setBeatriceSocketOpenerForTesting(null);
  }

  expect(accountNamespace(makeCreds())).toBeTruthy();
});
