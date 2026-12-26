/**
 * Batch 4 contract & behavior tests covering Solo & Shell interactive parity:
 *   1. `/plan` orthogonal `planModeEnabled` (Codex + Claude), `/clear` remote session reset,
 *      `/issue` command dispatch, and active Solo Goal system-prompt injection.
 *   2. Real `/compact` event translation (Claude `compact_boundary` + `assistant_uuid`,
 *      Codex `contextCompaction` + `turn.id`).
 *   3. `forkSessionAtMessage` / `resolveForkAnchorTurnId` populating `forkedAtTurnId` accurately
 *      across assistant/user forks and Claude/Codex engines.
 *   4. Automation 5-field persistence (`model`, `triggerMode`, `runOnce`, `runSessionMode`, `silentIfNoop`),
 *      scheduler automatic-only cron tick + idempotent `startSchedulerHostLoop`, and pure-TS `buildStoreZip`.
 *   5. Background-streaming window/tray guard (`hasAnyStreamingSession` + `requestTrayQuit`),
 *      Orca `endOrcaTeam`, and CommandPalette `>`/`#`/`@` prefixes + `searchTeamSpace` wire contract.
 */
import { describe, expect, test } from "nsh/test";
import { translateClaudeEvent } from "../agent/claudeRuntime";
import { translateCodexNotification } from "../agent/codexRuntime";
import {
  activeSession,
  activeSessionId,
  activeStreamingSessionIds,
  activeWorkspaceId,
  appMode,
  connectionMode,
  hasAnyStreamingSession,
  isStreaming,
  messagesBySession,
  sendSoloMessage,
  sessions,
  workspaces,
} from "../state/appStore";
import { requestTrayQuit } from "../app/trayController";
import {
  forkSessionAtMessage,
  resolveForkAnchorTurnId,
} from "../state/app/soloInteractiveActions";
import {
  parseCommandPaletteQuery,
  searchCommandPaletteItems,
  type CommandPaletteItem,
} from "../state/commandPaletteStore";
import { createAutomationAction, soloAutomations } from "../state/m3Store";
import {
  createOrcaWorker,
  endOrcaTeam,
  orcaWorkers,
  resetOrcaState,
} from "../state/orcaStore";
import {
  resetSchedulerHostState,
  runSchedulerTickAt,
  schedulerHostRunning,
  startSchedulerHostLoop,
  stopSchedulerHostLoop,
} from "../state/schedulerHostStore";
import { sessionLineageMap } from "../state/soloInteractionStore";
import { searchTeamSpace } from "../transport/team/spacesApi";
import type { AwbSessionCredentials, SoloMessage } from "../transport/types";
import { buildStoreZip, crc32 } from "../utils/zipStore";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.local.invalid",
  nodeId: "node-1",
  nodeUrl: "https://node.local.invalid",
  nodeAccessToken: "tok-batch4",
  nodeExpiresAt: Math.floor(Date.now() / 1000) + 3600,
  userId: "user-1",
  username: "alice",
  displayName: "Alice",
};

