import { Storage, platform, signal } from "nsh";
import {
  buildClaudeCustomMcpWire,
  buildCodexCustomMcpConfigOverrides,
  hasSameHttpOrigin,
  localMcpPrograms,
  parseStdioCommandLine,
  sanitizeCustomMcpId,
  type CustomMcpServerConfig,
} from "../agent/desktop/customMcpWire";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { runModelOneshot } from "../transport/nodeM3Client";
import { fetchTeamMeSettings, patchTeamMeSettings } from "../transport/teamP1Client";
import { tr } from "../i18n";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import { reportSilentError, setVerboseLogs } from "./diagnosticsStore";
import {
  deserializeCustomMcpServersFromStorage,
  serializeCustomMcpServersForStorage,
} from "./mcpTokenCipher";
import { scopedStorageKey } from "./persistence";
import type { AgentEngine, AwbSessionCredentials, ConnectionMode } from "../transport/types";

export {
  buildClaudeCustomMcpWire,
  buildCodexCustomMcpConfigOverrides,
  localMcpPrograms,
  parseStdioCommandLine,
  sanitizeCustomMcpId,
  type CustomMcpServerConfig,
};

const CUSTOM_MCP_SUFFIX = "customMcpServers.v1";
const BUILTIN_TOOLS_SUFFIX = "builtinTools.v1";
const SHORTCUT_OVERRIDES_SUFFIX = "appShortcuts.v1";
const HELP_THREAD_SUFFIX = "helpThread.v1";
const ABOUT_PREFS_SUFFIX = "aboutPrefs.v1";

// ---------------------------------------------------------------------------
// 14.1 Personal Custom MCP Servers (local per account + Claude/Codex wire builders)
// ---------------------------------------------------------------------------

export const customMcpServers = signal<CustomMcpServerConfig[]>([]);

/** Raw encrypted MCP bearerTokens that failed decryption on hydrate, preserved across unrelated edits. */
let preservedEncryptedMcpTokens = new Map<string, string>();

function prepareAndPersistCustomMcp(
  servers: readonly CustomMcpServerConfig[],
  preserved: ReadonlyMap<string, string>,
  explicitKey?: string | null,
): { ok: true; writePromise: Promise<void> } | { ok: false; error: unknown } {
  const key = explicitKey === undefined ? scopedStorageKey(CUSTOM_MCP_SUFFIX) : explicitKey;
  if (!key) return { ok: true, writePromise: Promise.resolve() };
  const encoded = serializeCustomMcpServersForStorage(servers, preserved);
  if (!encoded.ok) return encoded;
  const writePromise = Storage.setItem(key, JSON.stringify(encoded.serialized)).catch((err) =>
    reportSilentError("settings.saveCustomMcp", err),
  );
  return { ok: true, writePromise };
}

function freeMcpId(id: string): string {
  const taken = new Set(customMcpServers().map((server) => server.id));
  if (!taken.has(id)) return id;
  for (let n = 2; ; n += 1) {
    const next = `${id.slice(0, 37)}-${n}`;
    if (!taken.has(next)) return next;
  }
}

const HTTP_HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HTTP_HEADER_VAL_RE = /^[\x20-\x7e]*$/;

