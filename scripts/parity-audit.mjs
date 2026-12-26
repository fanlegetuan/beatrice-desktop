#!/usr/bin/env node
/**
 * Dual-repository parity audit & guardrail checker for beatrice-client-nsh vs beatrice/client.
 *
 * Usage:
 *   node scripts/parity-audit.mjs [--ref /path/to/beatrice/client] [--json] [--strict-guards]
 *
 * Checks:
 *   1. Dead / unused transport API exports (catches "defined wrapper but UI only mutated local signal").
 *   2. AWB Hide-List / ADR-0039 red-line guard (fails if hidden tabs/features leak into UI).
 *   3. Hardcoded product name guard in new JSX UI strings.
 *   4. Dual-repo REST / Node RPC / Team SSE coverage report against the read-only reference repo.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = { ref: null, json: false, strictGuards: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--ref' && argv[i + 1]) {
      args.ref = path.resolve(argv[++i]);
    } else if (a === '--json') {
      args.json = true;
    } else if (a === '--strict-guards') {
      args.strictGuards = true;
    }
  }
  return args;
}

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'target') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function resolveRefDir(cliRef) {
  if (cliRef && fs.existsSync(cliRef)) return cliRef;
  if (process.env.BEATRICE_REF_DIR && fs.existsSync(process.env.BEATRICE_REF_DIR)) {
    return path.resolve(process.env.BEATRICE_REF_DIR);
  }
  const upstreamPath = path.join(ROOT, '.upstream-sync');
  if (fs.existsSync(upstreamPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(upstreamPath, 'utf8'));
      for (const candidate of cfg.referenceSearchPaths || []) {
        const resolved = path.resolve(ROOT, candidate);
        if (fs.existsSync(resolved)) return resolved;
      }
    } catch {
      // ignore malformed json
    }
  }
  return null;
}

const fileCache = new Map();
function readText(filePath) {
  let text = fileCache.get(filePath);
  if (text === undefined) {
    text = fs.readFileSync(filePath, 'utf8');
    fileCache.set(filePath, text);
  }
  return text;
}

function isWordCharCode(code) {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function hasWord(haystack, word) {
  let idx = haystack.indexOf(word);
  const len = word.length;
  while (idx !== -1) {
    const leftOk = idx === 0 || !isWordCharCode(haystack.charCodeAt(idx - 1));
    const rightPos = idx + len;
    const rightOk = rightPos >= haystack.length || !isWordCharCode(haystack.charCodeAt(rightPos));
    if (leftOk && rightOk) return true;
    idx = haystack.indexOf(word, idx + 1);
  }
  return false;
}

function countWordOccurrences(haystack, word, maxNeeded = 2, requireLeadingDot = false) {
  let count = 0;
  let idx = haystack.indexOf(word);
  const len = word.length;
  while (idx !== -1) {
    const leftOk = requireLeadingDot
      ? idx > 0 && haystack.charCodeAt(idx - 1) === 46
      : idx === 0 || !isWordCharCode(haystack.charCodeAt(idx - 1));
    const rightPos = idx + len;
    const rightOk = rightPos >= haystack.length || !isWordCharCode(haystack.charCodeAt(rightPos));
    if (leftOk && rightOk) {
      count += 1;
      if (count >= maxNeeded) return count;
    }
    idx = haystack.indexOf(word, idx + 1);
  }
  return count;
}

function normalizeTeamPath(raw) {
  return raw
    .replace(/\$\{[^}]+\}/g, ':param')
    .replace(/\?.*$/, '')
    // `issues${query}`: the query is no part of the path.
    .replace(/([a-z]):param$/, '$1')
    .replace(/\/+$/, '');
}

function extractTeamPaths(files) {
  const found = new Set();
  const re = /\/team\/v1\/(?:\$\{[^}]+\}|[A-Za-z0-9_.:/-])+/g;
  for (const f of files) {
    if (f.includes('.test.') || f.includes('__tests__')) continue;
    const text = readText(f);
    if (!text.includes('/team/v1/')) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      found.add(normalizeTeamPath(m[0]));
    }
  }
  return found;
}

function extractNodeRpcMethods(files, mode) {
  const found = new Set();
  const reTarget = /nodeRpc(?:<[\s\S]{0,400}?>)?\(\s*[A-Za-z0-9_.]+\s*,\s*['"]([a-z][a-z0-9_]+)['"]/g;
  const reTargetInline = /['"](ssh_fs_list|ssh_fs_read|ssh_fs_write|ssh_fs_mkdir|ssh_fs_rename|ssh_fs_delete|fs_list|fs_read|fs_write|fs_mkdir|fs_rename|fs_delete|fs_tree|ssh_fs_tree|ssh_fs_stat)['"]/g;
  const reRefRpc = /\.rpc(?:<[\s\S]{0,300}?>)?\(\s*['"]([a-z0-9_]+)['"]/g;
  const reRefAllowlist = /^\s*'([a-z0-9_]+)',\s*$/gm;
  for (const f of files) {
    if (f.includes('.test.') || f.includes('__tests__')) continue;
    const text = readText(f);
    const re = mode === 'target' ? reTarget : reRefRpc;
    if (mode === 'target' && !text.includes('nodeRpc') && !f.includes(`${path.sep}transport${path.sep}`)) continue;
    if (mode === 'ref' && !text.includes('.rpc') && !f.endsWith(path.join('main', 'awb', 'ipc.ts'))) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[1].includes('_') || m[1] === 'whoami' || m[1] === 'memory') {
        found.add(m[1]);
      }
    }
    if (mode === 'target' && f.includes(`${path.sep}transport${path.sep}`)) {
      reTargetInline.lastIndex = 0;
      let im;
      while ((im = reTargetInline.exec(text)) !== null) {
        found.add(im[1]);
      }
    }
    if (mode === 'ref' && f.endsWith(path.join('main', 'awb', 'ipc.ts'))) {
      reRefAllowlist.lastIndex = 0;
      let a;
      while ((a = reRefAllowlist.exec(text)) !== null) {
        if (a[1].includes('_') || a[1] === 'whoami' || a[1] === 'memory') {
          found.add(a[1]);
        }
      }
    }
  }
  return found;
}

function extractSsePrefixes(file) {
  if (!fs.existsSync(file)) return [];
  const text = readText(file);
  const set = new Set();
  const re = /['"]([a-z_]+:[a-z_*]+|[a-z_]+_)['"]/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1].includes(':') || m[1].startsWith('goal_') || m[1].startsWith('project_')) {
      set.add(m[1]);
    }
  }
  return [...set].sort();
}

function loadManifest() {
  const manifestPath = path.join(ROOT, 'docs', 'parity-manifest.json');
  if (!fs.existsSync(manifestPath)) return {};
  try {
    return JSON.parse(readText(manifestPath));
  } catch {
    return {};
  }
}

function checkUnusedTransportExports(srcFiles, allowedSet) {
  const transportFiles = [
    path.join(ROOT, 'src', 'transport', 'teamClient.ts'),
    ...walkFiles(path.join(ROOT, 'src', 'transport', 'team'), ['.ts']),
    path.join(ROOT, 'src', 'transport', 'teamP1Client.ts'),
    path.join(ROOT, 'src', 'transport', 'teamP2Client.ts'),
    ...walkFiles(path.join(ROOT, 'src', 'transport', 'teamP2'), ['.ts']),
    path.join(ROOT, 'src', 'transport', 'nodeClient.ts'),
    path.join(ROOT, 'src', 'transport', 'nodeM3Client.ts'),
    ...walkFiles(path.join(ROOT, 'src', 'transport', 'nodeM3'), ['.ts']),
    path.join(ROOT, 'src', 'transport', 'nodeP2Client.ts'),
  ].filter((f) => fs.existsSync(f));

  const barrelText = [
    path.join(ROOT, 'src', 'transport', 'teamClient.ts'),
    path.join(ROOT, 'src', 'transport', 'teamP2Client.ts'),
  ]
    .filter((f) => fs.existsSync(f))
    .map((f) => readText(f))
    .join('\n');

  // Collect all candidate exports first, handling team/core.ts package-private helpers immediately.
  const unused = [];
  const pendingPublic = new Map(); // fnName -> [{ file, name }]
  const exportFnRe = /export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)\s*\(/g;
  for (const tf of transportFiles) {
    const content = readText(tf);
    const isInternalCore = tf.endsWith(path.join('team', 'core.ts'));
    let siblingBlob = null;
    exportFnRe.lastIndex = 0;
    let m;
    while ((m = exportFnRe.exec(content)) !== null) {
      const fnName = m[1];
      if (allowedSet.has(fnName)) continue;
      if (isInternalCore && !hasWord(barrelText, fnName)) {
        if (siblingBlob === null) {
          siblingBlob = transportFiles
            .filter((other) => other !== tf)
            .map((other) => readText(other))
            .join('\n');
        }
        if (!hasWord(siblingBlob, fnName)) {
          unused.push({ file: path.relative(ROOT, tf), name: fnName });
        }
        continue;
      }
      const list = pendingPublic.get(fnName);
      const entry = { file: path.relative(ROOT, tf), name: fnName };
      if (list) list.push(entry);
      else pendingPublic.set(fnName, [entry]);
    }
  }

  // Sort consumers with state/ and agent/ first so ~99% of exports resolve within the first ~30 files
  // and immediately drop out of pendingPublic (early-exit as soon as pendingPublic.size === 0).
  const stateSeg = `${path.sep}state${path.sep}`;
  const agentSeg = `${path.sep}agent${path.sep}`;
  const consumerFiles = srcFiles
    .filter(
      (f) => !f.includes(`${path.sep}transport${path.sep}`) && !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'),
    )
    .sort((a, b) => {
      const rank = (p) => (p.includes(stateSeg) ? 0 : p.includes(agentSeg) ? 1 : 2);
      return rank(a) - rank(b);
    });

  if (pendingPublic.size > 0) {
    // Compile one alternation regex over the ~180 exported transport names:
    // V8 Irregexp scans each file in a single pass and ONLY allocates on hits (not on all 2M tokens).
    const allNames = [...pendingPublic.keys()].sort((a, b) => b.length - a.length);
    const pendingRe = new RegExp(`\\b(?:${allNames.join('|')})\\b`, 'g');
    for (const f of consumerFiles) {
      if (pendingPublic.size === 0) break;
      const text = readText(f);
      pendingRe.lastIndex = 0;
      let hit;
      while ((hit = pendingRe.exec(text)) !== null) {
        pendingPublic.delete(hit[0]);
        if (pendingPublic.size === 0) break;
      }
    }
  }

  for (const entries of pendingPublic.values()) {
    for (const entry of entries) unused.push(entry);
  }
  return unused;
}

function checkAwbRedLines() {
  const violations = [];
  const settingsView = path.join(ROOT, 'src', 'features', 'settings', 'SettingsView.tsx');
  if (fs.existsSync(settingsView)) {
    const text = readText(settingsView);
    for (const forbidden of ['"im-bot"', '"voice-input"', '"billing"', '"device-link"', '"ghost"']) {
      if (text.includes(forbidden)) {
        violations.push(`SettingsView.tsx exposes AWB-hidden tab ${forbidden}`);
      }
    }
  }

  const waveDStore = path.join(ROOT, 'src', 'state', 'settingsWaveDStore.ts');
  if (fs.existsSync(waveDStore)) {
    const text = readText(waveDStore);
    const sectionsMatch = text.match(/export const SETTINGS_SEARCH_SECTIONS[\s\S]*?\];/);
    if (sectionsMatch) {
      const block = sectionsMatch[0].toLowerCase();
      for (const kw of ['im-bot', 'voice-input', 'billing', 'keep-awake', 'smart contacts', 'cshare']) {
        if (block.includes(kw)) {
          violations.push(`SETTINGS_SEARCH_SECTIONS indexes forbidden AWB-hidden keyword "${kw}"`);
        }
      }
    }
  }

  const svnCheckFiles = [
    path.join(ROOT, 'src', 'features', 'team', 'TeamGoalsProjectsView.tsx'),
    path.join(ROOT, 'src', 'features', 'team', 'TeamProjectsView.tsx'),
    path.join(ROOT, 'src', 'features', 'team', 'CreateProjectDialog.tsx'),
    path.join(ROOT, 'src', 'features', 'team', 'ProjectDetailPanel.tsx'),
    path.join(ROOT, 'src', 'features', 'team', 'ProjectDetailOverviewTab.tsx'),
    path.join(ROOT, 'src', 'features', 'team', 'ProjectFilesPage.tsx'),
    path.join(ROOT, 'src', 'features', 'team', 'ProjectSharedFilesPanels.tsx'),
    path.join(ROOT, 'src', 'features', 'team', 'ProjectResourceDialog.tsx'),
    path.join(ROOT, 'src', 'features', 'team', 'TeamOrgP2Panels.tsx'),
    ...walkFiles(path.join(ROOT, 'src', 'features', 'team', 'p2'), ['.tsx']),
  ];
  for (const full of svnCheckFiles) {
    if (fs.existsSync(full)) {
      const text = readText(full);
      const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      if (/\bsvn\b/i.test(stripped)) {
        violations.push(`${path.relative(ROOT, full)} references SVN outside comments (violates ADR-0039)`);
      }
    }
  }

  const storeFile = path.join(ROOT, 'src', 'state', 'sidebarTaskStore.ts');
  if (fs.existsSync(storeFile)) {
    const text = readText(storeFile);
    if (!text.includes('kind !== "agent"') && !text.includes("kind !== 'agent'")) {
      violations.push('sidebarTaskStore.ts missing kind !== "agent" filter for Background Tasks');
    }
  }

  return violations;
}

function checkStoreHydrationWiring(allSrcFiles) {
  const warnings = [];
  const srcFiles = allSrcFiles.filter(
    (f) => !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'),
  );
  const nativeCounts = new Map([
    ['listSessionsJson', 0],
    ['listMessagesJson', 0],
    ['deleteSession', 0],
  ]);
  const transportCounts = new Map([
    ['markTeamInboxRead', 0],
    ['archiveTeamInboxItem', 0],
    ['fetchIssueRuns', 0],
    ['fetchSpacePins', 0],
  ]);
  for (const f of srcFiles) {
    const raw = readText(f);
    for (const [method, prev] of nativeCounts) {
      if (prev >= 1) continue;
      if (countWordOccurrences(raw, method, 1, true) >= 1) nativeCounts.set(method, 1);
    }
    for (const [method, prev] of transportCounts) {
      if (prev >= 2) continue;
      const added = countWordOccurrences(raw, method, 2 - prev, false);
      if (added > 0) transportCounts.set(method, prev + added);
    }
    if (raw.includes('.catch(')) {
      const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      if (/\.catch\(\s*\(\)\s*=>\s*undefined\s*,?\s*\)/.test(stripped)) {
        warnings.push(`Silent .catch(() => undefined) found in ${path.relative(ROOT, f)} — use reportSilentError`);
      }
    }
  }
  for (const [method, count] of nativeCounts) {
    if (count < 1) warnings.push(`Critical NativeStore method "${method}" has no call site in src/`);
  }
  for (const [method, count] of transportCounts) {
    if (count < 2) warnings.push(`Critical transport API "${method}" appears unwired (occurrences=${count})`);
  }
  return warnings;
}

function checkI18nAndBrandGuards(srcFiles) {
  const issues = [];
  const i18nDir = path.join(ROOT, 'src', 'i18n');
  const i18nFile = path.join(i18nDir, 'index.ts');
  const listLocaleFiles = (prefix) =>
    fs.existsSync(i18nDir)
      ? fs
          .readdirSync(i18nDir)
          .filter((name) => name === `${prefix}.ts` || (name.startsWith(`${prefix}-`) && name.endsWith('.ts')))
          .sort()
          .map((name) => ({ label: name, fullPath: path.join(i18nDir, name) }))
      : [];
  const extractKeys = (slice) => {
    const s = new Set();
    for (const m of slice.matchAll(/^\s*"([^"]+)":/gm)) s.add(m[1]);
    return s;
  };
  let zhKeys = null;
  let enKeys = null;
  const zhFiles = listLocaleFiles('zh-CN');
  const enFiles = listLocaleFiles('en-US');
  if (zhFiles.length > 0 && enFiles.length > 0) {
    zhKeys = new Set();
    enKeys = new Set();
    for (const { label, fullPath } of zhFiles) {
      const content = readText(fullPath);
      for (const k of extractKeys(content)) zhKeys.add(k);
      for (const m of content.matchAll(/^\s*"([^"]+)":\s*"([^"]*)"/gm)) {
        if (m[1] !== 'app.title' && /\bBeatrice\b/.test(m[2])) {
          issues.push(`Hardcoded "Beatrice" in src/i18n/${label} key "${m[1]}" — use {appTitle} interpolation instead`);
        }
      }
    }
    for (const { label, fullPath } of enFiles) {
      const content = readText(fullPath);
      for (const k of extractKeys(content)) enKeys.add(k);
      for (const m of content.matchAll(/^\s*"([^"]+)":\s*"([^"]*)"/gm)) {
        if (m[1] !== 'app.title' && /\bBeatrice\b/.test(m[2])) {
          issues.push(`Hardcoded "Beatrice" in src/i18n/${label} key "${m[1]}" — use {appTitle} interpolation instead`);
        }
      }
    }
  } else if (fs.existsSync(i18nFile)) {
    const text = readText(i18nFile);
    const zhIdx = text.indexOf('"zh-CN": {');
    const enIdx = text.indexOf('"en-US": {');
    if (zhIdx >= 0 && enIdx > zhIdx) {
      zhKeys = extractKeys(text.slice(zhIdx + 10, enIdx));
      enKeys = extractKeys(text.slice(enIdx + 10));
    }
  }
  if (zhKeys && enKeys) {
    if (zhKeys.size === 0 || enKeys.size === 0) {
      issues.push(`i18n dictionaries appear empty (zh=${zhKeys.size}, en=${enKeys.size})`);
    }
    // Counted texts have one form in Chinese and two in English: only the text itself must be in both.
    const base = (k) => k.replace(/_(one|other)$/, '');
    const zhBase = new Set([...zhKeys].map(base));
    const enBase = new Set([...enKeys].map(base));
    for (const k of zhBase) {
      if (!enBase.has(k)) issues.push(`i18n key "${k}" present in zh-CN but missing in en-US`);
    }
    for (const k of enBase) {
      if (!zhBase.has(k)) issues.push(`i18n key "${k}" present in en-US but missing in zh-CN`);
    }
    const scanFiles = [...srcFiles, path.join(ROOT, 'App.tsx')].filter(
      (f) => fs.existsSync(f) && !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'),
    );
    const missingReported = new Set();
    for (const f of scanFiles) {
      const body = readText(f);
      if (!body.includes('tr(') && !body.includes('trVars(')) continue;
      for (const m of body.matchAll(/\btr(?:Vars)?\(\s*"([^"]+)"/g)) {
        const key = m[1];
        if ((!zhKeys.has(key) || !enKeys.has(key)) && !missingReported.has(key)) {
          missingReported.add(key);
          issues.push(`Missing i18n key "${key}" used in ${path.relative(ROOT, f)}`);
        }
      }
    }
  }

  const uiFiles = [
    path.join(ROOT, 'App.tsx'),
    ...srcFiles.filter(
      (f) =>
        f.endsWith('.tsx') &&
        !f.endsWith('.test.tsx') &&
        (f.includes(`${path.sep}app${path.sep}`) ||
          f.includes(`${path.sep}features${path.sep}`) ||
          f.includes(`${path.sep}components${path.sep}`)),
    ),
  ].filter((f) => fs.existsSync(f));

  for (const f of uiFiles) {
    const raw = readText(f);
    if (!raw.includes('Beatrice')) continue;
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    if (/>[^<{]*\bBeatrice\b[^<]*</.test(stripped) || /\b(?:title|placeholder|label)\s*=\s*["'][^"']*\bBeatrice\b[^"']*["']/.test(stripped)) {
      issues.push(`Hardcoded "Beatrice" UI string in ${path.relative(ROOT, f)} — use tr("app.title") instead`);
    }
  }

  if (zhFiles.length > 0 && enFiles.length > 0) {
    const extractEntries = (files) => {
      const map = new Map();
      for (const { fullPath } of files) {
        const raw = readText(fullPath);
        for (const m of raw.matchAll(/^\s*"([^"]+)":\s*"((?:[^"\\]|\\.)*)"/gm)) {
          map.set(m[1], m[2]);
        }
      }
      return map;
    };
    const zhMap = extractEntries(zhFiles);
    const enMap = extractEntries(enFiles);
    const placeholdersOf = (str) => [...new Set([...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).filter((name) => name !== 'appTitle'))].sort().join(',');
    for (const [k, zhVal] of zhMap) {
      const enVal = enMap.get(k);
      if (enVal === undefined) continue;
      if (placeholdersOf(zhVal) !== placeholdersOf(enVal)) {
        issues.push(`i18n placeholder mismatch for "${k}": zh={${placeholdersOf(zhVal)}} vs en={${placeholdersOf(enVal)}}`);
      }
    }
  }

  // Windows and macOS correct what is typed into a field unless it says no: names, numbers and code would change under the user.
  for (const file of srcFiles) {
    if (!file.endsWith('.tsx')) continue;
    for (const m of readText(file).matchAll(/^(?!\s*(?:\*|\/\/)).*(?<!`)<Input(?=[\s/>])\s*(\S*)/gm)) {
      if (!m[1].startsWith('autoCorrect=')) issues.push(`${path.relative(ROOT, file)}: <Input> must begin with autoCorrect={false}`);
    }
  }

  return issues;
}

const VALID_COMPONENT_STATUSES = new Set(['implemented', 'partial', 'missing', 'excluded', 'deferred']);

function auditUiComponentManifest(manifest, refDir) {
  const components = manifest?.domains?.uiLayoutParity?.components;
  const issues = [];
  if (!Array.isArray(components)) {
    return {
      issues: ['parity-manifest.json missing domains.uiLayoutParity.components array'],
      summary: null,
    };
  }
  const seenIds = new Set();
  const refRendererDir = refDir ? path.join(refDir, 'apps', 'desktop', 'src', 'renderer') : null;
  const totals = { total: 0, inScope: 0, implemented: 0, partial: 0, missing: 0, excluded: 0, deferred: 0 };
  const byMilestone = {};

  for (const item of components) {
    totals.total += 1;
    if (!item.id || typeof item.id !== 'string') {
      issues.push('uiLayoutParity.components entry missing string id');
      continue;
    }
    if (seenIds.has(item.id)) {
      issues.push(`Duplicate uiLayoutParity component id "${item.id}"`);
    }
    seenIds.add(item.id);

    if (!VALID_COMPONENT_STATUSES.has(item.status)) {
      issues.push(`Component "${item.id}" has invalid status "${item.status}"`);
      continue;
    }

    const ms = item.milestone || 'UNASSIGNED';
    if (!byMilestone[ms]) {
      byMilestone[ms] = { total: 0, inScope: 0, implemented: 0, partial: 0, missing: 0, excluded: 0, deferred: 0 };
    }
    byMilestone[ms].total += 1;
    totals[item.status] += 1;
    byMilestone[ms][item.status] += 1;
    if (item.status !== 'excluded' && item.status !== 'deferred') {
      totals.inScope += 1;
      byMilestone[ms].inScope += 1;
    }

    if (refRendererDir && item.upstream) {
      const refFile = path.join(refRendererDir, item.upstream);
      if (!fs.existsSync(refFile)) {
        issues.push(`Component "${item.id}" upstream path not found: ${item.upstream}`);
      }
    }
    if ((item.status === 'implemented' || item.status === 'partial') && item.target) {
      const targetFile = path.join(ROOT, item.target);
      if (!fs.existsSync(targetFile)) {
        issues.push(`Component "${item.id}" target path not found: ${item.target}`);
      }
    }
    if (item.status === 'implemented' && !item.target) {
      issues.push(`Component "${item.id}" marked implemented without a target path`);
    }
  }

  const pct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0);
  const milestones = {};
  for (const ms of Object.keys(byMilestone).sort()) {
    const m = byMilestone[ms];
    milestones[ms] = {
      ...m,
      implementedPct: pct(m.implemented, m.inScope),
      touchedPct: pct(m.implemented + m.partial, m.inScope),
    };
  }

  return {
    issues,
    summary: {
      ...totals,
      implementedPct: pct(totals.implemented, totals.inScope),
      touchedPct: pct(totals.implemented + totals.partial, totals.inScope),
      byMilestone: milestones,
    },
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifest = loadManifest();
  const allowedUnused = new Set(manifest.allowedUnusedTransportExports || []);
  const srcDir = path.join(ROOT, 'src');
  const targetFiles = walkFiles(srcDir, ['.ts', '.tsx']);
  const refDir = resolveRefDir(args.ref);

  const unusedExports = checkUnusedTransportExports(targetFiles, allowedUnused);
  const awbViolations = checkAwbRedLines();
  const wiringWarnings = checkStoreHydrationWiring(targetFiles);
  const i18nBrandIssues = checkI18nAndBrandGuards(targetFiles);
  const uiComponents = auditUiComponentManifest(manifest, refDir);

  const targetTeamPaths = extractTeamPaths(targetFiles);
  const targetRpcMethods = extractNodeRpcMethods(targetFiles, 'target');
  const sseHandlers = [
    ...new Set([
      ...extractSsePrefixes(path.join(ROOT, 'src', 'state', 'appStore.ts')),
      ...extractSsePrefixes(path.join(ROOT, 'src', 'state', 'app', 'authLifecycle.ts')),
      ...extractSsePrefixes(path.join(ROOT, 'src', 'state', 'teamSseDispatcher.ts')),
    ]),
  ].sort();

  let refStats = null;
  if (refDir) {
    const refTeamFiles = walkFiles(path.join(refDir, 'apps', 'desktop', 'src', 'renderer', 'features', 'team'), ['.ts', '.tsx']);
    const refAwbFiles = walkFiles(path.join(refDir, 'apps', 'desktop', 'src', 'main', 'awb'), ['.ts', '.tsx']);
    const refTeamPaths = extractTeamPaths(refTeamFiles);
    const refRpcMethods = extractNodeRpcMethods(refAwbFiles, 'ref');

    const coveredTeam = [...refTeamPaths].filter((p) => targetTeamPaths.has(p));
    const missingTeam = [...refTeamPaths].filter((p) => !targetTeamPaths.has(p)).sort();
    const coveredRpc = [...refRpcMethods].filter((m) => targetRpcMethods.has(m));
    const missingRpc = [...refRpcMethods].filter((m) => !targetRpcMethods.has(m)).sort();

    refStats = {
      refDir,
      teamRest: {
        refCount: refTeamPaths.size,
        targetCount: targetTeamPaths.size,
        exactMatched: coveredTeam.length,
        missingSample: missingTeam.slice(0, 25),
        missingTotal: missingTeam.length,
      },
      nodeRpc: {
        refCount: refRpcMethods.size,
        targetCount: targetRpcMethods.size,
        exactMatched: coveredRpc.length,
        missing: missingRpc,
      },
    };
  }

  const report = {
    ok:
      awbViolations.length === 0 &&
      wiringWarnings.length === 0 &&
      i18nBrandIssues.length === 0 &&
      uiComponents.issues.length === 0,
    awbViolations,
    wiringWarnings,
    i18nBrandIssues,
    uiComponentManifestIssues: uiComponents.issues,
    uiComponentCoverage: uiComponents.summary,
    unusedTransportExports: unusedExports,
    targetCounts: {
      teamRestRoutes: targetTeamPaths.size,
      nodeRpcMethods: targetRpcMethods.size,
      sseEventTokens: sseHandlers.length,
    },
    refComparison: refStats,
  };

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('=== Beatrice NSH Parity Audit ===');
    console.log(`Target Team REST routes: ${targetTeamPaths.size}`);
    console.log(`Target Node RPC methods: ${targetRpcMethods.size}`);
    console.log(`Target SSE event tokens: ${sseHandlers.length}`);
    console.log(`AWB red-line violations: ${awbViolations.length}`);
    for (const v of awbViolations) console.log(`  [FAIL] ${v}`);
    console.log(`Critical wiring checks: ${wiringWarnings.length === 0 ? 'OK' : `${wiringWarnings.length} issue(s)`}`);
    for (const w of wiringWarnings) console.log(`  [WARN] ${w}`);
    console.log(`i18n & brand guards: ${i18nBrandIssues.length === 0 ? 'OK' : `${i18nBrandIssues.length} issue(s)`}`);
    for (const ib of i18nBrandIssues) console.log(`  [FAIL] ${ib}`);
    console.log(`Unused transport exports: ${unusedExports.length}`);
    for (const u of unusedExports) console.log(`  [UNUSED] ${u.file}: ${u.name}`);
    if (uiComponents.summary) {
      const s = uiComponents.summary;
      console.log(
        `UI Component Parity: ${s.implemented}/${s.inScope} implemented (${s.implementedPct}%), ${s.partial} partial, ${s.missing} missing, ${s.excluded} excluded, ${s.deferred} deferred`,
      );
      for (const [ms, m] of Object.entries(s.byMilestone)) {
        console.log(
          `  ${ms}: ${m.implemented}/${m.inScope} implemented (${m.implementedPct}%), ${m.partial} partial, ${m.missing} missing` +
            (m.excluded ? `, ${m.excluded} excluded` : '') +
            (m.deferred ? `, ${m.deferred} deferred` : ''),
        );
      }
    }
    if (uiComponents.issues.length > 0) {
      console.log(`UI Component manifest issues: ${uiComponents.issues.length}`);
      for (const ci of uiComponents.issues) console.log(`  [FAIL] ${ci}`);
    }
    if (refStats) {
      console.log(`--- Reference Comparison (${refStats.refDir}) ---`);
      console.log(
        `Team REST exact match: ${refStats.teamRest.exactMatched}/${refStats.teamRest.refCount} (${refStats.teamRest.missingTotal} ref routes unimplemented/differently parameterized)`,
      );
      console.log(
        `Node RPC exact match:  ${refStats.nodeRpc.exactMatched}/${refStats.nodeRpc.refCount} (missing: ${refStats.nodeRpc.missing.join(', ') || 'none'})`,
      );
    } else {
      console.log('Reference repo not found locally; skipped dual-repo diff.');
    }
  }

  if (
    awbViolations.length > 0 ||
    (args.strictGuards &&
      (wiringWarnings.length > 0 ||
        unusedExports.length > 0 ||
        i18nBrandIssues.length > 0 ||
        uiComponents.issues.length > 0))
  ) {
    process.exit(1);
  }
}

main();
