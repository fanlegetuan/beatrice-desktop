/**
 * [INPUT]:  A task in a window of its own beside the main window, which shows a task of another project.
 * [OUTPUT]: Each window keeps its own task, folder, side bars and searches; the draft of a task is the same in both; what goes on
 *           after a wait belongs to the window it began in; what runs behind them reaches the right ones.
 * [POS]:    `src/protocol/`; runs with Node too.
 */
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { openRightSidebarTabs } from "../features/right-sidebar/rightSidebarChromeModel";
import { chatPathKind } from "../state/app/chatFiles";
import {
  activeSession,
  activeSessionId,
  activeWorkspaceId,
  appMode,
  composerDraft,
  connectionMode,
  credentials,
  deleteSoloSession,
  filesDirPath,
  filesEntries,
  isStreaming,
  leftSidebarCollapsed,
  messagesBySession,
  navigateFilesDir,
  rightSidebarOpen,
  selectSoloSession,
  sessions,
  closeSettings,
  openContextSettings,
  openSettingsAt,
  openTeamSpaceSettings,
  settingsOpen,
  settingsSpaceId,
  settingsTab,
  showTaskInMain,
  showTerminalPanel,
  workFolder,
  workspaces,
} from "../state/appStore";
import { composerAttachments, getSessionComposerDraft } from "../state/composerDraftStore";
import { closeFindBar, findBarOpen, isFindBarIn, openFindBar } from "../state/findInPageStore";
import { MAIN_WINDOW, frontWindow } from "../state/frontWindow";
import { isTaskOpen, whereTaskIsOpen } from "../state/openTask";
import { closeSoloWindow, openSoloSessionInNewWindow, setDesktopWindowsAvailableForTesting, soloWindows } from "../state/soloWindowStore";
import { terminalKeyHere, terminalTabsByWorkspace } from "../state/terminalDockStore";
import { closeStateWindow, inMain, inWindow, openStateWindow, perWindow, stateWindow, stay, thisWindow, windowComputed, windowSignal } from "../state/windowState";
import type { AwbSessionCredentials, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";

const CREDS: AwbSessionCredentials = { controlPlaneUrl: "https://cp.test", nodeUrl: "https://node.test", nodeId: "n-1", userId: "u-1", username: "me", displayName: "Me", nodeAccessToken: "t", nodeExpiresAt: Date.now() + 3_600_000 };
let OWN = "";
let opened = 0;
const later = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const task = (id: string, workspaceId: string) => ({ id, workspaceId, title: id, engine: "codex", model: "", permissionMode: "default", updatedAt: 1 }) as SoloSessionItem;

/** Two projects with a task each; the second one is open in its own window. */
async function withTwoWindows(run: () => Promise<void> | void): Promise<void> {
  const before = [connectionMode(), workspaces(), sessions(), activeWorkspaceId(), activeSessionId(), messagesBySession()] as const;
  workspaces.set([{ id: "w-1", name: "one", rootUri: "awb://one", kind: "awb" }, { id: "w-2", name: "two", rootUri: "awb://two", kind: "awb" }] as SoloWorkspaceItem[]);
  sessions.set([task("s-1", "w-1"), task("s-2", "w-2"), task("s-3", "w-1")]);
  messagesBySession.set({});
  activeWorkspaceId.set("w-1");
  activeSessionId.set("s-1");
  opened += 1;
  OWN = `own-${opened}`;
  openStateWindow(OWN);
  inWindow(OWN, () => {
    activeWorkspaceId.set("w-2");
    activeSessionId.set("s-2");
  });
  try {
    await run();
  } finally {
    frontWindow.set(MAIN_WINDOW);
    closeStateWindow(OWN);
    connectionMode.set(before[0]);
    credentials.set(null);
    workspaces.set(before[1]);
    sessions.set(before[2]);
    activeWorkspaceId.set(before[3]);
    activeSessionId.set(before[4]);
    messagesBySession.set(before[5]);
  }
}

test("each window has its own task and folder, and starts with its side bars folded", () =>
  withTwoWindows(() => {
    expect([activeSession()?.id, workFolder()?.rootUri]).toEqual(["s-1", "awb://one"]);
    const bars = [leftSidebarCollapsed(), rightSidebarOpen()];
    frontWindow.set(OWN);
    expect([activeSession()?.id, workFolder()?.rootUri]).toEqual(["s-2", "awb://two"]);
    expect([leftSidebarCollapsed(), rightSidebarOpen(), openRightSidebarTabs()]).toEqual([true, false, []]);
    rightSidebarOpen.set(true);
    selectSoloSession("s-3");
    expect([activeSession()?.id, activeWorkspaceId()]).toEqual(["s-3", "w-1"]);
    frontWindow.set(MAIN_WINDOW);
    expect([activeSession()?.id, leftSidebarCollapsed(), rightSidebarOpen()]).toEqual(["s-1", ...bars]);
    expect(terminalKeyHere("awb://one")).toBe("awb://one");
    expect(inWindow(OWN, () => terminalKeyHere("awb://one"))).toBe(`awb://one#${OWN}`);
    // The window of an issue has nothing of its own.
    frontWindow.set("issue-window");
    expect([stateWindow(), activeSession()?.id]).toEqual([MAIN_WINDOW, "s-1"]);
  }));

test("a draft belongs to its task: both windows write the same one, another task has another", () =>
  withTwoWindows(() => {
    composerDraft.set("for one");
    inWindow(OWN, () => {
      expect(composerDraft()).toBe("");
      composerDraft.set("for two");
      composerAttachments.set([{ id: "a", name: "a", remotePath: "uploads/a", size: 1, mimeType: "" }]);
    });
    expect(composerDraft()).toBe("for one");
    selectSoloSession("s-2");
    expect([composerDraft(), composerAttachments().length]).toEqual(["for two", 1]);
    composerDraft.set("for two, more");
    expect(inWindow(OWN, composerDraft)).toBe("for two, more");
    selectSoloSession("s-1");
    expect(composerDraft()).toBe("for one");
    composerDraft.set("");
    expect(getSessionComposerDraft("s-1")).toBe(null);
  }));

test("what is read for a window arrives there, though another is in front by then", () =>
  withTwoWindows(async () => {
    const asked: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_input: unknown, init?: { body?: string }) => {
      const { params } = JSON.parse(init?.body ?? "{}") as { params: { workspace: string } };
      asked.push(params.workspace);
      await later(5);
      return new Response(JSON.stringify({ ok: true, result: { entries: [{ name: `${params.workspace}.txt`, type: "file", size: 1 }], type: "file" } }), { status: 200 });
    }) as typeof fetch;
    connectionMode.set("real");
    credentials.set(CREDS);
    try {
      frontWindow.set(OWN);
      const reading = navigateFilesDir("docs");
      frontWindow.set(MAIN_WINDOW);
      await reading;
      expect([filesDirPath(), filesEntries()]).toEqual(["", []]);
      expect(inWindow(OWN, () => [filesDirPath(), filesEntries().map((entry) => entry.name)])).toEqual(["docs", ["two.txt"]]);
      asked.length = 0;
      chatPathKind("a.md");
      inWindow(OWN, () => chatPathKind("a.md"));
      await later(20);
      expect(asked).toEqual(["one", "two"]);
    } finally {
      globalThis.fetch = real;
    }
  }));

