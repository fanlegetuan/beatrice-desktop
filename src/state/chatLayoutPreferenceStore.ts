/**
 * INPUT:  User chat layout mode (`"standard" | "wide"`), content width percentage (`50..100` step `5`,
 *         default `75`), transient slider preview values, and account-scoped NSH `Storage`.
 * OUTPUT: Reactive signals (`chatLayoutMode`, `chatLayoutSavedWidthPercent`, `chatLayoutPreviewWidthPercent`),
 *         derived accessors (`effectiveChatLayoutWidthPercent`, `activeWideChatWidthPercent`),
 *         per-owner serialized persisted setters/preview/cancel/revocation actions, legacy key
 *         (`beatrice.chat-width`) & 25%–45% value migration, and per-field dirty-guarded hydration/reset
 *         lifecycle immune to slow-write account switches and late same-account reads (`P01`–`P04`).
 * POS:    Zero-cycle leaf state store under `src/state/`, mirroring upstream
 *         `client/apps/desktop/src/renderer/hooks/useChatLayoutPreference.ts`.
 */
import { Storage, signal } from "nsh";
import { reportSilentError } from "./diagnosticsStore";
import { getActivePersistenceOwner, scopedStorageKey } from "./persistence";

export type ChatLayoutMode = "standard" | "wide";

export const CHAT_WIDTH_PERCENT = {
  min: 50,
  max: 100,
  step: 5,
  defaultValue: 75,
} as const;

export const CHAT_LAYOUT_MODE_SUFFIX = "chat.layoutMode";
export const CHAT_LAYOUT_WIDTH_SUFFIX = "chat.layoutWidthPercent";
export const LEGACY_CHAT_LAYOUT_MODE_SUFFIX = "beatrice.chat-width";

export const chatLayoutMode = signal<ChatLayoutMode>("standard");
export const chatLayoutSavedWidthPercent = signal<number>(CHAT_WIDTH_PERCENT.defaultValue);
export const chatLayoutPreviewWidthPercent = signal<number | null>(null);

const DEFAULT_OWNER_BUCKET = "__default__";

/** Monotonic UI hydration epoch: bumped on reset / account load so stale reads never touch live UI. */
let chatLayoutUiGen = 0;
/** Per-owner serialized write tails so committed writes for Account A drain in FIFO order across A->B switches. */
const writeQueueByOwner = new Map<string, Promise<void>>();
/** Per-owner destructive revocation epoch (e.g. account purge/delete) that cancels queued writes for that owner. */
const ownerRevokedGen = new Map<string, number>();
/** Per-owner monotonic manual commit counters per field so late reads never overwrite newer same-account commits. */
const ownerModeCommitSeq = new Map<string, number>();
const ownerWidthCommitSeq = new Map<string, number>();

/**
 * Exclusive in-flight/retryable claim for the shared unscoped global legacy key
 * (`beatrice.chat-width`). Prevents Account B from reading or migrating a global legacy key
 * already claimed by Account A while A's migration write is pending or retrying, without
 * blocking Account B's own unrelated reads or writes.
 */
interface GlobalLegacyClaim {
  owner: string;
  token: number;
  status: "in-flight" | "failed-retryable";
}
let globalLegacyClaimSeq = 0;
let activeGlobalLegacyClaim: GlobalLegacyClaim | null = null;

function resolveOwnerBucket(explicitOwner?: string): string {
  const candidate = explicitOwner ?? getActivePersistenceOwner();
  return candidate && candidate !== "anonymous" ? candidate : DEFAULT_OWNER_BUCKET;
}

function modeStorageKey(explicitOwner?: string): string {
  return scopedStorageKey(CHAT_LAYOUT_MODE_SUFFIX, explicitOwner) ?? CHAT_LAYOUT_MODE_SUFFIX;
}

function widthStorageKey(explicitOwner?: string): string {
  return scopedStorageKey(CHAT_LAYOUT_WIDTH_SUFFIX, explicitOwner) ?? CHAT_LAYOUT_WIDTH_SUFFIX;
}

function legacyModeStorageKey(explicitOwner?: string): string {
  return scopedStorageKey(LEGACY_CHAT_LAYOUT_MODE_SUFFIX, explicitOwner) ?? LEGACY_CHAT_LAYOUT_MODE_SUFFIX;
}

