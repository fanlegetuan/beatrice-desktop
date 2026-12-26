/**
 * [INPUT]:  How a list may be narrowed, ordered and what it may show.
 * [OUTPUT]: The two buttons at the right above it: the filters with their counts, and the order with the columns; the heading of
 *           a column one can order by, the box that chooses a row, and the card a table with many columns is in.
 * [POS]:    `src/features/team/`. Upstream: `components/ListToolbar.tsx` (`ListFilterMenu`, `ListDisplayMenu`, `SortTh`).
 */
import { Scroll, Text, View, signal, type JSX, type Signal } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppPopover } from "../../components/ui";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { paint } from "../settings/SettingsKit";

export interface FilterDimension {
  key: string;
  label: string;
  options: ReadonlyArray<{ value: string; label: string; count: number; icon?: () => JSX.Element }>;
}

function ToolButton(props: { testID: string; icon: IconName; label: string; count?: number }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ height: 28, paddingHorizontal: SPACE["3"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}
    >
      <Icon name={props.icon} size={13} color={paint.secondary()} />
      <Text style={{ fontSize: FONT.xs, color: paint.primary() }}>{props.label}</Text>
      <If when={props.count}>
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{String(props.count)}</Text>
      </If>
    </Button>
  );
}

function Choice(props: { testID: string; label: string; on: boolean; note?: string; icon?: () => JSX.Element; onPress: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityState={{ selected: props.on }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ minHeight: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
    >
      <If when={props.icon}>{(icon) => icon()()}</If>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>
      <If when={props.note}>
        <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{props.note}</Text>
      </If>
      <View style={{ width: 13 }}>
        <If when={props.on}>
          <Icon name="check" size={13} color={paint.primary()} />
        </If>
      </View>
    </Button>
  );
}

export function ListFilterButton(props: {
  testID: string;
  dimensions: readonly FilterDimension[];
  chosen: Readonly<Record<string, readonly string[]>>;
  onToggle: (key: string, value: string) => void;
  onClear: () => void;
}): JSX.Element {
  const open = signal(false);
  const unfolded = signal<string | null>(null);
  const count = () => Object.values(props.chosen).filter((values) => values.length > 0).length;
  return (
    <AppPopover open={open()} onOpenChange={({ open: next }) => open.set(next)} align="end" popupStyle={{ width: 240, padding: SPACE["1.5"] }} trigger={<ToolButton testID={props.testID} icon="filter" label={tr("team.list.filter")} count={count()} />}>
      <View testID={`${props.testID}-panel`} style={{ gap: 2 }}>
        <Each of={props.dimensions} key={(dimension) => dimension.key}>
          {(dimension) => {
            const on = () => unfolded() === dimension().key;
            const chosen = () => props.chosen[dimension().key] ?? [];
            return (
              <View>
                <Button
                  testID={`${props.testID}-${dimension().key}`}
                  accessibilityState={{ expanded: on() }}
                  onPress={() => unfolded.set(on() ? null : dimension().key)}
                  hoverStyle={{ backgroundColor: paint.hover() }}
                  style={{ height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                >
                  <Text style={{ flex: 1, fontSize: FONT["13"], color: paint.primary() }}>{dimension().label}</Text>
                  <If when={chosen().length > 0}>
                    <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{String(chosen().length)}</Text>
                  </If>
                  <Icon name={on() ? "chevron-down" : "chevron-right"} size={13} color={paint.tertiary()} />
                </Button>
                <If when={on()}>
                  <View style={{ paddingLeft: SPACE["2"] }}>
                    <Each of={dimension().options} key={(option) => option.value}>
                      {(option) => (
                        <Choice
                          testID={`${props.testID}-${dimension().key}-${option().value}`}
                          label={option().label}
                          icon={option().icon}
                          note={String(option().count)}
                          on={chosen().includes(option().value)}
                          onPress={() => props.onToggle(dimension().key, option().value)}
                        />
                      )}
                    </Each>
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
        <If when={count() > 0}>
          <View style={{ height: 1, marginVertical: 3, backgroundColor: paint.border() }} />
          <Button testID={`${props.testID}-clear`} onPress={props.onClear} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center" }}>
            <Text style={{ fontSize: FONT["13"], color: paint.secondary() }}>{tr("team.list.clearFilters")}</Text>
          </Button>
        </If>
      </View>
    </AppPopover>
  );
}

export function ListDisplayButton<S extends string, C extends string>(props: {
  testID: string;
  sorts: ReadonlyArray<{ value: S; label: string }>;
  sort: S;
  dir: "asc" | "desc";
  onSort: (sort: S) => void;
  onDir: (dir: "asc" | "desc") => void;
  columns: ReadonlyArray<{ value: C; label: string }>;
  hidden: readonly C[];
  onToggleColumn: (column: C) => void;
}): JSX.Element {
  const open = signal(false);
  const title = (text: string): JSX.Element => <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT.xs, color: paint.tertiary() }}>{text}</Text>;
  return (
    <AppPopover
      open={open()}
      onOpenChange={({ open: next }) => open.set(next)}
      align="end"
      popupStyle={{ width: 220, padding: SPACE["1.5"] }}
      trigger={<ToolButton testID={props.testID} icon={props.dir === "asc" ? "arrow-up" : "arrow-down"} label={props.sorts.find((sort) => sort.value === props.sort)?.label ?? ""} />}
    >
      <View testID={`${props.testID}-panel`} style={{ gap: 2 }}>
        {title(tr("team.list.sortBy"))}
        <Each of={props.sorts} key={(sort) => sort.value}>
          {(sort) => <Choice testID={`${props.testID}-sort-${sort().value}`} label={sort().label} on={props.sort === sort().value} onPress={() => props.onSort(sort().value)} />}
        </Each>
        {title(tr("team.list.direction"))}
        <Each of={["asc", "desc"] as const} key={(dir) => dir}>
          {(dir) => <Choice testID={`${props.testID}-dir-${dir()}`} label={tr(`team.list.${dir()}`)} on={props.dir === dir()} onPress={() => props.onDir(dir())} />}
        </Each>
        {title(tr("team.list.columns"))}
        <Each of={props.columns} key={(column) => column.value}>
          {(column) => <Choice testID={`${props.testID}-col-${column().value}`} label={column().label} on={!props.hidden.includes(column().value)} onPress={() => props.onToggleColumn(column().value)} />}
        </Each>
      </View>
    </AppPopover>
  );
}

/** `null` for `dir` while another column gives the order; without `onPress` none can be had from it. */
export function ColumnHead(props: { testID?: string; label: string; dir?: "asc" | "desc" | null; width?: number; onPress?: () => void }): JSX.Element {
  const box = () => (props.width === undefined ? { flex: 1, minWidth: 0 } : { width: props.width, flexShrink: 0 });
  return (
    <Button testID={props.testID} disabled={!props.onPress} onPress={props.onPress} hoverStyle={props.onPress ? { opacity: 0.75 } : undefined} style={{ ...box(), flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
      <Text style={{ flexShrink: 1, fontSize: FONT.xs, color: props.dir ? paint.primary() : paint.secondary(), numberOfLines: 1 }}>{props.label}</Text>
      <If when={props.dir}>{(dir) => <Icon name={dir() === "asc" ? "arrow-up" : "arrow-down"} size={12} color={paint.primary()} />}</If>
    </Button>
  );
}

/** Between the columns of a row, and at both its ends. */
const COLUMN_GAP = SPACE["3"];
const ROW_PADDING = SPACE["4"];

/** What a row takes at least. */
export const rowWidth = (columns: readonly number[]): number => 2 * ROW_PADDING + columns.reduce((sum, width) => sum + width, 0) + COLUMN_GAP * (columns.length - 1);

/** The card of a table. With less room than `minWidth` its rows scroll sideways in it, instead of lying over each other. `width` is told how wide it is. */
export function TableCard(props: { testID: string; width: Signal<number>; minWidth: number; children?: JSX.Element }): JSX.Element {
  const BORDERS = 2;
  return (
    <View
      testID={props.testID}
      onLayout={({ bounds }) => {
        const { width } = bounds.size;
        if (width > 0 && Math.abs(width - props.width()) >= 1) props.width.set(width);
      }}
      style={{ borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.elevated(), overflow: "hidden" }}
    >
      <Scroll horizontal style={{ width: "100%" }}>
        {/* A width of its own: as wide as its longest text otherwise. */}
        <View style={{ width: props.width() > 0 ? Math.max(props.width() - BORDERS, props.minWidth) : "100%" }}>{props.children}</View>
      </Scroll>
    </View>
  );
}

/** Seen when the pointer is on its row, or when it is chosen. */
export function SelectMark(props: { testID: string; label: string; on: boolean; shown: boolean; onPress: () => void }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const accent = () => themeColor("accent-cta-bg-pure", tokens().accentBg);
  return (
    <Button
      testID={props.testID}
      role="checkbox"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.on }}
      onPress={props.onPress}
      style={{
        width: 16,
        height: 16,
        flexShrink: 0,
        borderRadius: RADIUS.sm,
        borderWidth: 1,
        borderColor: props.on ? accent() : paint.tertiary(),
        backgroundColor: props.on ? accent() : "transparent",
        opacity: props.shown ? 1 : 0,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If when={props.on}>
        <Icon name="check" size={10} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
      </If>
    </Button>
  );
}
