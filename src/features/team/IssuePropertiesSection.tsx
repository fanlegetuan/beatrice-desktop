/**
 * [INPUT]:  An issue, and what its space has for issues: statuses, people, projects, goals, labels, custom properties.
 * [OUTPUT]: `IssuePropertiesSection`: its properties, each changed on a press. Status, assignee, project, workflow and goal are always there; the
 *           others once they are set, or chosen from "add field", which then opens them. `IssuePropertyStrip`: the main ones in a line below
 *           the title, where the properties are not beside the page, with the last run at its end.
 * [POS]:    `src/features/team/`, for `IssueSidebarSections.tsx` and `IssueDetailHeaderAndEditor.tsx`. Upstream: `issues/detail/IssueProperties.tsx`,
 *           `workflows/IssueFlowCard.tsx`, `LatestRunChip` in `issues/detail/ExecutionLog.tsx`.
 */
import { Text, View, computed, linkedSignal, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppMenu, AppMenuItem, AppPopover, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, credentials, openTeamSpaceSettings, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { askUnblock } from "../../state/issueWriteGuard";
import { inIssueWindow } from "../../state/issueWindowStore";
import { inspectTeamRunAction } from "../../state/teamP2Store";
import { spaceWorkflows } from "../../state/teamSpaceSettingsStore";
import { retryIssueRunAction, spaceGoals, spaceIssues, spaceProjects } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { SpaceCustomProperty } from "../../transport/teamP1Client";
import type { TeamIssueDetail, TeamIssueRunItem, TeamIssueSummary } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import { canEditFlow, whoGets } from "./ColumnHandoff";
import { Choice, IssueTableCell } from "./IssueTableCells";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { TeamAvatarBadge } from "./TeamNavBits";
import { nameOf, statusOf, workflowName } from "./WorkflowParts";
import { runStatus } from "./employees/runModel";
import { unblockText } from "./issueActivityFormat";
import { IssuePrioritySvgIcon, IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { changeIssue } from "./issueChangeActions";
import { usedProperties } from "./issueFieldNames";
import { propertyKey, valueOfProperty } from "./issuePropertyViews";
import { lastStageOf } from "./issueStages";
import type { IssueTableColumn } from "./issueViewsModel";
import { createNow, isRunUnderWay, runElapsed, shortDuration } from "./teamTime";
import { handoffAt, projectWorkflow } from "./workflowDraft";

const NONE = "none";
const STAGES = 5;

/** The table's cells take an issue as lists have it; what they lack here none of these columns shows. */
const asRow = (issue: TeamIssueDetail): TeamIssueSummary => issue as unknown as TeamIssueSummary;

/** Which one of several is open: `turn` opens or closes one. */
function createOpening(resetKey?: () => string) {
  // Its value has to be another one: an issue that is read again leaves the menu open.
  const key = resetKey && computed(resetKey);
  const at = key
    ? linkedSignal<string | null>(() => {
        void key();
        return null;
      })
    : signal<string | null>(null);
  const turn = (key: string) => (on: boolean): void => {
    if (on) at.set(key);
    else if (at() === key) at.set(null);
  };
  return { at, turn };
}

const isSet = (value: unknown): boolean => value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);

/** As wide as the longest needs, up to a third of the page. */
function labelWidth(labels: readonly string[]): number {
  const wide = (text: string): number => [...text].reduce((sum, letter) => sum + (letter.charCodeAt(0) > 0x2e7f ? 12.5 : 6.8), 0);
  return Math.min(116, Math.max(52, Math.ceil(Math.max(...labels.map(wide))) + 2));
}

function Row(props: { testID?: string; label: string; width: number; top?: boolean; children?: JSX.Element }): JSX.Element {
  return (
    <View testID={props.testID} hoverStyle={{ backgroundColor: paint.hover() }} style={{ minHeight: 32, flexDirection: "row", alignItems: props.top ? "flex-start" : "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}>
      <Text style={{ width: props.width, flexShrink: 0, paddingTop: props.top ? 7 : 0, fontSize: FONT.xs, lineHeight: 18, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", paddingLeft: 6, paddingVertical: props.top ? 3 : 0 }}>{props.children}</View>
    </View>
  );
}

const quiet = (text: string, soft: boolean): JSX.Element => <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: soft ? paint.tertiary() : paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text}</Text>;

export function IssuePropertiesSection(props: { issue: TeamIssueDetail; runFailed: boolean }): JSX.Element {
  const issue = () => props.issue;
  const unfolded = signal(true);
  const { at: opening, turn } = createOpening(() => issue().id);
  const custom = computed(usedProperties);
  const filled = (key: string): boolean => {
    if (key === "priority") return issue().priority !== "none";
    if (key === "stage") return issue().stage != null;
    if (key === "start_date" || key === "due_date") return isSet(issue()[key]);
    return key === "labels" ? isSet(issue().label_ids) : isSet(valueOfProperty(asRow(issue()), key.slice(5)));
  };
  const keys = (): string[] => ["priority", ...(issue().parent_issue_id ? ["stage"] : []), "start_date", "due_date", "labels", ...custom().map((property) => `prop:${property.id}`)];
  /** Those that were shown since this issue was opened: one that is emptied stays where it is. */
  let prevShown: { id: string; keys: ReadonlySet<string> } = { id: "", keys: new Set() };
  const shown = linkedSignal<{ id: string; keys: ReadonlySet<string> }>(() => {
    const { id } = issue();
    const now = keys().filter(filled);
    if (prevShown.id !== id) {
      prevShown = { id, keys: new Set(now) };
    } else if (now.some((key) => !prevShown.keys.has(key))) {
      prevShown = { id, keys: new Set([...prevShown.keys, ...now]) };
    }
    return prevShown;
  });
  const kept = (key: string): boolean => shown().id === issue().id && shown().keys.has(key);
  const visible = (key: string): boolean => keys().includes(key) && (kept(key) || filled(key));

  const nameOfKey = (key: string): string =>
    key.startsWith("prop:") ? (custom().find((property) => `prop:${property.id}` === key)?.name ?? "") : tr(`teamIssues.field.${{ start_date: "startDate", due_date: "dueDate" }[key] ?? key}`);
  const labels = (): string[] => [
    ...["status", "assignee", "project"].map((key) => tr(`teamIssues.field.${key}`)),
    tr("teamWorkflows.project.label"),
    tr("team.issues.goalLabel"),
    ...keys().filter(visible).map(nameOfKey),
  ];
  const width = computed(() => labelWidth(labels()));
  const cell = (column: IssueTableColumn, key: string = column): JSX.Element => <IssueTableCell onPage issue={asRow(issue())} column={column} open={opening() === key} onOpenChange={turn(key)} />;
  const row = (key: string, column: IssueTableColumn): JSX.Element => (
    <If when={visible(key)}>
      <Row testID={`team-issue-row-${key}`} label={nameOfKey(key)} width={width()} top={key === "labels"}>
        {cell(column, key)}
      </Row>
    </If>
  );
  const icons: Record<string, IconName> = { stage: "milestone", start_date: "calendar-clock", due_date: "calendar-days", labels: "tag" };
  const addable = (): string[] => keys().filter((key) => !visible(key));
  function add(key: string): void {
    const { id } = issue();
    prevShown = { id, keys: new Set([...shown().keys, key]) };
    shown.set(prevShown);
    // Once the menu has gone and the row is there.
    setTimeout(() => untracked(issue).id === id && opening.set(key), 60);
  }

  const goal = () => spaceGoals().find((one) => one.id === issue().goal_id);
  const stages = () => Math.max(STAGES, (lastStageOf(spaceIssues().filter((one) => one.parent_issue_id === issue().parent_issue_id)) ?? 0) + 1);
  async function editUnblock(): Promise<void> {
    const answer = await askUnblock(issue());
    if (answer) await changeIssue(issue().id, { unblock: answer.unblock, ...(issue().revision === undefined ? {} : { expected_revision: issue().revision }) });
  }

  return (
    <View testID="team-issue-properties-section">
      <SidebarSectionHeader testID="team-issue-section-hdr-properties" title={tr("team.detail.properties")} expanded={unfolded()} onToggle={() => unfolded.set(!unfolded())} />
      <If when={unfolded()}>
        <View style={{ gap: 2 }}>
          <Row label={tr("teamIssues.field.status")} width={width()}>
            {cell("status")}
            <If when={props.runFailed}>
              <View testID="team-issue-run-failed-tag" style={{ flexShrink: 0, marginLeft: SPACE["1"], paddingHorizontal: 6, borderRadius: RADIUS.sm, backgroundColor: themeColor("error-bg", paint.chip()) }}>
                <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: paint.error() }}>{tr("teamRuns.failedTag")}</Text>
              </View>
            </If>
          </Row>
          <If when={issue().status_key === "blocked"}>
            <Row label={tr("teamIssues.field.waitingOn")} width={width()}>
              <Button testID="team-issue-waiting-on" onPress={() => void editUnblock()} hoverStyle={{ backgroundColor: paint.hover() }} style={{ maxWidth: "100%", minHeight: 26, justifyContent: "center", marginLeft: -6, paddingHorizontal: 6, borderRadius: RADIUS.md }}>
                {quiet(unblockText(issue().unblock) || tr("teamIssues.blocked.notSet"), !issue().unblock)}
              </Button>
            </Row>
          </If>
          <Row label={tr("teamIssues.field.assignee")} width={width()}>
            {cell("assignee")}
          </Row>
          <Row label={tr("teamIssues.field.project")} width={width()}>
            {cell("project")}
          </Row>
          <WorkflowRow issue={issue()} width={width()} />
          <Row label={tr("team.issues.goalLabel")} width={width()}>
            <Choice
              issue={asRow(issue())}
              open={opening() === "goal"}
              onOpenChange={turn("goal")}
              testID="team-issue-goal-select"
              label={tr("team.issues.goalLabel")}
              options={() => [{ value: NONE, label: tr("team.issues.noGoal") }, ...spaceGoals().map((one) => ({ value: one.id, label: one.title }))]}
              selected={issue().goal_id ?? NONE}
              onChoose={(value) => void changeIssue(issue().id, { goal_id: value === NONE ? null : value })}
            >
              <Icon name="target" size={14} color={paint.tertiary()} />
              {quiet(issue().goal_id ? (goal()?.title ?? issue().goal_id!) : tr("team.issues.noGoal"), !issue().goal_id)}
            </Choice>
          </Row>
          {row("priority", "priority")}
          <If when={visible("stage")}>
            <Row testID="team-issue-row-stage" label={tr("teamIssues.field.stage")} width={width()}>
              <Choice
                issue={asRow(issue())}
                open={opening() === "stage"}
                onOpenChange={turn("stage")}
                testID="team-issue-prop-stage"
                label={tr("teamIssues.field.stage")}
                options={() => [{ value: NONE, label: tr("team.issues.stage.none") }, ...Array.from({ length: stages() }, (_, n) => ({ value: String(n + 1), label: trVars("team.issues.stage.label", { n: n + 1 }) }))]}
                selected={issue().stage ? String(issue().stage) : NONE}
                onChoose={(value) => void changeIssue(issue().id, { stage: value === NONE ? null : Number(value) })}
              >
                {quiet(issue().stage ? trVars("team.issues.stage.label", { n: issue().stage! }) : tr("team.issues.stage.none"), !issue().stage)}
              </Choice>
            </Row>
          </If>
          {row("start_date", "start_date")}
          {row("due_date", "due_date")}
          {row("labels", "labels")}
          <Each of={custom()} key={(property: SpaceCustomProperty) => property.id}>{(property) => row(`prop:${property().id}`, propertyKey(property().id))}</Each>
          <If when={addable().length > 0}>
            <AppMenu
              testID="team-issue-add-field-menu"
              align="start"
              popupStyle={{ minWidth: 176 }}
              trigger={
                <Button testID="team-issue-add-field-btn" hoverStyle={{ backgroundColor: paint.hover() }} style={{ alignSelf: "flex-start", height: 28, marginTop: SPACE["1"], marginLeft: SPACE["2"], paddingHorizontal: 6, borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Icon name="plus" size={12} color={paint.secondary()} />
                  <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamIssues.detail.addField")}</Text>
                </Button>
              }
            >
              <Each of={addable()} key={(key) => key}>
                {(key) => (
                  <AppMenuItem
                    testID={`team-issue-add-field-${key()}`}
                    label={nameOfKey(key())}
                    {...(key() === "priority" ? { picture: () => <IssuePrioritySvgIcon priority="medium" size={14} /> } : { icon: icons[key()] ?? "sliders-horizontal" })}
                    onSelect={() => add(key())}
                  />
                )}
              </Each>
            </AppMenu>
          </If>
        </View>
      </If>
    </View>
  );
}

/** The steps of the workflow of its project, where it stands and who gets it at each. It is changed in the settings. */
function WorkflowRow(props: { issue: TeamIssueDetail; width: number }): JSX.Element {
  const open = signal(false);
  const flow = () => {
    const project = spaceProjects().find((one) => one.id === props.issue.project_id);
    const workflow = project && projectWorkflow(spaceWorkflows(), project);
    return project && workflow ? { project, workflow } : null;
  };
  const manages = () => !inIssueWindow() && Boolean(flow() && canEditFlow(flow()!.workflow));
  return (
    <If when={flow()}>
      {(now) => (
        <Row testID="team-issue-workflow-row" label={tr("teamWorkflows.project.label")} width={props.width}>
          <AppPopover
            open={open()}
            onOpenChange={({ open: next }) => open.set(next)}
            placement="bottom"
            align="start"
            popupStyle={{ width: 288, padding: SPACE["3"] }}
            trigger={
              <Button testID="team-issue-workflow-trigger" hoverStyle={{ backgroundColor: paint.hover() }} style={{ alignSelf: "flex-start", maxWidth: "100%", height: 26, flexDirection: "row", alignItems: "center", gap: 6, marginLeft: -6, paddingHorizontal: 6, borderRadius: RADIUS.md, backgroundColor: open() ? paint.hover() : "transparent" }}>
                <Icon name="workflow" size={14} color={paint.tertiary()} />
                {quiet(workflowName(now().workflow), false)}
              </Button>
            }
          >
            <View testID="team-issue-workflow-popover" style={{ gap: 2 }}>
              <Text style={{ marginBottom: SPACE["1.5"], fontSize: FONT.xs, lineHeight: 18, color: paint.tertiary() }}>{trVars("teamWorkflows.detail.cardTitle", { workflow: workflowName(now().workflow), project: now().project.name })}</Text>
              <Each of={now().workflow.steps} key={(step) => step.status_key}>
                {(step) => {
                  const here = () => step().status_key === props.issue.status_key;
                  const next = () => whoGets(now(), handoffAt(now().workflow, step().status_key));
                  return (
                    <View style={{ minHeight: 30, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, backgroundColor: here() ? paint.hover() : "transparent" }}>
                      <IssueStatusSvgIcon statusKey={step().status_key} statusCategory={statusOf(step().status_key)?.category} color={statusOf(step().status_key)?.color} size={14} />
                      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: here() ? WEIGHT.medium : WEIGHT.normal, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(step().status_key)}</Text>
                      <If when={next()}>
                        {(who) => (
                          <View style={{ maxWidth: 130, flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                            <If when={who().name}>
                              <TeamAvatarBadge name={who().name} kind={who().type} size={16} />
                            </If>
                            {quiet(who().label, true)}
                          </View>
                        )}
                      </If>
                    </View>
                  );
                }}
              </Each>
              <If when={manages()}>
                <Button
                  testID="team-issue-workflow-manage-btn"
                  onPress={() => {
                    open.set(false);
                    openTeamSpaceSettings(props.issue.space_id, "workflows");
                  }}
                  hoverStyle={{ backgroundColor: paint.hover() }}
                  style={{ height: 32, marginTop: SPACE["1.5"], flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderTopWidth: 1, borderColor: paint.border() }}
                >
                  <Icon name="settings" size={13} color={paint.secondary()} />
                  <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamWorkflows.project.manage")}</Text>
                </Button>
              </If>
            </View>
          </AppPopover>
        </Row>
      )}
    </If>
  );
}

/** `full`: there are no properties beside it at all, so it has more of them. */
export function IssuePropertyStrip(props: { issue: TeamIssueDetail; runs: readonly TeamIssueRunItem[]; full?: boolean }): JSX.Element {
  const { at: opening, turn } = createOpening();
  const cell = (column: IssueTableColumn): JSX.Element => (
    <View style={{ maxWidth: 200, minWidth: 0, paddingLeft: 6 }}>
      <IssueTableCell onPage issue={asRow(props.issue)} column={column} open={opening() === column} onOpenChange={turn(column)} />
    </View>
  );
  return (
    <View testID="team-issue-property-strip" accessibilityLabel={tr("team.detail.properties")} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1"] }}>
      {cell("status")}
      {cell("priority")}
      {cell("assignee")}
      <If when={props.full}>
        {cell("project")}
        <If when={props.issue.start_date}>{cell("start_date")}</If>
        <If when={props.issue.due_date}>{cell("due_date")}</If>
        <If when={isSet(props.issue.label_ids)}>{cell("labels")}</If>
      </If>
      <View style={{ flex: 1 }} />
      <LatestRun issueId={props.issue.id} runs={props.runs} />
    </View>
  );
}

/** One under way before those that are over. */
function LatestRun(props: { issueId: string; runs: readonly TeamIssueRunItem[] }): JSX.Element {
  const newest = (runs: readonly TeamIssueRunItem[]) => [...runs].sort((a, b) => (Date.parse(b.started_at) || 0) - (Date.parse(a.started_at) || 0))[0];
  const run = () => newest(props.runs.filter(isRunUnderWay)) ?? newest(props.runs);
  const failed = () => run()?.status === "failed";
  const now = createNow(1_000, () => run()?.status === "running");
  const busy = signal(false);
  const text = (): string => {
    const one = run()!;
    if (failed()) return tr("teamRuns.failedTag");
    const took = runElapsed(one, now());
    return [runStatus(one.status), took !== null && shortDuration(took), tr("teamRuns.transcript")].filter(Boolean).join(" · ");
  };
  const color = () => (failed() ? paint.error() : paint.secondary());
  const session = () => ({ mode: connectionMode(), creds: credentials(), refreshToken: refreshCurrentCredentials });
  function show(): void {
    const { mode, creds, refreshToken } = session();
    inspectTeamRunAction(mode, creds, { kind: "open", runId: run()!.id }, refreshToken).catch((err) => showToast({ title: messageOf(err), tone: "error" }));
  }
  async function retry(): Promise<void> {
    if (busy()) return;
    busy.set(true);
    try {
      await retryIssueRunAction({ ...session(), issueId: props.issueId, runId: run()!.id, fresh: false });
    } catch (err) {
      reportSilentError("team.issue.retryRun", err);
      showToast({ title: messageOf(err) || tr("teamRuns.retryFailed"), tone: "error" });
    } finally {
      busy.set(false);
    }
  }
  return (
    <If when={run()}>
      <View testID="team-issue-latest-run" style={{ height: 24, flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: SPACE["1"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: failed() ? "transparent" : paint.border(), backgroundColor: failed() ? themeColor("error-bg", paint.chip()) : "transparent" }}>
        <Button testID="team-issue-latest-run-open" onPress={show} style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["1"] }}>
          <If when={failed()}>
            <Icon name="circle-alert" size={14} color={paint.error()} />
          </If>
          <If when={run()?.status === "completed"}>
            <Icon name="check" size={14} color={paint.success()} />
          </If>
          <If when={run()?.status === "running"}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: themeColor("warning-accent", paint.warning()) }} />
          </If>
          <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: color(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text()}</Text>
        </Button>
        <If when={failed()}>
          <Button testID="team-issue-latest-run-retry" disabled={busy()} onPress={() => void retry()} style={{ flexShrink: 0, paddingHorizontal: SPACE["1"], opacity: busy() ? 0.6 : 1 }}>
            <Text style={{ fontSize: FONT.xs, color: color() }}>{`· ${tr("teamRuns.retry")}`}</Text>
          </Button>
        </If>
      </View>
    </If>
  );
}
