/**
 * [INPUT]:  The dictionaries.
 * [OUTPUT]: `searchSettings`: the settings whose name, section, page or explanation contain the words, in either language.
 * [POS]:    `src/features/settings/`. Upstream: `settingsSearchCatalog.ts` and the `*.settings-search.ts` beside its pages.
 */
import { textIn, tr } from "../../i18n";
import type { SettingsTabId } from "../../state/app/coreSignals";
import { showsWindowBehaviorSection, type SettingsDesktopPlatform } from "./settingsGeneralModel";

export interface SettingsSearchEntry {
  id: string;
  tab: SettingsTabId;
  title: string;
  section: string;
  desc?: string;
  /** What is pointed out on the page. */
  at?: string;
}

export const TAB_LABELS: Record<SettingsTabId, string> = {
  general: "settings.tabs.general",
  appearance: "settings.tabs.appearance",
  personalization: "settings.tabs.personalization",
  providers: "settings.tabs.providers",
  usage: "settings.tabs.usage",
  shortcuts: "settings.tabs.shortcuts",
  import: "settings.tabs.import",
  "remote-control": "settings.tabs.remoteControl",
  "builtin-tools": "settings.tabs.builtinTools",
  "computer-use": "settings.tabs.computerUse",
  help: "settings.tabs.help",
  about: "settings.tabs.about",
};

