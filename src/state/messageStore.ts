/**
 * [INPUT]:  The messages of the conversations that are in use, and an outline of all others (`shelveMessages`) with a way to read them.
 * [OUTPUT]: `messagesBySession`: all of them, by conversation. One that was not in use yet is read from the database when somebody asks for
 *           it, so nobody has to know. Going through the map (`{ ...map }`, `Object.keys`) only meets those that were changed since the
 *           start: for all conversations ask `messageCount`, `loadedMessages`, `hasUserMessage`, `firstMessageAt`, `lastTextOf`,
 *           `lastErrorOf`, which read nothing. `messageChanges` and `noteSaved`: what differs from the database.
 * [POS]:    `src/state/`, a leaf under `app/coreSignals.ts` and `persistence.ts`.
 *
 * One that could not be read looks empty, but is never saved as empty: `messageChanges` then only adds.
 */
import { signal, untracked, type Signal } from "nsh";
import { reportSilentError } from "../utils/diagnostics";
import type { SoloMessage } from "../transport/types";

/** What the database says of the messages of a conversation without reading them. */
export interface MessageOutline {
  count: number;
  users: number;
  firstAt: number | null;
  /** How the last one that says something begins. */
  snippet: string;
  lastError: SoloMessage["errorRecord"] | null;
  /** The ids that count, of a conversation an earlier version has saved. */
  order?: readonly string[];
}

/** A message as it is in the database. */
export interface SavedMessage {
  message: SoloMessage;
  seq: number;
}

/** Throws when they cannot be read. `saved` may have more than `messages`: those an earlier version has left behind. */
export type MessageReader = (sessionId: string, outline: MessageOutline) => { messages: SoloMessage[]; saved: SavedMessage[] };

type MessageMap = Record<string, SoloMessage[]>;

/** Those that were set in this run. */
const own = signal<MessageMap>({});
/** Of which the database knows and nobody has asked for yet, or that are in `read`. */
const shelf = new Map<string, MessageOutline>();
const read = new Map<string, SoloMessage[]>();
const saved = new Map<string, readonly SavedMessage[]>();
const unreadable = new Set<string>();
let reader: MessageReader | null = null;
/** Only for lists that show what was read ahead (`readAhead`): reading itself changes nothing. */
const readings = signal(0);

function take(sessionId: string): SoloMessage[] | undefined {
  const known = read.get(sessionId);
  if (known) return known;
  const outline = shelf.get(sessionId);
  if (!outline || !reader) return undefined;
  try {
    const found = reader(sessionId, outline);
    read.set(sessionId, found.messages);
    saved.set(sessionId, found.saved);
    unreadable.delete(sessionId);
    return found.messages;
  } catch (err) {
    unreadable.add(sessionId);
    reportSilentError("state.messageStore.read", err);
    return undefined;
  }
}

/** `map` with the others behind it. */
const withShelf = (map: MessageMap): MessageMap =>
  shelf.size === 0
    ? map
    : new Proxy(map, {
        get: (target, key) => (typeof key === "string" && !Object.hasOwn(target, key) ? (take(key) ?? Reflect.get(target, key)) : Reflect.get(target, key)),
        has: (target, key) => Reflect.has(target, key) || (typeof key === "string" && shelf.has(key)),
      });

function set(next: MessageMap): void {
  own.set(next);
}

export const messagesBySession: Signal<MessageMap> = Object.assign(() => withShelf(own()), {
  set,
  update: (change: (map: MessageMap) => MessageMap) => set(change(withShelf(untracked(own)))),
});

/** What the database has of an account. */
export function shelveMessages(outlines: ReadonlyMap<string, MessageOutline>, from: MessageReader): void {
  reader = from;
  const now = untracked(own);
  for (const [sessionId, outline] of outlines) if (!Object.hasOwn(now, sessionId) && !read.has(sessionId)) shelf.set(sessionId, outline);
}

/** Those of conversations that are gone, also from the database. */
export function forgetMessages(sessionIds: readonly string[]): void {
  const next = { ...untracked(own) };
  for (const id of sessionIds) {
    delete next[id];
    for (const place of [shelf, read, saved]) place.delete(id);
    unreadable.delete(id);
  }
  set(next);
}