/** Adds a server, or changes the one with `existingId`. Names may repeat, ids may not. */
export function saveCustomMcpServer(input: {
  /** For a new one; made from the name when it is left out. */
  id?: string;
  name: string;
  transport: "http" | "sse" | "stdio";
  url?: string;
  headers?: Record<string, string>;
  bearerToken?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}, existingId?: string): { ok: true; item: CustomMcpServerConfig } | { ok: false; error: string } {
  const name = input.name.trim().slice(0, 60);
  if (!name) return { ok: false, error: "Server name is required" };
  let cleanHeaders: Record<string, string> | undefined;
  if (input.transport === "http" || input.transport === "sse") {
    if (!/^https?:\/\//i.test(input.url?.trim() ?? "")) {
      return { ok: false, error: "Valid http:// or https:// URL is required" };
    }
    if (input.headers && Object.keys(input.headers).length > 0) {
      const h: Record<string, string> = {};
      for (const [rawKey, rawVal] of Object.entries(input.headers)) {
        const k = rawKey.trim();
        const v = String(rawVal ?? "").trim();
        if (!k && !v) continue;
        if (!k || !HTTP_HEADER_NAME_RE.test(k)) {
          return { ok: false, error: `Invalid HTTP header name: "${rawKey}"` };
        }
        if (!HTTP_HEADER_VAL_RE.test(v)) {
          return { ok: false, error: `Invalid HTTP header value for "${k}"` };
        }
        h[k] = v;
      }
      if (Object.keys(h).length > 0) cleanHeaders = h;
    }
  }
  let parsedCommand: string | undefined;
  let parsedArgs: string[] | undefined = input.args?.length ? [...input.args] : undefined;
  let cleanEnv: Record<string, string> | undefined;
  if (input.transport === "stdio") {
    const rawCmd = input.command?.trim() ?? "";
    if (!rawCmd) {
      return { ok: false, error: "Command is required for stdio transport" };
    }
    if (parsedArgs && parsedArgs.length > 0) {
      parsedCommand = rawCmd;
    } else {
      const split = parseStdioCommandLine(rawCmd);
      if (!split.command) {
        return { ok: false, error: "Command is required for stdio transport" };
      }
      parsedCommand = split.command;
      parsedArgs = split.args.length > 0 ? split.args : undefined;
    }
    if (input.env && Object.keys(input.env).length > 0) {
      const envObj: Record<string, string> = {};
      for (const [rawKey, rawVal] of Object.entries(input.env)) {
        const k = rawKey.trim();
        if (!k) continue;
        envObj[k] = String(rawVal ?? "");
      }
      if (Object.keys(envObj).length > 0) cleanEnv = envObj;
    }
  }
  const id = existingId ?? freeMcpId(sanitizeCustomMcpId(input.id?.trim() || name));
  const item: CustomMcpServerConfig = {
    id,
    name,
    transport: input.transport,
    url: input.url?.trim() || undefined,
    ...(cleanHeaders ? { headers: cleanHeaders } : {}),
    bearerToken: input.bearerToken?.trim() || undefined,
    command: parsedCommand,
    ...(parsedArgs ? { args: parsedArgs } : {}),
    ...(cleanEnv ? { env: cleanEnv } : {}),
    enabled: customMcpServers().find((s) => s.id === existingId)?.enabled ?? true,
  };
  const prev = customMcpServers().find((s) => s.id === id);
  const nextList = prev
    ? customMcpServers().map((s) => (s.id === id ? item : s))
    : [...customMcpServers(), item];
  const nextPreserved = new Map(preservedEncryptedMcpTokens);
  const originOrTransportChanged = Boolean(
    prev && (prev.transport !== item.transport || !hasSameHttpOrigin(prev.url, item.url)),
  );
  if (item.bearerToken || item.transport === "stdio" || originOrTransportChanged) {
    nextPreserved.delete(id);
  }
  const persisted = prepareAndPersistCustomMcp(nextList, nextPreserved);
  if (!persisted.ok) {
    reportSilentError("settings.encryptMcpToken", persisted.error);
    return { ok: false, error: tr("settings.mcp.errors.tokenEncryptFailed") };
  }
  preservedEncryptedMcpTokens = nextPreserved;
  customMcpServers.set(nextList);
  return { ok: true, item };
}

export function toggleCustomMcpServer(id: string, enabled: boolean): void {
  const nextList = customMcpServers().map((s) => (s.id === id ? { ...s, enabled } : s));
  const persisted = prepareAndPersistCustomMcp(nextList, preservedEncryptedMcpTokens);
  if (!persisted.ok) {
    reportSilentError("settings.encryptMcpToken", persisted.error);
    return;
  }
  customMcpServers.set(nextList);
}

export function removeCustomMcpServer(id: string): void {
  const nextList = customMcpServers().filter((s) => s.id !== id);
  const nextPreserved = new Map(preservedEncryptedMcpTokens);
  nextPreserved.delete(id);
  const persisted = prepareAndPersistCustomMcp(nextList, nextPreserved);
  if (!persisted.ok) {
    reportSilentError("settings.encryptMcpToken", persisted.error);
    return;
  }
  preservedEncryptedMcpTokens = nextPreserved;
  customMcpServers.set(nextList);
}

// ---------------------------------------------------------------------------
// 14.2 Built-in Tools & Computer Use (strictly obeying AWB Hide List)
// ---------------------------------------------------------------------------

/** The tools of this client an agent on the server can be given. */
export interface BuiltinToolsState {
  ssh: boolean;
  docs: boolean;
  /** Commands and files of the user's own computer. Off until the user wants it; upstream starts with it on. */
  hostExec: boolean;
  /** Workers of its own for a task (`src/desktop-tools/orcaLeadTools.ts`). */
  collab: boolean;
  /** A browser of the agents' own on this computer (`src/agent/browser/`). */
  browser: boolean;
  /** Windows, mouse and keyboard of the user's own computer. Off until the user wants it, as upstream has it. */
  computer: boolean;
  /** Kept with the account on the server. */
  soloTeamTools: boolean;
}

export const DEFAULT_BUILTIN_TOOLS_STATE: BuiltinToolsState = { ssh: true, docs: true, hostExec: false, collab: true, browser: true, computer: false, soloTeamTools: true };

export const autoInstallUpdates = signal<boolean>(false);
export const debugLogEnabled = signal<boolean>(false);

function persistAboutPrefs(): void {
  const key = scopedStorageKey(ABOUT_PREFS_SUFFIX);
  if (!key) return;
  void Storage.setItem(
    key,
    JSON.stringify({
      autoInstallUpdates: autoInstallUpdates(),
      debugLogEnabled: debugLogEnabled(),
    }),
  ).catch((err) => reportSilentError("settings.saveAboutPrefs", err));
}

