#!/usr/bin/env node
/**
 * Architecture & import-graph ratchet guard for beatrice-client-nsh.
 *
 * Enforces the 6-layer dependency direction and Stage 0–6 refactoring invariants:
 *   L1: App.tsx, src/app/
 *   L2: src/features/
 *   L3: src/components/
 *   L4: src/state/, src/team/ (reactive spaceCatalog store)
 *   L5: src/agent/, src/transport/, src/desktop-tools/
 *   L6: src/protocol/, src/utils/, src/theme/, src/i18n/
 *
 * Checks (strict ratchet: new violations fail AND resolved baseline entries must be pruned):
 *   1. Strict `src/` top-level directory registration (any unregistered `src/<dir>/` or top-level `src/*.ts(x)` fails).
 *   2. Runtime circular dependencies (Tarjan SCC, excluding `import type` / `export type`).
 *   3. Reverse-layer runtime imports (`layer(from) > layer(to)`).
 *   4. Static lazy-split boundary guard from `App.tsx` (eager file/line counts reported as telemetry only; byte budgets live in bundle-budget.mjs).
 *   5. Windows case-insensitive filename collision check within every directory.
 *
 * Usage:
 *   node scripts/arch-guard.mjs [--root <dir>] [--baseline <file>] [--json] [--update-baseline]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_BASELINE = path.join(__dirname, 'arch-guard-baseline.json');

export const SRC_LAYER_MAP = Object.freeze({
  app: Object.freeze({ level: 1, name: 'app' }),
  features: Object.freeze({ level: 2, name: 'features' }),
  components: Object.freeze({ level: 3, name: 'components' }),
  state: Object.freeze({ level: 4, name: 'state' }),
  team: Object.freeze({ level: 4, name: 'team' }),
  agent: Object.freeze({ level: 5, name: 'agent' }),
  transport: Object.freeze({ level: 5, name: 'transport' }),
  'desktop-tools': Object.freeze({ level: 5, name: 'desktop-tools' }),
  protocol: Object.freeze({ level: 6, name: 'protocol' }),
  utils: Object.freeze({ level: 6, name: 'utils' }),
  theme: Object.freeze({ level: 6, name: 'theme' }),
  i18n: Object.freeze({ level: 6, name: 'i18n' }),
});

export const DEFAULT_LAZY_SPLIT_TARGETS = [
  'src/features/settings/SettingsView.tsx',
  'src/features/team/TeamWorkspace.tsx',
  'src/features/team/TeamOnboardingView.tsx',
  'src/features/team/IssueWindowBody.tsx',
  'src/features/solo/AutomationsView.tsx',
  'src/features/solo/PluginsSkillsView.tsx',
  'src/features/solo/WorkdirBrowseView.tsx',
  'src/features/solo/FeedbackPage.tsx',
  'src/theme/wallpaperAssets.ts',
];

function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function layerOf(relPosix) {
  if (relPosix === 'App.tsx') return SRC_LAYER_MAP.app;
  if (relPosix.startsWith('src/')) {
    const parts = relPosix.split('/');
    if (parts.length >= 3) {
      const mapped = SRC_LAYER_MAP[parts[1]];
      if (mapped) return mapped;
    }
  }
  return { level: 0, name: 'unregistered' };
}

/** Strips JS/TS line & block comments while preserving string/template literals verbatim. */
export function stripComments(src) {
  if (!src.includes('//') && !src.includes('/*')) return src;
  const parts = [];
  const n = src.length;
  let i = 0;
  let keepFrom = 0;
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === 34 || c === 39 || c === 96) {
      // ", ', `
      const q = c;
      i += 1;
      while (i < n) {
        const ch = src.charCodeAt(i);
        i += 1;
        if (ch === 92 && i < n) {
          i += 1;
        } else if (ch === q) {
          break;
        }
      }
      continue;
    }
    if (c === 47 && i + 1 < n) {
      const next = src.charCodeAt(i + 1);
      if (next === 47) {
        if (i > keepFrom) parts.push(src.slice(keepFrom, i));
        i += 2;
        while (i < n && src.charCodeAt(i) !== 10) i += 1;
        keepFrom = i;
        continue;
      }
      if (next === 42) {
        if (i > keepFrom) parts.push(src.slice(keepFrom, i));
        i += 2;
        let newlines = 0;
        while (i + 1 < n && !(src.charCodeAt(i) === 42 && src.charCodeAt(i + 1) === 47)) {
          if (src.charCodeAt(i) === 10) newlines += 1;
          i += 1;
        }
        i += 2;
        if (newlines > 0) parts.push('\n'.repeat(newlines));
        keepFrom = i;
        continue;
      }
    }
    i += 1;
  }
  if (keepFrom < n) parts.push(src.slice(keepFrom));
  return parts.join('');
}