export function isValidChatLayoutWidthPercent(value: number): boolean {
  const { min, max, step } = CHAT_WIDTH_PERCENT;
  return Number.isFinite(value) && value >= min && value <= max && (value - min) % step === 0;
}

/**
 * Upstream `useChatLayoutPreference.ts:81-88`:
 * - Keeps the intent of an earlier 25%–45% (step 5%) preview setting by clamping up to 50%.
 * - Accepts valid 50%–100% (step 5%) values verbatim.
 * - Falls back to 75% (`defaultValue`) on null, empty, NaN, out-of-range, or off-step inputs.
 */
export function normalizeSavedChatLayoutWidthPercent(raw: string | number | null | undefined): number {
  if (raw === null || raw === undefined) return CHAT_WIDTH_PERCENT.defaultValue;
  const trimmed = typeof raw === "string" ? raw.trim() : String(raw);
  if (!trimmed) return CHAT_WIDTH_PERCENT.defaultValue;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return CHAT_WIDTH_PERCENT.defaultValue;
  if (value >= 25 && value < CHAT_WIDTH_PERCENT.min && value % CHAT_WIDTH_PERCENT.step === 0) {
    return CHAT_WIDTH_PERCENT.min;
  }
  return isValidChatLayoutWidthPercent(value) ? value : CHAT_WIDTH_PERCENT.defaultValue;
}

export function normalizeChatLayoutMode(raw: string | null | undefined): ChatLayoutMode {
  return raw === "wide" ? "wide" : "standard";
}

/** Active wide percentage shown in Settings slider & preview (preview overrides saved without writing). */
export function effectiveChatLayoutWidthPercent(): number {
  return chatLayoutPreviewWidthPercent() ?? chatLayoutSavedWidthPercent();
}

/** Active wide percentage applied to Solo chat layout (`null` when mode is `"standard"`). */
export function activeWideChatWidthPercent(): number | null {
  return chatLayoutMode() === "wide" ? effectiveChatLayoutWidthPercent() : null;
}

function enqueueChatLayoutStorageOp(
  ownerBucket: string,
  fn: () => Promise<void>,
  guard?: () => boolean,
  hooks?: {
    onRevoked?: () => void;
    onError?: (err: unknown) => void;
  },
): Promise<void> {
  const revokedAtEnqueue = ownerRevokedGen.get(ownerBucket) ?? 0;
  const prev = writeQueueByOwner.get(ownerBucket) ?? Promise.resolve();
  const next = prev
    .then(async () => {
      if ((ownerRevokedGen.get(ownerBucket) ?? 0) !== revokedAtEnqueue) {
        hooks?.onRevoked?.();
        return;
      }
      if (guard && !guard()) return;
      await fn();
    })
    .catch((err) => {
      hooks?.onError?.(err);
      reportSilentError("state.chatLayoutPref.save", err);
    });
  writeQueueByOwner.set(ownerBucket, next);
  return next;
}

/**
 * Explicitly revokes pending queued writes for a specific owner (used for destructive account
 * deletion / storage purge so stale queued writes cannot resurrect removed account keys) and
 * releases any shared legacy-key claim held by that owner.
 *
 * NOTE: Ordinary sign-out (`signOut()`) is NOT destructive account deletion and MUST call
 * `resetChatLayoutPrefsState()` instead so already-confirmed writes still drain to disk.
 */
export function revokeChatLayoutOwnerWrites(explicitOwner?: string): void {
  const ownerBucket = resolveOwnerBucket(explicitOwner);
  ownerRevokedGen.set(ownerBucket, (ownerRevokedGen.get(ownerBucket) ?? 0) + 1);
  if (activeGlobalLegacyClaim?.owner === ownerBucket) {
    activeGlobalLegacyClaim = null;
  }
}

/**
 * Destructive account-storage purge helper: revokes any queued writes & legacy claims owned by
 * `explicitOwner`, then deletes that owner's scoped chat-layout preference keys.
 */
