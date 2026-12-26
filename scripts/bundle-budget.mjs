#!/usr/bin/env node
/**
 * Release split-bundle startup budget guard for beatrice-client-nsh.
 *
 * Measures a `nsh build --release --split` output directory:
 *   - Entry `bundle.js` and `bundle.nshc` sizes
 *   - Transitive eager startup JS and bytecode sizes (walking static imports from `bundle.js`)
 *   - Deferred chunk verification (SettingsView, TeamWorkspace, wallpaperAssets must stay deferred)
 *   - Asset count budget
 *
 * Usage:
 *   node scripts/bundle-budget.mjs --dir <build-dir> [--budget <file>] [--json]
 *   node scripts/bundle-budget.mjs --build [--budget <file>] [--json] [--update-budget]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_BUDGET = path.join(__dirname, 'bundle-budget.json');

export function measureSplitBuildDir(buildDir) {
  const entries = fs.readdirSync(buildDir);
  const nshcFiles = entries.filter((f) => f.endsWith('.nshc')).sort();
  if (!entries.includes('bundle.js') || !entries.includes('bundle.nshc')) {
    throw new Error(`Missing bundle.js or bundle.nshc in ${buildDir}`);
  }

  const eagerJsFiles = new Set(['bundle.js']);
  const queue = ['bundle.js'];
  const staticImportRe = /\bimport\b[^;]*?\bfrom\s*["']\.\/([^"']+\.js)["']/g;
  const sideEffectImportRe = /\bimport\s*["']\.\/([^"']+\.js)["']/g;

  while (queue.length > 0) {
    const cur = queue.shift();
    const curPath = path.join(buildDir, cur);
    if (!fs.existsSync(curPath)) continue;
    const text = fs.readFileSync(curPath, 'utf8');
    for (const re of [staticImportRe, sideEffectImportRe]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        const dep = m[1];
        if (!eagerJsFiles.has(dep) && fs.existsSync(path.join(buildDir, dep))) {
          eagerJsFiles.add(dep);
          queue.push(dep);
        }
      }
    }
  }

  let entryJsBytes = 0;
  let entryNshcBytes = 0;
  let totalEagerJsBytes = 0;
  let totalEagerNshcBytes = 0;
  let totalDeferredJsBytes = 0;
  let totalDeferredNshcBytes = 0;
  const eagerChunks = [];
  const deferredChunks = [];

  for (const nshc of nshcFiles) {
    const js = nshc.replace(/\.nshc$/, '.js');
    const nshcBytes = fs.statSync(path.join(buildDir, nshc)).size;
    const jsPath = path.join(buildDir, js);
    const jsBytes = fs.existsSync(jsPath) ? fs.statSync(jsPath).size : 0;
    if (eagerJsFiles.has(js)) {
      eagerChunks.push({ name: js, jsBytes, nshcBytes });
      totalEagerJsBytes += jsBytes;
      totalEagerNshcBytes += nshcBytes;
      if (js === 'bundle.js') {
        entryJsBytes = jsBytes;
        entryNshcBytes = nshcBytes;
      }
    } else {
      deferredChunks.push({ name: js, jsBytes, nshcBytes });
      totalDeferredJsBytes += jsBytes;
      totalDeferredNshcBytes += nshcBytes;
    }
  }

  // Count all asset files recursively under buildDir/assets
  let assetCount = 0;
  const assetsDir = path.join(buildDir, 'assets');
  if (fs.existsSync(assetsDir)) {
    const walkAssets = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walkAssets(path.join(dir, e.name));
        else assetCount += 1;
      }
    };
    walkAssets(assetsDir);
  }

  return {
    chunkCount: nshcFiles.length,
    eagerChunkCount: eagerChunks.length,
    deferredChunkCount: deferredChunks.length,
    entryJsBytes,
    entryNshcBytes,
    totalEagerJsBytes,
    totalEagerNshcBytes,
    totalDeferredJsBytes,
    totalDeferredNshcBytes,
    assetCount,
    eagerChunks,
    deferredChunks,
  };
}

export function checkBundleBudget(metrics, budget) {
  const errors = [];
  const checkMax = (label, actual, limit) => {
    if (typeof limit === 'number' && actual > limit) {
      errors.push(`${label} exceeded budget: ${actual} B > ${limit} B (+${actual - limit} B)`);
    }
  };

  checkMax('Entry bundle.js', metrics.entryJsBytes, budget.maxEntryJsBytes);
  checkMax('Entry bundle.nshc', metrics.entryNshcBytes, budget.maxEntryNshcBytes);
  checkMax('Total eager startup JS', metrics.totalEagerJsBytes, budget.maxTotalEagerJsBytes);
  checkMax('Total eager startup bytecode', metrics.totalEagerNshcBytes, budget.maxTotalEagerNshcBytes);
  if (typeof budget.maxAssetCount === 'number' && metrics.assetCount > budget.maxAssetCount) {
    errors.push(`Asset count exceeded budget: ${metrics.assetCount} > ${budget.maxAssetCount}`);
  }
  if (typeof budget.minDeferredChunks === 'number' && metrics.deferredChunkCount < budget.minDeferredChunks) {
    errors.push(
      `Deferred chunk count dropped below minimum: ${metrics.deferredChunkCount} < ${budget.minDeferredChunks}`,
    );
  }

  const eagerNames = new Set(metrics.eagerChunks.map((c) => c.name));
  const deferredNames = new Set(metrics.deferredChunks.map((c) => c.name));
  for (const requiredPrefix of budget.mustStayDeferredPrefixes || []) {
    const inEager = [...eagerNames].some((n) => n.startsWith(requiredPrefix));
    const inDeferred = [...deferredNames].some((n) => n.startsWith(requiredPrefix));
    if (inEager) {
      errors.push(`Lazy chunk "${requiredPrefix}*" became eagerly imported at startup`);
    } else if (!inDeferred) {
      errors.push(`Expected deferred chunk "${requiredPrefix}*" missing from split build`);
    }
  }

  return { ok: errors.length === 0, errors };
}

function parseArgs(argv) {
  const args = {
    dir: null,
    build: false,
    budget: DEFAULT_BUDGET,
    root: DEFAULT_ROOT,
    json: false,
    updateBudget: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dir' && argv[i + 1]) args.dir = path.resolve(argv[++i]);
    else if (a === '--budget' && argv[i + 1]) args.budget = path.resolve(argv[++i]);
    else if (a === '--root' && argv[i + 1]) args.root = path.resolve(argv[++i]);
    else if (a === '--build') args.build = true;
    else if (a === '--json') args.json = true;
    else if (a === '--update-budget') args.updateBudget = true;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let buildDir = args.dir;
  let cleanupDir = null;

  if (args.build || !buildDir) {
    cleanupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beatrice-bundle-budget-'));
    buildDir = cleanupDir;
    const env = {
      ...process.env,
      PATH: `${path.join(os.homedir(), '.local', 'bin')}:${process.env.PATH || ''}`,
    };
    execFileSync('nsh', ['build', '--release', '--split', '-o', buildDir], {
      cwd: args.root,
      env,
      stdio: args.json ? 'pipe' : 'inherit',
    });
  }

  try {
    const metrics = measureSplitBuildDir(buildDir);
    if (args.updateBudget) {
      // Allow +5% headroom on entry chunk (chunk splitting boundaries can shift slightly across refactors)
      // and +3% on total eager startup JS/bytecode, so real leaks fail fast while pure refactors stay green.
      const budget = {
        schemaVersion: 1,
        baselineCommit: '8e0dba7',
        generatedAt: new Date().toISOString().slice(0, 10),
        baseline: {
          entryJsBytes: metrics.entryJsBytes,
          entryNshcBytes: metrics.entryNshcBytes,
          totalEagerJsBytes: metrics.totalEagerJsBytes,
          totalEagerNshcBytes: metrics.totalEagerNshcBytes,
          deferredChunkCount: metrics.deferredChunkCount,
          assetCount: metrics.assetCount,
        },
        maxEntryJsBytes: Math.ceil(metrics.entryJsBytes * 1.05),
        maxEntryNshcBytes: Math.ceil(metrics.entryNshcBytes * 1.05),
        maxTotalEagerJsBytes: Math.ceil(metrics.totalEagerJsBytes * 1.03),
        maxTotalEagerNshcBytes: Math.ceil(metrics.totalEagerNshcBytes * 1.03),
        minDeferredChunks: Math.max(1, metrics.deferredChunkCount - 2),
        maxAssetCount: metrics.assetCount,
        mustStayDeferredPrefixes: [
          'TeamWorkspace',
          'SettingsView',
          'wallpaperAssets',
          'claudeRuntime',
          'codexRuntime',
          'LoginView',
          'en-US',
          'zh-TW',
          'extraBuiltinThemes',
          'pinyinTable',
          'demoMode',
        ],
      };
      fs.writeFileSync(args.budget, `${JSON.stringify(budget, null, 2)}\n`, 'utf8');
      console.log(`Updated ${path.relative(args.root, args.budget)}`);
      return;
    }

    if (!fs.existsSync(args.budget)) {
      console.error(`Budget file not found: ${args.budget}. Run with --build --update-budget first.`);
      process.exit(1);
    }
    const budget = JSON.parse(fs.readFileSync(args.budget, 'utf8'));
    const res = checkBundleBudget(metrics, budget);

    if (args.json) {
      console.log(JSON.stringify({ ok: res.ok, errors: res.errors, metrics, budget }, null, 2));
    } else {
      const kb = (b) => `${(b / 1024).toFixed(1)} KB`;
      console.log('=== Beatrice Startup Bundle Budget Guard ===');
      console.log(`Chunks: ${metrics.chunkCount} total (${metrics.eagerChunkCount} eager, ${metrics.deferredChunkCount} deferred >= ${budget.minDeferredChunks})`);
      console.log(`Entry bundle.js:   ${kb(metrics.entryJsBytes)} / budget ${kb(budget.maxEntryJsBytes)}`);
      console.log(`Entry bundle.nshc: ${kb(metrics.entryNshcBytes)} / budget ${kb(budget.maxEntryNshcBytes)}`);
      console.log(`Eager total JS:    ${kb(metrics.totalEagerJsBytes)} / budget ${kb(budget.maxTotalEagerJsBytes)}`);
      console.log(`Eager total nshc:  ${kb(metrics.totalEagerNshcBytes)} / budget ${kb(budget.maxTotalEagerNshcBytes)}`);
      console.log(`Deferred total:    ${kb(metrics.totalDeferredJsBytes)} JS / ${kb(metrics.totalDeferredNshcBytes)} nshc`);
      console.log(`Assets:            ${metrics.assetCount} / budget ${budget.maxAssetCount}`);
      for (const err of res.errors) console.log(`  [FAIL] ${err}`);
      console.log(`Result: ${res.ok ? 'PASS' : `FAIL (${res.errors.length} violation(s))`}`);
    }

    if (!res.ok) process.exit(1);
  } finally {
    if (cleanupDir) fs.rmSync(cleanupDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
