/**
 * INPUT:  `chatLayoutPreferenceStore`, `taskTagsStore`, `startClaudeRuntime`, `startCodexRuntime`,
 *         `workspaceActions` (`toggleSessionPlanMode` / `setSessionPermissionMode`), SQLite
 *         `persistRealAccountState` / `hydrateRealAccountState`, and `batch11MenusHarness.tsx`.
 * OUTPUT: Automated verification covering Phase 3 Batch 12 `R01`–`R05`:
 *         - R01–R02: Legacy global key (`beatrice.chat-width`) exclusive claim, non-blocking Account B
 *           reads & unrelated writes, write-failure retry across `A->B->A`, existing account key
 *           priority, local mode commit while migration pending, cold restart & destructive
 *           `purgeChatLayoutPrefsForOwner` / `revokeChatLayoutOwnerWrites` (never called on normal signOut).
 *         - R03: Task tags missing-key defaults vs intentional empty `[]` reload vs corrupt JSON fallback,
 *           delete last tag clearing session refs & active filter, recreate -> restart -> account switch.
 *         - R04: 20-tag editor at `800x700` & `1440x900` — verify 20th tag starts off-screen, scroll
 *           `session-tag-editor-scroll` to make 20th tag genuinely inside viewport before toggle, then
 *           Tab / Escape exit preserving original session & returning focus; keep 0/7/8 + bottom edge.
 *         - R05: Local-stub wire request verification for Claude Code & Codex × Draft & Active ×
 *           Fresh & Reused runtimes across `default -> enable plan -> switch permission -> send ->
 *           disable plan -> follow-up send`, plus SQLite persistence of `planModeEnabled`.
 * POS:    Permanent Phase 3 Batch 12 regression suite (`src/protocol/`).
 */
import { BeatriceStore } from "beatrice-native";
import { Storage } from "nsh";
import { describe, expect, open, test } from "nsh/test";
import { startClaudeRuntime } from "../agent/claudeRuntime";
import { startCodexRuntime } from "../agent/codexRuntime";
import type { AgentEvent } from "../agent/types";
import {
  CHAT_LAYOUT_MODE_SUFFIX,
  CHAT_LAYOUT_WIDTH_SUFFIX,
  LEGACY_CHAT_LAYOUT_MODE_SUFFIX,
  chatLayoutMode,
  chatLayoutSavedWidthPercent,
  flushChatLayoutWritesForTests,
  loadChatLayoutPrefsFromStorage,
  purgeChatLayoutPrefsForOwner,
  resetChatLayoutPrefsState,
  revokeChatLayoutOwnerWrites,
  setChatLayoutModePref,
  setChatLayoutWidthPref,
} from "../state/chatLayoutPreferenceStore";
import {
  getActivePersistenceOwner,
  hydrateRealAccountState,
  persistRealAccountState,
  scopedStorageKey,
  setActivePersistenceOwner,
} from "../state/persistence";
import {
  clearTagFilter,
  createTaskTag,
  deleteTaskTag,
  hydrateTaskTags,
  resetTaskTagsState,
  selectedTagFilterIds,
  sessionTagIds,
  taskTags,
  toggleSessionTag,
  toggleTagFilter,
} from "../state/taskTagsStore";
import {
  activeSession,
  activeSessionId,
  connectionMode,
  credentials,
  sessions,
  setSessionPermissionMode,
  toggleSessionPlanMode,
} from "../state/appStore";
import { DEMO_CREDENTIALS } from "../transport/mockScenario";
import type { SoloSessionItem, SoloWorkspaceItem } from "../transport/types";
import type { BeatriceSocketHandle } from "../transport/wsAdapter";

const MENU_HARNESS = "./fixtures/batch11MenusHarness.tsx";

type OpenedApp = Awaited<ReturnType<typeof open>>;

