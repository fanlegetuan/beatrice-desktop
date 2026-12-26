/**
 * INPUT:  Measured chat pane container width (exact float), standard cap (`914`), wide layout
 *         percentage (`50..100` step `5`, or `null` for Standard), explicit compact preference,
 *         optional caller minimum input width (`640` for blank New Chat), and toolbar width.
 * OUTPUT: Unrounded floating-point column geometry (`getChatColumnWidths`, `resolveChatColumnLayout`,
 *         `computeChatColumnPadding`), short-table width strategy (`"fit-content" | "100%"`),
 *         `.chat-rail-compact` typography scale, composer toolbar compactness thresholds, and
 *         sidebar relative timestamps.
 * POS:    Single source of truth for Solo chat responsive column math (`src/features/solo/`).
 *
 * Mirrors upstream:
 *   - `client/apps/desktop/src/renderer/hooks/useProportionalWidth.ts`
 *   - `client/apps/desktop/src/renderer/styles/globals.css:222-324` (`.chat-rail-compact`)
 *   - `client/apps/desktop/src/renderer/components/new-chat/ChatInput.tsx:412-413`
 */

import {
  DEFAULT_CODE_FONT_SIZE,
  DEFAULT_UI_FONT_SIZE,
  codeFontSize,
  uiFontSize,
} from "../settingsAppearanceSoloModel";
import { zhText } from "../../i18n";

/** Upstream `useProportionalWidth.ts:35` historical fallback when caller omits `standardCap`. */
export const MAX_MESSAGE_WIDTH = 1200;
/** Upstream `useProportionalWidth.ts:36` container width at/above which short tables shrink to fit-content. */
export const SHORT_TABLE_FIT_PANE_WIDTH = 1600;
/** Upstream `useProportionalWidth.ts:37` composer extends 10px outward on each side of the message column. */
export const INPUT_OUTSET = 20;
/** Upstream `useProportionalWidth.ts:38` roomy horizontal padding per side for the message column. */
export const DEFAULT_MESSAGE_PAD = 50;
/** Upstream `useProportionalWidth.ts:41` compact horizontal padding per side for the message column. */
export const COMPACT_MESSAGE_PAD = 20;
/** Upstream `useProportionalWidth.ts:47` container threshold triggering `.chat-rail-compact`. */
export const AUTO_COMPACT_THRESHOLD = 700;
/** Upstream `useProportionalWidth.ts:48` container width where horizontal padding reaches full 50/40px. */
export const ROOMY_PADDING_THRESHOLD = 820;
/** Upstream `useProportionalWidth.ts:49` minimum wide-mode column width (`700 - 2 * 20 = 660`). */
export const COMPACT_COLUMN_WIDTH = AUTO_COMPACT_THRESHOLD - 2 * COMPACT_MESSAGE_PAD;
/** Upstream `useProportionalWidth.ts:51` STANDARD_CHAT_MESSAGE_WIDTH. */
export const STANDARD_CHAT_MESSAGE_WIDTH = 914;
/** Upstream `NewMakerDraftRoute.tsx:685` local floor passed to `useProportionalWidth(..., { minWidth: 640 })`. */
export const NEW_CHAT_MIN_INPUT_WIDTH = 640;
/** Upstream `ChatInput.tsx:412` toolbar width below which model selector hides agent prefix + effort. */
export const TOOLBAR_DENSE_MAX_WIDTH = 520;
/** Upstream `ChatInput.tsx:413` toolbar width below which selectors switch to ultra-compact mode. */
export const TOOLBAR_COMPACT_MAX_WIDTH = 448;

export type ShortTableWidthMode = "fit-content" | "100%";

export interface ChatColumnWidths {
  /** Unrounded message column width (matches upstream `getChatColumnWidths`). */
  messageWidth: number;
  /** Unrounded composer width (`messageWidth + INPUT_OUTSET`). */
  inputWidth: number;
  /** Unrounded horizontal padding per side for the message column (`20..50`). */
  messagePad: number;
  /** Unrounded horizontal padding per side for the composer overlay (`10..40`). */
  inputPad: number;
  /** Available inner width after removing `2 * messagePad` from `containerWidth`. */
  available: number;
  /** Standard mode width (`min(standardCap, available)`) used to detect `widerThanStandard`. */
  standardWidth: number;
  /** True when the effective message width exceeds Standard mode width at this container width. */
  widerThanStandard: boolean;
  /** Upstream `--cindy-markdown-table-width`: `"fit-content"` when pane `>= 1600` or `widerThanStandard`, else `"100%"`. */
  shortTableWidthMode: ShortTableWidthMode;
  /** True when explicit compact preference is active OR measured container width `< 700`. */
  isRailCompact: boolean;
}

