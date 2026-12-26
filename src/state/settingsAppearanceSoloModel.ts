/**
 * Pure models & account-isolated persistence for M5 Batch 2 Settings:
 *   - `FontFamilyPicker` & font size controls (`fontFamilyValue.ts`, `AppearanceSection.tsx`, `useFontSettings.ts`, `shared/appearanceSettings.ts`)
 *   - `SoloTaskPreferencesSection` (`shared/soloTaskPreferences.ts`, `hooks/useSoloTaskPreferences.ts`, `hooks/useSoloIdleArchive.ts`)
 *
 * Deviation note (NSH):
 *   - Electron applies global CSS custom properties (`--app-font-ui`, `--text-*` rem scale) to `:root`;
 *     NSH renders native views without browser CSS `:root` cascades, so font preferences persist with
 *     upstream Rule-20 override-only semantics, drive `<Terminal fontFamily fontSize>` directly, and
 *     expose reactive signals for FontFamilyPicker live previews and typography consumers.
 */
import { Storage, signal } from "nsh";
import {
  APPEARANCE_FONT_LIMITS,
  CODE_FONT_PRESETS,
  CODE_FONT_PREVIEW_SAMPLE,
  DEFAULT_CODE_FONT_SIZE,
  DEFAULT_TERMINAL_FONT_FAMILY,
  DEFAULT_TERMINAL_FONT_SIZE,
  DEFAULT_UI_FONT_SIZE,
  TERMINAL_FONT_PRESETS,
  UI_FONT_PRESETS,
  buildPreviewFontFamily,
  clampCodeFontSize,
  clampTerminalFontSize,
  clampUiFontSize,
  codeFontFamily,
  codeFontSize,
  normalizeFontFamily,
  parseCommittedFontSizeInput,
  resolveSelectedFontLabel,
  terminalFontFamily,
  terminalFontSize,
  uiFontFamily,
  uiFontSize,
  unquoteFontFamily,
  type FontOverridesSnapshot,
  type FontPreset,
} from "../theme/fontPreferences";
import { reportSilentError } from "./diagnosticsStore";
import { scopedStorageKey } from "./persistence";
import type { SoloSessionItem, SoloWorkspaceItem } from "../transport/types";

export {
  APPEARANCE_FONT_LIMITS,
  CODE_FONT_PRESETS,
  CODE_FONT_PREVIEW_SAMPLE,
  DEFAULT_CODE_FONT_SIZE,
  DEFAULT_TERMINAL_FONT_FAMILY,
  DEFAULT_TERMINAL_FONT_SIZE,
  DEFAULT_UI_FONT_SIZE,
  TERMINAL_FONT_PRESETS,
  UI_FONT_PRESETS,
  buildPreviewFontFamily,
  clampCodeFontSize,
  clampTerminalFontSize,
  clampUiFontSize,
  codeFontFamily,
  codeFontSize,
  normalizeFontFamily,
  parseCommittedFontSizeInput,
  resolveSelectedFontLabel,
  terminalFontFamily,
  terminalFontSize,
  uiFontFamily,
  uiFontSize,
  unquoteFontFamily,
  type FontOverridesSnapshot,
  type FontPreset,
};

const FONT_OVERRIDES_SUFFIX = "pref.appearance.fonts";

function fontStorageKey(explicitOwner?: string): string {
  return scopedStorageKey(FONT_OVERRIDES_SUFFIX, explicitOwner) ?? `beatrice.${FONT_OVERRIDES_SUFFIX}`;
}

export function buildFontOverridesSnapshot(): FontOverridesSnapshot {
  const snap: FontOverridesSnapshot = {};
  if (uiFontFamily()) snap.uiFamily = uiFontFamily();
  if (codeFontFamily()) snap.codeFamily = codeFontFamily();
  if (terminalFontFamily()) snap.terminalFamily = terminalFontFamily();
  if (uiFontSize() !== DEFAULT_UI_FONT_SIZE) snap.uiSize = uiFontSize();
  if (codeFontSize() !== DEFAULT_CODE_FONT_SIZE) snap.codeSize = codeFontSize();
  if (terminalFontSize() !== DEFAULT_TERMINAL_FONT_SIZE) snap.terminalSize = terminalFontSize();
  return snap;
}

let fontWriteQueue: Promise<void> = Promise.resolve();
let fontWritePendingKey: string | null = null;
let fontWritePendingGen = -1;

