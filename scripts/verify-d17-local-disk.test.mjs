/**
 * Real-disk isolated temporary directory D-17 (W03 + F09) verification:
 * 1. Direct OS isolated disk byte/permission sanity check.
 * 2. F09 end-to-end UI -> live localhost HTTP JSON-RPC server -> real isolated `os.tmpdir()` disk:
 *    drives the real `App.tsx` `<Editor>` & Save button against UTF-8 Chinese, LF, CRLF
 *    (verifying upstream `fileSaveCoordinator.ts:32` CRLF preservation), no-trailing-newline,
 *    and injected read-only write failure (`chmod 0o444` / EACCES) + retry, recording separately:
 *    (a) actual UI `fs_write` request payload & path, (b) raw disk bytes & SHA-256, (c) reopened UI text.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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

function countLineEndings(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const bareLf = (text.replace(/\r\n/g, "").match(/\n/g) || []).length;
  return { crlf, bareLf };
}

test("W03 (D-17): real isolated temp directory file edit, failure preservation, save, close, reopen exact byte verification", async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "beatrice-d17-isolated-"));
  try {
    const filePath = path.join(tmpRoot, "synthetic-d17.txt");
    const original = "line-1: ASCII\nline-2: 中文与特殊字符 © ✓\n";
    await fs.writeFile(filePath, original, "utf8");

    const readInitial = await fs.readFile(filePath, "utf8");
    assert.equal(readInitial, original);

    const edited = `${original}line-3: 保存前编辑内容 (Batch 12 D-17)\nline-4: trailing-utf8-你好世界\n`;
    const expectedSha = sha256(Buffer.from(edited, "utf8"));

    await fs.chmod(filePath, 0o444);
    let writeRejected = false;
    if (process.getuid?.() !== 0 && process.platform !== "win32") {
      try {
        await fs.writeFile(filePath, edited, "utf8");
      } catch (err) {
        writeRejected = true;
        assert.match(String(err), /EACCES|EPERM/i);
      }
      assert.equal(writeRejected, true, "read-only file write must fail instead of silently succeeding");
      assert.equal(await fs.readFile(filePath, "utf8"), original);
    }

    await fs.chmod(filePath, 0o644);
    await fs.writeFile(filePath, edited, "utf8");

    const reopenedBuf = await fs.readFile(filePath);
    assert.equal(reopenedBuf.toString("utf8"), edited);
    assert.equal(sha256(reopenedBuf), expectedSha);
    assert.equal(reopenedBuf.byteLength, Buffer.byteLength(edited, "utf8"));
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test("F09 (D-17 UI -> real local HTTP JSON-RPC -> isolated disk): UTF-8, LF, CRLF, no-trailing-newline, and write-failure disk protection", async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "beatrice-f09-ui-disk-"));
  const nshDir = path.join(REPO_ROOT, ".nsh");
  await fs.mkdir(nshDir, { recursive: true });
  const runnerDir = await fs.mkdtemp(path.join(nshDir, "tmp-f09-disk-"));

  const seedFiles = {
    "lf-utf8.txt": "line-1-lf\n中文第二行 © ✓\n",
    "crlf-utf8.txt": "line-1-crlf\r\n中文CRLF行\r\n",
    "no-trailing.txt": "no-eol-中文",
    "fault-readonly.txt": "protected-original-内容\n",
  };

  for (const [name, content] of Object.entries(seedFiles)) {
    await fs.writeFile(path.join(tmpRoot, name), content, "utf8");
  }
  const faultPath = path.join(tmpRoot, "fault-readonly.txt");
  const faultOriginalBuf = await fs.readFile(faultPath);
  const faultOriginalSha = sha256(faultOriginalBuf);
  let blockFaultFileWrite = true;
  let diskProtectedAfterFailure = false;
  await fs.chmod(faultPath, 0o444);

  const recordedWrites = [];

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const url = req.url || "/";
    const sendJson = (obj, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(obj));
    };

    if (req.method === "POST" && url === "/auth/node-token") {
      return sendJson({
        user_id: "u-f09",
        username: "f09-disk",
        display_name: "F09 Real Disk",
        node_id: "node-local-f09",
        node_url: `http://127.0.0.1:${server.address().port}`,
        node_access_token: "tok-f09",
        node_expires_at: Date.now() + 3_600_000,
      });
    }
    if (req.method === "GET" && url === "/team/v1/spaces") return sendJson({ spaces: [] });
    if (req.method === "GET" && url === "/team/v1/usage/summary") return sendJson({});
    if (req.method === "GET" && url === "/team/v1/quotas") return sendJson({});
    if (req.method === "GET" && url === "/health") return sendJson({ ok: true });
    if (req.method === "POST" && url === "/_test/unblock-readonly") {
      blockFaultFileWrite = false;
      await fs.chmod(faultPath, 0o644);
      return sendJson({ ok: true });
    }
    if (req.method === "POST" && url === "/rpc") {
      const rpc = JSON.parse(rawBody || "{}");
      const method = rpc.method || "";
      const params = rpc.params || {};
      const ok = (result) => sendJson({ jsonrpc: "2.0", id: rpc.id, result });
      const fail = (message) => sendJson({ jsonrpc: "2.0", id: rpc.id, error: { code: -32001, message } });

      if (method === "workspace_list") {
        return ok({ workspaces: [{ name: "isolated-disk", path: "awb://isolated-disk", is_default: true }] });
      }
      if (method === "ssh_project_list") return ok({ projects: [] });
      if (method === "ssh_list_hosts") return ok({ hosts: [] });
      if (method === "capabilities") {
        return ok({
          claude_code: { models: [], permissionModes: ["default"] },
          codex: { models: [], permissionModes: ["default"] },
        });
      }
      if (method === "fs_list") {
        const names = (await fs.readdir(tmpRoot)).sort();
        const entries = [];
        for (const name of names) {
          const st = await fs.stat(path.join(tmpRoot, name));
          entries.push({ name, path: name, type: "file", size: st.size });
        }
        return ok({ entries });
      }
      if (method === "fs_read") {
        const rel = path.basename(String(params.path || ""));
        const full = path.join(tmpRoot, rel);
        try {
          const buf = await fs.readFile(full);
          return ok({ path: rel, content: buf.toString("utf8"), size: buf.byteLength });
        } catch (err) {
          return fail(String(err));
        }
      }
      if (method === "fs_write") {
        const rel = path.basename(String(params.path || ""));
        const content = String(params.content ?? "");
        const full = path.join(tmpRoot, rel);
        const rec = {
          method,
          path: rel,
          content,
          byteLength: Buffer.byteLength(content, "utf8"),
          eol: countLineEndings(content),
          endsWithLf: content.endsWith("\n"),
          endsWithCrlf: content.endsWith("\r\n"),
          ok: false,
          error: null,
        };
        try {
          if (rel === "fault-readonly.txt" && blockFaultFileWrite) {
            // Exercise real OS permission error when non-root on POSIX, verify disk bytes stayed untouched,
            // then lift read-only so the user's explicit retry succeeds on the next save attempt.
            let writeErr = null;
            if (process.getuid?.() !== 0 && process.platform !== "win32") {
              try {
                await fs.writeFile(full, content, "utf8");
              } catch (osErr) {
                writeErr = osErr;
              }
            }
            const diskBufAfterFail = await fs.readFile(full);
            diskProtectedAfterFailure = sha256(diskBufAfterFail) === faultOriginalSha;
            blockFaultFileWrite = false;
            await fs.chmod(faultPath, 0o644);
            throw writeErr ?? new Error("EACCES: permission denied (read-only isolated file)");
          }
          await fs.writeFile(full, content, "utf8");
          rec.ok = true;
          recordedWrites.push(rec);
          return ok({ ok: true });
        } catch (err) {
          rec.error = err instanceof Error ? err.message : String(err);
          recordedWrites.push(rec);
          return fail(rec.error);
        }
      }
      return ok({});
    }
    res.writeHead(404);
    res.end("not found");
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const appRel = path.relative(runnerDir, path.join(REPO_ROOT, "App.tsx")).replace(/\\/g, "/");
    const runnerPath = path.join(runnerDir, "f09-ui-disk.test.ts");

    const runnerSource = `
import { expect, open, test } from "nsh/test";

const BASE = ${JSON.stringify(baseUrl)};

test("f09-ui-real-disk-driver", async () => {
  const creds = {
    controlPlaneUrl: BASE,
    userId: "u-f09",
    username: "f09-disk",
    displayName: "F09 Real Disk",
    nodeId: "node-local-f09",
    nodeUrl: BASE,
    nodeAccessToken: "tok-f09",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  await using app = await open(${JSON.stringify(appRel)}, {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
    network: "live",
    storage: {
      "beatrice.awb.cpUrl": BASE,
      "beatrice.awb.credentials": JSON.stringify(creds),
    },
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:rsb-tab-files");
  await app.waitFor("id:rsb-file-lf-utf8.txt");

  const uiReport: Record<string, unknown> = {};

  async function editSaveReopen(filename: string, prefixText: string) {
    await app.press("id:rsb-file-" + filename);
    await app.waitFor("id:rsb-file-code-editor");
    const opened = app.value("id:rsb-file-code-editor") ?? "";
    expect(app.shows("id:rsb-file-save-btn")).toBe(false);
    await app.type("id:rsb-file-code-editor", prefixText);
    await app.waitFor("id:rsb-file-save-btn");
    const edited = app.value("id:rsb-file-code-editor") ?? "";
    await app.press("id:rsb-file-save-btn");
    await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
    await app.press("id:rsb-file-close-btn");
    await app.waitFor("id:rsb-file-preview", { state: "gone" });
    await app.press("id:rsb-file-" + filename);
    await app.waitFor("id:rsb-file-code-editor");
    const reopened = app.value("id:rsb-file-code-editor") ?? "";
    expect(reopened).toBe(edited);
    await app.press("id:rsb-file-close-btn");
    await app.waitFor("id:rsb-file-preview", { state: "gone" });
    return { opened, edited, reopened };
  }

  uiReport["lf-utf8.txt"] = await editSaveReopen("lf-utf8.txt", "新增LF行-中文\\n");
  uiReport["crlf-utf8.txt"] = await editSaveReopen("crlf-utf8.txt", "新增CRLF行-中文\\n");
  uiReport["no-trailing.txt"] = await editSaveReopen("no-trailing.txt", "前缀无换行-");

  // Fault-readonly file: first save fails & shows error + preserves draft; unblock -> retry succeeds -> reopen matches
  await app.press("id:rsb-file-fault-readonly.txt");
  await app.waitFor("id:rsb-file-code-editor");
  await app.type("id:rsb-file-code-editor", "只读故障重试-");
  await app.waitFor("id:rsb-file-save-btn");
  const faultDraft = app.value("id:rsb-file-code-editor") ?? "";
  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-error");
  expect(app.texts().some((t) => t.includes("EACCES"))).toBe(true);
  expect(app.value("id:rsb-file-code-editor")).toBe(faultDraft);
  expect(app.shows("id:rsb-file-save-btn")).toBe(true);

  await app.press("id:rsb-file-save-btn");
  await app.waitFor("id:rsb-file-save-btn", { state: "gone" });
  expect(app.shows("id:rsb-file-save-error")).toBe(false);
  await app.press("id:rsb-file-close-btn");
  await app.waitFor("id:rsb-file-preview", { state: "gone" });
  await app.press("id:rsb-file-fault-readonly.txt");
  await app.waitFor("id:rsb-file-code-editor");
  const faultReopened = app.value("id:rsb-file-code-editor") ?? "";
  expect(faultReopened).toBe(faultDraft);
  uiReport["fault-readonly.txt"] = { draft: faultDraft, reopened: faultReopened };

  console.log("F09_UI_RECORD=" + JSON.stringify(uiReport));
}, 45_000);
`;
    await fs.writeFile(runnerPath, runnerSource, "utf8");

    const { code, stdout, stderr } = await new Promise((resolve) => {
      const child = spawn(NSH_BIN, ["test", runnerPath], {
        cwd: REPO_ROOT,
        env: { ...process.env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d.toString("utf8")));
      child.stderr.on("data", (d) => (err += d.toString("utf8")));
      child.on("close", (c) => resolve({ code: c, stdout: out, stderr: err }));
    });

    assert.equal(code, 0, `F09 nsh UI driver failed (exit=${code}):\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`);
    const match = `${stdout}\n${stderr}`.match(/F09_UI_RECORD=(\{.*\})/);
    assert.ok(match, `Expected F09_UI_RECORD output from UI test:\n${stdout}\n${stderr}`);
    const uiReport = JSON.parse(match[1]);

    // Verify separately: (1) UI actual fs_write requests, (2) actual disk bytes & SHA-256, (3) reopened UI editor values!
    const lfWrite = recordedWrites.find((w) => w.path === "lf-utf8.txt" && w.ok);
    const lfDiskBuf = await fs.readFile(path.join(tmpRoot, "lf-utf8.txt"));
    const lfDiskStr = lfDiskBuf.toString("utf8");
    assert.ok(lfWrite, "Expected successful fs_write for lf-utf8.txt");
    assert.equal(lfWrite.content, "新增LF行-中文\nline-1-lf\n中文第二行 © ✓\n");
    assert.equal(lfDiskStr, lfWrite.content);
    assert.equal(countLineEndings(lfDiskStr).crlf, 0);
    assert.equal(countLineEndings(lfDiskStr).bareLf, 3);
    assert.equal(lfDiskStr.endsWith("\n"), true);
    assert.equal(uiReport["lf-utf8.txt"].reopened, lfDiskStr);

    // CRLF file: NSH <Editor> normalizes CRLF -> LF internally (identical to upstream Electron CodeMirror 6),
    // and serializeFileContentForBaseline (upstream fileSaveCoordinator.ts:32) restores exact \r\n on disk!
    const crlfWrite = recordedWrites.find((w) => w.path === "crlf-utf8.txt" && w.ok);
    const crlfDiskBuf = await fs.readFile(path.join(tmpRoot, "crlf-utf8.txt"));
    const crlfDiskStr = crlfDiskBuf.toString("utf8");
    assert.ok(crlfWrite, "Expected successful fs_write for crlf-utf8.txt");
    assert.equal(crlfWrite.content, "新增CRLF行-中文\r\nline-1-crlf\r\n中文CRLF行\r\n");
    assert.equal(crlfDiskStr, crlfWrite.content);
    assert.equal(countLineEndings(crlfDiskStr).crlf, 3);
    assert.equal(countLineEndings(crlfDiskStr).bareLf, 0);
    assert.equal(crlfDiskStr.endsWith("\r\n"), true);
    assert.equal(uiReport["crlf-utf8.txt"].reopened, "新增CRLF行-中文\nline-1-crlf\n中文CRLF行\n");

    // No-trailing-newline file: absence of trailing newline preserved byte-for-byte
    const noTrailWrite = recordedWrites.find((w) => w.path === "no-trailing.txt" && w.ok);
    const noTrailDiskBuf = await fs.readFile(path.join(tmpRoot, "no-trailing.txt"));
    const noTrailDiskStr = noTrailDiskBuf.toString("utf8");
    assert.ok(noTrailWrite, "Expected successful fs_write for no-trailing.txt");
    assert.equal(noTrailWrite.content, "前缀无换行-no-eol-中文");
    assert.equal(noTrailDiskStr, noTrailWrite.content);
    assert.equal(noTrailDiskStr.endsWith("\n"), false);
    assert.equal(uiReport["no-trailing.txt"].reopened, noTrailDiskStr);

    // Fault-readonly file: 1st write failed (disk untouched!), 2nd write succeeded after unblock
    const faultWrites = recordedWrites.filter((w) => w.path === "fault-readonly.txt");
    assert.equal(faultWrites.length, 2, `Expected 2 writes (1 failed + 1 retry), got ${faultWrites.length}`);
    assert.equal(faultWrites[0].ok, false);
    assert.match(faultWrites[0].error || "", /EACCES/i);
    assert.equal(diskProtectedAfterFailure, true, "Real disk bytes must remain identical to original after failed write");
    assert.equal(faultWrites[1].ok, true);
    const faultFinalBuf = await fs.readFile(faultPath);
    const faultFinalStr = faultFinalBuf.toString("utf8");
    assert.equal(faultFinalStr, "只读故障重试-protected-original-内容\n");
    assert.notEqual(sha256(faultFinalBuf), faultOriginalSha);
    assert.equal(uiReport["fault-readonly.txt"].reopened, faultFinalStr);

    console.log(
      "F09_DISK_SUMMARY=" +
        JSON.stringify({
          lf: {
            requestEol: lfWrite.eol,
            diskSha: sha256(lfDiskBuf),
            diskBytes: lfDiskBuf.byteLength,
            reopenedMatchesDisk: uiReport["lf-utf8.txt"].reopened === lfDiskStr,
          },
          crlf: {
            requestEol: crlfWrite.eol,
            diskEol: countLineEndings(crlfDiskStr),
            diskSha: sha256(crlfDiskBuf),
            diskBytes: crlfDiskBuf.byteLength,
            uiReopenedNormalizedLf: uiReport["crlf-utf8.txt"].reopened,
          },
          noTrailing: {
            endsWithLf: noTrailDiskStr.endsWith("\n"),
            diskSha: sha256(noTrailDiskBuf),
            reopenedMatchesDisk: uiReport["no-trailing.txt"].reopened === noTrailDiskStr,
          },
          fault: {
            originalSha: faultOriginalSha,
            firstWriteError: faultWrites[0].error,
            retryOk: faultWrites[1].ok,
            finalSha: sha256(faultFinalBuf),
          },
        }),
    );
  } finally {
    await fs.chmod(faultPath, 0o644).catch(() => {});
    server.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
    await fs.rm(runnerDir, { recursive: true, force: true });
  }
});