export function setAutoInstallUpdatesPref(enabled: boolean): void {
  autoInstallUpdates.set(enabled);
  persistAboutPrefs();
}

export function setDebugLogEnabledPref(enabled: boolean): void {
  debugLogEnabled.set(enabled);
  setVerboseLogs(enabled);
  persistAboutPrefs();
}

export const builtinToolsState = signal<BuiltinToolsState>({ ...DEFAULT_BUILTIN_TOOLS_STATE });

function persistBuiltinTools(): void {
  const key = scopedStorageKey(BUILTIN_TOOLS_SUFFIX);
  if (!key) return;
  void Storage.setItem(key, JSON.stringify(builtinToolsState())).catch((err) =>
    reportSilentError("settings.saveBuiltinTools", err),
  );
}

export async function hydrateSoloTeamToolsFromServer(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<boolean | null> {
  const authCap = captureAccountOwnership(creds);
  try {
    const me = await fetchTeamMeSettings(creds, refreshToken);
    if (!isAccountOwnershipCurrent(authCap)) return null;
    if (typeof me.solo_team_tools === "boolean") {
      if (builtinToolsState().soloTeamTools !== me.solo_team_tools) {
        builtinToolsState.set({ ...builtinToolsState(), soloTeamTools: me.solo_team_tools });
        persistBuiltinTools();
      }
      return me.solo_team_tools;
    }
    return null;
  } catch (err) {
    reportSilentError("settings.hydrateSoloTeamTools", err);
    return null;
  }
}

export async function updateBuiltinToolsAction(
  patch: Partial<BuiltinToolsState>,
  opts?: { mode: ConnectionMode; creds: AwbSessionCredentials | null; refreshToken?: RefreshTokenFn },
): Promise<void> {
  const prev = builtinToolsState();
  const authCap = opts?.mode === "real" && opts.creds ? captureAccountOwnership(opts.creds) : null;
  builtinToolsState.set({ ...prev, ...patch });
  persistBuiltinTools();
  if (patch.soloTeamTools !== undefined && opts?.mode === "real" && opts.creds) {
    try {
      await patchTeamMeSettings(opts.creds, { solo_team_tools: patch.soloTeamTools }, opts.refreshToken);
    } catch (err) {
      if (!authCap || isAccountOwnershipCurrent(authCap)) {
        builtinToolsState.set(prev);
        persistBuiltinTools();
      }
      throw err;
    }
  }
}

// ---------------------------------------------------------------------------
// 14.3 Help Assistant (`model_oneshot`) & Release Notes
// ---------------------------------------------------------------------------

export interface HelpMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
}

const HELP_PAGES = ["general", "appearance", "personalization", "providers", "usage", "shortcuts", "import", "remoteControl", "builtinTools", "computerUse", "about"] as const;

export const helpThreadMessages = signal<HelpMessageItem[]>([]);
export const helpAssistantBusy = signal(false);

export async function askHelpAssistantAction(
  question: string,
  opts: { mode: ConnectionMode; creds: AwbSessionCredentials | null; engine: AgentEngine; model?: string; refreshToken?: RefreshTokenFn },
): Promise<void> {
  const clean = question.trim();
  if (!clean || helpAssistantBusy()) return;
  const userItem: HelpMessageItem = { id: `hu-${Date.now()}`, role: "user", content: clean };
  helpThreadMessages.set([...helpThreadMessages(), userItem]);
  helpAssistantBusy.set(true);
  // An empty answer stands for none.
  let answer = "";
  try {
    if (opts.mode === "real" && opts.creds) {
      const earlier = helpThreadMessages()
        .slice(-9, -1)
        .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`)
        .join("\n");
      const res = await runModelOneshot(
        opts.creds,
        [
          `You are the help assistant inside the desktop app ${tr("app.title")}, where people work with Claude Code and Codex.`,
          "Answer briefly, in the language of the question, only about using the app. Say so when you are not sure.",
          `Pages of the settings: ${HELP_PAGES.map((page) => tr(`settings.tabs.${page}`)).join(", ")}.`,
          earlier && `Conversation so far:\n${earlier}`,
          `Question: ${clean}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
        opts.engine,
        { model: opts.model },
        opts.refreshToken,
      );
      answer = res.text ?? "";
    } else {
      answer = "帮助指引：可通过快捷键 Mod+K 打开命令面板、Mod+F 页内查找、Mod+B 折叠左侧栏；在设置 → 快捷键中可以改成自己的按键。";
    }
  } finally {
    helpAssistantBusy.set(false);
    saveHelpThread([...helpThreadMessages(), { id: `ha-${Date.now() + 1}`, role: "assistant", content: answer }]);
  }
}

