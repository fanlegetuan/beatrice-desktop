/**
 * [INPUT]:  User font override values (UI, code, terminal family & size).
 * [OUTPUT]: Reactive font preference signals, presets, limits, clamp/format helpers (`buildPreviewFontFamily`, `resolvedUiFontFamily`, `resolvedCodeFontFamily`).
 * [POS]:    `src/theme/` (L6), shared by `themeStore.ts`, `settingsAppearanceSoloModel.ts`, and UI layouts.
 */
import { signal } from "nsh";
import { FONT_CODE, FONT_UI } from "./scale";

export interface FontPreset {
  id: string;
  labelKey: string;
  family: string;
}

/** Upstream `shared/generated/appearance-tokens.ts` & `shared/appearanceSettings.ts:52-58`. */
export const DEFAULT_UI_FONT_SIZE = 14;
export const DEFAULT_CODE_FONT_SIZE = 14;
export const DEFAULT_TERMINAL_FONT_SIZE = 13;

/** Upstream `shared/appearanceSettings.ts:49-50`. */
export const DEFAULT_TERMINAL_FONT_FAMILY =
  '"SF Mono", Menlo, Monaco, "Cascadia Code", "Courier New", monospace';

/** Upstream `shared/appearanceSettings.ts:66-70`. */
export const APPEARANCE_FONT_LIMITS = {
  uiSize: { min: 12, max: 24 },
  codeSize: { min: 10, max: 24 },
  terminalSize: { min: 10, max: 24 },
} as const;

/** Upstream `AppearanceSection.tsx:120-162`. */
export const UI_FONT_PRESETS: readonly FontPreset[] = [
  {
    id: "default",
    labelKey: "settings.appearance.font.presetsUi.default",
    family: "",
  },
  {
    id: "codexStyle",
    labelKey: "settings.appearance.font.presetsUi.codexStyle",
    family: '-apple-system, BlinkMacSystemFont, "Segoe UI"',
  },
];

export const CODE_FONT_PRESETS: readonly FontPreset[] = [
  {
    id: "default",
    labelKey: "settings.appearance.font.presetsCode.default",
    family: "",
  },
  {
    id: "jetbrainsMono",
    labelKey: "settings.appearance.font.presetsCode.jetbrainsMono",
    family: '"JetBrains Mono Variable", "JetBrains Mono"',
  },
];

export const TERMINAL_FONT_PRESETS: readonly FontPreset[] = [
  {
    id: "default",
    labelKey: "settings.appearance.font.presetsTerminal.default",
    family: "",
  },
  {
    id: "jetbrainsMono",
    labelKey: "settings.appearance.font.presetsCode.jetbrainsMono",
    family: '"JetBrains Mono Variable", "JetBrains Mono"',
  },
];

/** Upstream `AppearanceSection.tsx:164-168`. */
export const CODE_FONT_PREVIEW_SAMPLE =
  "// preview 0O 1lI\n" +
  "const greet = (name: string, n = 3): string =>\n" +
  "  `Hello, ${name}!`.repeat(n);\n" +
  'if (greet("AI", 0).length !== 0) throw new Error("oops");';

function isWrappedInQuotes(value: string): boolean {
  return (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  );
}

/**
 * Upstream `components/settings/fontFamilyValue.ts:19-23`:
 * Strips matching outer quotes and unescapes `\"`, `\'`, `\\` for clean trigger display.
 */
export function unquoteFontFamily(value: string): string {
  const trimmed = value.trim();
  if (!isWrappedInQuotes(trimmed)) return trimmed;
  return trimmed.slice(1, -1).replace(/\\(["'\\])/g, "$1");
}

/** Upstream `shared/appearanceSettings.ts:258-260`. */
export function normalizeFontFamily(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 256) : "";
}

function clampInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function clampUiFontSize(value: number, fallback = DEFAULT_UI_FONT_SIZE): number {
  return clampInteger(value, APPEARANCE_FONT_LIMITS.uiSize.min, APPEARANCE_FONT_LIMITS.uiSize.max, fallback);
}

export function clampCodeFontSize(value: number, fallback = DEFAULT_CODE_FONT_SIZE): number {
  return clampInteger(value, APPEARANCE_FONT_LIMITS.codeSize.min, APPEARANCE_FONT_LIMITS.codeSize.max, fallback);
}

export function clampTerminalFontSize(value: number, fallback = DEFAULT_TERMINAL_FONT_SIZE): number {
  return clampInteger(
    value,
    APPEARANCE_FONT_LIMITS.terminalSize.min,
    APPEARANCE_FONT_LIMITS.terminalSize.max,
    fallback,
  );
}

/** Upstream `FontFamilyPicker.tsx:85-88`. */
export function buildPreviewFontFamily(family: string, fallbackFamily: string): string {
  const trimmed = family.trim();
  return trimmed ? `${trimmed}, ${fallbackFamily}` : fallbackFamily;
}

/** Upstream `FontFamilyPicker.tsx:71-78`. */
export function resolveSelectedFontLabel(
  value: string,
  presets: ReadonlyArray<{ family: string; label: string }>,
  defaultPresetLabel: string,
): string {
  const normalized = value.trim();
  const preset = presets.find((opt) => opt.family === normalized);
  if (preset) return preset.label;
  if (!normalized) return defaultPresetLabel;
  return unquoteFontFamily(normalized);
}

/** Upstream `AppearanceSection.tsx:634-668`: parses numeric input or falls back to current size. */
export function parseCommittedFontSizeInput(
  raw: string,
  current: number,
  clamp: (n: number) => number,
): number {
  const trimmed = raw.trim();
  const parsed = Number(raw);
  if (trimmed !== "" && Number.isFinite(parsed)) {
    return clamp(parsed);
  }
  return current;
}

export interface FontOverridesSnapshot {
  uiFamily?: string;
  codeFamily?: string;
  terminalFamily?: string;
  uiSize?: number;
  codeSize?: number;
  terminalSize?: number;
}

export const uiFontFamily = signal<string>("");
export const codeFontFamily = signal<string>("");
export const terminalFontFamily = signal<string>("");
export const uiFontSize = signal<number>(DEFAULT_UI_FONT_SIZE);
export const codeFontSize = signal<number>(DEFAULT_CODE_FONT_SIZE);
export const terminalFontSize = signal<number>(DEFAULT_TERMINAL_FONT_SIZE);

/** Reactive UI font stack (`uiFontFamily()` prepended before platform `FONT_UI` fallback). */
export function resolvedUiFontFamily(): string {
  return buildPreviewFontFamily(uiFontFamily(), FONT_UI);
}

/** Reactive code font stack (`codeFontFamily()` prepended before platform `FONT_CODE` fallback). */
export function resolvedCodeFontFamily(): string {
  return buildPreviewFontFamily(codeFontFamily(), FONT_CODE);
}