function enqueueFontPersist(explicitOwner?: string): Promise<void> {
  const gen = appearanceSoloPrefGen;
  const key = fontStorageKey(explicitOwner);
  // Coalesce back-to-back calls targeting the same account key while a write is already queued.
  if (fontWritePendingKey === key && fontWritePendingGen === gen) {
    return fontWriteQueue;
  }
  fontWritePendingKey = key;
  fontWritePendingGen = gen;
  const next = fontWriteQueue.then(async () => {
    if (fontWritePendingKey === key && fontWritePendingGen === gen) {
      fontWritePendingKey = null;
      fontWritePendingGen = -1;
    }
    if (gen !== appearanceSoloPrefGen) return;
    const snap = buildFontOverridesSnapshot();
    if (Object.keys(snap).length === 0) {
      await Storage.removeItem(key);
    } else {
      await Storage.setItem(key, JSON.stringify(snap));
    }
  });
  fontWriteQueue = next.catch((err) => reportSilentError("settings.fonts.save", err));
  return fontWriteQueue;
}

/** Test helper to await all queued serialized font Storage writes. */
export function flushFontWritesForTests(): Promise<void> {
  return fontWriteQueue;
}

export function setUiFontFamilyPref(family: string, explicitOwner?: string): void {
  uiFontFamily.set(normalizeFontFamily(family));
  void enqueueFontPersist(explicitOwner);
}

export function setCodeFontFamilyPref(family: string, explicitOwner?: string): void {
  codeFontFamily.set(normalizeFontFamily(family));
  void enqueueFontPersist(explicitOwner);
}

export function setTerminalFontFamilyPref(family: string, explicitOwner?: string): void {
  terminalFontFamily.set(normalizeFontFamily(family));
  void enqueueFontPersist(explicitOwner);
}

export function setUiFontSizePref(size: number, explicitOwner?: string): void {
  uiFontSize.set(clampUiFontSize(size));
  void enqueueFontPersist(explicitOwner);
}

export function setCodeFontSizePref(size: number, explicitOwner?: string): void {
  codeFontSize.set(clampCodeFontSize(size));
  void enqueueFontPersist(explicitOwner);
}

export function setTerminalFontSizePref(size: number, explicitOwner?: string): void {
  terminalFontSize.set(clampTerminalFontSize(size));
  void enqueueFontPersist(explicitOwner);
}

export function resetUiFontFamilyPref(explicitOwner?: string): void {
  setUiFontFamilyPref("", explicitOwner);
}

export function resetCodeFontFamilyPref(explicitOwner?: string): void {
  setCodeFontFamilyPref("", explicitOwner);
}

export function resetTerminalFontFamilyPref(explicitOwner?: string): void {
  setTerminalFontFamilyPref("", explicitOwner);
}

export function resetUiFontSizePref(explicitOwner?: string): void {
  setUiFontSizePref(DEFAULT_UI_FONT_SIZE, explicitOwner);
}

export function resetCodeFontSizePref(explicitOwner?: string): void {
  setCodeFontSizePref(DEFAULT_CODE_FONT_SIZE, explicitOwner);
}

export function resetTerminalFontSizePref(explicitOwner?: string): void {
  setTerminalFontSizePref(DEFAULT_TERMINAL_FONT_SIZE, explicitOwner);
}

// ---------------------------------------------------------------------------
// 2. Solo Task Preferences (upstream shared/soloTaskPreferences.ts + useSoloTaskPreferences.ts)
// ---------------------------------------------------------------------------

/** Upstream `shared/soloTaskPreferences.ts:1`. */
export const IDLE_ARCHIVE_DAYS = [7, 14, 30, 90, 180] as const;
export type IdleArchiveDays = (typeof IDLE_ARCHIVE_DAYS)[number];
/** Upstream `hooks/useSoloIdleArchive.ts:10`. */
export const IDLE_ARCHIVE_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

const SOLO_DEFAULT_PROJECT_SUFFIX = "pref.soloTasks.defaultProject";
const SOLO_IDLE_ARCHIVE_SUFFIX = "pref.soloTasks.idleArchiveDays";

export const soloDefaultProject = signal<string>("");
export const soloIdleArchiveDays = signal<IdleArchiveDays | null>(null);

export function parseIdleArchiveDays(raw: string | null | undefined): IdleArchiveDays | null {
  if (!raw) return null;
  return IDLE_ARCHIVE_DAYS.find((days) => String(days) === raw.trim()) ?? null;
}

function soloDefaultProjectKey(explicitOwner?: string): string {
  return scopedStorageKey(SOLO_DEFAULT_PROJECT_SUFFIX, explicitOwner) ?? `beatrice.${SOLO_DEFAULT_PROJECT_SUFFIX}`;
}

function soloIdleArchiveKey(explicitOwner?: string): string {
  return scopedStorageKey(SOLO_IDLE_ARCHIVE_SUFFIX, explicitOwner) ?? `beatrice.${SOLO_IDLE_ARCHIVE_SUFFIX}`;
}

