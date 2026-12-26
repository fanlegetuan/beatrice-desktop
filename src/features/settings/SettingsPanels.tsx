/**
 * [INPUT]:  The chosen tab of the settings.
 * [OUTPUT]: Its page. A page brings its own title; the tabs of a Team space are shown elsewhere.
 * [POS]:    `src/features/settings/`. Upstream: `SettingsView.tsx`.
 */
import { View, type JSX } from "nsh";
import { tr } from "../../i18n";
import { settingsTab } from "../../state/appStore";
import { SPACE } from "../../theme/scale";
import { AboutPanel } from "./AboutPanel";
import { ComputerUsePanel } from "./ComputerUsePanel";
import { HelpPanel } from "./HelpPanel";
import { ModelCatalogPanel } from "./ModelCatalogPanel";
import { RemoteHostsPanel } from "./RemoteHostsPanel";
import { SettingsAppearancePanel } from "./SettingsAppearancePanel";
import { SettingsGeneralPanel } from "./SettingsGeneralPanels";
import { PageTitle } from "./SettingsKit";
import { SettingsPersonalizationPanel } from "./SettingsPersonalizationPanel";
import { SettingsSessionImportPanel } from "./SettingsSessionImportPanel";
import { ShortcutsPanel } from "./ShortcutsPanel";
import { ToolsPanel } from "./ToolsPanel";
import { UsagePanel } from "./usage/UsagePanel";

const PAGES: Record<string, () => JSX.Element> = {
  general: SettingsGeneralPanel,
  appearance: SettingsAppearancePanel,
  personalization: SettingsPersonalizationPanel,
  providers: ModelCatalogPanel,
  usage: UsagePanel,
  shortcuts: ShortcutsPanel,
  import: SettingsSessionImportPanel,
  "remote-control": RemoteHostsPanel,
  "builtin-tools": ToolsPanel,
  "computer-use": ComputerUsePanel,
  help: HelpPanel,
  about: AboutPanel,
};

/** Pages whose title stands alone above the first section. */
const TITLES: Record<string, string> = {
  general: "settings.tabs.general",
  appearance: "settings.appearance.title",
  personalization: "settings.personalization.title",
};

export function SettingsPanels(): JSX.Element {
  return (
    <Each of={[settingsTab()]} key={(tab) => tab}>
      {(tab) => {
        const Page = PAGES[tab()] ?? SettingsGeneralPanel;
        const title = TITLES[tab()];
        return (
          <View style={{ width: "100%", maxWidth: 912, gap: SPACE["6"], ...(tab() === "import" ? { flex: 1, minHeight: 0 } : {}) }}>
            <If when={title}>{(key) => <PageTitle title={tr(key())} />}</If>
            <Page />
          </View>
        );
      }}
    </Each>
  );
}
