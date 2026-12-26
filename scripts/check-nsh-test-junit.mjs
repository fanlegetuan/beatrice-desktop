#!/usr/bin/env node
/**
 * JUnit known-failures allowlist & ratchet checker for `nsh test --junit`.
 *
 * Policy:
 *   - Failing tests explicitly listed in `scripts/nsh-test-known-failures.json` do NOT fail CI.
 *   - ANY new failing test NOT in the allowlist FAILS CI (exit 1).
 *   - ANY test in the allowlist that now PASSES FAILS CI (exit 1) so it must be pruned immediately.
 *   - ANY test in the allowlist that DID NOT RUN FAILS CI (exit 1) so tests cannot be silently deleted/renamed.
 *   - ANY skipped test FAILS CI (exit 1).
 *   - Missing/empty/truncated JUnit XML (< minTotalCases) FAILS CI (exit 1, fail-closed).
 *   - Optional `--log <file> [--max-effect-warnings <n>]` enforces an upper bound (default 0) on
 *     `a signal was written in an effect` secondary-recomputation warnings.
 *
 * Usage:
 *   node scripts/check-nsh-test-junit.mjs --junit <file.xml> [--allowlist <file.json>] [--platform linux|windows] [--log <test.log>] [--max-effect-warnings 0] [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ALLOWLIST = path.join(__dirname, 'nsh-test-known-failures.json');

export function normalizeFilePath(raw) {
  return String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

export function decodeXmlEntities(str) {
  return String(str || '').replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (full, ent) => {
    if (ent === 'lt') return '<';
    if (ent === 'gt') return '>';
    if (ent === 'amp') return '&';
    if (ent === 'quot') return '"';
    if (ent === 'apos') return "'";
    if (ent.startsWith('#x') || ent.startsWith('#X')) {
      const code = Number.parseInt(ent.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (ent.startsWith('#')) {
      const code = Number.parseInt(ent.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

/**
 * Finds the end index (`>`) of an XML start/self-closing tag starting at `startIdx` (`<`),
 * properly skipping quoted attribute values (which may legally contain raw `>` such as `A->B`).
 */
function findTagEnd(xml, startIdx) {
  let i = startIdx + 1;
  const n = xml.length;
  let quote = 0;
  while (i < n) {
    const c = xml.charCodeAt(i);
    if (quote !== 0) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) {
      quote = c;
    } else if (c === 62) {
      return i;
    }
    i += 1;
  }
  return -1;
}

