/**
 * [INPUT]:  Issues opened in windows of their own, discussions that are folded, and what earlier versions kept of the lists.
 * [OUTPUT]: Which window shows and changes which issue, where a dialog appears, and that nothing kept is lost.
 * [POS]:    `src/protocol/`; runs with Node too.
 */
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { getSkillListView, getSquadListView, skillViewBySpace, squadViewBySpace } from "../features/team/orgPagesModel";
import { activeIssueId, activeTeamNav, connectionMode, deleteIssue, isIssueShown, issuesById, openIssue, openIssueInWindow, patchIssue } from "../state/appStore";
import { MAIN_WINDOW, addHostWindow, frontWindow, shownHere } from "../state/frontWindow";
import { closeIssueWindows, issueWindows } from "../state/issueWindowStore";
import { openMemberId } from "../state/memberPageStore";
import { setActivePersistenceOwner } from "../state/persistence";
import { isIssueDockIn, openTeamIssueDock, closeTeamIssueDock } from "../state/teamChatWindowStore";
import { openTeamThing } from "../state/teamPlaces";
import { foldAllThreads, isSettledOpen, isThreadFolded, resetThreadFolds, setThreads, showThread, toggleThread, unfoldAllThreads } from "../state/threadFoldStore";
import type { TeamIssueDetail } from "../transport/types";

const issue = (id: string): TeamIssueDetail => ({ id, space_id: "sp", identifier: id.toUpperCase(), title: id, description: "", status_name: "Todo", status_key: "todo", priority: "none", assignee_name: "", comments: [], updated_at: "" }) as unknown as TeamIssueDetail;

function reset(): void {
  closeIssueWindows();
  frontWindow.set(MAIN_WINDOW);
  activeIssueId.set("");
  issuesById.set({ a: issue("a"), b: issue("b"), c: issue("c") });
  connectionMode.set("demo");
}

test("an issue in a window of its own is changed there, whatever the main window shows", async () => {
  reset();
  activeIssueId.set("a");
  openIssueInWindow("b");
  openIssueInWindow("b");
  expect(issueWindows().map((window) => window.issueId)).toEqual(["b"]);
  expect([isIssueShown("a"), isIssueShown("b"), isIssueShown("c"), isIssueShown("")]).toEqual([true, true, false, false]);
  await patchIssue("b", { priority: "high" });
  expect([issuesById().a!.priority, issuesById().b!.priority]).toEqual(["none", "high"]);
  expect(activeIssueId()).toBe("a");
  reset();
});

test("a link to another issue turns the window it is pressed in; a deleted issue closes its window", async () => {
  reset();
  activeIssueId.set("a");
  openIssueInWindow("b");
  frontWindow.set(issueWindows()[0]!.id);
  await openIssue("c");
  expect([issueWindows()[0]!.issueId, activeIssueId()]).toEqual(["c", "a"]);
  frontWindow.set(MAIN_WINDOW);
  await openIssue("b");
  expect([issueWindows()[0]!.issueId, activeIssueId()]).toEqual(["c", "b"]);
  await deleteIssue("c");
  expect(issueWindows()).toEqual([]);
  reset();
});

test("a dialog stays in the window it was asked for in, and comes to the main one when that is gone", () => {
  reset();
  const gone = addHostWindow("w-1");
  const open = signal<{ text: string } | null>(null);
  const inMain = shownHere(open);
  frontWindow.set("w-1");
  open.set({ text: "Delete?" });
  expect(inMain()).toBe(null);
  frontWindow.set(MAIN_WINDOW);
  expect(inMain()).toBe(null);
  gone();
  expect(inMain()?.text).toBe("Delete?");
  reset();
});

test("the chat beside an issue belongs to one window", () => {
  reset();
  frontWindow.set("w-1");
  openTeamIssueDock("b");
  expect([isIssueDockIn("w-1"), isIssueDockIn(MAIN_WINDOW)]).toEqual([true, false]);
  closeTeamIssueDock();
  reset();
});

test("discussions are folded one by one or all at once; settled ones open and close with them", () => {
  resetThreadFolds();
  setActivePersistenceOwner("owner-1");
  setThreads("a", { all: ["t-1", "t-2"], settled: ["t-2"] });
  toggleThread("a", "t-1");
  expect([isThreadFolded("a", "t-1"), isThreadFolded("a", "t-2"), isThreadFolded("b", "t-1")]).toEqual([true, false, false]);
  foldAllThreads("a");
  expect([isThreadFolded("a", "t-2"), isSettledOpen("a", "t-2")]).toEqual([true, false]);
  unfoldAllThreads("a");
  expect([isThreadFolded("a", "t-1"), isSettledOpen("a", "t-2"), isSettledOpen("a", "t-1")]).toEqual([false, true, false]);
  foldAllThreads("a");
  showThread("a", "t-2");
  expect([isThreadFolded("a", "t-1"), isThreadFolded("a", "t-2"), isSettledOpen("a", "t-2")]).toEqual([true, false, true]);
  // How settled ones were left is forgotten with the page, folds are not.
  setThreads("a", null);
  expect([isThreadFolded("a", "t-1"), isSettledOpen("a", "t-2")]).toEqual([true, false]);
  resetThreadFolds();
  setActivePersistenceOwner(null);
});

test("filters kept by earlier versions go on", () => {
  squadViewBySpace.set({ sp: { sort: "created", dir: "desc", hidden: [], leaderFilter: "e-1" } as never });
  skillViewBySpace.set({ sp: { sort: "name", dir: "asc", hidden: [], usageFilter: "used", originFilter: "", labelFilter: "l-1" } as never });
  expect([getSquadListView("sp").sort, getSquadListView("sp").filters]).toEqual(["created", { leader: ["e-1"] }]);
  expect(getSkillListView("sp").filters).toEqual({ usage: ["used"], label: ["l-1"] });
  skillViewBySpace.set({ sp: { ...getSkillListView("sp"), filters: { usage: [] } } });
  expect(getSkillListView("sp").filters).toEqual({ usage: [] });
  squadViewBySpace.set({});
  skillViewBySpace.set({});
});

test("a person has a page", () => {
  openTeamThing("member", "u-2");
  expect([activeTeamNav(), openMemberId()]).toEqual(["members", "u-2"]);
  activeTeamNav.set("inbox");
  openMemberId.set("");
});
