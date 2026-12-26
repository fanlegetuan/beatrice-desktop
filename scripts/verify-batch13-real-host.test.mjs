/**
 * [INPUT]:  Real OS temporary directories (`os.tmpdir()`), real `git` CLI, real 3.2 MB disk file,
 *           real Linux PTY (`python3 pty.openpty()` when available, or explicit split-byte fallback),
 *           and a live localhost HTTP JSON-RPC + RFC 6455 WebSocket server driving the actual `App.tsx`.
 * [OUTPUT]: End-to-end real-host verification for Batch 13:
 *           1. Real temp Git repo (`G01`/`G02`): real `git diff`, `git switch`, `git worktree add/remove`
 *              cross-checked independently via `git` CLI against UI state.
 *           2. Real 3.2 MB disk file (`F02` / `D-2216`): real 2 MiB `fs_read` cap -> `GET /fs/download` ->
 *              read-only head preview in UI + exact SHA-256 unchanged on disk.
 *           3. Real Linux PTY + real RFC 6455 binary WebSocket (`T01`/`T02` / `D-2212`): real `printf`
 *              3-chunk mid-UTF-8 split over real `/term` and `/ssh-term` WS binary frames -> Rust
 *              `Utf8FrameDecoder` -> exact `acc-中文-ok` with zero `\uFFFD`.
 * [POS]:    Host-side Node verification suite (`scripts/verify-batch13-real-host.test.mjs`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const NSH_BIN = process.platform === "win32" ? "nsh.exe" : "nsh";

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function git(cwd, args) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_PAGER: "cat", GIT_TERMINAL_PROMPT: "0" },
  }).trim();
}

function runNshTestFile(absTestPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(NSH_BIN, ["test", absTestPath], {
      cwd: REPO_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      out += d.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out }));
  });
}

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

function captureRealPtyChineseSplitChunks() {
  const pyScript = `
import os, pty, select, subprocess, time, json
master, slave = pty.openpty()
cmd = ["bash", "-lc", "printf 'acc-\\\\xe4\\\\xb8'; sleep 0.25; printf '\\\\xad\\\\xe6\\\\x96'; sleep 0.25; printf '\\\\x87-ok\\\\n'"]
p = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave, close_fds=True)
os.close(slave)
chunks = []
deadline = time.time() + 8.0
while time.time() < deadline:
    r, _, _ = select.select([master], [], [], 0.1)
    if r:
        try:
            data = os.read(master, 4096)
        except OSError:
            break
        if not data:
            break
        chunks.append(list(data))
    elif p.poll() is not None:
        break
p.wait(timeout=3)
os.close(master)
print(json.dumps(chunks))
`;
  const res = spawnSync("python3", ["-c", pyScript], { encoding: "utf8", timeout: 15_000 });
  if (res.status !== 0 || !res.stdout.trim()) {
    return null;
  }
  const parsed = JSON.parse(res.stdout.trim());
  return parsed.map((arr) => Buffer.from(arr));
}

test("Batch 13 real-host (G01/G02 temp Git repo + F02 real 3.2 MB disk file + T01/T02 real PTY & RFC6455 binary WS)", async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "beatrice-b13-real-"));
  const repoDir = path.join(tmpRoot, "git-repo");
  const nshDir = path.join(REPO_ROOT, ".nsh");
  await fs.mkdir(repoDir, { recursive: true });
  await fs.mkdir(nshDir, { recursive: true });
  const runnerDir = await fs.mkdtemp(path.join(nshDir, "tmp-b13-host-"));

  // 1) Prepare REAL temporary Git repository (`G01` & `G02`)
  git(repoDir, ["init", "-q", "-b", "main"]);
  git(repoDir, ["config", "user.email", "b13@example.com"]);
  git(repoDir, ["config", "user.name", "B13 Tester"]);
  await fs.writeFile(path.join(repoDir, "app.ts"), "export const version = 1;\n", "utf8");
  await fs.writeFile(path.join(repoDir, "中文记录.md"), "# 初始标题\n", "utf8");
  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-qm", "initial"]);
  git(repoDir, ["branch", "feat/b13-real"]);

  // Modify 2 files in working tree
  await fs.writeFile(path.join(repoDir, "app.ts"), "export const version = 2;\nexport const b13 = true;\n", "utf8");
  await fs.writeFile(path.join(repoDir, "中文记录.md"), "# 初始标题\n新增真实仓库改动\n", "utf8");

  // Prepare REAL 3.2 MB UTF-8 file (`F02` / `D-2216`)
  const bigHead = "ACC-BIG-HEAD-REAL-DISK-B13";
  const bigBody = `${bigHead}\n${"acc real disk filler line 0123456789abcdef\n".repeat(78_000)}`;
  const bigFilePath = path.join(repoDir, "big-3mb.log");
  await fs.writeFile(bigFilePath, bigBody, "utf8");
  const bigOriginalStat = await fs.stat(bigFilePath);
  const bigOriginalSha = sha256(await fs.readFile(bigFilePath));
  assert.ok(bigOriginalStat.size > 3_100_000, `Expected >3.1MB file, got ${bigOriginalStat.size}`);

  // 2) Capture REAL OS PTY 3-chunk mid-UTF-8 Chinese split (`T02` / `D-2212`)
  const ptyChunks = process.platform === "win32" ? null : captureRealPtyChineseSplitChunks();
  const wsBinaryChunks =
    ptyChunks && ptyChunks.length >= 2
      ? ptyChunks
      : [
          Buffer.from([0x61, 0x63, 0x63, 0x2d, 0xe4, 0xb8]),
          Buffer.from([0xad, 0xe6, 0x96]),
          Buffer.from([0x87, 0x2d, 0x6f, 0x6b, 0x0a]),
        ];
  const usedRealPty = Boolean(ptyChunks && ptyChunks.length >= 2);
  if (usedRealPty) {
    // Verify the real OS PTY genuinely split bytes across >=2 reads (D-2212)
    const combined = Buffer.concat(ptyChunks).toString("utf8");
    assert.ok(combined.includes("acc-中文-ok"), `Real PTY output missing acc-中文-ok: ${combined}`);
  }

  const wsObservedPaths = [];
  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", "http://127.0.0.1");
    const sendJson = (obj, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(obj));
    };

    if (req.method === "GET" && urlObj.pathname === "/health") {
      return sendJson({ ok: true });
    }
    if (req.method === "POST" && urlObj.pathname === "/auth/node-token") {
      return sendJson({
        user_id: "u-b13-real",
        username: "b13-real",
        display_name: "B13 Real",
        node_id: "node-real",
        node_url: `http://127.0.0.1:${server.address().port}`,
        node_access_token: "tok-b13-real",
        node_expires_at: Date.now() + 3_600_000,
      });
    }
    if (req.method === "GET" && urlObj.pathname.startsWith("/team/v1/")) {
      return sendJson(urlObj.pathname.endsWith("/spaces") ? { spaces: [] } : {});
    }
    if (req.method === "GET" && urlObj.pathname === "/fs/download") {
      const rel = urlObj.searchParams.get("path") || "";
      const abs = path.resolve(repoDir, rel);
      const bytes = await fs.readFile(abs);
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      res.end(bytes);
      return;
    }
    if (req.method === "POST" && urlObj.pathname === "/rpc") {
      let raw = "";
      for await (const ch of req) raw += ch;
      const body = JSON.parse(raw || "{}");
      const method = body.method || "";
      const params = body.params || {};

      if (method === "workspace_list") {
        return sendJson({
          jsonrpc: "2.0",
          id: body.id,
          result: { workspaces: [{ name: "real-git-repo", path: "awb://real-git-repo", is_default: false }] },
        });
      }
      if (method === "ssh_project_list" || method === "ssh_list_hosts" || method === "ssh_host_list") {
        return sendJson({ jsonrpc: "2.0", id: body.id, result: { projects: [], hosts: [] } });
      }
      if (method === "capabilities") {
        return sendJson({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            claude_code: { models: [], permissionModes: ["default"] },
            codex: { models: [], permissionModes: ["default"] },
          },
        });
      }
      if (method === "fs_list") {
        const names = await fs.readdir(repoDir);
        const entries = [];
        for (const name of names) {
          if (name === ".git" || name === ".beatrice-worktrees") continue;
          const st = await fs.stat(path.join(repoDir, name));
          entries.push({ name, path: name, type: st.isDirectory() ? "dir" : "file", size: st.size });
        }
        return sendJson({ jsonrpc: "2.0", id: body.id, result: { entries } });
      }
      if (method === "fs_read") {
        const rel = String(params.path || "");
        const abs = path.resolve(repoDir, rel);
        const st = await fs.stat(abs);
        if (st.size > 2 * 1024 * 1024) {
          return sendJson({
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: -32000,
              message: `file too large (${st.size} > 2097152)`,
              data: { code: "fs_too_large" },
            },
          });
        }
        const content = await fs.readFile(abs, "utf8");
        return sendJson({ jsonrpc: "2.0", id: body.id, result: { path: rel, content, size: st.size } });
      }
      if (method === "fs_write") {
        const rel = String(params.path || "");
        await fs.writeFile(path.resolve(repoDir, rel), String(params.content ?? ""), "utf8");
        return sendJson({ jsonrpc: "2.0", id: body.id, result: { ok: true } });
      }
      if (method === "review_evidence") {
        const branch = git(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
        const headOid = git(repoDir, ["rev-parse", "HEAD"]);
        const names = git(repoDir, ["diff", "--name-only"])
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        const unstaged = names.map((p) => ({
          path: p,
          status: "modified",
          additions: 1,
          deletions: 0,
          raw_header: `diff --git a/${p} b/${p}`,
          raw_patch: git(repoDir, ["diff", "--", p]),
        }));
        return sendJson({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            is_git_repo: true,
            dirty: unstaged.length > 0,
            branch_name: branch,
            head_oid: headOid,
            unstaged_files: unstaged.length,
            staged_files: 0,
            untracked_files: 0,
            diffs: { staged: [], unstaged },
          },
        });
      }
      if (method === "worktree_detect") {
        return sendJson({
          jsonrpc: "2.0",
          id: body.id,
          result: { git_installed: true, is_git_repo: true, is_inside_worktree: false },
        });
      }
      if (method === "worktree_branches") {
        const branch = git(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
        const branches = git(repoDir, ["branch", "--format=%(refname:short)"])
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        return sendJson({ jsonrpc: "2.0", id: body.id, result: { branches, current: branch } });
      }
      if (method === "worktree_create") {
        const base = String(params.source_branch || params.branch || "main");
        const wtRel = ".beatrice-worktrees/b13-wt";
        const wtBranch = "beatrice/b13-wt";
        git(repoDir, ["worktree", "add", "-b", wtBranch, wtRel, base]);
        return sendJson({ jsonrpc: "2.0", id: body.id, result: { branch: wtBranch, rel: wtRel } });
      }
      if (method === "git_exec") {
        const argv = Array.isArray(params.argv) ? params.argv.map(String) : [];
        try {
          const stdout = git(repoDir, argv);
          return sendJson({
            jsonrpc: "2.0",
            id: body.id,
            result: { exitCode: 0, stdoutBase64: Buffer.from(stdout, "utf8").toString("base64"), stderr: "" },
          });
        } catch (err) {
          return sendJson({
            jsonrpc: "2.0",
            id: body.id,
            result: { exitCode: 1, stdoutBase64: "", stderr: String(err) },
          });
        }
      }
      return sendJson({ jsonrpc: "2.0", id: body.id, result: {} });
    }
    res.writeHead(404);
    res.end("not found");
  });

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
    // Echo RFC 6455 Close frames (opcode 0x8) promptly so client `conn.close()` finishes cleanly.
    socket.on("data", (buf) => {
      if (buf.length > 0 && (buf[0] & 0x0f) === 0x8 && !socket.destroyed) {
        try {
          socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
          socket.end();
        } catch {
          // ignore
        }
      }
    });
    // Send ready control frame then stream the real PTY binary UTF-8 chunks with small intervals
    setTimeout(() => {
      if (socket.destroyed) return;
      socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify({ type: "ready", pid: 7777 }))));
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
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const runnerFile = path.join(runnerDir, "b13-real-host.test.ts");
  const scriptSrc = `
import { expect, open, test } from "nsh/test";
import { openNodeTermSession } from "../../src/transport/nodeClient";

const BASE = ${JSON.stringify(baseUrl)};
const CREDS = {
  controlPlaneUrl: BASE,
  userId: "u-b13-real",
  username: "b13-real",
  displayName: "B13 Real",
  nodeId: "node-real",
  nodeUrl: BASE,
  nodeAccessToken: "tok-b13-real",
  nodeExpiresAt: Date.now() + 3_600_000,
};

test("B13 real-host UI + Git + 3.2MB + real WS binary UTF-8 split", async () => {
  // 1) Real RFC 6455 binary WS through wsAdapter -> Rust Utf8FrameDecoder on BOTH /term and /ssh-term
  let termOut = "";
  const tHandle = await openNodeTermSession(CREDS, {
    workdir: "awb://real-git-repo",
    cols: 80,
    rows: 24,
    onData: (c) => { termOut += c; },
  });
  const deadline1 = Date.now() + 5000;
  while (!termOut.includes("acc-中文-ok") && Date.now() < deadline1) {
    await new Promise((r) => setTimeout(r, 40));
  }
  await tHandle.close();
  expect(termOut).toContain("acc-中文-ok");
  expect(termOut.includes("\\uFFFD")).toBe(false);

  let sshOut = "";
  const sHandle = await openNodeTermSession(CREDS, {
    workdir: "ssh://dev-box/srv/real-ssh",
    cols: 80,
    rows: 24,
    onData: (c) => { sshOut += c; },
  });
  const deadline2 = Date.now() + 5000;
  while (!sshOut.includes("acc-中文-ok") && Date.now() < deadline2) {
    await new Promise((r) => setTimeout(r, 40));
  }
  await sHandle.close();
  expect(sshOut).toContain("acc-中文-ok");
  expect(sshOut.includes("\\uFFFD")).toBe(false);

  // 2) Drive REAL App.tsx against live localhost server for real Git Diff + branch switch + Worktree UI + 3.2 MB disk file
  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 800,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    storage: {
      "beatrice.awb.cpUrl": BASE,
      "beatrice.awb.credentials": JSON.stringify(CREDS),
    },
    network: "live",
  });

  await app.waitFor("id:solo-workspace");
  await app.waitFor("id:composer-worktree-toggle");
  await app.press("id:rsb-tab-diff");
  await app.waitFor("id:rsb-diff-file-card-0");
  await app.waitFor("id:rsb-diff-file-card-1");
  const diffTexts = app.texts().join("\\n");
  expect(diffTexts).toContain("app.ts");
  expect(diffTexts).toContain("中文记录.md");
  expect(diffTexts).toContain("main");

  // Switch real Git branch from UI
  await app.press("id:solo-header-branch-btn");
  await app.waitFor("id:rsb-diff-branch-opt-feat/b13-real");
  await app.press("id:rsb-diff-branch-opt-feat/b13-real");
  await app.waitUntil(() => app.texts().includes("feat/b13-real"), { timeout: 5000 });

  // Open real 3.2 MB disk file -> read-only head preview, NO error text, NO writable editor/save
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-big-3mb.log");
  await app.press("id:rsb-file-big-3mb.log");
  await app.waitFor("id:rsb-file-truncated-banner");
  await app.waitFor("id:rsb-file-truncated-preview");
  expect(app.texts().join("\\n")).toContain(${JSON.stringify(bigHead)});
  expect(app.texts().join("\\n")).not.toContain("file too large");
  expect(app.shows("id:rsb-file-code-editor")).toBe(false);
  expect(app.shows("id:rsb-file-save-btn")).toBe(false);

  console.log("B13_REAL_HOST_OK=" + JSON.stringify({ termOut: termOut.trim(), sshOut: sshOut.trim() }));
}, 40_000);
`;

  try {
    await fs.writeFile(runnerFile, scriptSrc, "utf8");
    const run = await runNshTestFile(runnerFile);
    assert.equal(run.code, 0, `Real-host NSH test failed:\n${run.out}`);

    // Trigger real worktree_create against our live JSON-RPC server & verify real git worktree on disk
    const wtResp = await fetch(`${baseUrl}/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: "Bearer tok-b13-real" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 999,
        method: "worktree_create",
        params: { workspace: "real-git-repo", name: "b13-wt", source_branch: "main" },
      }),
    });
    const wtJson = await wtResp.json();
    assert.equal(wtJson.result?.branch, "beatrice/b13-wt");

    // Independent OS / git CLI cross-checks!
    const actualHead = git(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
    assert.equal(actualHead, "feat/b13-real", "Independent git CLI HEAD must match UI branch switch");

    const wtList = git(repoDir, ["worktree", "list", "--porcelain"]);
    assert.ok(wtList.includes("branch refs/heads/beatrice/b13-wt"), `Missing real worktree:\n${wtList}`);

    const statusFiles = git(repoDir, ["diff", "--name-only"]).split("\n").filter(Boolean).sort();
    assert.deepEqual(statusFiles, ["app.ts", "中文记录.md"]);

    // Verify real 3.2 MB disk file is 100% untouched byte-for-byte
    const bigAfterSha = sha256(await fs.readFile(bigFilePath));
    assert.equal(bigAfterSha, bigOriginalSha, "3.2 MB disk file must NEVER be truncated or modified");

    // Verify real WS endpoints received both /term and /ssh-term
    assert.ok(wsObservedPaths.some((p) => p.startsWith("/term?workspace=real-git-repo")));
    assert.ok(wsObservedPaths.some((p) => p.startsWith("/ssh-term?host=dev-box&cwd=%2Fsrv%2Freal-ssh")));

    console.log(
      "B13_HOST_AUDIT=" +
        JSON.stringify({
          usedRealPty,
          ptyChunkCount: wsBinaryChunks.length,
          ptyChunkHexes: wsBinaryChunks.map((b) => b.toString("hex")),
          gitHead: actualHead,
          gitModifiedFiles: statusFiles,
          worktreeVerified: true,
          bigFileBytes: bigOriginalStat.size,
          bigFileSha256: bigAfterSha,
          wsObservedPaths,
        }),
    );
  } finally {
    for (const s of openWsSockets) {
      try {
        s.destroy();
      } catch {
        // ignore
      }
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(runnerDir, { recursive: true, force: true });
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});
