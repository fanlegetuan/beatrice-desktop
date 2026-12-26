/**
 * [INPUT]: 合成账号、活动空间与可延迟的收件箱响应。
 * [OUTPUT]: 核对归档列表、游标和稍后处理列表的最终归属。
 * [POS]: 放入隔离副本 src/protocol。只测状态层与传输层，不接真实服务。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import { activeSpaceId, credentials, connectionMode } from "../state/app/coreSignals";
import {
  archivedInboxItems, archivedInboxCursor, manageInboxP2Action,
  resetIssuesInboxP2State, snoozedInboxItems,
} from "../state/teamP2/issuesInboxP2Store";

const creds = {
  controlPlaneUrl: "https://cp.example.test", userId: "u-b14", username: "b14",
  displayName: "B14", nodeId: "local", nodeUrl: "https://node.example.test",
  nodeAccessToken: "synthetic", nodeExpiresAt: Date.now() + 3600000,
};
function response(id: string) {
  return new Response(JSON.stringify({
    items: [{ id, issue_id: id + "-issue" }], next_cursor: id + "-cursor", has_more: true,
  }), { status: 200, headers: { "content-type": "application/json" } });
}

for (const scenario of ["archived", "snoozed", "cursor", "refresh"] as const) {
  test("收件箱仅接收当前请求 " + scenario, async () => {
    const originalFetch = globalThis.fetch;
    const initialSpace = activeSpaceId();
    const initialCreds = credentials();
    const initialMode = connectionMode();
    const calls: string[] = [];
    let finish!: (value: Response) => void;
    const delayed = new Promise<Response>(resolve => { finish = resolve; });
    let notify!: () => void;
    const started = new Promise<void>(resolve => { notify = resolve; });
    const currentSpace = scenario === "refresh" ? "A" : "B";
    const kind = scenario === "snoozed" ? "load-snoozed" : "load-archived";
    const read = (spaceId: string, more = false) => manageInboxP2Action("real", creds,
      kind === "load-snoozed" ? { kind, spaceId } :
        { kind, spaceId, ...(more ? { cursor: "A-next" } : {}) });
    const list = () => (kind === "load-snoozed" ? snoozedInboxItems() : archivedInboxItems()).map(i => i.id);
    globalThis.fetch = (async (input: string | URL | { url: string }) => {
      const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      calls.push(u.pathname + u.search);
      if (calls.length === 1) {
        notify();
        return delayed;
      }
      return response("current");
    }) as typeof fetch;
    try {
      resetIssuesInboxP2State();
      credentials.set(creds);
      connectionMode.set("real");
      activeSpaceId.set("A");
      if (scenario === "cursor") {
        archivedInboxItems.set([{id: "A-first"}]);
        archivedInboxCursor.set("A-next");
      }
      const pending = read("A", scenario === "cursor").then(() => "done", () => "cancelled");
      await started;
      if (currentSpace !== "A") {
        activeSpaceId.set(currentSpace);
        archivedInboxItems.set([]);
        archivedInboxCursor.set(null);
        snoozedInboxItems.set([]);
      }
      await read(currentSpace);
      const before = list();
      expect(before).toEqual(["current"]);
      finish(response("stale"));
      const oldRequest = await pending;
      const after = list();
      const cursor = archivedInboxCursor();
      console.log("INBOX14=" + JSON.stringify({scenario,calls,before,after,cursor,oldRequest}));
      expect(after).toEqual(["current"]);
      if (kind === "load-archived") expect(cursor).toBe("current-cursor");
    } finally {
      finish(response("stale"));
      globalThis.fetch = originalFetch;
      resetIssuesInboxP2State();
      activeSpaceId.set(initialSpace);
      credentials.set(initialCreds);
      connectionMode.set(initialMode);
    }
  });
}