const ENTRIES: readonly SettingsSearchEntry[] = [
  { id: "general", tab: "general", title: "settings.tabs.general", section: "settings.tabs.general" },
  { id: "general.user", tab: "general", title: "settings.sections.user", section: "settings.sections.user", at: "profile" },
  { id: "general.language", tab: "general", title: "settings.sections.language", section: "settings.sections.language", at: "language" },
  { id: "general.notifications", tab: "general", title: "settings.sections.notifications", section: "settings.sections.notifications", at: "notifications" },
  { id: "general.windowBehavior", tab: "general", title: "settings.sections.windowBehavior", section: "settings.sections.windowBehavior", at: "window-behavior" },
  { id: "general.composer", tab: "general", title: "settings.sections.composer", section: "settings.sections.composer", at: "send-key" },
  { id: "general.quotaRetry", tab: "general", title: "settings.quotaRetry.soloLabel", section: "settings.quotaRetry.soloLabel", at: "quota-retry" },
  { id: "general.collaboration", tab: "general", title: "settings.sections.collaboration", section: "settings.sections.collaboration", at: "collaboration" },
  { id: "general.about", tab: "general", title: "settings.teamProfile.about", section: "settings.teamProfile.section", desc: "settings.teamProfile.aboutHint", at: "profile" },
  { id: "general.timezone", tab: "general", title: "settings.teamProfile.timezone", section: "settings.teamProfile.section", at: "profile" },
  { id: "personalization", tab: "personalization", title: "settings.tabs.personalization", section: "settings.tabs.personalization" },
  { id: "personalization.userPrompt", tab: "personalization", title: "settings.sections.personalization", section: "settings.sections.personalization", at: "system-prompt" },
  { id: "personalization.memory", tab: "personalization", title: "settings.sections.memory", section: "settings.sections.memory", at: "memory" },
  { id: "personalization.subagents", tab: "personalization", title: "settings.sections.subagentModels", section: "settings.sections.subagentModels", at: "subagent-model" },
  { id: "personalization.compaction", tab: "personalization", title: "settings.sections.compaction", section: "settings.sections.compaction", at: "compaction" },
  { id: "personalization.linkOpen", tab: "personalization", title: "settings.sections.linkOpen", section: "settings.sections.linkOpen", at: "link-open" },
  { id: "personalization.tips", tab: "personalization", title: "settings.sections.compatMode", section: "settings.sections.compatMode", at: "tips" },
  { id: "remoteControl", tab: "remote-control", title: "settings.tabs.remoteControl", section: "settings.sections.remoteControl" },
  { id: "usage", tab: "usage", title: "settings.tabs.usage", section: "settings.tabs.usage" },
  { id: "providers", tab: "providers", title: "settings.tabs.providers", section: "settings.sections.providers" },
  { id: "providers.awbCatalog", tab: "providers", title: "settings.awb.catalog.title", section: "settings.tabs.providers" },
  { id: "shortcuts", tab: "shortcuts", title: "settings.tabs.shortcuts", section: "settings.sections.shortcuts" },
  { id: "builtinTools", tab: "builtin-tools", title: "settings.tabs.builtinTools", section: "settings.sections.mcpServers" },
  { id: "settings.builtinTools.title", tab: "builtin-tools", title: "settings.builtinTools.title", section: "settings.tabs.builtinTools", at: "builtin-tools" },
  { id: "mcp", tab: "builtin-tools", title: "settings.mcp.title", section: "settings.tabs.builtinTools", desc: "settings.mcp.subtitle", at: "custom-mcp" },
  { id: "remoteControl.awbHosts", tab: "remote-control", title: "settings.remoteControl.sections.ssh", section: "settings.tabs.remoteControl", at: "ssh-hosts" },
  { id: "computerUse", tab: "computer-use", title: "settings.tabs.computerUse", section: "settings.computerUse.title" },
  { id: "settings.computerUse.browser.title", tab: "computer-use", title: "settings.computerUse.browser.title", section: "settings.tabs.computerUse", desc: "settings.computerUse.browser.description", at: "browser-automation" },
  { id: "settings.computerUse.directControl.title", tab: "computer-use", title: "settings.computerUse.directControl.title", section: "settings.tabs.computerUse", desc: "settings.computerUse.directControl.description", at: "computer-control" },
  { id: "settings.soloTeamTools.name", tab: "builtin-tools", title: "settings.soloTeamTools.name", section: "settings.builtinTools.title", desc: "settings.soloTeamTools.hint", at: "builtin-tools" },
  { id: "import", tab: "import", title: "settings.tabs.import", section: "settings.sections.import" },
  { id: "soloDefaultProject", tab: "general", title: "settings.soloTasks.defaultProject", section: "settings.soloTasks.title", at: "solo-tasks" },
  { id: "soloIdleArchive", tab: "general", title: "settings.soloTasks.idleArchive", section: "settings.soloTasks.title", at: "solo-tasks" },
  { id: "help", tab: "help", title: "settings.tabs.help", section: "settings.sections.help" },
  { id: "settings.help.gettingStarted.title", tab: "help", title: "settings.help.gettingStarted.title", section: "settings.tabs.help" },
  { id: "settings.help.workflows.title", tab: "help", title: "settings.help.workflows.title", section: "settings.tabs.help", desc: "settings.help.workflows.description" },
  { id: "settings.help.recommendedWays.title", tab: "help", title: "settings.help.recommendedWays.title", section: "settings.tabs.help", desc: "settings.help.recommendedWays.description" },
  { id: "settings.help.qnaTitle", tab: "help", title: "settings.help.qnaTitle", section: "settings.tabs.help" },
  { id: "about", tab: "about", title: "settings.tabs.about", section: "settings.sections.about" },
  { id: "about.update", tab: "about", title: "settings.about.autoUpdateTitle", section: "settings.tabs.about", desc: "settings.about.autoUpdateOnQuit" },
  { id: "about.storage", tab: "about", title: "settings.about.storage.dbSlimmingLabel", section: "settings.about.storage.title", desc: "settings.about.storage.cleanHint" },
  { id: "settings.about.debugLogLabel", tab: "about", title: "settings.about.debugLogLabel", section: "settings.tabs.about" },
  { id: "settings.about.logUpload.uploadLabel", tab: "about", title: "settings.about.logUpload.uploadLabel", section: "settings.tabs.about" },
  { id: "appearance.chatWidth", tab: "appearance", title: "settings.appearance.chatLayout.width", section: "settings.appearance.sidebarAndPanels", desc: "settings.appearance.chatLayout.hint", at: "chat-width" },
  { id: "appearance", tab: "appearance", title: "settings.tabs.appearance", section: "settings.tabs.appearance" },
  { id: "appearance.fonts", tab: "appearance", title: "settings.appearance.font.title", section: "settings.appearance.font.title", at: "fonts" },
  { id: "appearance.sidebar", tab: "appearance", title: "settings.appearance.sidebarAndPanels", section: "settings.appearance.sidebarAndPanels", at: "layout-reset" },
  { id: "appearance.layoutReset", tab: "appearance", title: "settings.appearance.layout.label", section: "settings.appearance.sidebarAndPanels", desc: "settings.appearance.layout.hint", at: "layout-reset" },
  { id: "appearance.chatLayout", tab: "appearance", title: "settings.appearance.chatLayout.label", section: "settings.appearance.sidebarAndPanels", at: "chat-layout" },
  { id: "settings.appearance.wallpaper.customChoose", tab: "appearance", title: "settings.appearance.wallpaper.options.custom", section: "settings.appearance.wallpaper.title", desc: "settings.appearance.wallpaper.customHint", at: "wallpaper" },
  { id: "settings.appearance.modeLabel", tab: "appearance", title: "settings.appearance.modeLabel", section: "settings.appearance.themeLabel", at: "theme" },
  { id: "settings.appearance.themeLabel", tab: "appearance", title: "settings.appearance.themeLabel", section: "settings.appearance.themeLabel", at: "theme" },
  { id: "settings.appearance.wallpaper.title", tab: "appearance", title: "settings.appearance.wallpaper.title", section: "settings.appearance.wallpaper.title", desc: "settings.appearance.wallpaper.description", at: "wallpaper" },
  { id: "settings.appearance.localThemes.title", tab: "appearance", title: "settings.appearance.localThemes.title", section: "settings.appearance.themeLabel", at: "theme" },
  { id: "settings.appearance.font.uiFamily.label", tab: "appearance", title: "settings.appearance.font.uiFamily.label", section: "settings.appearance.font.title", desc: "settings.appearance.font.uiFamily.description", at: "fonts" },
  { id: "settings.appearance.font.uiSize.label", tab: "appearance", title: "settings.appearance.font.uiSize.label", section: "settings.appearance.font.title", desc: "settings.appearance.font.uiSize.description", at: "fonts" },
  { id: "settings.appearance.font.codeFamily.label", tab: "appearance", title: "settings.appearance.font.codeFamily.label", section: "settings.appearance.font.title", desc: "settings.appearance.font.codeFamily.description", at: "fonts" },
  { id: "settings.appearance.font.codeSize.label", tab: "appearance", title: "settings.appearance.font.codeSize.label", section: "settings.appearance.font.title", desc: "settings.appearance.font.codeSize.description", at: "fonts" },
  { id: "settings.appearance.font.terminalFamily.label", tab: "appearance", title: "settings.appearance.font.terminalFamily.label", section: "settings.appearance.font.title", desc: "settings.appearance.font.terminalFamily.description", at: "fonts" },
  { id: "settings.appearance.font.terminalSize.label", tab: "appearance", title: "settings.appearance.font.terminalSize.label", section: "settings.appearance.font.title", desc: "settings.appearance.font.terminalSize.description", at: "fonts" },
  { id: "settings.appearance.sidebarCardMode.label", tab: "appearance", title: "settings.appearance.sidebarCardMode.label", section: "settings.appearance.sidebarAndPanels", desc: "settings.appearance.sidebarCardMode.hint", at: "layout-reset" },
  { id: "settings.appearance.sidebarMainListMode.label", tab: "appearance", title: "settings.appearance.sidebarMainListMode.label", section: "settings.appearance.sidebarAndPanels", desc: "settings.appearance.sidebarMainListMode.hint", at: "layout-reset" },
  { id: "appearance.streamFade", tab: "appearance", title: "settings.sections.streamFade", section: "settings.sections.streamFade", at: "stream-fade" },
  { id: "settings.streamFade.label", tab: "appearance", title: "settings.streamFade.label", section: "settings.sections.streamFade", at: "stream-fade" },
  { id: "settings.collaboration.workerSoftLimit", tab: "general", title: "settings.collaboration.workerSoftLimit", section: "settings.sections.collaboration", desc: "settings.collaboration.workerSoftLimitHint", at: "collaboration" },
  { id: "settings.collaboration.workerHardLimit", tab: "general", title: "settings.collaboration.workerHardLimit", section: "settings.sections.collaboration", desc: "settings.collaboration.workerHardLimitHint", at: "collaboration" },
  { id: "settings.collaboration.idleRelease", tab: "general", title: "settings.collaboration.idleRelease", section: "settings.sections.collaboration", desc: "settings.collaboration.idleReleaseHint", at: "collaboration" },
  { id: "settings.notifications.chibiLabel", tab: "general", title: "settings.notifications.chibiLabel", section: "settings.sections.notifications", at: "notifications" },
  { id: "settings.subagentModels.smartRouting.label", tab: "personalization", title: "settings.subagentModels.smartRouting.label", section: "settings.sections.subagentModels", at: "subagent-model" },
  { id: "settings.promptRecommendation.label", tab: "personalization", title: "settings.promptRecommendation.label", section: "settings.sections.compatMode", desc: "settings.promptRecommendation.description", at: "tips" },
  { id: "settings.composer.sendShortcut.label", tab: "general", title: "settings.composer.sendShortcut.label", section: "settings.sections.composer", desc: "settings.composer.sendShortcut.hint", at: "send-key" },
  { id: "settings.composer.followUp.label", tab: "general", title: "settings.composer.followUp.label", section: "settings.sections.composer", desc: "settings.composer.followUp.hint", at: "follow-up" },
  { id: "settings.memory.maker.label", tab: "personalization", title: "settings.memory.maker.label", section: "settings.sections.memory", desc: "settings.memory.maker.description", at: "memory" },
  { id: "settings.memory.agents.claude-code.label", tab: "personalization", title: "settings.memory.agents.claude-code.label", section: "settings.sections.memory", at: "memory" },
  { id: "settings.memory.agents.codex.label", tab: "personalization", title: "settings.memory.agents.codex.label", section: "settings.sections.memory", at: "memory" },
  { id: "settings.compaction.title", tab: "personalization", title: "settings.compaction.title", section: "settings.sections.compaction", at: "compaction" },
  { id: "settings.linkOpen.web.label", tab: "personalization", title: "settings.linkOpen.web.label", section: "settings.sections.linkOpen", at: "link-open" },
  { id: "settings.linkOpen.local.label", tab: "personalization", title: "settings.linkOpen.local.label", section: "settings.sections.linkOpen", at: "link-open" },
  { id: "settings.compatMode.title", tab: "personalization", title: "settings.compatMode.title", section: "settings.sections.compatMode", at: "tips" },
];

