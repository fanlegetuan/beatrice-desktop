import { windowSignal } from "./windowState";
import type { IconName } from "../components/Icon";
import { matchesText } from "../utils/pinyin";

export type CommandPaletteGroup = "workspace" | "session" | "issue" | "team" | "action";
export type CommandPaletteScope = "commands" | "issues" | "people" | null;

export interface CommandPaletteItem {
  id: string;
  group: CommandPaletteGroup;
  /** Optional scope tag for Electron `TeamSearch.tsx` `>` / `#` / `@` prefix filtering. */
  scopeTag?: "command" | "issue" | "person";
  title: string;
  subtitle?: string;
  icon: IconName;
  keywords?: string;
  run: () => void;
  /** Optional Ctrl/Cmd + Enter secondary action (e.g. open in standalone window). */
  openWindow?: () => void;
}

export const commandPaletteOpen = windowSignal(false);
export const commandPaletteQuery = windowSignal("");

const SCOPE_PREFIX_MAP: Record<string, Exclude<CommandPaletteScope, null>> = {
  ">": "commands",
  "#": "issues",
  "@": "people",
};

/** Parses leading `>`, `#`, or `@` scope prefix matching upstream `TeamSearch.tsx:104-111`. */
export function parseCommandPaletteQuery(query: string): {
  scope: CommandPaletteScope;
  text: string;
} {
  const head = query.trimStart();
  const scope = SCOPE_PREFIX_MAP[head[0] ?? ""] ?? null;
  return {
    scope,
    text: (scope ? head.slice(1) : query).trim(),
  };
}

function matchesScope(item: CommandPaletteItem, scope: CommandPaletteScope): boolean {
  if (!scope) return true;
  if (scope === "commands") return item.group === "action" || item.scopeTag === "command";
  if (scope === "issues") return item.group === "issue" || item.scopeTag === "issue";
  if (scope === "people") return item.scopeTag === "person";
  return true;
}

/** Case-insensitive substring search with `>`/`#`/`@` scope prefix support; returns first 24 items on empty query. */
export function searchCommandPaletteItems(
  query: string,
  items: ReadonlyArray<CommandPaletteItem>,
): CommandPaletteItem[] {
  const { scope, text } = parseCommandPaletteQuery(query);
  const scoped = scope ? items.filter((item) => matchesScope(item, scope)) : items;
  const needle = text.toLowerCase();
  if (!needle) {
    return scoped.slice(0, 24);
  }
  return scoped.filter((item) => {
    const subtitle = (item.subtitle ?? "").toLowerCase();
    const keywords = (item.keywords ?? "").toLowerCase();
    return matchesText(item.title, needle) || subtitle.includes(needle) || keywords.includes(needle);
  });
}

export function openCommandPalette(): void {
  commandPaletteQuery.set("");
  commandPaletteOpen.set(true);
}

export function closeCommandPalette(): void {
  commandPaletteOpen.set(false);
}

export function toggleCommandPalette(): void {
  if (commandPaletteOpen()) {
    closeCommandPalette();
  } else {
    openCommandPalette();
  }
}
