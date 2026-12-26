/**
 * [INPUT]:  Stored credentials, user sign-in form signals, and offline/logout lifecycle triggers.
 * [OUTPUT]: `bootstrapApp`, `formatLoginErrorMessage`, `signInReal`, `enterOfflineWithSavedSession`, `signOut`.
 *           Local/Node/Team hydration and SSE sync live in `authAccountSync.ts` and `authTeamSseSync.ts`;
 *           Demo mode seeding lives in deferred `demoMode.ts`.
 * [POS]:    `src/state/app/`, re-exported by `src/state/appStore.ts`.
 */
import { Storage } from "nsh";
import { initI18n, tr } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";
import { ControlPlaneError, loginAwb, logoutAwbSession, normalizeUrl } from "../../transport/controlPlane";
import type { AwbSessionCredentials } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { deserializeAuthCredentialsFromStorage } from "../authCredentialCipher";
import { recordClientLog, reportSilentError } from "../diagnosticsStore";
import { loadPersonalPrefsFromStorage } from "../m3Store";
import { isStorageErrorLikelyCredentialFailure } from "../models/shellBannersModel";
import { appBootstrapHydrated, appHasPersistedSessionHint } from "../models/splashModel";
import {
  hydrateMissingUiPreferences,
  loadPreferencesBatch,
  PERSISTED_UI_PREF_KEYS,
} from "../persistence";
import { loadWaveDPrefsFromStorage } from "../settingsWaveDStore";
import { hydrateTaskTags } from "../taskTagsStore";
import { inMain } from "../windowState";
import {
  hydrateLocalAccountSnapshot,
  loadRealWorkspaceAndTeam,
  syncRemoteRealWorkspaceAndTeam,
  type LocalAccountHydrationResult,
} from "./authAccountSync";
import {
  STORAGE_CP_URL_KEY,
  STORAGE_CREDS_KEY,
  applyUiPreference,
  authBusy,
  authError,
  bumpAuthEpoch,
  clearTimers,
  connectionMode,
  credentials,
  credentialStoreUnavailable,
  ensureOfflineAutoReconnectLoop,
  getAuthEpoch,
  getNativeStore,
  hydrateCustomWallpaperFromNative,
  isAuthEpochCurrent,
  isAuthInvalidationError,
  isNetworkUnreachableError,
  loginCpUrl,
  loginPassword,
  loginUsername,
  nodeConnectionState,
  offlineFallbackCreds,
  persistSessionCredentials,
  realPersister,
  resetAccountScopedStores,
  settingsOpen,
  signedOutReason,
} from "./coreSignals";

let initialized = false;

export function bootstrapApp(): void {
  if (initialized) return;
  initialized = true;

  initI18n();
  void hydrateTaskTags();
  recordClientLog("info", "bootstrap", "Application bootstrapped");

  const nativePrefs = loadPreferencesBatch(getNativeStore(), PERSISTED_UI_PREF_KEYS);
  if (nativePrefs.localThemes) {
    applyUiPreference("localThemes", nativePrefs.localThemes);
  }
  if (nativePrefs.themeChoice) {
    applyUiPreference("themeChoice", nativePrefs.themeChoice);
  } else if (nativePrefs.themeId) {
    applyUiPreference("themeId", nativePrefs.themeId);
  } else {
    initThemeSystem();
  }
  for (const key of PERSISTED_UI_PREF_KEYS) {
    if (key === "localThemes" || key === "themeChoice" || key === "themeId") continue;
    const val = nativePrefs[key];
    if (val) applyUiPreference(key, val);
  }
  hydrateCustomWallpaperFromNative();

  const hostEvents = globalThis as unknown as {
    addEventListener?: (event: string, listener: () => void) => void;
  };
  if (typeof hostEvents.addEventListener === "function") {
    const flushPending = () => realPersister.flush();
    hostEvents.addEventListener("pagehide", flushPending);
    hostEvents.addEventListener("beforeunload", flushPending);
  }

  void hydrateAsyncPreferences(nativePrefs);
}

