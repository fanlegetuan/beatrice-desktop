import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PHASES_MODULE = path.join(REPO_ROOT, 'src', 'protocol', 'fixtures', 'diskPersistencePhases.ts');
const NSH_BIN = process.platform === 'win32' ? 'nsh.exe' : 'nsh';

function runIsolatedDiskPhaseProcess(runnerDir, dbPath, phaseFnName, label) {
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
  assert.equal(
    res.status,
    0,
    `OS process for ${label} failed (exit=${res.status}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`,
  );
  assert.match(
    `${res.stdout}\n${res.stderr}`,
    new RegExp(label),
    `Expected ${label} test case to execute inside its own OS process`,
  );
  return res;
}

test('Task 4 real disk SQLite: data recovery across 3 separate OS process exits/restarts and A->B->A account isolation', () => {
  const tmpDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beatrice-disk-sqlite-e2e-'));
  const nshDir = path.join(REPO_ROOT, '.nsh');
  fs.mkdirSync(nshDir, { recursive: true });
  const runnerDir = fs.mkdtempSync(path.join(nshDir, 'tmp-disk-persist-'));
  const dbPath = path.join(tmpDbDir, 'isolated-beatrice.sqlite');
  try {
    // OS Process 1: Account A multi-page Chinese hydrate + incomplete reject -> switch A->B -> switch B->A + live turn -> OS process EXITS
    runIsolatedDiskPhaseProcess(runnerDir, dbPath, 'runDiskPersistencePhase1', 'disk-sqlite-process1-write');

    // Assert real SQLite3 file exists on disk with valid 16-byte SQLite header ("SQLite format 3\0")
    assert.equal(fs.existsSync(dbPath), true, 'Isolated disk SQLite database file must exist after Process 1 exits');
    const stat = fs.statSync(dbPath);
    assert.ok(stat.size > 0, `Expected non-empty SQLite file on disk, got ${stat.size} bytes`);
    const header = Buffer.alloc(16);
    const fd = fs.openSync(dbPath, 'r');
    try {
      fs.readSync(fd, header, 0, 16, 0);
    } finally {
      fs.closeSync(fd);
    }
    assert.equal(header.toString('utf8'), 'SQLite format 3\0');

    // OS Process 2 (fresh OS process after Process 1 exited): cold-hydrate A & B from disk SQLite, verify zero cross-leakage, delete B's colliding session -> OS process EXITS
    runIsolatedDiskPhaseProcess(runnerDir, dbPath, 'runDiskPersistencePhase2', 'disk-sqlite-process2-restart-and-delete-b');

    // OS Process 3 (fresh OS process after Process 2 exited): verify B's deletion persisted and A's colliding session survived intact
    runIsolatedDiskPhaseProcess(runnerDir, dbPath, 'runDiskPersistencePhase3', 'disk-sqlite-process3-restart-post-delete');
  } finally {
    fs.rmSync(tmpDbDir, { recursive: true, force: true });
    fs.rmSync(runnerDir, { recursive: true, force: true });
  }
});
