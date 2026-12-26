/**
 * [INPUT]:  Native SQLite store handle, raw preference keys/values, and Control Plane error instances.
 * [OUTPUT]: `STORAGE_CREDS_KEY`, `STORAGE_CP_URL_KEY`, `SettingsTabId`, native store getter/test override,
 *           preference read/write/debounce helpers, and auth/network error classifiers.
 * [POS]:    `src/state/app/`, leaf module re-exported by `src/state/app/coreSignals.ts`.
 */
import { Storage } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { tr } from "../../i18n";
import { ControlPlaneError } from "../../transport/controlPlane";
import type { AwbSignedOutReason } from "../../transport/types";
import { reportSilentError } from "../diagnosticsStore";
import { isUnreachableError } from "../../transport/reachability";

export const STORAGE_CREDS_KEY = "beatrice.awb.credentials";

export const STORAGE_CP_URL_KEY = "beatrice.awb.cpUrl";

export type SettingsTabId =
  | "general"
  | "appearance"
  | "personalization"
  | "providers"
  | "usage"
  | "shortcuts"
  | "import"
  | "remote-control"
  | "builtin-tools"
  | "computer-use"
  | "help"
  | "about";

let nativeStore: BeatriceStore | null = null;
let nativeStoreOverride: BeatriceStore | null | undefined = undefined;

/** Injects an isolated in-memory or temp BeatriceStore during tests (`undefined` restores default). */
export function setNativeStoreForTesting(store: BeatriceStore | null | undefined): void {
  nativeStoreOverride = store;
}

export function getNativeStore(): BeatriceStore | null {
  if (nativeStoreOverride !== undefined) return nativeStoreOverride;
  if (nativeStore) return nativeStore;
  try {
    nativeStore = BeatriceStore.openDefault();
    return nativeStore;
  } catch (err) {
    reportSilentError("nativeStore.openDefault", err);
    return null;
  }
}


export function isAuthInvalidationError(err: unknown): boolean {
  if (err instanceof ControlPlaneError && err.status === 401) return true;
  if (err && typeof err === "object" && "status" in err && (err as { status?: unknown }).status === 401) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /\b401\b|auth_invalid|unauthorized|session[_ ]?revoked|token.*(invalid|expired|revoked)/i.test(msg);
}

export function isNetworkUnreachableError(err: unknown): boolean {
  if (isAuthInvalidationError(err)) return false;
  return isUnreachableError(err) || /fetch failed|network\s*error|socket hang up/i.test(err instanceof Error ? err.message : String(err ?? ""));
}

export function isMacLocalNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /EHOSTUNREACH|ENETUNREACH|\(os error (?:51|65)\)/i.test(msg);
}


const debouncedPrefTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function savePreference(key: string, value: string): void {
  const existing = debouncedPrefTimers.get(key);
  if (existing !== undefined) {
    clearTimeout(existing);
    debouncedPrefTimers.delete(key);
  }
  try {
    getNativeStore()?.setPreference(key, value);
  } catch (err) {
    reportSilentError(`prefs.saveNative.${key}`, err);
  }
  void Storage.setItem(`beatrice.pref.${key}`, value).catch((err) => reportSilentError("prefs.save", err));
}

export function savePreferenceDebounced(key: string, value: string, delayMs = 200): void {
  const existing = debouncedPrefTimers.get(key);
  if (existing !== undefined) clearTimeout(existing);
  debouncedPrefTimers.set(
    key,
    setTimeout(() => {
      debouncedPrefTimers.delete(key);
      savePreference(key, value);
    }, delayMs),
  );
}

export function loadPreference(key: string): string | null {
  try {
    const val = getNativeStore()?.getPreference(key);
    if (val !== undefined && val !== null) return val;
  } catch (err) {
    reportSilentError(`prefs.loadNative.${key}`, err);
  }
  return null;
}


export function clearDebouncedPrefTimers(): void {
  for (const timer of debouncedPrefTimers.values()) clearTimeout(timer);
  debouncedPrefTimers.clear();
}

export function signedOutMessage(reason: AwbSignedOutReason | null): string | null {
  if (!reason) return null;
  if (reason === "account-unavailable") return tr("login.accountUnavailable");
  if (reason === "session-revoked") return tr("login.sessionRevoked");
  return tr("login.sessionExpired");
}
