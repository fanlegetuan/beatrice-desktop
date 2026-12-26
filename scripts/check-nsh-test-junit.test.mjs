import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { caseKey, countEffectWriteWarnings, decodeXmlEntities, evaluateEffectWarnings, evaluateJunit, normalizeFilePath, parseJunitXml } from './check-nsh-test-junit.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

test('parseJunitXml handles raw > in attributes, XML entities, Windows paths, failures and skips', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="nsh test" tests="4" failures="2" errors="0" skipped="1">
  <testsuite name="src\\protocol\\sample.test.ts" tests="4">
    <testcase classname="src\\protocol\\sample.test.ts" name="passes A->B->A &amp; checks &lt;tag&gt;" time="0.002"/>
    <testcase classname="./src/protocol/sample.test.ts" name="fails with arrow A->B" time="0.003">
      <failure message="expected 1 &gt; 2">line1&#10;line2</failure>
    </testcase>
    <testcase classname="src/protocol/sample.test.ts" name="errors out" time="0.001">
      <error message="boom"/>
    </testcase>
    <testcase classname="src/protocol/sample.test.ts" name="was skipped" time="0.000">
      <skipped message="ignored"/>
    </testcase>
  </testsuite>
</testsuites>`;
  const parsed = parseJunitXml(xml);
  assert.deepEqual(parsed.summary, { total: 4, passed: 1, failed: 2, skipped: 1 });
  assert.equal(parsed.cases[0].file, 'src/protocol/sample.test.ts');
  assert.equal(parsed.cases[0].name, 'passes A->B->A & checks <tag>');
  assert.equal(parsed.cases[0].status, 'passed');
  assert.equal(parsed.cases[1].file, 'src/protocol/sample.test.ts');
  assert.equal(parsed.cases[1].name, 'fails with arrow A->B');
  assert.equal(parsed.cases[1].status, 'failed');
  assert.equal(parsed.cases[1].message, 'expected 1 > 2');
  assert.equal(parsed.cases[2].status, 'failed');
  assert.equal(parsed.cases[3].status, 'skipped');
  assert.equal(decodeXmlEntities('&quot;a&apos;&#65;&#x42;'), '"a\'AB');
  assert.equal(normalizeFilePath('.\\src\\a\\b.ts'), 'src/a/b.ts');
});

test('evaluateJunit passes when only allowlisted failures fail and fails on NEW failures', () => {
  const xml = `<testsuites>
    <testsuite name="src/a.test.ts">
      <testcase classname="src/a.test.ts" name="ok-1"/>
      <testcase classname="src/a.test.ts" name="known-fail"><failure message="old bug"/></testcase>
    </testsuite>
  </testsuites>`;
  const allowlist = {
    minTotalCases: 2,
    knownFailures: [{ file: 'src/a.test.ts', name: 'known-fail' }],
  };
  const passRes = evaluateJunit(parseJunitXml(xml), allowlist);
  assert.equal(passRes.ok, true);
  assert.equal(passRes.summary.matchedKnownFailures, 1);
  assert.equal(passRes.summary.unexpectedFailureCount, 0);

  // Add a NEW unexpected failure -> MUST fail
  const xmlWithNewFail = `<testsuites>
    <testsuite name="src/a.test.ts">
      <testcase classname="src/a.test.ts" name="ok-1"><failure message="regression!"/></testcase>
      <testcase classname="src/a.test.ts" name="known-fail"><failure message="old bug"/></testcase>
    </testsuite>
  </testsuites>`;
  const failRes = evaluateJunit(parseJunitXml(xmlWithNewFail), allowlist);
  assert.equal(failRes.ok, false);
  assert.equal(failRes.summary.unexpectedFailureCount, 1);
  assert.ok(failRes.errors.some((e) => e.includes('NEW test failure') && e.includes('ok-1')));
});

test('evaluateJunit ratchets down: fails when a known failure now PASSES or was deleted/skipped', () => {
  const allowlist = {
    minTotalCases: 2,
    knownFailures: [{ file: 'src/a.test.ts', name: 'known-fail' }],
  };

  // Fixed known failure -> MUST fail so it gets removed from allowlist
  const xmlFixed = `<testsuites>
    <testsuite name="src/a.test.ts">
      <testcase classname="src/a.test.ts" name="ok-1"/>
      <testcase classname="src/a.test.ts" name="known-fail"/>
    </testsuite>
  </testsuites>`;
  const fixedRes = evaluateJunit(parseJunitXml(xmlFixed), allowlist);
  assert.equal(fixedRes.ok, false);
  assert.equal(fixedRes.summary.fixedKnownFailureCount, 1);
  assert.ok(fixedRes.errors.some((e) => e.includes('Known failure now PASSES') && e.includes('known-fail')));

  // Deleted known failure (never ran) -> MUST fail
  const xmlDeleted = `<testsuites>
    <testsuite name="src/a.test.ts">
      <testcase classname="src/a.test.ts" name="ok-1"/>
      <testcase classname="src/a.test.ts" name="ok-2"/>
    </testsuite>
  </testsuites>`;
  const missingRes = evaluateJunit(parseJunitXml(xmlDeleted), allowlist);
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.summary.missingKnownFailureCount, 1);
  assert.ok(missingRes.errors.some((e) => e.includes('did not run')));

  // Skipped test -> MUST fail
  const xmlSkipped = `<testsuites>
    <testsuite name="src/a.test.ts">
      <testcase classname="src/a.test.ts" name="ok-1"><skipped/></testcase>
      <testcase classname="src/a.test.ts" name="known-fail"><failure message="old"/></testcase>
    </testsuite>
  </testsuites>`;
  const skippedRes = evaluateJunit(parseJunitXml(xmlSkipped), allowlist);
  assert.equal(skippedRes.ok, false);
  assert.equal(skippedRes.summary.skipped, 1);
  assert.ok(skippedRes.errors.some((e) => e.includes('Skipped test not allowed')));
});

test('evaluateJunit fails closed on empty XML, below-floor count, and duplicate allowlist entries', () => {
  const allowlist = {
    minTotalCases: 10,
    knownFailures: [
      { file: 'src/a.test.ts', name: 'dup' },
      { file: 'src/a.test.ts', name: 'dup' },
    ],
  };
  const emptyRes = evaluateJunit(parseJunitXml(''), allowlist);
  assert.equal(emptyRes.ok, false);
  assert.ok(emptyRes.errors.some((e) => e.includes('No <testcase>')));
  assert.ok(emptyRes.errors.some((e) => e.includes('below baseline floor')));
  assert.ok(emptyRes.errors.some((e) => e.includes('Duplicate entry')));
});

test('evaluateJunit honors optional platforms filter on allowlist entries', () => {
  const xml = `<testsuites>
    <testsuite name="src/a.test.ts">
      <testcase classname="src/a.test.ts" name="linux-only-fail"/>
    </testsuite>
  </testsuites>`;
  const allowlist = {
    minTotalCases: 1,
    knownFailures: [{ file: 'src/a.test.ts', name: 'linux-only-fail', platforms: ['linux'] }],
  };
  // On windows, linux-only-fail is not in active allowlist -> passing is OK
  assert.equal(evaluateJunit(parseJunitXml(xml), allowlist, { platform: 'windows' }).ok, true);
  // On linux, linux-only-fail passed -> must be pruned
  assert.equal(evaluateJunit(parseJunitXml(xml), allowlist, { platform: 'linux' }).ok, false);
});

test('evaluateJunit allows flaky: true entries to pass or fail but still rejects deletion or skip', () => {
  const allowlist = {
    minTotalCases: 2,
    knownFailures: [
      { file: 'src/a.test.ts', name: 'flaky-timing', flaky: true, reason: 'timing sensitive' },
      { file: 'src/a.test.ts', name: 'det-fail' },
    ],
  };
  const xmlPass = `<testsuites><testsuite name="src/a.test.ts">
    <testcase classname="src/a.test.ts" name="flaky-timing"/>
    <testcase classname="src/a.test.ts" name="det-fail"><failure message="x"/></testcase>
  </testsuite></testsuites>`;
  const r1 = evaluateJunit(parseJunitXml(xmlPass), allowlist);
  assert.equal(r1.ok, true);
  assert.equal(r1.summary.flakyPassedCount, 1);

  const xmlFail = `<testsuites><testsuite name="src/a.test.ts">
    <testcase classname="src/a.test.ts" name="flaky-timing"><failure message="timeout"/></testcase>
    <testcase classname="src/a.test.ts" name="det-fail"><failure message="x"/></testcase>
  </testsuite></testsuites>`;
  const r2 = evaluateJunit(parseJunitXml(xmlFail), allowlist);
  assert.equal(r2.ok, true);
  assert.equal(r2.summary.flakyFailedCount, 1);

  const xmlDeleted = `<testsuites><testsuite name="src/a.test.ts">
    <testcase classname="src/a.test.ts" name="other"/>
    <testcase classname="src/a.test.ts" name="det-fail"><failure message="x"/></testcase>
  </testsuite></testsuites>`;
  assert.equal(evaluateJunit(parseJunitXml(xmlDeleted), allowlist).ok, false);
});

test('committed scripts/nsh-test-known-failures.json is well-formed with existing files and unique keys', () => {
  const allowlistPath = path.join(__dirname, 'nsh-test-known-failures.json');
  const allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));
  assert.equal(typeof allowlist.minTotalCases, 'number');
  assert.ok(allowlist.minTotalCases >= 1000);
  assert.ok(Array.isArray(allowlist.knownFailures));
  const seen = new Set();
  for (const entry of allowlist.knownFailures) {
    assert.ok(entry.file && typeof entry.file === 'string');
    assert.ok(entry.name && typeof entry.name === 'string');
    if (entry.flaky) {
      assert.ok(entry.reason && typeof entry.reason === 'string', 'flaky entries must include an explicit reason');
    }
    const norm = normalizeFilePath(entry.file);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, norm)), true, `Allowlist file does not exist: ${norm}`);
    const k = caseKey(norm, entry.name);
    assert.equal(seen.has(k), false, `Duplicate allowlist entry: ${k}`);
    seen.add(k);
  }
});

test('evaluateEffectWarnings counts signal-write-in-effect warnings and enforces zero-warning budget', () => {
  const cleanLog = '✓ App.test.tsx › boots cleanly (1.0s)\n✓ 10 tests: 10 passed, 0 failed\n';
  assert.deepEqual(countEffectWriteWarnings(cleanLog), { total: 0, topSites: [] });
  assert.equal(evaluateEffectWarnings(cleanLog, 0).ok, true);

  const noisyLog = [
    'warn a signal was written in an effect at set (../../state/windowState.ts:137:61): it makes the graph run again',
    'warn a signal was written in an effect at set (src/state/windowState.ts:137:61): it makes the graph run again',
    'warn a signal was written in an effect at <anonymous> (../src/features/team/Foo.tsx:10:5): it makes the graph run again',
  ].join('\n');
  const failRes = evaluateEffectWarnings(noisyLog, 0);
  assert.equal(failRes.ok, false);
  assert.equal(failRes.total, 3);
  assert.equal(failRes.topSites[0].site, 'set @ src/state/windowState.ts:137:61');
  assert.equal(failRes.topSites[0].count, 2);
  assert.equal(evaluateEffectWarnings(noisyLog, 3).ok, true);
});
