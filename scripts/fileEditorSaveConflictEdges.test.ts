/**
 * [INPUT]: W03 合成文件、真实编辑器、可控的读取故障和写入延迟
 * [OUTPUT]: 检查读失败、普通和排队保存的冲突保护，保留旧版队列语义
 * [POS]: 隔离副本 scripts，沿用项目 W03 的合成文件与请求替身
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {expect,open,test} from "nsh/test";
import {resetFileEditorDraftStore} from "../src/state/fileEditorDraftStore";
import {accountNamespace,scopedStorageKey} from "../src/state/persistence";

const CP_URL = "http://127.0.0.1:48212";
const NODE_URL = "http://127.0.0.1:48213";

function jsonResp(body: unknown, status = 200) {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

for (const kind of ["control","read-error","mid-conflict","queued-conflict","queued"]) {
test("保存边界 "+kind,async()=>{
  resetFileEditorDraftStore();
  const localFiles: Record<string, string> = {
    "d17-note.txt": "initial line 1\n中文初始内容",
  };
  const sshFiles: Record<string, string> = {
    "/srv/d17-remote/remote.txt": "remote-ssh-original\n",
  };
  const external = "external-edit-v9\n";
  let failRead = false;
  let faults = 0;
  const injectWriteFailure = false;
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

  const app = await open("../App.tsx", {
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
          if(failRead){
            faults++;
            return jsonResp({jsonrpc:"2.0",id:body.id,error:{code:-32001,message:"EIO: cannot read current content"}});
          }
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
          return { ...jsonResp({ jsonrpc: "2.0", id: body.id, result: { ok: true } }), delay: 1800 };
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

  expect(app.shows("id:rsb-files-tree-toggle")).toBe(true);
  await app.waitFor("id:rsb-file-d17-note.txt");
  await app.press("id:rsb-file-d17-note.txt");
  await app.waitFor("id:rsb-file-code-editor");

  await app.type("id:rsb-file-code-editor", "\n编辑校验行 — D-17 UTF-8");
  await app.waitFor("id:rsb-file-save-btn");
  const dirtyTextBeforeSwitch = app.value("id:rsb-file-code-editor") ?? "";
  expect(dirtyTextBeforeSwitch).toContain("编辑校验行 — D-17 UTF-8");

  await app.press("id:rsb-tab-diff");
  await app.waitFor("id:rsb-body-host-diff");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-save-btn");
  expect(app.value("id:rsb-file-code-editor")).toBe(dirtyTextBeforeSwitch);


  const editor="id:rsb-file-code-editor";
  const save="id:rsb-file-save-btn";
  const path="d17-note.txt";
  const conflict="id:rsb-file-conflict-banner";
  const writes=()=>rpcLog.filter(x=>x.method==="fs_write").map(x=>x.params.content);
  const record=(step:string)=>console.log("EDGE="+JSON.stringify({kind,step,faults,writes:writes(),
    disk:localFiles[path],editor:app.value(editor),dirty:app.shows(save),conflict:app.shows(conflict)}));
  if(kind==="control"||kind==="read-error"){
    localFiles[path]=external;
    failRead=kind==="read-error";
    await app.press(save);
    await app.wait(2600);
    record("after-check");
    if(failRead) expect(faults).toBeGreaterThanOrEqual(1);
    else expect(app.shows(conflict)).toBe(true);
    expect(app.value(editor)).toBe(dirtyTextBeforeSwitch);
    expect(writes().length).toBe(0);
    expect(localFiles[path]).toBe(external);
    expect(app.shows(save)).toBe(true);
    return;
  }

  await app.press(save);
  await app.waitUntil(()=>writes().length===1,{timeout:2000});
  expect(writes()[0]).toBe(dirtyTextBeforeSwitch);
  if(kind==="mid-conflict"){
    localFiles[path]=external;
    await app.waitFor(conflict,{timeout:4000});
    record("before-normal-save");
    // 只点普通保存，绝不选择强制覆盖。
    if(app.shows(save)&&app.enabled(save)) await app.press(save);
    await app.wait(2400);
    record("after-normal-save");
    expect(writes().length).toBe(1);
    expect(localFiles[path]).toBe(external);
    expect(app.value(editor)).toBe(dirtyTextBeforeSwitch);
    expect(app.shows(conflict)).toBe(true);
    return;
  }

  await app.type(editor,"[V2-SAVED]");
  const v2=app.value(editor)!;
  expect(app.enabled(save)).toBe(true);
  await app.press(save);
  if(kind==="queued-conflict"){
    expect(writes().length).toBe(1);
    localFiles[path]=external;
    record("external-after-enqueue");
    await app.wait(4200);
    record("queue-settled");
    expect(writes().length).toBe(1);
    expect(localFiles[path]).toBe(external);
    expect(app.shows(conflict)).toBe(true);
    expect(app.value(editor)).toBe(v2);
    return;
  }
  // 旧版在执行队列时读取最新文本，此项保留旧版行为。
  await app.type(editor,"[V3-LATEST]");
  const v3=app.value(editor)!;
  expect(v3).toContain("[V3-LATEST]");
  record("typed-after-second-click");
  expect(writes().length).toBe(1);
  await app.wait(4200);
  record("after-both");
  expect(writes().length).toBe(2);
  expect(writes()[1]).toBe(v3);
  expect(localFiles[path]).toBe(v3);
  expect(app.value(editor)).toBe(v3);
  expect(app.shows(save)).toBe(false);
},30000);
}
