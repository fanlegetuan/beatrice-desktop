/**
 * [INPUT]:  Issues by group (`buildIssueGroups`), how they are shown, and what may be done here.
 * [OUTPUT]: The board: a column for each group, each scrolling by itself. A card dragged to another column takes its status, assignee or project;
 *           where the order is made by hand it goes between the cards it is let go at. The column says who gets it, or why it will not stay there.
 *           Holding the empty parts moves the whole board sideways. As a `lane` it is as high as its cards, one of several below each other.
 * [POS]:    `src/features/team/`, in `IssuesBoardView.tsx`. The rules of dropping are in `issueDrop.ts`. Upstream: `IssueBoardView` in
 *           `issues/IssueViews.tsx`.
 */
import { Scroll, Text, View, effect, signal, untracked, type JSX, type ScrollRef, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppMenu, AppMenuItem, beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeIssueId } from "../../state/appStore";
import { isPeeking, peekReserve } from "../../state/issuePeekStore";
import { workflowHandlerFor } from "../../state/issueWriteGuard";
import { resolveActorName } from "../../team/spaceCatalog";
import { blend } from "../../theme/blend";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueSummary } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { ScrollSideButton } from "./ScrollSideButton";
import { DraggedCard, IssueBoardCard } from "./IssueBoardCard";
import { BoardFirstTaskEmpty, IssueStatusSvgIcon, mixStatusColumnBg, statusCategoryTintHex } from "./issueBoardStyleHelpers";
import { propertyIdOf } from "./issuePropertyViews";
import { draggedIssueId, resolveDrop } from "./issueDrop";
import { sortLabel } from "./issueFieldNames";
import { changeListedIssue, workflowWithout } from "./issueListActions";
import { BOARD_COLLAPSED_STRIP_WIDTH, BOARD_COL_MAX_WIDTH, BOARD_COL_MIN_WIDTH, effectiveIssueSort, type IssueGroupBucket, type IssueViewConfig } from "./issueViewsModel";

const PAGE = 50;
/** Of a lane, whose columns do not scroll. */
const LANE_PAGE = 20;
const NEAR_END = 200;
const GAP = SPACE["3"];
/** Less than this is a press. */
const PAN_FROM = 5;

/** What a new issue in a group begins with. */
export interface GroupDefaults {
  status?: string;
  projectId?: string | null;
  assignee?: { type: "member" | "employee" | "squad"; id: string } | null;
  properties?: Record<string, unknown>;
}

export interface IssueBoardProps {
  groups: readonly IssueGroupBucket[];
  config: IssueViewConfig;
  selectedIds: readonly string[];
  firstTask?: boolean;
  canCreate?: boolean;
  /** The key of the lane it is one of (`IssueSwimlanes.tsx`): cards change their status in it, nothing is sorted by hand, added or hidden, and it takes no others. */
  lane?: string;
  /** At the head of a column of a status, beside its menu. */
  columnExtra?: (status: string, hovered: () => boolean) => JSX.Element;
  onOpenIssue: (issueId: string, shift: boolean) => void;
  onHideStatus?: (statusKey: string) => void;
  onCreate?: (defaults: GroupDefaults) => void;
  onBindFirstTaskCreateRef?: (ref: ViewRef | null) => void;
}

export function groupDefaults(group: Pick<IssueGroupBucket, "key" | "statusKey">, grouping: IssueViewConfig["grouping"]): GroupDefaults {
  if (group.statusKey) return { status: group.statusKey };
  const id = group.key === "none" ? null : group.key;
  if (grouping === "project") return { projectId: id };
  const property = propertyIdOf(grouping);
  if (property !== null) return id === null ? {} : { properties: { [property]: id } };
  const at = id?.indexOf(":") ?? -1;
  return { assignee: id && at > 0 ? { type: id.slice(0, at) as "member", id: id.slice(at + 1) } : null };
}

/** Within a group the order is one's own then, and can be changed by dragging. */
export const isOrderedByHand = (config: IssueViewConfig): boolean => config.grouping === "status" && effectiveIssueSort(config).sort === "position";