export async function purgeChatLayoutPrefsForOwner(explicitOwner?: string): Promise<void> {
  const ownerBucket = resolveOwnerBucket(explicitOwner);
  revokeChatLayoutOwnerWrites(explicitOwner);
  const mKey = modeStorageKey(explicitOwner);
  const wKey = widthStorageKey(explicitOwner);
  const lKey = legacyModeStorageKey(explicitOwner);
  await enqueueChatLayoutStorageOp(ownerBucket, async () => {
    await Storage.removeItem(mKey);
    await Storage.removeItem(wKey);
    if (lKey !== LEGACY_CHAT_LAYOUT_MODE_SUFFIX) {
      await Storage.removeItem(lKey);
    }
  });
}

/** Test helper awaiting all queued serialized chat-layout Storage writes (globally or for one owner). */
export async function flushChatLayoutWritesForTests(explicitOwner?: string): Promise<void> {
  if (explicitOwner !== undefined) {
    const ownerBucket = resolveOwnerBucket(explicitOwner);
    while (true) {
      const pending = writeQueueByOwner.get(ownerBucket);
      if (!pending) return;
      await pending;
      if (writeQueueByOwner.get(ownerBucket) === pending) return;
    }
  }
  while (true) {
    const snapshot = [...writeQueueByOwner.entries()];
    if (snapshot.length === 0) return;
    await Promise.all(snapshot.map(([, p]) => p));
    let changed = false;
    for (const [k, p] of snapshot) {
      if (writeQueueByOwner.get(k) !== p) {
        changed = true;
        break;
      }
    }
    if (!changed && writeQueueByOwner.size === snapshot.length) return;
  }
}

/**
 * Sets layout mode (`"standard"` | `"wide"`), clears any active preview, and persists with
 * upstream Rule-20 override-only semantics (`"wide"` stored; `"standard"` removes the key)
 * bound strictly to the committing owner's serialized queue while preserving saved wide width.
 */
export function setChatLayoutModePref(mode: ChatLayoutMode, explicitOwner?: string): void {
  const normalized: ChatLayoutMode = mode === "wide" ? "wide" : "standard";
  const ownerBucket = resolveOwnerBucket(explicitOwner);
  ownerModeCommitSeq.set(ownerBucket, (ownerModeCommitSeq.get(ownerBucket) ?? 0) + 1);
  chatLayoutMode.set(normalized);
  chatLayoutPreviewWidthPercent.set(null);
  const mKey = modeStorageKey(explicitOwner);
  const lKey = legacyModeStorageKey(explicitOwner);
  const claimedToken =
    activeGlobalLegacyClaim?.owner === ownerBucket ? activeGlobalLegacyClaim.token : null;
  void enqueueChatLayoutStorageOp(ownerBucket, async () => {
    if (normalized === "wide") {
      await Storage.setItem(mKey, "wide");
    } else {
      await Storage.removeItem(mKey);
    }
    await Storage.removeItem(lKey);
    if (
      claimedToken !== null &&
      lKey !== LEGACY_CHAT_LAYOUT_MODE_SUFFIX &&
      activeGlobalLegacyClaim?.token === claimedToken
    ) {
      await Storage.removeItem(LEGACY_CHAT_LAYOUT_MODE_SUFFIX);
      if (activeGlobalLegacyClaim?.token === claimedToken) {
        activeGlobalLegacyClaim = null;
      }
    }
  });
}

/**
 * Commits a valid wide width percentage (`50..100`, step `5`), clears active preview, and persists
 * override-only (`75` removes the key; non-default values store their stringified percentage)
 * bound strictly to the committing owner's serialized queue. Invalid values are ignored.
 */
export function setChatLayoutWidthPref(value: number, explicitOwner?: string): void {
  if (!isValidChatLayoutWidthPercent(value)) return;
  const ownerBucket = resolveOwnerBucket(explicitOwner);
  ownerWidthCommitSeq.set(ownerBucket, (ownerWidthCommitSeq.get(ownerBucket) ?? 0) + 1);
  chatLayoutSavedWidthPercent.set(value);
  chatLayoutPreviewWidthPercent.set(null);
  const wKey = widthStorageKey(explicitOwner);
  void enqueueChatLayoutStorageOp(ownerBucket, async () => {
    if (value === CHAT_WIDTH_PERCENT.defaultValue) {
      await Storage.removeItem(wKey);
    } else {
      await Storage.setItem(wKey, String(value));
    }
  });
}

