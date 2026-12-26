/**
 * [INPUT]: Two separate OS-level `nsh test` invocations targeting the same isolated disk SQLite database
 * [OUTPUT]: Independent OS process exit codes and full verification of S02 write -> exit -> restart -> remote history reconciliation (Batch 9 Supplemental Task C §2.C.3)
 * [POS]: Cross-process Node test script under scripts/
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PHASES_MODULE = path.join(REPO_ROOT, 'src', 'protocol', 'fixtures', 's02CrossProcessPhases.ts');
const NSH_BIN = process.platform === 'win32' ? 'nsh.exe' : 'nsh';

function runS02Process(runnerDir, dbPath, phaseFnName, label) {
  const runnerPath = path.join(runnerDir, `${label}.test.ts`);
  const relImport = path.relative(runnerDir, PHASES_MODULE).replace(/\\/g, '/').replace(/\.ts$/, '');
  const importPath = relImport.startsWith('.') ? relImport : `./${relImport}`;
  const source = [
    'import { expect, test } from "nsh/test";',
    'import { BeatriceStore } from "beatrice-native";',
    `import { ${phaseFnName} } from ${JSON.stringify(importPath)};`,
    `test(${JSON.stringify(label)}, async () => {`,
    `  const store = BeatriceStore.openPath(${JSON.stringify(dbPath)});`,
    '  expect(store.schemaVersion()).toBe("2");',
    `  await ${phaseFnName}(store);`,
    '});',
    '',
  ].join('\n');
  fs.writeFileSync(runnerPath, source, 'utf8');

  const res = spawnSync(NSH_BIN, ['test', runnerPath], {
    cwd: REPO_ROOT,
    env: { ...process.env },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return res;
}

test('Task C §2.C.3 S02 cross-process SQLite: Process 1 writes & exits -> Process 2 boots same DB and reconciles simulated remote history', () => {
  const tmpDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beatrice-s02-xproc-'));
  const nshDir = path.join(REPO_ROOT, '.nsh');
  fs.mkdirSync(nshDir, { recursive: true });
  const runnerDir = fs.mkdtempSync(path.join(nshDir, 'tmp-s02-xproc-'));
  const dbPath = path.join(tmpDbDir, 's02-isolated.sqlite');

  try {
    // OS Process 1: sendSoloMessage (double-space, interrupted turn, multiline) -> flush SQLite -> EXIT
    const p1 = runS02Process(runnerDir, dbPath, 'runS02Process1Write', 's02-xproc-process1-write');
    console.log(`S02_XPROC_PROCESS1_EXIT=${p1.status}`);
    const p1Marker = `${p1.stdout}\n${p1.stderr}`.match(/S02_XPROC_P1=[^\r\n]+/)?.[0] ?? null;
    if (p1Marker) console.log(p1Marker);
    assert.equal(
      p1.status,
      0,
      `Process 1 failed (exit=${p1.status}):\nSTDOUT:\n${p1.stdout}\nSTDERR:\n${p1.stderr}`,
    );
    assert.ok(p1Marker, 'Expected Process 1 structured S02_XPROC_P1 output');

    // Verify genuine SQLite3 file persisted on disk between OS processes
    assert.equal(fs.existsSync(dbPath), true, 'SQLite file must exist after Process 1 exits');
    const stat = fs.statSync(dbPath);
    assert.ok(stat.size > 0, `Expected non-empty SQLite file, got ${stat.size} bytes`);
    const header = Buffer.alloc(16);
    const fd = fs.openSync(dbPath, 'r');
    try {
      fs.readSync(fd, header, 0, 16, 0);
    } finally {
      fs.closeSync(fd);
    }
    assert.equal(header.toString('utf8'), 'SQLite format 3\0');

    // OS Process 2: fresh OS process boots same SQLite DB -> hydrates -> reconciles remote JSONL (twice) -> EXIT
    const p2 = runS02Process(
      runnerDir,
      dbPath,
      'runS02Process2HydrateAndReconcile',
      's02-xproc-process2-reconcile',
    );
    console.log(`S02_XPROC_PROCESS2_EXIT=${p2.status}`);
    const p2Marker = `${p2.stdout}\n${p2.stderr}`.match(/S02_XPROC_P2=[^\r\n]+/)?.[0] ?? null;
    if (p2Marker) console.log(p2Marker);
    assert.equal(
      p2.status,
      0,
      `Process 2 failed (exit=${p2.status}):\nSTDOUT:\n${p2.stdout}\nSTDERR:\n${p2.stderr}`,
    );
    assert.ok(p2Marker, 'Expected Process 2 structured S02_XPROC_P2 output');
  } finally {
    fs.rmSync(tmpDbDir, { recursive: true, force: true });
    fs.rmSync(runnerDir, { recursive: true, force: true });
  }
});
