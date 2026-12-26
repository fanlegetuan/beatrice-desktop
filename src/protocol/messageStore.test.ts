/** `messageStore.ts` and `persistence.ts`: conversations are read when they are asked for, only what changed is written, and nothing is lost by either. */
import { expect, test } from "nsh/test";
import type { BeatriceStore } from "beatrice-native";
import { firstMessageAt, forgetMessages, hasUserMessage, lastErrorOf, lastTextOf, loadedMessages, messageCount, messagesBySession, readAhead, resetMessages } from "../state/messageStore";
import { hydrateAccount, saveChanges } from "../state/persistence";
import type { SoloMessage, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";

const OWNER = "https://cp.messages.test::me";
const PLACES = [{ id: "w", name: "w", kind: "awb", rootUri: "awb://w", updatedAt: 1 }] as SoloWorkspaceItem[];

interface Row {
  id: string;
  session_id: string;
  role: string;
  content: string;
  created_at: number;
  meta_json: string;
  seq: number;
}
type Saved = { session: Record<string, unknown> & { id: string }; messages: Row[]; replace_messages: boolean; remove_ids: string[] };

/** As `store.rs` does it. */
class Database {
  sessions = new Map<string, Saved["session"]>();
  rows = new Map<string, Row>();
  writes: Saved[] = [];
  broken = false;
  reads = 0;
  of(id: string): Row[] {
    return [...this.rows.values()].filter((row) => row.session_id === id).sort((a, b) => Number(b.seq > 0) - Number(a.seq > 0) || a.seq - b.seq || a.created_at - b.created_at);
  }
  store = {
    saveSessionBatchJson: (json: string) => {
      const saved = JSON.parse(json) as Saved;
      this.writes.push(saved);
      this.sessions.set(saved.session.id, saved.session);
      if (saved.replace_messages) for (const row of this.of(saved.session.id)) this.rows.delete(row.id);
      for (const id of saved.remove_ids) if (this.rows.get(id)?.session_id === saved.session.id) this.rows.delete(id);
      for (const row of saved.messages) this.rows.set(row.id, row);
    },
    listMessagesWithMetaForOwnerJson: (_owner: string, id: string) => {
      this.reads += 1;
      if (this.broken) throw new Error("database is locked");
      return JSON.stringify(this.of(id));
    },
    ownerOutlineAsync: () =>
      Promise.resolve(
        JSON.stringify({
          sessions: [...this.sessions.values()],
          outline: [...this.sessions.keys()].flatMap((id) => {
            const rows = this.of(id);
            const last = JSON.parse(rows.at(-1)?.meta_json ?? "{}") as { errorRecord?: unknown };
            return rows.length === 0
              ? []
              : [{ session_id: id, count: rows.length, users: rows.filter((row) => row.role === "user").length, first_at: rows[0]!.created_at, snippet: rows.findLast((row) => row.content.trim())?.content ?? "", last_error: last.errorRecord ? JSON.stringify(last.errorRecord) : null }];
          }),
        }),
      ),
  } as unknown as BeatriceStore;
}

const session = (id: string): SoloSessionItem => ({ id, workspaceId: "w", title: id, engine: "claude-code", model: "m", permissionMode: "default", pinned: false, updatedAt: 1 });
const message = (sessionId: string, n: number, more: Partial<SoloMessage> = {}): SoloMessage => ({ id: `${sessionId}-${n}`, sessionId, role: n % 2 ? "user" : "assistant", content: `text ${n}`, createdAt: n, ...more });
const ids = (id: string): string[] => (messagesBySession()[id] ?? []).map((one) => one.id);

async function start(db: Database): Promise<SoloSessionItem[]> {
  const found = await hydrateAccount(OWNER, db.store, PLACES);
  resetMessages(found?.messagesBySession);
  found?.shelve?.();
  return found?.sessions ?? [];
}

async function filled(): Promise<{ db: Database; sessions: SoloSessionItem[] }> {
  const db = new Database();
  resetMessages({ a: [message("a", 1), message("a", 2), message("a", 3, { errorRecord: { reason: "quota", message: "x" } as unknown as SoloMessage["errorRecord"] })], b: [message("b", 1), message("b", 2)], c: [] });
  expect(saveChanges(OWNER, db.store, ["a", "b", "c"].map(session), null)).toEqual([]);
  const sessions = await start(db);
  db.writes = [];
  return { db, sessions };
}

test("what a list shows needs no conversation to be read; one is read once, when somebody asks for it", async () => {
  const { db, sessions } = await filled();
  expect(sessions.map(({ id }) => id).sort()).toEqual(["a", "b", "c"]);
  expect([messageCount("a"), messageCount("b"), messageCount("c")]).toEqual([3, 2, 0]);
  expect([hasUserMessage("a"), hasUserMessage("c"), firstMessageAt("b"), lastTextOf("b")]).toEqual([true, false, 1, "text 2"]);
  expect(lastErrorOf("a")?.reason).toBe("quota");
  expect(loadedMessages("a")).toBe(undefined);
  expect(Object.keys({ ...messagesBySession() })).toEqual(["c"]);
  expect(db.reads).toBe(0);
  expect(ids("a")).toEqual(["a-1", "a-2", "a-3"]);
  expect(messagesBySession().a).toBe(messagesBySession().a);
  expect(db.reads).toBe(1);
  await readAhead(["a", "b", "c"]);
  expect(db.reads).toBe(2);
  resetMessages();
});

test("only what changed is written, and a task that was not opened keeps its messages when it is renamed", async () => {
  const { db, sessions } = await filled();
  const renamed = sessions.map((one) => ({ ...one, title: `${one.title}!` }));
  saveChanges(OWNER, db.store, renamed, null);
  expect(db.writes.every((saved) => saved.messages.length === 0 && !saved.remove_ids.length)).toBe(true);
  expect(db.reads).toBe(0);
  db.writes = [];
  // One changed, one taken out, one new.
  messagesBySession.set({ ...messagesBySession(), a: [message("a", 1), { ...messagesBySession().a![2]!, content: "changed" }, message("a", 4)] });
  saveChanges(OWNER, db.store, renamed, new Set(["a"]));
  expect(db.writes).toHaveLength(1);
  expect(db.writes[0]!.remove_ids).toEqual(["a-2"]);
  saveChanges(OWNER, db.store, renamed, new Set(["a"]));
  expect(db.writes[1]!.messages).toEqual([]);
  await start(db);
  expect(ids("a")).toEqual(["a-1", "a-3", "a-4"]);
  expect(messagesBySession().a![1]!.content).toBe("changed");
  expect(ids("b")).toEqual(["b-1", "b-2"]);
  resetMessages();
});

test("a conversation that could not be read is never saved as empty; what is new comes behind it", async () => {
  const { db, sessions } = await filled();
  db.broken = true;
  expect(ids("b")).toEqual([]);
  messagesBySession.set({ ...messagesBySession(), b: [...(messagesBySession().b ?? []), message("b", 9)] });
  saveChanges(OWNER, db.store, sessions, null);
  db.broken = false;
  await start(db);
  expect(ids("b")).toEqual(["b-1", "b-2", "b-9"]);
  resetMessages();
});

test("what could not be written is told, and written the next time", async () => {
  const { db, sessions } = await filled();
  messagesBySession.set({ ...messagesBySession(), b: [...messagesBySession().b!, message("b", 3)] });
  const { saveSessionBatchJson } = db.store;
  db.store.saveSessionBatchJson = () => {
    throw new Error("disk full");
  };
  expect(saveChanges(OWNER, db.store, sessions, new Set(["b"]))).toEqual(["b"]);
  db.store.saveSessionBatchJson = saveSessionBatchJson;
  expect(saveChanges(OWNER, db.store, sessions, new Set(["b"]))).toEqual([]);
  forgetMessages(["a"]);
  expect(messageCount("a")).toBe(0);
  await start(db);
  expect(ids("b")).toEqual(["b-1", "b-2", "b-3"]);
  resetMessages();
});

test("rows an earlier version has left behind do not come back", async () => {
  const { db } = await filled();
  const meta = JSON.parse(String(db.sessions.get("a")!.meta_json)) as Record<string, unknown>;
  db.sessions.get("a")!.meta_json = JSON.stringify({ ...meta, messageIds: ["a-1", "a-3"] });
  const sessions = await start(db);
  // Not read yet: what counts stays written down.
  saveChanges(OWNER, db.store, sessions, null);
  expect(String(db.sessions.get("a")!.meta_json)).toContain('"messageIds":["a-1","a-3"]');
  expect(ids("a")).toEqual(["a-1", "a-3"]);
  saveChanges(OWNER, db.store, sessions, null);
  expect(db.of("a").map((row) => row.id)).toEqual(["a-1", "a-3"]);
  resetMessages();
});
