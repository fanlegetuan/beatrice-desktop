/**
 * [INPUT]:  The section to point out, when the page was opened from a search.
 * [OUTPUT]: The "general" page of the settings.
 * [POS]:    `src/features/settings/`. Upstream: `SettingsView.tsx`, tab "general", in its order.
 */
import { View, type JSX } from "nsh";
import { isChinese } from "../../i18n";
import { sweepIdleSoloSessionsAction } from "../../state/appStore";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { SPACE } from "../../theme/scale";
import { CollaborationSettingsSection } from "./CollaborationSettingsSection";
import { NotificationSection } from "./NotificationSection";
import { QuotaRetrySection } from "./QuotaRetrySection";
import { SoloTaskPreferencesSection } from "./SoloTaskPreferencesSection";
import { TeamProfileFieldsSection } from "./TeamProfileFieldsSection";
import { WindowBehaviorSection } from "./WindowBehaviorSection";
import { ComposerSection } from "./general/ComposerSection";
import { LanguageSection } from "./general/LanguageSection";
import { ProfileCard } from "./general/ProfileCard";

export function SettingsGeneralPanel(): JSX.Element {
  const highlighted = () => highlightedSettingsSection();
  return (
    <View testID="settings-general-panel" style={{ gap: SPACE["9"] }}>
      <ProfileCard />
      <TeamProfileFieldsSection highlighted={highlighted() === "profile"} isZh={isChinese()} />
      <LanguageSection highlighted={highlighted() === "language"} />
      <NotificationSection highlighted={highlighted() === "notifications"} />
      <WindowBehaviorSection highlighted={highlighted() === "window-behavior"} />
      <QuotaRetrySection mode="solo" highlighted={highlighted() === "quota-retry"} />
      <ComposerSection highlighted={highlighted() ?? undefined} />
      <SoloTaskPreferencesSection
        highlighted={highlighted() === "solo-tasks"}
        onIdleArchiveDaysChanged={() => sweepIdleSoloSessionsAction()}
      />
      <CollaborationSettingsSection highlighted={highlighted() === "collaboration"} />
    </View>
  );
}