/** Does what letting an issue go over a group stands for, or says why not. */
export function dropIssue(issue: TeamIssueSummary, group: IssueGroupBucket, at: number | null, grouping: IssueViewConfig["grouping"], byHand: boolean): void {
  const result = resolveDrop(issue, group, at, { grouping, byHand, refusedBy: workflowWithout });
  if (result.kind === "sorted") showToast({ title: tr("teamIssueViews.board.manualReorderHint"), tone: "info" });
  else if (result.kind === "refused") showToast({ title: trVars("teamIssueViews.workflow.dropBlocked", { status: group.label, name: result.workflow }), tone: "info" });
  else if (result.kind === "change") void changeListedIssue(issue, result.patch);
}

export function IssueBoardCanvas(props: IssueBoardProps): JSX.Element {
  /** Empty ones that were opened while such are folded. */
  const opened = signal<ReadonlySet<string>>(new Set());
  const limits = signal<Record<string, number>>({});
  /** Where the card being dragged would go: before the one at `at`, `null` below them all. */
  const target = signal<{ column: string; at: number | null; issue: TeamIssueSummary } | null>(null);
  const scroller = signal<ScrollRef | null>(null);
  const offset = signal(0);
  const width = signal(0);

  const dark = () => activeTheme().type === "dark";
  const mayChange = () => props.canCreate !== false;
  const byHand = () => !props.lane && isOrderedByHand(props.config);
  const firstKey = () => (props.firstTask ? (props.groups.find((group) => group.statusKey === "todo") ?? props.groups[0])?.key : undefined);
  const folded = (group: IssueGroupBucket): boolean => !props.lane && props.config.collapse_empty && group.key !== firstKey() && group.issues.length === 0 && !opened().has(group.key);
  const open = (key: string): void => opened.set(new Set([...opened(), key]));

  // Held to the width there is when all columns fit: long titles would push them wider.
  const contentWidth = () => Math.max(width(), GAP * 2 + peekReserve() + props.groups.reduce((sum, group, at) => sum + (folded(group) ? BOARD_COLLAPSED_STRIP_WIDTH : BOARD_COL_MIN_WIDTH) + (at > 0 ? GAP : 0), 0));
  const furthest = () => Math.max(0, contentWidth() - width());
  function scrollBy(delta: number): void {
    const x = Math.max(0, Math.min(furthest(), offset() + delta));
    offset.set(x);
    scroller()?.scrollTo({ x, animated: true });
  }

  /** Where the button went down on an empty part, and how far the board was then. */
  let held: { x: number; offset: number } | null = null;
  const panning = signal(false);
  function pan(x: number): void {
    if (!held) return;
    if (!panning()) {
      if (Math.abs(x - held.x) < PAN_FROM) return;
      panning.set(true);
    }
    const next = Math.max(0, Math.min(furthest(), held.offset + held.x - x));
    offset.set(next);
    scroller()?.scrollTo({ x: next, animated: false });
  }
  function letGo(): void {
    held = null;
    if (panning()) panning.set(false);
  }

  const nodes = new Map<string, ViewRef>();
  // The card that is previewed comes into sight, beside the panel.
  effect(() => {
    const id = isPeeking() ? activeIssueId() : "";
    if (!id) return;
    const timer = setTimeout(() => void untracked(() => bringUp(id)), 0);
    return () => clearTimeout(timer);
  });
  async function bringUp(id: string): Promise<void> {
    const card = nodes.get(id);
    card?.reveal({ vertical: "nearest", horizontal: "nearest", animated: true });
    const [place, around] = await Promise.all([card?.measure(), scroller()?.measure()]);
    if (!place || !around || peekReserve() === 0) return;
    const covered = place.pagePosition.x + place.bounds.size.width - (around.pagePosition.x + width() - peekReserve());
    if (covered > 0) scrollBy(covered);
  }

  const draggedOf = (value: unknown): TeamIssueSummary | undefined => {
    const id = draggedIssueId(value);
    return id ? props.groups.flatMap((group) => group.issues).find((issue) => issue.id === id) : undefined;
  };
  const takes = (value: unknown): boolean => mayChange() && draggedOf(value) !== undefined;
  function point(group: IssueGroupBucket, value: unknown, at: number | null): void {
    const now = target();
    if (now?.column === group.key && now.at === at) return;
    const issue = draggedOf(value);
    if (!issue) return;
    if (folded(group)) open(group.key);
    target.set({ column: group.key, at, issue });
  }
  /** The next place is told before or after this one is left. */
  function leave(group: IssueGroupBucket, at: number | null): void {
    const now = target();
    if (now?.column === group.key && now.at === at) target.set(null);
  }
  function drop(group: IssueGroupBucket, value: unknown, at: number | null): void {
    target.set(null);
    const issue = draggedOf(value);
    if (!issue) return;
    dropIssue(issue, group, at, props.config.grouping, byHand());
  }

  /** What the column says while a card is over it. */
  function notice(group: IssueGroupBucket): { text: string; refused?: boolean } | null {
    const now = target();
    if (!now || now.column !== group.key || !group.statusKey) return null;
    const { issue } = now;
    if (group.issues.some((other) => other.id === issue.id)) return byHand() || props.lane ? null : { text: orderedBy() };
    const workflow = workflowWithout(issue, group.statusKey);
    if (workflow) return { text: trVars("teamIssueViews.workflow.dropBlocked", { status: group.label, name: workflow }), refused: true };
    const next = workflowHandlerFor(issue.project_id, group.statusKey);
    if (next) return { text: trVars(next.type === "member" ? "teamIssueViews.board.dropHint" : "teamIssueViews.board.dropHintRun", { name: resolveActorName(issue.space_id, next.type, next.id) }) };
    return byHand() || props.lane ? null : { text: orderedBy() };
  }
  const orderedBy = (): string => trVars("teamIssueViews.board.orderedBy", { field: sortLabel(effectiveIssueSort(props.config).sort) });

  return (
    <View
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 0.5) width.set(bounds.size.width);
      }}
      // Cards and buttons take their presses themselves; the others arrive here.
      focusable={false}
      onPressDown={({ pagePosition }) => void (held = { x: pagePosition.x, offset: offset() })}
      // The button is asked for with every move: a release outside is never heard of.
      onMouseMove={({ pressedButton, pagePosition }) => (pressedButton === "left" ? pan(pagePosition.x) : letGo())}
      onMouseUp={letGo}
      style={{ ...(props.lane ? {} : { flex: 1, minHeight: 0 }), minWidth: 0, position: "relative", ...(panning() ? { cursor: "grabbing" as const } : {}) }}
    >
      <Scroll
        ref={(node) => scroller.set(node)}
        horizontal
        testID={props.lane ? undefined : "team-issues-board"}
        onScroll={(event) => offset.set(Math.max(0, event.offset.x))}
        style={props.lane ? {} : { flex: 1, minHeight: 0 }}
        contentStyle={{ width: "100%", minWidth: contentWidth(), ...(props.lane ? {} : { height: "100%" as const }), flexDirection: "row", alignItems: "stretch", gap: GAP, padding: GAP, paddingRight: GAP + peekReserve() }}
      >
        <Each of={props.groups} key={(group) => group.key}>{(group) => <Column group={group()} />}</Each>
      </Scroll>
      <If when={offset() > 8}>
        <ScrollSideButton testID="team-board-scroll-left-btn" left onPress={() => scrollBy(-BOARD_COL_MIN_WIDTH - GAP)} />
      </If>
      <If when={width() > 0 && peekReserve() === 0 && furthest() - offset() > 10}>
        <ScrollSideButton testID="team-board-scroll-right-btn" onPress={() => scrollBy(BOARD_COL_MIN_WIDTH + GAP)} />
      </If>
    </View>
  );

  function Column(column: { group: IssueGroupBucket }): JSX.Element {
    const group = () => column.group;
    const hovered = signal(false);
    const over = () => target()?.column === group().key;
    const limit = () => limits()[group().key] ?? (props.lane ? LANE_PAGE : PAGE);
    const more = (): void => limits.set({ ...limits(), [group().key]: limit() + PAGE });
    const cards = () => group().issues.slice(0, limit());
    const tint = () => group().statusColor || statusCategoryTintHex(group().statusCategory, group().statusKey);
    const base = () => mixStatusColumnBg(group().statusKey ? tint() : null, activeTheme().colors["surface-hover-soft"] ?? paint.elevated(), activeTheme().colors["surface"] ?? paint.elevated(), dark() ? 0.02 : 0.04);
    const header = (): JSX.Element => (
      <If when={group().statusKey} else={<If when={group().dotColor}>{(color) => <View style={{ width: 8, height: 8, flexShrink: 0, borderRadius: 4, backgroundColor: color() }} />}</If>}>
        <IssueStatusSvgIcon statusKey={group().statusKey} statusCategory={group().statusCategory} color={group().statusColor} size={14} />
      </If>
    );
    const line = (at: number | null): JSX.Element => (
      <If when={over() && byHand() && !notice(group())?.refused && target()?.at === at}>
        <View style={{ height: 2, borderRadius: 1, backgroundColor: paint.focus() }} />
      </If>
    );
    const content = (): JSX.Element => (
      <>
        <If when={group().issues.length === 0}>
          <If
            when={group().key === firstKey()}
            else={
              <View style={{ flex: 1, minHeight: 60, alignItems: "center", justifyContent: "center", paddingVertical: SPACE["6"] }}>
                <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamIssueViews.board.emptyColumn")}</Text>
              </View>
            }
          >
            <BoardFirstTaskEmpty canCreate={mayChange()} onCreate={() => props.onCreate?.(groupDefaults(group(), props.config.grouping))} onBindButtonRef={props.onBindFirstTaskCreateRef} />
          </If>
        </If>
        <Each of={cards()} key={(issue) => issue.id}>
          {(issue, at) => (
            <View
              dragValue={mayChange() ? { teamIssue: issue().id } : null}
              dragPreview={<DraggedCard issue={issue()} />}
              canDrop={takes}
              onDragOver={({ value, y, height }) => point(group(), value, at() + (y < height / 2 ? 0 : 1))}
              onDragLeave={() => {
                leave(group(), at());
                leave(group(), at() + 1);
              }}
              onDrop={({ value, y, height }) => drop(group(), value, at() + (y < height / 2 ? 0 : 1))}
              style={{ gap: SPACE["2"] }}
            >
              {line(at())}
              <IssueBoardCard issue={issue()} config={props.config} selected={props.selectedIds.includes(issue().id) || activeIssueId() === issue().id} onOpen={(shift) => props.onOpenIssue(issue().id, shift)} place={(node) => void nodes.set(issue().id, node)} />
              <If when={at() === cards().length - 1}>{line(at() + 1)}</If>
            </View>
          )}
        </Each>
        <If when={cards().length > 0}>{line(null)}</If>
        <If when={props.lane && cards().length < group().issues.length}>
          <Button testID={`team-lane-more-${group().key}`} onPress={more} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{`${tr("team.board.showMoreIssues")} (${group().issues.length - cards().length})`}</Text>
          </Button>
        </If>
      </>
    );
    return (
      <If
        when={!folded(group())}
        else={
          <View
            testID={`team-board-col-collapsed-${group().key}`}
            focusable
            role="button"
            accessibilityLabel={trVars("teamIssueViews.group.expand", { name: group().label })}
            tooltip={beatriceTooltip(trVars("teamIssueViews.group.expand", { name: group().label }))}
            onPress={() => open(group().key)}
            canDrop={takes}
            onDragOver={({ value }) => point(group(), value, null)}
            onDrop={({ value }) => drop(group(), value, null)}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ width: BOARD_COLLAPSED_STRIP_WIDTH, flexShrink: 0, alignItems: "center", gap: SPACE["2"], paddingVertical: 10, borderRadius: RADIUS.lg, borderWidth: dark() ? 1 : 0, borderColor: paint.border(), backgroundColor: themeColor("surface-hover-soft", paint.elevated()) }}
          >
            {header()}
            <Text style={{ paddingHorizontal: 2, fontSize: FONT["11"], fontWeight: WEIGHT.medium, textAlign: "center", color: paint.secondary() }}>{group().label}</Text>
            <Text style={{ fontSize: FONT["11"], color: paint.tertiary() }}>0</Text>
          </View>
        }
      >
        <View
          testID={props.lane ? `team-lane-col-${props.lane}-${group().key}` : `team-board-col-${group().key}`}
          accessibilityLabel={group().label}
          onMouseEnter={() => hovered.set(true)}
          onMouseLeave={() => hovered.set(false)}
          canDrop={takes}
          onDragOver={({ value }) => point(group(), value, null)}
          onDragLeave={() => leave(group(), null)}
          onDrop={({ value }) => drop(group(), value, null)}
          style={{
            flex: 1,
            flexBasis: 0,
            minWidth: BOARD_COL_MIN_WIDTH,
            maxWidth: BOARD_COL_MAX_WIDTH,
            minHeight: props.lane ? 72 : 0,
            overflow: "hidden",
            position: "relative",
            borderRadius: RADIUS.lg,
            borderWidth: dark() || over() ? 1 : 0,
            borderColor: paint.border(),
            backgroundColor: over() && !notice(group())?.refused ? blend(paint.primary(), base(), 0.1) : base(),
          }}
        >
          <View style={{ height: 36, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingLeft: SPACE["3"], paddingRight: 6 }}>
            {header()}
            <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{group().label}</Text>
            <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{String(group().issues.length)}</Text>
            <View style={{ flex: 1 }} />
            <If when={props.columnExtra ? group().statusKey : null}>{(status) => props.columnExtra!(status(), hovered)}</If>
            <If when={props.lane ? undefined : group().statusKey}>
              {(status) => (
                <AppMenu
                  trigger={
                    <Button testID={`team-board-col-menu-${group().key}`} accessibilityLabel={trVars("teamIssueViews.group.menu", { name: group().label })} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 24, height: 24, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}>
                      <Icon name="more-horizontal" size={14} color={paint.tertiary()} />
                    </Button>
                  }
                >
                  <AppMenuItem testID={`team-board-col-hide-${group().key}`} label={tr("teamIssueViews.group.hide")} onSelect={() => props.onHideStatus?.(status())} />
                </AppMenu>
              )}
            </If>
            <If when={mayChange() && !props.lane}>
              <Button
                testID={`team-board-col-add-${group().key}`}
                accessibilityLabel={trVars("teamIssueViews.group.add", { name: group().label })}
                tooltip={beatriceTooltip(trVars("teamIssueViews.group.add", { name: group().label }))}
                onPress={() => props.onCreate?.(groupDefaults(group(), props.config.grouping))}
                hoverStyle={{ backgroundColor: paint.hover() }}
                style={{ width: 24, height: 24, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="plus" size={14} color={paint.tertiary()} />
              </Button>
            </If>
          </View>
          <If when={notice(group())}>
            {(said) => (
              <View testID={`team-board-drop-notice-${group().key}`} style={{ position: "absolute", top: 40, left: SPACE["2"], right: SPACE["2"], zIndex: 3, pointerEvents: "none", paddingHorizontal: 10, paddingVertical: 6, borderRadius: RADIUS.md, borderWidth: 1, borderStyle: "dashed", borderColor: said().refused ? paint.error() : paint.tertiary(), backgroundColor: paint.elevated(), boxShadow: themeShadow("chipRaised") }}>
                <Text style={{ textAlign: "center", fontSize: FONT.xs, color: said().refused ? paint.error() : paint.secondary() }}>{said().text}</Text>
              </View>
            )}
          </If>
          <If when={props.lane} else={
            <Scroll
              onScroll={(event) => {
                if (limit() < group().issues.length && event.contentSize.height - event.offset.y - event.size.height < NEAR_END) more();
              }}
              style={{ flex: 1, minHeight: 0 }}
              contentStyle={{ flexGrow: 1, gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingBottom: SPACE["2"] }}
            >
              {content()}
            </Scroll>
          }>
            <View style={{ gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingBottom: SPACE["2"] }}>{content()}</View>
          </If>
        </View>
      </If>
    );
  }
}