export interface SettingsSearchHit {
  entry: SettingsSearchEntry;
  title: string;
  /** Page, and section where there is one. */
  where: string;
}

const normal = (text: string): string => text.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");

export function searchSettings(query: string, platform?: SettingsDesktopPlatform): SettingsSearchHit[] {
  const wanted = normal(query);
  if (!wanted) return [];
  const words = wanted.split(" ");
  return ENTRIES.flatMap((entry, index) => {
    if (entry.at === "window-behavior" && !showsWindowBehaviorSection(platform)) return [];
    const [title, section, page] = [entry.title, entry.section, TAB_LABELS[entry.tab]].map((key) => tr(key)) as [string, string, string];
    const keys = [entry.title, entry.section, TAB_LABELS[entry.tab], entry.desc].filter((key): key is string => Boolean(key));
    const text = normal(keys.flatMap((key) => [tr(key), textIn("zh-CN", key), textIn("en-US", key)]).join(" "));
    if (!words.every((word) => text.includes(word))) return [];
    const name = normal(title);
    const score =
      (name === wanted ? 1000 : name.startsWith(wanted) ? 700 : name.includes(wanted) ? 500 : 0) +
      (normal(section).includes(wanted) ? 300 : 0) +
      (normal(page).includes(wanted) ? 100 : 0);
    return [{ hit: { entry, title, where: entry.id === entry.tab || title === page ? page : `${page} · ${section}` }, score, index }];
  })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ hit }) => hit);
}
