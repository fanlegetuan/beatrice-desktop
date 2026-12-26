/**
 * [INPUT]:  Issues that passed the filters, by what they are put into lanes (assignee, project or parent) and in which order those stand.
 * [OUTPUT]: `IssueSwimlaneCanvas`: a board of statuses for each lane. A card dragged to another column of its lane takes that status; a lane is
 *           dragged by its head, those without a value stay last; a press on the head folds it.
 * [POS]:    `src/features/team/`, in `IssueViewBody.tsx`. Upstream: `issue-views/IssueSwimlaneView.tsx`.
 */
import { Scroll, Text, View, computed, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamIssueSummary, TeamStatusEntry } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { IssueBoardCanvas } from "./IssueBoard";
import { TeamAvatarBadge } from "./TeamNavBits";
import { buildIssueGroups, buildSwimlanes, mergeLaneOrder, type IssueViewConfig } from "./issueViewsModel";

/** So many lanes, and with each press of the button below them or on coming near it. */
const PAGE = 20;
const NEAR_END = 300;

const draggedLane = (value: unknown): string | null => {
  const key = (value as { teamLane?: unknown } | null)?.teamLane;
  return typeof key === "string" ? key : null;
};

export function IssueSwimlaneCanvas(props: {
  issues: readonly TeamIssueSummary[];
  /** Before the filters: a parent may be hidden. */
  allIssues: readonly TeamIssueSummary[];
  /** The columns of each lane. */
  statuses: readonly TeamStatusEntry[];
  config: IssueViewConfig;
  mayChange: boolean;
  onPatchConfig: (patch: Partial<IssueViewConfig>) => void;
  onOpenIssue: (issueId: string, shift: boolean) => void;
}): JSX.Element {
  const folded = signal<ReadonlySet<string>>(new Set());
  const limit = signal(PAGE);
  /** Over which lane another one is. */
  const target = signal<{ over: string; from: string } | null>(null);

  const by = () => props.config.swimlane;
  const order = () => props.config.swimlane_order?.[by()] ?? [];
  const lanes = computed(() => buildSwimlanes(props.issues, by(), order()));
  const movable = computed(() => lanes().flatMap((lane) => (lane.key === "none" ? [] : [lane.key])));
  const catalog = () => getSpaceCatalog(resolveActiveSpaceId());

  const nameOf = (key: string): string => {
    if (key === "none") return tr(`team.issues.swimlane.${by() === "assignee" ? "noneAssignee" : by() === "project" ? "noneProject" : "noneParent"}`);
    if (by() === "assignee") {
      const [type, ...rest] = key.split(":");
      return resolveActorName(resolveActiveSpaceId(), type as "member", rest.join(":"), key);
    }
    if (by() === "project") return catalog().projects[key]?.name ?? key;
    const parent = props.allIssues.find((issue) => issue.id === key);
    return parent ? `${parent.identifier} ${parent.title}` : tr("team.issues.swimlane.parentUnknown");
  };
  /** The columns are statuses, whatever the board itself is grouped by. */
  const config = computed((): IssueViewConfig => ({ ...props.config, grouping: "status" }));
  const columnsOf = (issues: readonly TeamIssueSummary[]) =>
    buildIssueGroups(issues, "status", {
      statuses: spaceStatuses(),
      columns: props.statuses,
      projectTitle: (id) => catalog().projects[id]?.name ?? id,
      actorName: (issue) => issue.assignee_name,
      labels: { noAssignee: "", noProject: "" },
      hiddenStatuses: props.config.hidden_statuses,
      explicitStatusFilter: props.config.filters.status,
    });

  function flip(key: string): void {
    const next = new Set(folded());
    if (!next.delete(key)) next.add(key);
    folded.set(next);
  }
  function move(from: string | null, to: string): void {
    target.set(null);
    const next = from === null ? null : mergeLaneOrder(movable(), order(), from, to);
    if (next) props.onPatchConfig({ swimlane_order: { ...props.config.swimlane_order, [by()]: next } });
  }
  /** Where it will stand: it takes the place of the one it is let go over. */
  const lineAt = (key: string): "above" | "below" | null => {
    const now = target();
    if (!now || now.over !== key || now.from === key) return null;
    return movable().indexOf(now.from) < movable().indexOf(key) ? "below" : "above";
  };
  const more = (): void => limit.set(limit() + PAGE);

  return (
    <Scroll
      testID="team-issues-swimlanes"
      onScroll={(event) => {
        if (limit() < lanes().length && event.contentSize.height - event.offset.y - event.size.height < NEAR_END) more();
      }}
      style={{ flex: 1, minHeight: 0 }}
      contentStyle={{ padding: SPACE["3"], gap: SPACE["2"] }}
    >
      <Each of={lanes().slice(0, limit())} key={(lane) => lane.key}>
        {(lane) => {
          const key = lane().key;
          const pinned = key === "none";
          const open = () => !folded().has(key);
          const columns = computed(() => columnsOf(lane().issues));
          return (
            <View
              testID={`team-swimlane-${key}`}
              canDrop={(value) => !pinned && draggedLane(value) !== null}
              onDragOver={({ value }) => {
                const from = draggedLane(value);
                if (from !== null && (target()?.over !== key || target()?.from !== from)) target.set({ over: key, from });
              }}
              onDragLeave={() => {
                if (target()?.over === key) target.set(null);
              }}
              onDrop={({ value }) => move(draggedLane(value), key)}
              style={{ position: "relative", minWidth: 0, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }}
            >
              <If when={lineAt(key)}>
                {(side) => <View style={{ position: "absolute", left: 0, right: 0, height: 2, zIndex: 2, borderRadius: 1, pointerEvents: "none", backgroundColor: paint.focus(), ...(side() === "above" ? { top: -5 } : { bottom: -5 }) }} />}
              </If>
              <View
                testID={`team-swimlane-head-${key}`}
                dragValue={pinned ? null : { teamLane: key }}
                dragPreview={
                  <View style={{ maxWidth: 320, paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }}>
                    <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(key)}</Text>
                  </View>
                }
                style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: SPACE["1"], paddingRight: SPACE["3"], ...(pinned ? {} : { cursor: "grab" as const }) }}
              >
                <If when={!pinned}>
                  <Icon name="grip-vertical" size={14} color={paint.tertiary()} />
                </If>
                <Button testID={`team-swimlane-toggle-${key}`} accessibilityState={{ expanded: open() }} onPress={() => flip(key)} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingVertical: SPACE["2"], paddingLeft: SPACE["1"] }}>
                  <Icon name={open() ? "chevron-down" : "chevron-right"} size={14} color={paint.tertiary()} />
                  <If when={by() === "assignee" && !pinned}>
                    <TeamAvatarBadge name={nameOf(key)} id={key.slice(key.indexOf(":") + 1)} kind={key.slice(0, key.indexOf(":")) as "member"} size="sm" />
                  </If>
                  <If when={by() === "project" && !pinned}>
                    <Icon name="folder-kanban" size={14} color={paint.tertiary()} />
                  </If>
                  <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: pinned ? paint.tertiary() : paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(key)}</Text>
                  <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{String(lane().issues.length)}</Text>
                </Button>
              </View>
              <If when={open()}>
                <IssueBoardCanvas lane={key} groups={columns()} config={config()} selectedIds={[]} canCreate={props.mayChange} onOpenIssue={props.onOpenIssue} />
              </If>
            </View>
          );
        }}
      </Each>
      <If when={lanes().length > limit()}>
        <Button testID="team-swimlanes-more" onPress={more} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 32, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{`${tr("team.board.showMoreIssues")} (${lanes().length - limit()})`}</Text>
        </Button>
      </If>
    </Scroll>
  );
}
