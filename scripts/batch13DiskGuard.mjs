/**
 * [INPUT]: 本地回环 HTTP 服务与隔离临时盘。首次写入失败后，另一个使用者创建同名文件。
 * [OUTPUT]: 记录实际上传次数与磁盘内容。未确认时，第二次写入必须被拦截。
 * [POS]: 在独立副本 scripts/ 内运行。复用本轮临时盘测试的应用启动和清理逻辑。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NSH_BIN = process.platform === "win32" ? "nsh.exe" : "nsh";

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function safeJoinUnder(baseDir, relPath) {
  const normalized = relPath.replace(/^\/+/, "");
  const full = path.resolve(baseDir, normalized);
  if (full !== baseDir && !full.startsWith(baseDir + path.sep)) {
    throw new Error(`Path escapes root: ${relPath}`);
  }
  return full;
}

function listDirEntries(baseDir, relDir) {
  const target = relDir ? safeJoinUnder(baseDir, relDir) : baseDir;
  if (!fs.existsSync(target)) return [];
  return fs
    .readdirSync(target, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => {
      const full = path.join(target, d.name);
      const rel = relDir ? `${relDir}/${d.name}` : d.name;
      return {
        name: d.name,
        path: rel,
        type: d.isDirectory() ? "dir" : "file",
        size: d.isDirectory() ? 0 : fs.statSync(full).size,
      };
    });
}

test("I01 真实临时盘重试前出现同名文件", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "beatrice-b13supp-disk-"));
  const awbRoot = path.join(tmpRoot, "awb");
  const sshRoot = path.join(tmpRoot, "ssh");
  const defaultWsDir = path.join(awbRoot, "default");
  const sshProjDir = path.join(sshRoot, "srv", "review");
  fs.mkdirSync(path.join(defaultWsDir, "docs"), { recursive: true });
  fs.mkdirSync(path.join(sshProjDir, "docs"), { recursive: true });

  const workspaces = new Set(["default"]);
  const uploadLog = [];
  let attempts = 0; let injected = "";
  const sshWriteLog = [];

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBuf = Buffer.concat(chunks);

    if (u.pathname === "/fs/upload") {
      const ws = u.searchParams.get("workspace") || "default";
      const rel = u.searchParams.get("path") || "";
      const wsDir = safeJoinUnder(awbRoot, ws);
      const dst = safeJoinUnder(wsDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (rel === "docs/甲方.txt" && ++attempts === 1) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({error: "EIO"}), () => { fs.writeFileSync(dst, "OTHER", {flag:"wx"}); injected = fs.readFileSync(dst, "utf8"); });
        return;
      }
      fs.writeFileSync(dst, rawBuf);
      uploadLog.push({ ws, rel, bytes: rawBuf.byteLength, sha256: sha256(rawBuf) });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, workspace: ws, path: rel }));
      return;
    }

    if (u.pathname === "/rpc") {
      const body = rawBuf.length ? JSON.parse(rawBuf.toString("utf8")) : {};
      const { id, method, params = {} } = body;
      const ok = (result) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
      };

      if (method === "workspace_list") {
        return ok({
          workspaces: [...workspaces].map((name) => ({ name, path: `awb://${name}` })),
        });
      }
      if (method === "workspace_create") {
        const name = String(params.name || "").trim();
        workspaces.add(name);
        fs.mkdirSync(safeJoinUnder(awbRoot, name), { recursive: true });
        return ok({ id: name, name });
      }
      if (method === "ssh_project_list") {
        return ok({ projects: [{ host: "dev-box", dir: "/srv/review", name: "ssh://dev-box/srv/review" }] });
      }
      if (method === "ssh_host_list") {
        return ok({ hosts: [{ id: "dev-box", host: "127.0.0.1", port: 22, user: "tester", auth: "key" }] });
      }
      if (method === "fs_list") {
        const ws = String(params.workspace || "default");
        const wsDir = safeJoinUnder(awbRoot, ws);
        return ok({ entries: listDirEntries(wsDir, String(params.path || "")) });
      }
      if (method === "fs_read") {
        const ws = String(params.workspace || "default");
        const wsDir = safeJoinUnder(awbRoot, ws);
        const full = safeJoinUnder(wsDir, String(params.path || ""));
        return ok({ content: fs.readFileSync(full, "utf8"), path: params.path });
      }
      if (method === "ssh_fs_list") {
        const rel = String(params.path || "").replace(/^\/+/, "");
        return ok({ path: params.path, entries: listDirEntries(sshRoot, rel) });
      }
      if (method === "ssh_fs_write_chunk") {
        const absPath = String(params.path || "");
        const rel = absPath.replace(/^\/+/, "");
        const dst = safeJoinUnder(sshRoot, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        const data = Buffer.from(String(params.data_b64 || ""), "base64");
        if (Number(params.offset || 0) === 0) {
          fs.writeFileSync(dst, data);
        } else {
          fs.appendFileSync(dst, data);
        }
        sshWriteLog.push({ path: absPath, bytes: data.byteLength, sha256: sha256(data) });
        return ok({ ok: true });
      }
      if (method === "ssh_fs_read") {
        const rel = String(params.path || "").replace(/^\/+/, "");
        const full = safeJoinUnder(sshRoot, rel);
        return ok({ content: fs.readFileSync(full, "utf8"), path: params.path });
      }
      return ok({});
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ spaces: [], items: [], messages: [] }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const scratchDir = fs.mkdtempSync(path.join(REPO_ROOT, ".nsh", "b13supp-disk-"));
  const testFile = path.join(scratchDir, "disk.test.ts");

  const tsCode = `
import { expect, open, test } from "nsh/test";
import { accountNamespace, scopedStorageKey } from "../../src/state/persistence";

const BASE = ${JSON.stringify(baseUrl)};
const creds = {
  controlPlaneUrl: BASE,
  userId: "u-b13s-disk",
  username: "b13s-disk",
  displayName: "B13S Disk",
  nodeId: "node-disk",
  nodeUrl: BASE,
  nodeAccessToken: "tok-disk",
  nodeExpiresAt: Date.now() + 3_600_000,
};
const owner = accountNamespace(creds);
const sshKey = scopedStorageKey("sshWorkspaces", owner)!;
const enc = (s: string) => new TextEncoder().encode(s);

test("I01+I02 real disk UI", async () => {
  const storage = {
    "beatrice.awb.cpUrl": BASE,
    "beatrice.awb.credentials": JSON.stringify(creds),
    [sshKey]: JSON.stringify([
      {
        id: "ws-ssh-review",
        name: "ssh://dev-box/srv/review",
        kind: "ssh",
        rootUri: "ssh://dev-box/srv/review",
        updatedAt: Date.now(),
      },
    ]),
  };

  {
    await using app = await open("../../App.tsx", {
      width: 1280,
      height: 800,
      platform: "windows",
      colorScheme: "light",
      reducedMotion: true,
      storage,
      network: "live",
    });

    await app.waitFor("id:solo-workspace");
    await app.press("id:rsb-tab-files");
    await app.waitFor("id:rsb-file-docs");

    await app.press("id:rsb-file-docs");
    await app.wait(100);

    app.onPick(() => [{ name: "甲方.txt", type: "text/plain", data: enc("LOCAL") }]);
    if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
    await app.press("id:rsb-files-upload-menu");
    await app.press("id:rsb-files-upload-btn");
    await app.waitFor("id:rsb-upload-retry-btn");
    await app.wait(220);
    await app.press("id:rsb-upload-retry-btn");
    await app.wait(700);
    console.log("DIALOG=" + app.shows("id:rsb-upload-overwrite-confirm"));
  }
}, 45_000);
`;

  try {
    fs.writeFileSync(testFile, tsCode, "utf8");
    const run = await new Promise((resolve, reject) => {
      const child = spawn(NSH_BIN, ["test", testFile], {
        cwd: REPO_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => {
        stdout += d.toString("utf8");
      });
      child.stderr.on("data", (d) => {
        stderr += d.toString("utf8");
      });
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("nsh test timed out after 90s"));
      }, 90_000);
      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ status: code, stdout, stderr });
      });
    });
    assert.equal(run.status, 0, `nsh test failed:\n${run.stdout}\n${run.stderr}`);


    const result = fs.readFileSync(path.join(defaultWsDir, "docs", "甲方.txt"), "utf8");
    const dialog = (run.stdout + run.stderr).match(/DIALOG=(true|false)/)?.[1] ?? "unknown";
    console.log("DISK_GUARD=" + JSON.stringify({attempts, injected, result, dialog, uploadLog}));
    assert.equal(injected, "OTHER");
    assert.equal(result, "OTHER");
    assert.equal(attempts, 1);
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(scratchDir, { recursive: true, force: true });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
