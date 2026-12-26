/**
 * [INPUT]:  `testID`, `escapeId`, `onClose`, optional `onEscape` / `onSubmitShortcut` / `onKeyDown` /
 *           `canDismiss`, and `cardStyle` for centered Team modals.
 * [OUTPUT]: Reusable `TeamDialogShell` encapsulating `<Dialog>`, `modalOverlayColor()`,
 *           `themeShadow("softPanel")`, `pushModalEscape`, and `Ctrl/⌘ + Enter` shortcut handling.
 *           Intended to mount inside `<If when={open()}>` so modal form signals reset naturally
 *           on mount without writing signals inside `effect()`.
 * [POS]:    Shared Team modal shell (`src/features/team/TeamDialogShell.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, effect, keymap, View, type JSX, type KeyEvent } from "nsh";
import { Dialog } from "nsh/base";
import { pushModalEscape } from "./modalEscapeRegistry";
import { modalOverlayColor, themeShadow } from "../../theme/elevation";
import { RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export interface TeamDialogShellProps {
  testID: string;
  escapeId: string;
  onClose: () => void;
  onEscape?: () => boolean;
  onSubmitShortcut?: () => void;
  onKeyDown?: (e: KeyEvent) => void;
  canDismiss?: () => boolean;
  overlayStyle?: () => Record<string, unknown>;
  cardStyle: () => Record<string, unknown>;
  children?: JSX.Element;
}

export function TeamDialogShell(props: TeamDialogShellProps) {
  const tokens = () => activeTheme().tokens;
  const allowDismiss = () => (props.canDismiss ? props.canDismiss() : true);

  const escape = () => {
    if (props.onEscape?.()) return true;
    if (allowDismiss()) props.onClose();
    return true;
  };
  effect(() => {
    const pop = pushModalEscape(props.escapeId, escape);
    cleanup(pop);
  });

  // A field with the focus keeps Ctrl/⌘+Enter to itself, so it is taken before.
  effect(() => {
    if (props.onSubmitShortcut) return keymap.bind("mod+enter", () => props.onSubmitShortcut?.(), { when: "always", overFocused: true });
  });

  return (
    <Dialog
      open={true}
      // It would go by itself, even while something is being saved: `escape` decides.
      closeOnEscape={false}
      closeOnBackdropPress={allowDismiss()}
      onOpenChange={({ open }) => {
        if (!open && allowDismiss()) props.onClose();
      }}
      backdropStyle={{ backgroundColor: modalOverlayColor() }}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: "center",
        justifyContent: "center",
        padding: SPACE["4"],
        pointerEvents: "box-none",
        ...(props.overlayStyle ? props.overlayStyle() : {}),
      }}
    >
      <View
        testID={props.testID}
        onKeyDown={(e) => {
          // Reached when the field with the focus kept the key from the app's own shortcut.
          if (e.key === "Escape") {
            escape();
            return;
          }
          props.onKeyDown?.(e);
        }}
        style={{
          borderRadius: RADIUS["2xl"],
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          boxShadow: themeShadow("softPanel"),
          pointerEvents: "auto",
          ...props.cardStyle(),
        }}
      >
        {props.children}
      </View>
    </Dialog>
  );
}
