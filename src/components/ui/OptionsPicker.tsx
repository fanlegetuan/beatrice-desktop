/**
 * [INPUT]:  Options with a name, perhaps a picture, a note and a group.
 * [OUTPUT]: A list to choose from with a search field on top, by name or pinyin; walked with the arrow keys, chosen with Enter.
 *           Several may be chosen (`selected` is then a list and it stays open); a short one needs no search.
 * [POS]:    `src/components/ui/`. Upstream: `features/team/issues/pickers.tsx` (`OptionsPicker`).
 */
import { Scroll, Text, View, linkedSignal, signal, type JSX, type StyleProp, type ViewStyle } from "nsh";
import { Button, Input } from "nsh/base";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { matchesText } from "../../utils/pinyin";
import { Icon } from "../Icon";
import { AppPopover } from "./AppPopover";
import { bindListKeys, stepIn } from "./listKeys";

export interface PickerOption {
  value: string;
  label: string;
  /** A name it is found by as well. */
  alias?: string;
  icon?: () => JSX.Element;
  /** At the right end. */
  note?: string;
  group?: string;
  disabled?: boolean;
}

const tokens = () => activeTheme().tokens;
/** Of a long list (all time zones) so many rows are made at a time. */
const ROWS = 120;

export function OptionList(props: {
  testID: string;
  options: readonly PickerOption[];
  selected: string | readonly string[];
  searchable?: boolean;
  placeholder?: string;
  maxHeight?: number;
  onSelect: (value: string) => void;
}): JSX.Element {
  const query = signal("");
  const marked = signal(-1);
  const composing = signal(false);
  const shown = () => props.options.filter((option) => matchesText(option.label, query()) || (option.alias !== undefined && matchesText(option.alias, query())));
  const live = () => shown().filter((option) => !option.disabled);
  const rows = linkedSignal(() => {
    void query();
    return ROWS;
  });
  const made = () => shown().slice(0, rows());
  bindListKeys(() => true, { step: (by) => marked.set(stepIn(marked(), by, Math.min(live().length, rows()))), composing });
  const submit = (): void => {
    const pick = marked() >= 0 ? live()[marked()] : live().length === 1 ? live()[0] : undefined;
    if (pick && !composing()) props.onSelect(pick.value);
  };
  return (
    <View testID={props.testID} style={{ gap: SPACE["1"] }}>
      <If when={props.searchable !== false}>
        <Input
          autoCorrect={false}
          testID={`${props.testID}-search`}
          autoFocus
          accessibilityLabel={props.placeholder ?? tr("teamIssues.picker.search")}
          placeholder={props.placeholder ?? tr("teamIssues.picker.search")}
          value={query()}
          onChange={({ value }) => {
            query.set(value);
            marked.set(value.trim() && live().length > 0 ? 0 : -1);
          }}
          onCompositionChange={({ composing: now }) => composing.set(now)}
          onSubmit={submit}
          style={{
            height: 32,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: "transparent",
            fontSize: FONT["13"],
            color: themeColor("text-primary", tokens().textPrimary),
            placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
          }}
        />
      </If>
      <Scroll
        style={{ maxHeight: props.maxHeight ?? 320 }}
        contentStyle={{ gap: 2 }}
        onScroll={({ offset, contentSize, size }) => {
          if (rows() < shown().length && offset.y + size.height > contentSize.height - 400) rows.set(rows() + ROWS);
        }}
      >
        <Each of={made()} key={(option) => option.value}>
          {(option, index) => {
            const on = () => (typeof props.selected === "string" ? option().value === props.selected : props.selected.includes(option().value));
            const lit = () => marked() >= 0 && live()[marked()]?.value === option().value;
            return (
              <View>
                <If when={option().group && option().group !== shown()[index() - 1]?.group}>
                  <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {option().group}
                  </Text>
                </If>
                <Button
                  testID={`${props.testID}-option-${option().value}`}
                  role="option"
                  accessibilityState={{ selected: on() }}
                  disabled={option().disabled}
                  onPress={() => props.onSelect(option().value)}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    minHeight: 34,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.md,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["2"],
                    opacity: option().disabled ? 0.5 : 1,
                    backgroundColor: lit() ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
                  }}
                >
                  <If when={option().icon}>{(icon) => icon()()}</If>
                  <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>{option().label}</Text>
                  <If when={option().note}>
                    <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>{option().note}</Text>
                  </If>
                  <If when={on()}>
                    <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                  </If>
                </Button>
              </View>
            );
          }}
        </Each>
        <If when={shown().length === 0}>
          <Text testID={`${props.testID}-none`} style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["3"], textAlign: "center", fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("teamIssues.picker.empty")}
          </Text>
        </If>
      </Scroll>
    </View>
  );
}

/** The list in a popup under `trigger`. */
export function OptionsPicker(props: {
  testID: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: JSX.Element;
  options: readonly PickerOption[];
  selected: string | readonly string[];
  searchable?: boolean;
  placeholder?: string;
  /** The box around the trigger, as its row lays it out. */
  style?: StyleProp<ViewStyle>;
  width?: number;
  align?: "start" | "end";
  placement?: "top" | "bottom";
  onSelect: (value: string) => void;
}): JSX.Element {
  return (
    <AppPopover
      open={props.open}
      onOpenChange={({ open }) => props.onOpenChange(open)}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "start"}
      style={props.style}
      popupStyle={{ width: props.width ?? 300, padding: SPACE["1.5"] }}
      trigger={props.trigger}
    >
      <OptionList
        testID={props.testID}
        options={props.options}
        selected={props.selected}
        searchable={props.searchable}
        placeholder={props.placeholder}
        onSelect={(value) => {
          if (typeof props.selected === "string") props.onOpenChange(false);
          props.onSelect(value);
        }}
      />
    </AppPopover>
  );
}
