/**
 * AppHoverCard — a card that opens while the pointer rests on its trigger, and stays when the trigger is
 * pressed, until Escape, a press outside or a second press. Upstream: `UsageCostPopover.tsx`,
 * `RunningTokenRatePopover.tsx`.
 */
import { signal, type JSX, type StyleProp, type ViewStyle } from "nsh";
import { HoverCard, type Align, type OpenChangeReason, type Placement } from "nsh/base";
import { themeShadow } from "../../theme/elevation";
import { RADIUS } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export interface PinnableHover {
  open(): boolean;
  pinned(): boolean;
  /** For the trigger's press. */
  press(): void;
  close(): void;
  onOpenChange(event: { open: boolean; reason: OpenChangeReason }): void;
}

export function createPinnableHover(): PinnableHover {
  const mode = signal<"closed" | "hover" | "pinned">("closed");
  return {
    open: () => mode() !== "closed",
    pinned: () => mode() === "pinned",
    press: () => mode.set(mode() === "pinned" ? "closed" : "pinned"),
    close: () => mode.set("closed"),
    onOpenChange: ({ open, reason }) => {
      if (open) {
        if (mode() === "closed") mode.set("hover");
      } else if (mode() !== "pinned" || reason !== "hover") {
        mode.set("closed");
      }
    },
  };
}

export function AppHoverCard(props: {
  testID?: string;
  /** Without it the card opens and closes by itself, and a press on the trigger does what the trigger does. */
  hover?: PinnableHover;
  openDelay?: number;
  closeDelay?: number;
  placement?: Placement;
  align?: Align;
  offset?: number;
  trigger: JSX.Element;
  children?: JSX.Element;
  popupStyle?: ViewStyle;
  /** The box around the trigger, as its row lays it out. */
  style?: StyleProp<ViewStyle>;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <HoverCard
      testID={props.testID}
      open={props.hover?.open()}
      openDelay={props.openDelay ?? 250}
      closeDelay={props.closeDelay ?? 220}
      placement={props.placement ?? "top"}
      align={props.align ?? "end"}
      offset={props.offset ?? 8}
      margin={8}
      style={props.style}
      trigger={props.trigger}
      onOpenChange={(event) => props.hover?.onOpenChange(event)}
      popupStyle={{
        padding: 12,
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
        boxShadow: themeShadow("menu"),
        ...props.popupStyle,
      }}
    >
      {props.children}
    </HoverCard>
  );
}