/**
 * Sets a live non-persisted preview percentage while dragging the width slider.
 * Passing `null` or the already-saved value clears preview cleanly without touching Storage.
 */
export function previewChatLayoutWidth(value: number | null): void {
  const next =
    value !== null &&
    isValidChatLayoutWidthPercent(value) &&
    value !== chatLayoutSavedWidthPercent()
      ? value
      : null;
  if (next === chatLayoutPreviewWidthPercent()) return;
  chatLayoutPreviewWidthPercent.set(next);
}

/** Cancels any active slider preview and restores the last saved percentage without writing Storage. */
export function cancelChatLayoutPreview(): void {
  previewChatLayoutWidth(null);
}

/**
 * Resets live reactive chat layout UI signals & advances UI hydration epoch on account switch /
 * sign-out so stale reads from the previous account cannot paint the new account's UI, while
 * allowing already-committed writes for the departing owner to finish draining in owner order.
 */
export function resetChatLayoutPrefsState(): void {
  chatLayoutUiGen += 1;
  chatLayoutMode.set("standard");
  chatLayoutSavedWidthPercent.set(CHAT_WIDTH_PERCENT.defaultValue);
  chatLayoutPreviewWidthPercent.set(null);
}

/**
 * Hydrates account-scoped chat layout preferences from Storage:
 * - Waits for any pre-existing committed writes belonging to this SAME owner before reading
 *   (read-your-own-writes across fast A->B->A switches without blocking other owners).
 * - Guards UI updates by `chatLayoutUiGen` so stale cross-account reads never paint live UI.
 * - Guards each field (`mode` vs `width`) independently by per-owner manual commit sequence so a
 *   slow read returning stale data never clobbers a newer same-account commit while still restoring
 *   the untouched field.
 * - Migrates legacy `beatrice.chat-width` only when still on the same UI epoch & mode was not
 *   manually committed during load, and normalizes legacy `25..45` step-5 -> `50` / invalid -> `75`.
 */
