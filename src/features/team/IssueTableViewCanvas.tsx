/**
 * [INPUT]:  Issues that passed the filters, and which columns, groups and order the table has (`IssueViewConfig`).
 * [OUTPUT]: `IssueTableCanvas`: a row for each, its cells changed in place (`IssueTableCells.tsx`). A press on the head of a column sorts by it,
 *           dragging it moves the column and its edge makes it wider; sub-issues stand under their parent; with Shift all boxes between two are
 *           ticked. The heads stay while scrolling down, boxes and titles while scrolling sideways.
 * [POS]:    `src/features/team/`, in `IssueViewBody.tsx`. Upstream: `issue-views/IssueTableView.tsx`. Boxes and titles are a pane of their own
 *           beside the one that scrolls: both have a row of the same height for each entry.
 */
import { Scroll, Text, View, computed, effect, signal, untracked, windowSize, type JSX, type ScrollRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeIssueId } from "../../state/appStore";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { openCreateIssueDialog } from "../../state/createIssueDialogStore";
import { peekReserve, pointsAt } from "../../state/issuePeekStore";
import { spaceCustomProperties } from "../../state/teamP1Store";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { TeamIssueSummary } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { IssueTableCell } from "./IssueTableCells";
import { ScrollSideButton } from "./ScrollSideButton";
import { IssueSelectCheckbox } from "./issueBoardStyleHelpers";
import { columnLabel, propertyNamed } from "./issueFieldNames";
import { changeListedIssue } from "./issueListActions";
import { isPropertyKey } from "./issuePropertyViews";
import {
  buildHierarchyRows,
  buildIssueGroups,
  getTableColumnWidth,
  groupingProperty,
  moveTableColumn,
  TABLE_GROUP_ROW_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_SORTABLE_COLUMNS,
  type IssueHierarchyRow,
  type IssueSortField,
  type IssueTableColumn,
  type IssueViewConfig,
} from "./issueViewsModel";

const BOX = 32;
const LEAST = { title: 260, other: 96 } as const;
const MOST = 640;
const widthIn = (column: IssueTableColumn, width: number): number => Math.round(Math.min(MOST, Math.max(column === "title" ? LEAST.title : LEAST.other, width)));

/** In a narrow window titles take no more than this, labels are left out, and these two are small unless they were made wider. */
const NARROW_WINDOW = 1100;
const NARROW_TITLE = 240;
const NARROW: readonly IssueTableColumn[] = ["status", "priority"];

type Entry = { kind: "group"; id: string; key: string; label: string; count: number } | ({ kind: "row"; id: string } & IssueHierarchyRow);

