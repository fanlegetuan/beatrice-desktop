/**
 * [INPUT]:  What was typed after `>`, `#`, `@` or nothing of these, the lists of the open space, and the server's answer.
 * [OUTPUT]: The rows of the team search in the original's order: pages, commands, views, people, digital employees, squads,
 *           automations, spaces, projects, issues, dropped ones. With nothing typed: what can be made, and what was open last.
 * [POS]:    `src/features/team/search/`. Upstream: `search/TeamSearch.tsx`.
 */
import type { JSX } from "nsh";
import { isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import type { IconName } from "../../../components/Icon";
import { PaletteIcon, PaletteNote, type PaletteRow } from "../../../components/palette/PaletteDialog";
import { showToast } from "../../../components/ui";
import { formatShortcutCombo } from "../../../components/ui/AppTooltip";
import { tr, trVars } from "../../../i18n";
import { activeIssueId, activeSpaceId, activeTeamNav, appMode, issuesById, openIssueInWindow, openTeamSpaceSettings, spaces, switchActiveSpace } from "../../../state/appStore";
import { chooseTheme } from "../../../state/app/coreSignals";
import type { CommandPaletteScope } from "../../../state/commandPaletteStore";
import { openCreateIssueDialog } from "../../../state/createIssueDialogStore";
import { effectiveShortcutCombo } from "../../../state/settingsP1Store";
import { openTeamFloatingChat, openTeamIssueDock } from "../../../state/teamChatWindowStore";
import { requestedSavedViewId, savedIssueViews } from "../../../state/teamP1Store";
import { inboxUnreadBySpace, requestedInboxViewTab } from "../../../state/teamP2Store";
import { openTeamPage, openTeamThing } from "../../../state/teamPlaces";
import { recentTeamItems } from "../../../state/teamRecentStore";
import { foldAllThreads, unfoldAllThreads } from "../../../state/threadFoldStore";
import { spaceMembers } from "../../../state/teamSpaceSettingsStore";
import { spaceAutopilots, spaceEmployees, spaceGoals, spaceIssues, spaceProjects, spaceSkills, spaceSquads } from "../../../state/teamStore";
import { requestedNewProject } from "../../../state/teamWaveCStore";
import { themeFamilyId, themeMode } from "../../../theme/themeStore";
import type { ThemeMode } from "../../../theme/themeFamilies";
import type { TeamSpaceSearchResult } from "../../../transport/team/spacesApi";
import type { TeamNavPage } from "../../../transport/types";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { TeamAvatarBadge } from "../TeamNavBits";
import { IssueStatusSvgIcon } from "../issueBoardStyleHelpers";
import { mentionMarkdown } from "../issueDetailModel";
import { getIssueViewConfig, saveIssueViewConfigPref, type IssueViewFilters } from "../issueViewsModel";
import { ActorFace, SquadFace } from "../squads/SquadFace";
import { teamSpaceUiPrefs } from "../spaceSettingsModel";
import { filterMembers, isDropped, matchesRow, plainTitle, searchLocalIssues, searchLocalProjects, viewRank } from "./searchMatch";

const RECENT = 8;
const PER_GROUP = 10;

const PAGES: ReadonlyArray<{ page: TeamNavPage | "settings"; icon: IconName; words: string[] }> = [
  { page: "inbox", icon: "inbox", words: ["inbox", "notifications", "收件箱", "通知"] },
  { page: "my-issues", icon: "circle-user", words: ["my", "issues", "assigned", "mine", "我的", "任务"] },
  { page: "chat", icon: "message-square", words: ["chat", "messages", "conversation", "聊天", "消息", "对话"] },
  { page: "goals", icon: "target", words: ["goals", "目标"] },
  { page: "issues", icon: "list-todo", words: ["issues", "tasks", "bugs", "任务"] },
  { page: "projects", icon: "folder-kanban", words: ["projects", "kanban", "项目"] },
  { page: "autopilots", icon: "zap", words: ["autopilot", "autopilots", "automation", "schedule", "cron", "webhook", "自动化", "定时"] },
  { page: "employees", icon: "bot", words: ["employees", "agents", "bots", "ai", "数字员工", "员工", "智能体"] },
  { page: "squads", icon: "users", words: ["squads", "teams", "小队", "团队"] },
  { page: "skills", icon: "book-open-text", words: ["skills", "library", "技能"] },
  { page: "usage", icon: "chart-column", words: ["usage", "analytics", "stats", "metrics", "统计", "分析", "用量"] },
  { page: "settings", icon: "settings", words: ["settings", "space settings", "config", "preferences", "设置", "空间设置", "配置"] },
];

interface Asked {
  scope: CommandPaletteScope;
  /** In small letters, without the prefix. */
  query: string;
  /** What the server found, and for which words. */
  answer: { query: string; result: TeamSpaceSearchResult };
}

type Bare = Omit<PaletteRow, "groupLabel" | "groupIcon">;
const icon = (name: IconName) => (): JSX.Element => <PaletteIcon name={name} />;
const note = (text: string) => (): JSX.Element => <PaletteNote text={text} />;
const typeNote = (type: string) => note(tr(`team.search.types.${type}`));

/** One cap for each key: `Ctrl+J` has two, `⌘J` too. */
function keysOf(shortcut: string): string[] | undefined {
  const combo = effectiveShortcutCombo(shortcut);
  if (!combo) return undefined;
  const shown = formatShortcutCombo(combo);
  if (shown.length > 1 && shown.includes("+")) return shown.split("+");
  const mac = /^([⌃⌥⇧⌘]+)(.+)$/.exec(shown);
  return mac ? [...mac[1]!, mac[2]!] : [shown];
}

/** The conversation over the page; on its own page, or where it was switched off, the page instead. */
function openChat(): void {
  if (activeTeamNav() !== "chat" && teamSpaceUiPrefs().floatingChatEnabled) openTeamFloatingChat();
  else openTeamPage("chat");
}

async function copy(text: string, done: string): Promise<void> {
  const { ok } = await copyTextToClipboard(text);
  showToast(ok ? { title: done, tone: "success" } : { title: tr("chat.messageActionBar.copyLinkFailed"), tone: "warning" });
}

function commands(): Array<Bare & { words: string[] }> {
  const issueId = activeIssueId();
  const issue = issueId ? (issuesById()[issueId] ?? spaceIssues().find((other) => other.id === issueId)) : undefined;
  const theme = (mode: ThemeMode, name: IconName, words: string[]): Bare & { words: string[] } => ({
    key: `theme-${mode}`, group: "commands", icon: icon(name), label: tr(`team.search.commands.${mode}`), words: [mode, "theme", "appearance", "mode", "主题", ...words],
    trailing: themeMode() === mode ? icon("check") : undefined,
    run: () => chooseTheme(mode, themeFamilyId()),
  });
  return [
    { key: "team-new-issue", group: "commands", icon: icon("square-pen"), label: tr("team.search.commands.newIssue"), keys: keysOf("team-new-issue"), words: ["new", "issue", "create", "add", "新建", "任务"], run: () => openCreateIssueDialog() },
    { key: "team-new-chat", group: "commands", icon: icon("message-circle"), label: tr("team.search.commands.chat"), keys: keysOf("team-toggle-chat"), words: ["chat", "talk", "ask", "employee", "agent", "对话", "聊天", "数字员工"], run: openChat },
    ...(issue
      ? [{ key: "act-team-chat-active-issue", group: "commands", icon: icon("message-circle"), label: tr("team.search.commands.askEmployee"), words: ["ask", "chat", "private", "employee", "agent", "issue", "问", "私聊", "数字员工", "任务"], run: () => openTeamIssueDock(issue.id) }]
      : []),
    {
      key: "team-new-project", group: "commands", icon: icon("plus"), label: tr("team.search.commands.newProject"), words: ["new", "project", "create", "add", "新建", "项目"],
      run: () => {
        openTeamPage("projects");
        requestedNewProject.set(true);
      },
    },
    ...(issue
      ? [
          { key: "copy-identifier", group: "commands", icon: icon("copy"), label: trVars("team.search.commands.copyIdentifier", { identifier: issue.identifier }), words: ["copy", "id", "identifier", "复制", issue.identifier.toLowerCase()], run: () => void copy(issue.identifier, trVars("team.search.copied", { identifier: issue.identifier })) },
          { key: "copy-issue-link", group: "commands", icon: icon("link-2"), label: tr("team.search.commands.copyLink"), words: ["copy", "link", "share", "url", "mention", "复制", "链接", issue.identifier.toLowerCase()], run: () => void copy(mentionMarkdown("issue", issue.id, issue.identifier), tr("team.search.linkCopied")) },
        ]
      : []),
    ...(issueId
      ? [
          { key: "fold-all-comments", group: "commands", icon: icon("chevrons-down-up"), label: tr("team.search.commands.foldAllComments"), words: ["fold", "collapse", "comments", "收起", "折叠", "评论"], run: () => foldAllThreads(issueId) },
          { key: "unfold-all-comments", group: "commands", icon: icon("chevrons-up-down"), label: tr("team.search.commands.unfoldAllComments"), words: ["unfold", "expand", "comments", "展开", "评论"], run: () => unfoldAllThreads(issueId) },
        ]
      : []),
    theme("light", "sun", ["bright", "浅色"]),
    theme("dark", "moon", ["night", "深色"]),
    theme("system", "monitor", ["auto", "系统"]),
  ];
}

type IssueLike = { id: string; identifier: string; title: string; status_category?: string | null; assignee_type?: string | null; assignee_id?: string | null; matched_description_snippet?: string; matched_comment_snippet?: string };

function issueRow(issue: IssueLike, group: string, disabled = false): Bare {
  const { assignee_type: type, assignee_id: by } = issue;
  const live = spaceIssues().find((other) => other.id === issue.id);
  const squad = type === "squad" ? spaceSquads().find((other) => other.id === by) : undefined;
  return {
    key: `issue-${issue.id}`, group, disabled, hint: issue.identifier, label: plainTitle(live?.title ?? issue.title),
    icon: () => <IssueStatusSvgIcon statusKey={live?.status_key} statusCategory={live?.status_category ?? issue.status_category} size={14} />,
    snippets: [
      ...(issue.matched_description_snippet ? [{ icon: "file-text" as const, text: plainTitle(issue.matched_description_snippet) }] : []),
      ...(issue.matched_comment_snippet ? [{ icon: "message-square" as const, text: plainTitle(issue.matched_comment_snippet) }] : []),
    ],
    trailing: group === "recent" ? typeNote("issue") : squad ? () => <SquadFace squad={squad} size={16} /> : type && by ? () => <ActorFace type={type} id={by} name="" size={16} /> : undefined,
    run: () => openTeamThing("issue", issue.id),
    runApart: isDesktopWindowAvailable ? () => openIssueInWindow(issue.id) : undefined,
  };
}

function projectRow(project: { id: string; title: string; status?: string; matched_snippet?: string }, group: string, disabled = false): Bare {
  return {
    key: `proj-${project.id}`, group, disabled, icon: icon("folder-kanban"), label: project.title,
    snippets: project.matched_snippet ? [{ icon: "file-text", text: project.matched_snippet }] : [],
    trailing: group === "recent" || !project.status ? typeNote("project") : note(tr(`teamProjects.status.${project.status}`, project.status)),
    run: () => openTeamThing("project", project.id),
  };
}

const employeeRow = (id: string, name: string, group: string): Bare => ({
  key: `emp-${id}`, group, label: name, icon: () => <ActorFace type="employee" id={id} name={name} size={16} />,
  trailing: group === "recent" ? typeNote("employee") : undefined,
  run: () => openTeamThing("employee", id),
});
const autopilotRow = (id: string, title: string, group: string): Bare => ({
  key: `autopilot-${id}`, group, label: title, icon: icon("zap"), trailing: group === "recent" ? typeNote("autopilot") : undefined, run: () => openTeamThing("autopilot", id),
});

/** What was open last, by its present name; what is gone is left out. */
function recentRows(): Bare[] {
  const rows = recentTeamItems(activeSpaceId()).flatMap((item): Bare[] => {
    if (item.type === "issue") return [issueRow(item, "recent")];
    if (item.type === "project") {
      const live = spaceProjects().find((project) => project.id === item.id);
      return live && !live.archived_at ? [projectRow({ id: live.id, title: live.name }, "recent")] : [];
    }
    if (item.type === "employee") {
      const live = spaceEmployees().find((employee) => employee.id === item.id);
      return live && !live.archived_at && live.status !== "archived" ? [employeeRow(live.id, live.display_name || live.name, "recent")] : [];
    }
    const live = spaceAutopilots().find((autopilot) => autopilot.id === item.id);
    return live ? [autopilotRow(live.id, live.name, "recent")] : [];
  });
  return rows.slice(0, RECENT);
}

function viewRows(query: string): Bare[] {
  const narrowed = (filters: IssueViewFilters) => () => {
    openTeamPage("issues");
    const key = `team.issues.view.${activeSpaceId()}`;
    void saveIssueViewConfigPref(key, { ...getIssueViewConfig(key), filters });
  };
  const own: Bare[] = [
    { key: "view-all_issues", group: "views", icon: icon("list-todo"), label: tr("team.search.builtinViews.all_issues"), run: () => openTeamPage("issues") },
    { key: "view-my_work", group: "views", icon: icon("circle-user"), label: tr("team.search.builtinViews.my_work"), run: () => openTeamPage("my-issues") },
    { key: "view-working", group: "views", icon: icon("bot"), label: tr("team.search.builtinViews.working"), run: narrowed({ working: true }) },
    { key: "view-subscribed", group: "views", icon: icon("bell"), label: tr("team.search.builtinViews.subscribed"), run: narrowed({ subscribed: true }) },
    {
      key: "view-snoozed", group: "views", icon: icon("alarm-clock"), label: tr("team.search.builtinViews.snoozed"),
      run: () => {
        openTeamPage("inbox");
        requestedInboxViewTab.set("snoozed");
      },
    },
  ];
  const saved = savedIssueViews().map((view): Bare => {
    const mine = view.config.scope === "my";
    return {
      key: `view-${view.id}`, group: "views", icon: icon("layers"), label: view.name, trailing: note(tr(mine ? "team.nav.myIssues" : "team.search.builtinViews.all_issues")),
      run: () => {
        openTeamPage(mine ? "my-issues" : "issues");
        requestedSavedViewId.set(view.id);
      },
    };
  });
  const all = query.length >= 2 && ["views", "视图", tr("team.search.groups.views").toLowerCase()].some((word) => word.startsWith(query));
  return [...own, ...saved]
    .map((row) => ({ row, rank: viewRank(row.label, query, all) }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, PER_GROUP)
    .map(({ row }) => row);
}

function rows({ scope, query, answer }: Asked): Bare[] {
  if (!query && scope === null) return [...commands().slice(0, 2).map((row) => ({ ...row, group: "new" })), ...recentRows()];

  const pages: Array<Bare & { words: string[] }> = [
    ...PAGES.map(({ page, icon: name, words }) => ({ key: `team-nav-${page}`, group: "pages", icon: icon(name), label: tr(`team.nav.${page === "my-issues" ? "myIssues" : page}`), words, run: () => openTeamPage(page) })),
    { key: "team-nav-templates", group: "pages", icon: icon("layout-grid"), label: tr("team.nav.templates"), words: ["templates", "market", "模板"], run: () => openTeamSpaceSettings(activeSpaceId(), "templates") },
  ];
  const named = (list: Array<Bare & { words: string[] }>) => list.filter((row) => !query || matchesRow(row.label, row.words, query));
  const places = [...named(pages), ...named(commands())];
  if (scope === "commands") return places;
  if (!query) return [];

  const fits = (name: string) => matchesRow(name, [], query);
  const people: Bare[] = [
    ...filterMembers(spaceMembers(), query).map((member): Bare => {
      const name = member.display_name || member.username;
      return { key: `member-${member.user_id}`, group: "members", label: name, icon: () => <ActorFace type="member" id={member.user_id} name={name} size={16} />, run: () => openTeamThing("member", member.user_id) };
    }),
    ...spaceEmployees()
      .filter((employee) => !employee.archived_at && employee.status !== "archived" && (fits(employee.display_name || employee.name) || fits(employee.name) || String(employee.number ?? "") === query.replace(/^#/, "")))
      .slice(0, PER_GROUP)
      .map((employee) => employeeRow(employee.id, employee.display_name || employee.name, "employees")),
    ...spaceSquads()
      .filter((squad) => !squad.archived_at && fits(squad.name))
      .slice(0, PER_GROUP)
      .map((squad): Bare => ({ key: `squad-${squad.id}`, group: "squads", label: squad.name, icon: () => <SquadFace squad={squad} size={16} />, run: () => openTeamThing("squad", squad.id) })),
  ];
  if (scope === "people") return people;

  // Until the server has answered these words, what is known here.
  const fresh = answer.query.toLowerCase() === query;
  const issues: IssueLike[] = fresh ? answer.result.issues : searchLocalIssues(spaceIssues(), query);
  const projects = fresh ? answer.result.projects : searchLocalProjects(spaceProjects(), query);
  const dropped = (hit: Parameters<typeof isDropped>[0]) => isDropped(hit, query);
  const issueRows = issues.filter((issue) => !dropped(issue)).map((issue) => issueRow(issue, "issues"));
  const droppedIssues = issues.filter(dropped).map((issue) => issueRow(issue, "cancelled"));
  if (scope === "issues") return [...issueRows, ...droppedIssues];

  return [
    ...places,
    ...viewRows(query),
    ...people,
    ...spaceGoals().filter((goal) => fits(goal.title)).slice(0, PER_GROUP).map((goal): Bare => ({ key: `goal-${goal.id}`, group: "goals", icon: icon("target"), label: goal.title, run: () => openTeamThing("goal", goal.id) })),
    ...spaceSkills().filter((skill) => fits(skill.name)).slice(0, PER_GROUP).map((skill): Bare => ({ key: `skill-${skill.id}`, group: "skills", icon: icon("book-open-text"), label: skill.name, run: () => openTeamThing("skill", skill.id) })),
    ...spaceAutopilots().filter((autopilot) => fits(autopilot.name)).slice(0, PER_GROUP).map((autopilot) => autopilotRow(autopilot.id, autopilot.name, "autopilots")),
    ...spaces()
      .filter((space) => space.id !== activeSpaceId() && (matchesRow(space.name, ["switch", "workspace", "space", "切换", "团队空间"], query) || space.slug.toLowerCase().includes(query)))
      .map((space): Bare => {
        const unread = inboxUnreadBySpace()[space.id] ?? 0;
        return {
          key: `space-${space.id}`, group: "spaces", label: space.name, icon: () => <TeamAvatarBadge kind="space" size={16} name={space.name} avatar={space.icon} />, trailing: unread > 0 ? note(String(unread)) : undefined,
          run: () => {
            appMode.set("team");
            void switchActiveSpace(space.id);
          },
        };
      }),
    ...projects.filter((project) => !dropped(project)).map((project) => projectRow(project, "projects")),
    ...issueRows,
    ...projects.filter(dropped).map((project) => projectRow(project, "cancelled")),
    ...droppedIssues,
  ];
}

const LABELS: Record<string, string> = { goals: "team.nav.goals", skills: "team.nav.skills" };

export function teamSearchRows(asked: Asked): PaletteRow[] {
  return rows(asked).map((row) => ({ ...row, groupLabel: tr(LABELS[row.group] ?? `team.search.groups.${row.group}`), groupIcon: row.group === "recent" ? "clock" : undefined }));
}
