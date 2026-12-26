/**
 * [INPUT]:  The runs of an issue, and on demand those of its sub-issues.
 * [OUTPUT]: Who is at work now, with the time running; what all runs have used, a bar for each, and the last ones that ended. Resting on a run
 *           shows what can be done with it: its log, the workspace, stopping it, trying again. The sum, the bars and "N more" open the history of all.
 * [POS]:    `src/features/team/`, a part of `IssueSidebarSections.tsx`. Upstream: `issues/detail/ExecutionLog.tsx`, `RunCostBars.tsx`.
 */
import { Text, View, computed, effect, signal, untracked, type Accessor, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeTeamNav, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { openRunWorkspace } from "../../state/employeePageStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { cancelIssueRunAction, retryIssueRunAction, runsByIssue, spaceEmployees, spaceIssues } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import { fetchIssueRuns } from "../../transport/team/issuesApi";
import type { TeamIssueDetail, TeamIssueRunItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { Checkbox, paint } from "../settings/SettingsKit";
import { openRunLog } from "./IssueCommentCard";
import { RunCostBars, aboutListedRun as about, latestFirst, runStatusText as statusOf, spentIn as spent } from "./RunCostBars";
import { RunHistoryDialog } from "./RunHistoryDialog";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { TeamAvatarBadge } from "./TeamNavBits";
import { formatShortDateTime } from "./issueActivityFormat";
import { formatRunCostShort, formatRunTokensShort } from "./runHistoryModel";
import { createNow, isRunUnderWay, runElapsed, shortDuration } from "./teamTime";

/** Of the ended ones; the others behind "N more". */
const LATEST = 3;

const trigger = (run: TeamIssueRunItem): string => (run.trigger_source ? tr(`teamRuns.trigger.${run.trigger_source}`, run.trigger_source) : "");

export function IssueExecutionLogSection(props: { issue: TeamIssueDetail }): JSX.Element {
  const open = signal(true);
  const history = signal(false);
  const withChildren = signal(false);
  const historyWithChildren = signal(false);
  /** With those of the sub-issues; `null` until they are there. */
  const family = signal<TeamIssueRunItem[] | null>(null);
  const familyFailed = signal(false);
  const issueId = computed(() => props.issue.id);
  const own = computed(() => runsByIssue()[issueId()] ?? []);
  const children = computed(() => spaceIssues().filter((entry) => entry.parent_issue_id === issueId()));
  const wantsFamily = computed(() => children().length > 0 && (withChildren() || (history() && historyWithChildren())));
  let asked = 0;

  async function loadFamily(): Promise<void> {
    const turn = ++asked;
    const [id, creds] = [issueId(), credentials()];
    familyFailed.set(false);
    try {
      const found = connectionMode() === "real" && creds ? await fetchIssueRuns(creds, id, refreshCurrentCredentials, true) : demoFamily();
      if (turn === asked) family.set(found);
    } catch (err) {
      reportSilentError("team.issueRuns.children", err);
      if (turn === asked) familyFailed.set(true);
    }
  }
  const demoFamily = (): TeamIssueRunItem[] => [
    ...own(),
    ...children().flatMap((child) => (runsByIssue()[child.id] ?? []).map((run) => ({ ...run, source_issue: { id: child.id, title: child.title, identifier: child.identifier } }))),
  ];
  let shownIssue = untracked(issueId);
  effect(() => {
    if (issueId() === shownIssue) return;
    shownIssue = issueId();
    asked += 1;
    family.set(null);
    familyFailed.set(false);
    withChildren.set(false);
    history.set(false);
  });
  // Again whenever a run of this issue has changed.
  effect(() => {
    void own();
    if (wantsFamily()) untracked(() => void loadFamily());
  });

  const together = () => withChildren() && children().length > 0;
  const runs = computed(() => (together() ? (family() ?? []) : own()));
  const waiting = () => family() === null && !familyFailed();
  function openHistory(): void {
    historyWithChildren.set(together());
    history.set(true);
  }
  const active = computed(() => runs().filter(isRunUnderWay).sort(latestFirst));
  const ended = computed(() => runs().filter((run) => !isRunUnderWay(run)).sort(latestFirst));
  const now = createNow(1_000, () => active().length > 0);
  const total = (of: (run: TeamIssueRunItem) => number | undefined): number => runs().reduce((sum, run) => sum + (of(run) ?? 0), 0);
  const summary = () => [trVars("teamRuns.summaryRuns", { count: runs().length }), total(spent) > 0 ? formatRunTokensShort(total(spent)) : ""].filter(Boolean).join(" · ");
  const info = () => themeColor("info-700", paint.focus());
  const stat = (label: string, value: () => string): JSX.Element => (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={{ fontSize: FONT["10"], color: paint.tertiary(), numberOfLines: 1 }}>{label}</Text>
      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1 }}>{value()}</Text>
    </View>
  );
  return (
    <View testID="team-issue-runs-panel">
      <SidebarSectionHeader
        testID="team-issue-section-hdr-execution"
        title={tr("teamRuns.title")}
        expanded={open()}
        onToggle={() => open.set(!open())}
        mark={
          <If when={active().length > 0}>
            <View accessibilityLabel={trVars("teamRuns.summaryActive", { count: active().length })} style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <View style={{ width: 6, height: 6, borderRadius: RADIUS.full, backgroundColor: info() }} />
              <Text style={{ fontSize: FONT.xs, color: info() }}>{String(active().length)}</Text>
            </View>
          </If>
        }
        trailing={
          <Button testID="team-issue-runs-summary" accessibilityLabel={`${summary()} · ${tr("teamRuns.usageTotalTooltip")}`} tooltip={beatriceTooltip(tr("teamRuns.usageTotalTooltip"))} onPress={openHistory} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flexShrink: 0, paddingHorizontal: SPACE["1"], paddingVertical: 2, borderRadius: RADIUS.sm }}>
            <Text style={{ fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1 }}>{summary()}</Text>
          </Button>
        }
      />
      <If when={open()}>
        <View style={{ paddingLeft: SPACE["2"] }}>
          <If when={children().length > 0}>
            <View style={{ marginLeft: -SPACE["1"] }}>
              <Checkbox inline testID="team-issue-runs-children" label={tr("teamRuns.includeChildren")} checked={withChildren()} onChange={(on) => withChildren.set(on)} />
            </View>
            <If when={together() && waiting()}>
              <Spinner size={14} color={paint.secondary()} />
            </If>
            <If when={together() && familyFailed()}>
              <Button testID="team-issue-runs-children-retry" onPress={() => void loadFamily()} style={{ alignSelf: "flex-start" }}>
                <Text style={{ fontSize: FONT.xs, color: paint.error(), textDecorationLine: "underline" }}>{tr("teamRuns.scopeRetry")}</Text>
              </Button>
            </If>
          </If>
          <Each of={active()} key={(run) => run.id}>{(run) => <RunRow issueId={run().issue_id || issueId()} run={run()} now={now} onChanged={() => void (wantsFamily() && loadFamily())} />}</Each>
          <If when={active().length > 0 && ended().length > 0}>
            <View style={{ height: 1, marginVertical: SPACE["1"], backgroundColor: paint.border() }} />
          </If>
          <If when={ended().length > 0}>
            <View testID="team-issue-runs-kpis" style={{ flexDirection: "row", gap: SPACE["2"], paddingVertical: SPACE["1"] }}>
              {stat(tr("teamRuns.statTokens"), () => formatRunTokensShort(total(spent)))}
              {stat(tr("teamRuns.statSpent"), () => formatRunCostShort(total((run) => run.cost_usd)))}
              {stat(tr("teamRuns.statAgentTime"), () => (total((run) => run.duration_ms) > 0 ? shortDuration(total((run) => run.duration_ms)) : "—"))}
            </View>
            <RunCostBars runs={runs()} onOpen={openHistory} />
            <Text style={{ marginTop: SPACE["2"], fontSize: FONT["10"], color: paint.tertiary() }}>{tr("teamRuns.latest")}</Text>
            <Each of={ended().slice(0, LATEST)} key={(run) => run.id}>{(run) => <RunRow issueId={run().issue_id || issueId()} run={run()} now={now} onChanged={() => void (wantsFamily() && loadFamily())} compact />}</Each>
            <If when={ended().length > LATEST}>
              <Button testID="team-issue-runs-more" onPress={openHistory} hoverStyle={{ backgroundColor: paint.hover() }} style={{ alignSelf: "flex-start", marginTop: SPACE["1"], paddingHorizontal: SPACE["1"], paddingVertical: 2, borderRadius: RADIUS.sm }}>
                <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{`${tr("teamRuns.openTimeline")} · ${trVars("teamRuns.moreRuns", { count: ended().length - LATEST })}`}</Text>
              </Button>
            </If>
          </If>
        </View>
      </If>
      <If when={history()}>
        <RunHistoryDialog
          runs={historyWithChildren() ? (family() ?? []) : own()}
          subject={`${props.issue.identifier} ${props.issue.title}`}
          scope={
            children().length > 0
              ? { withChildren: historyWithChildren(), state: !historyWithChildren() || family() ? "ready" : familyFailed() ? "failed" : "loading", onChange: (on) => historyWithChildren.set(on), onRetry: () => void loadFamily() }
              : null
          }
          onClose={() => history.set(false)}
        />
      </If>
    </View>
  );
}

