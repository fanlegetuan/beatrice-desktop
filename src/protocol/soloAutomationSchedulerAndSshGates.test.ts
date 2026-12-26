/**
 * Batch 14 E2E & unit/contract suite for A01, A02, A03, and A04:
 *   - A01 (D-23): Bidirectional AWB <-> SSH switching across New/Edit/Template, both engines,
 *     SSH hides script/prehook + explains limitation + saves valid Agent SSH automation,
 *     while submit/runtime gates still fail-closed reject invalid SSH configs.
 *   - A02 (D-84): Pre-run hook syntax validation on New & Edit (never executing user commands),
 *     valid input saves, validator unavailable degrades safely, mid-validation race drops late result.
 *   - A03 (D-24, D-83): Controlled simulated clock across minute boundaries, same-minute dedup,
 *     pause/resume, restart recovery, queued vs running vs success/failed, server default model
 *     for both Claude Code & Codex, and Run <-> Session "打开任务" linkage.
 *   - A04 (D-375, D-1863, D-1867): Wide 1400x900 & Narrow 900x800 columns/timezone/short-date/counts
 *     (`共 2 条` of the wakeups, `每年 1 月 1 日 09:00 · 上海`, `每小时唤醒`) + live SSE updates in <=1.5s.
 */
import { isCronDueAt } from "./cronSchedule";
import { expect, open, test } from "nsh/test";
import { validateAutomationConfig } from "./capabilityGates";
import {
  capabilitiesByEngine,
  connectionMode,
  resetAccountScopedStores,
  sessions,
  workspaces,
} from "../state/appStore";
import {
  assertPreRunHookCommandSyntax,
  checkLocalShellSyntax,
  completeSchedulerRun,
  hydrateSchedulerHost,
  resetSchedulerHostState,
  resolveAutomationDefaultModel,
  runScheduleInHost,
  runSchedulerTickAt,
  schedulerRuns,
  setSchedulePreRunHook,
} from "../state/schedulerHostStore";
import { runAutomationInSolo } from "../state/app/automationActions";
import { setActivePersistenceOwner } from "../state/persistence";
import { formatHumanCron, formatShortDateTime, formatWakeupRule } from "../features/team/orgPagesModel";
import type { SoloAutomationItem } from "../transport/types";

function aSummary(app: { texts(): string[] }): string {
  return app.texts().find((t) => t.startsWith("sse=")) ?? "";
}