function saveHelpThread(messages: HelpMessageItem[]): void {
  helpThreadMessages.set(messages);
  const key = scopedStorageKey(HELP_THREAD_SUFFIX);
  if (key) Storage.setItem(key, JSON.stringify(messages.slice(-30))).catch((err) => reportSilentError("settings.saveHelpThread", err));
}

export function clearHelpThread(): void {
  saveHelpThread([]);
}

// ---------------------------------------------------------------------------
// 14.4 Interactive Keybinding Recorder (delta-only overrides + conflict check)
// ---------------------------------------------------------------------------

export type ShortcutScope = "app" | "solo" | "workdir-doc" | "browser" | "composer" | "team";

export interface AppShortcutDef {
  id: string;
  group: "general" | "team";
  scope: ShortcutScope;
  defaultCombo: string;
  /** Optional Windows/Linux override when platform default differs from macOS (`#22`, `appShortcuts.ts:248-268`). */
  winDefaultCombo?: string;
  secondaryCombo?: string;
  rebindable: boolean;
  allowBareKey?: boolean;
  yieldsToUserBindings?: boolean;
  /** Works, but is not offered for change. */
  hidden?: boolean;
  /** Only where the menu bar does not provide it. */
  notOnApple?: boolean;
}

export const REGISTERED_APP_SHORTCUTS: ReadonlyArray<AppShortcutDef> = [
  // General group — matches upstream Electron APP_SHORTCUT_DEFINITIONS order (#18–#19)
  { id: "new-maker", group: "general", scope: "app", defaultCombo: "Mod+N", rebindable: true },
  { id: "toggle-sidebar", group: "general", scope: "app", defaultCombo: "Mod+B", rebindable: true },
  { id: "cycle-permission-mode", group: "general", scope: "composer", defaultCombo: "Shift+Tab", rebindable: true },
  { id: "right-tab-prev", group: "general", scope: "app", defaultCombo: "Mod+Shift+[", winDefaultCombo: "Ctrl+PageUp", secondaryCombo: "Ctrl+Shift+Tab", rebindable: true },
  { id: "right-tab-next", group: "general", scope: "app", defaultCombo: "Mod+Shift+]", winDefaultCombo: "Ctrl+PageDown", secondaryCombo: "Ctrl+Tab", rebindable: true },
  { id: "open-terminal", group: "general", scope: "app", defaultCombo: "Ctrl+`", rebindable: true },
  { id: "find-in-page", group: "general", scope: "app", defaultCombo: "Mod+F", rebindable: true },
  { id: "search-in-project", group: "general", scope: "workdir-doc", defaultCombo: "Mod+Shift+F", rebindable: true },
  { id: "zoom-in", group: "general", scope: "app", defaultCombo: "Mod+Plus", rebindable: true, notOnApple: true },
  { id: "zoom-out", group: "general", scope: "app", defaultCombo: "Mod+-", rebindable: true, notOnApple: true },
  { id: "zoom-reset", group: "general", scope: "app", defaultCombo: "Mod+0", rebindable: true, notOnApple: true },
  { id: "browser-focus-url", group: "general", scope: "browser", defaultCombo: "Mod+L", rebindable: true },
  { id: "browser-back", group: "general", scope: "browser", defaultCombo: "Alt+Left", rebindable: true },
  { id: "browser-forward", group: "general", scope: "browser", defaultCombo: "Alt+Right", rebindable: true },
  { id: "browser-reload", group: "general", scope: "browser", defaultCombo: "Mod+R", secondaryCombo: "F5", rebindable: true },
  { id: "solo-sidebar-search", group: "general", scope: "solo", defaultCombo: "Mod+K", rebindable: true, hidden: true },
  // Team group — matches upstream Electron TEAM_SHORTCUTS (#19–#21)
  { id: "command-palette", group: "team", scope: "team", defaultCombo: "Mod+K", rebindable: true, yieldsToUserBindings: true },
  { id: "team-new-issue", group: "team", scope: "team", defaultCombo: "C", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-toggle-chat", group: "team", scope: "team", defaultCombo: "Mod+J", rebindable: true, yieldsToUserBindings: true },
  { id: "team-new-floating-chat", group: "team", scope: "team", defaultCombo: "Mod+Shift+J", rebindable: true, yieldsToUserBindings: true },
  { id: "team-toggle-right-sidebar", group: "team", scope: "team", defaultCombo: "Mod+/", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-back", group: "team", scope: "team", defaultCombo: "Mod+[", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-forward", group: "team", scope: "team", defaultCombo: "Mod+]", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-search-issues", group: "team", scope: "team", defaultCombo: "/", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-archive-inbox", group: "team", scope: "team", defaultCombo: "E", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-snooze-inbox", group: "team", scope: "team", defaultCombo: "H", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-undo-inbox", group: "team", scope: "team", defaultCombo: "Z", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-unsubscribe-archive-inbox", group: "team", scope: "team", defaultCombo: "Shift+E", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-inbox-prev", group: "team", scope: "team", defaultCombo: "Up", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-inbox-next", group: "team", scope: "team", defaultCombo: "Down", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-inbox", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-my-issues", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-chat", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-goals", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-issues", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-projects", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-autopilots", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-employees", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-squads", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-skills", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-usage", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
  { id: "team-go-settings", group: "team", scope: "team", defaultCombo: "", rebindable: true, allowBareKey: true, yieldsToUserBindings: true },
];

const RESERVED_COMBOS: ReadonlyArray<string> = [
  "Mod+Q",
  "Mod+W",
  "Mod+C",
  "Mod+V",
  "Mod+X",
  "Mod+A",
  "Mod+Z",
  "Alt+F4",
  "Ctrl+Alt+Delete",
];

type PortableMod = "Mod" | "Ctrl" | "Alt" | "Shift" | "Meta";
type PhysicalMod = "ctrl" | "alt" | "shift" | "meta";

const PORTABLE_MOD_ORDER: ReadonlyArray<PortableMod> = ["Mod", "Ctrl", "Alt", "Shift", "Meta"];
const PHYSICAL_MOD_ORDER: ReadonlyArray<PhysicalMod> = ["ctrl", "alt", "shift", "meta"];

const NAMED_KEY_CANONICAL: Readonly<Record<string, string>> = {
  plus: "Plus",
  minus: "Minus",
  space: "Space",
  enter: "Enter",
  return: "Enter",
  escape: "Escape",
  esc: "Escape",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  ins: "Insert",
  up: "Up",
  arrowup: "Up",
  down: "Down",
  arrowdown: "Down",
  left: "Left",
  arrowleft: "Left",
  right: "Right",
  arrowright: "Right",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
};

function isAppleShortcutOs(os: string): boolean {
  return os === "macos" || os === "ios" || os === "catalyst";
}

export function defaultShortcutComboForOs(
  def: Pick<AppShortcutDef, "defaultCombo" | "winDefaultCombo">,
  os: string = platform.os,
): string {
  if (!isAppleShortcutOs(os) && def.winDefaultCombo !== undefined) {
    return def.winDefaultCombo;
  }
  return def.defaultCombo;
}

function parseShortcutTokens(raw: string): { mods: Set<PortableMod>; key: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let rawParts: string[];
  if (trimmed === "+") {
    rawParts = ["Plus"];
  } else if (trimmed.endsWith("++")) {
    const prefix = trimmed.slice(0, -2);
    rawParts = [...prefix.split("+").map((p) => p.trim()), "Plus"];
  } else {
    rawParts = trimmed.split("+").map((p) => p.trim());
  }
  if (rawParts.length === 0 || rawParts.some((p) => p.length === 0)) return null;

  const mods = new Set<PortableMod>();
  let key = "";
  for (const part of rawParts) {
    const low = part.toLowerCase();
    if (low === "mod" || low === "cmdorctrl") {
      mods.add("Mod");
    } else if (low === "ctrl" || low === "control" || part === "⌃") {
      mods.add("Ctrl");
    } else if (low === "alt" || low === "option" || low === "opt" || part === "⌥") {
      mods.add("Alt");
    } else if (low === "shift" || part === "⇧") {
      mods.add("Shift");
    } else if (
      low === "meta" ||
      low === "cmd" ||
      low === "command" ||
      low === "super" ||
      low === "win" ||
      part === "⌘"
    ) {
      mods.add("Meta");
    } else {
      if (key) return null; // Reject multiple primary keys
      if (/\s/.test(part)) return null;
      if (part.length === 1) {
        key = /^[a-z]$/i.test(part) ? part.toUpperCase() : part;
      } else if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(part)) {
        key = part.toUpperCase();
      } else if (Object.prototype.hasOwnProperty.call(NAMED_KEY_CANONICAL, low)) {
        key = NAMED_KEY_CANONICAL[low];
      } else {
        return null;
      }
    }
  }
  if (!key) return null;
  return { mods, key };
}

/**
 * Normalizes a shortcut combo into a portable canonical string with fixed modifier order
 * (`Mod`, `Ctrl`, `Alt`, `Shift`, `Meta`), preserving `Mod` portability while distinguishing
 * explicit `Ctrl` vs `Meta` across OSes. Returns `""` for invalid inputs.
 */
export function normalizeShortcutCombo(raw: string): string {
  const parsed = parseShortcutTokens(raw);
  if (!parsed) return "";
  const orderedMods = PORTABLE_MOD_ORDER.filter((m) => parsed.mods.has(m));
  return [...orderedMods, parsed.key].join("+");
}

/**
 * Resolves a shortcut combo into its canonical physical keystroke for `os`:
 * - Windows/Linux: `Mod` and `Ctrl` unify to `ctrl`; `Meta` stays `meta`.
 * - macOS/Apple: `Mod` and `Cmd`/`Meta` unify to `meta`; `Ctrl`/`Control` stays `ctrl`.
 * Modifier order and key casing are fully canonicalized (`ctrl+alt+shift+meta+<key>`).
 */
export function resolvePlatformShortcutCombo(
  raw: string,
  os: string = platform.os,
): string {
  const parsed = parseShortcutTokens(raw);
  if (!parsed) return "";
  const apple = isAppleShortcutOs(os);
  const physical = new Set<PhysicalMod>();
  for (const mod of parsed.mods) {
    if (mod === "Mod") physical.add(apple ? "meta" : "ctrl");
    else if (mod === "Ctrl") physical.add("ctrl");
    else if (mod === "Alt") physical.add("alt");
    else if (mod === "Shift") physical.add("shift");
    else if (mod === "Meta") physical.add("meta");
  }
  const ordered = PHYSICAL_MOD_ORDER.filter((m) => physical.has(m));
  return [...ordered, parsed.key.toLowerCase()].join("+");
}

export function isSystemReservedShortcut(
  combo: string,
  os: string = platform.os,
): boolean {
  const resolved = resolvePlatformShortcutCombo(combo, os);
  if (!resolved) return false;
  return RESERVED_COMBOS.some((r) => resolvePlatformShortcutCombo(r, os) === resolved);
}

function scopesOverlap(a: ShortcutScope, b: ShortcutScope): boolean {
  if (a === "app" || b === "app") return true;
  if (a === b) return true;
  if (a === "workdir-doc" && (b === "browser" || b === "composer")) return true;
  if (b === "workdir-doc" && (a === "browser" || a === "composer")) return true;
  return false;
}

export function findShortcutConflict(
  targetId: string,
  combo: string,
  overrides: Readonly<Record<string, string | null>>,
  os: string = platform.os,
): AppShortcutDef | null {
  const resolvedTarget = resolvePlatformShortcutCombo(combo, os);
  const target = REGISTERED_APP_SHORTCUTS.find((s) => s.id === targetId);
  if (!target || !resolvedTarget) return null;
  for (const other of REGISTERED_APP_SHORTCUTS) {
    if (other.id === targetId) continue;
    if (!scopesOverlap(target.scope, other.scope)) continue;
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, other.id);
    if (!hasOverride && other.yieldsToUserBindings) continue;
    const effective = hasOverride ? overrides[other.id] : defaultShortcutComboForOs(other, os);
    if (effective && resolvePlatformShortcutCombo(effective, os) === resolvedTarget) {
      return other;
    }
  }
  return null;
}

/**
 * Sanitizes persisted / legacy shortcut overrides on load:
 * 1. Validates every entry individually (schema, modifiers, reserved keys, default-dedup) into a
 *    complete candidate map so legitimately vacated default keys (chains & swaps) are preserved.
 * 2. Resolves any real whole-set conflicts by deterministic priority (`REGISTERED_APP_SHORTCUTS`
 *    order, preferring intact defaults over conflicting overrides) and re-checks to a fixed point
 *    whenever dropping an override restores a default combo that collides with another override.
 */
export function sanitizeShortcutOverrides(
  rawOverrides: Readonly<Record<string, unknown>>,
  os: string = platform.os,
): Record<string, string | null> {
  const candidate: Record<string, string | null> = {};
  const byId = new Map(REGISTERED_APP_SHORTCUTS.map((def) => [def.id, def]));

  // Stage 1: single-entry structural, modifier, reserved-key & default-dedup validation.
  for (const [k, v] of Object.entries(rawOverrides)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    const def = byId.get(k);
    if (!def || !def.rebindable) continue;
    if (v === null) {
      candidate[k] = null;
      continue;
    }
    if (typeof v !== "string") continue;
    const normalized = normalizeShortcutCombo(v);
    const resolved = resolvePlatformShortcutCombo(normalized, os);
    if (!normalized || !resolved) continue;
    if (
      !def.allowBareKey &&
      !normalized.includes("+") &&
      !/^F([1-9]|1[0-9]|2[0-4])$/i.test(normalized)
    ) {
      continue;
    }
    if (isSystemReservedShortcut(normalized, os)) continue;
    if (resolved === resolvePlatformShortcutCombo(defaultShortcutComboForOs(def, os), os)) continue;
    candidate[k] = normalized;
  }

  // Stage 2: whole-set conflict resolution with fixed-point cascade re-check.
  const maxPasses = REGISTERED_APP_SHORTCUTS.length + 1;
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let droppedId: string | null = null;
    for (let i = 0; i < REGISTERED_APP_SHORTCUTS.length && !droppedId; i += 1) {
      const a = REGISTERED_APP_SHORTCUTS[i];
      const aHasOverride = Object.prototype.hasOwnProperty.call(candidate, a.id);
      const aCombo = aHasOverride ? candidate[a.id] : defaultShortcutComboForOs(a, os);
      const aResolved = aCombo ? resolvePlatformShortcutCombo(aCombo, os) : "";
      if (!aResolved) continue;
      const aYields = !aHasOverride && Boolean(a.yieldsToUserBindings);

      for (let j = i + 1; j < REGISTERED_APP_SHORTCUTS.length; j += 1) {
        const b = REGISTERED_APP_SHORTCUTS[j];
        if (!scopesOverlap(a.scope, b.scope)) continue;
        const bHasOverride = Object.prototype.hasOwnProperty.call(candidate, b.id);
        const bCombo = bHasOverride ? candidate[b.id] : defaultShortcutComboForOs(b, os);
        const bResolved = bCombo ? resolvePlatformShortcutCombo(bCombo, os) : "";
        if (!bResolved || aResolved !== bResolved) continue;
        const bYields = !bHasOverride && Boolean(b.yieldsToUserBindings);

        if ((aYields && bHasOverride) || (bYields && aHasOverride)) continue;

        if (aHasOverride && !bHasOverride) {
          droppedId = a.id;
        } else if (bHasOverride) {
          droppedId = b.id;
        }
        if (droppedId) break;
      }
    }
    if (!droppedId) break;
    delete candidate[droppedId];
  }

  return candidate;
}

