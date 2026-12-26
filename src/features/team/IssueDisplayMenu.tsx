/**
 * [INPUT]:  How a list of issues is shown (`IssueViewConfig`), and the columns there are.
 * [OUTPUT]: `IssueDisplayMenu`: what it is grouped and sorted by, and a switch for each thing it may show: issues below others, fields of a card,
 *           columns.
 * [POS]:    `src/features/team/`, in the bars above lists of issues. Upstream: `issue-views/DisplayMenu.tsx`.
 */
import { Scroll, Text, View, signal, windowSize, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, OptionsPicker, type PickerOption } from "../../components/ui";
import { tr } from "../../i18n";
import { fade } from "../../theme/blend";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { statusNameToWireKey } from "../../transport/teamClient";
import type { TeamStatusEntry } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { columnLabel, groupingLabel, sortLabel, usedProperties } from "./issueFieldNames";
import { boardStatuses } from "./issueListActions";
import { propertyKey } from "./issuePropertyViews";
import {
  BOARD_GROUPINGS,
  effectiveIssueSort,
  isManualSortIgnored,
  ISSUE_CARD_PROPS,
  ISSUE_SORTS,
  ISSUE_TABLE_COLUMNS,
  SWIMLANE_GROUPINGS,
  TABLE_GROUPINGS,
  toggleStringIn,
  type IssueSortField,
  type IssueViewConfig,
} from "./issueViewsModel";
import { localizedStatusName } from "./statusNames";

const WIDTH = 288;
/** The bars of the window above the menu, and room below it. */
const AROUND = 200;
const DEFAULT_STATUSES = ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"] as const;

function Section(props: { title: string; children?: JSX.Element }): JSX.Element {
  return (
    <View style={{ paddingBottom: SPACE["1"] }}>
      <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT.xs, color: paint.tertiary() }}>{props.title}</Text>
      {props.children}
    </View>
  );
}

/** A name and a switch: pressing anywhere on the row turns it. */
function Toggle(props: { testID: string; label: string; on: boolean; icon?: () => JSX.Element; onPress: () => void }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  return (
    <Button
      testID={props.testID}
      role="switch"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.on }}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ height: 28, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}
    >
      <If when={props.icon}>{(icon) => icon()()}</If>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>
      {/* As `AppSwitch`, which would take the press to itself. */}
      <View
        style={{
          width: 36,
          height: 20,
          flexShrink: 0,
          padding: 2,
          borderRadius: 10,
          alignItems: props.on ? "flex-end" : "flex-start",
          backgroundColor: props.on ? themeColor("switch-track-on", tokens().success) : themeColor("switch-track-off", tokens().surfaceChip),
        }}
      >
        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: props.on ? themeColor("switch-thumb-on", "#ffffff") : themeColor("switch-thumb-off", "#ffffff") }} />
      </View>
    </Button>
  );
}

/** One of a few. */
function Radios<T extends string>(props: { testID: string; options: readonly T[]; value: T; label: (option: T) => string; onChange: (option: T) => void }): JSX.Element {
  return (
    <View role="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"] }}>
      <Each of={props.options} key={(option) => option}>
        {(option) => {
          const on = () => props.value === option();
          return (
            <Button
              testID={`${props.testID}-${option()}`}
              role="radio"
              accessibilityState={{ checked: on() }}
              onPress={() => props.onChange(option())}
              hoverStyle={on() ? undefined : { backgroundColor: paint.hover() }}
              style={{ flexGrow: 1, minWidth: 56, height: 28, alignItems: "center", justifyContent: "center", paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.md, backgroundColor: on() ? paint.chip() : "transparent" }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: on() ? WEIGHT.medium : WEIGHT.normal, color: paint.primary(), numberOfLines: 1 }}>{props.label(option())}</Text>
            </Button>
          );
        }}
      </Each>
    </View>
  );
}