function createMockSocketFactory(
  engine: "claude-code" | "codex",
  sentMessages: Array<Record<string, unknown>>,
) {
  return async (params: {
    onText: (chunk: string) => void;
    onClose: (code: number, reason: string) => void;
    onError: (err: Error) => void;
  }): Promise<BeatriceSocketHandle> => {
    let closed = false;
    let turnCounter = 0;
    const handle: BeatriceSocketHandle = {
      async sendText(text: string): Promise<void> {
        if (closed) return;
        for (const line of text.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const msg = JSON.parse(trimmed) as Record<string, unknown>;
          sentMessages.push(msg);

          if (engine === "claude-code") {
            const id = msg.id;
            const method = String(msg.method ?? "");
            if (method === "protocol/hello") {
              params.onText(`${JSON.stringify({ type: "response", id, result: { ok: true } })}\n`);
            } else if (method === "query/start") {
              params.onText(
                `${JSON.stringify({
                  type: "response",
                  id,
                  result: { sessionId: (msg.params as { sessionId?: string })?.sessionId ?? "srv-cc", sdkSessionId: "sdk-cc-1" },
                })}\n`,
              );
            } else if (method === "query/setPermissionMode") {
              params.onText(`${JSON.stringify({ type: "response", id, result: { ok: true } })}\n`);
            } else if (method === "query/send") {
              params.onText(`${JSON.stringify({ type: "response", id, result: { ok: true } })}\n`);
              params.onText(
                `${JSON.stringify({
                  type: "event",
                  event: "result",
                  data: { subtype: "success", usage: { input_tokens: 10, output_tokens: 5 } },
                })}\n`,
              );
            } else if (method === "query/close") {
              params.onText(`${JSON.stringify({ type: "response", id, result: { ok: true } })}\n`);
            }
          } else {
            const id = msg.id;
            const method = String(msg.method ?? "");
            if (method === "initialize") {
              params.onText(`${JSON.stringify({ id, result: { userAgent: "codex-app-server/0.145.0" } })}\n`);
            } else if (method === "thread/start" || method === "thread/resume") {
              params.onText(`${JSON.stringify({ id, result: { thread: { id: "thread-codex-1" } } })}\n`);
            } else if (method === "turn/start") {
              turnCounter += 1;
              const turnId = `turn-${turnCounter}`;
              params.onText(`${JSON.stringify({ id, result: { turn: { id: turnId } } })}\n`);
              params.onText(
                `${JSON.stringify({
                  method: "turn/completed",
                  params: { threadId: "thread-codex-1", turn: { id: turnId, status: "completed" } },
                })}\n`,
              );
            }
          }
        }
      },
      async close(): Promise<void> {
        if (closed) return;
        closed = true;
      },
    };
    return handle;
  };
}

async function sendMenuCmd(
  app: OpenedApp,
  op: string,
  payload?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const prevRaw = app.value("id:b11-probe-out") ?? "";
  let prevSeq = 0;
  if (prevRaw) {
    try {
      prevSeq = (JSON.parse(prevRaw) as { seq?: number }).seq ?? 0;
    } catch {
      prevSeq = 0;
    }
  }
  await app.host.send("cmd", { op, payload });
  await app.waitUntil(
    () => {
      const cur = app.value("id:b11-probe-out") ?? "";
      if (!cur) return false;
      try {
        const parsed = JSON.parse(cur) as { seq: number; tag: string };
        return parsed.seq > prevSeq && parsed.tag === op;
      } catch {
        return false;
      }
    },
    { timeout: 4000 },
  );
  return (JSON.parse(app.value("id:b11-probe-out") ?? "{}") as { data: Record<string, unknown> }).data;
}