export const shortcutOverrides = signal<Record<string, string | null>>({});

function persistShortcutOverrides(): void {
  const key = scopedStorageKey(SHORTCUT_OVERRIDES_SUFFIX);
  if (!key) return;
  void Storage.setItem(
    key,
    JSON.stringify({ version: 1, overrides: shortcutOverrides() }),
  ).catch((err) => reportSilentError("settings.saveShortcuts", err));
}

export function effectiveShortcutCombo(id: string, os: string = platform.os): string | null {
  const overrides = shortcutOverrides();
  if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
  const def = REGISTERED_APP_SHORTCUTS.find((s) => s.id === id);
  const raw = def ? defaultShortcutComboForOs(def, os) : "";
  return raw || null;
}

/** Why a combination cannot be used; `conflict` names the shortcut that has it. */
export type ShortcutProblem = { reason: "notBindable" | "systemReserved" } | { reason: "conflict"; with: string };
export type ShortcutChange = { ok: true } | { ok: false; error: ShortcutProblem };

/** The page is waiting for the new keys of a shortcut: no other shortcut may act on them. */
export const shortcutRecording = signal(false);

/** The combination of a pressed key, `null` while only modifiers are held. */
export function shortcutFromKey(key: string, held: { control: boolean; alt: boolean; shift: boolean; platform: boolean }): string | null {
  if (!key || /^(control|ctrl|alt|option|shift|meta|platform|cmd|command|super|capslock|fn|function|unidentified|dead)$/i.test(key)) return null;
  const plain = held.shift && key.length === 1 ? (UNSHIFTED[key] ?? key) : key;
  const name = plain === " " ? "Space" : plain === "+" ? "Plus" : plain;
  const mods = [held.control && "Ctrl", held.alt && "Alt", held.shift && "Shift", held.platform && "Meta"].filter(Boolean);
  return normalizeShortcutCombo([...mods, name].join("+")) || null;
}

