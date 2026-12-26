import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeRepo, evaluateAgainstBaseline, stripComments } from './arch-guard.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function writeFiles(root, map) {
  for (const [rel, content] of Object.entries(map)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
}

function makeTempRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-guard-test-'));
  writeFiles(dir, files);
  return dir;
}

test('stripComments removes line and block comments without corrupting URLs in strings', () => {
  const input = [
    'const url = "https://example.com/a//b/*c*/"; // trailing comment',
    '/* block comment with import "./fake" */',
    'import { ok } from "./real";',
  ].join('\n');
  const clean = stripComments(input);
  assert.match(clean, /https:\/\/example\.com\/a\/\/b\/\*c\*\//);
  assert.doesNotMatch(clean, /\.\/fake/);
  assert.match(clean, /\.\/real/);
});

test('arch-guard passes clean layered graph and rejects any new reverse-layer import', () => {
  const dir = makeTempRepo({
    'App.tsx': 'import { run } from "./src/app/boot";\nexport const x = run;\n',
    'src/app/boot.ts': 'import { Page } from "../features/page";\nexport const run = () => Page;\n',
    'src/features/page.tsx': 'import { Btn } from "../components/btn";\nimport { store } from "../state/store";\nexport const Page = [Btn, store];\n',
    'src/components/btn.tsx': 'import { util } from "../utils/u";\nexport const Btn = util;\n',
    'src/state/store.ts': 'import { fetchApi } from "../transport/api";\nexport const store = fetchApi;\n',
    'src/transport/api.ts': 'import { util } from "../utils/u";\nexport const fetchApi = util;\n',
    'src/utils/u.ts': 'export const util = 1;\n',
  });
  try {
    const baseAnalysis = analyzeRepo(dir, []);
    assert.equal(baseAnalysis.summary.cycleCount, 0);
    assert.equal(baseAnalysis.summary.totalReverseEdges, 0);
    assert.equal(baseAnalysis.summary.eagerStartupFiles, 7);

    const baseline = {
      maxCycleCount: 0,
      cycles: [],
      reverseEdges: [],
    };
    assert.equal(evaluateAgainstBaseline(baseAnalysis, baseline).ok, true);

    // Adding a `import type` from state -> features is NOT a runtime reverse edge
    writeFiles(dir, {
      'src/state/store.ts':
        'import type { Page } from "../features/page";\nimport { fetchApi } from "../transport/api";\nexport type P = typeof Page;\nexport const store = fetchApi;\n',
    });
    assert.equal(evaluateAgainstBaseline(analyzeRepo(dir, []), baseline).ok, true);

    // Growing eager startup lines/files without violating layers or lazy-split boundaries MUST pass
    writeFiles(dir, {
      'src/utils/helper.ts': 'export const helper = 2;\n// extra line 1\n// extra line 2\n',
      'App.tsx': 'import { run } from "./src/app/boot";\nimport { helper } from "./src/utils/helper";\nexport const x = [run, helper];\n',
    });
    assert.equal(evaluateAgainstBaseline(analyzeRepo(dir, []), baseline).ok, true);

    // Adding a runtime reverse import from transport -> state MUST fail
    writeFiles(dir, {
      'src/transport/api.ts':
        'import { store } from "../state/store";\nimport { util } from "../utils/u";\nexport const fetchApi = [store, util];\n',
    });
    const res = evaluateAgainstBaseline(analyzeRepo(dir, []), baseline);
    assert.equal(res.ok, false);
    assert.ok(res.newReverseEdges.includes('src/transport/api.ts -> src/state/store.ts'));
    assert.ok(res.newOrExpandedCycles.length >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('arch-guard rejects unregistered src/ directories and maps src/team/ to L4', () => {
  const dir = makeTempRepo({
    'App.tsx': 'import { Page } from "./src/features/team/page";\nexport const x = Page;\n',
    'src/features/team/page.tsx': 'import { catalog } from "../../team/spaceCatalog";\nexport const Page = catalog;\n',
    'src/team/spaceCatalog.ts': 'export const catalog = {};\n',
  });
  try {
    const baseline = { maxCycleCount: 0, cycles: [], reverseEdges: [] };
    // features(L2) -> team(L4) is valid downward layering
    assert.equal(evaluateAgainstBaseline(analyzeRepo(dir, []), baseline).ok, true);

    // team(L4) -> features(L2) MUST be caught as reverse-layer violation
    writeFiles(dir, {
      'src/team/spaceCatalog.ts': 'import { Page } from "../features/team/page";\nexport const catalog = Page;\n',
    });
    const teamRev = evaluateAgainstBaseline(analyzeRepo(dir, []), baseline);
    assert.equal(teamRev.ok, false);
    assert.ok(teamRev.newReverseEdges.includes('src/team/spaceCatalog.ts -> src/features/team/page.tsx'));

    // Restore valid team file and create an unregistered src/domain/ directory importing team page
    writeFiles(dir, {
      'src/team/spaceCatalog.ts': 'export const catalog = {};\n',
      'src/domain/leak.ts': 'import { Page } from "../features/team/page";\nexport const leak = Page;\n',
    });
    const unregDir = evaluateAgainstBaseline(analyzeRepo(dir, []), baseline);
    assert.equal(unregDir.ok, false);
    assert.deepEqual(unregDir.unregisteredSrcEntries, ['src/domain/']);
    assert.ok(unregDir.errors.some((e) => e.includes('Unregistered src/ directory') && e.includes('src/domain/')));

    // Stray top-level file directly under src/ MUST also fail
    fs.rmSync(path.join(dir, 'src/domain'), { recursive: true, force: true });
    writeFiles(dir, { 'src/orphan.ts': 'export const orphan = 1;\n' });
    const unregFile = evaluateAgainstBaseline(analyzeRepo(dir, []), baseline);
    assert.equal(unregFile.ok, false);
    assert.deepEqual(unregFile.unregisteredSrcEntries, ['src/orphan.ts']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('arch-guard fails when eliminated baseline reverse imports or cycles are not pruned', () => {
  const dir = makeTempRepo({
    'App.tsx': 'import { store } from "./src/state/store";\nexport const x = store;\n',
    'src/state/store.ts': 'import { util } from "../utils/u";\nexport const store = util;\n',
    'src/utils/u.ts': 'export const util = 1;\n',
  });
  try {
    const staleBaseline = {
      maxCycleCount: 1,
      cycles: [['src/state/store.ts', 'src/utils/u.ts']],
      reverseEdges: ['src/utils/u.ts -> src/state/store.ts'],
    };
    const res = evaluateAgainstBaseline(analyzeRepo(dir, []), staleBaseline);
    assert.equal(res.ok, false);
    assert.deepEqual(res.staleReverseEdges, ['src/utils/u.ts -> src/state/store.ts']);
    assert.equal(res.staleCycles.length, 1);
    assert.ok(res.errors.some((e) => e.includes('Stale baseline reverse import already eliminated')));
    assert.ok(res.errors.some((e) => e.includes('Stale baseline circular dependency already eliminated')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('arch-guard catches lazy-split target pulled into static App.tsx imports and case collisions', () => {
  const dir = makeTempRepo({
    'App.tsx': 'export const load = () => import("./src/features/settings/SettingsView");\n',
    'src/features/settings/SettingsView.tsx': 'export const SettingsView = () => null;\n',
  });
  try {
    const lazy = ['src/features/settings/SettingsView.tsx'];
    const clean = analyzeRepo(dir, lazy);
    assert.equal(clean.leakedLazyTargets.length, 0);
    assert.equal(clean.summary.eagerStartupFiles, 1);

    const baseline = {
      maxCycleCount: 0,
      cycles: [],
      reverseEdges: [],
    };
    assert.equal(evaluateAgainstBaseline(clean, baseline).ok, true);

    // Pulling SettingsView statically into App.tsx MUST fail
    writeFiles(dir, {
      'App.tsx': 'import { SettingsView } from "./src/features/settings/SettingsView";\nexport const x = SettingsView;\n',
    });
    const leaked = evaluateAgainstBaseline(analyzeRepo(dir, lazy), baseline);
    assert.equal(leaked.ok, false);
    assert.ok(leaked.errors.some((e) => e.includes('Lazy-split target pulled back')));

    // Case-insensitive filename collision in the same directory MUST fail (Linux fs allows both)
    writeFiles(dir, {
      'src/features/settings/settingsview.tsx': 'export const dup = 1;\n',
    });
    const col = evaluateAgainstBaseline(analyzeRepo(dir, lazy), baseline);
    assert.ok(col.errors.some((e) => e.includes('Case-insensitive filename collision')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('arch-guard passes on real beatrice-client-nsh repository against committed baseline', () => {
  const baselinePath = path.join(__dirname, 'arch-guard-baseline.json');
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  assert.equal('eagerStartup' in baseline, false, 'eagerStartup file/line caps must not be present in baseline');
  const analysis = analyzeRepo(REPO_ROOT, baseline.lazySplitTargets);
  const res = evaluateAgainstBaseline(analysis, baseline);
  assert.equal(res.ok, true, `Unexpected architecture violations:\n${res.errors.join('\n')}`);
  assert.equal(analysis.unregisteredSrcEntries.length, 0);
  assert.equal(analysis.leakedLazyTargets.length, 0);
  assert.equal(analysis.caseCollisions.length, 0);
  assert.equal(res.staleReverseEdges.length, 0);
  assert.equal(res.staleCycles.length, 0);
});
