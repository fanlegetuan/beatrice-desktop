/**
 * [INPUT]:  Values of a form and what to do when they change.
 * [OUTPUT]: The controls of an automation: `GroupLabel`, `FieldLabel`, `FieldButton` (opens a list), `Segments`, `TimeField` (hour and
 *           minute apart), `NumberField`, `Pick` (a short list).
 * [POS]:    `src/features/team/`, for `AutopilotDialog.tsx` and `AutopilotScheduleEditor.tsx`. Upstream: `autopilots/ScheduleEditor.tsx`,
 *           `components/ui/segmented-control.tsx`.
 */
import { Text, View, cleanup, computed, effect, keymap, linkedSignal, signal, untracked, type InputRef, type JSX, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { OptionsPicker } from "../../components/ui";
import { tr } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { pad2 as pad } from "../../utils/values";
import { paint } from "../settings/SettingsKit";
import { stepNumber } from "./autopilotScheduleModel";

/** Which list is open; a dialog closes it first when Escape is pressed. */
export type OpenList = Signal<string | null>;

const FIELD_HEIGHT = 36;
const placeholder = (): string => themeColor("text-placeholder", activeTheme().tokens.textTertiary);
/** What the column of settings looks like, for a label that lies over it. */
const columnOver = (): { backgroundColor: string; backgroundImage: string } => {
  const tint = themeColor("surface-hover-soft", activeTheme().tokens.surfaceCard);
  return { backgroundColor: themeColor("confirm-bg", activeTheme().tokens.surfaceElevated), backgroundImage: `linear-gradient(to top, ${tint}, ${tint})` };
};

/** The name of a group. `sticky`: it stays at the top of the scrolled column as long as its group is in sight. */
export function GroupLabel(props: { text: string; hint?: string; sticky?: boolean }): JSX.Element {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "baseline",
        gap: SPACE["2"],
        marginBottom: SPACE["2"],
        ...(props.sticky
          ? { position: "sticky", top: 0, zIndex: 2, marginHorizontal: -SPACE["5"], marginTop: -SPACE["2"], paddingHorizontal: SPACE["5"], paddingVertical: SPACE["2"], ...columnOver() }
          : {}),
      }}
    >
      <Text style={{ flexShrink: 0, fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: paint.primary() }}>{props.text}</Text>
      <If when={props.hint}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{props.hint}</Text>
      </If>
    </View>
  );
}

export function FieldLabel(props: { text: string }): JSX.Element {
  return <Text style={{ marginBottom: SPACE["1.5"], fontSize: FONT.xs, color: paint.secondary() }}>{props.text}</Text>;
}

/** As wide as its row: what is chosen, and an arrow. */
export function FieldButton(props: { testID?: string; label: string; name: string; empty?: boolean; icon?: () => JSX.Element; note?: string }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={`${props.name} ${props.label}`}
      hoverStyle={{ borderColor: themeColor("text-tertiary-stone", activeTheme().tokens.textTertiary) }}
      style={{
        width: "100%",
        height: FIELD_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        paddingHorizontal: SPACE["3"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: paint.border(),
        backgroundColor: paint.elevated(),
      }}
    >
      <If when={props.icon}>{(icon) => icon()()}</If>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, color: props.empty ? placeholder() : paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>
      <If when={props.note}>
        <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{props.note}</Text>
      </If>
      <Icon name="chevron-down" size={14} color={paint.tertiary()} />
    </Button>
  );
}

/** One of a few, side by side. */
export function Segments<T extends string>(props: {
  name: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; icon?: IconName; testID?: string }>;
  fullWidth?: boolean;
  /** Lower, for the head of a card. */
  dense?: boolean;
  onChange: (value: T) => void;
}): JSX.Element {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      role="radiogroup"
      accessibilityLabel={props.name}
      style={{ height: props.dense ? 26 : 32, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 2, padding: 2, borderRadius: RADIUS.full, backgroundColor: themeColor("segmented-track", tokens().surfaceChip) }}
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => {
          const on = () => props.value === option().value;
          const color = () => (on() ? paint.primary() : themeColor("segmented-option-fg", tokens().textSecondary));
          return (
            <Button
              testID={option().testID}
              role="radio"
              accessibilityState={{ checked: on() }}
              onPress={() => props.onChange(option().value)}
              hoverStyle={on() ? undefined : { backgroundColor: themeColor("segmented-hover-bg", tokens().surfaceHover) }}
              style={{
                ...(props.fullWidth ? { flex: 1 } : {}),
                height: props.dense ? 22 : 28,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: SPACE["1.5"],
                paddingHorizontal: SPACE["3"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: on() ? themeColor("segmented-selected-border", tokens().borderDefault) : "transparent",
                backgroundColor: on() ? themeColor("segmented-selected-bg", tokens().surfaceElevated) : "transparent",
                boxShadow: on() ? themeShadow("chipRaised") : undefined,
              }}
            >
              <If when={option().icon}>{(icon) => <Icon name={icon()} size={13} color={color()} />}</If>
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: color(), numberOfLines: 1 }}>{option().label}</Text>
            </Button>
          );
        }}
      </Each>
    </View>
  );
}

