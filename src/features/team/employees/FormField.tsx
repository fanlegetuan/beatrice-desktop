/**
 * [INPUT]:  Names, explanations and controls of a form.
 * [OUTPUT]: A section with its title over a card, and the rows of the card: the name in a column of 200 px, the control in the
 *           rest of the width; where both do not fit the control goes below.
 * [POS]:    `src/features/team/employees/`, also for templates. Upstream: `employees/EmployeeForm.tsx` (`FormSection`, `Field`).
 */
import { Text, View, type InputRef, type JSX } from "nsh";
import { Input } from "nsh/base";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { Card, FieldTitle, Hint, paint } from "../../settings/SettingsKit";

export function FormSection(props: { testID?: string; title?: string; hint?: string; children?: JSX.Element }): JSX.Element {
  return (
    <View testID={props.testID} style={{ gap: SPACE["2"] }}>
      <If when={props.title}>
        {(title) => (
          <View>
            <Text style={{ fontSize: FONT.sm, lineHeight: 20, fontWeight: WEIGHT.medium, color: paint.title() }}>{title()}</Text>
            <If when={props.hint}>{(hint) => <Hint text={hint()} />}</If>
          </View>
        )}
      </If>
      <Card>{props.children}</Card>
    </View>
  );
}

/** `stack` puts a large control below its name, over the whole width. */
export function FormField(props: { testID?: string; label: string; hint?: string; stack?: boolean; children?: JSX.Element }): JSX.Element {
  return (
    <View
      testID={props.testID}
      style={{
        ...(props.stack ? {} : { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start" }),
        columnGap: SPACE["4"],
        rowGap: SPACE["2"],
        paddingHorizontal: SPACE["4"],
        paddingVertical: SPACE["3.5"],
      }}
    >
      <View style={{ ...(props.stack ? {} : { width: 200, paddingTop: 6 }), gap: 2 }}>
        <FieldTitle text={props.label} />
        <If when={props.hint}>{(hint) => <Hint text={hint()} />}</If>
      </View>
      <View style={{ ...(props.stack ? {} : { flexGrow: 1, flexShrink: 1, flexBasis: 240 }), minWidth: 0 }}>{props.children}</View>
    </View>
  );
}

/** The fields of these forms have small corners, unlike those of the settings. */
export function FormInput(props: {
  testID?: string;
  label: string;
  value: string;
  placeholder?: string;
  small?: boolean;
  mono?: boolean;
  secret?: boolean;
  /** Several lines: the least height. */
  height?: number;
  width?: number;
  disabled?: boolean;
  error?: boolean;
  maxLength?: number;
  autoFocus?: boolean;
  inputRef?: (node: InputRef) => void;
  onChange: (value: string) => void;
  onBlur?: () => void;
}): JSX.Element {
  const t = () => activeTheme().tokens;
  return (
    <Input
      autoCorrect={false}
      testID={props.testID}
      ref={props.inputRef}
      accessibilityLabel={props.label}
      multiline={Boolean(props.height)}
      masked={Boolean(props.secret)}
      disabled={props.disabled}
      autoFocus={props.autoFocus}
      maxLength={props.maxLength}
      value={props.value}
      placeholder={props.placeholder}
      onChange={({ value }) => props.onChange(value)}
      onBlur={props.onBlur}
      style={{
        width: props.width ?? "100%",
        ...(props.height ? { minHeight: props.height, paddingVertical: SPACE["2"], lineHeight: 21 } : { height: props.small ? 32 : 36 }),
        paddingHorizontal: SPACE["3"],
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: props.error ? paint.error() : paint.border(),
        backgroundColor: paint.elevated(),
        fontSize: FONT["13"],
        ...(props.mono ? { fontFamily: FONT_CODE } : {}),
        color: paint.primary(),
        placeholderColor: paint.tertiary(),
        caretColor: themeColor("caret-accent", t().accentBg),
        opacity: props.disabled ? 0.6 : 1,
      }}
    />
  );
}

/** What is wrong with the field above. */
export function FieldError(props: { testID?: string; text: string | null | undefined }): JSX.Element {
  return (
    <If when={props.text}>
      {(text) => (
        <View role="alert" style={{ paddingTop: 6 }}>
          <Hint testID={props.testID} text={text()} color={paint.error()} />
        </View>
      )}
    </If>
  );
}

/** Characters typed of those allowed. Nothing is cut off: too many are said to be too many. Upstream: `components/LengthLimit.tsx`. */
export function LengthNote(props: { value: string; max: number; tooLong: string }): JSX.Element {
  const over = () => props.value.length > props.max;
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: SPACE["2"], paddingTop: 4 }}>
      <Hint size={FONT["11"]} text={over() ? props.tooLong : ""} color={paint.error()} />
      <Hint size={FONT["11"]} text={`${props.value.length} / ${props.max}`} color={over() ? paint.error() : paint.secondary()} />
    </View>
  );
}