function parseAttributes(attrText) {
  const attrs = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

/**
 * Parses JUnit XML emitted by `nsh test --junit` into a flat list of testcases.
 * Handles self-closing `<testcase .../>`, paired `<testcase>...</testcase>`,
 * `<failure>`, `<error>`, `<skipped>`, and raw `>` inside quoted attribute values.
 */
export function parseJunitXml(xml) {
  if (typeof xml !== 'string' || !xml.trim()) {
    return { cases: [], summary: { total: 0, passed: 0, failed: 0, skipped: 0 } };
  }
  // Remove XML comments so commented-out tags are ignored
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, '');
  const cases = [];
  let currentSuiteName = '';
  let i = 0;
  const n = cleaned.length;

  while (i < n) {
    const lt = cleaned.indexOf('<', i);
    if (lt === -1) break;
    if (cleaned.startsWith('<![CDATA[', lt)) {
      const end = cleaned.indexOf(']]>', lt + 9);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (cleaned.startsWith('<?', lt) || cleaned.startsWith('<!', lt)) {
      const end = cleaned.indexOf('>', lt + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }
    const tagEnd = findTagEnd(cleaned, lt);
    if (tagEnd === -1) break;

    const rawTag = cleaned.slice(lt + 1, tagEnd);
    const selfClosing = rawTag.endsWith('/');
    const inner = (selfClosing ? rawTag.slice(0, -1) : rawTag).trim();

    if (inner.startsWith('/')) {
      const closeName = inner.slice(1).trim();
      if (closeName === 'testsuite') currentSuiteName = '';
      i = tagEnd + 1;
      continue;
    }

    const spaceIdx = inner.search(/\s/);
    const tagName = spaceIdx === -1 ? inner : inner.slice(0, spaceIdx);
    const attrText = spaceIdx === -1 ? '' : inner.slice(spaceIdx + 1);

    if (tagName === 'testsuite') {
      const attrs = parseAttributes(attrText);
      if (!selfClosing) {
        currentSuiteName = attrs.name || '';
      }
      i = tagEnd + 1;
      continue;
    }

    if (tagName === 'testcase') {
      const attrs = parseAttributes(attrText);
      let body = '';
      let nextPos = tagEnd + 1;
      if (!selfClosing) {
        const closeTag = cleaned.indexOf('</testcase>', nextPos);
        if (closeTag !== -1) {
          body = cleaned.slice(nextPos, closeTag);
          nextPos = closeTag + '</testcase>'.length;
        }
      }

      let status = 'passed';
      let message = '';
      const failMatch = body.match(/<(failure|error)\b([\s\S]*?)(?:\/>|>([\s\S]*?)<\/\1>)/);
      const skipMatch = !failMatch ? body.match(/<skipped\b([\s\S]*?)(?:\/>|>([\s\S]*?)<\/skipped>)/) : null;

      if (failMatch) {
        status = 'failed';
        const fAttrs = parseAttributes(failMatch[2] || '');
        const rawBody = decodeXmlEntities((failMatch[3] || '').trim());
        message = (fAttrs.message || rawBody.split('\n')[0] || 'test failed').trim();
      } else if (skipMatch) {
        status = 'skipped';
        const sAttrs = parseAttributes(skipMatch[1] || '');
        message = (sAttrs.message || 'skipped').trim();
      }

      const file = normalizeFilePath(attrs.classname || currentSuiteName || '');
      const name = (attrs.name || '').trim();
      cases.push({ file, name, status, message });
      i = nextPos;
      continue;
    }

    i = tagEnd + 1;
  }

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const c of cases) {
    if (c.status === 'passed') passed += 1;
    else if (c.status === 'failed') failed += 1;
    else if (c.status === 'skipped') skipped += 1;
  }

  return {
    cases,
    summary: {
      total: cases.length,
      passed,
      failed,
      skipped,
    },
  };
}

export function caseKey(file, name) {
  return `${normalizeFilePath(file)} :: ${String(name || '').trim()}`;
}

export function evaluateJunit(parsed, allowlist, options = {}) {
  const errors = [];
  const platform = options.platform ? String(options.platform).toLowerCase() : null;
  const rawKnown = Array.isArray(allowlist?.knownFailures) ? allowlist.knownFailures : [];

  const activeKnown = [];
  const knownByKey = new Map();
  for (const entry of rawKnown) {
    if (platform && Array.isArray(entry.platforms) && entry.platforms.length > 0) {
      const normalizedPlatforms = entry.platforms.map((p) => String(p).toLowerCase());
      if (!normalizedPlatforms.includes(platform)) continue;
    }
    const normEntry = {
      file: normalizeFilePath(entry.file),
      name: String(entry.name || '').trim(),
      reason: entry.reason || '',
      flaky: entry.flaky === true,
    };
    const key = caseKey(normEntry.file, normEntry.name);
    if (knownByKey.has(key)) {
      errors.push(`Duplicate entry in known-failures allowlist: ${key}`);
      continue;
    }
    knownByKey.set(key, normEntry);
    activeKnown.push({ key, ...normEntry });
  }

  const cases = Array.isArray(parsed?.cases) ? parsed.cases : [];
  if (cases.length === 0) {
    errors.push('No <testcase> entries found in JUnit report (tests did not execute or report is malformed)');
  }
  const minTotal = allowlist?.minTotalCases;
  if (typeof minTotal === 'number' && cases.length < minTotal) {
    errors.push(
      `Executed test case count (${cases.length}) is below baseline floor minTotalCases (${minTotal}) — partial run or deleted tests`,
    );
  }

  // Group observed cases by canonical key
  const observedByKey = new Map();
  const skippedCases = [];
  const unexpectedFailures = [];
  let matchedKnownFailures = 0;

  for (const tc of cases) {
    const key = caseKey(tc.file, tc.name);
    if (!observedByKey.has(key)) observedByKey.set(key, []);
    observedByKey.get(key).push(tc);

    if (tc.status === 'skipped') {
      skippedCases.push(tc);
      errors.push(`Skipped test not allowed: [${tc.file}] ${tc.name}`);
    } else if (tc.status === 'failed') {
      if (knownByKey.has(key)) {
        matchedKnownFailures += 1;
      } else {
        unexpectedFailures.push(tc);
        const detail = tc.message ? ` — ${tc.message.slice(0, 180)}` : '';
        errors.push(`NEW test failure (not in known-failures allowlist): [${tc.file}] ${tc.name}${detail}`);
      }
    }
  }

  const fixedKnownFailures = [];
  const missingKnownFailures = [];
  let flakyPassedCount = 0;
  let flakyFailedCount = 0;
  for (const entry of activeKnown) {
    const runs = observedByKey.get(entry.key);
    if (!runs || runs.length === 0) {
      missingKnownFailures.push(entry);
      errors.push(
        `Known failure entry did not run (test deleted or renamed?): [${entry.file}] ${entry.name} — verify test exists or remove from scripts/nsh-test-known-failures.json`,
      );
    } else if (entry.flaky) {
      if (runs.every((r) => r.status === 'passed')) flakyPassedCount += 1;
      else flakyFailedCount += 1;
    } else if (runs.every((r) => r.status === 'passed')) {
      fixedKnownFailures.push(entry);
      errors.push(
        `Known failure now PASSES — remove it from scripts/nsh-test-known-failures.json: [${entry.file}] ${entry.name}`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      total: cases.length,
      passed: parsed?.summary?.passed ?? 0,
      failed: parsed?.summary?.failed ?? 0,
      skipped: skippedCases.length,
      allowlistCount: activeKnown.length,
      flakyAllowlistCount: activeKnown.filter((e) => e.flaky).length,
      flakyPassedCount,
      flakyFailedCount,
      matchedKnownFailures,
      unexpectedFailureCount: unexpectedFailures.length,
      fixedKnownFailureCount: fixedKnownFailures.length,
      missingKnownFailureCount: missingKnownFailures.length,
    },
    unexpectedFailures,
    fixedKnownFailures,
    missingKnownFailures,
    skippedCases,
  };
}

export function countEffectWriteWarnings(logText) {
  if (typeof logText !== 'string' || !logText) return { total: 0, topSites: [] };
  const counts = new Map();
  let total = 0;
  for (const line of logText.split(/\r?\n/)) {
    if (!line.includes('a signal was written in an effect')) continue;
    total += 1;
    const m = /at ([^ ]+) \(([^)]+)\)/.exec(line);
    const site = m ? `${m[1]} @ ${m[2].replace(/^(\.\.\/)+/, 'src/').replace(/^src\/src\//, 'src/')}` : line.trim();
    counts.set(site, (counts.get(site) ?? 0) + 1);
  }
  const topSites = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([site, count]) => ({ site, count }));
  return { total, topSites };
}

