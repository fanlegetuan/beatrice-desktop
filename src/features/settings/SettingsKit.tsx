/**
 * [INPUT]:  Texts and controls of a settings page.
 * [OUTPUT]: The parts all settings pages are made of: section with its title, card, rows with a control at the right,
 *           pill buttons, text fields, number fields, chips.
 * [POS]:    `src/features/settings/`, used by the app's pages and those of a Team space.
 *           Upstream: `settingsRowClasses.ts`, `components/ui/{button,input,select}.tsx`.
 */
import { Scroll, Text, View, effect, signal, type InputRef, type JSX, type ViewRef } from "nsh";
import { Button, Input, Slider } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppSelect, AppSwitch, beatriceTooltip, type AppSelectOption } from "../../components/ui";
import { tr } from "../../i18n";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, withWallpaperGlass } from "../../theme/themeStore";
import { Spinner } from "../right-sidebar/PanelKit";

import { paint, PillButton, type PillTone } from "../../components/ui/SettingsPrimitives";
export { paint, PillButton, type PillTone };

const t = () => activeTheme().tokens;

/** Text that may take several lines; `muted` is the hint under a label. */
export function Hint(props: { text: string; testID?: string; color?: string; size?: number; mono?: boolean }): JSX.Element {
  return (
    <Text
      testID={props.testID}
      style={{
        fontSize: props.size ?? FONT.xs,
        lineHeight: Math.round((props.size ?? FONT.xs) * 1.45),
        ...(props.mono ? { fontFamily: FONT_CODE } : {}),
        color: props.color ?? paint.secondary(),
      }}
    >
      {props.text}
    </Text>
  );
}

/** The name of a single setting, without a row around it. */
export function FieldTitle(props: { text: string }): JSX.Element {
  return <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.label() }}>{props.text}</Text>;
}