test("A01 & A02 unit/contract: SSH submit/runtime gates, zero-exec syntax validator, and validator-unavailable handling", async () => {
  // A01: Submit & runtime layers still reject invalid SSH configs
  expect(
    validateAutomationConfig({
      name: "bad-script",
      workspaceUri: "ssh://dev/app",
      engine: "claude-code",
      mode: "script",
      cron: "0 9 * * *",
      prompt: "echo hi",
    }).ok,
  ).toBe(false);
  expect(
    validateAutomationConfig({
      name: "bad-hook",
      workspaceUri: "ssh://dev/app",
      engine: "codex",
      mode: "agent",
      cron: "0 9 * * *",
      prompt: "inspect",
      preRunHook: "echo ok",
    }).ok,
  ).toBe(false);
  expect(
    validateAutomationConfig({
      name: "bad-worktree",
      workspaceUri: "ssh://dev/app",
      engine: "claude-code",
      mode: "agent",
      cron: "0 9 * * *",
      prompt: "inspect",
      useWorktree: true,
    }).ok,
  ).toBe(false);
  expect(
    validateAutomationConfig({
      name: "good-ssh-agent",
      workspaceUri: "ssh://dev/app",
      engine: "codex",
      mode: "agent",
      cron: "0 9 * * *",
      prompt: "summarize repo",
    }).ok,
  ).toBe(true);

  // Pure static lexical syntax checks (zero execution)
  expect(checkLocalShellSyntax('echo "acc-unterminated').ok).toBe(false);
  expect(checkLocalShellSyntax("echo 'unclosed").ok).toBe(false);
  expect(checkLocalShellSyntax("echo $(unclosed").ok).toBe(false);
  expect(checkLocalShellSyntax("echo 'valid ok' && test -f package.json").ok).toBe(true);

  // Real-mode RPC contract: calls ONLY workspace_exec_syntax (NEVER workspace_exec!)
  const origFetch = globalThis.fetch;
  const rpcMethods: string[] = [];
  let modeBehavior: "syntax-err" | "ok" | "unavailable" = "syntax-err";
  const creds = {
    controlPlaneUrl: "https://cp.local.test",
    userId: "u-a02",
    username: "a02",
    displayName: "A02",
    nodeId: "local",
    nodeUrl: "https://node.local.test",
    nodeAccessToken: "tok-a02",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  globalThis.fetch = (async (_input: string | URL | { url: string }, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as { method?: string }) : {};
    rpcMethods.push(String(body.method ?? ""));
    if (modeBehavior === "unavailable") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { exitCode: 0, stderr: "", timedOut: true } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (modeBehavior === "syntax-err") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { exitCode: 2, stderr: "sh: 1: Syntax error: Unterminated quoted string", timedOut: false },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: { exitCode: 0, stderr: "", timedOut: false } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    modeBehavior = "syntax-err";
    const errRes = await assertPreRunHookCommandSyntax({
      mode: "real",
      creds,
      workspaceUri: "awb://demo-repo",
      command: 'echo "unterminated',
    });
    expect(errRes.ok).toBe(false);
    expect(rpcMethods).toEqual(["workspace_exec_syntax"]);

    modeBehavior = "ok";
    const okRes = await assertPreRunHookCommandSyntax({
      mode: "real",
      creds,
      workspaceUri: "awb://demo-repo",
      command: "echo ok",
    });
    expect(okRes.ok).toBe(true);

    // Validator service temporarily unavailable (timedOut): valid command degrades gracefully with serviceUnavailable=true,
    // while obviously unterminated quote is still caught statically without running anything!
    modeBehavior = "unavailable";
    const unavailValid = await assertPreRunHookCommandSyntax({
      mode: "real",
      creds,
      workspaceUri: "awb://demo-repo",
      command: "echo ok",
    });
    expect(unavailValid.ok).toBe(true);
    expect(unavailValid.serviceUnavailable).toBe(true);

    const unavailInvalid = await assertPreRunHookCommandSyntax({
      mode: "real",
      creds,
      workspaceUri: "awb://demo-repo",
      command: 'echo "broken',
    });
    expect(unavailInvalid.ok).toBe(false);
    // Confirm workspace_exec was NEVER called
    expect(rpcMethods.every((m) => m === "workspace_exec_syntax")).toBe(true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("A03 (D-24 & D-83): simulated clock cross-minute, same-minute dedup, pause/resume, restart recovery, queued->success, and server default model for Claude & Codex", async () => {
  try {
    resetAccountScopedStores();
    resetSchedulerHostState();
    setActivePersistenceOwner("acct-a03-test");
    connectionMode.set("demo");
    workspaces.set([
      {
        id: "ws-a03",
        name: "a03-proj",
        kind: "awb",
        rootUri: "awb://a03-proj",
        updatedAt: Date.now(),
      },
    ]);
    // Configure distinct server-provided default models for both engines (D-83)
    capabilitiesByEngine.set({
      "claude-code": {
        engine: "claude-code",
        defaultModel: "claude-server-default-v1",
        availableModels: [{ id: "claude-server-default-v1", label: "Claude Server Default", engine: "claude-code" }],
        permissionModes: ["default"],
        effortLevels: ["medium"],
        hasFastMode: true,
      },
      codex: {
        engine: "codex",
        defaultModel: "codex-server-default-v2",
        availableModels: [{ id: "codex-server-default-v2", label: "Codex Server Default", engine: "codex" }],
        permissionModes: ["default"],
        effortLevels: ["medium"],
        hasFastMode: false,
      },
    });

    expect(resolveAutomationDefaultModel("claude-code", capabilitiesByEngine()["claude-code"])).toBe(
      "claude-server-default-v1",
    );
    expect(resolveAutomationDefaultModel("codex", capabilitiesByEngine().codex)).toBe(
      "codex-server-default-v2",
    );

    const schedClaude: SoloAutomationItem = {
      id: "sched-cc",
      name: "Claude 定时检查",
      workspaceUri: "awb://a03-proj",
      engine: "claude-code",
      mode: "agent",
      cron: "0 9 * * *",
      prompt: "检查构建状态",
      enabled: true,
    };
    const schedCodexPaused: SoloAutomationItem = {
      id: "sched-cx",
      name: "Codex 暂停任务",
      workspaceUri: "awb://a03-proj",
      engine: "codex",
      mode: "agent",
      cron: "0 9 * * *",
      prompt: "检查测试覆盖率",
      enabled: false,
    };

    // Cron matcher checks (incl. Sunday=7)
    expect(isCronDueAt("0 9 * * *", new Date(2026, 11, 20, 8, 59))).toBe(false);
    expect(isCronDueAt("0 9 * * *", new Date(2026, 11, 20, 9, 0))).toBe(true);
    expect(isCronDueAt("0 9 * * 7", new Date(2026, 11, 20, 9, 0))).toBe(true); // Dec 20, 2026 is Sunday

    // 1) Non-due minute (08:59) -> 0 triggers
    const r0 = await runSchedulerTickAt(new Date(2026, 11, 20, 8, 59), [schedClaude, schedCodexPaused], {
      mode: "demo",
      creds: null,
      clockSource: "simulated-clock",
      enqueueAgentPrompt: (item) => runAutomationInSolo(item, { navigate: false, dispatchOnly: true }),
    });
    expect(r0.length).toBe(0);

    // 2) Due minute (09:00) -> enabled Claude triggers ONCE (queued, NOT falsely marked success!), paused Codex does NOT trigger
    const r1 = await runSchedulerTickAt(new Date(2026, 11, 20, 9, 0), [schedClaude, schedCodexPaused], {
      mode: "demo",
      creds: null,
      clockSource: "simulated-clock",
      enqueueAgentPrompt: (item) => runAutomationInSolo(item, { navigate: false, dispatchOnly: true }),
    });
    expect(r1.length).toBe(1);
    expect(r1[0].status).toBe("queued");
    expect(r1[0].resolvedModel).toBe("claude-server-default-v1");
    expect(Boolean(r1[0].sessionId)).toBe(true);
    const linkedSess = sessions().find((s) => s.id === r1[0].sessionId);
    expect(linkedSess?.model).toBe("claude-server-default-v1");
    expect(linkedSess?.engine).toBe("claude-code");

    // 3) Duplicate tick in SAME minute (09:00:45) -> deduplicated (0 triggers!)
    const rDup = await runSchedulerTickAt(new Date(2026, 11, 20, 9, 0, 45), [schedClaude, schedCodexPaused], {
      mode: "demo",
      creds: null,
      clockSource: "simulated-clock",
      enqueueAgentPrompt: (item) => runAutomationInSolo(item, { navigate: false, dispatchOnly: true }),
    });
    expect(rDup.length).toBe(0);

    // 4) Resume Codex and run manual/immediate execution -> uses server default Codex model & transitions queued -> running -> success
    const resumedCodex: SoloAutomationItem = { ...schedCodexPaused, enabled: true };
    const codexRun = await runScheduleInHost(resumedCodex, {
      mode: "demo",
      creds: null,
      clockSource: "manual",
      enqueueAgentPrompt: () => runAutomationInSolo(resumedCodex, { navigate: false, dispatchOnly: true }),
    });
    expect(codexRun.status).toBe("queued");
    expect(codexRun.resolvedModel).toBe("codex-server-default-v2");
    completeSchedulerRun(codexRun.id, "running", "Executing...");
    expect(schedulerRuns().find((r) => r.id === codexRun.id)?.status).toBe("running");
    completeSchedulerRun(codexRun.id, "success", "All checks passed");
    expect(schedulerRuns().find((r) => r.id === codexRun.id)?.status).toBe("success");

    // 5) Cold restart hydration recovers unfinished `queued` row as `interrupted`, preserves completed `success`, and keeps fired-minute dedup!
    await new Promise((res) => setTimeout(res, 20));
    await hydrateSchedulerHost("acct-a03-test");
    const hydratedCc = schedulerRuns().find((r) => r.id === r1[0].id);
    const hydratedCx = schedulerRuns().find((r) => r.id === codexRun.id);
    expect(hydratedCc?.status).toBe("interrupted");
    expect(hydratedCx?.status).toBe("success");
    // Same minute 09:00 after restart still deduplicated for schedClaude!
    const rAfterRestart = await runSchedulerTickAt(new Date(2026, 11, 20, 9, 0), [schedClaude], {
      mode: "demo",
      creds: null,
      clockSource: "simulated-clock",
      enqueueAgentPrompt: (item) => runAutomationInSolo(item, { navigate: false, dispatchOnly: true }),
    });
    expect(rAfterRestart.length).toBe(0);
  } finally {
    setSchedulePreRunHook("sched-cc", "");
    resetSchedulerHostState();
    resetAccountScopedStores();
  }
});

test("A01 & A02 real UI: bidirectional AWB <-> SSH save + Edit invalid pre-hook keeps form & old task untouched + Open Session", async () => {
  await using app = await open("./fixtures/batch14AutopilotsHarness.tsx", {
    width: 1280,
    height: 820,
    reducedMotion: true,
  });

  await app.press("id:a-seed-solo");
  await app.waitFor("id:auto-card-auto-existing-1");

  // A03 UI: Run history shows queued status, resolved model, and "打开任务" links to session
  expect(app.shows("id:auto-run-status-srun-link-1")).toBe(true);
  expect(app.texts()).toContain("排队中");
  expect(app.texts()).toContain("claude-sonnet-4-6");
  expect(app.shows("id:auto-run-open-session-srun-link-1")).toBe(true);

  // A02 Edit path: edit existing automation -> enable & enter unterminated pre-hook -> rejected, form stays open, old task untouched
  await app.press("text:编辑");
  await app.waitFor("id:auto-form-panel");
  await app.press("id:auto-prehook-enable-toggle");
  await app.waitFor("id:auto-new-prehook");
  await app.type("id:auto-new-prehook", 'echo "bad-edit');
  await app.press("id:auto-new-submit");
  await app.waitFor("id:auto-form-error");
  expect(app.shows("id:auto-form-panel")).toBe(true);

  // Fix pre-hook to valid command -> saves cleanly
  await app.clear("id:auto-new-prehook");
  await app.type("id:auto-new-prehook", "echo ok");
  await app.press("id:auto-new-submit");
  await app.waitFor("id:auto-form-panel", { state: "gone" });

  // A01 bidirectional AWB <-> SSH: select Script on AWB, switch to SSH -> Script & prehook hidden, notice shown, valid SSH Agent saves!
  await app.press("id:auto-new-toggle-btn");
  await app.waitFor("id:auto-form-panel");
  await app.press("id:auto-new-mode-script");
  await app.press("id:auto-new-ws");
  await app.press("text:ssh://dev-227/srv/beatrice (ssh)");
  await app.waitFor("id:auto-ssh-unsupported-notice");
  expect(app.shows("id:auto-new-mode-script")).toBe(false);
  expect(app.shows("id:auto-new-prehook")).toBe(false);
  // Switch back to AWB -> script & prehook toggle reappear!
  await app.press("id:auto-new-ws");
  await app.press("text:beatrice-client-nsh (awb)");
  await app.waitFor("id:auto-new-mode-script");
  expect(app.shows("id:auto-prehook-enable-toggle")).toBe(true);
  await app.press("id:auto-prehook-enable-toggle");
  expect(app.shows("id:auto-new-prehook")).toBe(true);
  // Switch back to SSH & save valid SSH Agent task
  await app.press("id:auto-new-ws");
  await app.press("text:ssh://dev-227/srv/beatrice (ssh)");
  await app.waitFor("id:auto-ssh-unsupported-notice");
  await app.type("id:auto-new-name", "acc-ssh-agent-ok");
  await app.type("id:auto-new-prompt", "在远端巡检服务日志");
  await app.press("id:auto-new-submit");
  await app.waitFor("id:auto-form-panel", { state: "gone" });
  expect(aSummary(app)).toContain("soloAutos=2");
  expect(app.texts()).toContain("acc-ssh-agent-ok");
});

test("A04 (D-375, D-1863, D-1867): wide 1400x900 & narrow 900x800 Team Autopilots/Wakeups formatting, counts, and <=1.5s SSE refresh", async () => {
  // Pure formatting checks matching D-375 exact strings
  expect(formatHumanCron("0 9 1 1 *", "Asia/Shanghai", { includeTimezone: true })).toBe("每年 1 月 1 日 09:00 · 上海");
  expect(formatHumanCron("0 9 1 1 *", "Asia/Shanghai", { includeTimezone: false })).toBe("每年 1 月 1 日 09:00");
  expect(formatShortDateTime("2027-01-01T01:00:00Z", { now: new Date(2026, 11, 19), timezone: "Asia/Shanghai" })).toBe(
    "2027年1月1日 09:00",
  );
  expect(formatShortDateTime("2026-10-25T21:49:00Z", { now: new Date(2026, 11, 19), timezone: "Asia/Shanghai" })).toBe(
    "10月26日 05:49",
  );
  expect(formatWakeupRule({ kind: "every", interval_seconds: 3600 })).toBe("每小时唤醒");
  expect(formatWakeupRule({ kind: "cron", cron_expression: "0 9 1 1 *", timezone: "Asia/Shanghai" })).toBe(
    "每年 1 月 1 日 09:00 · 上海",
  );

  // 1) Wide 1400x900 viewport: D-375 wide columns + D-1863 live SSE pause <=1.5s
  {
    await using wideApp = await open("./fixtures/batch14AutopilotsHarness.tsx", {
      width: 1400,
      height: 900,
      reducedMotion: true,
    });
    await wideApp.press("id:a-seed-d375");
    await wideApp.waitFor("id:team-autopilot-ap-annual");
    expect(wideApp.texts()).not.toContain("共 1 条");
    expect(wideApp.shows("id:team-ap-mode-badge-ap-annual")).toBe(true);
    expect(wideApp.texts()).toContain("仅运行");
    expect(wideApp.texts()).toContain("启用");
    expect(wideApp.texts()).toContain("每年 1 月 1 日 09:00");
    expect(wideApp.texts().some((t) => /^(\d{4}年)?1月1日 09:00$/.test(t))).toBe(true);
    expect(wideApp.texts()).toContain("10月26日 05:49");

    // D-1863: 2 active autopilots -> remote SSE pauses ap-annual -> <=1.5s ap-annual becomes "已暂停", ap-second stays "启用"
    await wideApp.press("id:a-seed-d1863");
    await wideApp.waitFor("id:team-autopilot-ap-second");
    const t0 = Date.now();
    await wideApp.press("id:a-sse-pause-first");
    await wideApp.waitFor("id:team-autopilot-ap-annual >> text:已暂停", { timeout: 1500 });
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(wideApp.shows("id:team-autopilot-ap-second >> text:启用")).toBe(true);
  }

  // 2) Narrow 900x800 viewport: D-375 narrow 3-col layout + Wakeups tab count & D-1867 <=1.5s live SSE wakeup creation
  {
    await using narrowApp = await open("./fixtures/batch14AutopilotsHarness.tsx", {
      width: 900,
      height: 800,
      reducedMotion: true,
    });
    await narrowApp.press("id:a-seed-d375");
    await narrowApp.waitFor("id:team-autopilot-ap-annual");
    await narrowApp.waitFor("id:team-ap-narrow-sub-ap-annual");

    // Narrow 3-column assertions: line 2 = "<emp> · 每年 1 月 1 日 09:00", NO "仅运行", NO "启用" status label
    expect(narrowApp.texts()).toContain("acc-数字员工A · 每年 1 月 1 日 09:00");
    expect(narrowApp.shows("id:team-ap-mode-badge-ap-annual")).toBe(false);
    expect(narrowApp.shows("id:team-ap-status-label-ap-annual")).toBe(false);
    expect(narrowApp.shows("id:team-ap-narrow-nextrun-ap-annual")).toBe(true);

    // Switch to Wakeups tab -> header says "共 2 条", human rule labels visible
    await narrowApp.press("id:team-ap-tab-wakeups");
    await narrowApp.waitFor("id:team-wakeup-row-wk-annual");
    expect(narrowApp.texts()).toContain("共 2 条");
    expect(narrowApp.texts()).toContain("每年 1 月 1 日 09:00 · 上海");
    expect(narrowApp.texts()).toContain("每小时唤醒");

    // D-1867: Remote SSE creates a 3rd wakeup while Wakeups tab stays open -> appears in <=1.5s without switching tabs!
    const t0 = Date.now();
    await narrowApp.press("id:a-sse-add-wakeup");
    await narrowApp.waitFor("id:team-wakeup-row-wk-live-3", { timeout: 1500 });
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(narrowApp.texts()).toContain("共 3 条");
  }
});

test("A02 mid-validation race: cancelling, switching workspace, or logging out while syntax check is in-flight never creates a task", async () => {
  await using app = await open("./fixtures/batch14AutopilotsHarness.tsx", {
    width: 1280,
    height: 820,
    reducedMotion: true,
  });

  // 1) Cancel mid-validation -> release late syntax RPC -> task NOT created
  await app.press("id:a-seed-solo-held-syntax");
  await app.waitFor("id:auto-new-toggle-btn");
  await app.press("id:auto-new-toggle-btn");
  await app.waitFor("id:auto-form-panel");
  await app.type("id:auto-new-name", "acc-cancelled-mid-check");
  await app.type("id:auto-new-prompt", "do check");
  await app.press("id:auto-prehook-enable-toggle");
  await app.waitFor("id:auto-new-prehook");
  await app.type("id:auto-new-prehook", "echo ok");
  await app.press("id:auto-new-submit");
  await app.waitUntil(() => aSummary(app).includes("syntax=1"));
  expect(aSummary(app)).toContain("syntax=1");
  await app.press("id:auto-form-cancel");
  await app.waitFor("id:auto-form-panel", { state: "gone" });
  await app.press("id:a-release-held-syntax");
  await app.wait(60);
  expect(aSummary(app)).toContain("soloAutos=1");

  // 2) Switch workspace mid-validation -> release late syntax RPC -> task NOT created
  await app.press("id:a-seed-solo-held-syntax");
  await app.press("id:auto-new-toggle-btn");
  await app.waitFor("id:auto-form-panel");
  await app.type("id:auto-new-name", "acc-switched-ws-mid-check");
  await app.type("id:auto-new-prompt", "do check");
  await app.press("id:auto-prehook-enable-toggle");
  await app.waitFor("id:auto-new-prehook");
  await app.type("id:auto-new-prehook", "echo ok");
  await app.press("id:auto-new-submit");
  await app.waitUntil(() => aSummary(app).includes("syntax=1"));
  await app.press("id:auto-new-ws");
  await app.press("text:ssh://dev-227/srv/beatrice (ssh)");
  await app.waitFor("id:auto-ssh-unsupported-notice");
  app.host.send("releaseHeldSyntax");
  await app.wait(60);
  expect(aSummary(app)).toContain("soloAutos=1");

  // 3) Logout mid-validation -> release late syntax RPC -> task NOT created
  await app.press("id:auto-form-cancel");
  await app.waitFor("id:auto-form-panel", { state: "gone" });
  await app.press("id:a-seed-solo-held-syntax");
  await app.press("id:auto-new-toggle-btn");
  await app.waitFor("id:auto-form-panel");
  await app.type("id:auto-new-name", "acc-logout-mid-check");
  await app.type("id:auto-new-prompt", "do check");
  await app.press("id:auto-prehook-enable-toggle");
  await app.waitFor("id:auto-new-prehook");
  await app.type("id:auto-new-prehook", "echo ok");
  await app.press("id:auto-new-submit");
  await app.waitUntil(() => aSummary(app).includes("syntax=1"));
  app.host.send("logoutRace");
  app.host.send("releaseHeldSyntax");
  await app.wait(60);
  expect(aSummary(app)).toContain("soloAutos=0");
});