const draggedColumn = (value: unknown): IssueTableColumn | null => {
  const column = (value as { teamColumn?: unknown } | null)?.teamColumn;
  return typeof column === "string" ? (column as IssueTableColumn) : null;
};
const flipped = (set: ReadonlySet<string>, key: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

export interface IssueTableCanvasProps {
  issues: readonly TeamIssueSummary[];
  config: IssueViewConfig;
  selectedIds: readonly string[];
  hiddenWindowCount: number;
  onShowMore: () => void;
  onPatchConfig: (patch: Partial<IssueViewConfig>) => void;
  onOpenIssue: (issueId: string, shift: boolean) => void;
  onToggleSelect: (issueId: string) => void;
  onSelectMany: (ids: readonly string[], on: boolean) => void;
  /** In place of saving it. */
  onRenameIssue?: (issue: TeamIssueSummary, title: string) => void;
}

export function IssueTableCanvas(props: IssueTableCanvasProps): JSX.Element {
  const foldedGroups = signal<ReadonlySet<string>>(new Set());
  const foldedParents = signal<ReadonlySet<string>>(new Set());
  const renamingId = signal<string | null>(null);
  const renameDraft = signal("");
  const over = signal<string | null>(null);
  /** The cell that is being changed. */
  const open = signal<{ id: string; col: IssueTableColumn } | null>(null);
  /** While an edge is dragged. */
  const live = signal<{ col: IssueTableColumn; width: number } | null>(null);
  /** Over which head another one is. */
  const target = signal<{ over: IssueTableColumn; from: IssueTableColumn } | null>(null);

  const narrow = () => windowSize().width < NARROW_WINDOW;
  /** Without the title, those whose property is gone, and labels where there is no room. */
  const columns = computed(() => props.config.columns.filter((col) => col !== "title" && (!isPropertyKey(col) || propertyNamed(col)) && !(narrow() && col === "labels")));
  const inlineId = () => !props.config.columns.includes("identifier");
  function widthOf(col: IssueTableColumn): number {
    if (live()?.col === col) return live()!.width;
    const width = getTableColumnWidth(props.config, col);
    if (!narrow()) return width;
    if (col === "title") return Math.min(NARROW_TITLE, width);
    return NARROW.includes(col) && props.config.column_widths[col] === undefined ? LEAST.other : width;
  }
  const fixedWidth = () => BOX + widthOf("title");

  const entries = computed((): Entry[] => {
    const rows = (issues: readonly TeamIssueSummary[]): Entry[] =>
      (props.config.table_hierarchy ? buildHierarchyRows(issues, foldedParents()) : issues.map((issue) => ({ issue, depth: 0, hasChildren: false }))).map((row) => ({ kind: "row", id: row.issue.id, ...row }));
    const grouping = props.config.table_grouping;
    const property = groupingProperty(grouping, spaceCustomProperties(), true);
    // By a property that is gone: not at all.
    if (grouping === "none" || (isPropertyKey(grouping) && !property)) return rows(props.issues);
    const space = resolveActiveSpaceId();
    const { projects } = getSpaceCatalog(space);
    return buildIssueGroups(props.issues, grouping, {
      property,
      noValue: tr("teamIssueViews.filter.noValue"),
      statuses: spaceStatuses(),
      projectTitle: (id) => projects[id]?.name ?? id,
      actorName: (issue) => resolveActorName(issue.space_id || space, issue.assignee_type ?? "member", issue.assignee_id, issue.assignee_name),
      labels: { noAssignee: tr("team.issues.filter.noAssignee"), noProject: tr("team.issues.filter.noProject") },
    })
      .filter((group) => group.issues.length > 0)
      .flatMap((group) => [
        { kind: "group" as const, id: `group:${group.key}`, key: group.key, label: group.label, count: group.issues.length },
        ...(foldedGroups().has(group.key) ? [] : rows(group.issues)),
      ]);
  });

  const selected = computed(() => new Set(props.selectedIds));
  const allSelected = () => props.issues.length > 0 && props.issues.every((issue) => selected().has(issue.id));
  /** Those between the last one ticked and this one, as they stand. */
  let anchor: string | null = null;
  function pick(id: string, shift: boolean): void {
    const rows = entries().flatMap((entry) => (entry.kind === "row" ? [entry.id] : []));
    const [from, to] = [anchor === null || props.selectedIds.length === 0 ? -1 : rows.indexOf(anchor), rows.indexOf(id)];
    if (shift && from >= 0 && to >= 0) return props.onSelectMany(rows.slice(Math.min(from, to), Math.max(from, to) + 1), !selected().has(id));
    anchor = id;
    props.onToggleSelect(id);
  }

  const sortOf = (col: IssueTableColumn): IssueSortField | undefined => (isPropertyKey(col) ? col : TABLE_SORTABLE_COLUMNS[col]);
  function toggleSort(col: IssueTableColumn): void {
    const field = sortOf(col);
    if (!field) return;
    if (props.config.sort === field) props.onPatchConfig({ direction: props.config.direction === "asc" ? "desc" : "asc" });
    else props.onPatchConfig({ sort: field, direction: field === "created_at" || field === "updated_at" ? "desc" : "asc" });
  }
  function moveColumn(from: IssueTableColumn | null, to: IssueTableColumn): void {
    target.set(null);
    if (from !== null && from !== to) props.onPatchConfig({ columns: moveTableColumn(props.config.columns, from, to) });
  }
  /** It takes the place of the one it is let go over. */
  const lineAt = (col: IssueTableColumn): "left" | "right" | null => {
    const now = target();
    if (!now || now.over !== col || now.from === col) return null;
    return columns().indexOf(now.from) < columns().indexOf(col) ? "right" : "left";
  };
  function commitRename(issue: TeamIssueSummary): void {
    const title = renameDraft().trim();
    renamingId.set(null);
    if (!title || title === issue.title) return;
    if (props.onRenameIssue) props.onRenameIssue(issue, title);
    else void changeListedIssue(issue, { title });
  }

  // Sideways the pane beside the titles and the heads above it scroll as one. The one that is under the pointer leads: what the other says of
  // following would send this one back.
  const scroller = signal<ScrollRef | null>(null);
  const heads = signal<ScrollRef | null>(null);
  let leads: "rows" | "heads" = "rows";
  const offset = signal(0);
  function scrolled(which: "rows" | "heads", x: number): void {
    if (which !== leads || Math.abs(x - offset()) < 0.5) return;
    offset.set(Math.max(0, x));
    (which === "rows" ? heads() : scroller())?.scrollTo({ x: offset(), animated: false });
  }
  const room = signal(0);
  const furthest = () => Math.max(0, columns().reduce((sum, col) => sum + widthOf(col), 0) + peekReserve() - room());
  function scrollBy(delta: number): void {
    leads = "rows";
    scroller()?.scrollTo({ x: Math.max(0, Math.min(furthest(), offset() + delta)), animated: true });
  }
  // With fewer or smaller columns there is less to scroll.
  effect(() => {
    if (offset() > furthest()) offset.set(furthest());
  });

  const rowPaint = (id: string): string => (selected().has(id) || activeIssueId() === id ? paint.chip() : over() === id ? paint.hover() : "transparent");
  const line = () => ({ flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: paint.border() }) as const;
  /** Both halves of a row are one to the pointer. */
  const half = (id: string) => {
    const pointer = pointsAt(id);
    return {
      onMouseEnter: () => {
        over.set(id);
        pointer.onMouseEnter();
      },
      onMouseLeave: () => {
        if (untracked(over) === id) over.set(null);
        pointer.onMouseLeave();
      },
    };
  };
  const small = { width: 22, height: 22, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" } as const;

  const sorting = (col: IssueTableColumn): JSX.Element => (
    <Button testID={`team-table-col-hdr-${col}`} disabled={!sortOf(col)} onPress={() => toggleSort(col)} style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{columnLabel(col)}</Text>
      <If when={sortOf(col) !== undefined && sortOf(col) === props.config.sort}>
        <Icon name={props.config.direction === "desc" ? "arrow-down" : "arrow-up"} size={11} color={paint.secondary()} />
      </If>
    </Button>
  );
  const edge = (col: IssueTableColumn): JSX.Element => (
    <ColumnEdge
      column={col}
      width={() => widthOf(col)}
      onDrag={(width) => live.set({ col, width })}
      onDone={() => {
        const done = live();
        live.set(null);
        if (done) props.onPatchConfig({ column_widths: { ...props.config.column_widths, [done.col]: done.width } });
      }}
    />
  );

  function TitleCell(cell: { row: Entry & { kind: "row" } }): JSX.Element {
    const issue = () => cell.row.issue;
    const id = cell.row.id;
    return (
      <View style={{ position: "relative", width: widthOf("title"), height: "100%", flexShrink: 0, overflow: "hidden", paddingLeft: SPACE["2"] + cell.row.depth * 16, paddingRight: SPACE["2"], flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
        <If when={cell.row.hasChildren}>
          <Button testID={`team-table-expand-${id}`} onPress={() => foldedParents.set(flipped(foldedParents(), id))} hoverStyle={{ backgroundColor: paint.chip() }} style={{ width: 16, height: 16, flexShrink: 0, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}>
            <Icon name={foldedParents().has(id) ? "chevron-right" : "chevron-down"} size={11} color={paint.tertiary()} />
          </Button>
        </If>
        <If when={inlineId()}>
          <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{issue().identifier}</Text>
        </If>
        <If
          when={renamingId() === id}
          else={
            <>
              <View role="button" testID={`team-issue-tbl-${id}`} tooltip={beatriceTooltip(issue().title)} onPress={(press) => props.onOpenIssue(id, press.modifiers.shift)} style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
                <Text style={{ maxWidth: "100%", fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{issue().title}</Text>
              </View>
              {/* Over the end of the title, so it has the whole width else. */}
              <View style={{ position: "absolute", top: 0, bottom: 0, right: 0, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: SPACE["1"], backgroundColor: paint.elevated(), opacity: over() === id ? 1 : 0 }}>
                <Button testID={`team-table-add-child-${id}`} accessibilityLabel={tr("teamIssueViews.table.addSubIssue")} tooltip={beatriceTooltip(tr("teamIssueViews.table.addSubIssue"))} onPress={() => openCreateIssueDialog({ parentId: id, projectId: issue().project_id ?? null })} hoverStyle={{ backgroundColor: paint.hover() }} style={small}>
                  <Icon name="plus" size={11} color={paint.secondary()} />
                </Button>
                <Button
                  testID={`team-table-rename-${id}`}
                  accessibilityLabel={tr("team.issues.table.rename")}
                  tooltip={beatriceTooltip(tr("team.issues.table.rename"))}
                  onPress={() => {
                    renamingId.set(id);
                    renameDraft.set(issue().title);
                  }}
                  hoverStyle={{ backgroundColor: paint.hover() }}
                  style={small}
                >
                  <Icon name="pencil" size={11} color={paint.secondary()} />
                </Button>
              </View>
            </>
          }
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Input
              autoCorrect={false}
              testID={`team-table-rename-input-${id}`}
              value={renameDraft()}
              onChange={({ value }) => renameDraft.set(value)}
              onSubmit={() => commitRename(issue())}
              style={{ height: 26, paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.sm, borderWidth: 1, borderColor: paint.focus(), backgroundColor: themeColor("chat-input-bg", paint.elevated()), fontSize: FONT["13"], color: paint.primary() }}
            />
          </View>
          <Button onPress={() => commitRename(issue())} style={small}>
            <Icon name="check" size={12} color={paint.primary()} />
          </Button>
          <Button onPress={() => renamingId.set(null)} style={small}>
            <Icon name="x" size={12} color={paint.tertiary()} />
          </Button>
        </If>
      </View>
    );
  }

  const groupPaint = () => themeColor("surface-hover-soft", paint.elevated());
  const foldGroup = (key: string): void => foldedGroups.set(flipped(foldedGroups(), key));

  return (
    <View style={{ position: "relative", flex: 1, minHeight: 0, minWidth: 0 }}>
      <View style={{ ...line(), height: TABLE_GROUP_ROW_HEIGHT, flexShrink: 0 }}>
        <View style={{ width: BOX, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
          <Button
            testID="team-table-select-all"
            accessibilityLabel={tr("team.issues.table.selectAll")}
            onPress={() => props.onSelectMany(props.issues.map((issue) => issue.id), !allSelected())}
            style={{ width: 15, height: 15, borderRadius: RADIUS.sm, borderWidth: 1, borderColor: allSelected() ? themeColor("accent-cta-bg-pure", paint.primary()) : paint.border(), backgroundColor: allSelected() ? themeColor("accent-cta-bg-pure", paint.primary()) : "transparent", alignItems: "center", justifyContent: "center" }}
          >
            <If when={allSelected()}>
              <Icon name="check" size={10} color={themeColor("accent-pure-cta-fg", paint.elevated())} />
            </If>
          </Button>
        </View>
        <View style={{ position: "relative", width: widthOf("title"), height: "100%", flexShrink: 0, paddingHorizontal: SPACE["2"], alignItems: "flex-start", justifyContent: "center" }}>
          {sorting("title")}
          {edge("title")}
        </View>
        <View onMouseEnter={() => (leads = "heads")} onMouseLeave={() => (leads = "rows")} style={{ flex: 1, minWidth: 0, height: "100%" }}>
          <Scroll ref={(node) => heads.set(node)} horizontal scrollbar={false} onScroll={(event) => scrolled("heads", event.offset.x)} style={{ height: "100%" }} contentStyle={{ minWidth: "100%", height: "100%", flexDirection: "row", paddingRight: peekReserve() }}>
            <Each of={columns()} key={(col) => col}>
              {(col) => (
                <View
                  testID={`team-table-head-${col()}`}
                  canDrop={(value) => draggedColumn(value) !== null}
                  onDragOver={({ value }) => {
                    // Held near an end, the heads go on by themselves.
                    leads = "heads";
                    const from = draggedColumn(value);
                    if (from !== null && (target()?.over !== col() || target()?.from !== from)) target.set({ over: col(), from });
                  }}
                  onDragLeave={() => {
                    if (target()?.over === col()) target.set(null);
                  }}
                  onDrop={({ value }) => moveColumn(draggedColumn(value), col())}
                  style={{ position: "relative", width: widthOf(col()), height: "100%", flexShrink: 0 }}
                >
                  {/* Beside the edge, which is dragged for another reason. */}
                  <View
                    testID={`team-table-drag-${col()}`}
                    dragValue={{ teamColumn: col() }}
                    dragPreview={
                      <View style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }}>
                        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{columnLabel(col())}</Text>
                      </View>
                    }
                    style={{ height: "100%", marginRight: 6, paddingLeft: SPACE["2"], alignItems: "flex-start", justifyContent: "center", cursor: "grab", opacity: target()?.from === col() ? 0.5 : 1 }}
                  >
                    {sorting(col())}
                  </View>
                  <If when={lineAt(col())}>
                    {(side) => <View style={{ position: "absolute", top: 0, bottom: 0, width: 2, pointerEvents: "none", backgroundColor: paint.focus(), ...(side() === "left" ? { left: 0 } : { right: 0 }) }} />}
                  </If>
                  {edge(col())}
                </View>
              )}
            </Each>
          </Scroll>
        </View>
      </View>

      <Scroll testID="team-issues-table" style={{ flex: 1, minHeight: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
          <View style={{ width: fixedWidth(), flexShrink: 0 }}>
            <Each of={entries()} key={(entry) => entry.id}>
              {(entry) => {
                const at = entry();
                if (at.kind === "group") {
                  const now = () => entry() as typeof at;
                  return (
                    <Button testID={`team-table-group-${at.key}`} accessibilityState={{ expanded: !foldedGroups().has(at.key) }} onPress={() => foldGroup(at.key)} style={{ ...line(), height: TABLE_GROUP_ROW_HEIGHT, gap: SPACE["1.5"], paddingHorizontal: SPACE["2"], backgroundColor: groupPaint() }}>
                      <Icon name={foldedGroups().has(at.key) ? "chevron-right" : "chevron-down"} size={14} color={paint.tertiary()} />
                      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{now().label}</Text>
                      <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{String(now().count)}</Text>
                    </Button>
                  );
                }
                return (
                  <View {...half(at.id)} focusable={false} onPress={(press) => props.onOpenIssue(at.id, press.modifiers.shift)} style={{ ...line(), height: TABLE_ROW_HEIGHT, backgroundColor: rowPaint(at.id) }}>
                    <View style={{ width: BOX, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
                      <IssueSelectCheckbox issueId={at.id} checked={selected().has(at.id)} onToggle={pick} />
                    </View>
                    <TitleCell row={entry() as typeof at} />
                  </View>
                );
              }}
            </Each>
          </View>
          <View
            onLayout={({ bounds }) => {
              if (bounds.size.width > 0 && Math.abs(bounds.size.width - room()) >= 0.5) room.set(bounds.size.width);
            }}
            onMouseEnter={() => (leads = "rows")}
            style={{ flex: 1, minWidth: 0 }}
          >
            <Scroll ref={(node) => scroller.set(node)} horizontal onScroll={(event) => scrolled("rows", event.offset.x)} contentStyle={{ minWidth: "100%", paddingRight: peekReserve() }}>
              <View style={{ minWidth: "100%" }}>
                <Each of={entries()} key={(entry) => entry.id}>
                  {(entry) => {
                    const at = entry();
                    if (at.kind === "group") return <Button accessibilityLabel={at.label} onPress={() => foldGroup(at.key)} style={{ ...line(), height: TABLE_GROUP_ROW_HEIGHT, backgroundColor: groupPaint() }} />;
                    const issue = () => (entry() as typeof at).issue;
                    return (
                      <View {...half(at.id)} focusable={false} onPress={(press) => props.onOpenIssue(at.id, press.modifiers.shift)} style={{ ...line(), height: TABLE_ROW_HEIGHT, backgroundColor: rowPaint(at.id) }}>
                        <Each of={columns()} key={(col) => col}>
                          {(col) => (
                            <View style={{ width: widthOf(col()), height: "100%", flexShrink: 0, overflow: "hidden", paddingHorizontal: SPACE["2"], justifyContent: "center" }}>
                              <IssueTableCell issue={issue()} column={col()} open={open()?.id === at.id && open()?.col === col()} onOpenChange={(next) => open.set(next ? { id: at.id, col: col() } : null)} />
                            </View>
                          )}
                        </Each>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </Scroll>
          </View>
        </View>
        <If when={props.hiddenWindowCount > 0}>
          <View style={{ paddingVertical: SPACE["2"], alignItems: "center" }}>
            <Button testID="team-issues-table-more-btn" onPress={props.onShowMore} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 28, paddingHorizontal: SPACE["3"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), justifyContent: "center" }}>
              <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{`${tr("team.board.showMoreIssues")} (${props.hiddenWindowCount})`}</Text>
            </Button>
          </View>
        </If>
      </Scroll>
      <If when={room() > 0 && peekReserve() === 0 && furthest() - offset() > 10}>
        <ScrollSideButton testID="team-table-scroll-right-btn" onPress={() => scrollBy(Math.max(LEAST.other, room() * 0.6))} />
      </If>
    </View>
  );
}

/** The right edge of a column's head. */
function ColumnEdge(props: { column: IssueTableColumn; width: () => number; onDrag: (width: number) => void; onDone: () => void }): JSX.Element {
  let from: { x: number; width: number } | null = null;
  const over = signal(false);
  const end = (): void => {
    if (from) props.onDone();
    from = null;
  };
  return (
    <View
      testID={`team-table-edge-${props.column}`}
      accessibilityLabel={trVars("teamIssueViews.table.resize", { column: columnLabel(props.column) })}
      onTouchStart={(event) => void (from = { x: event.pageX, width: props.width() })}
      onTouchMove={(event) => from && props.onDrag(widthIn(props.column, from.width + event.pageX - from.x))}
      onTouchEnd={end}
      onTouchCancel={end}
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 6, cursor: "col-resize", backgroundColor: over() ? paint.border() : "transparent" }}
    />
  );
}
