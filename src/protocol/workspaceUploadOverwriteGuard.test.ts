import { accountNamespace, scopedStorageKey } from "../state/persistence";
/**
 * [INPUT]: 沿用 batch13SupplementalF01 的合成工作区和内存文件，注入目录读取失败与外部更新。
 * [OUTPUT]: 记录用户未确认时的实际写请求和文件内容。已有内容必须保持不变。
 * [POS]: 在隔离副本 src/protocol 下独立运行。测试不访问真实用户数据。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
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

for (const scenario of ["list-error","retry","leading-space","normal"] as const) {
test("I01 未经确认保留已有文件 " + scenario, async () => {
  let listError = false;
  let checks = 0;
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
          checks++;
          if (listError) return jsonResp({ jsonrpc: "2.0", id, error: { code: -32000, message: "read unavailable" } });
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


  const target = scenario === "leading-space" ? " 甲方.txt" : "甲方.txt";
  const disk = diskByWs["ws-a"];
  await app.waitUntil(() => checks > 0);
  await app.wait(100);
  if (scenario === "retry") failOncePath = target;
  else disk.set(target, "OTHER");
  listError = scenario === "list-error";
  app.onPick(() => [{ name: target, type: "text/plain", data: enc("LOCAL") }]);
  const before = checks;
  if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
  await app.press("id:rsb-files-upload-menu");
  await app.press("id:rsb-files-upload-btn");
  if (scenario === "retry") {
    await app.waitFor("id:rsb-upload-retry-btn");
    expect(uploadCalls.length).toBe(1);
    disk.set(target, "OTHER");
    await app.press("id:rsb-upload-retry-btn");
  }
  await app.wait(450);
  const dialog = app.shows("id:rsb-upload-overwrite-confirm");
  const result = disk.get(target);
  console.log("GUARD=" + JSON.stringify({scenario, target, checks:checks-before, attempts:uploadCalls.length, dialog, result}));
  if (scenario === "normal") expect(dialog).toBe(true);
  expect(result).toBe("OTHER");
  expect(uploadCalls.length).toBe(scenario === "retry" ? 1 : 0);
});
}

test("I02 目录失败项重试前出现同名文件", async () => {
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

    failOnceKey = "acc-review-2:中文目录/说明.txt";
    await app.press("id:solo-projects-add-btn");
    await app.waitFor("id:solo-open-folder-btn");
    await app.press("id:solo-open-folder-btn");
    await app.waitFor("id:solo-ws-acc-review-2");
    await app.waitFor("id:solo-folder-import-retry-bar");
    expect(serverFiles["acc-review-2"].has("中文目录/说明.txt")).toBe(false);
    expect(serverFiles["acc-review-2"].get("a/config.json")).toBe('{"dir":"a"}');
    expect(serverFiles["acc-review-2"].get("b/config.json")).toBe('{"dir":"b"}');


    const target = "中文目录/说明.txt";
    serverFiles["acc-review-2"].set(target, "OTHER");
    const initial = uploadRequests.length;
    await app.press("id:solo-folder-import-retry-btn");
    await app.wait(450);
    const result = serverFiles["acc-review-2"].get(target);
    console.log("GUARD=" + JSON.stringify({scenario:"folder-retry",target,attempts:uploadRequests.length-initial, result}));
    expect(result).toBe("OTHER");
    expect(uploadRequests.length).toBe(initial);
  }
});
