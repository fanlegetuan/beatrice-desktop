/**
 * [INPUT]:  Where a page of its own belongs and what it is about.
 * [OUTPUT]: The bar at its top, by which the window is moved too, and the ground of such a page.
 * [POS]:    `src/features/team/`; digital employees and squads have such pages. Upstream: `components/TeamPage.tsx`, `TeamBreadcrumb.tsx`.
 */
import { Text, View, platform, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { FONT, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import { paint } from "../settings/SettingsKit";

/** The bar at the top of a page of its own: where one is, and what stands at the right. The window is moved by it. */
export function PageBar(props: { back: string; onBack: () => void; title: string; /** What stands between the list and this page. */ between?: { label: string; onPress: () => void }; backTestID?: string; children?: JSX.Element }): JSX.Element {
  return (
    <View
      desktop={WINDOW_DRAG_DESKTOP}
      style={{
        height: TITLE_BAR_HEIGHT,
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        paddingLeft: SPACE["6"],
        paddingRight: platform.os === "macos" ? SPACE["4"] : 148,
        borderBottomWidth: 1,
        borderColor: paint.border(),
      }}
    >
      <Button testID={props.backTestID ?? "team-emp-detail-close-btn"} desktop={WINDOW_NO_DRAG_DESKTOP} onPress={props.onBack} hoverStyle={{ opacity: 0.75 }} style={{ flexShrink: 0, paddingVertical: 2 }}>
        <Text style={{ fontSize: FONT.sm, color: paint.secondary() }}>{props.back}</Text>
      </Button>
      <Icon name="chevron-right" size={13} color={paint.tertiary()} />
      <If when={props.between}>
        {(step) => (
          <>
            <Button testID="team-page-between" desktop={WINDOW_NO_DRAG_DESKTOP} onPress={() => step().onPress()} hoverStyle={{ opacity: 0.75 }} style={{ flexShrink: 1, minWidth: 0, paddingVertical: 2 }}>
              <Text style={{ fontSize: FONT.sm, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{step().label}</Text>
            </Button>
            <Icon name="chevron-right" size={13} color={paint.tertiary()} />
          </>
        )}
      </If>
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.title}</Text>
      <View style={{ flex: 1 }} />
      <View desktop={WINDOW_NO_DRAG_DESKTOP} style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>{props.children}</View>
    </View>
  );
}

export const pageStyle = () => ({
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  backgroundColor: wallpaperMode() === "off" ? themeColor("content-area", activeTheme().tokens.surface) : "transparent",
});