/** The icon before a setting that belongs to an agent or a feature. */
export function IconTile(props: { icon: IconName }): JSX.Element {
  return (
    <View
      style={{
        width: 36,
        height: 36,
        flexShrink: 0,
        borderRadius: RADIUS.lg,
        backgroundColor: themeColor("settings-input-bg", t().surfaceElevated),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name={props.icon} size={18} color={paint.title()} />
    </View>
  );
}

export function PageTitle(props: { title: string; children?: JSX.Element }): JSX.Element {
  return (
    <View style={{ minHeight: 32, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["2.5"], rowGap: SPACE["2"] }}>
      <Text style={{ fontSize: FONT["20"], lineHeight: 24, fontWeight: WEIGHT.medium, color: paint.title() }}>{props.title}</Text>
      {props.children}
    </View>
  );
}

/** A title above its cards. `aside` stands at the right of the title. */
export function Section(props: {
  testID?: string;
  title?: string;
  desc?: string;
  aside?: JSX.Element;
  gap?: number;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <View testID={props.testID} style={{ gap: props.gap ?? SPACE["3.5"] }}>
      <If when={props.title}>
        {(title) => (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
            <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
              <Text style={{ fontSize: FONT.base, lineHeight: 20, fontWeight: WEIGHT.medium, color: paint.title() }}>{title()}</Text>
              <If when={props.desc}>{(desc) => <Hint text={desc()} size={FONT["13"]} color={paint.desc()} />}</If>
            </View>
            {props.aside}
          </View>
        )}
      </If>
      {props.children}
    </View>
  );
}

export function Card(props: { testID?: string; highlighted?: boolean; padding?: number; gap?: number; children?: JSX.Element }): JSX.Element {
  let node: ViewRef | null = null;
  effect(() => {
    if (!props.highlighted) return;
    const timer = setTimeout(() => node?.reveal({ vertical: "nearest" }), 50);
    return () => clearTimeout(timer);
  });
  return (
    <View
      ref={(next) => {
        node = next;
      }}
      testID={props.testID}
      style={{
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: props.highlighted ? paint.focus() : paint.cardBorder(),
        backgroundColor: paint.card(),
        padding: props.padding ?? 0,
        gap: props.gap ?? 0,
      }}
    >
      {props.children}
    </View>
  );
}

export function RowDivider(): JSX.Element {
  return <View style={{ height: 1, marginHorizontal: SPACE["4"], backgroundColor: paint.cardBorder() }} />;
}

export function FullDivider(): JSX.Element {
  return <View style={{ height: 1, backgroundColor: paint.cardBorder() }} />;
}

/** Name and explanation at the left, the control at the right; it wraps below where both do not fit. */
export function Row(props: {
  testID?: string;
  label: string;
  hint?: string;
  /** Right after the name. */
  beside?: JSX.Element;
  /** Further lines under the hint. */
  note?: JSX.Element;
  leading?: JSX.Element;
  /** Larger name, as on cards of a single setting. */
  large?: boolean;
  dimmed?: boolean;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <View
      testID={props.testID}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: SPACE["3"],
        rowGap: SPACE["2"],
        padding: SPACE["4"],
        opacity: props.dimmed ? 0.55 : 1,
      }}
    >
      {props.leading}
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0, gap: SPACE["1"] }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
          <Text style={{ fontSize: props.large ? FONT.sm : FONT["13"], fontWeight: WEIGHT.medium, color: props.large ? paint.primary() : paint.label() }}>
            {props.label}
          </Text>
          {props.beside}
        </View>
        <If when={props.hint}>{(hint) => <Hint text={hint()} />}</If>
        {props.note}
      </View>
      <View style={{ flexShrink: 0, maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>{props.children}</View>
    </View>
  );
}

export function SwitchRow(props: {
  testID?: string;
  switchTestID?: string;
  label: string;
  hint?: string;
  beside?: JSX.Element;
  note?: JSX.Element;
  leading?: JSX.Element;
  aside?: JSX.Element;
  /** What stands after the switch. */
  after?: JSX.Element;
  large?: boolean;
  dimmed?: boolean;
  checked: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  onChange: (on: boolean) => void;
}): JSX.Element {
  return (
    <Row testID={props.testID} label={props.label} hint={props.hint} beside={props.beside} note={props.note} leading={props.leading} large={props.large} dimmed={props.dimmed}>
      {props.aside}
      <AppSwitch
        testID={props.switchTestID}
        checked={props.checked}
        disabled={props.disabled}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        onChange={props.onChange}
      />
      {props.after}
    </Row>
  );
}

export function SelectBox<T extends string>(props: {
  testID?: string;
  optionTestIDPrefix?: string;
  label: string;
  value: T;
  options: ReadonlyArray<AppSelectOption<T>>;
  placeholder?: string;
  disabled?: boolean;
  width?: number;
  /** As wide as its place. */
  fill?: boolean;
  onChange: (value: T) => void;
}): JSX.Element {
  return (
    <AppSelect
      testID={props.testID}
      optionTestIDPrefix={props.optionTestIDPrefix}
      accessibilityLabel={props.label}
      value={props.value}
      options={props.options}
      placeholder={props.placeholder}
      disabled={props.disabled}
      align="end"
      minWidth={props.width ?? 160}
      triggerStyle={{ maxWidth: "100%", ...(props.fill ? { width: "100%" } : props.width ? { width: props.width } : {}) }}
      onChange={props.onChange}
    />
  );
}

export function RoundIconButton(props: {
  testID?: string;
  icon: IconName;
  label: string;
  size?: number;
  iconSize?: number;
  disabled?: boolean;
  spinning?: boolean;
  danger?: boolean;
  onPress?: () => void;
}): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={beatriceTooltip(props.label)}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={props.disabled ? undefined : { backgroundColor: paint.hover() }}
      style={{
        width: props.size ?? 28,
        height: props.size ?? 28,
        flexShrink: 0,
        borderRadius: RADIUS.full,
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? 0.4 : 1,
      }}
    >
      <Spinner icon={props.icon} size={props.iconSize ?? 14} spinning={Boolean(props.spinning)} color={props.danger ? paint.error() : paint.tertiary()} />
    </Button>
  );
}

