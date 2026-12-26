/**
 * [OUTPUT]: The head of a part of an issue's properties: its name, how many there are, an arrow, and what can be done with all of them.
 * [POS]:    `src/features/team/`, for `IssueSidebarSections.tsx` and its parts. Upstream: `issues/detail/SidebarSectionHeader.tsx`.
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";

export function SidebarSectionHeader(props: {
  testID?: string;
  title: string;
  count?: number;
  expanded: boolean;
  onToggle: () => void;
  /** At the right end, a part of the button. */
  mark?: unknown;
  trailing?: unknown;
}) {
  return (
    <View style={{ minHeight: 36, marginBottom: SPACE["1"], flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
      <Button
        testID={props.testID}
        accessibilityState={{ expanded: props.expanded }}
        onPress={props.onToggle}
        hoverStyle={{ backgroundColor: paint.hover() }}
        style={{ flex: 1, minWidth: 0, minHeight: 36, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}
      >
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: props.expanded ? paint.primary() : paint.secondary(), numberOfLines: 1 }}>{props.title}</Text>
        <If when={typeof props.count === "number"}>
          <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{String(props.count)}</Text>
        </If>
        <Icon name={props.expanded ? "chevron-down" : "chevron-right"} size={12} color={paint.tertiary()} />
        <If when={props.mark}>{props.mark as never}</If>
      </Button>
      <If when={Boolean(props.trailing)}>{props.trailing as never}</If>
    </View>
  );
}
