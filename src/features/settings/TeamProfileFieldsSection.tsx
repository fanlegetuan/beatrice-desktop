/**
 * TeamProfileFieldsSection — Real "个人资料" ("About you" + "Timezone") section under
 * General Settings (`SettingsGeneralPanel`), aligned 1:1 with upstream:
 *   - `client/apps/desktop/src/renderer/features/team/pages/settings/TeamProfileFields.tsx`
 *
 * Wire contract:
 *   - Real mode: `GET /team/v1/me` & `PATCH /team/v1/me` (`{ profile_description, timezone }`)
 *   - Demo mode: account-scoped `Storage` persistence (`team.me.profile.v1`)
 */
import { Storage, Text, View, effect, signal, untracked } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, showToast } from "../../components/ui";
import { tr, zhText } from "../../i18n";
import { registerAccountResetHook } from "../../state/app/coreSignals";
import {
  connectionMode,
  credentials,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { scopedStorageKey } from "../../state/persistence";
import { teamProfileTimezone } from "../../state/teamTimezone";
export { teamProfileTimezone };
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  fetchTeamMeSettings,
  patchTeamMeSettings,
} from "../../transport/teamP1Client";
import {
  SETTINGS_SECTION_GAP,
  SettingsCardContainer,
  SettingsSectionHeading,
} from "./settingsRowStyles";

const MAX_DESCRIPTION = 2000;
const PROFILE_STORAGE_SUFFIX = "team.me.profile.v1";

export const TEAM_TIMEZONE_OPTIONS: ReadonlyArray<{
  value: string;
  labelZh: string;
  labelEn: string;
  offset: string;
}> = [
  { value: "", labelZh: "跟随系统 (上海)", labelEn: "Follow system (Shanghai)", offset: "GMT+8" },
  { value: "Asia/Shanghai", labelZh: "上海", labelEn: "Shanghai", offset: "GMT+8" },
  { value: "Asia/Tokyo", labelZh: "东京", labelEn: "Tokyo", offset: "GMT+9" },
  { value: "Asia/Singapore", labelZh: "新加坡", labelEn: "Singapore", offset: "GMT+8" },
  { value: "UTC", labelZh: "UTC", labelEn: "UTC", offset: "GMT+0" },
  { value: "Europe/London", labelZh: "伦敦", labelEn: "London", offset: "GMT+0" },
  { value: "America/New_York", labelZh: "纽约", labelEn: "New York", offset: "GMT-5" },
  { value: "America/Los_Angeles", labelZh: "洛杉矶", labelEn: "Los Angeles", offset: "GMT-8" },
];

export const teamProfileDescription = signal("");
let teamProfileLoadedOwner: string | null = null;
let teamProfileGen = 0;

export function resetTeamProfileState(): void {
  teamProfileGen += 1;
  teamProfileDescription.set("");
  teamProfileTimezone.set("");
  teamProfileLoadedOwner = null;
}
registerAccountResetHook(resetTeamProfileState);

export async function loadTeamProfileState(
  mode: "demo" | "real",
  creds: ReturnType<typeof credentials>,
): Promise<void> {
  const owner = creds?.userId ?? "demo";
  const cacheKey = `${mode}:${owner}`;
  if (teamProfileLoadedOwner === cacheKey) return;
  const gen = ++teamProfileGen;
  teamProfileLoadedOwner = cacheKey;
  if (mode === "real" && creds) {
    try {
      const me = await fetchTeamMeSettings(creds, refreshCurrentCredentials);
      if (gen !== teamProfileGen) return;
      teamProfileDescription.set(me.profile_description ?? "");
      teamProfileTimezone.set(me.timezone ?? "");
    } catch (err) {
      if (gen === teamProfileGen && teamProfileLoadedOwner === cacheKey) {
        teamProfileLoadedOwner = null;
      }
      reportSilentError("settings.teamProfile.load", err);
    }
    return;
  }
  const key = scopedStorageKey(PROFILE_STORAGE_SUFFIX, owner);
  if (!key) return;
  try {
    const raw = await Storage.getItem(key);
    if (gen !== teamProfileGen) return;
    if (!raw) return;
    const parsed = JSON.parse(raw) as { profile_description?: string; timezone?: string };
    teamProfileDescription.set(typeof parsed.profile_description === "string" ? parsed.profile_description : "");
    teamProfileTimezone.set(typeof parsed.timezone === "string" ? parsed.timezone : "");
  } catch (err) {
    if (gen === teamProfileGen && teamProfileLoadedOwner === cacheKey) {
      teamProfileLoadedOwner = null;
    }
    reportSilentError("settings.teamProfile.hydrateDemo", err);
  }
}

