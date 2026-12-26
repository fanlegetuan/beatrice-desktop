/**
 * INPUT:  Account lifecycle epoch bumps (`bumpAuthEpoch`), live auth/space context reader
 *         registered by `src/state/app/coreSignals.ts`, and `accountNamespace` from `persistence.ts`.
 * OUTPUT: Zero-cycle ownership guards (`getAuthEpoch`, `bumpAuthEpoch`, `isAuthEpochCurrent`,
 *         `captureAccountOwnership`, `isAccountOwnershipCurrent`, `isTargetSpaceCurrent`)
 *         shared by all domain stores (`teamSpaceSettingsStore`, `spaceSettingsP1Store`,
 *         `orgSpaceP2Store`, `soloSessionHistory`) and UI components.
 * POS:    Leaf auth-epoch & request-ownership guard module (`src/state/`). Strictly zero upward
 *         imports into `src/state/app/*` or `src/features/*` to preserve an acyclic DAG.
 */
import { signal } from "nsh";
import { invalidateInflightRefresh } from "../transport/controlPlane";
import type { AwbSessionCredentials, ConnectionMode } from "../transport/types";
import { accountNamespace } from "./persistence";

export interface LiveAuthContextReader {
  getCredentials: () => AwbSessionCredentials | null;
  getConnectionMode: () => ConnectionMode;
  getActiveSpaceId: () => string;
  getSettingsSpaceId: () => string | null;
  getSettingsOpen: () => boolean;
}

export interface AccountOwnershipSnapshot {
  readonly epoch: number;
  readonly owner: string;
  readonly hadLiveCreds: boolean;
  readonly initialMode: ConnectionMode;
  readonly initialActiveSpaceId: string;
}

export type ExpectedSpaceContext = "settings" | "active" | "any";

let authEpoch = 0;
let contextReader: LiveAuthContextReader | null = null;
/** Reactive signal mirror of `authEpoch` so UI components can clear drafts & popovers on account switch/logout. */
export const authEpochVersion = signal(0);

export function registerAuthContextReader(reader: LiveAuthContextReader): void {
  contextReader = reader;
}

export function getAuthEpoch(): number {
  return authEpoch;
}

export function bumpAuthEpoch(): number {
  authEpoch += 1;
  authEpochVersion.set(authEpoch);
  invalidateInflightRefresh();
  return authEpoch;
}

export function isAuthEpochCurrent(epoch: number): boolean {
  return epoch === authEpoch;
}

/** Captures the current auth epoch + canonical account namespace before an async operation. */
export function captureAccountOwnership(creds: AwbSessionCredentials): AccountOwnershipSnapshot {
  const live = contextReader?.getCredentials() ?? null;
  const mode = contextReader?.getConnectionMode() ?? "real";
  const initialActiveSpaceId = contextReader?.getActiveSpaceId() ?? "";
  return {
    epoch: authEpoch,
    owner: accountNamespace(creds),
    hadLiveCreds: Boolean(live),
    initialMode: mode,
    initialActiveSpaceId,
  };
}

/**
 * Verifies an async operation still belongs to the active account session:
 * - Rejects whenever `authEpoch` advanced (covers sign-out, account switch, and A -> B -> A).
 * - Rejects whenever live credentials disappeared (logout) or switched to a different account.
 * - Rejects whenever a real-mode request outlived a switch into demo mode.
 */
export function isAccountOwnershipCurrent(snapshot: AccountOwnershipSnapshot): boolean {
  if (!isAuthEpochCurrent(snapshot.epoch)) return false;
  if (!contextReader) return true;
  const liveCreds = contextReader.getCredentials();
  if (snapshot.hadLiveCreds) {
    if (!liveCreds) return false;
    if (accountNamespace(liveCreds) !== snapshot.owner) return false;
    if (snapshot.initialMode === "real" && contextReader.getConnectionMode() !== "real") {
      return false;
    }
    return true;
  }
  // Isolated unit tests may call store actions without populating global `credentials()`;
  // still reject if a different account signed in while the request was in flight.
  if (liveCreds !== null && accountNamespace(liveCreds) !== snapshot.owner) {
    return false;
  }
  return true;
}

/**
 * Verifies a space-scoped async response still targets the live UI space context.
 * - `"settings"`: SettingsView must remain open with `settingsSpaceId() === spaceId`.
 * - `"active"`: active space must still be `spaceId` and must not clobber a different space open in Settings.
 * - `"any"`: if either Settings or active space is pointing to a different space, reject.
 */
export function isTargetSpaceCurrent(
  spaceId: string,
  expected: ExpectedSpaceContext = "any",
  ownership?: AccountOwnershipSnapshot,
): boolean {
  if (!spaceId) return false;
  if (!contextReader) return true;
  const open = contextReader.getSettingsOpen();
  const settingsSp = contextReader.getSettingsSpaceId();
  const activeSp = contextReader.getActiveSpaceId();

  if (expected === "settings") {
    return open && settingsSp === spaceId;
  }
  if (expected === "active") {
    if (open && settingsSp && settingsSp !== spaceId) return false;
    if (activeSp && activeSp !== spaceId) return false;
    return true;
  }
  // expected === "any":
  // When Team Space Settings is open on a specific space, that space is the foreground target
  // (even if the background workspace `activeSpaceId` points at another space).
  if (open && settingsSp) {
    return settingsSp === spaceId;
  }
  // In an active authenticated session, require `activeSpaceId` (when set) to still match.
  if (!ownership || ownership.hadLiveCreds) {
    if (activeSp && activeSp !== spaceId) return false;
    return true;
  }
  // Isolated unit tests without global `credentials()` may carry a leftover `activeSpaceId`
  // from an earlier assertion; still reject if `activeSpaceId` changed while in-flight.
  if (activeSp && activeSp !== spaceId && activeSp !== ownership.initialActiveSpaceId) {
    return false;
  }
  return true;
}