/**
 * Upstream `useSoloTaskPreferences.ts:38-44`:
 * Non-empty value persists under account namespace; empty value removes the key.
 * Guarded by `appearanceSoloPrefGen` so mid-flight writes never resurrect stale state after account switch.
 */
export async function setSoloDefaultProjectPref(
  projectPath: string,
  explicitOwner?: string,
): Promise<void> {
  const gen = appearanceSoloPrefGen;
  const clean = projectPath.trim();
  const key = soloDefaultProjectKey(explicitOwner);
  if (clean) {
    await Storage.setItem(key, clean);
  } else {
    await Storage.removeItem(key);
  }
  if (gen !== appearanceSoloPrefGen) return;
  soloDefaultProject.set(clean);
}

export async function setSoloIdleArchiveDaysPref(
  rawDays: string,
  explicitOwner?: string,
): Promise<IdleArchiveDays | null> {
  const gen = appearanceSoloPrefGen;
  const parsed = parseIdleArchiveDays(rawDays);
  const key = soloIdleArchiveKey(explicitOwner);
  if (parsed !== null) {
    await Storage.setItem(key, String(parsed));
  } else {
    await Storage.removeItem(key);
  }
  if (gen !== appearanceSoloPrefGen) return null;
  soloIdleArchiveDays.set(parsed);
  return parsed;
}

/**
 * Upstream `SoloTaskPreferencesSection.tsx:14` + `NewMakerDraftRoute.tsx:2977-2979`:
 * Resolves the workspace ID for a blank "New" session when no explicit workspace was chosen.
 * Returns `null` if no default project is configured or the saved workspace no longer exists.
 */