/**
 * Returns true if an `import` / `export ... from` statement is strictly type-only
 * (`import type ...`, `export type ...`, or `import { type A, type B } from ...`).
 */
function isTypeOnlyImportExport(stmt) {
  const trimmed = stmt.trim();
  if (/^(?:import|export)\s+type\b/.test(trimmed)) return true;
  // Handle `import { type Foo, type Bar } from "..."` (no default or namespace runtime binding)
  const braceOnly = trimmed.match(/^(?:import|export)\s*\{([\s\S]*?)\}\s*from\s*["'][^"']+["']$/);
  if (braceOnly) {
    const items = braceOnly[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.length > 0 && items.every((item) => /^type\s+/.test(item))) {
      return true;
    }
  }
  return false;
}

const STATIC_IMPORT_EXPORT_RE =
  /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;

function walkSourceFiles(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  const results = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'fixtures' || entry.name === 'dist') {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if ((entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) && !entry.name.includes('.test.')) {
        results.push(toPosix(path.relative(rootDir, full)));
      }
    }
  }
  walk(srcDir);
  const appEntry = path.join(rootDir, 'App.tsx');
  if (fs.existsSync(appEntry)) {
    results.push('App.tsx');
  }
  return [...new Set(results)].sort();
}

function resolveRelative(fromPosix, spec, fileSet) {
  if (!spec.startsWith('.')) return null;
  const base = toPosix(path.posix.normalize(path.posix.join(path.posix.dirname(fromPosix), spec)));
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  for (const cand of candidates) {
    if (fileSet.has(cand)) return cand;
  }
  return null;
}

function findRuntimeCycles(nodes, adj) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp = [];
      for (;;) {
        const w = stack.pop();
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length > 1) {
        comp.sort();
        sccs.push(comp);
      }
    }
  }

  for (const v of nodes) {
    if (!indices.has(v)) strongConnect(v);
  }
  return sccs.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

function findCaseCollisions(rootDir) {
  const collisions = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    const seen = new Map();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'target' || entry.name === '.nsh') {
        continue;
      }
      const lower = entry.name.toLowerCase();
      if (seen.has(lower)) {
        collisions.push({
          dir: toPosix(path.relative(rootDir, dir)) || '.',
          files: [seen.get(lower), entry.name].sort(),
        });
      } else {
        seen.set(lower, entry.name);
      }
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name));
      }
    }
  }
  for (const sub of ['src', 'scripts']) {
    walk(path.join(rootDir, sub));
  }
  return collisions;
}

function findUnregisteredSrcEntries(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  if (!fs.existsSync(srcDir)) return [];
  const unregistered = [];
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (
      entry.name.startsWith('.') ||
      entry.name === 'node_modules' ||
      entry.name === 'fixtures' ||
      entry.name === 'dist'
    ) {
      continue;
    }
    if (entry.isDirectory()) {
      if (!Object.prototype.hasOwnProperty.call(SRC_LAYER_MAP, entry.name)) {
        unregistered.push(`src/${entry.name}/`);
      }
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      unregistered.push(`src/${entry.name}`);
    }
  }
  return unregistered.sort();
}

