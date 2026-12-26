/**
 * [INPUT]:  Which side of a view that scrolls sideways has more, and what scrolls there.
 * [OUTPUT]: `ScrollSideButton`: a round button in the middle of that side, over what scrolls.
 * [POS]:    `src/features/team/`, in the board (`IssueBoard.tsx`) and the table (`IssueTableViewCanvas.tsx`). Upstream: `useScrollEdges` in
 *           `issues/IssueViews.tsx`.
 */
import { View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { blend } from "../../theme/blend";
import { themeShadow } from "../../theme/elevation";
import { RADIUS, SPACE } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";

export function ScrollSideButton(props: { testID: string; left?: boolean; onPress: () => void }): JSX.Element {
  return (
    <View style={{ position: "absolute", top: 0, bottom: 0, zIndex: 5, justifyContent: "center", pointerEvents: "box-none", ...(props.left ? { left: SPACE["2"] } : { right: SPACE["2"] }) }}>
      <Button
        testID={props.testID}
        accessibilityLabel={tr(props.left ? "teamIssueViews.group.scrollLeft" : "teamIssueViews.group.scrollRight")}
        onPress={() => props.onPress()}
        hoverStyle={{ backgroundColor: blend(paint.primary(), paint.elevated(), 0.08) }}
        style={{ width: 32, height: 32, borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), boxShadow: themeShadow("chipRaised"), alignItems: "center", justifyContent: "center", pointerEvents: "auto" }}
      >
        <Icon name={props.left ? "chevron-left" : "chevron-right"} size={16} color={paint.secondary()} />
      </Button>
    </View>
  );
}