async function hydrateAsyncPreferences(
  nativePrefs: Readonly<Record<string, string>> = {},
): Promise<void> {
  const startEpoch = getAuthEpoch();
  let pendingRemoteSync: {
    creds: AwbSessionCredentials;
    epoch: number;
    local: LocalAccountHydrationResult;
  } | null = null;
  try {
    await hydrateMissingUiPreferences(
      (key) => key in nativePrefs,
      (key, value) => applyUiPreference(key, value),
    );
    const [savedUrl, rawCreds] = await Promise.all([
      Storage.getItem(STORAGE_CP_URL_KEY).catch((err) => {
        reportSilentError("auth.readCpUrl", err);
        return null;
      }),
      Storage.getItem(STORAGE_CREDS_KEY).then(
        (value) => {
          if (isAuthEpochCurrent(startEpoch)) {
            credentialStoreUnavailable.set(false);
          }
          return value;
        },
        (err) => {
          if (isAuthEpochCurrent(startEpoch) && isStorageErrorLikelyCredentialFailure(err)) {
            credentialStoreUnavailable.set(true);
          }
          reportSilentError("auth.readCreds", err);
          return null;
        },
      ),
    ]);
    if (savedUrl && savedUrl.trim() && isAuthEpochCurrent(startEpoch) && !credentials()) {
      loginCpUrl.set(savedUrl.trim());
    }
    if (!isAuthEpochCurrent(startEpoch) || credentials() !== null) {
      return;
    }
    if (rawCreds) {
      const decoded = deserializeAuthCredentialsFromStorage(rawCreds);
      if (decoded.status === "ok") {
        appHasPersistedSessionHint.set(true);
        credentials.set(decoded.credentials);
        connectionMode.set("real");
        if (decoded.needsMigration && isAuthEpochCurrent(startEpoch)) {
          await persistSessionCredentials(decoded.credentials, startEpoch, "auth.migrate");
        }
        if (isAuthEpochCurrent(startEpoch)) {
          const local = await hydrateLocalAccountSnapshot(decoded.credentials, startEpoch);
          if (local && isAuthEpochCurrent(startEpoch)) {
            pendingRemoteSync = { creds: decoded.credentials, epoch: startEpoch, local };
          }
        }
      } else if (decoded.status === "decrypt_failed") {
        appHasPersistedSessionHint.set(false);
        if (isAuthEpochCurrent(startEpoch)) {
          credentialStoreUnavailable.set(true);
        }
        reportSilentError("auth.decryptCreds", decoded.error);
        loadPersonalPrefsFromStorage();
        void loadWaveDPrefsFromStorage();
      } else {
        appHasPersistedSessionHint.set(false);
        if (decoded.error) {
          reportSilentError("auth.parseCreds", decoded.error);
        }
        loadPersonalPrefsFromStorage();
        void loadWaveDPrefsFromStorage();
      }
    } else {
      appHasPersistedSessionHint.set(false);
      // Only load unscoped Demo/signed-out defaults when no signed-in account is being hydrated.
      loadPersonalPrefsFromStorage();
      void loadWaveDPrefsFromStorage();
    }
  } catch (err) {
    reportSilentError("auth.hydrateBootstrap", err);
  } finally {
    // Release SplashScreen immediately after local Storage/SQLite hydration — never block
    // cold startup on remote Node RPCs or Team REST waterfalls.
    appBootstrapHydrated.set(true);
  }
  if (pendingRemoteSync && isAuthEpochCurrent(pendingRemoteSync.epoch)) {
    void syncRemoteRealWorkspaceAndTeam(
      pendingRemoteSync.creds,
      pendingRemoteSync.epoch,
      pendingRemoteSync.local,
    );
  }
}

/** Maps Control Plane LDAP/AD auth error codes to localized Help Manual messages (LoginPage.awb.tsx:137-154). */
export function formatLoginErrorMessage(err: unknown): string {
  const code =
    err instanceof ControlPlaneError
      ? err.code
      : messageOf(err).match(/\(([a-z_]+)\)$/)?.[1] ?? "";
  if (code === "login_failed") return tr("login.error.invalidCredentials");
  if (code === "account_not_provisioned") return tr("login.error.notProvisioned");
  if (code === "ldap_unavailable") return tr("login.error.ldapUnavailable");
  if (code === "login_rate_limited") return tr("login.error.rateLimited");
  const raw = messageOf(err);
  return raw.replace(/^\[[A-Z_]+\]\s*/, "") || tr("login.error.fallback");
}