/**
 * Exact 1:1 port of upstream `useProportionalWidth.ts:getChatColumnWidths`.
 * Preserves floating-point precision all the way to the layout engine (no premature `Math.round`),
 * guaranteeing monotonic non-decreasing message & input widths when widening across `700..820`.
 */
export function getChatColumnWidths(
  containerWidth: number,
  standardCap: number = STANDARD_CHAT_MESSAGE_WIDTH,
  widePercent: number | null = null,
  compact = false,
): ChatColumnWidths {
  const cap = standardCap > 0 ? standardCap : MAX_MESSAGE_WIDTH;
  const paddingProgress = compact
    ? 0
    : Math.min(
        1,
        Math.max(0, (containerWidth - AUTO_COMPACT_THRESHOLD) / (ROOMY_PADDING_THRESHOLD - AUTO_COMPACT_THRESHOLD)),
      );
  const messagePad = COMPACT_MESSAGE_PAD + (DEFAULT_MESSAGE_PAD - COMPACT_MESSAGE_PAD) * paddingProgress;
  const available = Math.max(0, containerWidth - messagePad * 2);
  const standardWidth = Math.min(cap, available);
  const messageWidth =
    widePercent === null
      ? standardWidth
      : Math.min(available, Math.max(COMPACT_COLUMN_WIDTH, (available * widePercent) / 100));
  const widerThanStandard = messageWidth > standardWidth;
  return {
    messageWidth,
    inputWidth: messageWidth + INPUT_OUTSET,
    messagePad,
    inputPad: messagePad - INPUT_OUTSET / 2,
    available,
    standardWidth,
    widerThanStandard,
    shortTableWidthMode:
      containerWidth >= SHORT_TABLE_FIT_PANE_WIDTH || widerThanStandard ? "fit-content" : "100%",
    isRailCompact: compact || containerWidth < AUTO_COMPACT_THRESHOLD,
  };
}

export interface ResolveChatColumnLayoutOptions {
  containerWidth: number;
  standardCap?: number;
  widePercent?: number | null;
  compact?: boolean;
  /** Optional caller input width floor (e.g. `640` on blank New Chat), clamped to `containerWidth`. */
  minInputWidth?: number;
}

export interface ResolvedChatColumnLayout extends ChatColumnWidths {
  /** Measured container width after guarding non-positive initial values (fallback `1180`). */
  containerWidth: number;
  /** Outer horizontal padding used by composer / home wrappers so `minInputWidth` is never clipped by fixed padding. */
  outerInputPad: number;
}

/**
 * Single entry point consumed by Solo conversation stream, composer, banners, queue, interactive
 * cards, and blank New Chat home view. Applies upstream `useProportionalWidth` caller `minWidth`
 * clamping (`min(minWidth, containerWidth)`) without mutating pure `getChatColumnWidths`.
 */
export function resolveChatColumnLayout(opts: ResolveChatColumnLayoutOptions): ResolvedChatColumnLayout {
  const w = opts.containerWidth > 0 ? opts.containerWidth : 1180;
  const widths = getChatColumnWidths(
    w,
    opts.standardCap ?? STANDARD_CHAT_MESSAGE_WIDTH,
    opts.widePercent ?? null,
    Boolean(opts.compact),
  );
  let nextInput = widths.inputWidth;
  if (opts.minInputWidth && opts.minInputWidth > nextInput) {
    nextInput = Math.min(opts.minInputWidth, w);
  }
  // When caller minInputWidth expands the input beyond `w - 2 * inputPad` (e.g. 640 inside 650),
  // trim outer horizontal padding symmetrically so the layout engine can honor the exact floor
  // while still clamping cleanly inside `w` on narrower panes (< 640).
  const outerInputPad =
    opts.minInputWidth && w >= opts.minInputWidth && nextInput > widths.inputWidth
      ? Math.min(widths.inputPad, Math.max(0, (w - nextInput) / 2))
      : widths.inputPad;

  return {
    ...widths,
    containerWidth: w,
    inputWidth: nextInput,
    outerInputPad,
  };
}

export interface ChatTypographyScale {
  bodySize: number;
  bodyLineHeight: number;
  h1Size: number;
  h1LineHeight: number;
  h2Size: number;
  h2LineHeight: number;
  h3Size: number;
  h3LineHeight: number;
  inlineCodeSize: number;
  codeBlockSize: number;
  codeBlockLineHeight: number;
  diffCodeSize: number;
  diffCodeLineHeight: number;
  tableCellSize: number;
}

