/**
 * INPUT:  Solo session terminal events (`done` | `error` | `needs-reply`) and Team Inbox notifications
 *         dispatched from `notificationsController.ts`, plus active theme tokens (`cmd-palette-*`, `surface-chip`).
 * OUTPUT: Bottom-right floating Chibi Beatrice mascot + rounded notification card overlay (`ChibiCompletionToastHost`),
 *         with 3.8s auto-dismiss, stacked `另有 N 条` counter, and click-to-jump activation.
 * POS:    Global root overlay mounted in `src/app/AppRoot.tsx` matching upstream Electron `sessionChibiToast.ts`
 *         & `sessionChibiToastHtml.ts`.
 */
import { cleanup, Image, Overlay, signal, Text, View, type ImageAsset } from "nsh";
import { Button } from "nsh/base";
import {
  Window,
  displays,
  isAvailable as isDesktopWindowAvailable,
  type Display,
} from "nsh/desktop";
import chibiFailureImg from "../../../assets/chibi/chibi-failure.webp";
import chibiNeutralImg from "../../../assets/chibi/chibi-neutral.webp";
import chibiSuccessImg from "../../../assets/chibi/chibi-success.webp";
import { trVars } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  activeChibiToast,
  consumeChibiToastActivation,
  dismissChibiCompletionToast,
  showChibiCompletionToast,
  type ActiveChibiToastState,
  type ChibiToastSource,
  type ChibiToastSourceIcon,
  type ChibiToastVisualKind,
  type ShowChibiToastOptions,
} from "../../state/chibiToastStore";
import { Icon } from "../Icon";

export {
  activeChibiToast,
  dismissChibiCompletionToast,
  showChibiCompletionToast,
  type ActiveChibiToastState,
  type ChibiToastSource,
  type ChibiToastSourceIcon,
  type ChibiToastVisualKind,
  type ShowChibiToastOptions,
};

export const CHIBI_WINDOW_ID = "chibi-completion-toast-window";
export const CHIBI_WINDOW_WIDTH = 228;
export const CHIBI_WINDOW_HEIGHT = 292;
export const CHIBI_WINDOW_MARGIN = 16;

function resolveChibiDisplay(): Display | null {
  if (!isDesktopWindowAvailable) return null;
  try {
    const mainDisp = Window.get("main")?.state()?.display;
    if (mainDisp) return mainDisp;
    const all = displays();
    return all.find((d) => d.primary) ?? all[0] ?? null;
  } catch {
    // Headless or web targets have no native display enumeration API.
    return null;
  }
}

export function shouldUseDesktopChibiWindow(): boolean {
  return resolveChibiDisplay() !== null;
}

export function computeChibiWindowPosition(): { x: number; y: number } | undefined {
  const disp = resolveChibiDisplay();
  if (!disp) return undefined;
  const vb = disp.visibleBounds ?? disp.bounds;
  return {
    x: Math.round(vb.origin.x + vb.size.width - CHIBI_WINDOW_WIDTH - CHIBI_WINDOW_MARGIN),
    y: Math.round(vb.origin.y + vb.size.height - CHIBI_WINDOW_HEIGHT - CHIBI_WINDOW_MARGIN),
  };
}

const CHIBI_ASSETS: Readonly<Record<ChibiToastVisualKind, ImageAsset>> = {
  done: chibiSuccessImg,
  error: chibiFailureImg,
  "needs-reply": chibiNeutralImg,
};

/** Invokes the active toast's deep-link callback and dismisses the popup. */
export function activateChibiCompletionToast(): void {
  const fn = consumeChibiToastActivation();
  if (isDesktopWindowAvailable) {
    try {
      const mainWin = Window.get("main");
      if (mainWin) {
        if (mainWin.state()?.minimized) mainWin.restore();
        mainWin.show();
        mainWin.focus();
      }
    } catch {
      // Ignore desktop window focus failure
    }
  }
  try {
    fn?.();
  } catch {
    // Deep-link activation must never crash overlay click handling.
  }
}

