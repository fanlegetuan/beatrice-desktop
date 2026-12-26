import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkBundleBudget, measureSplitBuildDir } from './bundle-budget.mjs';

function makeFakeBuild(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-budget-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

test('measureSplitBuildDir separates transitive eager imports from deferred chunks and enforces budget', () => {
  const dir = makeFakeBuild({
    'bundle.js': 'import { core } from "./appStore.js"; console.log(core); export const go = () => import("./SettingsView.js");',
    'bundle.nshc': 'x'.repeat(200),
    'appStore.js': 'export const core = 1;',
    'appStore.nshc': 'y'.repeat(300),
    'SettingsView.js': 'export const SettingsView = () => null;',
    'SettingsView.nshc': 'z'.repeat(150),
    'TeamWorkspace.js': 'export const TeamWorkspace = () => null;',
    'TeamWorkspace.nshc': 'w'.repeat(400),
    'wallpaperAssets.js': 'export const W = [];',
    'wallpaperAssets.nshc': 'v'.repeat(50),
    'assets/a.png': 'png',
    'assets/sub/b.png': 'png',
  });

  try {
    const metrics = measureSplitBuildDir(dir);
    assert.equal(metrics.chunkCount, 5);
    assert.equal(metrics.eagerChunkCount, 2);
    assert.equal(metrics.deferredChunkCount, 3);
    assert.equal(metrics.entryNshcBytes, 200);
    assert.equal(metrics.totalEagerNshcBytes, 500);
    assert.equal(metrics.totalDeferredNshcBytes, 600);
    assert.equal(metrics.assetCount, 2);

    const budget = {
      maxEntryJsBytes: 500,
      maxEntryNshcBytes: 250,
      maxTotalEagerJsBytes: 600,
      maxTotalEagerNshcBytes: 550,
      minDeferredChunks: 3,
      maxAssetCount: 2,
      mustStayDeferredPrefixes: ['SettingsView', 'TeamWorkspace', 'wallpaperAssets'],
    };
    assert.equal(checkBundleBudget(metrics, budget).ok, true);

    // If SettingsView gets statically imported by bundle.js, budget MUST fail
    fs.writeFileSync(
      path.join(dir, 'bundle.js'),
      'import { core } from "./appStore.js"; import { SettingsView } from "./SettingsView.js"; console.log(core, SettingsView);',
    );
    const regressed = checkBundleBudget(measureSplitBuildDir(dir), budget);
    assert.equal(regressed.ok, false);
    assert.ok(regressed.errors.some((e) => e.includes('SettingsView')));
    assert.ok(regressed.errors.some((e) => e.includes('Total eager startup bytecode')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
