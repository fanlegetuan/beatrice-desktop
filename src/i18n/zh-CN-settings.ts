/**
 * Settings topic translations (zh-CN) — M5 Settings parity batches.
 * Product names strictly use `{appTitle}` (interpolated by `tr()`).
 */
export const ZH_CN_SETTINGS_TRANSLATIONS: Record<string, string> = {
  "settings.computerUse.directControl.install": "安装",
  "settings.about.autoUpdateTitle": "自动安装更新",
  "settings.about.autoUpdateOnQuit": "打开后会自动检查并下载新版本，在你退出应用时安装，不会中途重启。",
  "settings.about.debugLogRequests": "打开后额外记录每个网络请求的接口名、结果和耗时，不记录对话内容。定位问题后请关闭。",
  "settings.about.logsFileLabel": "运行记录",
  "settings.about.logsSave": "保存到文件",
  "settings.about.logsSaved": "运行记录已保存到 {file}",
  "settings.about.logsSaveFailed": "保存运行记录失败",
  "settings.about.logUpload.uploadByHand": "遇到问题时点「上传」，把运行记录送到你登录的这台服务器，成功后给出上传编号，报障时把编号发给管理员即可。",
  "settings.about.logUpload.lastCode": "上传编号：{code}",
  "settings.mcp.fields.commandOnServer": "命令在 {appTitle} 服务器上运行，按服务器上的命令和路径填写；仅 Claude 可用。",
  "settings.mcp.errors.tokenEncryptFailed": "无法在本机加密保存 Token，配置未保存",
  "settings.appearance.localThemes.copySaved": "已保存到 {file}，改好颜色后点旁边的导入即可使用",
  "settings.appearance.localThemes.remove": "删除这个本地主题",
  "settings.defaults.restore": "恢复默认",
  "settings.defaults.restored": "已恢复默认设置",

  // LinkOpenSection (upstream i18n/locales/zh-CN/common.json settings.linkOpen)
  "settings.linkOpen.title": "链接打开方式",
  "settings.linkOpen.description": "消息里左键点击网页或本机链接时的默认打开位置。右键仍可临时选择另一种方式。",
  "settings.linkOpen.web.label": "外部网页",
  "settings.linkOpen.web.description": "互联网上的网页链接。",
  "settings.linkOpen.web.ariaLabel": "选择外部网页的默认打开位置",
  "settings.linkOpen.local.label": "内部网页",
  "settings.linkOpen.local.description": "本地硬盘上的 HTML 文件，以及本机地址（localhost）。",
  "settings.linkOpen.local.ariaLabel": "选择内部网页的默认打开位置",
  "settings.linkOpen.options.sidebar": "内置侧边栏浏览器",
  "settings.linkOpen.options.external": "系统默认浏览器",
  "settings.linkOpen.openInSidebar": "在内置侧边栏浏览器打开",
  "settings.linkOpen.openInExternal": "在系统默认浏览器打开",

  // WindowBehaviorSection (upstream settings.windowBehavior — strictly NO keepAwake per AWB)
  "settings.windowBehavior.title": "应用行为",
  "settings.windowBehavior.loginItem.label": "登录电脑后自动启动 {appTitle}",
  "settings.windowBehavior.loginItem.hint": "登录系统后自动打开 {appTitle}，默认关闭",
  "settings.windowBehavior.closeBehavior.label": "关闭主窗口时",
  "settings.windowBehavior.closeBehavior.hint": "关闭窗口后任务会继续运行；要退出，可以右键托盘图标。",
  "settings.windowBehavior.closeBehavior.aria": "选择关闭主窗口时的行为",
  "settings.windowBehavior.closeBehavior.tray": "收起到托盘",
  "settings.windowBehavior.closeBehavior.quit": "退出 {appTitle}",
  "settings.windowBehavior.trayMenu.show": "打开 {appTitle}",
  "settings.windowBehavior.trayMenu.quit": "退出 {appTitle}",
  "settings.windowBehavior.trayError.title": "无法收起到托盘",
  "settings.windowBehavior.trayError.message": "系统托盘图标创建失败，窗口将保持打开。",
  "settings.windowBehavior.swallowActivationClickLabel": "后台窗口首次左键点击仅激活不透传",
  "settings.windowBehavior.swallowActivationClickHint": "开启后，从后台切回窗口时的第一下左键点击只把窗口带到前台，不触发页面按钮或选中文本(避免误触)。\n关闭后即可一次点击继续操作，双屏使用时更顺手，但可能误触按钮。",
  "settings.windowBehavior.swallowActivationClickAria": "切换后台窗口首次左键点击是否吞掉",
  "settings.windowBehavior.macRestartNote": "macOS 上需要重启应用才能生效。",

  // NotificationSection (upstream settings.notifications — strictly NO Feishu/WeCom IM bots per AWB)
  "settings.notifications.title": "通知",
  "settings.notifications.chibiLabel": "任务结束或团队收件箱有新通知时弹出角落角色",
  "settings.notifications.chibiAria": "选择角落角色提示方式",
  "settings.notifications.chibiModes.always": "始终弹出",
  "settings.notifications.chibiModes.unfocused": "仅失焦",
  "settings.notifications.chibiModes.off": "关闭",
  "settings.notifications.chibiHints.always": "无论窗口是否在前台，任务完成、失败、等待回复，或团队收件箱有新通知时都会出现 {appTitle}，并播放提示音；正在看的那一条不弹。",
  "settings.notifications.chibiHints.off": "不弹出角落角色。",
  "settings.notifications.permission.granted": "系统通知权限已开启",
  "settings.notifications.permission.default": "尚未请求系统通知权限",
  "settings.notifications.permission.denied": "系统通知已被操作系统禁用，请在系统设置中开启",
  "settings.notifications.permission.unavailable": "当前运行环境不支持系统通知",
  "settings.notifications.permission.requestBtn": "请求通知权限",
  "settings.notifications.permission.testBtn": "发送测试通知",
  "settings.notifications.permission.testBody": "{appTitle} 系统通知工作正常。",
  "settings.notifications.sessionEvent.untitled": "未命名任务",
  "settings.notifications.sessionEvent.soloSource": "个人",
  "settings.notifications.sessionEvent.done": "已完成 ✓",
  "settings.notifications.sessionEvent.error": "执行失败",
  "settings.notifications.sessionEvent.needsReply": "需要你回复",
  "settings.notifications.sessionEvent.more": "另有 {count} 条",

  // FontFamilyPicker & Appearance Fonts (upstream i18n/locales/zh-CN/common.json settings.appearance.font)
  "settings.appearance.font.reset": "恢复默认",
  "settings.appearance.font.title": "字体",
  "settings.appearance.font.defaultPreset": "默认",
  "settings.appearance.font.presets": "预设",
  "settings.appearance.font.custom": "自定义",
  "settings.appearance.font.customPlaceholder": "输入 font-family",
  "settings.appearance.font.applyCustom": "应用",
  "settings.appearance.font.uiFamily.label": "界面字体",
  "settings.appearance.font.uiFamily.description": "用于菜单、设置、对话正文等界面文字。",
  "settings.appearance.font.uiFamily.aria": "选择界面字体",
  "settings.appearance.font.uiSize.label": "界面字号",
  "settings.appearance.font.uiSize.description": "影响对话正文、设置、菜单和弹窗等界面文字。",
  "settings.appearance.font.uiSize.aria": "调整界面字号",
  "settings.appearance.font.codeFamily.label": "代码字体",
  "settings.appearance.font.codeFamily.description": "用于代码块、diff、编辑器和路径类等宽文本。",
  "settings.appearance.font.codeFamily.aria": "选择代码字体",
  "settings.appearance.font.codeSize.label": "代码字号",
  "settings.appearance.font.codeSize.description": "只影响代码块、diff 和编辑器，不影响内联代码、状态数字、徽标和路径标签。",
  "settings.appearance.font.codeSize.aria": "调整代码字号",
  "settings.appearance.font.terminalFamily.label": "终端字体",
  "settings.appearance.font.terminalFamily.description": "仅用于内置终端，建议使用等宽字体。",
  "settings.appearance.font.terminalFamily.aria": "选择终端字体",
  "settings.appearance.font.terminalSize.label": "终端字号",
  "settings.appearance.font.terminalSize.description": "调整内置终端中的文字大小。",
  "settings.appearance.font.terminalSize.aria": "调整终端字号",
  "settings.appearance.font.presetsUi.default": "Inter（默认）",
  "settings.appearance.font.presetsUi.codexStyle": "Codex 风格",
  "settings.appearance.font.presetsUi.harmonyOS": "鸿蒙字体（旧版默认）",
  "settings.appearance.font.presetsCode.default": "Codex 风格（默认）",
  "settings.appearance.font.presetsCode.jetbrainsMono": "JetBrains Mono",
  "settings.appearance.font.presetsTerminal.default": "等宽字体（默认）",
  "settings.appearance.font.previewSamples.ui": "中文字体预览，清晰锐利 ABC xyz · a/b/c/d · a,b · 0123456789 !?@&",
  "settings.appearance.font.previewSamples.terminal": "$ echo \"终端字体预览\"\n终端字体预览\n0123456789 0O 1lI",

  // LayoutResetControl (upstream settings.appearance.layout)
  "settings.appearance.sidebarAndPanels": "侧边栏与面板",
  "settings.appearance.layout.label": "面板布局",
  "settings.appearance.layout.hint": "面板位置和宽度会保留到下次启动。如果布局变得难以使用，可以恢复默认排列。",
  "settings.appearance.layout.reset": "恢复默认布局",
  "settings.appearance.layout.resetSuccess": "已恢复默认面板布局",
  "settings.appearance.layout.resetFailed": "无法恢复默认面板布局",

  // ChatLayoutSettings (upstream settings.appearance.chatLayout)
  "settings.appearance.chatLayout.label": "对话布局",
  "settings.appearance.chatLayout.standard": "标准",
  "settings.appearance.chatLayout.wide": "宽屏",
  "settings.appearance.chatLayout.width": "内容宽度",
  "settings.appearance.chatLayout.hint": "按对话区扣除两侧留白后的宽度计算。窄栏会自动调整。",

  // SoloTaskPreferencesSection (upstream settings.soloTasks)
  "settings.soloTasks.title": "Solo 任务",
  "settings.soloTasks.defaultProject": "默认项目",
  "settings.soloTasks.defaultProjectHint": "用于从「新建」打开的空白任务。",
  "settings.soloTasks.lastProject": "沿用上次选择",
  "settings.soloTasks.idleArchive": "自动归档闲置任务",
  "settings.soloTasks.idleArchiveHint": "归档后可以从侧栏恢复。",
  "settings.soloTasks.off": "关闭",
  "settings.soloTasks.idleDays": "闲置 {count} 天",
  "settings.soloTasks.saveFailed": "保存 Solo 偏好失败。",

  // CompactionSection (upstream settings.compaction + settings.defaults.restoreFailed)
  "settings.defaults.restoreFailed": "恢复默认设置失败",
  "settings.compaction.title": "上下文压缩",
  "settings.compaction.description": "控制 Claude Code 何时自动压缩上下文。Codex 的上下文压缩由它自己管理，不受这里影响。",
  "settings.compaction.card.label": "压缩触发阈值",
  "settings.compaction.card.badge": "仅 Claude Code",
  "settings.compaction.card.description": "上下文占用达到该百分比时自动压缩。调低会更早压缩、保留更多余量；调高会更晚压缩、单轮上下文更满。",
  "settings.compaction.card.hint": "上下文占用达到该比例时自动压缩(等价于自动执行 /compact)。修改即时生效，下一轮对话结束时按新比例判断。",
  "settings.compaction.card.sliderAria": "调整 Claude Code 自动压缩触发阈值",

  // QuotaRetrySection (upstream QuotaRetrySection.tsx:20-30)
  "settings.quotaRetry.soloLabel": "额度恢复后自动继续",
  "settings.quotaRetry.soloHint": "额度耗尽导致会话暂停时，额度恢复后自动继续当前会话。",
  "settings.quotaRetry.teamLabel": "额度恢复后自动重试",
  "settings.quotaRetry.teamHint": "数字员工因额度耗尽失败时，额度恢复后自动重新运行。",
  "settings.quotaRetry.saveFailed": "保存设置失败",

  // AwbSshBrowseDialog (upstream settings.remoteControl.awbHosts.browseDialog & projects)
  "settings.remoteControl.awbHosts.browseBtn": "浏览目录",
  "settings.remoteControl.awbHosts.browseDialog.title": "添加为项目",
  "settings.remoteControl.awbHosts.browseDialog.hint": "浏览远端 SSH 主机目录并将其添加为项目工作区。",
  "settings.remoteControl.awbHosts.browseDialog.host": "远程主机",
  "settings.remoteControl.awbHosts.browseDialog.selectHostPlaceholder": "选择一台已配置的 SSH 主机",
  "settings.remoteControl.awbHosts.browseDialog.pathPlaceholder": "/home/ubuntu",
  "settings.remoteControl.awbHosts.browseDialog.go": "转到",
  "settings.remoteControl.awbHosts.browseDialog.refresh": "刷新",
  "settings.remoteControl.awbHosts.browseDialog.showHidden": "显示隐藏目录",
  "settings.remoteControl.awbHosts.browseDialog.hideHidden": "隐藏隐藏目录",
  "settings.remoteControl.awbHosts.browseDialog.loading": "正在连接并列出目录…",
  "settings.remoteControl.awbHosts.browseDialog.empty": "没有子目录",
  "settings.remoteControl.awbHosts.browseDialog.listFailed": "无法列出该目录",
  "settings.remoteControl.awbHosts.browseDialog.pathEmpty": "请选择一个目录",
  "settings.remoteControl.awbHosts.browseDialog.alreadyAdded": "{path} 已经添加为项目",
  "settings.remoteControl.awbHosts.browseDialog.pickHostFirst": "请先在上方选择一台主机",
  "settings.remoteControl.awbHosts.browseDialog.cancel": "取消",
  "settings.remoteControl.awbHosts.browseDialog.add": "添加为项目",
  "settings.remoteControl.awbHosts.browseDialog.added": "已添加为项目",
  "settings.remoteControl.awbHosts.projects.notADirectory": "{path} 不是一个目录",

  // TipsSection (upstream settings.compatMode / promptRecommendation / silentEncryptedRetry)
  "settings.compatMode.title": "小技巧",
  "settings.compatMode.description": "一些功能性开关，部分需要新建任务才会生效(具体见各 cell 说明)。",
  "settings.promptRecommendation.label": "输入框推荐提示词",
  "settings.promptRecommendation.description": "AI 回复结束后，输入框会显示预测的后续提示词，按 Tab 键可快速填入。",
  "settings.promptRecommendation.toggleAria": "切换输入框推荐提示词",
  "settings.silentEncryptedRetry.cell.label": "静默丢弃协议加密内容并重试",
  "settings.silentEncryptedRetry.cell.description": "切换供应商时，自动丢弃历史中上一供应商的加密推理内容并静默重发，避免任务卡死；首次触发后到下次切换模型前持续生效。代价：被丢弃的那几轮模型会重新推理、略多花 token。默认开启。",
  "settings.silentEncryptedRetry.toggleAria": "切换\"静默丢弃协议加密内容并重试\"",
  "settings.silentEncryptedRetry.toast.enabled": "已开启静默加密内容重试。",
  "settings.silentEncryptedRetry.toast.disabled": "已关闭静默加密内容重试。",
  "settings.silentEncryptedRetry.toast.toggleFailed": "切换静默加密内容重试失败",

  // Settings Sidebar tabs (#10-#34)

  // Personalization (#12): Custom Prompts & Memory
  "settings.personalization.subtitle": "自定义提示词",
  "settings.personalization.description": "为你的助手提供额外的指令和上下文。",
  "settings.personalization.save": "保存",
  "settings.personalization.overLimit": " — 已超出长度限制",
  "settings.memory.title": "记忆",
  "settings.memory.description": "用于帮助用户实现基于工作区的记忆，改变设置之后理论上需要新建 Agent 会话才会生效，如果觉得记忆系统出现问题可以点击 Reset 或者关闭。",

  // Model Catalog (#13-#14)

  // Usage History (#15-#17)

  // Shortcuts (#18-#21)
  "settings.shortcuts.none": "未设置",
  "settings.shortcuts.editAria": "修改 {name} 的快捷键",
  "settings.shortcuts.deleteAria": "删除 {name} 的快捷键",

  // Remote Control (#24-#26)

  // Built-in Tools & Custom MCP (#27-#30)

  // Computer Use (#32-#33)
  "settings.computerUse.title": "自动操作",

  // Help (#31)
  "settings.help.title": "帮助",
  "settings.help.qnaTitle": "直接提问",

  // About (#34)
  "settings.about.appVersionLabel": "应用版本号",
  "settings.about.codexVersionLabel": "Codex 版本号",
  "settings.about.debugLogLabel": "Debug 日志",

  // Storage and the theme folder
  "settings.appearance.localThemes.copyMade": "已生成 {file}，改好颜色并保存后点“刷新”即可生效",
  "settings.appearance.localThemes.refreshedWithProblems": "已刷新，但有 {count} 个文件不能用",
  "settings.about.storage.cleanHint": "删除已归档很久的任务里存在这台电脑上的消息，任务本身会保留；服务器上还有记录的，再打开任务时会重新取回。",
  "settings.about.storage.cleanButton": "清理",
  "settings.about.storage.cleanTitle": "清理旧消息？",
  "settings.about.storage.cleanCount": "将清理 {tasks} 个归档任务里的 {messages} 条消息（约 {size}）。",
  "settings.about.storage.cleanWithBackup": "清理前会先备份数据库；备份不成功就不清理。",
  "settings.about.storage.cleanWithoutBackup": "这次不做备份，服务器上没有的消息清理后找不回来。",
  "settings.about.storage.cleaned": "已清理 {messages} 条消息，数据库缩小 {size}。",
  "settings.about.storage.notCompacted": "数据库正忙，空间会留着以后使用。",
  "settings.about.storage.browserLabel": "Agent 专用浏览器的数据",
  "settings.about.storage.browserHint": "包括网页登录状态和缓存。清除后，Agent 要用的网站需要重新登录。",
  "settings.about.storage.browserClear": "清除",
  "settings.about.storage.browserClearTitle": "清除 Agent 专用浏览器的数据？",
  "settings.about.storage.browserClearText": "这个浏览器会先关闭，里面的登录状态全部失效。你自己平时用的浏览器不受影响。",
  "settings.about.storage.browserCleared": "已清除 Agent 专用浏览器的数据",
  "settings.agentBrowser.external": "独立窗口",
  "settings.agentBrowser.sidebar": "侧边栏（试验）",
  "settings.agentBrowser.externalHint": "Agent 在自己的浏览器窗口里操作，不影响你正在看的内容。",
  "settings.agentBrowser.sidebarHint": "Agent 在右侧栏的浏览器里操作，用的是你在那里的登录状态。只有一个页面，你和 Agent 共用。",
  "settings.agentBrowser.confirmTitle": "让 Agent 使用侧边栏浏览器？",
  "settings.agentBrowser.confirmBody": "Agent 将能操作你在侧边栏里已登录的网站。为此应用会在本机打开一个调试端口，这台电脑上的其他程序理论上也能通过它访问应用里的网页。重新启动应用后生效。",
  "settings.agentBrowser.confirmYes": "使用",
  "settings.agentBrowser.restart": "重新启动应用后，Agent 才能使用侧边栏浏览器。",
  "settings.appearance.wallpaper.customRemoveFailed": "未能清除已保存的壁纸，请重试。",
};