export async function saveTeamProfilePatch(
  patch: { profile_description?: string; timezone?: string },
): Promise<boolean> {
  const mode = connectionMode();
  const creds = credentials();
  const prevDesc = teamProfileDescription();
  const prevTz = teamProfileTimezone();
  const nextDesc = patch.profile_description !== undefined ? patch.profile_description : prevDesc;
  const nextTz = patch.timezone !== undefined ? patch.timezone : prevTz;
  if (nextDesc.length > MAX_DESCRIPTION) return false;
  const gen = teamProfileGen;
  teamProfileDescription.set(nextDesc);
  teamProfileTimezone.set(nextTz);
  if (mode === "real" && creds) {
    try {
      await patchTeamMeSettings(creds, patch, refreshCurrentCredentials);
      return true;
    } catch (err) {
      if (gen === teamProfileGen) {
        if (patch.profile_description !== undefined && teamProfileDescription() === nextDesc) {
          teamProfileDescription.set(prevDesc);
        }
        if (patch.timezone !== undefined && teamProfileTimezone() === nextTz) {
          teamProfileTimezone.set(prevTz);
        }
      }
      reportSilentError("settings.teamProfile.save", err);
      showToast({ title: tr("settings.teamProfile.saveFailed"), tone: "error" });
      return false;
    }
  }
  const key = scopedStorageKey(PROFILE_STORAGE_SUFFIX, creds?.userId ?? "demo");
  if (key) {
    try {
      await Storage.setItem(key, JSON.stringify({ profile_description: nextDesc, timezone: nextTz }));
    } catch (err) {
      if (gen === teamProfileGen) {
        if (patch.profile_description !== undefined && teamProfileDescription() === nextDesc) {
          teamProfileDescription.set(prevDesc);
        }
        if (patch.timezone !== undefined && teamProfileTimezone() === nextTz) {
          teamProfileTimezone.set(prevTz);
        }
      }
      reportSilentError("settings.teamProfile.saveDemo", err);
      return false;
    }
  }
  return true;
}

