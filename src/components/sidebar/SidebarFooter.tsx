/**
 * Bottom sidebar UserInfoSection capsule — aligned 1:1 with upstream
 * `client/apps/desktop/src/renderer/components/sidebar/UserInfoSection.tsx`.
 *
 * Geometry & tokens:
 *   - Outer wrapper: `px-3 pb-3 pt-2` (12 / 12 / 8)
 *   - Pill: `h-10` (40px), `rounded-full`, `px-[7px]`, `border-sidebar-user-card-border`,
 *     `bg-sidebar-user-card-bg`, hover `bg-sidebar-user-card-bg-hover`
 *   - Avatar: `24×24` borderless circle (`gap: 10` to text)
 *   - Name: `14px` semibold `sidebar-user-card-text`; subtitle: `10px` region + version
 *   - Right actions: two `22×22` circular buttons (`Settings` 12px + `Flame` release notes 12px)
 */
import { Image, Text, View, signal, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { getAppVersionSummary } from "../../utils/updaterModel";
import { registerSettingsTriggerFocus } from "../../state/models/settingsFocusHooks";
import { isChinese, tr } from "../../i18n";
import {
  credentials,
  openContextSettings,
  openSettingsAt,
  settingsTab,
} from "../../state/appStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, withWallpaperGlass } from "../../theme/themeStore";
import { serverProfile } from "../../state/teamP2Store";
import { Icon } from "../Icon";
import { AppPopover, beatriceTooltip } from "../ui";

export function SidebarFooter() {
  const tokens = () => activeTheme().tokens;
  const pillHovered = signal(false);
  const actionBtnHovered = signal(false);
  const releaseNotesOpen = signal(false);
  let settingsBtnRef: ViewRef | null = null;
  let profileBtnRef: ViewRef | null = null;
  const operatorName = () =>
    serverProfile().display_name || credentials()?.displayName || credentials()?.username || "Operator";
  const avatarSrc = () => serverProfile().avatar || "";
  // Matches upstream footer format without "v" prefix (DIFF-029).
  const appVersion = () => getAppVersionSummary().version;
  const subtitle = () => `${isChinese() ? "CN" : "GL"} · ${appVersion()}`;

  const cardText = () => themeColor("sidebar-user-card-text", tokens().textPrimary);
  const cardBorder = () => themeColor("sidebar-user-card-border", tokens().borderSubtle);
  const cardBg = () => withWallpaperGlass(themeColor("sidebar-user-card-bg", tokens().surfaceCard));
  const cardHoverBg = () => withWallpaperGlass(themeColor("sidebar-user-card-bg-hover", tokens().sidebarItemHover));
  const itemHover = () => themeColor("sidebar-item-hover", tokens().sidebarItemHover);

  return (
    <View
      style={{
        paddingHorizontal: SPACE["3"],
        paddingTop: SPACE["2"],
        paddingBottom: SPACE["3"],
      }}
    >
      <View
        onMouseEnter={() => pillHovered.set(true)}
        onMouseLeave={() => pillHovered.set(false)}
        style={{
          height: 40,
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: cardBorder(),
          backgroundColor: pillHovered() && !actionBtnHovered() ? cardHoverBg() : cardBg(),
          paddingHorizontal: 7,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
        }}
      >
        <Button
          testID="sidebar-user-profile-btn"
          ref={(node) => {
            profileBtnRef = node;
          }}
          onPress={() => {
            registerSettingsTriggerFocus(() => profileBtnRef?.focus());
            openContextSettings("general");
          }}
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("muted", tokens().surfaceChip),
              alignItems: "center",
              justifyContent: "center",
              overflow: "hidden",
              flexShrink: 0,
            }}
          >
            <If
              when={Boolean(avatarSrc())}
              else={
                <Text
                  style={{
                    fontSize: FONT["11"],
                    fontWeight: WEIGHT.semibold,
                    color: themeColor("muted-foreground", tokens().textSecondary),
                  }}
                >
                  {(operatorName().trim().charAt(0) || "B").toUpperCase()}
                </Text>
              }
            >
              <Image src={avatarSrc()} style={{ width: 24, height: 24, objectFit: "cover" }} />
            </If>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              style={{
                fontSize: FONT.sm,
                fontWeight: WEIGHT.semibold,
                lineHeight: 18,
                color: cardText(),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {operatorName()}
            </Text>
            <Text
              style={{
                fontSize: FONT["10"],
                lineHeight: 13,
                color: cardText(),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {subtitle()}
            </Text>
          </View>
        </Button>

        <View
          onMouseEnter={() => actionBtnHovered.set(true)}
          onMouseLeave={() => actionBtnHovered.set(false)}
          style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}
        >
          <Button
            testID="open-settings-btn"
            ref={(node) => {
              settingsBtnRef = node;
            }}
            tooltip={beatriceTooltip(tr("settings.title"), "Mod+,")}
            accessibilityLabel={tr("settings.title")}
            onPress={() => {
              registerSettingsTriggerFocus(() => settingsBtnRef?.focus());
              openContextSettings(settingsTab());
            }}
            hoverStyle={{ backgroundColor: itemHover() }}
            style={{
              width: 22,
              height: 22,
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: cardBorder(),
              backgroundColor: cardBg(),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="settings" size={12} color={cardText()} />
          </Button>

          <AppPopover
            testID="release-notes-popover"
            open={releaseNotesOpen()}
            onOpenChange={({ open }) => releaseNotesOpen.set(open)}
            placement="top"
            align="end"
            popupStyle={{ width: 320, padding: SPACE["3.5"] }}
            trigger={
              <Button
                testID="open-release-notes-btn"
                tooltip={beatriceTooltip(tr("sidebar.releaseNotes"))}
                accessibilityLabel={tr("sidebar.releaseNotes")}
                hoverStyle={{ backgroundColor: itemHover() }}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: cardBorder(),
                  backgroundColor: cardBg(),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="flame" size={12} color={cardText()} />
              </Button>
            }
          >
            <View style={{ gap: SPACE["2.5"] }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                  <Icon name="flame" size={14} color={themeColor("warning-fg", tokens().warning)} />
                  <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("releaseNotes.title")}
                  </Text>
                </View>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {`${tr("releaseNotes.currentVersion")} ${appVersion()}`}
                </Text>
              </View>
              <View style={{ gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {`• ${tr("releaseNotes.item1")}`}
                </Text>
                <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {`• ${tr("releaseNotes.item2")}`}
                </Text>
                <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {`• ${tr("releaseNotes.item3")}`}
                </Text>
              </View>
              <Button
                testID="release-notes-open-about-btn"
                onPress={() => {
                  releaseNotesOpen.set(false);
                  openSettingsAt("about");
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 28,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("releaseNotes.openAbout")}
                </Text>
              </Button>
            </View>
          </AppPopover>
        </View>
      </View>
    </View>
  );
}