export function IssueDisplayMenu(props: {
  config: IssueViewConfig;
  /** The columns there are; those of the default workflow without. */
  statuses?: readonly TeamStatusEntry[];
  onPatchConfig: (patch: Partial<IssueViewConfig>) => void;
}): JSX.Element {
  const open = signal(false);
  const sortsOpen = signal(false);
  const change = (patch: Partial<IssueViewConfig>): void => props.onPatchConfig(patch);
  const mode = () => props.config.mode;
  const cards = () => mode() === "board" || mode() === "list" || mode() === "swimlanes";
  const order = () => effectiveIssueSort(props.config);

  /** Without groups by status there is no order by hand. */
  const sorts = (): PickerOption[] => [
    ...ISSUE_SORTS.filter((sort) => sort !== "position" || !isManualSortIgnored({ ...props.config, sort: "position" })).map((sort) => ({ value: sort as string, label: sortLabel(sort) })),
    ...usedProperties().map((property) => ({ value: propertyKey(property.id), label: property.name, group: tr("teamIssueViews.sort.properties") })),
  ];
  const statuses = () => {
    const own = props.statuses ?? boardStatuses();
    if (own.length === 0) return DEFAULT_STATUSES.map((key) => ({ key: key as string, name: tr(`team.issues.status.${key}`), category: undefined, color: undefined }));
    return own.map((status) => ({ key: status.key ?? statusNameToWireKey(status.name), name: localizedStatusName(status, status.name), category: status.category, color: status.color }));
  };
  const toggleColumn = (column: IssueViewConfig["columns"][number]): void => {
    const others = props.config.columns.filter((other) => other !== "title" && other !== column);
    change({ columns: ["title", ...others, ...(props.config.columns.includes(column) ? [] : [column])] });
  };
  const small = () => ({ height: 28, flexDirection: "row" as const, alignItems: "center" as const, gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border() });

  return (
    <AppPopover
      open={open()}
      onOpenChange={({ open: next }) => {
        open.set(next);
        if (!next) sortsOpen.set(false);
      }}
      align="end"
      placement="bottom"
      popupStyle={{ width: WIDTH, padding: 0, overflow: "hidden" }}
      trigger={
        <Button
          testID="team-issues-display-btn"
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ height: 28, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, backgroundColor: open() ? paint.hover() : "transparent" }}
        >
          <Icon name="sliders" size={14} color={paint.primary()} />
          <Text style={{ fontSize: FONT.xs, color: paint.primary() }}>{tr("team.issues.display.label")}</Text>
        </Button>
      }
    >
      <Scroll testID="team-issues-display-menu" style={{ maxHeight: Math.max(240, windowSize().height - AROUND) }} contentStyle={{ padding: SPACE["1"], paddingBottom: SPACE["4"] }}>
        <If when={mode() === "board" || mode() === "list"}>
          <Section title={tr("team.issues.display.grouping")}>
            <Radios
              testID="team-display-group"
              options={[...BOARD_GROUPINGS, ...usedProperties().filter((property) => property.type === "select").map((property) => propertyKey(property.id))]}
              value={props.config.grouping}
              label={groupingLabel}
              onChange={(grouping) => change({ grouping })}
            />
          </Section>
        </If>
        <If when={mode() === "table"}>
          <Section title={tr("team.issues.display.grouping")}>
            <Radios
              testID="team-display-table-group"
              options={[...TABLE_GROUPINGS, ...usedProperties().filter((property) => property.type === "select" || property.type === "checkbox").map((property) => propertyKey(property.id))]}
              value={props.config.table_grouping}
              label={groupingLabel}
              onChange={(table_grouping) => change({ table_grouping })}
            />
            <Toggle testID="team-display-table-hierarchy" label={tr("team.issues.display.hierarchy")} on={props.config.table_hierarchy} onPress={() => change({ table_hierarchy: !props.config.table_hierarchy })} />
          </Section>
        </If>
        <If when={mode() === "swimlanes"}>
          <Section title={tr("team.issues.display.swimlane")}>
            <Radios testID="team-display-swimlane" options={SWIMLANE_GROUPINGS} value={props.config.swimlane} label={(lanes) => tr(`team.issues.group.${lanes}`)} onChange={(swimlane) => change({ swimlane })} />
          </Section>
        </If>

        <Section title={tr("team.issues.display.sort")}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"] }}>
            <OptionsPicker
              testID="team-display-sort"
              searchable={false}
              width={WIDTH - 2 * SPACE["4"]}
              style={{ flex: 1, minWidth: 0 }}
              open={sortsOpen()}
              onOpenChange={(next) => sortsOpen.set(next)}
              options={sorts()}
              selected={order().sort}
              // From "created, newest first" to another field: it stays the direction one sees.
              onSelect={(sort) => change({ sort: sort as IssueSortField, direction: order().direction })}
              trigger={
                <Button testID="team-display-sort-trigger" accessibilityLabel={`${tr("team.issues.display.sort")} ${sortLabel(order().sort)}`} hoverStyle={{ backgroundColor: paint.hover() }} style={{ ...small(), width: "100%" }}>
                  <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{sortLabel(order().sort)}</Text>
                  <Icon name="chevron-down" size={12} color={paint.tertiary()} />
                </Button>
              }
            />
            <If when={order().sort !== "position"}>
              <Button testID="team-display-sort-direction" onPress={() => change({ sort: order().sort, direction: order().direction === "desc" ? "asc" : "desc" })} hoverStyle={{ backgroundColor: paint.hover() }} style={small()}>
                <Text style={{ fontSize: FONT.xs, color: paint.primary() }}>{tr(`team.issues.display.${order().direction === "desc" ? "desc" : "asc"}`)}</Text>
              </Button>
            </If>
          </View>
        </Section>

        <Toggle testID="team-display-show-subissues" label={tr("team.issues.display.showSubIssues")} on={props.config.show_sub_issues} onPress={() => change({ show_sub_issues: !props.config.show_sub_issues })} />
        <If when={mode() === "board"}>
          <Toggle testID="team-display-collapse-empty" label={tr("team.issues.display.collapseEmpty")} on={props.config.collapse_empty} onPress={() => change({ collapse_empty: !props.config.collapse_empty })} />
        </If>

        <If when={mode() === "table"}>
          <Section title={tr("team.issues.display.columns")}>
            <Each of={[...ISSUE_TABLE_COLUMNS.filter((column) => column !== "title"), ...usedProperties().map((property) => propertyKey(property.id))]} key={(column) => column}>
              {(column) => <Toggle testID={`team-display-col-${column()}`} label={columnLabel(column())} on={props.config.columns.includes(column())} onPress={() => toggleColumn(column())} />}
            </Each>
          </Section>
        </If>

        <If when={cards()}>
          <Section title={tr(mode() === "list" ? "teamIssueViews.display.rowProperties" : "team.issues.display.cardProperties")}>
            {/* A row of the list has no room for the description. */}
            <Each of={ISSUE_CARD_PROPS.filter((field) => mode() !== "list" || field !== "description")} key={(field) => field}>
              {(field) => (
                <Toggle
                  testID={`team-display-card-${field()}`}
                  label={field() === "pullRequests" ? tr("teamVcs.pr.title") : tr(`team.issues.card.${field()}`)}
                  on={Boolean(props.config.card[field()])}
                  onPress={() => change({ card: { ...props.config.card, [field()]: !props.config.card[field()] } })}
                />
              )}
            </Each>
            <Each of={usedProperties()} key={(property) => property.id}>
              {(property) => (
                <Toggle
                  testID={`team-display-card-property-${property().id}`}
                  label={property().name}
                  on={props.config.card_property_ids.includes(property().id)}
                  onPress={() => change({ card_property_ids: toggleStringIn(props.config.card_property_ids, property().id) })}
                />
              )}
            </Each>
          </Section>
        </If>

        <If when={cards() || mode() === "table"}>
          <Section title={tr(mode() === "board" || mode() === "swimlanes" ? "teamIssueViews.display.hiddenColumns" : "team.issues.display.shownStatuses")}>
            <Each of={statuses()} key={(status) => status.key}>
              {(status) => (
                <Toggle
                  testID={`team-display-status-${status().key}`}
                  icon={() => <IssueStatusSvgIcon statusKey={status().key} statusCategory={status().category} color={status().color} size={14} />}
                  label={status().name}
                  on={!props.config.hidden_statuses.includes(status().key)}
                  onPress={() => change({ hidden_statuses: toggleStringIn(props.config.hidden_statuses, status().key) })}
                />
              )}
            </Each>
          </Section>
        </If>
      </Scroll>
      {/* There is more below. */}
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 20, pointerEvents: "none", backgroundImage: `linear-gradient(to top, ${paint.elevated()}, ${fade(paint.elevated(), 0)})` }} />
    </AppPopover>
  );
}
