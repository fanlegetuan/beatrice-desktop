/** Several tasks beside each other in one window: `state/{splitLayout,splitView,windowState}.ts`. */
import { expect, test } from "nsh/test";
import { createSoloSession, deleteSoloSession, messagesBySession, selectSoloSession, sendSoloMessage, sessions } from "../state/appStore";
import { isStreaming } from "../state/app/coreSignals";
import { activeSessionId, isTaskOpen } from "../state/openTask";
import { spokenText } from "../state/app/agentText";
import { GUTTER, leastSize, panesIn, placeSplit, readSplit, saveSplit, sideAt, splitPane, withFraction, withoutPane, type SplitNode } from "../state/splitLayout";
import { closeSplitPane, closeStrayPanes, endSplit, hasStrayPane, openBeside, splitRoot, splitToSave, taskInPane, usePane } from "../state/splitView";
import { MAIN_WINDOW } from "../state/frontWindow";
import { inWindow, paneInUse } from "../state/windowState";
import type { SoloSessionItem } from "../transport/types";
import { wait, withClaudeNode } from "./fixtures/claudeNode";

const one: SplitNode = { type: "pane", key: "a" };

test("a tree of panes: added at a side, placed without gaps, closed, kept", () => {
  const two = splitPane(one, "a", "b", "right", "s1");
  const three = splitPane(two, "b", "c", "top", "s2");
  expect(panesIn(three)).toEqual(["a", "c", "b"]);
  const { panes, branches } = placeSplit(three, { width: 1006, height: 606 });
  expect(panes.get("a")).toEqual({ left: 0, top: 0, width: 500, height: 606 });
  expect(panes.get("c")).toEqual({ left: 506, top: 0, width: 500, height: 300 });
  expect(panes.get("b")).toEqual({ left: 506, top: 306, width: 500, height: 300 });
  expect(branches.get("s1")!.firstSize).toBe(500);
  // No pane is made smaller than can be used.
  expect(placeSplit(withFraction(two, "s1", 0.1), { width: 1006, height: 606 }).panes.get("a")!.width).toBe(280);
  expect(leastSize(three)).toEqual({ width: 280 * 2 + GUTTER, height: 220 * 2 + GUTTER });
  expect(withoutPane(three, "a")).toMatchObject({ key: "s2" });
  expect(withoutPane(two, "b")).toEqual(one);
  const saved = saveSplit(three, (pane) => `task-${pane}`);
  let made = 0;
  const again = readSplit(JSON.parse(JSON.stringify(saved)), (task) => (task === "task-c" ? null : task), () => `n${(made += 1)}`)!;
  expect(panesIn(again)).toEqual(["task-a", "task-b"]);
  expect(readSplit({ first: { task: "x" }, second: { task: "x" } }, (task) => task, () => "n")).toEqual({ type: "pane", key: "x" });
  expect(readSplit("nonsense", (task) => task, () => "n")).toBe(null);
  expect([sideAt({ x: 5, y: 50, width: 100, height: 100 }), sideAt({ x: 60, y: 95, width: 100, height: 100 }), sideAt({ x: 0, y: 0, width: 0, height: 0 })]).toEqual(["left", "bottom", null]);
});

async function withTasks(run: (node: Parameters<Parameters<typeof withClaudeNode>[0]>[0], ids: { a: string; b: string; c: string }) => Promise<void>): Promise<void> {
  await withClaudeNode(async (node) => {
    const more = (id: string): SoloSessionItem => ({ ...node.lead, id, title: id });
    sessions.set([node.lead, more("b"), more("c")]);
    const said = (id: string) => [{ id: `m-${id}`, sessionId: id, role: "user" as const, content: "hi", createdAt: 1 }];
    messagesBySession.set({ [node.lead.id]: said(node.lead.id), b: said("b"), c: said("c") });
    try {
      await run(node, { a: node.lead.id, b: "b", c: "c" });
    } finally {
      endSplit();
    }
  });
}
const tasks = () => panesIn(splitRoot()).map(taskInPane);
const paneOf = (task: string) => panesIn(splitRoot()).find((pane) => taskInPane(pane) === task)!;

test("a task opens beside another and is the one the window means; each pane keeps its own", async () => {
  await withTasks(async ({ agents }, { a, b, c }) => {
    expect(openBeside(a, "right", null)).toBe("alreadyOpen");
    expect(openBeside(b, "right", null)).toBe(null);
    expect([tasks(), activeSessionId()]).toEqual([[a, b], b]);
    expect(openBeside(b, "left", paneOf(a))).toBe("alreadyOpen");
    expect(openBeside(c, "bottom", paneOf(a))).toBe(null);
    expect([tasks(), activeSessionId()]).toEqual([[a, c, b], c]);

    // What runs is seen in its own pane only.
    usePane(paneOf(a));
    await sendSoloMessage("go");
    await wait();
    expect(spokenText(agents[0]!.heard[0]!)).toBe("go");
    expect([isStreaming(), isStreaming.of(paneOf(a))(), isStreaming.of(paneOf(b))()]).toEqual([true, true, false]);
    usePane(paneOf(b));
    expect([activeSessionId(), isStreaming(), isStreaming.of(paneOf(a))()]).toEqual([b, false, true]);
    // What is asked for in a pane is about its task, whichever is in use.
    inWindow(paneOf(a), () => expect([activeSessionId(), isStreaming()]).toEqual([a, true]));
    agents[0]!.finish();
    await wait();
    expect(isStreaming.of(paneOf(a))()).toBe(false);

    endSplit();
    expect([splitRoot(), activeSessionId(), paneInUse(MAIN_WINDOW)]).toEqual([null, b, null]);
    expect([isTaskOpen(b), isTaskOpen(a)]).toEqual([true, false]);
  });
});

test("the sidebar turns to the pane that shows a task, and puts any other in the pane in use", async () => {
  await withTasks(async (_node, { a, b, c }) => {
    openBeside(b, "right", null);
    selectSoloSession(a);
    expect([tasks(), activeSessionId()]).toEqual([[a, b], a]);
    selectSoloSession(c);
    expect([tasks(), activeSessionId()]).toEqual([[c, b], c]);
    // A new task nobody has written to leaves again what was there.
    createSoloSession("ws-proj");
    const draft = activeSessionId();
    expect(tasks()).toEqual([draft, b]);
    expect(JSON.parse(splitToSave()).root.first).toEqual({ task: c });
    selectSoloSession(b);
    expect([tasks(), activeSessionId()]).toEqual([[c, b], b]);
  });
});

test("a pane closes with its button, its task or its archive", async () => {
  await withTasks(async (_node, { a, b, c }) => {
    openBeside(b, "right", null);
    openBeside(c, "right", paneOf(b));
    closeSplitPane(paneOf(c));
    expect([tasks(), activeSessionId()]).toEqual([[a, b], b]);
    openBeside(c, "right", paneOf(b));
    sessions.set(sessions().map((session) => (session.id === a ? { ...session, archived: true } : session)));
    expect(hasStrayPane()).toBe(true);
    closeStrayPanes();
    expect(tasks()).toEqual([b, c]);
    deleteSoloSession(c);
    closeStrayPanes();
    expect([splitRoot(), activeSessionId()]).toEqual([null, b]);
  });
});