export function TeamProfileFieldsSection(props: { highlighted?: boolean; isZh: boolean }) {
  const tokens = () => activeTheme().tokens;
  const tzMenuOpen = signal(false);
  const lastSavedDesc = signal("");

  effect(() => {
    const mode = connectionMode();
    const creds = credentials();
    const genAtLoad = teamProfileGen;
    void loadTeamProfileState(mode, creds).then(() => {
      if (teamProfileGen === genAtLoad || teamProfileLoadedOwner === `${mode}:${creds?.userId ?? "demo"}`) {
        lastSavedDesc.set(teamProfileDescription());
      }
    });
  });

  const desc = () => teamProfileDescription();
  const tooLong = () => desc().length > MAX_DESCRIPTION;
  const currentTzOption = () =>
    TEAM_TIMEZONE_OPTIONS.find((opt) => opt.value === teamProfileTimezone()) ?? TEAM_TIMEZONE_OPTIONS[0];

  function commitDesc(): void {
    if (tooLong()) return;
    const candidate = desc();
    if (candidate === lastSavedDesc()) return;
    void saveTeamProfilePatch({ profile_description: candidate }).then((ok) => {
      if (ok) {
        lastSavedDesc.set(candidate);
      }
    });
  }

  return (
    <View testID="settings-team-profile-section" style={{ gap: SETTINGS_SECTION_GAP }}>
      <SettingsSectionHeading title={tr("settings.teamProfile.section")} />

      <SettingsCardContainer highlighted={props.highlighted}>
        {/* Row 1: About you (2fr / 3fr upstream grid) */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            paddingHorizontal: SPACE["4"],
            paddingVertical: SPACE["3"],
            gap: SPACE["6"],
          }}
        >
          <View style={{ flex: 2, minWidth: 0, paddingTop: SPACE["2"], paddingBottom: 2, gap: SPACE["1"] }}>
            <Text
              style={{
                fontSize: FONT["13"],
                fontWeight: WEIGHT.medium,
                letterSpacing: 0.12,
                color: themeColor("settings-section-sublabel", tokens().textPrimary),
              }}
            >
              {tr("settings.teamProfile.about")}
            </Text>
            <Text
              style={{
                fontSize: FONT.xs,
                lineHeight: 17,
                color: themeColor("text-secondary", tokens().textSecondary),
              }}
            >
              {tr("settings.teamProfile.aboutHint")}
            </Text>
          </View>

          <View style={{ flex: 3, minWidth: 0, gap: SPACE["1"] }}>
            <Input
              autoCorrect={false}
              testID="settings-team-profile-about"
              multiline
              value={desc()}
              placeholder={tr("settings.teamProfile.aboutPlaceholder")}
              onChange={({ value }) => teamProfileDescription.set(value)}
              onBlur={commitDesc}
              style={{
                minHeight: 126,
                paddingHorizontal: SPACE["3"],
                paddingVertical: SPACE["2"],
                borderRadius: RADIUS.lg,
                borderWidth: 1,
                borderColor: tooLong()
                  ? themeColor("error-fg", tokens().destructive)
                  : themeColor("settings-input-border", tokens().borderDefault),
                backgroundColor: themeColor("settings-input-bg", tokens().surfaceCard),
                fontSize: FONT["13"],
                lineHeight: 19,
                color: themeColor("settings-input-text", tokens().textPrimary),
                placeholderColor: themeColor("settings-input-placeholder", tokens().textTertiary),
                caretColor: themeColor("caret-accent", tokens().accentBg),
              }}
            />
            <Text
              style={{
                fontSize: FONT.xs,
                textAlign: "right",
                color: tooLong()
                  ? themeColor("error-fg", tokens().destructive)
                  : themeColor("text-tertiary", tokens().textTertiary),
              }}
            >
              {`${desc().length}/${MAX_DESCRIPTION}`}
            </Text>
          </View>
        </View>

        <View
          style={{
            height: 1,
            width: "100%",
            backgroundColor: themeColor("settings-theme-card-border", tokens().borderSubtle),
          }}
        />

        {/* Row 2: Timezone */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: SPACE["4"],
            paddingVertical: SPACE["3"],
            gap: SPACE["6"],
          }}
        >
          <View style={{ flex: 2, minWidth: 0 }}>
            <Text
              style={{
                fontSize: FONT["13"],
                fontWeight: WEIGHT.medium,
                letterSpacing: 0.12,
                color: themeColor("settings-section-sublabel", tokens().textPrimary),
              }}
            >
              {tr("settings.teamProfile.timezone")}
            </Text>
          </View>

          <View style={{ flex: 3, minWidth: 0 }}>
            <AppPopover
              open={tzMenuOpen()}
              onOpenChange={({ open }) => tzMenuOpen.set(open)}
              align="end"
              placement="bottom"
              popupStyle={{ width: 320, padding: SPACE["1.5"] }}
              trigger={
                <Button
                  testID="settings-team-profile-timezone-btn"
                  hoverStyle={{ backgroundColor: themeColor("settings-menu-bg-hover", tokens().surfaceHover) }}
                  style={{
                    height: 36,
                    width: "100%",
                    paddingHorizontal: SPACE["3.5"],
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: themeColor("settings-input-border", tokens().borderDefault),
                    backgroundColor: themeColor("settings-input-bg", tokens().surfaceCard),
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: SPACE["2"],
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minWidth: 0, flex: 1 }}>
                    <Icon name="globe" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    <Text
                      style={{
                        fontSize: FONT["13"],
                        color: themeColor("settings-input-text", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {props.isZh ? zhText(currentTzOption().labelZh) : currentTzOption().labelEn}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flexShrink: 0 }}>
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {currentTzOption().offset}
                    </Text>
                    <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </View>
                </Button>
              }
            >
              <View style={{ gap: 2 }}>
                {TEAM_TIMEZONE_OPTIONS.map((opt) => {
                  const selected = () => teamProfileTimezone() === opt.value;
                  return (
                    <Button
                      testID={`settings-tz-opt-${opt.value || "system"}`}
                      onPress={() => {
                        tzMenuOpen.set(false);
                        void saveTeamProfilePatch({ timezone: opt.value });
                      }}
                      hoverStyle={{ backgroundColor: themeColor("settings-menu-bg-hover", tokens().surfaceHover) }}
                      style={{
                        height: 34,
                        paddingHorizontal: SPACE["3"],
                        borderRadius: RADIUS.md,
                        backgroundColor: selected()
                          ? themeColor("settings-menu-bg-selected", tokens().surfaceChip)
                          : "transparent",
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: SPACE["2"],
                      }}
                    >
                      <Text style={{ fontSize: FONT["13"], color: themeColor("settings-input-text", tokens().textPrimary) }}>
                        {props.isZh ? zhText(opt.labelZh) : opt.labelEn}
                      </Text>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {opt.offset}
                      </Text>
                    </Button>
                  );
                })}
              </View>
            </AppPopover>
          </View>
        </View>
      </SettingsCardContainer>
    </View>
  );
}
