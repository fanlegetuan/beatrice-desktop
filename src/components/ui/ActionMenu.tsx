/**
 * [INPUT]:  What can be done with something, as `MenuAction`s, asked for as the menu opens.
 * [OUTPUT]: The menu of a right click in the app's own look, each action with its icon, in place of the system's plain one:
 *           `ActionContextMenu` around the thing itself, `ActionMenuAt` at a place in a view that listens for the click itself.
 * [POS]:    `src/components/ui/`. Upstream: `ui/dropdown-menu.tsx`, `ui/menu-row.tsx`.
 */
import { Text, View, type JSX, type ViewStyle } from "nsh";
import { ContextMenu, Menu, MenuItem } from "nsh/base";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon, type IconName } from "../Icon";

export interface MenuAction {
  /** Tells it from the others, also in tests. */
  id: string;
  icon: IconName;
  label: string;
  onSelect: () => void;
}

const look = () => ({
  minWidth: 128,
  padding: SPACE["1"],
  borderRadius: RADIUS.xl,
  borderWidth: 1,
  borderColor: themeColor("cmd-palette-border", activeTheme().tokens.borderDefault),
  backgroundColor: themeColor("cmd-palette-bg", activeTheme().tokens.surfaceElevated),
  boxShadow: themeShadow("menu"),
});

function Rows(props: { testID: string; actions: () => readonly MenuAction[] }): JSX.Element {
  const color = () => themeColor("cmd-palette-item-text", activeTheme().tokens.textPrimary);
  return (
    <Each of={props.actions()} key={({ id }) => id}>
      {(action) => (
        <MenuItem
          testID={`${props.testID}-${action().id}`}
          onSelect={() => action().onSelect()}
          hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", activeTheme().tokens.surfaceHover) }}
          style={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.lg, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
        >
          <Icon name={action().icon} size={16} color={color()} />
          <Text style={{ fontSize: FONT.sm, lineHeight: 20, color: color(), numberOfLines: 1 }}>{action().label}</Text>
        </MenuItem>
      )}
    </Each>
  );
}

/** `style`: of what holds `children` in their place. */
export function ActionContextMenu(props: { testID: string; actions: () => readonly MenuAction[]; style?: ViewStyle; children: JSX.Element }): JSX.Element {
  return (
    <ContextMenu testID={props.testID} offset={2} margin={8} popupStyle={look()} style={props.style} trigger={props.children}>
      <Rows testID={props.testID} actions={props.actions} />
    </ContextMenu>
  );
}

/** Open while there is a place, which is one of the view that this is put into. */
export function ActionMenuAt(props: { testID: string; at: { x: number; y: number } | null; actions: () => readonly MenuAction[]; onClose: () => void }): JSX.Element {
  return (
    <If when={props.at}>
      {(at) => (
        <View style={{ position: "absolute", left: at().x, top: at().y, width: 0, height: 0 }}>
          <Menu
            testID={props.testID}
            open
            placement="bottom"
            align="start"
            offset={2}
            popupStyle={look()}
            onOpenChange={({ open }) => {
              if (!open) props.onClose();
            }}
            trigger={<View style={{ width: 0, height: 0, pointerEvents: "none" }} />}
          >
            <Rows testID={props.testID} actions={props.actions} />
          </Menu>
        </View>
      )}
    </If>
  );
}
