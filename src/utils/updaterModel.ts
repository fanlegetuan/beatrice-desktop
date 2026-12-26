/**
 * Auto-update controller backed by `nsh/updater` (`M7` platform parity).
 *
 * Wraps `checkForUpdate`, `downloadUpdate`, `installAndRestart`, `installOnQuit`,
 * `shellInfo`, and `runningPackage` with an injectable `UpdaterBridge` so both
 * SplashScreen startup checks and Settings → About update cards are 100% unit-testable.
 */
import { signal } from "nsh";
import * as nshUpdater from "nsh/updater";
import type { AppUpdate, RunningPackage, ShellInfo, UpdateCheckOptions, UpdateProgress } from "nsh/updater";
import { reportSilentError } from "./diagnostics";
import { messageOf } from "./errors";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | "downloading"
  | "ready"
  | "error";

export type UpdaterErrorKind = "manifest" | "download" | "spawn" | "unknown";

export interface UpdaterBridge {
  checkForUpdate(options?: UpdateCheckOptions | null): Promise<AppUpdate | null>;
  downloadUpdate(
    onProgress?: ((progress: UpdateProgress) => void) | null,
    options?: { signal?: AbortSignal | null } | null,
  ): Promise<void>;
  installAndRestart(): Promise<void>;
  installOnQuit(): Promise<void>;
  shellInfo(): ShellInfo;
  runningPackage(): RunningPackage | null;
}

const DEFAULT_SHELL_INFO: ShellInfo = {
  version: null,
  build: null,
  nshVersion: "0.9.0",
  packages: false,
};

function createNativeUpdaterBridge(): UpdaterBridge {
  return {
    checkForUpdate: (opts) => nshUpdater.checkForUpdate(opts),
    downloadUpdate: (onProgress, opts) => nshUpdater.downloadUpdate(onProgress, opts),
    installAndRestart: () => nshUpdater.installAndRestart(),
    installOnQuit: () => nshUpdater.installOnQuit(),
    shellInfo: () => {
      try {
        return nshUpdater.shellInfo();
      } catch {
        return DEFAULT_SHELL_INFO;
      }
    },
    runningPackage: () => {
      try {
        return nshUpdater.runningPackage();
      } catch {
        // Updater API is unavailable in headless or unpackaged dev runs.
        return null;
      }
    },
  };
}

let activeBridge: UpdaterBridge = createNativeUpdaterBridge();
let activeAbortController: AbortController | null = null;
let updaterOpGen = 0;
let applyInFlight = false;

/** Returns true only for absolute `https://` download URLs with a valid hostname and no control chars. */
export function isSafeUpdateDownloadUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f\s]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    // Malformed URL string fails HTTPS validation.
    return false;
  }
}

function sanitizeAppUpdate(found: AppUpdate | null): AppUpdate | null {
  if (!found) return null;
  if (found.url && !isSafeUpdateDownloadUrl(found.url)) {
    return { ...found, url: "" };
  }
  return found;
}

export const updaterStatus = signal<UpdaterStatus>("idle");
export const availableAppUpdate = signal<AppUpdate | null>(null);
export const updateDownloadProgress = signal<{
  percent: number;
  received: number;
  total: number | null;
  speedLabel: string;
}>({
  percent: 0,
  received: 0,
  total: null,
  speedLabel: "",
});
export const updaterError = signal<{ kind: UpdaterErrorKind; message: string } | null>(null);
export const updaterInstallScheduledOnQuit = signal(false);

export function setUpdaterBridgeForTesting(bridge: UpdaterBridge | null): void {
  activeBridge = bridge ?? createNativeUpdaterBridge();
}

export function resetUpdaterState(): void {
  updaterOpGen += 1;
  applyInFlight = false;
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  updaterStatus.set("idle");
  availableAppUpdate.set(null);
  updateDownloadProgress.set({ percent: 0, received: 0, total: null, speedLabel: "" });
  updaterError.set(null);
  updaterInstallScheduledOnQuit.set(false);
}

export function getAppVersionSummary(fallbackVersion = "0.1.0"): {
  version: string;
  build: number | null;
  nshVersion: string;
  packaged: boolean;
} {
  const shell = activeBridge.shellInfo();
  const pkg = activeBridge.runningPackage();
  return {
    version: pkg?.version ?? shell.version ?? fallbackVersion,
    build: pkg?.build ?? shell.build ?? null,
    nshVersion: shell.nshVersion || "0.9.0",
    packaged: Boolean(shell.version),
  };
}