test("after a wait the work stays in its window, and nothing else is drawn into it", () =>
  withTwoWindows(async () => {
    const seen: string[] = [];
    const work = async (name: string, ms: number) => {
      seen.push(`${name} ${stateWindow()}`);
      await stay(later(ms));
      seen.push(`${name} ${stateWindow()}`);
      try {
        await stay(Promise.reject(new Error("x")));
      } catch {
        seen.push(`${name} ${stateWindow()}`);
      }
    };
    frontWindow.set(OWN);
    const own = work("own", 4);
    frontWindow.set(MAIN_WINDOW);
    const main = work("main", 4);
    const here = inWindow(OWN, thisWindow);
    const others = Promise.all(Array.from({ length: 20 }, async () => {
      await later(4);
      for (let i = 0; i < 5; i += 1) {
        await null;
        if (stateWindow() !== MAIN_WINDOW) seen.push("leak");
      }
    }));
    await Promise.all([own, main, others]);
    expect(seen.filter((line) => line.startsWith("own"))).toEqual([`own ${OWN}`, `own ${OWN}`, `own ${OWN}`]);
    expect(seen.filter((line) => line.startsWith("main"))).toEqual(["main main", "main main", "main main"]);
    expect(seen).not.toContain("leak");
    expect(here(stateWindow)).toBe(OWN);
    expect(stateWindow()).toBe(MAIN_WINDOW);
  }));

