/**
 * INPUT:  Active `spaceId`, current locale, and `onEnabled(employeeId)` callback.
 * OUTPUT: Electron 2.2.1 `BeatriceOffer` top banner inside Team Floating Chat ("问 Beatrice") when
 *         the space has no built-in Amadeus assistant (`system_key === "beatrice"`) yet:
 *         - `Sparkles` + "启用团队助手 Amadeus" + "跟它说目标，它帮你拆成任务、派给合适的人。"
 *         - Segmented engine switch `[Claude Code | Codex]` + dark pill CTA `启用`
 *         - Calls `POST /team/v1/spaces/{spaceId}/employees/beatrice` via `enableTeamBeatriceAction`.
 * POS:    Team Floating Chat header offer strip (`src/features/team/`).
 */
import { Text, View, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { isChinese, tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { enableTeamBeatriceAction } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { messageOf } from "../../utils/errors";

export function TeamBeatriceOfferBanner(props: {
  spaceId: () => string;
  onEnabled: (employeeId: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const engine = signal<"claude" | "codex">("claude");
  const busy = signal(false);

  async function handleEnable(): Promise<void> {
    const sp = props.spaceId();
    if (!sp || busy()) return;
    busy.set(true);
    try {
      const emp = await enableTeamBeatriceAction({
        creds: credentials(),
        mode: connectionMode(),
        spaceId: sp,
        engine: engine(),
        language: isChinese() ? "zh" : "en",
        refreshToken: refreshCurrentCredentials,
      });
      showToast({ title: tr("team.chat.beatrice.enabled"), tone: "success" });
      props.onEnabled(emp.id);
    } catch (err) {
      reportSilentError("team.floating.enableBeatrice", err);
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  return (
    <View
      testID="team-beatrice-offer-banner"
      style={{
        flexShrink: 0,
        paddingHorizontal: SPACE["4"],
        paddingVertical: SPACE["3"],
        borderBottomWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface-hover-soft", tokens().surfaceElevated),
        gap: SPACE["2.5"],
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"] }}>
        <View style={{ paddingTop: 2 }}>
          <Icon name="sparkles" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.chat.beatrice.title")}
          </Text>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.chat.beatrice.hint")}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["2"] }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            padding: 2,
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("surface-chip", tokens().surfaceHover),
            gap: 2,
          }}
        >
          {(
            [
              ["claude", "Claude Code"],
              ["codex", "Codex"],
            ] as const
          ).map(([val, label]) => {
            const active = () => engine() === val;
            return (
              <Button
                testID={`team-beatrice-engine-${val}`}
                disabled={busy()}
                onPress={() => engine.set(val)}
                style={{
                  height: 24,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  backgroundColor: active()
                    ? themeColor("surface-card-ivory", tokens().surfaceCard)
                    : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: active() ? WEIGHT.medium : WEIGHT.normal,
                    color: active()
                      ? themeColor("text-primary", tokens().textPrimary)
                      : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {label}
                </Text>
              </Button>
            );
          })}
        </View>

        <Button
          testID="team-beatrice-enable-btn"
          disabled={busy()}
          onPress={() => void handleEnable()}
          hoverStyle={{ opacity: 0.9 }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["3.5"],
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            alignItems: "center",
            justifyContent: "center",
            opacity: busy() ? 0.6 : 1,
          }}
        >
          <Text
            style={{
              fontSize: FONT.xs,
              fontWeight: WEIGHT.medium,
              color: themeColor("accent-pure-cta-fg", tokens().accentFg),
            }}
          >
            {tr("team.chat.beatrice.enable")}
          </Text>
        </Button>
      </View>
    </View>
  );
}
