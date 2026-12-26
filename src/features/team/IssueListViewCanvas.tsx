/**
 * [INPUT]:  Issues by group (`buildIssueGroups`), how they are shown, and what may be done here.
 * [OUTPUT]: `IssueListCanvas`: the groups, each to fold, with a row for every issue. A row dragged to another group takes its status, assignee or
 *           project; where the order is made by hand it goes between the rows it is let go at, a line shows where.
 * [POS]:    `src/features/team/`, beside the board (`IssueBoard.tsx`), whose rules of dropping it shares. Upstream: `IssueListView` in
 *           `issues/IssueViews.tsx`.
 */
import { Scroll, Text, View, effect, signal, untracked, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { activeIssueId, activeSpace, activeSpaceId } from "../../state/appStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueSummary } from "../../transport/types";
import {
  IssueChildProgress,
  IssuePrioritySvgIcon,
  IssueRowActionsMenu,
  IssueSelectCheckbox,
  IssueShowMoreButton,
  IssueStatusSvgIcon,
} from "./issueBoardStyleHelpers";
import {
  isIssueOverdue,
  LIST_GROUP_HEADER_HEIGHT,
  LIST_ROW_HEIGHT,
  type IssueGroupBucket,
  type IssueViewConfig,
} from "./issueViewsModel";
import { isPeeking, peekReserve, pointsAt } from "../../state/issuePeekStore";
import { dropIssue, groupDefaults, isOrderedByHand, type GroupDefaults } from "./IssueBoard";
import { DraggedCard, FailedRunTag, WorkingBadge } from "./IssueBoardCard";
import { CustomValues, MergeRequestChips, WakeupCue } from "./IssueCardExtras";
import { IssueContextMenu } from "./IssueContextMenu";
import { draggedIssueId } from "./issueDrop";
import { TeamAvatarBadge } from "./TeamNavBits";

export interface IssueListCanvasProps {
  groups: readonly IssueGroupBucket[];
  groupOpenState: Readonly<Record<string, boolean>>;
  onToggleGroupOpen: (groupKey: string, nextOpen: boolean) => void;
  config: IssueViewConfig;
  selectedIds: readonly string[];
  hiddenWindowCount: number;
  onShowMore: () => void;
  onOpenIssue: (issueId: string, shift: boolean) => void;
  /** Without these two nothing can be chosen, and there are no boxes for it. */
  onToggleSelect?: (issueId: string) => void;
  onSelectMany?: (ids: readonly string[], on: boolean) => void;
  onFocusCreate: (defaults: GroupDefaults) => void;
  onQuickMoveStatus?: (issue: TeamIssueSummary, targetStatusName: string) => void;
  onChangePriority?: (issue: TeamIssueSummary, priority: TeamIssueSummary["priority"]) => void;
  onTogglePin?: (issue: TeamIssueSummary) => void;
  onDeleteIssue?: (issue: TeamIssueSummary) => void;
  pinnedIssueIds?: ReadonlySet<string>;
}

export function IssueListCanvas(props: IssueListCanvasProps) {
  const tokens = () => activeTheme().tokens;
  const selectedSet = () => new Set(props.selectedIds);
  const canDrag = () => activeSpace()?.role !== "guest";
  /** Where a dragged row would go: before the one at `at`, `null` below them all. */
  const target = signal<{ group: string; at: number | null } | null>(null);
  const byHand = () => isOrderedByHand(props.config);
  const takes = (value: unknown): boolean => canDrag() && draggedIssueId(value) !== null;
  const over = (group: string, at: number | null): boolean => target()?.group === group && target()?.at === at;
  function point(group: string, at: number | null): void {
    if (!over(group, at)) target.set({ group, at });
  }
  /** The next place is told before or after this one is left. */
  function leave(group: string, at: number | null): void {
    if (over(group, at)) target.set(null);
  }
  function drop(group: IssueGroupBucket, value: unknown, at: number | null): void {
    target.set(null);
    const issue = props.groups.flatMap((other) => other.issues).find((other) => other.id === draggedIssueId(value));
    if (issue) dropIssue(issue, group, at, props.config.grouping, byHand());
  }
  const line = (group: string, at: number | null) => (
    <If when={byHand() && over(group, at)}>
      <View style={{ height: 2, marginHorizontal: SPACE["1.5"], borderRadius: 1, backgroundColor: themeColor("focus-ring", tokens().accentBg) }} />
    </If>
  );

  const nodes = new Map<string, ViewRef>();
  // The row that is previewed comes into sight.
  effect(() => {
    const id = isPeeking() ? activeIssueId() : "";
    if (!id) return;
    const timer = setTimeout(() => untracked(() => nodes.get(id)?.reveal({ vertical: "nearest" })), 0);
    return () => clearTimeout(timer);
  });

  return (
    <Scroll testID="team-issues-list" style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE["2"], paddingRight: SPACE["2"] + peekReserve(), gap: SPACE["2"] }}>
      <Each of={props.groups} key={(g) => g.key}>
        {(g) => {
          const isExpanded = () => props.groupOpenState[g().key] ?? g().issues.length > 0;
          const allSelected = () =>
            g().issues.length > 0 && g().issues.every((it) => selectedSet().has(it.id));

          return (
            <View
              testID={`team-list-group-${g().key}`}
              canDrop={takes}
              onDragOver={() => point(g().key, null)}
              onDragLeave={() => leave(g().key, null)}
              onDrop={({ value }) => drop(g(), value, null)}
              style={{ gap: 2, borderRadius: RADIUS.lg, backgroundColor: target()?.group === g().key ? themeColor("surface-hover-soft", tokens().surfaceHover) : "transparent" }}
            >
              <View
                style={{
                  height: LIST_GROUP_HEADER_HEIGHT,
                  paddingLeft: SPACE["3"],
                  paddingRight: SPACE["2"],
                  borderRadius: RADIUS.lg,
                  backgroundColor: themeColor("surface-hover-soft", tokens().surfaceElevated),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2"],
                }}
              >
                <If when={g().issues.length > 0 && Boolean(props.onSelectMany)}>
                  <Button
                    testID={`team-list-group-select-${g().key}`}
                    onPress={() => props.onSelectMany?.(g().issues.map((i) => i.id), !allSelected())}
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: RADIUS.sm,
                      borderWidth: 1,
                      borderColor: allSelected()
                        ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                        : themeColor("border-default", tokens().borderDefault),
                      backgroundColor: allSelected()
                        ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                        : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <If when={allSelected()}>
                      <Icon name="check" size={10} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
                    </If>
                  </Button>
                </If>
                <Button
                  testID={`team-list-group-toggle-${g().key}`}
                  onPress={() => props.onToggleGroupOpen(g().key, !isExpanded())}
                  style={{ flex: 1, minWidth: 0, height: LIST_GROUP_HEADER_HEIGHT, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                >
                  <Icon
                    name={isExpanded() ? "chevron-down" : "chevron-right"}
                    size={13}
                    color={themeColor("text-tertiary", tokens().textTertiary)}
                  />
                  <If when={Boolean(g().statusKey)}>
                    <IssueStatusSvgIcon statusKey={g().statusKey} statusCategory={g().statusCategory} color={g().statusColor} size={14} />
                  </If>
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {g().label}
                  </Text>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {String(g().issues.length)}
                  </Text>
                </Button>
                <Button
                  onPress={() => props.onFocusCreate(groupDefaults(g(), props.config.grouping))}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ width: 26, height: 26, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
                >
                  <Icon name="plus" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              </View>

              <If when={isExpanded()}>
                <If
                  when={g().issues.length > 0}
                  else={
                    <View style={{ paddingVertical: SPACE["4"], alignItems: "center" }}>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.issues.group.emptyGroup")}
                      </Text>
                    </View>
                  }
                >
                  <Each of={g().issues} key={(it) => it.id}>
                    {(it, at) => {
                      const pointer = pointsAt(it().id);
                      const isSel = () => selectedSet().has(it().id);
                      const isAct = () => activeIssueId() === it().id;
                      const catalog = () => getSpaceCatalog(it().space_id || activeSpaceId());
                      const assigneeLabel = () =>
                        it().assignee_id
                          ? resolveActorName(
                              it().space_id || activeSpaceId(),
                              it().assignee_type ?? "member",
                              it().assignee_id,
                              it().assignee_name,
                            )
                          : "";
                      const projectLabel = () =>
                        it().project_id ? (catalog().projects[it().project_id!]?.name ?? it().project_id!) : "";
                      const firstLabel = () => {
                        const firstId = it().label_ids?.[0];
                        return firstId ? catalog().labels[firstId] ?? null : null;
                      };
                      return (
                        <View
                          canDrop={takes}
                          onDragOver={({ y, height }) => point(g().key, at() + (y < height / 2 ? 0 : 1))}
                          onDragLeave={() => {
                            leave(g().key, at());
                            leave(g().key, at() + 1);
                          }}
                          onDrop={({ value, y, height }) => drop(g(), value, at() + (y < height / 2 ? 0 : 1))}
                        >
                        {line(g().key, at())}
                        <IssueContextMenu
                          issue={it()}
                          row={
                            <View
                              ref={(node) => void nodes.set(it().id, node)}
                              {...pointer}
                              dragValue={canDrag() ? { teamIssue: it().id } : null}
                              dragPreview={<DraggedCard issue={it()} />}
                              style={{
                                height: LIST_ROW_HEIGHT,
                                marginHorizontal: SPACE["1.5"],
                                paddingHorizontal: SPACE["2.5"],
                                borderRadius: RADIUS.lg,
                                backgroundColor:
                                  isSel() || isAct()
                                    ? themeColor("surface-chip", tokens().accentSoft)
                                    : "transparent",
                                flexDirection: "row",
                                alignItems: "center",
                                gap: SPACE["2"],
                              }}
                            >
                              <If when={Boolean(props.onToggleSelect)}>
                                <IssueSelectCheckbox
                                  issueId={it().id}
                                  checked={isSel()}
                                  onToggle={(id) => props.onToggleSelect?.(id)}
                                />
                              </If>
                              <View
                                role="button"
                                testID={`team-issue-row-${it().id}`}
                                onPress={(press) => props.onOpenIssue(it().id, press.modifiers.shift)}
                                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  height: LIST_ROW_HEIGHT,
                                  borderRadius: RADIUS.md,
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: SPACE["2"],
                                }}
                              >
                                <If when={props.config.card.priority}>
                                  <IssuePrioritySvgIcon priority={it().priority} size={14} />
                                </If>
                                <Text style={{ width: 64, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                                  {it().identifier}
                                </Text>
                                <IssueStatusSvgIcon statusKey={it().status_key} statusCategory={it().status_category} size={14} />
                                <Text
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    fontSize: FONT.sm,
                                    color: themeColor("text-primary", tokens().textPrimary),
                                    numberOfLines: 1,
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {it().title}
                                </Text>
                                <WakeupCue issue={it()} />
                                <If when={props.config.card.pullRequests}>
                                  <MergeRequestChips issue={it()} />
                                </If>
                                <CustomValues issue={it()} chosen={props.config.card_property_ids} />
                                <WorkingBadge issueId={it().id} />
                                <FailedRunTag issueId={it().id} />
                                <If when={Boolean(props.config.card.project && props.config.grouping !== "project" && projectLabel())}>
                                  <Text style={{ maxWidth: 96, fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                    {projectLabel()}
                                  </Text>
                                </If>
                                <If when={Boolean(props.config.card.labels && firstLabel())}>
                                  <View
                                    style={{
                                      paddingHorizontal: SPACE["1.5"],
                                      paddingVertical: 1,
                                      borderRadius: RADIUS.full,
                                      backgroundColor: themeColor("surface-chip", tokens().surfaceElevated),
                                    }}
                                  >
                                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                                      {firstLabel()?.name ?? ""}
                                    </Text>
                                  </View>
                                </If>
                                <If when={props.config.card.childProgress}>
                                  <IssueChildProgress progress={it().child_progress} />
                                </If>
                                <If when={Boolean(props.config.card.startDate && it().start_date)}>
                                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                                    {it().start_date ?? ""}
                                  </Text>
                                </If>
                                <If when={Boolean(props.config.card.dueDate && it().due_date)}>
                                  <Text
                                    style={{
                                      fontSize: FONT.xs,
                                      color: isIssueOverdue(it().due_date, it().status_category)
                                        ? themeColor("error-fg", tokens().destructive)
                                        : themeColor("text-tertiary", tokens().textTertiary),
                                      flexShrink: 0,
                                    }}
                                  >
                                    {it().due_date ?? ""}
                                  </Text>
                                </If>
                                <If when={Boolean(props.config.card.assignee && props.config.grouping !== "assignee" && assigneeLabel())}>
                                  <TeamAvatarBadge
                                    name={assigneeLabel()}
                                    id={it().assignee_id}
                                    kind={it().assignee_type}
                                    size="sm"
                                  />
                                </If>
                              </View>
                              <IssueRowActionsMenu
                                issue={it()}
                                pinned={props.pinnedIssueIds?.has(it().id)}
                                onOpen={(id) => props.onOpenIssue(id, false)}
                                onQuickMoveStatus={props.onQuickMoveStatus}
                                onChangePriority={props.onChangePriority}
                                onTogglePin={props.onTogglePin}
                                onDelete={props.onDeleteIssue}
                              />
                            </View>
                          }
                        />
                        <If when={at() === g().issues.length - 1}>
                          {line(g().key, at() + 1)}
                          {line(g().key, null)}
                        </If>
                        </View>
                      );
                    }}
                  </Each>
                </If>
              </If>
            </View>
          );
        }}
      </Each>

      <IssueShowMoreButton hiddenCount={props.hiddenWindowCount} onPress={props.onShowMore} />
    </Scroll>
  );
}