export function TextField(props: {
  testID?: string;
  label?: string;
  value: string;
  placeholder?: string;
  size?: "sm" | "md";
  /** The lighter fill, for fields on a white dialog. */
  onPanel?: boolean;
  lines?: number;
  mono?: boolean;
  secret?: boolean;
  disabled?: boolean;
  error?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  inputRef?: (node: InputRef) => void;
  onChange: (value: string) => void;
  onBlur?: () => void;
  onSubmit?: () => void;
}): JSX.Element {
  const shown = signal(false);
  const small = () => props.size === "sm";
  return (
    <View style={{ position: "relative", minWidth: 0, width: "100%" }}>
      <Input
        autoCorrect={false}
        testID={props.testID}
        ref={props.inputRef}
        accessibilityLabel={props.label ?? props.placeholder}
        multiline={Boolean(props.lines)}
        masked={Boolean(props.secret) && !shown()}
        disabled={props.disabled}
        autoFocus={props.autoFocus}
        maxLength={props.maxLength}
        value={props.value}
        placeholder={props.placeholder}
        onChange={({ value }) => props.onChange(value)}
        onBlur={props.onBlur}
        onSubmit={props.onSubmit}
        style={{
          ...(props.lines ? { height: props.lines * 20 + 18, paddingVertical: SPACE["2"], lineHeight: 20 } : { height: small() ? 32 : 36 }),
          paddingLeft: small() || props.lines ? SPACE["3"] : SPACE["4"],
          paddingRight: props.secret ? 36 : small() || props.lines ? SPACE["3"] : SPACE["4"],
          borderRadius: props.lines ? RADIUS.xl : RADIUS.full,
          borderWidth: 1,
          borderColor: props.error ? paint.error() : paint.inputBorder(),
          backgroundColor: props.onPanel ? themeColor("settings-input-bg", t().chatInputBg) : paint.elevated(),
          fontSize: small() ? FONT.xs : FONT["13"],
          ...(props.mono ? { fontFamily: FONT_CODE } : {}),
          color: themeColor("settings-input-text", t().textPrimary),
          placeholderColor: themeColor("settings-input-placeholder", t().textTertiary),
          caretColor: themeColor("caret-accent", t().accentBg),
          opacity: props.disabled ? 0.6 : 1,
        }}
      />
      <If when={props.secret}>
        <View style={{ position: "absolute", right: 8, top: 0, height: small() ? 32 : 36, justifyContent: "center" }}>
          <RoundIconButton
            icon={shown() ? "eye-off" : "eye"}
            size={24}
            label={tr(shown() ? "settings.apiKey.hideKey" : "settings.apiKey.showKey")}
            onPress={() => shown.set(!shown())}
          />
        </View>
      </If>
    </View>
  );
}