/** What the keys of a US keyboard type without Shift, for keys that report the shifted character. */
const UNSHIFTED: Readonly<Record<string, string>> = {
  "~": "`", "!": "1", "@": "2", "#": "3", $: "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
  _: "-", "+": "=", "{": "[", "}": "]", "|": "\\", ":": ";", '"': "'", "<": ",", ">": ".", "?": "/",
};

export function setShortcutOverrideAction(
  id: string,
  combo: string | null,
  os: string = platform.os,
): ShortcutChange {
  const def = REGISTERED_APP_SHORTCUTS.find((s) => s.id === id);
  if (!def || !def.rebindable) return { ok: false, error: { reason: "notBindable" } };
  const defCombo = defaultShortcutComboForOs(def, os);
  if (combo === null) {
    const next = { ...shortcutOverrides() };
    if (!defCombo) {
      delete next[id];
    } else {
      next[id] = null;
    }
    shortcutOverrides.set(next);
    persistShortcutOverrides();
    return { ok: true };
  }
  const normalized = normalizeShortcutCombo(combo);
  const resolved = resolvePlatformShortcutCombo(normalized, os);
  if (!normalized || !resolved) return { ok: false, error: { reason: "notBindable" } };
  if (!def.allowBareKey && !normalized.includes("+") && !/^F([1-9]|1[0-9]|2[0-4])$/i.test(normalized)) {
    return { ok: false, error: { reason: "notBindable" } };
  }
  if (isSystemReservedShortcut(normalized, os)) {
    return { ok: false, error: { reason: "systemReserved" } };
  }
  const conflict = findShortcutConflict(id, normalized, shortcutOverrides(), os);
  if (conflict) {
    return { ok: false, error: { reason: "conflict", with: conflict.id } };
  }
  const next = { ...shortcutOverrides() };
  if (resolved === resolvePlatformShortcutCombo(defCombo, os)) {
    delete next[id];
  } else {
    next[id] = normalized;
  }
  shortcutOverrides.set(next);
  persistShortcutOverrides();
  return { ok: true };
}