export async function loadChatLayoutPrefsFromStorage(explicitOwner?: string): Promise<void> {
  const uiGen = ++chatLayoutUiGen;
  const ownerBucket = resolveOwnerBucket(explicitOwner);
  const startModeSeq = ownerModeCommitSeq.get(ownerBucket) ?? 0;
  const startWidthSeq = ownerWidthCommitSeq.get(ownerBucket) ?? 0;
  const pendingWriteBeforeLoad = writeQueueByOwner.get(ownerBucket);
  const mKey = modeStorageKey(explicitOwner);
  const wKey = widthStorageKey(explicitOwner);
  const lScopedKey = legacyModeStorageKey(explicitOwner);

  try {
    if (pendingWriteBeforeLoad) {
      await pendingWriteBeforeLoad;
      if (uiGen !== chatLayoutUiGen) return;
    }

    const hasDistinctScopedLegacyKey = lScopedKey !== LEGACY_CHAT_LAYOUT_MODE_SUFFIX;
    const canReadGlobalLegacyBeforeFetch =
      hasDistinctScopedLegacyKey &&
      (activeGlobalLegacyClaim === null || activeGlobalLegacyClaim.owner === ownerBucket);

    const [rawMode, rawWidth, rawLegacyScoped, rawLegacyUnscoped] = await Promise.all([
      Storage.getItem(mKey),
      Storage.getItem(wKey),
      Storage.getItem(lScopedKey),
      canReadGlobalLegacyBeforeFetch
        ? Storage.getItem(LEGACY_CHAT_LAYOUT_MODE_SUFFIX)
        : Promise.resolve(null),
    ]);
    if (uiGen !== chatLayoutUiGen) return;

    const modeCommittedLocally = (ownerModeCommitSeq.get(ownerBucket) ?? 0) !== startModeSeq;
    const widthCommittedLocally = (ownerWidthCommitSeq.get(ownerBucket) ?? 0) !== startWidthSeq;

    if (!modeCommittedLocally) {
      let resolvedMode: ChatLayoutMode = normalizeChatLayoutMode(rawMode);
      const migrationGuard = () => (ownerModeCommitSeq.get(ownerBucket) ?? 0) === startModeSeq;

      if (rawMode !== null) {
        // Priority 1: Account already has its own scoped mode key. Never overwrite it with
        // legacy keys, and never claim/delete the shared global legacy key from other accounts.
        if (rawLegacyScoped !== null) {
          void enqueueChatLayoutStorageOp(
            ownerBucket,
            async () => {
              await Storage.removeItem(lScopedKey);
            },
            migrationGuard,
          );
        }
      } else if (rawLegacyScoped !== null) {
        // Priority 2: Owner-scoped legacy key exists. Migrate into scoped mode key, and only
        // remove the scoped legacy key after the scoped write succeeds.
        resolvedMode = normalizeChatLayoutMode(rawLegacyScoped);
        void enqueueChatLayoutStorageOp(
          ownerBucket,
          async () => {
            if (rawLegacyScoped === "wide") {
              await Storage.setItem(mKey, "wide");
            }
            await Storage.removeItem(lScopedKey);
          },
          migrationGuard,
        );
      } else if (rawLegacyUnscoped !== null && hasDistinctScopedLegacyKey) {
        // Priority 3: Shared unscoped global legacy key. Claim exclusively for this owner so
        // concurrent loads by other accounts cannot read/duplicate it, write the account key
        // first, and remove the shared legacy key ONLY after the account write succeeds.
        const canClaimGlobal =
          activeGlobalLegacyClaim === null ||
          (activeGlobalLegacyClaim.owner === ownerBucket &&
            activeGlobalLegacyClaim.status === "failed-retryable");
        const alreadyInFlightForSameOwner =
          activeGlobalLegacyClaim !== null &&
          activeGlobalLegacyClaim.owner === ownerBucket &&
          activeGlobalLegacyClaim.status === "in-flight";

        if (canClaimGlobal) {
          const claimToken = ++globalLegacyClaimSeq;
          const revokedAtClaim = ownerRevokedGen.get(ownerBucket) ?? 0;
          activeGlobalLegacyClaim = {
            owner: ownerBucket,
            token: claimToken,
            status: "in-flight",
          };
          resolvedMode = normalizeChatLayoutMode(rawLegacyUnscoped);
          void enqueueChatLayoutStorageOp(
            ownerBucket,
            async () => {
              if (activeGlobalLegacyClaim?.token !== claimToken) return;
              if (!migrationGuard()) {
                // Local mode commit on this same owner superseded the migration write; that
                // commit's queued op owns cleaning the claimed legacy key if needed.
                return;
              }
              if (rawLegacyUnscoped === "wide") {
                await Storage.setItem(mKey, "wide");
              }
              // Check revocation again after the account write before removing the global key.
              if (
                (ownerRevokedGen.get(ownerBucket) ?? 0) !== revokedAtClaim ||
                activeGlobalLegacyClaim?.token !== claimToken
              ) {
                return;
              }
              await Storage.removeItem(LEGACY_CHAT_LAYOUT_MODE_SUFFIX);
              if (activeGlobalLegacyClaim?.token === claimToken) {
                activeGlobalLegacyClaim = null;
              }
            },
            undefined,
            {
              onRevoked: () => {
                if (activeGlobalLegacyClaim?.token === claimToken) {
                  activeGlobalLegacyClaim = null;
                }
              },
              onError: () => {
                // Leave the shared legacy key intact on disk and keep the claim retryable for
                // this owner so A(fail)->B->A neither loses data nor leaks to B.
                if (activeGlobalLegacyClaim?.token === claimToken) {
                  activeGlobalLegacyClaim = {
                    owner: ownerBucket,
                    token: claimToken,
                    status: "failed-retryable",
                  };
                }
              },
            },
          );
        } else if (alreadyInFlightForSameOwner) {
          resolvedMode = normalizeChatLayoutMode(rawLegacyUnscoped);
        }
      }

      chatLayoutMode.set(resolvedMode);
    }

    if (!widthCommittedLocally) {
      chatLayoutSavedWidthPercent.set(normalizeSavedChatLayoutWidthPercent(rawWidth));
    }
    if (!modeCommittedLocally && !widthCommittedLocally) {
      chatLayoutPreviewWidthPercent.set(null);
    }
  } catch (err) {
    reportSilentError("state.chatLayoutPref.load", err);
  }
}
