/**
 * [INPUT]: 第十二批 W03 合成工作区、客户端文件编辑器与 NSH 延迟响应
 * [OUTPUT]: 测量写入回包前后的页面文本、未保存标记及模拟磁盘内容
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

for (const kind of ["control","typing","switch","next-save"]) {
test("慢保存 "+kind,async()=>{
  resetFileEditorDraftStore();
  const localFiles: Record<string, string> = {
    "d17-note.txt": "initial line 1\n中文初始内容",
  };
  const sshFiles: Record<string, string> = {
    "/srv/d17-remote/remote.txt": "remote-ssh-original\n",
  };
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
  const log=(step:string)=>console.log("SAVE="+JSON.stringify({kind,step,
    text:app.value(editor),dirty:app.shows(save),disk:localFiles["d17-note.txt"]}));
  await app.press(save);
  await app.waitUntil(()=>rpcLog.some(x=>x.method==="fs_write"),{timeout:1000});
  expect(localFiles["d17-note.txt"]).toBe(dirtyTextBeforeSwitch);
  log("pending");
  let expected=dirtyTextBeforeSwitch;
  if(kind==="typing"){
    await app.type(editor,"NEW-UNSAVED-123");
    expected=app.value(editor)!;
    expect(expected).toContain("NEW-UNSAVED-123");
  }else if(kind==="switch"||kind==="next-save"){
    await app.press("text:dev-box-remote");
    await app.waitFor("id:rsb-file-remote.txt");
    await app.press("id:rsb-file-remote.txt");
    await app.waitFor(editor);
    expected=sshFiles["/srv/d17-remote/remote.txt"]!;
    expect(app.value(editor)).toBe(expected);
  }
  log("before-reply");
  await app.wait(2200);
  log("after-reply");
  if(kind==="next-save"){
    // 在模拟的第二个工作区执行下一次正常编辑与保存。
    const remote="/srv/d17-remote/remote.txt";
    const before=sshFiles[remote];
    await app.type(editor,"SSH-NEXT-EDIT");
    await app.waitFor(save);
    await app.press(save);
    await app.waitFor(save,{state:"gone"});
    const after=sshFiles[remote]!;
    console.log("NEXT="+JSON.stringify({before,after,method:rpcLog.filter(x=>x.method.endsWith("_write")).map(x=>x.method)}));
    expect(after).toContain("SSH-NEXT-EDIT");
    expect(after).toContain("remote-ssh-original");
    expect(after.includes("D-17 UTF-8")).toBe(false);
    return;
  }
  expect(app.value(editor)).toBe(expected);
  expect(app.shows(save)).toBe(kind==="typing");
},30000);
}