export function analyzeRepo(rootDir, lazyTargets = DEFAULT_LAZY_SPLIT_TARGETS) {
  const files = walkSourceFiles(rootDir);
  const fileSet = new Set(files);
  const runtimeAdj = new Map();
  const dynamicAdj = new Map();
  const lineCounts = new Map();

  for (const rel of files) {
    const raw = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    let nl = 0;
    for (let i = 0; i < raw.length; i += 1) {
      if (raw.charCodeAt(i) === 10) nl += 1;
    }
    lineCounts.set(rel, nl);
    const clean = stripComments(raw);
    const rtSet = new Set();
    const dynSet = new Set();

    STATIC_IMPORT_EXPORT_RE.lastIndex = 0;
    let m;
    while ((m = STATIC_IMPORT_EXPORT_RE.exec(clean)) !== null) {
      const stmt = m[0].replace(/^[;\n]+/, '');
      const spec = m[1];
      if (isTypeOnlyImportExport(stmt)) continue;
      const target = resolveRelative(rel, spec, fileSet);
      if (target && target !== rel) rtSet.add(target);
    }

    DYNAMIC_IMPORT_RE.lastIndex = 0;
    while ((m = DYNAMIC_IMPORT_RE.exec(clean)) !== null) {
      const target = resolveRelative(rel, m[1], fileSet);
      if (target && target !== rel) dynSet.add(target);
    }

    runtimeAdj.set(rel, [...rtSet].sort());
    dynamicAdj.set(rel, [...dynSet].sort());
  }

  const unregisteredSrcEntries = findUnregisteredSrcEntries(rootDir);
  const unregisteredFiles = files.filter((f) => layerOf(f).level === 0);
  const cycles = findRuntimeCycles(files, runtimeAdj);
  const reverseEdges = [];
  const reverseCountsByPair = {};
  let stateToUiCount = 0;
  let componentsToFeaturesCount = 0;
  let transportToStateCount = 0;

  for (const from of files) {
    const lf = layerOf(from);
    if (lf.level === 0) continue;
    for (const to of runtimeAdj.get(from) || []) {
      const lt = layerOf(to);
      if (lt.level === 0) continue;
      if (lf.level > lt.level) {
        const edge = `${from} -> ${to}`;
        reverseEdges.push(edge);
        const pair = `${lf.name}(L${lf.level}) -> ${lt.name}(L${lt.level})`;
        reverseCountsByPair[pair] = (reverseCountsByPair[pair] || 0) + 1;
        if (lf.level === 4 && (lt.level === 2 || lt.level === 3)) {
          stateToUiCount += 1;
        }
        if (lf.name === 'components' && lt.name === 'features') {
          componentsToFeaturesCount += 1;
        }
        if (lf.name === 'transport' && lt.level === 4) {
          transportToStateCount += 1;
        }
      }
    }
  }
  reverseEdges.sort();

  // Compute static eager startup closure from App.tsx (runtime static imports only, NOT dynamic import())
  const eagerSet = new Set();
  if (fileSet.has('App.tsx')) {
    const queue = ['App.tsx'];
    eagerSet.add('App.tsx');
    while (queue.length > 0) {
      const cur = queue.pop();
      for (const next of runtimeAdj.get(cur) || []) {
        if (!eagerSet.has(next)) {
          eagerSet.add(next);
          queue.push(next);
        }
      }
    }
  }
  let eagerLines = 0;
  for (const f of eagerSet) eagerLines += lineCounts.get(f) || 0;

  const leakedLazyTargets = lazyTargets.filter((t) => fileSet.has(t) && eagerSet.has(t));
  const caseCollisions = findCaseCollisions(rootDir);

  return {
    totalFiles: files.length,
    unregisteredSrcEntries,
    unregisteredFiles,
    cycles,
    reverseEdges,
    reverseCountsByPair,
    summary: {
      unregisteredCount: unregisteredSrcEntries.length,
      cycleCount: cycles.length,
      maxCycleSize: cycles.reduce((acc, c) => Math.max(acc, c.length), 0),
      totalReverseEdges: reverseEdges.length,
      stateToUi: stateToUiCount,
      componentsToFeatures: componentsToFeaturesCount,
      transportToState: transportToStateCount,
      eagerStartupFiles: eagerSet.size,
      eagerStartupLines: eagerLines,
      caseCollisionCount: caseCollisions.length,
    },
    leakedLazyTargets,
    caseCollisions,
  };
}