/** A label above a field, with a hint or an error below it. */
export function Field(props: { label: string; hint?: string; error?: string; required?: boolean; aside?: JSX.Element; children: JSX.Element }): JSX.Element {
  return (
    <View style={{ gap: 6, minWidth: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
        <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{props.required ? `${props.label} *` : props.label}</Text>
        {props.aside}
      </View>
      {props.children}
      <If when={props.error || props.hint}>
        {(text) => <Hint text={text()} size={FONT["11"]} color={props.error ? paint.error() : paint.tertiary()} />}
      </If>
    </View>
  );
}

/** A number the user types; it is taken when the field is left, within its limits. */
export function NumberField(props: {
  testID?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}): JSX.Element {
  const typed = signal<string | null>(null);
  const commit = (): void => {
    const raw = typed();
    typed.set(null);
    if (raw === null || raw.trim() === "") return;
    const number = Math.trunc(Number(raw));
    if (!Number.isFinite(number)) return;
    const value = Math.max(props.min, Math.min(props.max, number));
    if (value !== props.value) props.onChange(value);
  };
  const step = (by: 1 | -1): void => {
    typed.set(null);
    const value = Math.max(props.min, Math.min(props.max, props.value + by));
    if (value !== props.value) props.onChange(value);
  };
  return (
    <View
      style={{
        width: 96,
        height: 36,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: SPACE["4"],
        paddingRight: SPACE["2"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: paint.inputBorder(),
        backgroundColor: paint.elevated(),
        opacity: props.disabled ? 0.6 : 1,
      }}
    >
      <Input
        autoCorrect={false}
        testID={props.testID}
        accessibilityLabel={props.label}
        disabled={props.disabled}
        value={typed() ?? String(props.value)}
        onChange={({ value }) => typed.set(value)}
        onBlur={commit}
        onSubmit={commit}
        style={{ flex: 1, minWidth: 0, height: 34, padding: 0, borderWidth: 0, backgroundColor: "transparent", fontSize: FONT["13"], color: paint.primary() }}
      />
      <View>
        <Each of={[1, -1] as const} key={(by) => String(by)}>
          {(by) => (
            <Button
              testID={props.testID ? `${props.testID}-${by() > 0 ? "up" : "down"}` : undefined}
              disabled={props.disabled}
              onPress={() => step(by())}
              hoverStyle={{ backgroundColor: paint.hover() }}
              style={{ width: 18, height: 14, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.sm }}
            >
              <Icon name={by() > 0 ? "chevron-up" : "chevron-down"} size={11} color={paint.tertiary()} />
            </Button>
          )}
        </Each>
      </View>
    </View>
  );
}

export function RangeSlider(props: {
  testID?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}): JSX.Element {
  return (
    <View style={{ flex: 1, minWidth: 80, opacity: props.disabled ? 0.5 : 1 }}>
      <Slider
        testID={props.testID}
        accessibilityLabel={props.label}
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        disabled={props.disabled}
        onChange={({ value }) => {
          if (typeof value === "number") props.onChange(value);
        }}
        trackStyle={{ height: 24, justifyContent: "center" }}
        indicatorStyle={{ height: 6, borderRadius: RADIUS.full, backgroundColor: themeColor("slider-track", t().borderDefault) }}
        rangeStyle={{ borderRadius: RADIUS.full, backgroundColor: themeColor("slider-fill", t().accentBg) }}
        thumbStyle={{ width: 16, height: 16, borderRadius: RADIUS.full, backgroundColor: themeColor("slider-thumb", t().textPrimary) }}
      />
    </View>
  );
}

export function Chip(props: { text: string; color?: string; fill?: string; tip?: string; testID?: string }): JSX.Element {
  return (
    <View tooltip={props.tip ? beatriceTooltip(props.tip) : undefined} style={{ flexShrink: 0, paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, backgroundColor: props.fill ?? paint.chip() }}>
      <Text testID={props.testID} style={{ fontSize: FONT["11"], color: props.color ?? paint.secondary() }}>
        {props.text}
      </Text>
    </View>
  );
}

/** Reads something in the middle of an otherwise empty place. */
export function Waiting(props: { text: string; testID?: string }): JSX.Element {
  return (
    <View testID={props.testID} style={{ paddingVertical: SPACE["8"], flexDirection: "row", justifyContent: "center", alignItems: "center", gap: SPACE["2"] }}>
      <Spinner size={14} spinning />
      <Hint text={props.text} size={FONT["13"]} color={paint.tertiary()} />
    </View>
  );
}

export interface TableColumn {
  title: string;
  /** Shown over the title. */
  tip?: string;
  width?: number;
  align?: "left" | "right";
}

/** A table whose first column takes the room the others leave; narrow places scroll it sideways. */
export function Table<T>(props: {
  testID?: string;
  columns: readonly TableColumn[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** One cell per column. */
  cells: (row: () => T, index: () => number) => readonly JSX.Element[];
  onPress?: (row: T) => (() => void) | undefined;
  firstWidth?: number;
  /** No line under the last row. */
  lastOpen?: boolean;
}): JSX.Element {
  const cellStyle = (column: TableColumn, index: number) => ({
    ...(index === 0 ? { flex: 1, minWidth: props.firstWidth ?? 160 } : { width: column.width ?? 88, flexShrink: 0 }),
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: (column.align ?? (index === 0 ? "left" : "right")) === "left" ? ("flex-start" as const) : ("flex-end" as const),
    gap: 6,
  });
  const rowStyle = () => ({ flexDirection: "row" as const, alignItems: "center" as const, gap: SPACE["3"], borderBottomWidth: 1, borderColor: paint.border() });
  const minWidth = () => props.columns.reduce((sum, column, index) => sum + (index === 0 ? (props.firstWidth ?? 160) : (column.width ?? 88)) + 12, 0);
  return (
    <Scroll horizontal testID={props.testID} style={{ width: "100%" }} contentStyle={{ flexGrow: 1, minWidth: minWidth() }}>
      <View style={{ flexGrow: 1, minWidth: minWidth() }}>
        <View style={{ ...rowStyle(), paddingBottom: SPACE["2"] }}>
          <Each of={props.columns} key="index">
            {(column, index) => (
              <View tooltip={column().tip ? beatriceTooltip(column().tip!) : undefined} style={cellStyle(column(), index())}>
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary(), numberOfLines: 1 }}>{column().title}</Text>
              </View>
            )}
          </Each>
        </View>
        {/* A row has as many cells as there were columns when it was made. */}
        <Each of={[props.columns.length]} key={(count) => String(count)}>
          {() => (
            <Each of={props.rows} key={props.rowKey}>
              {(row, index) => {
                const press = () => props.onPress?.(row());
                // As they are now: they change under a row that is about to go.
                const columns = props.columns;
                const line = props.cells(row, index).map((cell, at) => <View style={cellStyle(columns[at]!, at)}>{cell}</View>);
                const style = () => ({ ...rowStyle(), paddingVertical: SPACE["2"], ...(props.lastOpen && index() === props.rows.length - 1 ? { borderBottomWidth: 0 } : {}) });
                // Rows with buttons of their own are not buttons themselves.
                if (!props.onPress) return <View style={style()}>{line}</View>;
                return (
                  <Button disabled={!press()} onPress={() => press()?.()} hoverStyle={press() ? { backgroundColor: paint.hover() } : undefined} style={style()}>
                    {line}
                  </Button>
                );
              }}
            </Each>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

export function TableText(props: { text: string; strong?: boolean; quiet?: boolean }): JSX.Element {
  return (
    <Text
      style={{
        minWidth: 0,
        flexShrink: 1,
        fontSize: FONT["13"],
        fontWeight: props.strong ? WEIGHT.medium : WEIGHT.normal,
        color: props.quiet ? paint.tertiary() : paint.primary(),
        numberOfLines: 1,
        textOverflow: "ellipsis",
      }}
    >
      {props.text}
    </Text>
  );
}

/** Says that something could not be read, with a way to try again. */
export function Notice(props: { testID?: string; text: string; retry?: string; busy?: boolean; onRetry?: () => void }): JSX.Element {
  return (
    <View
      testID={props.testID}
      role="alert"
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: SPACE["2"],
        paddingHorizontal: SPACE["3"],
        paddingVertical: SPACE["2"],
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: paint.border(),
        backgroundColor: paint.elevated(),
      }}
    >
      <Icon name="circle-alert" size={14} color={paint.error()} />
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 0 }}>
        <Hint text={props.text} size={FONT["13"]} color={paint.primary()} />
      </View>
      <If when={props.onRetry}>
        <PillButton testID={props.testID ? `${props.testID}-retry` : undefined} size="sm" label={props.retry ?? tr("awbOffline.retry")} disabled={props.busy} onPress={props.onRetry} />
      </If>
    </View>
  );
}

export function SearchField(props: { testID?: string; value: string; placeholder: string; autoFocus?: boolean; onChange: (value: string) => void }): JSX.Element {
  return (
    <View style={{ position: "relative", justifyContent: "center" }}>
      <Input
        autoCorrect={false}
        testID={props.testID}
        accessibilityLabel={props.placeholder}
        autoFocus={props.autoFocus}
        value={props.value}
        placeholder={props.placeholder}
        onChange={({ value }) => props.onChange(value)}
        style={{
          height: 36,
          paddingLeft: 34,
          paddingRight: SPACE["3"],
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: paint.inputBorder(),
          backgroundColor: paint.elevated(),
          fontSize: FONT["13"],
          color: themeColor("settings-input-text", t().textPrimary),
          placeholderColor: themeColor("settings-input-placeholder", t().textTertiary),
        }}
      />
      <View style={{ position: "absolute", left: SPACE["3"], pointerEvents: "none" }}>
        <Icon name="search" size={14} color={paint.tertiary()} />
      </View>
    </View>
  );
}

export function Checkbox(props: { testID?: string; label: string; /** For a box without a label. */ accessibilityLabel?: string; hint?: string; checked: boolean; /** Some of what it stands for is chosen. */ mixed?: boolean; disabled?: boolean; /** In a row with others: as wide as its label, in small text. */ inline?: boolean; onChange: (on: boolean) => void }): JSX.Element {
  const marked = () => props.checked || props.mixed;
  return (
    <Button
      testID={props.testID}
      role="checkbox"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ checked: props.checked }}
      disabled={props.disabled}
      onPress={() => props.onChange(!props.checked)}
      hoverStyle={props.disabled ? undefined : { backgroundColor: paint.hover() }}
      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], padding: SPACE["1"], borderRadius: RADIUS.md, opacity: props.disabled ? 0.5 : 1 }}
    >
      <View
        style={{
          width: 16,
          height: 16,
          flexShrink: 0,
          borderRadius: 4,
          borderWidth: marked() ? 0 : 1,
          borderColor: paint.tertiary(),
          backgroundColor: marked() ? themeColor("accent-cta-bg-pure", t().accentBg) : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <If when={marked()}>
          <Icon name={props.checked ? "check" : "minus"} size={12} color={themeColor("accent-pure-cta-fg", t().accentFg)} />
        </If>
      </View>
      <If when={props.label}>
        <View style={props.inline ? { flexShrink: 1, minWidth: 0 } : { flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: props.inline ? FONT.xs : FONT["13"], color: props.inline ? paint.secondary() : paint.primary() }}>{props.label}</Text>
          <If when={props.hint}>{(hint) => <Hint text={hint()} />}</If>
        </View>
      </If>
    </Button>
  );
}