function ChibiToastCardBody(props: { toast: () => ActiveChibiToastState }) {
  const tokens = () => activeTheme().tokens;
  const icon = () => props.toast().source.icon;
  const moreLabel = () =>
    props.toast().moreCount > 0
      ? trVars("settings.notifications.sessionEvent.more", { count: props.toast().moreCount })
      : "";

  return (
    <Button
      testID="chibi-completion-toast"
      accessibilityLabel={`${props.toast().source.label} ${props.toast().title} ${props.toast().body}`.trim()}
      onPress={() => activateChibiCompletionToast()}
      hoverStyle={{ opacity: 0.96 }}
      style={{
        width: 212,
        alignItems: "center",
        gap: 8,
      }}
    >
      <Image
        testID="chibi-completion-toast-image"
        src={CHIBI_ASSETS[props.toast().kind]}
        style={{
          width: 200,
          height: 200,
          objectFit: "contain",
        }}
      />
      <View
        testID="chibi-completion-toast-card"
        style={{
          width: 200,
          marginBottom: 6,
          paddingTop: 8,
          paddingBottom: 9,
          paddingHorizontal: 12,
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
          backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
          boxShadow: themeShadow("menu"),
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
          }}
        >
          <If when={icon().kind === "folder"}>
            <View
              style={{
                width: 14,
                height: 14,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Icon
                name="folder"
                size={13}
                color={themeColor("text-tertiary", tokens().textTertiary)}
              />
            </View>
          </If>
          <If when={icon().kind === "image"}>
            <View
              style={{
                width: 14,
                height: 14,
                borderRadius: 4,
                overflow: "hidden",
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                flexShrink: 0,
              }}
            >
              <Image
                src={icon().kind === "image" ? (icon() as { kind: "image"; src: string }).src : ""}
                style={{ width: 14, height: 14, objectFit: "cover" }}
              />
            </View>
          </If>
          <If when={icon().kind === "text"}>
            <View
              style={{
                width: 14,
                height: 14,
                borderRadius: 4,
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Text
                style={{
                  fontSize: 9,
                  lineHeight: 11,
                  color: themeColor("text-secondary", tokens().textSecondary),
                }}
              >
                {icon().kind === "text" ? (icon() as { kind: "text"; text: string }).text : ""}
              </Text>
            </View>
          </If>
          <Text
            testID="chibi-completion-toast-source"
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: FONT["11"],
              lineHeight: 14,
              color: themeColor("text-tertiary", tokens().textTertiary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.toast().source.label}
          </Text>
          <If when={moreLabel().length > 0}>
            <Text
              testID="chibi-completion-toast-more"
              style={{
                fontSize: FONT["11"],
                lineHeight: 14,
                color: themeColor("text-tertiary", tokens().textTertiary),
                flexShrink: 0,
              }}
            >
              {moreLabel()}
            </Text>
          </If>
        </View>

        <Text
          testID="chibi-completion-toast-title"
          style={{
            marginTop: 4,
            fontSize: FONT.xs,
            fontWeight: WEIGHT.semibold,
            lineHeight: 16,
            color: themeColor("text-primary", tokens().textPrimary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.toast().title}
        </Text>

        <If when={props.toast().body.length > 0}>
          <Text
            testID="chibi-completion-toast-body"
            style={{
              marginTop: 1,
              fontSize: FONT["11"],
              lineHeight: 15,
              color: themeColor("text-secondary", tokens().textSecondary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.toast().body}
          </Text>
        </If>
      </View>
    </Button>
  );
}

/**
 * Native desktop transparent frameless always-on-top `<Window>` host mounted alongside `<Window id="main">` in `App.tsx`,
 * matching Electron's `sessionChibiToast.ts` (floats at screen bottom-right over all windows without stealing focus).
 */
export function ChibiCompletionWindowHost() {
  cleanup(() => {
    dismissChibiCompletionToast();
  });

  return (
    <If when={shouldUseDesktopChibiWindow() && Boolean(activeChibiToast())}>
      <Window
        id={CHIBI_WINDOW_ID}
        kind="overlay"
        frame="none"
        transparent
        backdrop="none"
        shadow={false}
        resizable={false}
        movable={false}
        minimizable={false}
        maximizable={false}
        closable
        focusable
        activate={false}
        level="floating"
        taskbar={false}
        workspaces="all"
        defaultSize={{ width: CHIBI_WINDOW_WIDTH, height: CHIBI_WINDOW_HEIGHT }}
        defaultPosition={computeChibiWindowPosition()}
        onOpenChange={({ open }) => {
          if (!open) dismissChibiCompletionToast();
        }}
      >
        <View
          style={{
            width: "100%",
            height: "100%",
            backgroundColor: "transparent",
            alignItems: "flex-end",
            justifyContent: "flex-end",
          }}
        >
          <If when={activeChibiToast()}>
            {(toast) => <ChibiToastCardBody toast={toast} />}
          </If>
        </View>
      </Window>
    </If>
  );
}

/**
 * In-app fallback Chibi popup host mounted inside `AppRoot.tsx` when native desktop overlay windows are unavailable
 * (headless tests, web runtime). Positioned above the bottom composer / QuickChatBar strip (`bottom: 76`) so it
 * never occludes `sidechat-send-btn` or bottom action bars.
 */
export function ChibiCompletionToastHost() {
  cleanup(() => {
    dismissChibiCompletionToast();
  });

  return (
    <If when={!shouldUseDesktopChibiWindow() && Boolean(activeChibiToast())}>
      <If when={activeChibiToast()}>
        {(toast) => (
          <Overlay
            style={{
              position: "absolute",
              right: 16,
              bottom: 76,
              alignItems: "flex-end",
              justifyContent: "flex-end",
              pointerEvents: "box-none",
            }}
          >
            <ChibiToastCardBody toast={toast} />
          </Overlay>
        )}
      </If>
    </If>
  );
}