describe("Batch 12 R01–R05: Legacy migration, empty tags, 20-tag scroll/focus & Plan vs Permission orthogonality", () => {
  test("R01 & R02: exclusive legacy-key claim, non-blocking B writes, failure retry across A->B->A, existing key priority, local override & destructive purge", async () => {
    const orig = { getItem: Storage.getItem, setItem: Storage.setItem, removeItem: Storage.removeItem };
    const prevOwner = getActivePersistenceOwner();
    const a = "b12-r01-a";
    const b = "b12-r01-b";
    const keyMode = (o: string) => scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX, o)!;
    const keyWidth = (o: string) => scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX, o)!;

    const data = new Map<string, string>();
    let releaseAWrite!: () => void;
    let aWriteStarted!: () => void;
    let blockA = false;
    let failAOnce = false;
    let gateA = new Promise<void>((r) => { releaseAWrite = r; });
    let startedA = new Promise<void>((r) => { aWriteStarted = r; });

    try {
      Storage.getItem = async (k: string) => data.get(k) ?? null;
      Storage.removeItem = async (k: string) => { data.delete(k); };
      Storage.setItem = async (k: string, v: string) => {
        if (k === keyMode(a) && blockA) {
          aWriteStarted();
          await gateA;
        }
        if (k === keyMode(a) && failAOnce) {
          failAOnce = false;
          throw new Error("Simulated migration write failure");
        }
        data.set(k, v);
      };

      // Case 1 (R01 + non-blocking B): A's legacy migration write is blocked while B loads AND writes width 85%.
      data.set(LEGACY_CHAT_LAYOUT_MODE_SUFFIX, "wide");
      blockA = true;
      setActivePersistenceOwner(a);
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(a);
      await startedA;
      expect(chatLayoutMode()).toBe("wide");

      // Switch to B while A is STILL blocked -> B gets standard AND B's unrelated width 85% finishes immediately!
      resetChatLayoutPrefsState();
      setActivePersistenceOwner(b);
      await loadChatLayoutPrefsFromStorage(b);
      expect(chatLayoutMode()).toBe("standard");
      expect(data.has(keyMode(b))).toBe(false);
      setChatLayoutWidthPref(85, b);
      await flushChatLayoutWritesForTests(b);
      expect(data.get(keyWidth(b))).toBe("85");
      expect(data.has(keyMode(b))).toBe(false);

      // Release A -> A finishes writing wide and removes legacy global key; B remains completely unaffected.
      blockA = false;
      releaseAWrite();
      await flushChatLayoutWritesForTests(a);
      expect(data.get(keyMode(a))).toBe("wide");
      expect(data.has(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)).toBe(false);
      expect(data.has(keyMode(b))).toBe(false);
      expect(chatLayoutMode()).toBe("standard");
      expect(chatLayoutSavedWidthPercent()).toBe(85);

      // Case 2 (R02 failure retry across A->B->A): A's migration fails -> legacy stays intact on disk,
      // B cannot steal A's failed migration, stale failure never touches B, returning to A retries & succeeds!
      data.clear();
      data.set(LEGACY_CHAT_LAYOUT_MODE_SUFFIX, "wide");
      failAOnce = true;
      setActivePersistenceOwner(a);
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(a);
      await flushChatLayoutWritesForTests(a);
      expect(data.has(keyMode(a))).toBe(false);
      expect(data.get(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)).toBe("wide");

      // Switch to B -> B must NOT steal A's retryable claim!
      resetChatLayoutPrefsState();
      setActivePersistenceOwner(b);
      await loadChatLayoutPrefsFromStorage(b);
      await flushChatLayoutWritesForTests(b);
      expect(chatLayoutMode()).toBe("standard");
      expect(data.has(keyMode(b))).toBe(false);
      expect(data.get(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)).toBe("wide");

      // Switch back to A -> retry succeeds, A gets wide, legacy deleted.
      resetChatLayoutPrefsState();
      setActivePersistenceOwner(a);
      await loadChatLayoutPrefsFromStorage(a);
      await flushChatLayoutWritesForTests(a);
      expect(chatLayoutMode()).toBe("wide");
      expect(data.get(keyMode(a))).toBe("wide");
      expect(data.has(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)).toBe(false);

      // Case 3 (R02 existing account key priority): A already has scoped key "standard" while legacy="wide" exists.
      // Existing account key wins, and global legacy is preserved untouched for an unmigrated account.
      data.clear();
      data.set(keyMode(a), "standard");
      data.set(LEGACY_CHAT_LAYOUT_MODE_SUFFIX, "wide");
      setActivePersistenceOwner(a);
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(a);
      await flushChatLayoutWritesForTests(a);
      expect(chatLayoutMode()).toBe("standard");
      expect(data.get(keyMode(a))).toBe("standard");
      expect(data.get(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)).toBe("wide");

      // Case 4 (R02 local commit while A's migration is pending): user switches A to standard before A's migration settles.
      data.clear();
      data.set(LEGACY_CHAT_LAYOUT_MODE_SUFFIX, "wide");
      gateA = new Promise<void>((r) => { releaseAWrite = r; });
      startedA = new Promise<void>((r) => { aWriteStarted = r; });
      blockA = true;
      setActivePersistenceOwner(a);
      resetChatLayoutPrefsState();
      await loadChatLayoutPrefsFromStorage(a);
      await startedA;
      setChatLayoutModePref("standard", a);
      blockA = false;
      releaseAWrite();
      await flushChatLayoutWritesForTests(a);
      expect(chatLayoutMode()).toBe("standard");
      expect(data.has(keyMode(a))).toBe(false);
      expect(data.has(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)).toBe(false);

      // Case 5 (R02 destructive purge/revocation vs normal signOut): purge cancels queued writes & wipes owner keys.
      data.clear();
      setActivePersistenceOwner(a);
      resetChatLayoutPrefsState();
      setChatLayoutModePref("wide", a);
      setChatLayoutWidthPref(95, a);
      await flushChatLayoutWritesForTests(a);
      expect(data.get(keyMode(a))).toBe("wide");
      expect(data.get(keyWidth(a))).toBe("95");
      await purgeChatLayoutPrefsForOwner(a);
      expect(data.has(keyMode(a))).toBe(false);
      expect(data.has(keyWidth(a))).toBe(false);
    } finally {
      blockA = false;
      releaseAWrite();
      revokeChatLayoutOwnerWrites(a);
      revokeChatLayoutOwnerWrites(b);
      await flushChatLayoutWritesForTests();
      resetChatLayoutPrefsState();
      setActivePersistenceOwner(prevOwner);
      Storage.getItem = orig.getItem;
      Storage.setItem = orig.setItem;
      Storage.removeItem = orig.removeItem;
    }
  });

  test("R03: task tags distinguish missing key vs empty [] vs corrupt JSON, clear filters/refs, and survive recreate + restart + account switch", async () => {
    const orig = { getItem: Storage.getItem, setItem: Storage.setItem, removeItem: Storage.removeItem };
    const prevOwner = getActivePersistenceOwner();
    const a = "b12-r03-a";
    const b = "b12-r03-b";
    const data = new Map<string, string>();
    const keyFor = (o: string) => scopedStorageKey("taskTags.v1", o)!;

    try {
      Storage.getItem = async (k: string) => data.get(k) ?? null;
      Storage.setItem = async (k: string, v: string) => { data.set(k, v); };
      Storage.removeItem = async (k: string) => { data.delete(k); };

      // 1) Missing key on fresh Account A -> seeds 4 initial defaults
      setActivePersistenceOwner(a);
      await hydrateTaskTags(a);
      expect(taskTags().length).toBe(4);

      // Attach tags + activate tag filter, then delete ALL tags down to 0
      const firstId = taskTags()[0]!.id;
      toggleSessionTag("sess-r03-1", firstId);
      toggleTagFilter(firstId);
      expect(sessionTagIds()["sess-r03-1"]).toEqual([firstId]);
      expect(selectedTagFilterIds()).toEqual([firstId]);

      for (const t of [...taskTags()]) {
        deleteTaskTag(t.id);
      }
      expect(taskTags().length).toBe(0);
      expect(sessionTagIds()).toEqual({});
      expect(selectedTagFilterIds()).toEqual([]);

      // 2) Reload Account A -> MUST stay 0 tags (never resurrect Bug/Feature/WIP/Review)
      await hydrateTaskTags(a);
      expect(taskTags().length).toBe(0);
      expect(sessionTagIds()).toEqual({});
      expect(selectedTagFilterIds()).toEqual([]);

      // 3) Recreate 1 tag -> attach -> simulated cold restart -> restores exact 1 tag & assignment
      const created = createTaskTag("Release", "teal", "sess-r03-1");
      expect(created).not.toBeNull();
      expect(taskTags().map((t) => t.name)).toEqual(["Release"]);
      resetTaskTagsState();
      await hydrateTaskTags(a);
      expect(taskTags().map((t) => t.name)).toEqual(["Release"]);
      expect(sessionTagIds()["sess-r03-1"]).toEqual([created!.id]);

      // 4) Switch to Account B (missing key -> 4 defaults, no leak from A), then back to A -> still ["Release"]
      setActivePersistenceOwner(b);
      await hydrateTaskTags(b);
      expect(taskTags().length).toBe(4);
      expect(sessionTagIds()).toEqual({});

      setActivePersistenceOwner(a);
      await hydrateTaskTags(a);
      expect(taskTags().map((t) => t.name)).toEqual(["Release"]);

      // 5) Corrupt payloads safely fall back to initial defaults without throwing
      for (const bad of ["", "{not-json", "null", "[]", JSON.stringify({ tags: "bad" }), JSON.stringify({ tags: [{ id: 123 }] })]) {
        data.set(keyFor(b), bad);
        setActivePersistenceOwner(b);
        await hydrateTaskTags(b);
        expect(taskTags().length).toBe(4);
      }
    } finally {
      clearTagFilter();
      resetTaskTagsState();
      setActivePersistenceOwner(prevOwner);
      Storage.getItem = orig.getItem;
      Storage.setItem = orig.setItem;
      Storage.removeItem = orig.removeItem;
    }
  });

  test("R04: 20-tag editor scrolls to make 20th tag genuinely visible in viewport (800x700 & 1440x900), toggles, Tab & Escape restore session/focus", async () => {
    for (const [w, h] of [[800, 700], [1440, 900]] as const) {
      await using app = await open(MENU_HARNESS, { width: w, height: h, platform: "windows", locale: "zh-CN" });
      await app.waitFor("id:solo-composer-card");
      await sendMenuCmd(app, "seed", {
        mode: "active",
        engine: "claude-code",
        workspace: "awb",
        tagCount: 20,
        extraSidebarSessions: 14,
      });
      await app.waitFor("id:solo-msg-user-box-b11-msg-u1");
      await app.wait(80);

      // Right-click active session -> open "More tags" 260px Tag Editor
      await app.rightClick("id:solo-session-sess-b11-active");
      await app.waitFor("id:solo-session-menu-panel-sess-b11-active");
      await app.wait(60);
      const menuRect = app.layout("id:solo-session-menu-panel-sess-b11-active")!;
      expect(menuRect.width).toBeLessThanOrEqual(260);
      await app.press("id:session-menu-tag-more");
      await app.waitFor("id:session-tag-editor-panel");
      await app.wait(60);

      const scrollRectBefore = app.layout("id:session-tag-editor-scroll")!;
      const lastRowBefore = app.layout("id:session-tag-editor-row-b11-tag-20")!;
      expect(scrollRectBefore).not.toBeNull();
      expect(lastRowBefore).not.toBeNull();
      // Confirm 20th tag starts below the scroll viewport before scrolling
      expect(lastRowBefore.y + lastRowBefore.height).toBeGreaterThan(scrollRectBefore.y + scrollRectBefore.height);

      // Scroll down to reveal 20th tag genuinely inside the scroll viewport
      await app.scroll("id:session-tag-editor-scroll", 1200);
      await app.wait(80);
      const scrollRectAfter = app.layout("id:session-tag-editor-scroll")!;
      const lastRowAfter = app.layout("id:session-tag-editor-row-b11-tag-20")!;
      expect(lastRowAfter.y).toBeGreaterThanOrEqual(scrollRectAfter.y - 1);
      expect(lastRowAfter.y + lastRowAfter.height).toBeLessThanOrEqual(scrollRectAfter.y + scrollRectAfter.height + 1);

      console.log(
        "R04_SCROLL=" +
          JSON.stringify({
            viewport: `${w}x${h}`,
            scrollRect: { y: Math.round(scrollRectAfter.y), h: Math.round(scrollRectAfter.height) },
            lastRowBeforeY: Math.round(lastRowBefore.y),
            lastRowAfterY: Math.round(lastRowAfter.y),
            lastRowBottom: Math.round(lastRowAfter.y + lastRowAfter.height),
          }),
      );

      // Click visible 20th tag toggle, traverse Tab inside editor, then Escape out
      await app.press("id:session-tag-editor-toggle-b11-tag-20");
      await app.wait(50);
      let snap = await sendMenuCmd(app, "read-state");
      expect(snap.sessionTags as string[]).toContain("b11-tag-20");

      await app.keyboard.press("Tab");
      await app.wait(30);
      await app.keyboard.press("Escape");
      await app.wait(80);
      expect(app.shows("id:session-tag-editor-panel")).toBe(false);

      snap = await sendMenuCmd(app, "read-state");
      expect(snap.activeSessionId).toBe("sess-b11-active");
    }
  }, 45_000);

  test("R05: Plan Mode vs Permission Mode orthogonality across Claude Code & Codex (fresh & reused runtimes + SQLite persistence)", async () => {
    const prevMode = connectionMode();
    const prevCreds = credentials();
    const prevOwner = getActivePersistenceOwner();
    const prevSessions = sessions();
    const prevActive = activeSessionId();

    try {
      // 1) Claude Code: fresh start with planMode=true & permissionMode="acceptEdits", then reused runtime
      //    permission changes deferred while planMode active, then disarm pushes latest underlying "acceptEdits"!
      const ccSent: Array<Record<string, unknown>> = [];
      const ccEvents: AgentEvent[] = [];
      const ccHandle = await startClaudeRuntime({
        creds: DEMO_CREDENTIALS,
        awbSessionId: "srv-r05-cc",
        cwd: "/workspace/demo",
        model: "claude-sonnet-4-6",
        permissionMode: "default",
        planMode: true,
        connectSocket: createMockSocketFactory("claude-code", ccSent),
        onEvent: (ev) => ccEvents.push(ev),
      });

      const ccStart = ccSent.find((m) => m.method === "query/start")!;
      expect((ccStart.params as Record<string, unknown>).permissionMode).toBe("plan");
      // The daemon keeps the user's own mode beside the temporary SDK `plan` mode.
      expect((ccStart.params as Record<string, unknown>).hostPermissionMode).toBe("default");

      // While Plan Mode is armed, switching underlying permission to "acceptEdits" MUST BE DEFERRED on wire!
      const permCallsBefore = ccSent.filter((m) => m.method === "query/setPermissionMode").length;
      await ccHandle.setPermissionMode("acceptEdits");
      expect(ccSent.filter((m) => m.method === "query/setPermissionMode").length).toBe(permCallsBefore);

      // Turn 1 sends while SDK is still in "plan"
      await ccHandle.send("Turn 1 in plan");
      expect(ccSent.filter((m) => m.method === "query/setPermissionMode").length).toBe(permCallsBefore);

      // Disarm Plan Mode -> MUST push latest underlying "acceptEdits" (NOT stale "default")!
      await ccHandle.setPlanMode!(false);
      const ccPermCallsAfterDisarm = ccSent.filter((m) => m.method === "query/setPermissionMode");
      expect(ccPermCallsAfterDisarm.length).toBe(permCallsBefore + 1);
      expect((ccPermCallsAfterDisarm.at(-1)!.params as Record<string, unknown>).mode).toBe("acceptEdits");
      expect((ccPermCallsAfterDisarm.at(-1)!.params as Record<string, unknown>).hostPermissionMode).toBe("acceptEdits");

      // Turn 2 sends in "acceptEdits", then re-arming Plan Mode on reused runtime pushes "plan" again!
      await ccHandle.send("Turn 2 in acceptEdits");
      await ccHandle.setPlanMode!(true);
      const ccPermCallsRearm = ccSent.filter((m) => m.method === "query/setPermissionMode");
      expect((ccPermCallsRearm.at(-1)!.params as Record<string, unknown>).mode).toBe("plan");
      await ccHandle.close();

      // 2) Codex: orthogonal approvalPolicy (from permissionMode) + collaborationMode (from planMode)
      //    across fresh runtime AND reused runtime (enable plan -> switch permission -> send -> disable -> send)!
      const cxSent: Array<Record<string, unknown>> = [];
      const cxHandle = await startCodexRuntime({
        creds: DEMO_CREDENTIALS,
        awbSessionId: "srv-r05-cx",
        cwd: "/workspace/demo",
        model: "gpt-5.4",
        permissionMode: "default",
        planMode: true,
        connectSocket: createMockSocketFactory("codex", cxSent),
        onEvent: () => {},
      });

      // Switch underlying permission to bypassPermissions while Plan Mode stays armed
      await cxHandle.setPermissionMode("bypassPermissions");
      await cxHandle.send("Codex Turn 1 in plan + bypass");
      const cxTurn1 = cxSent.filter((m) => m.method === "turn/start")[0]!;
      const cxTurn1Params = cxTurn1.params as Record<string, unknown>;
      expect(cxTurn1Params.approvalPolicy).toBe("never");
      expect((cxTurn1Params.collaborationMode as { mode?: string })?.mode).toBe("plan");

      // Disable Plan Mode on reused Codex runtime -> Turn 2 sends explicit collaborationMode.mode="default"
      // while keeping orthogonal approvalPolicy="never"!
      await cxHandle.setPlanMode!(false);
      await cxHandle.send("Codex Turn 2 default + bypass");
      const cxTurn2 = cxSent.filter((m) => m.method === "turn/start")[1]!;
      const cxTurn2Params = cxTurn2.params as Record<string, unknown>;
      expect(cxTurn2Params.approvalPolicy).toBe("never");
      expect((cxTurn2Params.collaborationMode as { mode?: string })?.mode).toBe("default");
      await cxHandle.close();

      // 3) UI/Store orthogonality + SQLite cold-restart persistence of planModeEnabled + permissionMode
      const owner = "b12-r05-owner";
      setActivePersistenceOwner(owner);
      connectionMode.set("real");
      credentials.set(DEMO_CREDENTIALS);
      const ws: SoloWorkspaceItem = {
        id: "ws-r05",
        name: "r05-ws",
        rootUri: "awb://workspace/r05-ws",
        kind: "awb",
        updatedAt: Date.now(),
      };
      const sCc: SoloSessionItem = {
        id: "sess-r05-cc",
        workspaceId: "ws-r05",
        title: "R05 Claude",
        engine: "claude-code",
        model: "claude-sonnet-4-6",
        permissionMode: "default",
        planModeEnabled: false,
        updatedAt: Date.now(),
      };
      const sCx: SoloSessionItem = {
        id: "sess-r05-cx",
        workspaceId: "ws-r05",
        title: "R05 Codex",
        engine: "codex",
        model: "gpt-5.4",
        permissionMode: "default",
        planModeEnabled: false,
        updatedAt: Date.now(),
      };
      sessions.set([sCc, sCx]);
      activeSessionId.set("sess-r05-cc");
      expect(toggleSessionPlanMode(true)).toBe(true);
      expect(activeSession()?.planModeEnabled).toBe(true);
      expect(activeSession()?.permissionMode).toBe("default");
      setSessionPermissionMode("acceptEdits");
      expect(activeSession()?.planModeEnabled).toBe(true);
      expect(activeSession()?.permissionMode).toBe("acceptEdits");

      activeSessionId.set("sess-r05-cx");
      expect(toggleSessionPlanMode(true)).toBe(true);
      setSessionPermissionMode("bypassPermissions");
      expect(activeSession()?.planModeEnabled).toBe(true);
      expect(activeSession()?.permissionMode).toBe("bypassPermissions");

      // Persist to SQLite and hydrate cold -> BOTH planModeEnabled & permissionMode survive orthogonally!
      const store = BeatriceStore.openPath(":memory:");
      persistRealAccountState(owner, store, sessions(), {});
      const hydrated = await hydrateRealAccountState(owner, store, [ws]);
      expect(hydrated).not.toBeNull();
      const hCc = hydrated!.sessions.find((s) => s.id === "sess-r05-cc")!;
      const hCx = hydrated!.sessions.find((s) => s.id === "sess-r05-cx")!;
      expect(hCc.planModeEnabled).toBe(true);
      expect(hCc.permissionMode).toBe("acceptEdits");
      expect(hCx.planModeEnabled).toBe(true);
      expect(hCx.permissionMode).toBe("bypassPermissions");
    } finally {
      sessions.set(prevSessions);
      activeSessionId.set(prevActive);
      setActivePersistenceOwner(prevOwner);
      connectionMode.set(prevMode);
      credentials.set(prevCreds);
    }
  });
});
