/**
 * [INPUT]:  Titles, notes and rows of the parts of an employee's page.
 * [OUTPUT]: The heading of a part, a list with a border whose rows name where an entry comes from, and the frame of an empty one.
 * [POS]:    `src/features/team/employees/`. Upstream: `EmployeeTabHeader.tsx`, `CapabilityList.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { Hint, paint } from "../../settings/SettingsKit";

export function TabHeader(props: { title: string; hint?: string; children?: JSX.Element }): JSX.Element {
  return (
    <View style={{ gap: SPACE["1"] }}>
      <View style={{ minHeight: 32, flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["3"], rowGap: SPACE["2"] }}>
        <Text style={{ flex: 1, minWidth: 80, fontSize: FONT.base, lineHeight: 24, fontWeight: WEIGHT.semibold, color: paint.title() }}>{props.title}</Text>
        {props.children}
      </View>
      <If when={props.hint}>{(hint) => <Hint text={hint()} />}</If>
    </View>
  );
}

export function EntryList(props: { testID?: string; children?: JSX.Element }): JSX.Element {
  return (
    <View testID={props.testID} style={{ borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), overflow: "hidden" }}>
      {props.children}
    </View>
  );
}

/** `renaming` puts the field in the place of the name. */
export function Entry(props: {
  testID?: string;
  first: boolean;
  name: string;
  renaming?: boolean;
  nameField?: () => JSX.Element;
  about: string;
  faded?: boolean;
  onPress?: () => void;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <View
      testID={props.testID}
      style={{
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["3"],
        paddingHorizontal: SPACE["4"],
        paddingVertical: SPACE["2.5"],
        borderTopWidth: props.first ? 0 : 1,
        borderColor: paint.cardBorder(),
      }}
    >
      <View style={{ flex: 1, minWidth: 0, opacity: props.faded ? 0.6 : 1 }}>
        <If
          when={props.renaming}
          else={
            <Button disabled={!props.onPress} onPress={props.onPress} hoverStyle={props.onPress ? { opacity: 0.7 } : undefined} style={{ alignItems: "flex-start" }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.name}</Text>
            </Button>
          }
        >
          {props.nameField?.()}
        </If>
        <Text style={{ fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.about}</Text>
      </View>
      {props.children}
    </View>
  );
}

/** Where an entry comes from, or its state. */
export function Mark(props: { text: string }): JSX.Element {
  return (
    <View style={{ flexShrink: 0, paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border() }}>
      <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>{props.text}</Text>
    </View>
  );
}

export function EmptyFrame(props: { text: string; error?: boolean; testID?: string }): JSX.Element {
  return (
    <View
      testID={props.testID}
      role={props.error ? "alert" : undefined}
      style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["5"], borderRadius: RADIUS.xl, borderWidth: 1, borderStyle: "dashed", borderColor: paint.cardBorder() }}
    >
      <Hint size={FONT["13"]} text={props.text} color={props.error ? paint.error() : paint.secondary()} />
    </View>
  );
}
