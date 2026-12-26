/**
 * Settings topic translations (en-US) — M5 Settings parity batches.
 * Product names strictly use `{appTitle}` (interpolated by `tr()`).
 */
export const EN_US_SETTINGS_TRANSLATIONS: Record<string, string> = {
  "settings.computerUse.directControl.install": "Install",
  "settings.about.autoUpdateTitle": "Install updates by themselves",
  "settings.about.autoUpdateOnQuit": "Looks for new versions and downloads them by itself; they are installed when you quit the app, never in between.",
  "settings.about.debugLogRequests": "Also records the name, result and duration of every network request, never what is said in conversations. Turn it off once the problem is found.",
  "settings.about.logsFileLabel": "Activity log",
  "settings.about.logsSave": "Save to file",
  "settings.about.logsSaved": "Activity log saved to {file}",
  "settings.about.logsSaveFailed": "Could not save the activity log",
  "settings.about.logUpload.uploadByHand": "When something goes wrong, press Upload to send the activity log to the server you are signed in to. You get an upload code to pass on to your administrator.",
  "settings.about.logUpload.lastCode": "Upload code: {code}",
  "settings.mcp.fields.commandOnServer": "The command runs on the {appTitle} server; use the commands and paths there. Claude only.",
  "settings.mcp.errors.tokenEncryptFailed": "Could not encrypt the token on this device; server not saved",
  "settings.appearance.localThemes.copySaved": "Saved to {file}. Edit its colors, then import it with the button next to this one",
  "settings.appearance.localThemes.remove": "Remove this local theme",
  "settings.defaults.restore": "Restore default",
  "settings.defaults.restored": "Restored default settings",

  // LinkOpenSection (upstream i18n/locales/en/common.json settings.linkOpen)
  "settings.linkOpen.title": "Link open behavior",
  "settings.linkOpen.description": "Where message links open on left click. Right-click still lets you pick the other option once.",
  "settings.linkOpen.web.label": "Web pages",
  "settings.linkOpen.web.description": "Links on the public internet.",
  "settings.linkOpen.web.ariaLabel": "Choose where web pages open",
  "settings.linkOpen.local.label": "Local pages",
  "settings.linkOpen.local.description": "HTML files on this computer, and localhost addresses.",
  "settings.linkOpen.local.ariaLabel": "Choose where local pages open",
  "settings.linkOpen.options.sidebar": "Sidebar browser",
  "settings.linkOpen.options.external": "System browser",
  "settings.linkOpen.openInSidebar": "Open in sidebar browser",
  "settings.linkOpen.openInExternal": "Open in system browser",

  // WindowBehaviorSection (upstream settings.windowBehavior — strictly NO keepAwake per AWB)
  "settings.windowBehavior.title": "App Behavior",
  "settings.windowBehavior.loginItem.label": "Start {appTitle} at Login",
  "settings.windowBehavior.loginItem.hint": "Open {appTitle} automatically when you sign in to your computer. Off by default.",
  "settings.windowBehavior.closeBehavior.label": "When closing the main window",
  "settings.windowBehavior.closeBehavior.hint": "Tasks keep running after the window is closed; right-click the tray icon to quit.",
  "settings.windowBehavior.closeBehavior.aria": "Choose what happens when the main window closes",
  "settings.windowBehavior.closeBehavior.tray": "Minimize to tray",
  "settings.windowBehavior.closeBehavior.quit": "Quit {appTitle}",
  "settings.windowBehavior.trayMenu.show": "Open {appTitle}",
  "settings.windowBehavior.trayMenu.quit": "Quit {appTitle}",
  "settings.windowBehavior.trayError.title": "Could not minimize to tray",
  "settings.windowBehavior.trayError.message": "The system tray icon could not be created, so the window will stay open.",
  "settings.windowBehavior.swallowActivationClickLabel": "First left-click on a background window only activates, doesn't fall through",
  "settings.windowBehavior.swallowActivationClickHint": "When on, the first left-click that brings the window back from background only raises it — page buttons don't fire and no text is selected.\nTurn off to continue working with a single click (better for dual-monitor setups), at the cost of possibly triggering buttons unintentionally.",
  "settings.windowBehavior.swallowActivationClickAria": "Toggle whether the first left-click on a background window is swallowed",
  "settings.windowBehavior.macRestartNote": "On macOS, restart the app for changes to take effect.",

  // NotificationSection (upstream settings.notifications — strictly NO Feishu/WeCom IM bots per AWB)
  "settings.notifications.title": "Notifications",
  "settings.notifications.chibiLabel": "Show a corner character when a session finishes or your team inbox gets a new notification",
  "settings.notifications.chibiAria": "Choose when the corner character appears",
  "settings.notifications.chibiModes.always": "Always",
  "settings.notifications.chibiModes.unfocused": "Unfocused only",
  "settings.notifications.chibiModes.off": "Off",
  "settings.notifications.chibiHints.always": "{appTitle} appears with a sound whenever a session finishes, fails, or needs a reply, or your team inbox gets a new notification, even if the window is in front. Nothing pops up for the item you are looking at.",
  "settings.notifications.chibiHints.unfocused": "The character and sound appear only after you switch away from {appTitle}.",
  "settings.notifications.chibiHints.off": "Do not show the corner character.",
  "settings.notifications.permission.granted": "System notifications are enabled",
  "settings.notifications.permission.default": "System notification permission not requested yet",
  "settings.notifications.permission.denied": "System notifications are disabled in OS Settings",
  "settings.notifications.permission.unavailable": "System notifications are unavailable in this runtime",
  "settings.notifications.permission.requestBtn": "Request permission",
  "settings.notifications.permission.testBtn": "Send test notification",
  "settings.notifications.permission.testBody": "{appTitle} system notifications are working.",
  "settings.notifications.sessionEvent.untitled": "Untitled session",
  "settings.notifications.sessionEvent.soloSource": "Solo",
  "settings.notifications.sessionEvent.done": "Completed ✓",
  "settings.notifications.sessionEvent.error": "Failed",
  "settings.notifications.sessionEvent.needsReply": "Reply needed",

  // FontFamilyPicker & Appearance Fonts (upstream i18n/locales/en/common.json settings.appearance.font)
  "settings.appearance.font.reset": "Reset to default",
  "settings.appearance.font.title": "Fonts",
  "settings.appearance.font.defaultPreset": "Default",
  "settings.appearance.font.presets": "Presets",
  "settings.appearance.font.custom": "Custom",
  "settings.appearance.font.customPlaceholder": "Enter font-family",
  "settings.appearance.font.applyCustom": "Apply",
  "settings.appearance.font.uiFamily.label": "UI font",
  "settings.appearance.font.uiFamily.description": "Used by menus, settings, chat text, and other interface text.",
  "settings.appearance.font.uiFamily.aria": "Select UI font",
  "settings.appearance.font.uiSize.label": "UI font size",
  "settings.appearance.font.uiSize.description": "Affects chat text, settings, menus, dialogs, and other interface text.",
  "settings.appearance.font.uiSize.aria": "Adjust UI font size",
  "settings.appearance.font.codeFamily.label": "Code font",
  "settings.appearance.font.codeFamily.description": "Used by code blocks, diffs, editors, and path-like monospace text.",
  "settings.appearance.font.codeFamily.aria": "Select code font",
  "settings.appearance.font.codeSize.label": "Code font size",
  "settings.appearance.font.codeSize.description": "Only affects code blocks, diffs, and editors, not inline code, status numbers, badges, or path labels.",
  "settings.appearance.font.codeSize.aria": "Adjust code font size",
  "settings.appearance.font.terminalFamily.label": "Terminal font",
  "settings.appearance.font.terminalFamily.description": "Used only by the built-in terminal. A monospace font is recommended.",
  "settings.appearance.font.terminalFamily.aria": "Select terminal font",
  "settings.appearance.font.terminalSize.label": "Terminal font size",
  "settings.appearance.font.terminalSize.description": "Adjust the text size in the built-in terminal.",
  "settings.appearance.font.terminalSize.aria": "Adjust terminal font size",
  "settings.appearance.font.presetsUi.default": "Inter (Default)",
  "settings.appearance.font.presetsUi.codexStyle": "Codex style",
  "settings.appearance.font.presetsUi.harmonyOS": "HarmonyOS Sans (legacy default)",
  "settings.appearance.font.presetsCode.default": "Codex style (Default)",
  "settings.appearance.font.presetsCode.jetbrainsMono": "JetBrains Mono",
  "settings.appearance.font.presetsTerminal.default": "Monospace (Default)",
  "settings.appearance.font.previewSamples.ui": "The quick brown fox jumps over the lazy dog ABC xyz · a/b/c/d · a,b · 0123456789 !?@&",
  "settings.appearance.font.previewSamples.terminal": "$ echo \"Terminal font preview\"\nTerminal font preview\n0123456789 0O 1lI",

  // LayoutResetControl (upstream settings.appearance.layout)
  "settings.appearance.sidebarAndPanels": "Sidebar & panels",
  "settings.appearance.layout.label": "Panel layout",
  "settings.appearance.layout.hint": "Panel positions and widths persist across restarts. Restore the default arrangement if the layout becomes difficult to use.",
  "settings.appearance.layout.reset": "Restore default layout",
  "settings.appearance.layout.resetSuccess": "Default panel layout restored",
  "settings.appearance.layout.resetFailed": "Could not restore the default panel layout",

  // ChatLayoutSettings (upstream settings.appearance.chatLayout)
  "settings.appearance.chatLayout.label": "Chat layout",
  "settings.appearance.chatLayout.standard": "Standard",
  "settings.appearance.chatLayout.wide": "Wide",
  "settings.appearance.chatLayout.width": "Content width",
  "settings.appearance.chatLayout.hint": "A share of the space between the chat margins. Narrow panes adjust automatically.",

  // SoloTaskPreferencesSection (upstream settings.soloTasks)
  "settings.soloTasks.title": "Solo tasks",
  "settings.soloTasks.defaultProject": "Default project",
  "settings.soloTasks.defaultProjectHint": "Applies to a blank task opened from New.",
  "settings.soloTasks.lastProject": "Use the last selection",
  "settings.soloTasks.idleArchive": "Archive idle tasks",
  "settings.soloTasks.idleArchiveHint": "Archived tasks can be restored from the sidebar.",
  "settings.soloTasks.off": "Off",
  "settings.soloTasks.idleDays": "After {count} days",
  "settings.soloTasks.saveFailed": "Could not save the Solo preference.",

  // CompactionSection (upstream settings.compaction + settings.defaults.restoreFailed)
  "settings.defaults.restoreFailed": "Failed to restore default settings",
  "settings.compaction.title": "Context compaction",
  "settings.compaction.description": "Control when Claude Code automatically compacts context. Codex manages context compaction on its own, so this setting does not affect it.",
  "settings.compaction.card.label": "Compaction trigger threshold",
  "settings.compaction.card.badge": "Claude Code only",
  "settings.compaction.card.description": "Automatically compact when context usage reaches this percentage. Lower values compact earlier and keep more headroom; higher values compact later and allow fuller turns.",
  "settings.compaction.card.hint": "Automatically compacts when context usage reaches this percentage, equivalent to running /compact automatically. Changes take effect immediately and are checked after the next chat turn ends.",
  "settings.compaction.card.sliderAria": "Adjust Claude Code auto-compaction trigger threshold",

  // QuotaRetrySection (upstream QuotaRetrySection.tsx:20-30)
  "settings.quotaRetry.soloLabel": "Auto-resume after quota resets",
  "settings.quotaRetry.soloHint": "Automatically resume the current session when quota resets after a quota-exhausted pause.",
  "settings.quotaRetry.teamLabel": "Auto-retry after quota resets",
  "settings.quotaRetry.teamHint": "Automatically re-run digital employees that failed due to quota exhaustion once quota resets.",
  "settings.quotaRetry.saveFailed": "Failed to save setting",

  // AwbSshBrowseDialog (upstream settings.remoteControl.awbHosts.browseDialog & projects)
  "settings.remoteControl.awbHosts.browseBtn": "Browse",
  "settings.remoteControl.awbHosts.browseDialog.title": "Add as project",
  "settings.remoteControl.awbHosts.browseDialog.hint": "Browse directories on a remote SSH host and register the selected path as a project workspace.",
  "settings.remoteControl.awbHosts.browseDialog.host": "Remote host",
  "settings.remoteControl.awbHosts.browseDialog.selectHostPlaceholder": "Select a configured SSH host",
  "settings.remoteControl.awbHosts.browseDialog.pathPlaceholder": "/home/ubuntu",
  "settings.remoteControl.awbHosts.browseDialog.go": "Go",
  "settings.remoteControl.awbHosts.browseDialog.refresh": "Refresh",
  "settings.remoteControl.awbHosts.browseDialog.showHidden": "Show hidden directories",
  "settings.remoteControl.awbHosts.browseDialog.hideHidden": "Hide hidden directories",
  "settings.remoteControl.awbHosts.browseDialog.loading": "Connecting and listing folders…",
  "settings.remoteControl.awbHosts.browseDialog.empty": "No subdirectories",
  "settings.remoteControl.awbHosts.browseDialog.listFailed": "Could not list this directory",
  "settings.remoteControl.awbHosts.browseDialog.pathEmpty": "Choose a directory",
  "settings.remoteControl.awbHosts.browseDialog.alreadyAdded": "{path} is already a project",
  "settings.remoteControl.awbHosts.browseDialog.pickHostFirst": "Pick a host above first",
  "settings.remoteControl.awbHosts.browseDialog.cancel": "Cancel",
  "settings.remoteControl.awbHosts.browseDialog.add": "Add as project",
  "settings.remoteControl.awbHosts.browseDialog.added": "Added as a project",
  "settings.remoteControl.awbHosts.projects.notADirectory": "{path} is not a directory",

  // TipsSection (upstream settings.compatMode / promptRecommendation / silentEncryptedRetry)
  "settings.compatMode.title": "Tips",
  "settings.compatMode.description": "Functional toggles. Some require a new session to take effect (see individual cell descriptions).",
  "settings.promptRecommendation.label": "Prompt recommendations in input",
  "settings.promptRecommendation.description": "After a reply finishes, the input shows a predicted follow-up prompt. Press Tab to fill it in.",
  "settings.promptRecommendation.toggleAria": "Toggle prompt recommendations",
  "settings.silentEncryptedRetry.cell.label": "Silently drop protocol-encrypted content and retry",
  "settings.silentEncryptedRetry.cell.description": "When switching providers, automatically drop encrypted reasoning from history and resend silently. After the first trigger, it stays active until the next model switch. On by default.",
  "settings.silentEncryptedRetry.toggleAria": "Toggle silently dropping protocol-encrypted content and retrying",
  "settings.silentEncryptedRetry.toast.enabled": "Silent encrypted-content retry is on.",
  "settings.silentEncryptedRetry.toast.disabled": "Silent encrypted-content retry is off.",
  "settings.silentEncryptedRetry.toast.toggleFailed": "Failed to switch silent encrypted-content retry",

  // Settings Sidebar tabs (#10-#34)

  // Personalization (#12): Custom Prompts & Memory
  "settings.personalization.subtitle": "Custom Prompts",
  "settings.personalization.description": "Give your assistants extra instructions and context.",
  "settings.personalization.save": "Save",
  "settings.personalization.overLimit": " — over limit",
  "settings.memory.title": "Memory",

  // Model Catalog (#13-#14)

  // Usage History (#15-#17)

  // Shortcuts (#18-#21)
  "settings.shortcuts.none": "Not set",

  // Remote Control (#24-#26)

  // Built-in Tools & Custom MCP (#27-#30)

  // Computer Use (#32-#33)

  // Help (#31)
  "settings.help.title": "Help",

  // About (#34)

  // Storage and the theme folder
  "settings.appearance.localThemes.copyMade": "Created {file}. Change its colors, save it and press Refresh",
  "settings.appearance.localThemes.refreshedWithProblems": "Refreshed, but {count} files cannot be used",
  "settings.about.storage.cleanHint": "Deletes the messages this computer keeps of tasks archived long ago. The tasks stay, and what the server still has is loaded again when you open one.",
  "settings.about.storage.cleanButton": "Clean up",
  "settings.about.storage.cleanTitle": "Clean up old messages?",
  "settings.about.storage.cleanCount": "This removes {messages} messages (about {size}) of {tasks} archived tasks.",
  "settings.about.storage.cleanWithBackup": "The database is backed up first. If that fails, nothing is deleted.",
  "settings.about.storage.cleanWithoutBackup": "There will be no backup. Messages the server does not have are lost.",
  "settings.about.storage.cleaned": "Removed {messages} messages. The database is {size} smaller.",
  "settings.about.storage.notCompacted": "The database was busy, so the space is kept for later use.",
  "settings.about.storage.browserLabel": "Data of the agents' browser",
  "settings.about.storage.browserHint": "Sign-ins and cache. After clearing it, sign in again on the sites your agents use.",
  "settings.about.storage.browserClear": "Clear",
  "settings.about.storage.browserClearTitle": "Clear the data of the agents' browser?",
  "settings.about.storage.browserClearText": "That browser is closed and signed out everywhere. The browser you use yourself is not affected.",
  "settings.about.storage.browserCleared": "Cleared the data of the agents' browser",
  "settings.agentBrowser.external": "Own window",
  "settings.agentBrowser.sidebar": "Sidebar (experimental)",
  "settings.agentBrowser.externalHint": "Agents work in a browser window of their own and leave alone what you are looking at.",
  "settings.agentBrowser.sidebarHint": "Agents work in the browser of the right sidebar, signed in as you are there. There is one page, which you share.",
  "settings.agentBrowser.confirmTitle": "Let agents use the sidebar browser?",
  "settings.agentBrowser.confirmBody": "Agents will be able to act on the sites you are signed in to in the sidebar. For this the app opens a debugging port on this computer, through which other programs here could in theory reach the web pages in the app too. It takes effect after the app is restarted.",
  "settings.agentBrowser.confirmYes": "Use it",
  "settings.agentBrowser.restart": "Agents can use the sidebar browser once the app has been restarted.",
  "settings.appearance.wallpaper.customRemoveFailed": "Could not clear the saved wallpaper. Please try again.",
};