/** Of another account nothing stays. */
export function resetMessages(next: MessageMap = {}): void {
  shelf.clear();
  read.clear();
  saved.clear();
  unreadable.clear();
  reader = null;
  set(next);
}

// ---------------------------------------------------------------------------
// About conversations, without reading them
// ---------------------------------------------------------------------------

/** Those that are here; `undefined` when they have to be read first. */
export function loadedMessages(sessionId: string): SoloMessage[] | undefined {
  void readings();
  const map = own();
  return Object.hasOwn(map, sessionId) ? map[sessionId] : read.get(sessionId);
}

const about = <T>(sessionId: string, of: (messages: readonly SoloMessage[]) => T, from: (outline: MessageOutline) => T, none: T): T => {
  const here = loadedMessages(sessionId);
  if (here) return of(here);
  const outline = shelf.get(sessionId);
  return outline ? from(outline) : none;
};

export const messageCount = (sessionId: string): number => about(sessionId, (messages) => messages.length, (outline) => outline.count, 0);

export const hasUserMessage = (sessionId: string): boolean => about(sessionId, (messages) => messages.some((message) => message.role === "user"), (outline) => outline.users > 0, false);

export const firstMessageAt = (sessionId: string): number | undefined => about(sessionId, (messages) => messages[0]?.createdAt, (outline) => outline.firstAt ?? undefined, undefined);

/** How the last message that says something begins. */
export const lastTextOf = (sessionId: string): string => about(sessionId, (messages) => messages.findLast((message) => message.content?.trim())?.content ?? "", (outline) => outline.snippet, "");

export const lastErrorOf = (sessionId: string): SoloMessage["errorRecord"] | null => about(sessionId, (messages) => messages.at(-1)?.errorRecord ?? null, (outline) => outline.lastError, null);

/** Reads them now, one after the other with room for the interface in between; `loadedMessages` changes with each. `goOn` ends it early. */
export async function readAhead(sessionIds: readonly string[], goOn: () => boolean = () => true): Promise<void> {
  for (const id of sessionIds) {
    if (!goOn()) return;
    if (untracked(() => loadedMessages(id)) || !shelf.has(id)) continue;
    if (take(id)) readings.update((count) => count + 1);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

// ---------------------------------------------------------------------------
// What is to be saved
// ---------------------------------------------------------------------------

export interface MessageChanges {
  /** They take the place of all that are there. */
  replace: boolean;
  changed: SavedMessage[];
  removed: string[];
}

/** `null`: they are as they were saved, or nobody has asked for them. */
export function messageChanges(sessionId: string): MessageChanges | null {
  const now = untracked(() => loadedMessages(sessionId));
  if (!now) return null;
  const before = saved.get(sessionId);
  // Whatever is there and could not be read stays; the new ones come behind it.
  if (!before && unreadable.has(sessionId)) return { replace: false, changed: now.map((message) => ({ message, seq: 0 })), removed: [] };
  if (!before) return { replace: true, changed: now.map((message, index) => ({ message, seq: index + 1 })), removed: [] };
  let same = 0;
  while (same < now.length && same < before.length && before[same]!.message === now[same] && before[same]!.seq === same + 1) same += 1;
  if (same === now.length && same === before.length) return null;
  const old = new Map(before.slice(same).map((one) => [one.message.id, one]));
  const changed: SavedMessage[] = [];
  for (let index = same; index < now.length; index += 1) {
    const message = now[index]!;
    const was = old.get(message.id);
    old.delete(message.id);
    if (was?.message !== message || was.seq !== index + 1) changed.push({ message, seq: index + 1 });
  }
  return { replace: false, changed, removed: [...old.keys()] };
}

/** The database now has `messages`. */
export function noteSaved(sessionId: string, messages: readonly SoloMessage[]): void {
  if (unreadable.has(sessionId)) return;
  saved.set(sessionId, messages.map((message, index) => ({ message, seq: index + 1 })));
}

/** Of a conversation an earlier version has saved, as long as it was not read: which ids count. */
export const savedOrder = (sessionId: string): readonly string[] | undefined => (untracked(() => loadedMessages(sessionId)) ? undefined : shelf.get(sessionId)?.order);