export function resolveDefaultWorkspaceIdForNewSoloSession(
  availableWorkspaces: ReadonlyArray<Pick<SoloWorkspaceItem, "id" | "rootUri">>,
  configuredDefaultProject: string,
): string | null {
  const target = configuredDefaultProject.trim();
  if (!target) return null;
  const match = availableWorkspaces.find((ws) => ws.rootUri === target || ws.id === target);
  return match ? match.id : null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface IdleArchiveEligibilityContext {
  /** Active/viewed/streaming/unread-attention session IDs that must not be archived. */
  protectedIds: ReadonlySet<string>;
  /** Session IDs that currently have pending queued follow-up messages. */
  queuedSessionIds?: ReadonlySet<string>;
  /** Session IDs that contain at least one user message (upstream `soloIdleArchive.ts:31-35`). */
  sessionsWithUserMessage?: ReadonlySet<string>;
}

/**
 * Upstream `main/localDb/soloIdleArchive.ts:17-46`:
 * Returns IDs of unarchived, unpinned, non-worktree Solo sessions without incomplete goals,
 * without pending queued input, with at least one user message, not in `protectedIds`,
 * whose `updatedAt` is at or before `nowMs - idleDays * 86_400_000`.
 */
export function findIdleSoloSessionIdsToArchive(
  allSessions: ReadonlyArray<
    Pick<SoloSessionItem, "id" | "archived" | "pinned" | "updatedAt" | "worktreeBranch" | "worktreePath" | "goal">
  >,
  idleDays: IdleArchiveDays | null,
  ctx: IdleArchiveEligibilityContext | ReadonlySet<string>,
  nowMs = Date.now(),
): string[] {
  if (!idleDays) return [];
  const protectedIds = ctx instanceof Set ? ctx : (ctx as IdleArchiveEligibilityContext).protectedIds;
  const queuedSessionIds = ctx instanceof Set ? undefined : (ctx as IdleArchiveEligibilityContext).queuedSessionIds;
  const sessionsWithUserMessage =
    ctx instanceof Set ? undefined : (ctx as IdleArchiveEligibilityContext).sessionsWithUserMessage;
  const cutoff = nowMs - idleDays * MS_PER_DAY;
  const out: string[] = [];
  for (const sess of allSessions) {
    if (sess.archived || sess.pinned) continue;
    if (protectedIds.has(sess.id)) continue;
    if (queuedSessionIds?.has(sess.id)) continue;
    if (sess.worktreePath || sess.worktreeBranch) continue;
    if (sess.goal && sess.goal.status !== "complete") continue;
    if (sessionsWithUserMessage && !sessionsWithUserMessage.has(sess.id)) continue;
    if (Number.isFinite(sess.updatedAt) && sess.updatedAt <= cutoff) {
      out.push(sess.id);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 3. Periodic (60m) + Window Focus Idle-Archive Sweep Scheduler (`useSoloIdleArchive.ts:44-49`)
// ---------------------------------------------------------------------------

let idleSweepTimer: ReturnType<typeof setInterval> | null = null;
let idleSweepFocusHandler: (() => void) | null = null;

export function stopIdleArchiveSweepScheduler(): void {
  if (idleSweepTimer !== null) {
    clearInterval(idleSweepTimer);
    idleSweepTimer = null;
  }
  if (idleSweepFocusHandler !== null) {
    const host = globalThis as unknown as {
      removeEventListener?: (event: string, listener: () => void) => void;
    };
    if (typeof host.removeEventListener === "function") {
      host.removeEventListener("focus", idleSweepFocusHandler);
    }
    idleSweepFocusHandler = null;
  }
}

export function startIdleArchiveSweepScheduler(
  onSweep: () => void,
  intervalMs = IDLE_ARCHIVE_SWEEP_INTERVAL_MS,
): void {
  stopIdleArchiveSweepScheduler();
  const run = () => {
    if (!soloIdleArchiveDays()) return;
    onSweep();
  };
  idleSweepTimer = setInterval(run, intervalMs);
  const host = globalThis as unknown as {
    addEventListener?: (event: string, listener: () => void) => void;
  };
  if (typeof host.addEventListener === "function") {
    idleSweepFocusHandler = run;
    host.addEventListener("focus", run);
  }
}

// ---------------------------------------------------------------------------
// 4. Account-Scoped Hydration & Reset Lifecycle (Generation-Guarded)
// ---------------------------------------------------------------------------

let appearanceSoloPrefGen = 0;

export function resetSettingsAppearanceSoloPrefs(): void {
  appearanceSoloPrefGen += 1;
  stopIdleArchiveSweepScheduler();
  uiFontFamily.set("");
  codeFontFamily.set("");
  terminalFontFamily.set("");
  uiFontSize.set(DEFAULT_UI_FONT_SIZE);
  codeFontSize.set(DEFAULT_CODE_FONT_SIZE);
  terminalFontSize.set(DEFAULT_TERMINAL_FONT_SIZE);
  soloDefaultProject.set("");
  soloIdleArchiveDays.set(null);
}

export async function loadSettingsAppearanceSoloPrefs(explicitOwner?: string): Promise<void> {
  const gen = ++appearanceSoloPrefGen;
  const fKey = fontStorageKey(explicitOwner);
  const pKey = soloDefaultProjectKey(explicitOwner);
  const aKey = soloIdleArchiveKey(explicitOwner);
  try {
    const [rawFonts, rawProject, rawArchive] = await Promise.all([
      Storage.getItem(fKey),
      Storage.getItem(pKey),
      Storage.getItem(aKey),
    ]);
    if (gen !== appearanceSoloPrefGen) return;

    if (rawFonts) {
      try {
        const parsed = JSON.parse(rawFonts) as Record<string, unknown>;
        uiFontFamily.set(normalizeFontFamily(parsed.uiFamily));
        codeFontFamily.set(normalizeFontFamily(parsed.codeFamily));
        terminalFontFamily.set(normalizeFontFamily(parsed.terminalFamily));
        uiFontSize.set(
          typeof parsed.uiSize === "number" ? clampUiFontSize(parsed.uiSize) : DEFAULT_UI_FONT_SIZE,
        );
        codeFontSize.set(
          typeof parsed.codeSize === "number" ? clampCodeFontSize(parsed.codeSize) : DEFAULT_CODE_FONT_SIZE,
        );
        terminalFontSize.set(
          typeof parsed.terminalSize === "number"
            ? clampTerminalFontSize(parsed.terminalSize)
            : DEFAULT_TERMINAL_FONT_SIZE,
        );
      } catch (err) {
        reportSilentError("settings.fonts.parse", err);
        uiFontFamily.set("");
        codeFontFamily.set("");
        terminalFontFamily.set("");
        uiFontSize.set(DEFAULT_UI_FONT_SIZE);
        codeFontSize.set(DEFAULT_CODE_FONT_SIZE);
        terminalFontSize.set(DEFAULT_TERMINAL_FONT_SIZE);
      }
    } else {
      uiFontFamily.set("");
      codeFontFamily.set("");
      terminalFontFamily.set("");
      uiFontSize.set(DEFAULT_UI_FONT_SIZE);
      codeFontSize.set(DEFAULT_CODE_FONT_SIZE);
      terminalFontSize.set(DEFAULT_TERMINAL_FONT_SIZE);
    }

    soloDefaultProject.set(typeof rawProject === "string" ? rawProject.trim() : "");
    soloIdleArchiveDays.set(parseIdleArchiveDays(rawArchive));
  } catch (err) {
    reportSilentError("settings.appearanceSolo.load", err);
  }
}