/** A field keeps the arrow keys for its text, so they are bound over it while it has the focus. */
function bindArrows(focused: () => boolean, keys: Partial<Record<"up" | "down" | "left" | "right", () => void>>): void {
  effect(() => {
    if (!focused()) return;
    const bound = Object.entries(keys).map(([key, act]) => keymap.bind(key, () => untracked(act), { when: "always", overFocused: true, repeat: true }));
    return () => bound.forEach((unbind) => unbind());
  });
}

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
/** So long a second digit belongs to the first. */
const SECOND_DIGIT_MS = 2_000;

/**
 * The hour and the minute apart. Two digits after each other make a number, after the hour it goes on with the minute; up and down count,
 * left and right change over, a pasted time fills both.
 */
export function TimeField(props: { testID: string; value: string; onChange: (time: string) => void }): JSX.Element {
  const nodes: { hour?: InputRef; minute?: InputRef } = {};
  const parts = (): { hour: number; minute: number } => {
    const [, hour = "0", minute = "0"] = TIME.exec(props.value) ?? [];
    return { hour: Number(hour), minute: Number(minute) };
  };
  const within = signal(false);

  const part = (of: "hour" | "minute"): JSX.Element => {
    const max = of === "hour" ? 23 : 59;
    const focused = signal(false);
    /** As typed, for the moment until the field shows the number again. */
    const typed = signal<string | null>(null);
    let first: { digit: string; until: number } | null = null;
    const value = () => parts()[of];
    const assign = (number: number): void => {
      const time = { ...parts(), [of]: number };
      props.onChange(`${pad(time.hour)}:${pad(time.minute)}`);
    };
    const step = (by: number) => (): void => {
      first = null;
      assign((value() + by + max + 1) % (max + 1));
      settle();
    };
    /** The whole is marked again, so that the next digit takes its place. */
    let timer: ReturnType<typeof setTimeout> | undefined;
    function settle(): void {
      clearTimeout(timer);
      timer = setTimeout(() => {
        typed.set(null);
        if (focused()) nodes[of]?.setSelection(0, 2);
      }, 0);
    }
    cleanup(() => clearTimeout(timer));
    const change = (text: string): void => {
      const before = pad(value());
      typed.set(text);
      settle();
      const pasted = TIME.exec(text.trim()) ?? TIME.exec(text.replace(before, "").trim());
      if (pasted) {
        first = null;
        props.onChange(`${pad(Number(pasted[1]))}:${pasted[2]}`);
        return;
      }
      if (text === "") {
        first = null;
        assign(0);
        return;
      }
      if (!/^\d{1,3}$/.test(text)) return;
      // Put in beside the number instead of in its place: the one digit that is new.
      const added = text.length === 3 ? [0, 1, 2].find((at) => text.slice(0, at) + text.slice(at + 1) === before) : undefined;
      const digit = added === undefined ? text : text[added]!;
      if (digit.length > 1) {
        first = null;
        assign(Math.min(max, Number(digit)));
      } else if (first && first.until > Date.now()) {
        assign(Math.min(max, Number(first.digit + digit)));
        first = null;
        if (of === "hour") nodes.minute?.focus();
      } else {
        assign(Number(digit));
        first = { digit, until: Date.now() + SECOND_DIGIT_MS };
      }
    };
    bindArrows(focused, {
      up: step(1),
      down: step(-1),
      ...(of === "hour" ? { right: () => nodes.minute?.focus() } : { left: () => nodes.hour?.focus() }),
    });
    return (
      <Input
        autoCorrect={false}
        ref={(node) => void (nodes[of] = node)}
        testID={`${props.testID}-${of}`}
        accessibilityLabel={tr(`teamAutopilots.schedule.${of}`)}
        value={typed() ?? pad(value())}
        selectTextOnFocus
        onChange={({ value: text }) => change(text)}
        onFocus={() => {
          focused.set(true);
          within.set(true);
        }}
        onBlur={() => {
          first = null;
          typed.set(null);
          focused.set(false);
          within.set(false);
        }}
        style={{
          width: 32,
          height: 26,
          padding: 0,
          borderWidth: 0,
          borderRadius: RADIUS.sm,
          textAlign: "center",
          fontSize: FONT.base,
          fontWeight: WEIGHT.medium,
          fontVariant: ["tabular-nums"],
          color: paint.primary(),
          backgroundColor: focused() ? paint.hover() : "transparent",
        }}
      />
    );
  };

  return (
    <View
      testID={props.testID}
      accessibilityLabel={tr("teamAutopilots.schedule.time")}
      onPress={() => nodes.hour?.focus()}
      focusable={false}
      style={{
        flex: 1,
        height: FIELD_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: SPACE["3"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: within() ? paint.focus() : paint.border(),
        backgroundColor: paint.elevated(),
      }}
    >
      <View style={{ marginRight: SPACE["1.5"] }}>
        <Icon name="clock" size={14} color={paint.tertiary()} />
      </View>
      {part("hour")}
      <Text style={{ fontSize: FONT.sm, color: paint.secondary() }}>:</Text>
      {part("minute")}
    </View>
  );
}

/** A small number: up and down count and go round at the ends; one out of range is put right when the field is left. */
export function NumberField(props: { testID?: string; name: string; value: number; min: number; max: number; onChange: (value: number) => void }): JSX.Element {
  const saved = computed(() => props.value);
  const draft = linkedSignal(() => String(saved()));
  const focused = signal(false);
  const commit = (value: number): void => {
    draft.set(String(value));
    if (value !== props.value) props.onChange(value);
  };
  const step = (by: 1 | -1) => (): void => commit(stepNumber(Number.parseInt(draft(), 10), props.value, props.min, props.max, by));
  bindArrows(focused, { up: step(1), down: step(-1) });
  return (
    <Input
      autoCorrect={false}
      testID={props.testID}
      accessibilityLabel={props.name}
      value={draft()}
      onChange={({ value }) => {
        draft.set(value);
        const number = Number.parseInt(value, 10);
        if (!Number.isNaN(number) && number >= props.min && number <= props.max && number !== props.value) {
          props.onChange(number);
          draft.set(value);
        }
      }}
      onFocus={() => focused.set(true)}
      onBlur={() => {
        focused.set(false);
        const number = Number.parseInt(draft(), 10);
        commit(Number.isNaN(number) ? props.value : Math.min(props.max, Math.max(props.min, number)));
      }}
      style={{
        width: 64,
        height: FIELD_HEIGHT,
        flexShrink: 0,
        paddingHorizontal: SPACE["4"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: paint.border(),
        backgroundColor: paint.elevated(),
        fontSize: FONT.sm,
        fontVariant: ["tabular-nums"],
        color: paint.primary(),
      }}
    />
  );
}

/** One of a list that is short enough to be read. */
export function Pick<T extends string | number>(props: {
  id: string;
  lists: OpenList;
  name: string;
  value: T;
  options: readonly T[];
  text: (value: T) => string;
  width?: number;
  onChange: (value: T) => void;
}): JSX.Element {
  return (
    <OptionsPicker
      testID={props.id}
      searchable={false}
      style={props.width ? { width: props.width, flexShrink: 0 } : { flex: 1, minWidth: 0 }}
      width={176}
      open={props.lists() === props.id}
      onOpenChange={(open) => props.lists.set(open ? props.id : null)}
      options={props.options.map((value) => ({ value: String(value), label: props.text(value) }))}
      selected={String(props.value)}
      onSelect={(chosen) => {
        const value = props.options.find((option) => String(option) === chosen);
        if (value !== undefined) props.onChange(value);
      }}
      trigger={<FieldButton testID={`${props.id}-trigger`} name={props.name} label={props.text(props.value)} />}
    />
  );
}