export function evaluateEffectWarnings(logText, maxAllowed = 0) {
  const { total, topSites } = countEffectWriteWarnings(logText);
  const ok = total <= maxAllowed;
  const errors = ok
    ? []
    : [
        `Found ${total} effect() signal-write warning(s) exceeding budget ${maxAllowed}: ${topSites
          .slice(0, 5)
          .map((x) => `${x.count}x ${x.site}`)
          .join('; ')}`,
      ];
  return { ok, total, maxAllowed, topSites, errors };
}

function parseArgs(argv) {
  const args = { junit: '', allowlist: DEFAULT_ALLOWLIST, platform: '', log: '', maxEffectWarnings: 0, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--junit' && argv[i + 1]) args.junit = path.resolve(argv[++i]);
    else if (a === '--allowlist' && argv[i + 1]) args.allowlist = path.resolve(argv[++i]);
    else if (a === '--platform' && argv[i + 1]) args.platform = argv[++i];
    else if (a === '--log' && argv[i + 1]) args.log = path.resolve(argv[++i]);
    else if (a === '--max-effect-warnings' && argv[i + 1]) args.maxEffectWarnings = Number.parseInt(argv[++i], 10);
    else if (a === '--json') args.json = true;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.junit) {
    console.error('Usage: node scripts/check-nsh-test-junit.mjs --junit <path.xml> [--allowlist <path.json>] [--platform linux|windows] [--log <path.log>] [--max-effect-warnings 0] [--json]');
    process.exit(1);
  }
  if (!fs.existsSync(args.junit)) {
    console.error(`[FAIL] JUnit report not found: ${args.junit} (did nsh test fail before generating a report?)`);
    process.exit(1);
  }
  if (!fs.existsSync(args.allowlist)) {
    console.error(`[FAIL] Known-failures allowlist not found: ${args.allowlist}`);
    process.exit(1);
  }
  if (args.log && !fs.existsSync(args.log)) {
    console.error(`[FAIL] Test log not found: ${args.log}`);
    process.exit(1);
  }

  const xml = fs.readFileSync(args.junit, 'utf8');
  const allowlist = JSON.parse(fs.readFileSync(args.allowlist, 'utf8'));
  const parsed = parseJunitXml(xml);
  const res = evaluateJunit(parsed, allowlist, { platform: args.platform || null });
  const effectCheck = args.log
    ? evaluateEffectWarnings(fs.readFileSync(args.log, 'utf8'), Number.isFinite(args.maxEffectWarnings) ? args.maxEffectWarnings : 0)
    : null;
  if (effectCheck && !effectCheck.ok) {
    res.ok = false;
    res.errors.push(...effectCheck.errors);
  }

  if (args.json) {
    console.log(JSON.stringify({ ...res, effectWarnings: effectCheck }, null, 2));
  } else {
    const s = res.summary;
    console.log('=== Beatrice NSH Test JUnit Known-Failures Gate ===');
    console.log(
      `Executed cases: ${s.total} (passed: ${s.passed}, failed: ${s.failed}, skipped: ${s.skipped}) | floor >= ${allowlist.minTotalCases ?? 0}`,
    );
    console.log(
      `Allowlist (${s.allowlistCount} entries, ${s.flakyAllowlistCount} flaky): ${s.matchedKnownFailures} matched known failure(s), ${s.unexpectedFailureCount} NEW failure(s), ${s.fixedKnownFailureCount} FIXED (must prune), ${s.missingKnownFailureCount} missing`,
    );
    if (s.flakyAllowlistCount > 0) {
      console.log(`Flaky baseline entries (${s.flakyAllowlistCount}): ${s.flakyPassedCount} passed, ${s.flakyFailedCount} failed`);
    }
    if (effectCheck) {
      console.log(`Effect signal-write warnings: ${effectCheck.total} / budget <= ${effectCheck.maxAllowed}`);
    }
    for (const err of res.errors) {
      console.log(`  [FAIL] ${err}`);
    }
    console.log(`Result: ${res.ok ? 'PASS' : `FAIL (${res.errors.length} issue(s))`}`);
  }

  if (!res.ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
