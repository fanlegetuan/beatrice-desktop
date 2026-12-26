/**
 * [INPUT]:  Whether the palette is open and what is typed (`commandPaletteStore`), the mode of the window.
 * [OUTPUT]: In team mode the search of the space (`features/team/search/`), in Solo a list of everything that can be opened:
 *           actions, projects, conversations, and what the open team space has.
 * [POS]:    `src/components/`, once in `AppShell.tsx`.
 */
import "../utils/pinyinPreload";
import type { JSX } from "nsh";
import { tr } from "../i18n";
import { openTeamThing, openTeamPage } from "../state/teamPlaces";
import {
  activeSpace,
  activeSpaceId,
  appMode,
  createSoloSession,
  ensureRightSidebarVisible,
  isRightSidebarCurrentlyVisible,
  listedSessions,
  openContextSettings,
  openTeamSpaceSettings,
  selectSoloSession,
  selectWorkspace,
  settingsTab,
  toggleRightSidebarOrDetachedWindow,
  workspaces,
} from "../state/appStore";
import {
  closeCommandPalette,
  commandPaletteOpen,
  commandPaletteQuery,
  searchCommandPaletteItems,
  type CommandPaletteItem,
} from "../state/commandPaletteStore";
import { openFindBar } from "../state/findInPageStore";
import { soloView } from "../state/m3Store";
import { tagsForSession } from "../state/taskTagsStore";
import { spaceMembers } from "../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceGoals, spaceIssues, spaceProjects, spaceSkills, spaceSquads } from "../state/teamStore";
import type { TeamNavPage } from "../transport/types";
import { TeamSearch } from "../features/team/search/TeamSearch";
import { openSoloSessionInNewWindow } from "../state/soloWindowStore";
import { PaletteDialog, PaletteIcon, PaletteNote, type PaletteRow } from "../components/palette/PaletteDialog";
import { formatShortcutCombo } from "../components/ui/AppTooltip";

/** Global Ctrl/Cmd+K Command Palette & cross-mode Team search modal. */
export function CommandPalette(): JSX.Element {
  return (
    <If when={appMode() === "team"} else={<SoloPalette />}>
      <TeamSearch />
    </If>
  );
}

const TEAM_PAGES: ReadonlyArray<{ page: TeamNavPage | "settings"; title: string; icon: CommandPaletteItem["icon"]; keywords: string }> = [
  { page: "inbox", title: "team.nav.inbox", icon: "inbox", keywords: "team inbox notifications 收件箱 通知" },
  { page: "my-issues", title: "team.nav.myIssues", icon: "circle-user", keywords: "team my issues tasks 我的任务" },
  { page: "chat", title: "team.nav.chat", icon: "message-circle", keywords: "team chat employee 对话 聊天" },
  { page: "goals", title: "team.nav.goals", icon: "target", keywords: "team goals objectives 目标" },
  { page: "issues", title: "team.nav.issues", icon: "list-todo", keywords: "team issues board list 任务 看板" },
  { page: "projects", title: "team.nav.projects", icon: "folder-kanban", keywords: "team projects 项目" },
  { page: "autopilots", title: "team.nav.autopilots", icon: "zap", keywords: "team autopilots wakeups 自动化 唤醒" },
  { page: "employees", title: "team.nav.employees", icon: "bot", keywords: "team employees agents 数字员工" },
  { page: "squads", title: "team.nav.squads", icon: "users", keywords: "team squads 小队" },
  { page: "skills", title: "team.nav.skills", icon: "book-open", keywords: "team skills 技能" },
  { page: "usage", title: "team.nav.usage", icon: "bar-chart-3", keywords: "team usage cost tokens 用量" },
  { page: "settings", title: "team.nav.settings", icon: "sliders", keywords: "team space settings 空间设置 设置 members labels mcp quick actions" },
];

