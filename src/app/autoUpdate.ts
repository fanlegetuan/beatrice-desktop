/**
 * [INPUT]:  "Install updates by themselves" from the settings.
 * [OUTPUT]: While it is on, looks for a new version a few times a day, loads it and has it installed when the app is
 *           closed. The app is never restarted under the user's hands.
 * [POS]:    `src/app/`, started once by `AppRoot`.
 */
import { effect } from "nsh";
import { autoInstallUpdates } from "../state/settingsP1Store";
import { applyAppUpdateAction, availableAppUpdate, checkAppUpdateAction, downloadAppUpdateAction, updaterInstallScheduledOnQuit, updaterStatus } from "./updaterModel";

const FIRST_LOOK_MS = 60_000;
const EVERY_MS = 6 * 60 * 60_000;

async function updateQuietly(): Promise<void> {
  if (updaterInstallScheduledOnQuit() || updaterStatus() === "downloading" || updaterStatus() === "checking") return;
  if (updaterStatus() !== "ready") {
    await checkAppUpdateAction({ quiet: true });
    if (!autoInstallUpdates() || !availableAppUpdate()?.canInstall || !(await downloadAppUpdateAction())) return;
  }
  if (autoInstallUpdates()) await applyAppUpdateAction("on-quit");
}

export function startAutoUpdates(): void {
  effect(() => {
    if (!autoInstallUpdates()) return;
    const first = setTimeout(() => void updateQuietly(), FIRST_LOOK_MS);
    const every = setInterval(() => void updateQuietly(), EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  });
}
