/**
 * [INPUT]:  The conversations kept on this computer, the database they are in and the profile of the agents' browser.
 * [OUTPUT]: `storageUse` with `measureStorage`; `messagesToClean`, `cleanMessages`; `clearBrowserData`.
 * [POS]:    `src/state/`, for the "about" page of the settings. Upstream: `localDb/dbSlimmingMaintenance.ts`, which restarts
 *           the app to do it.
 */
import { signal } from "nsh";
import { HostTools, LocalData } from "beatrice-native";
import { AGENT_BROWSER_PROFILE, agentBrowser } from "../agent/browser/agentBrowser";
import type { SoloSessionItem } from "../transport/types";
import { isTaskOpen } from "./openTask";
import { activeStreamingSessionIds, getNativeStore, messagesBySession, realPersister, sessions } from "./app/coreSignals";
import { forgetMessages, loadedMessages, messageCount } from "./messageStore";
import { getActivePersistenceOwner, savesChanges } from "./persistence";
import { reportSilentError } from "../utils/diagnostics";

/** `null` while it is not known, and where there is no such thing. */
export const storageUse = signal<{ database: number | null; browser: number | null }>({ database: null, browser: null });

/** Upstream's choices. */
export const CLEAN_AGES = [7, 30, 90, 180] as const;
export type CleanAge = (typeof CLEAN_AGES)[number];

export async function measureStorage(): Promise<void> {
  const [database, browser] = await Promise.all([
    LocalData.databaseBytes().catch((err) => {
      reportSilentError("storage.databaseBytes", err);
      return null;
    }),
    LocalData.profileBytes(AGENT_BROWSER_PROFILE).catch((err) => {
      reportSilentError("storage.browserProfileBytes", err);
      return null;
    }),
  ]);
  storageUse.set({ database, browser });
}

export interface MessagesToClean {
  sessionIds: string[];
  messages: number;
  /** About as many as they take. */
  bytes: number;
}

/** How much the messages of each conversation take, of those that are not in memory. */
export async function storedSizes(): Promise<ReadonlyMap<string, number>> {
  const [owner, store] = [getActivePersistenceOwner(), getNativeStore()];
  if (!owner || !savesChanges(store)) return new Map();
  return new Map(Object.entries(JSON.parse(await store.messageBytesAsync(owner)) as Record<string, number>));
}

/** The messages of tasks in the archive that nobody touched for so long. */
export function messagesToClean(days: number, now = Date.now(), sizes: ReadonlyMap<string, number> = new Map()): MessagesToClean {
  const old = (session: SoloSessionItem) =>
    session.archived && session.updatedAt <= now - days * 86_400_000 && !isTaskOpen(session.id) && !activeStreamingSessionIds()[session.id];
  const found = sessions().filter((session) => old(session) && messageCount(session.id) > 0);
  const sizeOf = (id: string): number => loadedMessages(id)?.reduce((sum, message) => sum + JSON.stringify(message).length, 0) ?? sizes.get(id) ?? 0;
  return {
    sessionIds: found.map((session) => session.id),
    messages: found.reduce((sum, session) => sum + messageCount(session.id), 0),
    bytes: found.reduce((sum, session) => sum + sizeOf(session.id), 0),
  };
}

const COPIED = "store.copyBeforeOutline";

/** Once, before this version writes for the first time: a copy of the database as the one before has left it. */
export async function copyDatabaseOnce(): Promise<void> {
  const store = getNativeStore();
  if (!savesChanges(store) || store.getPreference(COPIED)) return;
  store.setPreference(COPIED, await LocalData.backup());
}

export interface CleanResult {
  messages: number;
  /** By how much the database got smaller. */
  freed: number;
  /** False when the room could not be given back at once. */
  compacted: boolean;
  backup: string | null;
}

/** With `backup` nothing is deleted unless a copy from before could be made. */
export async function cleanMessages(sessionIds: readonly string[], backup: boolean): Promise<CleanResult> {
  const owner = getActivePersistenceOwner();
  if (!owner) throw new Error("nobody is signed in");
  realPersister.flush();
  const before = await LocalData.databaseBytes();
  const copy = backup ? await LocalData.backup() : null;
  if (getActivePersistenceOwner() !== owner) throw new Error("the account changed");

  // One that was taken up again meanwhile stays.
  const ids = sessionIds.filter((id) => messageCount(id) > 0 && sessions().find((item) => item.id === id)?.archived && !activeStreamingSessionIds()[id]);
  if (!ids.length) return { messages: 0, freed: 0, compacted: true, backup: copy };
  // They only go from memory once they are gone from the database: nothing has to be put back when that fails.
  const done = JSON.parse(await LocalData.clean(owner, ids)) as { messages: number; bytes: number; compacted: boolean };
  if (getActivePersistenceOwner() === owner) {
    forgetMessages(ids);
    messagesBySession.set({ ...messagesBySession(), ...Object.fromEntries(ids.map((id) => [id, []])) });
    for (const id of ids) realPersister.schedule(id);
    realPersister.flush();
  }
  return { messages: done.messages, freed: Math.max(0, before - done.bytes), compacted: done.compacted, backup: copy };
}

/** The folder a file is in. */
export function showFolderOf(file: string): void {
  HostTools.openFolder(file.replace(/[\\/][^\\/]+$/, ""));
}

/** Signs the agents out everywhere. Their browser is closed for it. */
export async function clearBrowserData(): Promise<void> {
  await agentBrowser.stop();
  // Windows lets nobody delete the files of a program that is still about to end.
  for (let left = 10; ; left -= 1) {
    try {
      await LocalData.removeProfile(AGENT_BROWSER_PROFILE);
      break;
    } catch (err) {
      if (left === 0) throw err;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  await measureStorage();
}
