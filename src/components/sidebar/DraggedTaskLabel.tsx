/** What follows the pointer while a task is dragged: its name. For the lists of tasks in the sidebar and the rail. */
import { Text, View, type JSX } from "nsh";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { paint } from "../ui/SettingsPrimitives";

export function DraggedTaskLabel(props: { title: string }): JSX.Element {
  return (
    <View style={{ maxWidth: 240, paddingHorizontal: SPACE["3"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), boxShadow: themeShadow("menu") }}>
      <Text style={{ fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.title}</Text>
    </View>
  );
}