/**
 * Upstream `.chat-rail-compact` typography scale (`globals.css:227-282`):
 * reduces chat body, headings, inline code, code blocks, and diff code by 1px when
 * containerWidth < 700px, while Composer (`[data-chat-input-root]`) stays at full size.
 */
export function computeChatTypographyScale(
  railCompact: boolean,
  fontOverrides?: { uiSize?: number; codeSize?: number },
): ChatTypographyScale {
  const uiDelta = (fontOverrides?.uiSize ?? uiFontSize()) - DEFAULT_UI_FONT_SIZE;
  const codeDelta = (fontOverrides?.codeSize ?? codeFontSize()) - DEFAULT_CODE_FONT_SIZE;
  const scaleUi = (base: number) => Math.max(10, base + uiDelta);
  const scaleCode = (base: number) => Math.max(10, base + codeDelta);
  const round1 = (n: number) => Math.round(n * 10) / 10;
  if (railCompact) {
    const bodySize = scaleUi(14);
    const codeBlockSize = scaleCode(13);
    return {
      bodySize,
      // Upstream `.chat-rail-compact .text-15` reduces font-size to 14px while preserving
      // `leading-[1.6]` (14 * 1.6 = 22.4px) and code `leading-[1.5]` (13 * 1.5 = 19.5px).
      bodyLineHeight: uiDelta === 0 ? 22.4 : round1(bodySize * 1.6),
      h1Size: scaleUi(19),
      h1LineHeight: uiDelta === 0 ? 27 : Math.round(scaleUi(19) * 1.42),
      h2Size: scaleUi(17),
      h2LineHeight: uiDelta === 0 ? 26 : Math.round(scaleUi(17) * 1.5),
      h3Size: scaleUi(15),
      h3LineHeight: uiDelta === 0 ? 22 : Math.round(scaleUi(15) * 1.47),
      inlineCodeSize: scaleCode(13),
      codeBlockSize,
      codeBlockLineHeight: codeDelta === 0 ? 19.5 : round1(codeBlockSize * 1.5),
      diffCodeSize: scaleCode(12),
      diffCodeLineHeight: codeDelta === 0 ? 18 : Math.round(scaleCode(12) * 1.5),
      tableCellSize: scaleUi(13),
    };
  }
  const bodySize = scaleUi(15);
  const codeBlockSize = scaleCode(14);
  return {
    bodySize,
    bodyLineHeight: uiDelta === 0 ? 24 : Math.round(bodySize * 1.6),
    h1Size: scaleUi(20),
    h1LineHeight: uiDelta === 0 ? 28 : Math.round(scaleUi(20) * 1.4),
    h2Size: scaleUi(18),
    h2LineHeight: uiDelta === 0 ? 28 : Math.round(scaleUi(18) * 1.55),
    h3Size: scaleUi(16),
    h3LineHeight: uiDelta === 0 ? 24 : Math.round(scaleUi(16) * 1.5),
    inlineCodeSize: scaleCode(14),
    codeBlockSize,
    codeBlockLineHeight: codeDelta === 0 ? 21 : Math.round(codeBlockSize * 1.5),
    diffCodeSize: scaleCode(13),
    diffCodeLineHeight: codeDelta === 0 ? 20 : Math.round(scaleCode(13) * 1.54),
    tableCellSize: scaleUi(14),
  };
}

export interface ComposerToolbarCompactness {
  dense: boolean;
  compact: boolean;
}

export function computeComposerToolbarCompactness(toolbarWidth: number): ComposerToolbarCompactness {
  if (toolbarWidth <= 0) return { dense: false, compact: false };
  return {
    dense: toolbarWidth < TOOLBAR_DENSE_MAX_WIDTH,
    compact: toolbarWidth < TOOLBAR_COMPACT_MAX_WIDTH,
  };
}

/** Compact relative time formatter matching Electron `SessionItem` right-aligned timestamps. */
export function formatSidebarRelativeTime(
  updatedAtIso: string | null | undefined,
  nowMs: number = Date.now(),
  locale: "zh-CN" | "en" = "zh-CN",
): string {
  if (!updatedAtIso) return "";
  const ts = Date.parse(updatedAtIso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return locale === "zh-CN" ? zhText("刚刚") : "now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return locale === "zh-CN" ? zhText(`${diffMin} 分钟`) : `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return locale === "zh-CN" ? zhText(`${diffHr} 小时`) : `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return locale === "zh-CN" ? zhText(`${diffDay} 天`) : `${diffDay}d`;
}
