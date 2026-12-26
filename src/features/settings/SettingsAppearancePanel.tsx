/**
 * [INPUT]:  Theme, wallpaper, fonts, the look of sidebar and chat, all kept on this device.
 * [OUTPUT]: The "appearance" page of the settings.
 * [POS]:    `src/features/settings/`. Upstream: `AppearanceSection.tsx`, `StreamFadeSection.tsx`.
 */
import "../../theme/allThemes";
import { Picker, View, type JSX } from "nsh";
import { showToast } from "../../components/ui";
import type { IconName } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import {
  addLocalThemes,
  chooseTheme,
  removeLocalTheme,
  setSidebarMainStyle,
  setSidebarPinnedStyle,
  sidebarMainStyle,
  sidebarPinnedStyle,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { setPersonalPref, streamFadeEnabled } from "../../state/m3Store";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { copyThemeToFolder, keepThemesInFolder, refreshThemeFolder } from "../../state/themeFolderActions";
import { hasThemeFolder, openThemeFolder } from "../../theme/themeFolder";
import { MAX_THEME_FILE_BYTES, copyOfTheme, readThemeFile } from "../../theme/localThemeFile";
import { SPACE } from "../../theme/scale";
import { onlyVariant, variantOf, type ThemeFamily, type ThemeMode } from "../../theme/themeFamilies";
import { activeTheme, activeThemeFamily, allThemeFamilies, localThemes, themeMode } from "../../theme/themeStore";
import { saveBytesLocally } from "../../utils/desktopDownload";
import { AppearanceFontsSection } from "./AppearanceFontsSection";
import { ChatLayoutSettings } from "./ChatLayoutSettings";
import { LayoutResetRow } from "./LayoutResetControl";
import { MiniWindowCard, resolveModePreviewPalette } from "./ModePreviewCards";
import { Card, Row, RowDivider, RoundIconButton, Section, SelectBox, SwitchRow, paint } from "./SettingsKit";
import { WallpaperSection } from "./appearance/WallpaperSection";
import { SettingsSegmentedControl } from "./settingsRowStyles";
import { messageOf } from "../../utils/errors";

const MODES: readonly ThemeMode[] = ["light", "dark", "system"];

const familyName = (family: ThemeFamily): string =>
  family.local ? `${family.name} ${tr("settings.appearance.localBadge")}` : family.name || tr("app.title");

/** One of the folder goes by deleting its file. */
const isKeptHere = (familyId: string): boolean => localThemes().some((theme) => theme.family === familyId && !theme.file);

const fileText = (bytes: ArrayBuffer): string => new TextDecoder().decode(new Uint8Array(bytes));

async function importTheme(): Promise<void> {
  try {
    const picked = await Picker.pickFiles({
      multiple: false,
      filters: [{ name: "Theme (*.json, *.jsonc, *.css)", extensions: ["json", "jsonc", "css"] }],
      maxSize: MAX_THEME_FILE_BYTES,
    });
    const entry = Array.isArray(picked) ? picked[0] : null;
    if (!entry) return;
    const result =
      entry.status === "tooLarge" || entry.size > MAX_THEME_FILE_BYTES || !entry.file
        ? ({ ok: false, problem: "importTooLarge" } as const)
        : readThemeFile(entry.name, fileText(await entry.file.arrayBuffer()));
    if (!result.ok) {
      showToast({ title: tr(`settings.appearance.localThemes.${result.problem}`), tone: "error" });
      return;
    }
    if (hasThemeFolder()) await keepThemesInFolder(result.themes);
    else addLocalThemes(result.themes);
    const partial = result.skipped > 0 || result.unresolved > 0 || result.derived > 0;
    showToast({
      title: trVars(`settings.appearance.localThemes.${partial ? "importPartial" : "importSuccess"}`, {
        name: result.themes[0]?.name ?? "",
        themeCount: String(result.themes.length),
        skipped: String(result.skipped),
        unresolved: String(result.unresolved),
        derived: String(result.derived),
      }),
      tone: "success",
    });
  } catch (err) {
    reportSilentError("settings.themeImport", err);
    showToast({ title: tr("settings.appearance.localThemes.importInternalError"), tone: "error" });
  }
}

async function saveThemeCopy(): Promise<void> {
  try {
    if (hasThemeFolder()) {
      const file = await copyThemeToFolder(activeTheme());
      showToast({ title: trVars("settings.appearance.localThemes.copyMade", { file }), tone: "success" });
      openFolder();
      return;
    }
    const { fileName, text } = copyOfTheme(activeTheme());
    const saved = await saveBytesLocally(fileName, new TextEncoder().encode(text), "application/json");
    showToast({ title: trVars("settings.appearance.localThemes.copySaved", { file: saved.path }), tone: "success" });
  } catch (err) {
    const error = messageOf(err);
    showToast({ title: trVars("settings.appearance.localThemes.exportFailed", { error }), tone: "error" });
  }
}

function openFolder(): void {
  try {
    openThemeFolder();
  } catch (err) {
    const error = messageOf(err);
    showToast({ title: trVars("settings.appearance.localThemes.openDirFailed", { error }), tone: "error" });
  }
}

/** Says which files are of no use; upstream only writes that to its log. */
async function refreshThemes(): Promise<void> {
  try {
    const problems = await refreshThemeFolder();
    showToast(
      problems.length
        ? { title: trVars("settings.appearance.localThemes.refreshedWithProblems", { count: problems.length }), description: problems.join("\n"), tone: "warning" }
        : { title: tr("settings.appearance.localThemes.refreshed"), tone: "success" },
    );
  } catch (err) {
    const error = messageOf(err);
    showToast({ title: trVars("settings.appearance.localThemes.openDirFailed", { error }), tone: "error" });
  }
}

function ThemeCard(): JSX.Element {
  const locked = () => onlyVariant(activeThemeFamily());
  const light = () => resolveModePreviewPalette(variantOf(activeThemeFamily(), "light"));
  const dark = () => resolveModePreviewPalette(variantOf(activeThemeFamily(), "dark"));
  const tool = (testID: string, icon: IconName, label: string, onPress: () => void): JSX.Element => (
    <View style={{ borderRadius: 999, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }}>
      <RoundIconButton testID={testID} icon={icon} label={label} size={34} iconSize={16} onPress={onPress} />
    </View>
  );
  return (
    <Card testID="settings-theme-card" highlighted={highlightedSettingsSection() === "theme"}>
      <Row label={tr("settings.appearance.themeLabel")}>
        <SelectBox
          testID="settings-theme-family-trigger"
          optionTestIDPrefix="theme-option-"
          label={tr("settings.appearance.themeAriaLabel")}
          width={320}
          value={activeThemeFamily().id}
          options={allThemeFamilies().map((family) => {
            const only = onlyVariant(family);
            return { value: family.id, label: familyName(family), badge: only ? tr(`settings.appearance.singleVariant.${only}Only`) : undefined };
          })}
          onChange={(family) => chooseTheme(themeMode(), family)}
        />
      </Row>
      <RowDivider />
      <Row
        label={tr("settings.appearance.modeLabel")}
        hint={locked() ? trVars(`settings.appearance.singleVariant.${locked()}Notice`, { name: familyName(activeThemeFamily()) }) : undefined}
      >
        <View
          role="radiogroup"
          accessibilityLabel={tr("settings.appearance.modeLabel")}
          style={{ flexDirection: "row", flexShrink: 0, gap: SPACE["3"] }}
        >
          <Each of={MODES} key={(mode) => mode}>
            {(mode) => (
              <MiniWindowCard
                testID={`theme-mode-${mode()}`}
                label={tr(`settings.appearance.theme.${mode()}`)}
                selected={() => mode() === (locked() ?? themeMode())}
                disabled={locked() !== null}
                onPress={() => chooseTheme(mode(), activeThemeFamily().id)}
                light={light()}
                dark={mode() === "light" ? undefined : dark()}
                split={mode() === "system"}
              />
            )}
          </Each>
        </View>
      </Row>
      <RowDivider />
      <Row label={tr("settings.appearance.localThemes.title")}>
        {tool("settings-theme-copy", "copy", tr("settings.appearance.localThemes.export"), () => void saveThemeCopy())}
        {tool("settings-theme-import", "import", tr("settings.appearance.localThemes.import"), () => void importTheme())}
        <If when={hasThemeFolder()}>
          {tool("settings-theme-folder", "folder-open", tr("settings.appearance.localThemes.openDir"), openFolder)}
          {tool("settings-theme-refresh", "refresh-cw", tr("settings.appearance.localThemes.refresh"), () => void refreshThemes())}
        </If>
        <If when={isKeptHere(activeThemeFamily().id)}>
          {tool("settings-theme-remove", "trash-2", tr("settings.appearance.localThemes.remove"), () => removeLocalTheme(activeThemeFamily().id))}
        </If>
      </Row>
    </Card>
  );
}

function SidebarSection(): JSX.Element {
  return (
    <Section testID="settings-layout-reset-section" title={tr("settings.appearance.sidebarAndPanels")}>
      <Card highlighted={highlightedSettingsSection() === "layout-reset"}>
        <Row label={tr("settings.appearance.sidebarCardMode.label")} hint={tr("settings.appearance.sidebarCardMode.hint")}>
          <SettingsSegmentedControl
            testID="settings-sidebar-pinned-style"
            ariaLabel={tr("settings.appearance.sidebarCardMode.aria")}
            value={sidebarPinnedStyle()}
            onValueChange={setSidebarPinnedStyle}
            options={[
              { value: "text", label: tr("ccAgent.sidebar.viewStyleList"), testID: "sidebar-pinned-text" },
              { value: "card", label: tr("ccAgent.sidebar.viewStyleCard"), testID: "sidebar-pinned-card" },
              { value: "list", label: tr("ccAgent.sidebar.viewStyleListWide"), testID: "sidebar-pinned-list" },
            ]}
          />
        </Row>
        <RowDivider />
        <Row label={tr("settings.appearance.sidebarMainListMode.label")} hint={tr("settings.appearance.sidebarMainListMode.hint")}>
          <SettingsSegmentedControl
            testID="settings-sidebar-main-style"
            ariaLabel={tr("settings.appearance.sidebarMainListMode.aria")}
            value={sidebarMainStyle()}
            onValueChange={setSidebarMainStyle}
            options={[
              { value: "text", label: tr("ccAgent.sidebar.viewStyleList"), testID: "sidebar-main-text" },
              { value: "list", label: tr("ccAgent.sidebar.viewStyleListWide"), testID: "sidebar-main-list" },
            ]}
          />
        </Row>
        <RowDivider />
        <LayoutResetRow />
        <RowDivider />
        <ChatLayoutSettings />
      </Card>
    </Section>
  );
}

export function SettingsAppearancePanel(): JSX.Element {
  return (
    <View style={{ gap: SPACE["9"] }}>
      <ThemeCard />
      <WallpaperSection highlighted={highlightedSettingsSection() === "wallpaper"} />
      <AppearanceFontsSection highlighted={highlightedSettingsSection() === "fonts"} />
      <SidebarSection />
      <Section title={tr("settings.streamFade.title")}>
        <Card highlighted={highlightedSettingsSection() === "stream-fade"}>
          <SwitchRow
            switchTestID="settings-streamfade-switch"
            label={tr("settings.streamFade.label")}
            hint={tr("settings.streamFade.hint")}
            accessibilityLabel={tr("settings.streamFade.toggleAria")}
            checked={streamFadeEnabled()}
            onChange={(on) => setPersonalPref("streamFadeEnabled", String(on))}
          />
        </Card>
      </Section>
    </View>
  );
}
