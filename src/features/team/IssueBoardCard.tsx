/**
 * [INPUT]:  An issue on the board, how cards are shown, and who works on it (`runsAtIssue`).
 * [OUTPUT]: `IssueBoardCard`: its priority, number and title, dates, project and labels, whose it is and when it changed; the priority, the
 *           assignee and dates are changed right on it, a right click offers the rest. `WorkingBadge`: who is at work, one line for each on
 *           resting. If chosen also its merge requests and custom properties, and what it waits for (`IssueCardExtras.tsx`). `FailedRunTag`
 *           opens the log of the run it failed with.
 * [POS]:    `src/features/team/`, in `IssueBoard.tsx`; the list uses the badges. Upstream: `IssueCard` in `issues/IssueViews.tsx`.
 */
import { Text, View, computed, signal, type JSX, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppMenu, AppMenuItem, OptionsPicker, beatriceTooltip } from "../../components/ui";
import { AppHoverCard } from "../../components/ui/AppHoverCard";
import { isChinese, tr, trCount, trVars } from "../../i18n";
import { activeSpace, activeSpaceId } from "../../state/appStore";
import { runsAtIssue } from "../../state/spaceRuns";
import { getSpaceCatalog } from "../../team/spaceCatalog";
import { pointsAt } from "../../state/issuePeekStore";
import { blend, fade } from "../../theme/blend";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { TeamIssueRunItem, TeamIssueSummary } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { CreateDatePicker } from "./CreateIssuePickers";
import { openRunLog } from "./IssueCommentCard";
import { CustomValues, MergeRequestChips, WakeupCue, shownProperties } from "./IssueCardExtras";
import { IssueContextMenu } from "./IssueContextMenu";
import { TeamAvatarBadge } from "./TeamNavBits";
import { resolveActorWithMe } from "./issueActivityFormat";
import { IssueChildProgress, IssuePrioritySvgIcon, formatIssueCardRelativeTime } from "./issueBoardStyleHelpers";
import { PRIORITY_VALUES, priorityLabel } from "./issueFieldChoices";
import { changeListedIssue } from "./issueListActions";
import { assigneeKey, assigneeOptions, assigneePatch } from "./issuePeople";
import { descriptionPreview, isIssueOverdue, type IssueViewConfig } from "./issueViewsModel";
import { peopleAtWork } from "./IssueWorkingChip";
import { createNow, fullTime, runElapsed, shortDuration } from "./teamTime";

const orange = () => themeColor("warning-accent", paint.warning());

/** Whose an issue is, by name; empty if nobody's. */
export const assigneeName = (issue: TeamIssueSummary): string =>
  issue.assignee_id ? resolveActorWithMe({ spaceId: issue.space_id || activeSpaceId(), actorType: issue.assignee_type, actorId: issue.assignee_id, fallbackName: issue.assignee_name }).name : "";

export function WorkingBadge(props: { issueId: string }): JSX.Element {
  const runs = computed((): TeamIssueRunItem[] => {
    const { working, queued } = runsAtIssue(props.issueId);
    return [...working, ...queued];
  });
  const working = () => runsAtIssue(props.issueId).working.length > 0;
  const people = () => peopleAtWork(runs()).filter((person) => person.working === working());
  const text = () => (working() ? blend(orange(), paint.primary(), 0.75) : paint.secondary());
  return (
    <If when={runs().length > 0}>
      <AppHoverCard
        placement="bottom"
        align="end"
        openDelay={900}
        trigger={
          <View testID={`team-issue-working-${props.issueId}`} accessibilityLabel={trVars(working() ? "teamIssueViews.working.who" : "teamIssueViews.activity.queuedWho", { names: people().map((person) => person.name).join("、") })} style={{ height: 20, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: 2, paddingRight: SPACE["2"], borderRadius: RADIUS.full, backgroundColor: working() ? fade(orange(), 0.14) : paint.chip() }}>
            <Each of={people().slice(0, 3)} key={(person) => person.id}>
              {(person, at) => (
                <View style={{ marginLeft: at() > 0 ? -7 : 0 }}>
                  <TeamAvatarBadge name={person().name} id={person().id} kind="employee" size={16} />
                </View>
              )}
            </Each>
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: text() }}>{tr(working() ? "teamIssueViews.working.badge" : "teamIssueViews.activity.queued")}</Text>
          </View>
        }
      >
        <RunLines runs={runs()} working={working()} />
      </AppHoverCard>
    </If>
  );
}