export function evaluateAgainstBaseline(analysis, baseline) {
  const errors = [];

  // 0. Strict src/ layer registration: no unregistered top-level src/ directories or root files
  const unregisteredSrcEntries = analysis.unregisteredSrcEntries || [];
  for (const entry of unregisteredSrcEntries) {
    errors.push(
      `Unregistered src/ directory or root source file (assign a layer in scripts/arch-guard.mjs SRC_LAYER_MAP before adding): ${entry}`,
    );
  }
  const unregisteredFiles = analysis.unregisteredFiles || [];
  for (const file of unregisteredFiles) {
    const alreadyCovered = unregisteredSrcEntries.some((entry) =>
      entry.endsWith('/') ? file.startsWith(entry) : file === entry,
    );
    if (!alreadyCovered) {
      errors.push(`Unregistered source file outside SRC_LAYER_MAP: ${file}`);
    }
  }

  // 1. Cycle ratchet: no new/expanded cycles AND stale eliminated/shrunk baseline cycles must be pruned
  const baseCycles = (baseline.cycles || []).map((c) => new Set(c));
  const newOrExpandedCycles = [];
  for (const cycle of analysis.cycles) {
    const covered = baseCycles.some((bc) => cycle.every((node) => bc.has(node)));
    if (!covered) {
      newOrExpandedCycles.push(cycle);
    }
  }
  for (const c of newOrExpandedCycles) {
    errors.push(`New or expanded runtime circular dependency (${c.length} files): ${c.join(' <-> ')}`);
  }
  if (typeof baseline.maxCycleCount === 'number' && analysis.cycles.length > baseline.maxCycleCount) {
    errors.push(`Runtime cycle count increased: ${analysis.cycles.length} > baseline ${baseline.maxCycleCount}`);
  }
  const currentCycleKeys = new Set(analysis.cycles.map((c) => [...c].sort().join(' <-> ')));
  const staleCycles = [];
  for (const bc of baseline.cycles || []) {
    const key = [...bc].sort().join(' <-> ');
    if (!currentCycleKeys.has(key)) {
      staleCycles.push(bc);
      errors.push(
        `Stale baseline circular dependency already eliminated or shrunk — tighten scripts/arch-guard-baseline.json via 'node scripts/arch-guard.mjs --update-baseline': ${key}`,
      );
    }
  }
  if (
    staleCycles.length === 0 &&
    typeof baseline.maxCycleCount === 'number' &&
    analysis.cycles.length < baseline.maxCycleCount
  ) {
    errors.push(
      `Stale baseline maxCycleCount (${baseline.maxCycleCount} > current ${analysis.cycles.length}) — run 'node scripts/arch-guard.mjs --update-baseline'`,
    );
  }

  // 2. Reverse-layer edge ratchet: no new reverse edges AND eliminated baseline edges must be pruned
  const allowedReverse = new Set(baseline.reverseEdges || []);
  const currentReverse = new Set(analysis.reverseEdges);
  const newReverseEdges = analysis.reverseEdges.filter((e) => !allowedReverse.has(e));
  for (const e of newReverseEdges) {
    const [from, to] = e.split(' -> ');
    const lf = layerOf(from);
    const lt = layerOf(to);
    errors.push(`New reverse-layer runtime import [${lf.name}(L${lf.level}) -> ${lt.name}(L${lt.level})]: ${e}`);
  }
  const staleReverseEdges = (baseline.reverseEdges || []).filter((e) => !currentReverse.has(e));
  for (const e of staleReverseEdges) {
    errors.push(
      `Stale baseline reverse import already eliminated — remove from scripts/arch-guard-baseline.json via 'node scripts/arch-guard.mjs --update-baseline': ${e}`,
    );
  }

  // 3. Lazy-split boundary guard (startup byte size is gated by scripts/bundle-budget.mjs; no file/line cap here)
  for (const leaked of analysis.leakedLazyTargets) {
    errors.push(`Lazy-split target pulled back into static startup bundle from App.tsx: ${leaked}`);
  }

  // 4. Windows case-insensitive filename collisions
  for (const col of analysis.caseCollisions) {
    errors.push(`Case-insensitive filename collision in ${col.dir}: ${col.files.join(' vs ')}`);
  }

  return {
    ok: errors.length === 0,
    errors,
    unregisteredSrcEntries,
    newReverseEdges,
    staleReverseEdges,
    newOrExpandedCycles,
    staleCycles,
    resolvedReverseCount: staleReverseEdges.length,
  };
}

