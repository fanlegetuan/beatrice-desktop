/**
 * [INPUT]:  Real `os.tmpdir()` filesystem (separate AWB & mock-SSH disk roots), real local HTTP
 *           JSON-RPC + `/fs/upload` server, and real production `App.tsx` via `nsh test`.
 * [OUTPUT]: End-to-end real-disk verification for Batch 13 Supplemental `I01` (lossless Chinese &
 *           punctuation filename batch upload on AWB disk + mock-SSH disk, zero overwrite collision,
 *           exact raw disk bytes & SHA-256 readback) and `I02` (`D-03` `"打开文件夹"` importing
 *           `acc-review` with 5 nested files to real disk, verifying exact paths, bytes, SHA-256,
 *           and cold-restart UI readback).
 * [POS]:    Permanent Batch 13 Supplemental real-host disk test (`scripts/verify-batch13-supp-real-disk.test.mjs`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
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

test("Batch 13 Supplemental real-disk (I01 + I02): AWB & SSH Chinese upload + D-03 folder import verified against real os.tmpdir() bytes & SHA-256", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "beatrice-b13supp-disk-"));
  const awbRoot = path.join(tmpRoot, "awb");
  const sshRoot = path.join(tmpRoot, "ssh");
  const defaultWsDir = path.join(awbRoot, "default");
  const sshProjDir = path.join(sshRoot, "srv", "review");
  fs.mkdirSync(path.join(defaultWsDir, "docs"), { recursive: true });
  fs.mkdirSync(path.join(sshProjDir, "docs"), { recursive: true });

  const workspaces = new Set(["default"]);
  const uploadLog = [];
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
import { setFolderPickerForTesting } from "../utils/folderPicker";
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

    // 1) AWB subdir 'docs': upload 甲方.txt, 乙方.txt, abc.txt, 方案（终版）、说明【一】.md
    await app.press("id:rsb-file-docs");
    await app.wait(100);
    app.onPick(() => [
      { name: "甲方.txt", type: "text/plain", data: enc("AWB-JIA-BYTES-01") },
      { name: "乙方.txt", type: "text/plain", data: enc("AWB-YI-BYTES-02") },
      { name: "abc.txt", type: "text/plain", data: enc("AWB-ABC-BYTES-03") },
      { name: "方案（终版）、说明【一】.md", type: "text/markdown", data: enc("AWB-FULLWIDTH-04") },
    ]);
    if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
    await app.press("id:rsb-files-upload-menu");
    await app.press("id:rsb-files-upload-btn");
    await app.waitFor("id:rsb-file-甲方.txt");
    await app.waitFor("id:rsb-file-乙方.txt");
    await app.waitFor("id:rsb-file-abc.txt");

    // 2) Mock SSH subdir 'docs': upload same 3 names with distinct SSH bytes
    await app.press("text:ssh://dev-box/srv/review");
    await app.waitFor("id:rsb-file-docs");
    await app.press("id:rsb-file-docs");
    await app.wait(100);
    app.onPick(() => [
      { name: "甲方.txt", type: "text/plain", data: enc("SSH-JIA-BYTES-11") },
      { name: "乙方.txt", type: "text/plain", data: enc("SSH-YI-BYTES-12") },
      { name: "abc.txt", type: "text/plain", data: enc("SSH-ABC-BYTES-13") },
    ]);
    if (!app.shows("id:rsb-files-tree")) await app.press("id:rsb-files-tree-toggle");
    await app.press("id:rsb-files-upload-menu");
    await app.press("id:rsb-files-upload-btn");
    await app.waitFor("id:rsb-file-甲方.txt");
    await app.waitFor("id:rsb-file-乙方.txt");

    // 3) D-03 '打开文件夹': import acc-review with 5 nested files
    setFolderPickerForTesting([
      { relativePath: "acc-review/hello.txt", data: enc("DISK-HELLO-01") },
      { relativePath: "acc-review/sub/nested.txt", data: enc("DISK-NESTED-02") },
      { relativePath: "acc-review/中文目录/说明.txt", data: enc("DISK-ZH-03") },
      { relativePath: "acc-review/a/config.json", data: enc('{"scope":"a"}') },
      { relativePath: "acc-review/b/config.json", data: enc('{"scope":"b"}') },
    ]);
    await app.press("id:solo-projects-add-btn");
    await app.waitFor("id:solo-open-folder-btn");
    await app.press("id:solo-open-folder-btn");
    await app.waitFor("id:solo-ws-acc-review");
    await app.waitFor("id:rsb-file-hello.txt");
  }

  // 4) Cold restart readback of acc-review nested files
  {
    await using app2 = await open("../../App.tsx", {
      width: 1280,
      height: 800,
      platform: "windows",
      colorScheme: "light",
      reducedMotion: true,
      storage,
      network: "live",
    });
    await app2.waitFor("id:solo-ws-acc-review");
    await app2.press("id:solo-ws-acc-review");
    await app2.press("id:rsb-tab-files");
    await app2.waitFor("id:rsb-file-hello.txt");
    await app2.press("id:rsb-file-hello.txt");
    await app2.waitFor("id:rsb-file-code-editor");
    expect(app2.value("id:rsb-file-code-editor")).toBe("DISK-HELLO-01");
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

    // Independent on-disk verification of AWB docs/ files
    const awbExpected = {
      "docs/甲方.txt": "AWB-JIA-BYTES-01",
      "docs/乙方.txt": "AWB-YI-BYTES-02",
      "docs/abc.txt": "AWB-ABC-BYTES-03",
      "docs/方案（终版）、说明【一】.md": "AWB-FULLWIDTH-04",
    };
    const awbAudit = {};
    for (const [rel, expectedText] of Object.entries(awbExpected)) {
      const full = path.join(defaultWsDir, rel);
      assert.equal(fs.existsSync(full), true, `Missing AWB file ${rel}`);
      const raw = fs.readFileSync(full);
      assert.equal(raw.toString("utf8"), expectedText);
      awbAudit[rel] = { bytes: raw.byteLength, sha256: sha256(raw) };
    }
    assert.deepEqual(
      fs.readdirSync(path.join(defaultWsDir, "docs")).sort(),
      ["abc.txt", "乙方.txt", "方案（终版）、说明【一】.md", "甲方.txt"].sort(),
    );

    // Independent on-disk verification of mock SSH docs/ files
    const sshExpected = {
      "docs/甲方.txt": "SSH-JIA-BYTES-11",
      "docs/乙方.txt": "SSH-YI-BYTES-12",
      "docs/abc.txt": "SSH-ABC-BYTES-13",
    };
    const sshAudit = {};
    for (const [rel, expectedText] of Object.entries(sshExpected)) {
      const full = path.join(sshProjDir, rel);
      assert.equal(fs.existsSync(full), true, `Missing SSH file ${rel}`);
      const raw = fs.readFileSync(full);
      assert.equal(raw.toString("utf8"), expectedText);
      sshAudit[rel] = { bytes: raw.byteLength, sha256: sha256(raw) };
    }

    // Independent on-disk verification of D-03 imported folder acc-review
    const d03Expected = {
      "hello.txt": "DISK-HELLO-01",
      "sub/nested.txt": "DISK-NESTED-02",
      "中文目录/说明.txt": "DISK-ZH-03",
      "a/config.json": '{"scope":"a"}',
      "b/config.json": '{"scope":"b"}',
    };
    const d03Root = path.join(awbRoot, "acc-review");
    assert.equal(fs.existsSync(path.join(d03Root, "uploads")), false, "D-03 import must NOT flatten into uploads/");
    const d03Audit = {};
    for (const [rel, expectedText] of Object.entries(d03Expected)) {
      const full = path.join(d03Root, rel);
      assert.equal(fs.existsSync(full), true, `Missing D-03 file ${rel}`);
      const raw = fs.readFileSync(full);
      assert.equal(raw.toString("utf8"), expectedText);
      d03Audit[rel] = { bytes: raw.byteLength, sha256: sha256(raw) };
    }

    console.log(
      "B13_SUPP_DISK_AUDIT=" +
        JSON.stringify({
          awbDocsCount: Object.keys(awbAudit).length,
          sshDocsCount: Object.keys(sshAudit).length,
          d03FilesCount: Object.keys(d03Audit).length,
          awbAudit,
          sshAudit,
          d03Audit,
        }),
    );
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(scratchDir, { recursive: true, force: true });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