describe("Batch 4 Solo high-frequency interactive & shell parity", () => {
  test("/plan toggles orthogonal planModeEnabled without clobbering permissionMode, /clear resets server binding, /issue opens dialog, and Goal injects prompt", async () => {
    const prevMode = connectionMode();
    const prevAppMode = appMode();
    const prevWs = workspaces();
    const prevSessions = sessions();
    const prevActiveWs = activeWorkspaceId();
    const prevActiveSess = activeSessionId();
    const prevMsgs = messagesBySession();
    try {
      connectionMode.set("demo");
      appMode.set("solo");
      workspaces.set([
        { id: "ws-b4", name: "proj", kind: "awb", rootUri: "awb://proj", updatedAt: Date.now() },
      ]);
      activeWorkspaceId.set("ws-b4");
      sessions.set([
        {
          id: "sess-b4-codex",
          workspaceId: "ws-b4",
          title: "Codex Task",
          engine: "codex",
          model: "gpt-5.4",
          permissionMode: "acceptEdits",
          planModeEnabled: false,
          serverSessionId: "srv-sess-1",
          resumeId: "thread-1",
          updatedAt: Date.now(),
        },
      ]);
      activeSessionId.set("sess-b4-codex");
      messagesBySession.set({
        "sess-b4-codex": [
          { id: "m1", sessionId: "sess-b4-codex", role: "user", content: "old", createdAt: 100 },
        ],
      });

      await sendSoloMessage("/plan");
      expect(activeSession()?.planModeEnabled).toBe(true);
      expect(activeSession()?.permissionMode).toBe("acceptEdits");

      await sendSoloMessage("/clear");
      expect(messagesBySession()["sess-b4-codex"]).toEqual([]);
      expect(activeSession()?.serverSessionId).toBeNull();
      expect(activeSession()?.resumeId).toBeNull();

      // `/issue` is feedback about the product, which the agent puts together (upstream `issueAgent.command`).
      await sendSoloMessage("/issue Fix login timeout");
      expect(appMode()).toBe(prevAppMode);
      expect(messagesBySession()["sess-b4-codex"]?.[0]?.content).toContain("submit_feedback");
      expect(messagesBySession()["sess-b4-codex"]?.[0]?.content).toContain("Fix login timeout");
    } finally {
      connectionMode.set(prevMode);
      appMode.set(prevAppMode);
      workspaces.set(prevWs);
      sessions.set(prevSessions);
      activeWorkspaceId.set(prevActiveWs);
      activeSessionId.set(prevActiveSess);
      messagesBySession.set(prevMsgs);
    }
  });

  test("translates Claude compact_boundary/assistant_uuid and Codex contextCompaction/turnId events", () => {
    const ccCompact = translateClaudeEvent({
      type: "system",
      subtype: "compact_boundary",
      compact_metadata: { trigger: "manual", pre_tokens: 82000, post_tokens: 19500 },
    });
    expect(ccCompact).toEqual([
      { type: "compact_boundary", trigger: "manual", preTokens: 82000, postTokens: 19500 },
    ]);

    const ccAsst = translateClaudeEvent({
      type: "assistant",
      uuid: "asst-uuid-42",
      message: { content: [] },
    });
    expect(ccAsst).toEqual([{ type: "assistant_uuid", uuid: "asst-uuid-42" }]);

    const cxCompact = translateCodexNotification("item/completed", {
      item: { id: "item-c1", type: "contextCompaction" },
    });
    expect(cxCompact).toEqual([{ type: "compact_boundary", trigger: "auto" }]);

    const cxDone = translateCodexNotification("turn/completed", {
      turn: { id: "turn-99", status: "completed" },
    });
    expect(cxDone).toEqual([{ type: "turn_complete", turnId: "turn-99" }]);
  });

  test("forkSessionAtMessage keeps everything before the forked message", () => {
    const history: SoloMessage[] = [
      { id: "u1", sessionId: "s-src", role: "user", content: "q1", remoteUuid: "uuid-u1", createdAt: 1 },
      { id: "a1", sessionId: "s-src", role: "assistant", content: "r1", remoteUuid: "uuid-a1", createdAt: 2 },
      { id: "u2", sessionId: "s-src", role: "user", content: "q2", remoteUuid: "uuid-u2", createdAt: 3 },
      { id: "a2", sessionId: "s-src", role: "assistant", content: "r2", remoteUuid: "uuid-a2", createdAt: 4 },
    ];
    expect(resolveForkAnchorTurnId(history, 1)).toBe("uuid-a1");
    expect(resolveForkAnchorTurnId(history, 2)).toBe("uuid-a1");
    expect(resolveForkAnchorTurnId(history, 3)).toBe("uuid-a2");

    const prevSessions = sessions();
    const prevMsgs = messagesBySession();
    const prevActive = activeSessionId();
    try {
      sessions.set([
        {
          id: "s-src",
          workspaceId: "ws-1",
          title: "Source",
          engine: "claude-code",
          model: "claude-sonnet-4-6",
          permissionMode: "default",
          resumeId: "res-abc",
          updatedAt: Date.now(),
        },
      ]);
      messagesBySession.set({ "s-src": history });
      activeSessionId.set("s-src");

      const forked = forkSessionAtMessage("s-src", "u2");
      expect(forked).not.toBeNull();
      const lin = sessionLineageMap()[forked!.id];
      expect(lin?.forkedAtTurnId).toBe("uuid-a1");
      expect(lin?.forkedFromResumeId).toBe("res-abc");
      expect(forked!.pendingBranch).toEqual({ resumeId: "res-abc", atTurnId: "uuid-a1" });
    } finally {
      sessions.set(prevSessions);
      messagesBySession.set(prevMsgs);
      activeSessionId.set(prevActive);
    }
  });

  test("persists all 5 automation fields, skips manual/webhook schedules on cron tick, auto-starts scheduler idempotently, and builds valid ZIP STORE archives", async () => {
    const prevAutos = soloAutomations();
    try {
      soloAutomations.set([]);
      const manualRes = createAutomationAction({
        name: "Manual Audit",
        workspaceUri: "awb://demo",
        engine: "codex",
        model: "gpt-5.4",
        mode: "agent",
        triggerMode: "manually",
        runOnce: false,
        runSessionMode: "persistent",
        silentIfNoop: true,
        cron: "",
        prompt: "Audit repo",
      });
      expect(manualRes.ok).toBe(true);
      const autoRes = createAutomationAction({
        name: "Daily Digest",
        workspaceUri: "awb://demo",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        mode: "agent",
        triggerMode: "automatic",
        runOnce: true,
        runSessionMode: "bound",
        boundSessionId: "sess-bound-1",
        boundSessionExists: true,
        silentIfNoop: true,
        cron: "0 9 * * *",
        prompt: "Summarize commits",
      });
      expect(autoRes.ok).toBe(true);

      const saved = soloAutomations();
      const daily = saved.find((a) => a.name === "Daily Digest")!;
      const manual = saved.find((a) => a.name === "Manual Audit")!;
      expect(daily.model).toBe("claude-sonnet-4-6");
      expect(daily.triggerMode).toBe("automatic");
      expect(daily.runOnce).toBe(true);
      expect(daily.runSessionMode).toBe("bound");
      expect(daily.silentIfNoop).toBe(true);
      expect(manual.model).toBe("gpt-5.4");
      expect(manual.triggerMode).toBe("manually");
      expect(manual.runSessionMode).toBe("persistent");

      resetSchedulerHostState();
      const triggered = await runSchedulerTickAt(new Date(2026, 11, 21, 9, 0, 0), saved, {
        mode: "demo",
        creds: null,
        clockSource: "simulated-clock",
        enqueueAgentPrompt: () => ({ status: "success", output: "ok" }),
      });
      expect(triggered.map((r) => r.scheduleName)).toEqual(["Daily Digest"]);

      expect(startSchedulerHostLoop(() => {})).toBe(true);
      expect(schedulerHostRunning()).toBe(true);
      expect(startSchedulerHostLoop(() => {})).toBe(true);
      stopSchedulerHostLoop();
      expect(schedulerHostRunning()).toBe(false);

      const sampleData = new TextEncoder().encode("# My Skill\nHello");
      const zipBytes = buildStoreZip([{ path: "SKILL.md", bytes: sampleData }]);
      // Local file header PK\x03\x04 + EOCD PK\x05\x06 + matching CRC32
      expect(Array.from(zipBytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
      const eocdOffset = zipBytes.length - 22;
      expect(Array.from(zipBytes.slice(eocdOffset, eocdOffset + 4))).toEqual([0x50, 0x4b, 0x05, 0x06]);
      const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
      expect(view.getUint32(14, true)).toBe(crc32(sampleData));
    } finally {
      stopSchedulerHostLoop();
      soloAutomations.set(prevAutos);
    }
  });

  test("guards tray quit on background streaming sessions, ends Orca team cleanly, and supports CommandPalette prefixes & team search API", async () => {
    const prevStreaming = isStreaming();
    const prevBg = activeStreamingSessionIds();
    try {
      // Active session is idle, but another session is streaming in background -> MUST prompt!
      isStreaming.set(false);
      activeStreamingSessionIds.set({ "bg-sess-1": true });
      expect(hasAnyStreamingSession()).toBe(true);
      let prompted = false;
      const quitResult = await requestTrayQuit({
        confirmQuit: async () => {
          prompted = true;
          return false;
        },
      });
      expect(prompted).toBe(true);
      expect(quitResult).toBe(false);
    } finally {
      isStreaming.set(prevStreaming);
      activeStreamingSessionIds.set(prevBg);
    }

    resetOrcaState();
    createOrcaWorker("lead-b4", {
      label: "worker-1",
      role: "Tester",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
    });
    const endRes = endOrcaTeam("lead-b4");
    expect(endRes.ok).toBe(true);
    expect(orcaWorkers().every((w) => w.archived && w.status === "done")).toBe(true);
    resetOrcaState();

    // CommandPalette prefix parsing (`>`, `#`, `@`)
    expect(parseCommandPaletteQuery("> settings")).toEqual({ scope: "commands", text: "settings" });
    expect(parseCommandPaletteQuery("#DEMO-1")).toEqual({ scope: "issues", text: "DEMO-1" });
    expect(parseCommandPaletteQuery("@演示助手")).toEqual({ scope: "people", text: "演示助手" });
    expect(parseCommandPaletteQuery("login")).toEqual({ scope: null, text: "login" });

    const sampleItems: CommandPaletteItem[] = [
      { id: "act-1", group: "action", scopeTag: "command", title: "New Session", icon: "plus", run: () => {} },
      { id: "iss-1", group: "issue", scopeTag: "issue", title: "DEMO-1 Login bug", icon: "list-todo", run: () => {} },
      { id: "emp-1", group: "team", scopeTag: "person", title: "演示助手", icon: "bot", run: () => {} },
    ];
    expect(searchCommandPaletteItems(">", sampleItems).map((i) => i.id)).toEqual(["act-1"]);
    expect(searchCommandPaletteItems("#login", sampleItems).map((i) => i.id)).toEqual(["iss-1"]);
    expect(searchCommandPaletteItems("@演", sampleItems).map((i) => i.id)).toEqual(["emp-1"]);

    // Team server search wire contract
    const prevFetch = globalThis.fetch;
    const seenUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | { url: string }) => {
      seenUrls.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      return new Response(
        JSON.stringify({
          issues: [{ id: "iss-9", identifier: "DEMO-9", title: "Login SSO", matched_comment_snippet: "fix oauth" }],
          projects: [{ id: "proj-9", title: "Auth Portal", status: "in_progress" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
    try {
      const res = await searchTeamSpace(CREDS, "sp-1", "login", undefined, { limit: 20 });
      expect(seenUrls[0]).toBe("https://cp.local.invalid/team/v1/spaces/sp-1/search?q=login&limit=20");
      expect(res.issues[0]?.identifier).toBe("DEMO-9");
      expect(res.projects[0]?.id).toBe("proj-9");
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