function actions(): CommandPaletteItem[] {
  return [
    {
      id: "act-new-solo-session", group: "action", title: tr("solo.newSession"), subtitle: tr("cmdPalette.actNewSessionSub"), icon: "circle-plus", keywords: "new session chat solo",
      run: () => {
        soloView.set("chat");
        createSoloSession();
      },
    },
    { id: "act-toggle-mode", group: "action", title: tr("cmdPalette.switchToTeam"), subtitle: `${tr("app.mode.solo")} ↔ ${tr("app.mode.team")}`, icon: "users", keywords: "mode solo team switch", run: () => appMode.set("team") },
    {
      id: "act-find-in-page", group: "action", title: tr("tooltip.findInPage"), subtitle: formatShortcutCombo("Mod+F"), icon: "search", keywords: "find search message page",
      run: () => {
        soloView.set("chat");
        openFindBar();
      },
    },
    { id: "act-toggle-right-sidebar", group: "action", title: tr(isRightSidebarCurrentlyVisible() ? "rsb.toggleHide" : "rsb.toggleShow"), subtitle: formatShortcutCombo("Mod+J"), icon: "panel-right", keywords: "sidebar right terminal diff files", run: () => toggleRightSidebarOrDetachedWindow() },
    {
      id: "act-open-resource-usage", group: "action", title: tr("rightSidebar.tabs.kinds.resourceUsage"), subtitle: tr("rightSidebar.resourceUsage.tableLabel"), icon: "activity", keywords: "resource usage cpu memory process pid 资源用量 进程",
      run: () => {
        soloView.set("chat");
        ensureRightSidebarVisible("resource-usage");
      },
    },
    { id: "act-open-settings", group: "action", title: tr("settings.title"), subtitle: formatShortcutCombo("Mod+,"), icon: "settings", keywords: "settings preferences theme appearance", run: () => openContextSettings(settingsTab()) },
  ];
}

function own(): CommandPaletteItem[] {
  return [
    ...workspaces().map((ws): CommandPaletteItem => ({ id: `ws-${ws.id}`, group: "workspace", title: ws.name, subtitle: ws.rootUri, icon: ws.kind === "ssh" ? "server" : "folder", keywords: `workspace ${ws.kind} ${ws.rootUri}`, run: () => selectWorkspace(ws.id) })),
    ...listedSessions().map((session): CommandPaletteItem => {
      const tags = tagsForSession(session.id).map((tag) => tag.name).join(" ");
      return {
        id: `sess-${session.id}`, group: "session", title: session.title, icon: "message-square",
        subtitle: `${session.engine} · ${session.model}${tags ? ` · ${tags}` : ""}`,
        keywords: `session ${session.engine} ${session.model} ${tags}`,
        run: () => selectSoloSession(session.id),
        openWindow: () => {
          if (!openSoloSessionInNewWindow(session.id)) selectSoloSession(session.id);
        },
      };
    }),
  ];
}