export async function signInReal(): Promise<boolean> {
  if (authBusy()) return false;
  authError.set(null);
  signedOutReason.set(null);

  let normalizedCp: string;
  try {
    normalizedCp = normalizeUrl(loginCpUrl());
  } catch {
    authError.set(tr("login.errMissingUrl"));
    return false;
  }

  const username = loginUsername().trim();
  const password = loginPassword();
  if (!username || !password) {
    authError.set(tr("login.errMissingCreds"));
    return false;
  }

  authBusy.set(true);
  offlineFallbackCreds.set(null);
  const loginEpoch = bumpAuthEpoch();
  try {
    const creds = await loginAwb(username, password, normalizedCp);
    if (!isAuthEpochCurrent(loginEpoch)) return false;
    credentials.set(creds);
    connectionMode.set("real");
    loginPassword.set("");
    await Storage.setItem(STORAGE_CP_URL_KEY, normalizedCp).catch((err) =>
      reportSilentError("auth.saveCpUrl", err),
    );
    if (!isAuthEpochCurrent(loginEpoch)) return false;
    await persistSessionCredentials(creds, loginEpoch);
    if (!isAuthEpochCurrent(loginEpoch)) return false;
    authBusy.set(false);
    await loadRealWorkspaceAndTeam(creds, loginEpoch);
    if (!isAuthEpochCurrent(loginEpoch)) return false;
    recordClientLog("info", "auth", `Signed in user=${username}`);
    return true;
  } catch (err) {
    if (!isAuthEpochCurrent(loginEpoch)) return false;
    const msg = formatLoginErrorMessage(err);
    recordClientLog("error", "auth", `Sign-in failed: ${msg}`);
    // B14.1: When server is unreachable (not 401) and a saved session exists, offer offline entry.
    if (!isAuthInvalidationError(err) && isNetworkUnreachableError(err)) {
      const rawSaved = await Storage.getItem(STORAGE_CREDS_KEY).catch((err) => {
        reportSilentError("auth.readOfflineCreds", err);
        return null;
      });
      if (rawSaved && isAuthEpochCurrent(loginEpoch)) {
        const decoded = deserializeAuthCredentialsFromStorage(rawSaved);
        if (decoded.status === "ok") {
          if (decoded.needsMigration && isAuthEpochCurrent(loginEpoch)) {
            void persistSessionCredentials(decoded.credentials, loginEpoch, "auth.migrate");
          }
          offlineFallbackCreds.set(decoded.credentials);
          authError.set(null);
          return false;
        }
        if (decoded.status === "decrypt_failed") {
          if (isAuthEpochCurrent(loginEpoch)) {
            credentialStoreUnavailable.set(true);
          }
          reportSilentError("auth.decryptOfflineCreds", decoded.error);
        } else if (decoded.error) {
          reportSilentError("auth.parseOfflineCreds", decoded.error);
        }
      }
    }
    authError.set(msg);
    return false;
  } finally {
    if (isAuthEpochCurrent(loginEpoch)) {
      authBusy.set(false);
    }
  }
}

/** Enters the client offline with cached local workspaces/history when server is temporarily unreachable (`B14.1`). */
export async function enterOfflineWithSavedSession(): Promise<boolean> {
  const saved = offlineFallbackCreds();
  if (!saved) return false;
  const epoch = bumpAuthEpoch();
  authBusy.set(false);
  loginPassword.set("");
  offlineFallbackCreds.set(null);
  authError.set(null);
  signedOutReason.set(null);
  credentials.set(saved);
  connectionMode.set("real");
  nodeConnectionState.set("offline");
  await hydrateLocalAccountSnapshot(saved, epoch);
  if (!isAuthEpochCurrent(epoch)) return false;
  ensureOfflineAutoReconnectLoop(epoch);
  recordClientLog("info", "auth", "Entered client offline with saved session");
  return true;
}

export async function signOut(): Promise<void> {
  const cur = credentials();
  const mode = connectionMode();
  realPersister.flush();
  bumpAuthEpoch();
  clearTimers();
  resetAccountScopedStores();
  authBusy.set(false);
  loginPassword.set("");
  credentialStoreUnavailable.set(false);
  offlineFallbackCreds.set(null);
  inMain(() => settingsOpen.set(false));
  credentials.set(null);
  signedOutReason.set(null);
  authError.set(null);
  await Storage.removeItem(STORAGE_CREDS_KEY).catch((err) => reportSilentError("auth.signOutClearCreds", err));
  if (cur && mode === "real") {
    await logoutAwbSession(cur);
  }
}
