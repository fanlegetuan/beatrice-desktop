/**
 * [INPUT]:  The section to point out, when the page was opened from a search.
 * [OUTPUT]: The "personalization" page of the settings.
 * [POS]:    `src/features/settings/`. Upstream: `SettingsView.tsx`, tab "personalization", in its order.
 */
import { View, type JSX } from "nsh";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { SPACE } from "../../theme/scale";
import { CompactionSection } from "./CompactionSection";
import { LinkOpenSection } from "./LinkOpenSection";
import { TipsSection } from "./TipsSection";
import { MemorySection } from "./personalization/MemorySection";
import { SubagentModelSection } from "./personalization/SubagentModelSection";
import { UserPromptSection } from "./personalization/UserPromptSection";

export function SettingsPersonalizationPanel(): JSX.Element {
  const at = (section: string) => highlightedSettingsSection() === section;
  return (
    <View testID="settings-personalization-panel" style={{ gap: SPACE["9"] }}>
      <UserPromptSection highlighted={at("system-prompt")} />
      <MemorySection highlighted={at("memory")} />
      <SubagentModelSection highlighted={at("subagent-model")} />
      <CompactionSection highlighted={at("compaction")} />
      <LinkOpenSection highlighted={at("link-open")} />
      <TipsSection highlighted={at("tips")} highlightNavRail={at("message-nav-rail")} />
    </View>
  );
}