export function resetSingleShortcutOverride(
  id: string,
  os: string = platform.os,
): ShortcutChange {
  const next = { ...shortcutOverrides() };
  delete next[id];
  const def = REGISTERED_APP_SHORTCUTS.find((s) => s.id === id);
  if (def) {
    const conflict = findShortcutConflict(id, def.defaultCombo, next, os);
    if (conflict) {
      return { ok: false, error: { reason: "conflict", with: conflict.id } };
    }
  }
  shortcutOverrides.set(next);
  persistShortcutOverrides();
  return { ok: true };
}

export function resetAllShortcutOverrides(): void {
  shortcutOverrides.set({});
  persistShortcutOverrides();
}

let settingsP1Gen = 0;

export function resetSettingsP1State(): void {
  settingsP1Gen += 1;
  customMcpServers.set([]);
  preservedEncryptedMcpTokens = new Map();
  builtinToolsState.set({ ...DEFAULT_BUILTIN_TOOLS_STATE });
  shortcutOverrides.set({});
  helpThreadMessages.set([]);
  helpAssistantBusy.set(false);
  autoInstallUpdates.set(false);
  debugLogEnabled.set(false);
  setVerboseLogs(false);
}

export async function hydrateSettingsP1ForAccount(owner: string): Promise<void> {
  resetSettingsP1State();
  const gen = settingsP1Gen;
  const mcpKey = scopedStorageKey(CUSTOM_MCP_SUFFIX, owner);
  const toolsKey = scopedStorageKey(BUILTIN_TOOLS_SUFFIX, owner);
  const shortcutsKey = scopedStorageKey(SHORTCUT_OVERRIDES_SUFFIX, owner);
  const helpKey = scopedStorageKey(HELP_THREAD_SUFFIX, owner);
  const aboutKey = scopedStorageKey(ABOUT_PREFS_SUFFIX, owner);
  await Promise.all([
    mcpKey
      ? Storage.getItem(mcpKey)
          .then(async (raw) => {
            if (!raw || gen !== settingsP1Gen) return;
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return;
            const hydrated = deserializeCustomMcpServersFromStorage(parsed);
            if (gen !== settingsP1Gen) return;
            preservedEncryptedMcpTokens = hydrated.preservedEncryptedTokens;
            customMcpServers.set(hydrated.servers);
            if (hydrated.needsMigration) {
              const migrated = prepareAndPersistCustomMcp(
                hydrated.servers,
                hydrated.preservedEncryptedTokens,
                mcpKey,
              );
              if (!migrated.ok) {
                reportSilentError("settings.migrateMcpToken", migrated.error);
                return;
              }
              await migrated.writePromise;
            }
          })
          .catch((err) => reportSilentError("settings.hydrateMcp", err))
      : Promise.resolve(),
    toolsKey
      ? Storage.getItem(toolsKey)
          .then((raw) => {
            if (!raw || gen !== settingsP1Gen) return;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              const { ssh, docs, hostExec, collab, browser, computer, soloTeamTools } = { ...DEFAULT_BUILTIN_TOOLS_STATE, ...(parsed as Partial<BuiltinToolsState>) };
              builtinToolsState.set({ ssh, docs, hostExec, collab, browser, computer, soloTeamTools });
            }
          })
          .catch((err) => reportSilentError("settings.hydrateBuiltinTools", err))
      : Promise.resolve(),
    shortcutsKey
      ? Storage.getItem(shortcutsKey)
          .then((raw) => {
            if (!raw || gen !== settingsP1Gen) return;
            const parsed = JSON.parse(raw) as { overrides?: Record<string, unknown> };
            if (parsed?.overrides && typeof parsed.overrides === "object" && !Array.isArray(parsed.overrides)) {
              shortcutOverrides.set(sanitizeShortcutOverrides(parsed.overrides));
            }
          })
          .catch((err) => reportSilentError("settings.hydrateShortcuts", err))
      : Promise.resolve(),
    helpKey
      ? Storage.getItem(helpKey)
          .then((raw) => {
            if (!raw || gen !== settingsP1Gen) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) helpThreadMessages.set(parsed);
          })
          .catch((err) => reportSilentError("settings.hydrateHelpThread", err))
      : Promise.resolve(),
    aboutKey
      ? Storage.getItem(aboutKey)
          .then((raw) => {
            if (!raw || gen !== settingsP1Gen) return;
            const parsed = JSON.parse(raw) as { autoInstallUpdates?: unknown; debugLogEnabled?: unknown };
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              if (typeof parsed.autoInstallUpdates === "boolean") autoInstallUpdates.set(parsed.autoInstallUpdates);
              if (typeof parsed.debugLogEnabled === "boolean") {
                debugLogEnabled.set(parsed.debugLogEnabled);
                setVerboseLogs(parsed.debugLogEnabled);
              }
            }
          })
          .catch((err) => reportSilentError("settings.hydrateAboutPrefs", err))
      : Promise.resolve(),
  ]);
}