function ofTheSpace(): CommandPaletteItem[] {
  const about = (kind: string, more: string) => (more ? `${tr(`team.nav.${kind}`)} · ${more}` : tr(`team.nav.${kind}`));
  return [
    ...spaceIssues().map((issue): CommandPaletteItem => ({
      id: `issue-${issue.id}`, group: "issue", scopeTag: "issue", title: `${issue.identifier} ${issue.title}`, subtitle: `${issue.status_name} · ${issue.priority} · ${issue.assignee_name}`, icon: "list-todo",
      keywords: `issue ${issue.identifier} ${issue.status_name} ${issue.priority} ${issue.assignee_name}`, run: () => openTeamThing("issue", issue.id),
    })),
    ...spaceGoals().map((goal): CommandPaletteItem => ({ id: `goal-${goal.id}`, group: "team", title: goal.title, subtitle: about("goals", `${goal.progress}%`), icon: "target", keywords: `goal ${goal.status} ${goal.owner_name}`, run: () => openTeamThing("goal", goal.id) })),
    ...spaceProjects().map((project): CommandPaletteItem => ({ id: `proj-${project.id}`, group: "team", title: project.name, subtitle: about("projects", project.status), icon: "folder-kanban", keywords: `project ${project.lead_name} ${project.summary}`, run: () => openTeamThing("project", project.id) })),
    ...spaceMembers().map((member): CommandPaletteItem => ({
      id: `member-${member.user_id}`, group: "team", scopeTag: "person", title: member.display_name || member.username || member.user_id, subtitle: `${tr("team.settings.tab.members")} · ${member.role}`, icon: "circle-user", keywords: `member person ${member.username} ${member.role}`,
      run: () => openTeamThing("member", member.user_id),
    })),
    ...spaceEmployees()
      .filter((employee) => !employee.archived_at && employee.status !== "archived")
      .map((employee): CommandPaletteItem => {
        const number = typeof employee.number === "number" ? `#${employee.number}` : "";
        return {
          id: `emp-${employee.id}`, group: "team", scopeTag: "person", title: employee.display_name, subtitle: `${number ? `${number} · ` : ""}${about("employees", `${employee.engine} / ${employee.model}`)}`, icon: "bot",
          keywords: `employee ${employee.name} ${employee.role} ${employee.engine} ${number}`, run: () => openTeamThing("employee", employee.id),
        };
      }),
    ...spaceSquads().map((squad): CommandPaletteItem => ({ id: `squad-${squad.id}`, group: "team", scopeTag: "person", title: squad.name, subtitle: about("squads", String(squad.member_count ?? squad.member_ids.length)), icon: "users", keywords: `squad ${squad.description}`, run: () => openTeamThing("squad", squad.id) })),
    ...spaceSkills().map((skill): CommandPaletteItem => ({ id: `skill-${skill.id}`, group: "team", title: skill.name, subtitle: about("skills", skill.description), icon: "book-open", keywords: `skill ${skill.description}`, run: () => openTeamThing("skill", skill.id) })),
    // Somebody who only looks at projects given to them has none of these pages.
    ...(activeSpace()?.role === "guest"
      ? []
      : [
          ...TEAM_PAGES.map((entry): CommandPaletteItem => ({ id: `team-nav-${entry.page}`, group: "team", scopeTag: "command", title: tr(entry.title), subtitle: entry.page === "settings" ? tr("cmdPalette.teamSettingsSub") : tr("app.mode.team"), icon: entry.icon, keywords: entry.keywords, run: () => openTeamPage(entry.page) })),
          {
            id: "team-nav-templates", group: "team" as const, scopeTag: "command" as const, title: tr("team.nav.templates"), subtitle: tr("app.mode.team"), icon: "layout-grid" as const, keywords: "team templates market 模板市场 模板",
            run: () => {
              appMode.set("team");
              openTeamSpaceSettings(activeSpaceId(), "templates");
            },
          },
        ]),
  ];
}

const ORDER: ReadonlyArray<CommandPaletteItem["group"]> = ["action", "workspace", "session", "issue", "team"];

function SoloPalette(): JSX.Element {
  const rows = (): PaletteRow[] => {
    if (!commandPaletteOpen()) return [];
    const found = searchCommandPaletteItems(commandPaletteQuery(), [...actions(), ...own(), ...ofTheSpace()]);
    return ORDER.flatMap((group) => found.filter((item) => item.group === group)).map((item) => ({
      key: item.id,
      group: item.group,
      groupLabel: tr(`cmdPalette.group.${item.group}`),
      icon: () => <PaletteIcon name={item.icon} />,
      label: item.title,
      trailing: item.subtitle ? () => <PaletteNote text={item.subtitle!} /> : undefined,
      run: item.run,
      runApart: item.openWindow,
    }));
  };
  return (
    <PaletteDialog
      open={commandPaletteOpen()}
      query={commandPaletteQuery()}
      placeholder={tr("cmdPalette.placeholder").replace("{app}", tr("app.title"))}
      rows={rows()}
      message={rows().length === 0 ? tr("cmdPalette.empty") : undefined}
      prefixes={[
        { key: ">", label: tr("team.search.footer.commands") },
        { key: "#", label: tr("team.search.footer.issues") },
        { key: "@", label: tr("team.search.footer.people") },
      ]}
      onQuery={(query) => commandPaletteQuery.set(query)}
      onClose={closeCommandPalette}
    />
  );
}
