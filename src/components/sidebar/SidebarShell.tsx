import { View, computed, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr } from "../../i18n";
import { appMode, leftSidebarRail, listedSessions } from "../../state/appStore";
import {
  getSoloInboxSessionSnoozeState,
  soloInboxMode,
  soloInboxSettledAt,
  taskSnoozeUntil,
  toggleSoloInboxMode,
} from "../../state/soloInboxStore";
import { computeLiveSessionLampSignals } from "../../state/sessionLampSignals";
import { resolveSessionLamp } from "../../state/railPanelStore";
import { AttentionDot } from "./AttentionDot";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import { RADIUS, SPACE } from "../../theme/scale";
import { Icon } from "../Icon";
import { TITLE_BAR_HEIGHT } from "../layout/chromeLayoutModel";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../layout/windowDrag";
import { beatriceTooltip } from "../ui";
import { ModeSwitcher } from "./ModeSwitcher";
import { SidebarFooter } from "./SidebarFooter";
import { SidebarQuotaEntry } from "./SidebarQuotaEntry";
import { SidebarRailFooter, SidebarRailNav } from "./SidebarRail";

const soloInboxHasUnread = computed(() => {
  const sig = computeLiveSessionLampSignals();
  const settled = soloInboxSettledAt();
  const list = listedSessions();
  for (const s of list) {
    if (s.archived || s.ephemeralDraft) continue;
    const snooze = getSoloInboxSessionSnoozeState(s.id);
    if (taskSnoozeUntil({ status: s.archived ? "archived" : "active", ...snooze }) > Date.now()) continue;
    const lamp = resolveSessionLamp(s.id, sig);
    if (lamp.dotTone === "awaiting" || lamp.dotTone === "error") return true;
    if (lamp.dotTone === "done") {
      const settledAt = settled[s.id] ?? 0;
      if ((s.updatedAt ?? 0) > settledAt) return true;
    }
  }
  return false;
});

/** Full-height Beatrice left rail chrome shared across Solo and Team modes. */
export function SidebarShell(props: {
  testID?: string;
  /** Force expanded chrome (used by collapsed hover-peek overlay drawer). */
  forceExpanded?: boolean;
  /** Floating hover-peek overlay drawer keeps frosted backdrop so underlying content stays hidden (upstream `globals.css:2415`). */
  isPeekDrawer?: boolean;
  /** Show quota row above UserInfoSection when narrow window hides the bottom QuickChatBar. */
  showNarrowQuota?: () => boolean;
  children?: JSX.Element;
}) {
  return (
    <If
      when={Boolean(props.forceExpanded) || !leftSidebarRail()}
      else={<SidebarShellRail testID={props.testID} isPeekDrawer={props.isPeekDrawer} />}
    >
      <SidebarShellExpanded
        testID={props.testID}
        isPeekDrawer={props.isPeekDrawer}
        showNarrowQuota={props.showNarrowQuota}
      >
        {props.children}
      </SidebarShellExpanded>
    </If>
  );
}

function resolveSidebarSurfaceBg(
  isPeekDrawer: boolean | undefined,
  tokens: { sidebarBg: string },
): string {
  const mode = wallpaperMode();
  if (mode === "off") {
    return themeColor("sidebar", tokens.sidebarBg);
  }
  if (isPeekDrawer) {
    return withBackdropAlpha(
      themeColor("surface-translucent-sidebar", themeColor("sidebar", tokens.sidebarBg)),
      mode,
      "eb",
    );
  }
  return "transparent";
}

/**
 * Rail (78px) variant — upstream `Sidebar` with `isRail`: the 46px chrome drag row stays
 * (floating ChromeActions sits above the top-left corner), followed by rail nav and footer.
 */
function SidebarShellRail(props: { testID?: string; isPeekDrawer?: boolean }) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID={props.testID ?? "beatrice-sidebar"}
      style={{
        flex: 1,
        width: "100%",
        minHeight: 0,
        minWidth: 0,
        backgroundColor: resolveSidebarSurfaceBg(props.isPeekDrawer, tokens()),
      }}
    >
      <View
        testID="sidebar-rail"
        desktop={WINDOW_DRAG_DESKTOP}
        style={{ height: TITLE_BAR_HEIGHT, width: "100%", flexShrink: 0 }}
      />
      <SidebarRailNav />
      <SidebarRailFooter />
    </View>
  );
}

function SidebarShellExpanded(props: {
  testID?: string;
  isPeekDrawer?: boolean;
  showNarrowQuota?: () => boolean;
  children?: JSX.Element;
}) {
  const tokens = () => activeTheme().tokens;

  return (
    <View
      testID={props.testID ?? "beatrice-sidebar"}
      style={{
        flex: 1,
        width: "100%",
        minHeight: 0,
        minWidth: 0,
        backgroundColor: resolveSidebarSurfaceBg(props.isPeekDrawer, tokens()),
      }}
    >
      {/* Top 46px draggable chrome row (upstream Sidebar.tsx:226-233): keeps left clear for
          floating ChromeActions and hosts Solo's circular TaskListModeToggle at top-right. */}
      <View
        desktop={WINDOW_DRAG_DESKTOP}
        style={{
          height: TITLE_BAR_HEIGHT,
          width: "100%",
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          paddingRight: SPACE["2"],
        }}
      >
        <If when={appMode() === "solo"}>
          <Button
            testID="sidebar-task-list-toggle-btn"
            desktop={WINDOW_NO_DRAG_DESKTOP}
            accessibilityLabel={tr(soloInboxMode() ? "solo.inbox.leave" : "solo.inbox.enter")}
            accessibilityState={{ selected: soloInboxMode() }}
            tooltip={beatriceTooltip(tr(soloInboxMode() ? "solo.inbox.leave" : "solo.inbox.enter"), undefined, "bottom")}
            onPress={() => toggleSoloInboxMode()}
            hoverStyle={{
              backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover),
            }}
            style={{
              position: "relative",
              width: 28,
              height: 28,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: soloInboxMode()
                ? themeColor("sidebar-item-hover", tokens().sidebarItemHover)
                : "transparent",
            }}
          >
            <Icon
              name="list-checks"
              size={15}
              color={
                soloInboxMode()
                  ? themeColor("text-primary", tokens().textPrimary)
                  : themeColor("titlebar-icon", tokens().textSecondary)
              }
            />
            <If when={!soloInboxMode() && soloInboxHasUnread()}>
              <AttentionDot
                size={6}
                style={{ position: "absolute", right: 4, top: 4 }}
              />
            </If>
          </Button>
        </If>
      </View>

      <View style={{ paddingHorizontal: SPACE["3"], paddingBottom: SPACE["2.5"] }}>
        <ModeSwitcher />
      </View>

      <View style={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" }}>{props.children}</View>

      <If when={Boolean(props.showNarrowQuota?.())}>
        <SidebarQuotaEntry inFooter={false} />
      </If>

      <SidebarFooter />
    </View>
  );
}