/** Made when it is opened, so its clock runs only then. */
function RunLines(props: { runs: readonly TeamIssueRunItem[]; working: boolean }): JSX.Element {
  const now = createNow(1_000);
  return (
    <View style={{ minWidth: 220, gap: SPACE["1.5"] }}>
      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{trCount(props.working ? "teamIssueViews.activity.headerRuns" : "teamIssueViews.activity.headerQueued", props.runs.length)}</Text>
      <Each of={props.runs} key={(run) => run.id}>
        {(run) => {
          const busy = () => run().status === "running";
          return (
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <TeamAvatarBadge name={run().employee_name} id={run().employee_id} kind="employee" size="sm" />
              <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{run().employee_name}</Text>
              <Text style={{ fontSize: FONT.xs, color: busy() ? blend(orange(), paint.primary(), 0.75) : paint.secondary() }}>{tr(busy() ? "teamIssueViews.activity.running" : "teamIssueViews.activity.queued")}</Text>
              <If when={busy()}>
                <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{shortDuration(runElapsed(run(), now()) ?? 0)}</Text>
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

export function FailedRunTag(props: { issueId: string }): JSX.Element {
  return (
    <If when={runsAtIssue(props.issueId).failed}>
      {(run) => (
        <Button
          testID={`team-issue-failed-${props.issueId}`}
          tooltip={beatriceTooltip(trVars("teamRuns.failedBanner", { name: run().employee_name, reason: tr(`teamRuns.failure.${run().failure_reason ?? "agent_error.unknown"}`, run().failure_reason ?? tr("teamRuns.failedTag")) }))}
          onPress={() => openRunLog(run().id)}
          hoverStyle={{ opacity: 0.8 }}
          style={{ height: 20, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: 6, borderRadius: RADIUS.full, backgroundColor: themeColor("error-bg", paint.chip()) }}
        >
          <Icon name="triangle-alert" size={12} color={paint.error()} />
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.error() }}>{tr("teamRuns.failedTag")}</Text>
        </Button>
      )}
    </If>
  );
}

const shell = () => ({ gap: SPACE["1.5"], padding: SPACE["2.5"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() });
const title = () => ({ fontSize: FONT["15"], lineHeight: 21, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 3, textOverflow: "ellipsis" }) as const;

/** What follows the pointer while a card is dragged. */
export function DraggedCard(props: { issue: TeamIssueSummary }): JSX.Element {
  return (
    <View style={{ ...shell(), width: 240, opacity: 0.95 }}>
      <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{props.issue.identifier}</Text>
      <Text style={title()}>{props.issue.title}</Text>
    </View>
  );
}

export function IssueBoardCard(props: { issue: TeamIssueSummary; config: IssueViewConfig; selected: boolean; onOpen: (shift: boolean) => void; place?: (node: ViewRef) => void }): JSX.Element {
  const issue = () => props.issue;
  const shows = () => props.config.card;
  const over = signal(false);
  const picking = signal<"assignee" | "start_date" | "due_date" | null>(null);
  const mayChange = () => activeSpace()?.role !== "guest";
  const catalog = () => getSpaceCatalog(issue().space_id || activeSpaceId());
  const project = () => (shows().project && props.config.grouping !== "project" && issue().project_id ? catalog().projects[issue().project_id!]?.name : "");
  const labels = () => (shows().labels ? (issue().label_ids ?? []).flatMap((id) => catalog().labels[id] ?? []) : []);
  const preview = () => (shows().description ? descriptionPreview(issue().description) : "");
  const progress = () => shows().childProgress && (issue().child_progress?.total ?? 0) > 0;
  const failed = () => runsAtIssue(issue().id).failed !== null;
  const pointer = pointsAt(props.issue.id);
  const requests = () => shows().pullRequests && (issue().merge_requests?.length ?? 0) > 0;
  const values = () => shownProperties(issue(), props.config.card_property_ids).length > 0;
  const small = { fontSize: FONT.xs, color: paint.tertiary() };

  const dateText = (field: "start_date" | "due_date"): JSX.Element => {
    const late = () => field === "due_date" && isIssueOverdue(issue().due_date, issue().status_category);
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
        <Icon name={field === "start_date" ? "calendar-days" : "calendar"} size={12} color={late() ? paint.error() : paint.tertiary()} />
        <Text style={{ fontSize: FONT.xs, color: late() ? paint.error() : paint.tertiary() }}>{issue()[field]?.slice(0, 10) ?? ""}</Text>
      </View>
    );
  };
  const date = (field: "start_date" | "due_date"): JSX.Element => (
    <If when={shows()[field === "start_date" ? "startDate" : "dueDate"] && issue()[field]}>
      <If when={mayChange()} else={dateText(field)}>
        <CreateDatePicker
          testIDPrefix={`team-card-${field}-${issue().id}`}
          icon="calendar"
          placeholder=""
          below
          open={picking() === field}
          onOpenChange={(open) => picking.set(open ? field : null)}
          value={issue()[field]?.slice(0, 10) ?? null}
          onSelect={(iso) => void changeListedIssue(issue(), { [field]: iso })}
          trigger={
            <Button accessibilityLabel={tr(`teamIssueViews.card.${field === "start_date" ? "startDate" : "dueDate"}`)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ borderRadius: RADIUS.sm }}>
              {dateText(field)}
            </Button>
          }
        />
      </If>
    </If>
  );

  const assignee = (): JSX.Element => (
    <View style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
      <If when={assigneeName(issue())} else={<View style={{ width: 20, height: 20, flexShrink: 0, borderRadius: RADIUS.full, borderWidth: 1, borderStyle: "dashed", borderColor: paint.tertiary() }} />}>
        {(name) => <TeamAvatarBadge name={name()} id={issue().assignee_id} kind={issue().assignee_type} size="sm" />}
      </If>
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: assigneeName(issue()) ? paint.primary() : paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{assigneeName(issue()) || tr("teamIssueViews.card.unassigned")}</Text>
    </View>
  );

  return (
    <IssueContextMenu
      issue={issue()}
      row={
        <View
          testID={`team-issue-card-${issue().id}`}
          focusable
          accessibilityLabel={`${issue().identifier} ${issue().title}`}
          ref={(node) => props.place?.(node)}
          onPress={(press) => props.onOpen(press.modifiers.shift)}
          onMouseEnter={() => {
            over.set(true);
            pointer.onMouseEnter();
          }}
          onMouseLeave={() => {
            over.set(false);
            pointer.onMouseLeave();
          }}
          style={{
            ...shell(),
            ...(failed() ? { borderColor: fade(paint.error(), 0.4) } : {}),
            backgroundColor: props.selected ? themeColor("chat-input-chip-bg", paint.chip()) : over() ? blend(paint.primary(), paint.elevated(), 0.06) : paint.elevated(),
          }}
        >
          <View style={{ minHeight: 20, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <If when={shows().priority}>
              <If when={mayChange()} else={<IssuePrioritySvgIcon priority={issue().priority} size={14} />}>
                <AppMenu
                  align="start"
                  trigger={
                    <Button testID={`team-card-priority-${issue().id}`} accessibilityLabel={`${tr("teamIssues.field.priority")}: ${priorityLabel(issue().priority)}`} tooltip={beatriceTooltip(priorityLabel(issue().priority))} hoverStyle={{ backgroundColor: paint.hover() }} style={{ borderRadius: RADIUS.sm }}>
                      <IssuePrioritySvgIcon priority={issue().priority} size={14} />
                    </Button>
                  }
                >
                  <Each of={PRIORITY_VALUES} key={(priority) => priority}>
                    {(priority) => (
                      <AppMenuItem
                        testID={`team-card-priority-${issue().id}-${priority()}`}
                        picture={() => <IssuePrioritySvgIcon priority={priority()} size={14} />}
                        label={priorityLabel(priority())}
                        note={priority() === issue().priority ? "✓" : undefined}
                        onSelect={() => priority() !== issue().priority && void changeListedIssue(issue(), { priority: priority() })}
                      />
                    )}
                  </Each>
                </AppMenu>
              </If>
            </If>
            <Text style={small}>{issue().identifier}</Text>
            <View style={{ flex: 1 }} />
            <WorkingBadge issueId={issue().id} />
          </View>
          <Text style={title()}>{issue().title}</Text>
          <If when={preview()}>{(text) => <Text style={{ fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text()}</Text>}</If>
          <If when={(shows().startDate && issue().start_date) || (shows().dueDate && issue().due_date) || progress()}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
              {date("start_date")}
              {date("due_date")}
              <If when={progress()}>
                <IssueChildProgress progress={issue().child_progress} />
              </If>
            </View>
          </If>
          <If when={project() || labels().length > 0 || requests() || values()}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              <If when={project()}>
                {(name) => (
                  <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                    <Icon name="folder-kanban" size={12} color={paint.tertiary()} />
                    <Text style={{ flexShrink: 1, ...small, numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
                  </View>
                )}
              </If>
              <Each of={labels().slice(0, 2)} key={(label) => label.id}>
                {(label) => (
                  <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: 6, borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border() }}>
                    <View style={{ width: 6, height: 6, flexShrink: 0, borderRadius: 3, backgroundColor: label().color || paint.tertiary() }} />
                    <Text style={{ flexShrink: 1, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1 }}>{label().name}</Text>
                  </View>
                )}
              </Each>
              <If when={labels().length > 2}>
                <Text style={small}>{`+${labels().length - 2}`}</Text>
              </If>
              <If when={requests()}>
                <MergeRequestChips issue={issue()} />
              </If>
              <CustomValues issue={issue()} chosen={props.config.card_property_ids} />
            </View>
          </If>
          <WakeupCue issue={issue()} />
          <View style={{ minHeight: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
            <If when={shows().assignee && props.config.grouping !== "assignee"} else={<View style={{ flex: 1 }} />}>
              <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
                <If when={mayChange()} else={assignee()}>
                  <OptionsPicker
                    testID={`team-card-assignee-${issue().id}`}
                    open={picking() === "assignee"}
                    onOpenChange={(open) => picking.set(open ? "assignee" : null)}
                    align="start"
                    placement="bottom"
                    width={240}
                    options={picking() === "assignee" ? assigneeOptions() : []}
                    selected={assigneeKey(issue())}
                    onSelect={(value) => {
                      picking.set(null);
                      if (value !== assigneeKey(issue())) void changeListedIssue(issue(), assigneePatch(value));
                    }}
                    trigger={
                      <Button testID={`team-card-assignee-open-${issue().id}`} tooltip={beatriceTooltip(assigneeName(issue()) || tr("teamIssueViews.card.unassigned"))} hoverStyle={{ backgroundColor: paint.hover() }} style={{ maxWidth: "100%", paddingRight: SPACE["1"], borderRadius: RADIUS.sm }}>
                        {assignee()}
                      </Button>
                    }
                  />
                </If>
              </View>
            </If>
            <If when={failed()} else={
              <View tooltip={beatriceTooltip(trVars("teamIssueViews.card.updatedAgo", { time: fullTime(issue().updated_at) }))} style={{ flexShrink: 0 }}>
                <Text style={small}>{formatIssueCardRelativeTime(issue().updated_at, isChinese())}</Text>
              </View>
            }>
              <FailedRunTag issueId={issue().id} />
            </If>
          </View>
        </View>
      }
    />
  );
}
