/**
 * [INPUT]:  A page of the team space, or something that has a page of its own.
 * [OUTPUT]: Going there: a page starts with its list, a thing with its details.
 * [POS]:    `src/state/`; the side bar, the search and links in pages use it.
 */
import { activeIssueId, activeSpaceId, activeTeamNav, appMode, connectionMode, credentials, issuesById, openIssue, openTeamSpaceSettings, refreshCurrentCredentials } from "./appStore";
import type { TeamNavPage } from "../transport/types";
import type { RecentItem } from "./teamRecentStore";
import { Window } from "nsh/desktop";
import { MAIN_WINDOW } from "./frontWindow";
import { inIssueWindow } from "./issueWindowStore";
import { openMember } from "./memberPageStore";
import { fetchSpaceIssues } from "../transport/team/issuesApi";
import { reportSilentError } from "./diagnosticsStore";
import { myIssuesActiveScope, type MyIssuesScope } from "./myIssuesScope";
import { openEmployee, openEmployeeList } from "./employeePageStore";
import { myIssues, selectedSkillId, spaceAutopilots, spaceEmployees, spaceProjects } from "./teamStore";
import { selectedEmployeeId, selectedSquadId } from "./teamSpaceSettingsStore";
import { openAutopilotDetailAction, openGoalDetailAction, openProjectDetailAction, projectFilesPageOpen, selectedAutopilotDetailId, selectedGoalDetailId, selectedProjectDetailId } from "./teamWaveCStore";

export function openTeamPage(page: TeamNavPage | "settings"): void {
  appMode.set("team");
  if (page === "settings") {
    openTeamSpaceSettings(activeSpaceId());
    return;
  }
  if (page !== "inbox") activeIssueId.set("");
  if (page === "my-issues") void chooseMyIssuesScope("assigned");
  if (page === "goals") selectedGoalDetailId.set(null);
  if (page === "projects") selectedProjectDetailId.set(null);
  if (page === "autopilots") selectedAutopilotDetailId.set(null);
  if (page === "employees") openEmployeeList();
  if (page === "squads") selectedSquadId.set(null);
  if (page === "skills") selectedSkillId.set("");
  activeTeamNav.set(page);
}

let scopeTurn = 0;

/** Shows other ones of "My issues", and reads them from the server. */
export async function chooseMyIssuesScope(scope: MyIssuesScope): Promise<void> {
  if (scope === myIssuesActiveScope()) return;
  myIssuesActiveScope.set(scope);
  const [space, creds] = [activeSpaceId(), credentials()];
  if (connectionMode() !== "real" || !creds || !space) return;
  const mine = ++scopeTurn;
  try {
    const rows = await fetchSpaceIssues(creds, space, { mineOnly: true, scope }, refreshCurrentCredentials);
    if (mine === scopeTurn && activeSpaceId() === space) myIssues.set(rows);
  } catch (err) {
    reportSilentError("team.myIssues.scopeLoad", err);
  }
}

export type TeamThing = "issue" | "goal" | "project" | "autopilot" | "employee" | "squad" | "skill" | "member";

export function openTeamThing(kind: TeamThing, id: string): void {
  if (inIssueWindow()) {
    if (kind === "issue") return void openIssue(id);
    // Everything else has its page in the main window.
    Window.get(MAIN_WINDOW)?.focus();
  }
  appMode.set("team");
  const more = { forceOpen: true };
  const to = (page: TeamNavPage) => activeTeamNav.set(page);
  switch (kind) {
    case "issue":
      void openIssue(id);
      return to("issues");
    case "goal":
      to("goals");
      return void openGoalDetailAction(connectionMode(), credentials(), id, refreshCurrentCredentials, more);
    case "project":
      projectFilesPageOpen.set(false);
      to("projects");
      return void openProjectDetailAction(connectionMode(), credentials(), id, refreshCurrentCredentials, more);
    case "autopilot":
      to("autopilots");
      return void openAutopilotDetailAction(connectionMode(), credentials(), id, refreshCurrentCredentials, more);
    case "employee":
      openEmployee(id);
      return to("employees");
    case "member":
      return openMember(id);
    case "squad":
      selectedSquadId.set(id);
      return to("squads");
    case "skill":
      selectedSkillId.set(id);
      return to("skills");
  }
}

/** What fills the page now, if it is something the search offers again later. */
export function shownTeamThing(): RecentItem | null {
  const page = activeTeamNav();
  const issue = page === "issues" || page === "my-issues" || page === "inbox" ? issuesById()[activeIssueId()] : undefined;
  if (issue) return { type: "issue", id: issue.id, identifier: issue.identifier, title: issue.title, status_category: issue.status_category };
  const project = page === "projects" ? spaceProjects().find((other) => other.id === selectedProjectDetailId()) : undefined;
  if (project) return { type: "project", id: project.id, title: project.name };
  const employee = page === "employees" ? spaceEmployees().find((other) => other.id === selectedEmployeeId()) : undefined;
  if (employee) return { type: "employee", id: employee.id, name: employee.display_name || employee.name };
  const autopilot = page === "autopilots" ? spaceAutopilots().find((other) => other.id === selectedAutopilotDetailId()) : undefined;
  return autopilot ? { type: "autopilot", id: autopilot.id, title: autopilot.name } : null;
}