test("what goes on in a task shows wherever it is open; a deleted one is left everywhere", () =>
  withTwoWindows(() => {
    selectSoloSession("s-2");
    const told: string[] = [];
    whereTaskIsOpen("s-2", () => {
      told.push(stateWindow());
      isStreaming.set(true);
    });
    expect(told).toEqual([MAIN_WINDOW, OWN]);
    expect([isStreaming(), inWindow(OWN, isStreaming)]).toEqual([true, true]);
    selectSoloSession("s-1");
    expect([isStreaming(), inWindow(OWN, isStreaming), isTaskOpen("s-2"), isTaskOpen("s-3")]).toEqual([false, true, true, false]);
    deleteSoloSession("s-2");
    expect([activeSessionId(), inWindow(OWN, activeSessionId) === "s-2"]).toEqual(["s-1", false]);
  }));

test("team pages belong to the main window; every window has its own settings, without those of a team", () =>
  withTwoWindows(() => {
    inMain(() => {
      openSettingsAt("usage");
      appMode.set("team");
    });
    frontWindow.set(OWN);
    expect([settingsOpen(), appMode()]).toEqual([false, "solo"]);
    openContextSettings("general");
    expect([settingsOpen(), settingsTab(), settingsSpaceId()]).toEqual([true, "general", null]);
    expect(inMain(() => [settingsOpen(), settingsTab(), appMode()])).toEqual([true, "usage", "team"]);
    closeSettings();
    expect([settingsOpen(), inMain(settingsOpen)]).toEqual([false, true]);
    inMain(closeSettings);
    // Asked for here, shown there.
    openTeamSpaceSettings("no-such-space");
    expect([settingsOpen(), inMain(settingsOpen)]).toEqual([false, true]);
    inMain(closeSettings);
    showTaskInMain("s-3");
    expect([inMain(activeSessionId), inMain(appMode), activeSessionId()]).toEqual(["s-3", "solo", "s-2"]);
  }));

test("find in page stays in the window it was opened in", () =>
  withTwoWindows(() => {
    frontWindow.set(OWN);
    openFindBar();
    expect([isFindBarIn(OWN), findBarOpen()]).toEqual([true, true]);
    frontWindow.set(MAIN_WINDOW);
    expect(findBarOpen()).toBe(false);
    openFindBar();
    expect(isFindBarIn(MAIN_WINDOW)).toBe(true);
    closeFindBar();
    inWindow(OWN, closeFindBar);
  }));

test("a task gets one window; another task opened in it makes room for a new one", () =>
  withTwoWindows(() => {
    setDesktopWindowsAvailableForTesting(true);
    try {
      expect(openSoloSessionInNewWindow("gone")).toBe(false);
      expect(openSoloSessionInNewWindow("s-3")).toBe(true);
      const [first] = soloWindows();
      expect([activeSessionId(), inWindow(first!, activeSessionId), soloWindows().length]).toEqual(["s-1", "s-3", 1]);
      openSoloSessionInNewWindow("s-3");
      expect(soloWindows().length).toBe(1);
      inWindow(first!, () => {
        selectSoloSession("s-1");
        showTerminalPanel();
      });
      openSoloSessionInNewWindow("s-3");
      expect(soloWindows().length).toBe(2);
      expect(Object.values(terminalTabsByWorkspace()).flat().length).toBe(1);
      for (const id of soloWindows()) closeSoloWindow(id);
      expect([soloWindows().length, Object.values(terminalTabsByWorkspace()).flat().length, activeSessionId()]).toEqual([0, 0, "s-1"]);
    } finally {
      setDesktopWindowsAvailableForTesting(null);
    }
  }));

test("a closed window keeps its state for what still ends in it", () => {
  const count = signal(1);
  const own = perWindow(() => ({ seen: 0 }));
  const offset = windowSignal(0);
  const double = windowComputed(() => count() * 2 + offset());
  openStateWindow("w-1");
  inWindow("w-1", () => {
    own().seen = 5;
    offset.set(5);
  });
  expect([double(), inWindow("w-1", double), own().seen]).toEqual([2, 7, 0]);
  const here = inWindow("w-1", thisWindow);
  closeStateWindow("w-1");
  here(() => {
    own().seen = 6;
    offset.set(6);
  });
  expect([here(double), own().seen, here(() => own().seen), here(stateWindow)]).toEqual([8, 0, 6, "w-1"]);
  // In the end it is forgotten.
  for (let i = 2; i < 8; i += 1) {
    openStateWindow(`w-${i}`);
    closeStateWindow(`w-${i}`);
  }
  expect(here(stateWindow)).toBe(MAIN_WINDOW);
});