function parseArgs(argv) {
  const args = { root: DEFAULT_ROOT, baseline: DEFAULT_BASELINE, json: false, updateBaseline: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--root' && argv[i + 1]) args.root = path.resolve(argv[++i]);
    else if (a === '--baseline' && argv[i + 1]) args.baseline = path.resolve(argv[++i]);
    else if (a === '--json') args.json = true;
    else if (a === '--update-baseline') args.updateBaseline = true;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const existingBaseline = fs.existsSync(args.baseline)
    ? JSON.parse(fs.readFileSync(args.baseline, 'utf8'))
    : null;
  const lazyTargets = existingBaseline?.lazySplitTargets || DEFAULT_LAZY_SPLIT_TARGETS;
  const analysis = analyzeRepo(args.root, lazyTargets);

  if (args.updateBaseline) {
    if (analysis.unregisteredSrcEntries.length > 0) {
      console.error(
        `Cannot update baseline while unregistered src/ entries exist: ${analysis.unregisteredSrcEntries.join(', ')}`,
      );
      process.exit(1);
    }
    const nextBaseline = {
      schemaVersion: 2,
      baselineCommit: '7166db8',
      generatedAt: new Date().toISOString().slice(0, 10),
      maxCycleCount: analysis.cycles.length,
      cycles: analysis.cycles,
      reverseEdges: analysis.reverseEdges,
      lazySplitTargets: lazyTargets,
    };
    fs.writeFileSync(args.baseline, `${JSON.stringify(nextBaseline, null, 2)}\n`, 'utf8');
    console.log(`Updated ${path.relative(args.root, args.baseline)}:`, JSON.stringify(analysis.summary));
    return;
  }

  if (!existingBaseline) {
    console.error(`Baseline file not found: ${args.baseline}. Run with --update-baseline first.`);
    process.exit(1);
  }

  const check = evaluateAgainstBaseline(analysis, existingBaseline);
  if (args.json) {
    console.log(
      JSON.stringify(
        { ok: check.ok, summary: analysis.summary, reverseCountsByPair: analysis.reverseCountsByPair, ...check },
        null,
        2,
      ),
    );
  } else {
    const s = analysis.summary;
    console.log('=== Beatrice Architecture & Import-Graph Guard ===');
    console.log(`Scanned runtime source files: ${analysis.totalFiles}`);
    console.log(`Unregistered src/ directories/files: ${s.unregisteredCount}`);
    console.log(`Runtime cycles: ${s.cycleCount} (max size ${s.maxCycleSize}) | baseline = ${existingBaseline.maxCycleCount}`);
    console.log(
      `Reverse-layer imports: ${s.totalReverseEdges} total (state->UI: ${s.stateToUi}, components->features: ${s.componentsToFeatures}, transport->state: ${s.transportToState})`,
    );
    console.log(
      `Eager startup closure (App.tsx, telemetry only): ${s.eagerStartupFiles} files / ${s.eagerStartupLines} lines (byte budgets enforced by scripts/bundle-budget.mjs)`,
    );
    console.log(`Lazy-split boundary leaks: ${analysis.leakedLazyTargets.length}`);
    console.log(`Case-insensitive filename collisions: ${s.caseCollisionCount}`);
    for (const err of check.errors) {
      console.log(`  [FAIL] ${err}`);
    }
    console.log(`Result: ${check.ok ? 'PASS' : `FAIL (${check.errors.length} violation(s))`}`);
  }

  if (!check.ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
