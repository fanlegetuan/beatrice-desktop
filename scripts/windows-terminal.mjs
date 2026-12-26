/**
 * [INPUT]: 本机回环网络、合成用户、模拟 AWB 与 SSH 工作区。
 * [OUTPUT]: 用 Windows 应用实际渲染终端三帧中文，记录连接路径及截图。
 * [POS]: 将本文件放在隔离副本 scripts/。只运行此文件，人工核对截图文字。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const scratch=fs.mkdtempSync(path.join(root,'scripts','b13-term-'));
const runner=path.join(scratch,'ui.test.ts');
const wsObservedPaths=[];
const wsBinaryChunks=['6163632de4b8','ade696','872d6f6b0d0a'].map(v=>Buffer.from(v,'hex'));
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  let raw='';
  for await(const part of req)raw+=part;
  const body=raw?JSON.parse(raw):{};
  const table={
    workspace_list:{workspaces:[{name:'default',path:'awb://default',is_default:true}]},
    ssh_project_list:{projects:[{host:'dev-box',dir:'/srv/d17-remote',name:'dev-box-remote'}]},
    ssh_list_hosts:{hosts:[{name:'dev-box',host:'127.0.0.1',user:'dev'}]},
    capabilities:{claude_code:{models:[],permissionModes:['default']},codex:{models:[],permissionModes:['default']}},
    fs_list:{entries:[]},ssh_fs_list:{entries:[]}
  };
  const data=url.pathname==='/rpc'?{jsonrpc:'2.0',id:body.id,result:table[body.method]??{}}:
    url.pathname.endsWith('/spaces')?{spaces:[]}:url.pathname.endsWith('/node-token')?
    {user_id:'u-d17',username:'d17-tester',node_id:'node-local-1',node_url:base,node_access_token:'tok-d17',node_expires_at:Date.now()+3600000}:{};
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));
});
function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

  const openWsSockets = new Set();
  // Real RFC 6455 WebSocket upgrade handler for /term and /ssh-term
  server.on("upgrade", (req, socket) => {
    openWsSockets.add(socket);
    socket.on("close", () => openWsSockets.delete(socket));
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.destroy();
      return;
    }
    wsObservedPaths.push(req.url || "");
    const accept = crypto
      .createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    // 收到关闭帧后回应。
    socket.on("data", (buf) => {
      if (buf.length > 0 && (buf[0] & 0x0f) === 0x8 && !socket.destroyed) {
        try {
          socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
          socket.end();
        } catch {
          // 连接已关闭
        }
      }
    });
    // 重放上一轮 Linux PTY 的三个字节片段。
    setTimeout(() => {
      if (socket.destroyed) return;
      socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify({ type: "ready", pid: 7777 }))));
      socket.write(encodeWsFrame(0x2,Buffer.from(req.url.startsWith("/ssh-term?")?"SSH ":"AWB ")));
      let idx = 0;
      const sendNext = () => {
        if (socket.destroyed || idx >= wsBinaryChunks.length) return;
        socket.write(encodeWsFrame(0x2, wsBinaryChunks[idx]));
        idx += 1;
        if (idx < wsBinaryChunks.length) setTimeout(sendNext, 45);
      };
      setTimeout(sendNext, 45);
    }, 140);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base='http://127.0.0.1:'+server.address().port;
const code=`/**
 * [INPUT]: NSH 应用与本地 WebSocket。
 * [OUTPUT]: AWB 和 SSH 终端截图。
 * [POS]: 临时窗口测试。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {open,test} from "nsh/test";
import {accountNamespace,scopedStorageKey} from "../../src/state/persistence";
test("Windows 原生应用收到三帧中文",async()=>{
const NODE_URL="__BASE__", CP_URL=NODE_URL;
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

  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: {
      "beatrice.awb.cpUrl": CP_URL,
      "beatrice.awb.credentials": JSON.stringify(d17Creds),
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
    network:"live"
  });
  await app.waitFor("id:solo-workspace");
  await app.press("id:solo-terminal-toggle-btn");
  await app.waitFor("id:bottom-dock-terminal");
  await app.wait(1700);
  await app.screenshot("run2/term-awb.png");
  await app.press("text:dev-box-remote");
  await app.wait(550);
  if(!app.shows("id:bottom-dock-terminal")) await app.press("id:solo-terminal-toggle-btn");
  await app.waitFor("id:bottom-dock-terminal");
  await app.wait(1800);
  await app.screenshot("run2/term-ssh.png");
  await app.press("id:terminal-dock-move-sidebar");
  await app.waitFor("id:rsb-terminal-dock");
  await app.wait(950);
  await app.screenshot("run2/term-move.png");
},45000);
`.replace('__BASE__',base);
try{
  fs.mkdirSync(path.join(root,'run2'),{recursive:true});
  fs.writeFileSync(runner,code);
  const proc=spawn('nsh.exe',['test','--target','windows',runner],{cwd:root,stdio:'inherit'});
  const status=await new Promise((resolve,reject)=>{proc.once('error',reject);proc.once('close',resolve)});
  console.log('TERM_WINDOWS='+JSON.stringify({status,wsObservedPaths}));
  assert.equal(status,0);
  assert.equal(wsObservedPaths.length,2);
  assert.ok(wsObservedPaths.some(x=>x.startsWith('/term?')));
  assert.ok(wsObservedPaths.some(x=>x.startsWith('/ssh-term?')));
}finally{
  for(const s of openWsSockets)s.destroy();
  server.closeAllConnections();server.close();
  if(fs.existsSync(runner))fs.unlinkSync(runner);
  fs.rmdirSync(scratch);
}