export function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0.0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function computeUpdatePercent(progress: UpdateProgress): number {
  if (!progress.total || progress.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((progress.received / progress.total) * 100)));
}

export function formatSpeedLabel(bytesDelta: number, elapsedMs: number): string {
  if (bytesDelta <= 0 || elapsedMs <= 0) return "";
  const mbps = (bytesDelta / (1024 * 1024)) / (elapsedMs / 1000);
  if (!Number.isFinite(mbps) || mbps <= 0) return "";
  return `${mbps.toFixed(1)} MB/s`;
}

export async function checkAppUpdateAction(options?: {
  locale?: string;
  quiet?: boolean;
}): Promise<AppUpdate | null> {
  if (updaterStatus() === "checking" || updaterStatus() === "downloading") {
    return availableAppUpdate();
  }
  const gen = ++updaterOpGen;
  updaterStatus.set("checking");
  updaterError.set(null);
  updaterInstallScheduledOnQuit.set(false);
  try {
    const found = sanitizeAppUpdate(
      await activeBridge.checkForUpdate(options?.locale ? { locale: options.locale } : undefined),
    );
    if (gen !== updaterOpGen) return availableAppUpdate();
    availableAppUpdate.set(found);
    updaterStatus.set(found ? "available" : "up-to-date");
    return found;
  } catch (err) {
    if (gen !== updaterOpGen) return null;
    const message = messageOf(err);
    reportSilentError("updater.checkForUpdate", err);
    if (!options?.quiet) {
      updaterError.set({ kind: "manifest", message });
      updaterStatus.set("error");
    } else {
      updaterStatus.set("idle");
    }
    return null;
  }
}

export async function downloadAppUpdateAction(): Promise<boolean> {
  const upd = availableAppUpdate();
  if (!upd || !upd.canInstall) return false;
  if (updaterStatus() === "downloading") return false;
  const gen = ++updaterOpGen;
  updaterStatus.set("downloading");
  updaterError.set(null);
  updaterInstallScheduledOnQuit.set(false);
  updateDownloadProgress.set({ percent: 0, received: 0, total: null, speedLabel: "" });

  const controller = new AbortController();
  activeAbortController = controller;
  let lastBytes = 0;
  let lastTs = Date.now();

  try {
    await activeBridge.downloadUpdate(
      (progress) => {
        if (gen !== updaterOpGen || controller.signal.aborted) return;
        const now = Date.now();
        const dt = now - lastTs;
        let speedLabel = updateDownloadProgress().speedLabel;
        if (dt >= 250 && progress.received >= lastBytes) {
          speedLabel = formatSpeedLabel(progress.received - lastBytes, dt);
          lastBytes = progress.received;
          lastTs = now;
        }
        updateDownloadProgress.set({
          percent: computeUpdatePercent(progress),
          received: progress.received,
          total: progress.total ?? null,
          speedLabel,
        });
      },
      { signal: controller.signal },
    );
    if (gen !== updaterOpGen || controller.signal.aborted) {
      if (gen === updaterOpGen && availableAppUpdate()) {
        updaterStatus.set("available");
      }
      return false;
    }
    updateDownloadProgress.update((prev) => ({ ...prev, percent: 100 }));
    updaterStatus.set("ready");
    return true;
  } catch (err) {
    if (gen !== updaterOpGen) return false;
    if (controller.signal.aborted) {
      updaterStatus.set(availableAppUpdate() ? "available" : "idle");
      return false;
    }
    const message = messageOf(err);
    reportSilentError("updater.downloadUpdate", err);
    updaterError.set({ kind: "download", message });
    updaterStatus.set("error");
    return false;
  } finally {
    if (activeAbortController === controller) activeAbortController = null;
  }
}

export function cancelAppUpdateDownload(): void {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
}

export async function applyAppUpdateAction(mode: "restart" | "on-quit"): Promise<boolean> {
  if (applyInFlight || updaterStatus() !== "ready") return false;
  applyInFlight = true;
  const gen = updaterOpGen;
  updaterError.set(null);
  try {
    if (mode === "restart") {
      await activeBridge.installAndRestart();
    } else {
      await activeBridge.installOnQuit();
      if (gen === updaterOpGen) {
        updaterInstallScheduledOnQuit.set(true);
      }
    }
    return true;
  } catch (err) {
    if (gen !== updaterOpGen) return false;
    const message = messageOf(err);
    reportSilentError(`updater.${mode}`, err);
    updaterError.set({ kind: "spawn", message });
    if (mode === "restart") {
      updaterStatus.set("error");
    }
    return false;
  } finally {
    applyInFlight = false;
  }
}
