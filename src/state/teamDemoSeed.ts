/**
 * [INPUT]:  Deferred Team mock payloads from `src/transport/mockScenario.ts`.
 * [OUTPUT]: `seedDemoTeamDomain(spaceId)` separated from `teamStore.ts` so `mockScenario.ts` never enters eager startup.
 * [POS]:    `src/state/` (lazy-split demo helper).
 */
import { setSpaceCatalog } from "../team/spaceCatalog";
import {
  DEMO_SPACE_ISSUES,
  DEMO_TEAM_AUTOPILOTS,
  DEMO_TEAM_CATALOG,
  DEMO_TEAM_CHATS,
  DEMO_TEAM_CHAT_MESSAGES,
  DEMO_TEAM_EMPLOYEES,
  DEMO_TEAM_GOALS,
  DEMO_TEAM_PROJECTS,
  DEMO_TEAM_SKILLS,
  DEMO_TEAM_SQUADS,
  DEMO_TEAM_USAGE_OVERVIEW,
} from "../transport/mockScenario";
import { clearChatPreviewOwnershipState } from "./team/teamChatDomainActions";
import {
  activeChatId,
  archivedIssues,
  awaitedTeamLists,
  chatMessagesById,
  myIssues,
  runsByIssue,
  selectedSkillId,
  spaceAutopilots,
  spaceEmployees,
  spaceGoals,
  spaceIssues,
  spaceProjects,
  spaceSkills,
  spaceSquads,
  spaceUsageOverview,
  teamChats,
  teamDomainState,
  teamIssuesLoading,
} from "./team/teamDomainSignals";
import { clearTeamListErrors } from "./teamStore";

export function seedDemoTeamDomain(spaceId: string): void {
  teamDomainState.activeSpaceId = spaceId;
  clearChatPreviewOwnershipState();
  setSpaceCatalog(spaceId, DEMO_TEAM_CATALOG);
  teamIssuesLoading.set(false);
  awaitedTeamLists.set(new Set());
  clearTeamListErrors();
  archivedIssues.set([]);
  spaceIssues.set([...DEMO_SPACE_ISSUES]);
  // In Demo mode all 3 seeded issues involve usr-demo-1 (assigned or created/assigned to demo digital employee).
  myIssues.set([...DEMO_SPACE_ISSUES]);
  spaceGoals.set([...DEMO_TEAM_GOALS]);
  spaceProjects.set([...DEMO_TEAM_PROJECTS]);
  spaceAutopilots.set([...DEMO_TEAM_AUTOPILOTS]);
  spaceEmployees.set([...DEMO_TEAM_EMPLOYEES]);
  spaceSquads.set([...DEMO_TEAM_SQUADS]);
  spaceSkills.set([...DEMO_TEAM_SKILLS]);
  selectedSkillId.set("");
  teamChats.set([...DEMO_TEAM_CHATS]);
  activeChatId.set(DEMO_TEAM_CHATS[0]?.id ?? "");
  chatMessagesById.set({ ...DEMO_TEAM_CHAT_MESSAGES });
  spaceUsageOverview.set({ ...DEMO_TEAM_USAGE_OVERVIEW });
  runsByIssue.set({
    "iss-101": [
      {
        id: "irun-101-1",
        issue_id: "iss-101",
        employee_name: "Amadeus (数字员工)",
        status: "running",
        started_at: "2 分钟前",
        duration_ms: 48_200,
        tokens: 14_320,
        summary: "正在校验 NSH 弹窗 WebView2 层级避让与 IME 焦点回归",
      },
      {
        id: "irun-101-0",
        issue_id: "iss-101",
        employee_name: "Codex Worker",
        status: "completed",
        started_at: "1 小时前",
        duration_ms: 92_100,
        tokens: 21_400,
        summary: "已完成协议边界单测并上传校验报告",
      },
    ],
  });
}