/** `compact`: an ended one in one line. */
function RunRow(props: { issueId: string; run: TeamIssueRunItem; now: Accessor<number>; compact?: boolean; onChanged: () => void }): JSX.Element {
  const over = signal(false);
  const busy = signal(false);
  const id = props.run.id;
  const active = () => isRunUnderWay(props.run);
  const failed = () => props.run.status === "failed";
  const mayOpen = () => spaceEmployees().some((employee) => employee.id === props.run.employee_id && employee.can_manage === true);
  async function act(work: () => Promise<unknown>): Promise<void> {
    if (busy()) return;
    busy.set(true);
    try {
      await work();
      props.onChanged();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }
  const place = () => ({ mode: connectionMode(), creds: credentials(), issueId: props.issueId, runId: id, refreshToken: refreshCurrentCredentials });
  const tool = (what: string, icon: "scroll-text" | "folder-open" | "square" | "rotate-ccw", label: string, onPress: () => void): JSX.Element => (
    <Button testID={`team-issue-run-${what}-${id}`} accessibilityLabel={label} tooltip={beatriceTooltip(label)} disabled={busy()} onPress={onPress} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 20, height: 20, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}>
      <Icon name={icon} size={14} color={paint.secondary()} />
    </Button>
  );
  return (
    <View testID={`team-issue-run-${id}`} tooltip={props.compact ? beatriceTooltip([formatShortDateTime(props.run.completed_at ?? props.run.started_at), about(props.run)].join(" · ")) : undefined} onMouseEnter={() => over.set(true)} onMouseLeave={() => over.set(false)} style={{ paddingVertical: props.compact ? SPACE["1"] : SPACE["1.5"] }}>
      <View style={{ minHeight: 20, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <TeamAvatarBadge name={props.run.employee_name} id={props.run.employee_id} kind="employee" size={18} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
          <Text style={{ fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.run.employee_name}</Text>
          {trigger(props.run) ? ` · ${trigger(props.run)}` : ""}
        </Text>
        <View style={{ position: "relative", minWidth: 64, height: 20, flexShrink: 0, justifyContent: "center", alignItems: "flex-end" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], opacity: over() ? 0 : 1 }}>
            <If when={props.run.status === "running"} else={<Icon name={failed() ? "circle-alert" : props.run.status === "completed" ? "check" : props.run.status === "cancelled" ? "ban" : "clock"} size={14} color={failed() ? paint.error() : props.run.status === "completed" ? themeColor("card-status-done", paint.success()) : paint.secondary()} />}>
              <Spinner size={14} color={themeColor("warning-accent", paint.warning())} />
            </If>
            <Text style={{ fontSize: FONT.xs, color: active() ? paint.primary() : paint.secondary() }}>{active() ? shortDuration(runElapsed(props.run, props.now()) ?? 0) : formatRunTokensShort(spent(props.run))}</Text>
          </View>
          <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "center", gap: 2, opacity: over() ? 1 : 0 }}>
            {tool("transcript", "scroll-text", tr("teamRuns.transcript"), () => openRunLog(id))}
            <If when={mayOpen()}>
              {tool("workspace", "folder-open", tr("teamRuns.openWorkspace"), () => {
                openRunWorkspace(props.run.employee_id!, id);
                activeTeamNav.set("employees");
              })}
            </If>
            <If when={active()}>{tool("cancel", "square", tr("teamRuns.stop"), () => void act(() => cancelIssueRunAction(place())))}</If>
            <If when={failed() || props.run.status === "cancelled"}>{tool("retry", "rotate-ccw", tr("teamRuns.retry"), () => void act(() => retryIssueRunAction({ ...place(), fresh: false })))}</If>
          </View>
        </View>
      </View>
      <If when={!props.compact}>
        <Text style={{ paddingLeft: SPACE["6"] + 2, fontSize: FONT["11"], color: paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{[statusOf(props.run), props.run.model?.split("/").at(-1)?.replace(/-\d{8}$/, "")].filter(Boolean).join(" · ")}</Text>
      </If>
    </View>
  );
}
