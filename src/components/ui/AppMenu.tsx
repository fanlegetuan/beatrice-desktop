import { Text, View, signal, type JSX } from "nsh";
import { ContextMenu, Menu, MenuItem, MenuSeparator, Submenu, type Align, type OpenChangeReason, type Placement } from "nsh/base";
import { activeTheme } from "../../theme/themeStore";
import { Icon, type IconName } from "../Icon";
import { themeShadow } from "../../theme/elevation";

export interface AppMenuProps {
  testID?: string;
  open?: boolean | null;
  placement?: Placement;
  align?: Align;
  offset?: number;
  popupStyle?: Record<string, unknown>;
  trigger: JSX.Element;
  children?: JSX.Element;
  onOpenChange?: (event: { open: boolean; reason: OpenChangeReason }) => void;
}

const popupLook = () => ({
  minWidth: 168,
  padding: 4,
  borderRadius: 10,
  borderWidth: 1,
  borderColor: activeTheme().tokens.borderDefault,
  backgroundColor: activeTheme().tokens.surfaceElevated,
  gap: 2,
  boxShadow: themeShadow("menu"),
});

/** The same menu on a right click on `row`. */
export function AppContextMenu(props: { testID?: string; row: JSX.Element; disabled?: boolean; children?: JSX.Element }): JSX.Element {
  const open = signal(false);
  return (
    <ContextMenu testID={props.testID} open={open()} onOpenChange={({ open: next }) => open.set(next && !props.disabled)} offset={2} margin={8} popupStyle={popupLook()} trigger={props.row}>
      {props.children}
    </ContextMenu>
  );
}

/**
 * An item of a menu that opens another menu beside it. Its trigger is a plain view: `Submenu` makes it an item itself. A `MenuItem`
 * there would be a second item in the same place, which closes the whole menu when it is pressed and the submenu when it is pointed at.
 */
export function AppSubmenu(props: { testID?: string; icon?: IconName; label: string; disabled?: boolean; children?: JSX.Element }): JSX.Element {
  const open = signal(false);
  const color = () => (props.disabled ? activeTheme().tokens.textTertiary : activeTheme().tokens.textPrimary);
  const lit = () => (props.disabled ? {} : { backgroundColor: activeTheme().tokens.surfaceHover });
  return (
    <Submenu
      disabled={props.disabled}
      offset={2}
      onOpenChange={({ open: next }) => open.set(next)}
      trigger={
        <View testID={props.testID} accessibilityLabel={props.label} hoverStyle={lit()} focusStyle={lit()} style={{ height: 30, paddingHorizontal: 10, borderRadius: 8, flexDirection: "row", alignItems: "center", gap: 8, ...(open() ? lit() : {}) }}>
          <If when={props.icon}>{(name) => <Icon name={name()} size={13} color={color()} />}</If>
          <Text style={{ flex: 1, fontSize: 12, fontWeight: "500", color: color() }}>{props.label}</Text>
          <Icon name="chevron-right" size={12} color={activeTheme().tokens.textTertiary} />
        </View>
      }
    >
      {props.children}
    </Submenu>
  );
}

/** Beatrice-themed dropdown Menu over `nsh/base` Menu. */
export function AppMenu(props: AppMenuProps) {
  return (
    <Menu
      testID={props.testID}
      open={props.open}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "end"}
      offset={props.offset ?? 6}
      trigger={props.trigger}
      onOpenChange={props.onOpenChange}
      popupStyle={{
        ...popupLook(),
        ...props.popupStyle,
      }}
    >
      {props.children}
    </Menu>
  );
}

/** Menu action row with optional icon and destructive styling. */
export function AppMenuItem(props: {
  testID?: string;
  icon?: IconName;
  /** Instead of the icon: a face. */
  picture?: () => JSX.Element;
  label: string;
  /** At the right end, in grey. */
  note?: string;
  /** What it does, below its name. */
  about?: string;
  destructive?: boolean;
  disabled?: boolean;
  itemStyle?: Record<string, unknown>;
  labelStyle?: Record<string, unknown>;
  onSelect: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const fg = () =>
    props.disabled
      ? tokens().textTertiary
      : props.destructive
        ? tokens().destructive
        : tokens().textPrimary;

  return (
    <MenuItem
      testID={props.testID}
      destructive={props.destructive}
      disabled={props.disabled}
      onSelect={props.onSelect}
      hoverStyle={{ backgroundColor: tokens().surfaceHover }}
      style={{
        ...(props.about ? { paddingVertical: 6 } : { height: 30 }),
        paddingHorizontal: 10,
        borderRadius: 8,
        flexDirection: "row",
        alignItems: props.about ? "flex-start" : "center",
        gap: 8,
        ...props.itemStyle,
      }}
    >
      <If when={props.icon ?? null}>
        {(name) => <Icon name={name()} size={13} color={fg()} />}
      </If>
      <If when={props.picture}>{(picture) => picture()()}</If>
      <If when={props.about} else={<Text style={{ fontSize: 12, fontWeight: "500", color: fg(), ...props.labelStyle }}>{props.label}</Text>}>
        {(about) => (
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 13, lineHeight: 18, color: fg(), ...props.labelStyle }}>{props.label}</Text>
            <Text style={{ fontSize: 11, lineHeight: 16, color: tokens().textSecondary }}>{about()}</Text>
          </View>
        )}
      </If>
      <If when={props.note}>
        <Text style={{ marginLeft: "auto", paddingLeft: 12, fontSize: 11, color: tokens().textTertiary }}>{props.note}</Text>
      </If>
    </MenuItem>
  );
}

/** Divider line inside `AppMenu`. */
export function AppMenuSeparator() {
  return (
    <MenuSeparator
      style={{
        height: 1,
        marginVertical: 3,
        marginHorizontal: 6,
        backgroundColor: activeTheme().tokens.borderSubtle,
      }}
    />
  );
}
