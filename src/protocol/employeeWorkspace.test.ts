/**
 * [INPUT]:  The workspace and the history of a digital employee, without an interface, and a server that answers.
 * [OUTPUT]: Which folder is shown and how it is named; that files are read and written with the employee's ticket, that the
 *           ticket is renewed, that nothing is overwritten unasked; the pages of the history and its comparison of texts.
 * [POS]:    `src/protocol/`; runs with Node too.
 */
import { expect, test } from "nsh/test";
import { FolderFiles } from "../features/team/employees/folderFiles";
import { EmployeeWorkspace, entryDetail, entryTitle, firstSelection, type WorkspaceEntry } from "../features/team/employees/employeeWorkspace";
import { relativeTime } from "../features/team/relativeTime";
import { linkedPath } from "../features/right-sidebar/files/fileTreeModel";
import { computeSkillLineDiff } from "../features/team/skillTreeModel";
import { connectionMode, credentials } from "../state/app/coreSignals";
import { employeeRevisionsById, loadEmployeeRevisions, openEmployee, openRunWorkspace, requestedEmployeeTab, requestedWorkspaceRun, resetEmployeePages } from "../state/employeePageStore";
import { resetFilesTreeStore, treeOf } from "../state/filesTreeStore";
import type { AwbSessionCredentials } from "../transport/types";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test",
  nodeUrl: "https://mine.test",
  nodeId: "n-1",
  userId: "u-1",
  username: "me",
  displayName: "Me",
  nodeAccessToken: "mine",
  nodeExpiresAt: Date.now() + 3_600_000,
};

const entry = (name: string, more: Partial<WorkspaceEntry> = {}): WorkspaceEntry => ({
  name, kind: "other", title: null, identifier: null, running: false, last_run_at: null, cleanup_at: null, ssh: null, scratch: true, ...more,
});

interface Call {
  url: string;
  token: string;
  method: string;
  params: Record<string, unknown>;
}

/** Answers the calls of `run`; a node call is named by its method, one to the control plane by its path. */
async function withServer(answer: (call: Call) => unknown, run: (calls: Call[]) => Promise<void>): Promise<void> {
  const calls: Call[] = [];
  const real = globalThis.fetch;
  const before = { mode: connectionMode(), creds: credentials() };
  connectionMode.set("real");
  credentials.set(CREDS);
  globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(init.body) as { method?: string; params?: Record<string, unknown> }) : {};
    const call = { url, token: String(init?.headers?.Authorization ?? "").replace("Bearer ", ""), method: body.method ?? new URL(url).pathname, params: body.params ?? (body as Record<string, unknown>) };
    calls.push(call);
    const said = answer(call);
    if (said instanceof Response) return said;
    return new Response(JSON.stringify(body.method ? { result: said } : said), { status: 200 });
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = real;
    connectionMode.set(before.mode);
    credentials.set(before.creds);
    resetFilesTreeStore();
    resetEmployeePages();
  }
}

test("a folder is named by what is done in it, and what is worked on comes first", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  expect(entryTitle(entry("w1", { kind: "issue", identifier: "ENG-7", title: "Fix it" }))).toBe("ENG-7 Fix it");
  expect(entryTitle(entry("w1", { kind: "goal", title: "Ship" }))).toBe("目标：Ship");
  expect(entryDetail(entry("p", { kind: "project", ssh: { host: "box", dir: "/srv/app" } }), now).text).toBe("box:/srv/app");
  expect(entryDetail(entry("t", { kind: "issue", last_run_at: "2026-12-23T09:00:00Z" }), now).text).toBe("空闲 · 3小时前跑过");
  expect(entryDetail(entry("t", { kind: "issue", cleanup_at: "2026-12-23T14:00:00Z" }), now)).toEqual({ text: "已关闭 · 约2小时后清理", warn: true });
  expect(entryDetail(entry("t", { kind: "issue", cleanup_at: "2026-12-23T11:00:00Z" }), now).text).toBe("已关闭 · 即将清理");
  expect(relativeTime("2026-12-20T12:00:00Z", now)).toBe("3天前");

  const hosts = [{ id: "box", user: "me", host: "10.0.0.5" }];
  expect(firstSelection({ workspaces: [entry("a", { kind: "project" }), entry("b", { running: true })], ssh_hosts: hosts })).toBe("b");
  expect(firstSelection({ workspaces: [entry("a"), entry("t", { kind: "goal" })], ssh_hosts: hosts })).toBe("host:box");
  expect(firstSelection({ workspaces: [entry("a"), entry("t", { kind: "goal" })], ssh_hosts: [] })).toBe("t");
  expect(firstSelection({ workspaces: [], ssh_hosts: [] })).toBe(null);
});

test("an SSH project shows its own machine, a run its folder on the server, a host its home", async () => {
  await withServer(
    ({ method }) =>
      method.endsWith("/workspace-access")
        ? {
            node: { id: "n", url: "https://theirs.test" },
            token: "ticket",
            workspaces: [entry("p", { kind: "project", title: "App", ssh: { host: "box", dir: "/srv/app" } }), entry("t", { kind: "issue", title: "Fix" })],
            ssh_hosts: [{ id: "box", user: "me", host: "10.0.0.5" }],
            focus: { workspace: "t", path: "repo" },
          }
        : method === "ssh_fs_list" ? { path: "/home/me", entries: [] } : {},
    async (calls) => {
      const work = new EmployeeWorkspace("e-1");
      await work.open("run-1");
      expect(calls[0]?.params).toEqual({ run_id: "run-1" });
      expect([work.selected(), work.reveal(), work.folder()?.rootUri]).toEqual(["t", "repo", "awb://t"]);

      work.select("p");
      expect(work.reveal()).toBe("");
      expect(work.folder()?.rootUri).toBe("ssh://box/srv/app");
      expect(work.place()).toEqual({ ssh: { host: "box", dir: "/srv/app" } });
      work.side.set("scratch");
      expect(work.folder()?.rootUri).toBe("awb://p");

      work.select("host:box");
      expect(work.folder()).toBe(null);
      await new Promise((resolve) => setTimeout(resolve, 20));
      const asked = calls.find((call) => call.method === "ssh_fs_list");
      expect([asked?.url.startsWith("https://theirs.test"), asked?.token, asked?.params.path]).toEqual([true, "ticket", "~"]);
      expect(work.folder()?.rootUri).toBe("ssh://box/home/me");

      // Where this user was goes into the history of the employee.
      work.record("terminal", work.place()!);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const noted = calls[calls.length - 1];
      expect([noted?.method, noted?.params, noted?.token]).toEqual(["/team/v1/employees/e-1/workspace-events", { action: "terminal", ssh: { host: "box", dir: "/home/me" } }, "mine"]);
    },
  );
});

test("files are read and saved as the employee; an old ticket is renewed; nothing is overwritten unasked", async () => {
  const disk: Record<string, string> = { "src/a.ts": "one\n" };
  let ticket = "first";
  await withServer(
    ({ method, params, token }) => {
      if (method.endsWith("/workspace-access")) {
        ticket = ticket === "first" ? "second" : "third";
        return { node: { id: "n", url: "https://theirs.test" }, token: ticket, workspaces: [entry("t", { kind: "issue", title: "Fix" })], ssh_hosts: [], focus: null };
      }
      if (token !== ticket) return new Response(JSON.stringify({ error: "expired", code: "auth_expired" }), { status: 401 });
      const path = String(params.path ?? "");
      if (method === "fs_list") {
        const inside = Object.keys(disk).filter((file) => (path ? file.startsWith(`${path}/`) : true)).map((file) => file.slice(path ? path.length + 1 : 0));
        const names = [...new Set(inside.map((file) => file.split("/")[0]))];
        return { entries: names.map((name) => ({ name, type: inside.includes(name) ? "file" : "dir", size: 1 })) };
      }
      if (method === "fs_read") return { path, content: disk[path], size: disk[path]!.length };
      if (method === "fs_write") disk[path] = String(params.content);
      if (method === "fs_rename") {
        disk[String(params.to_path)] = disk[String(params.from_path)]!;
        delete disk[String(params.from_path)];
      }
      return {};
    },
    async (calls) => {
      const work = new EmployeeWorkspace("e-1");
      await work.open();
      // The server forgets the ticket: the next call asks for a new one and goes on.
      ticket = "third";
      const files = new FolderFiles(work.folder()!);
      await files.open("src/a.ts");
      expect(files.problem()).toBe(null);
      expect(files.editor().draft).toBe("one\n");
      expect(files.dir()).toBe("src");
      expect(treeOf(files.folder).expanded).toEqual(["src"]);
      expect(calls.filter((call) => call.token === "mine").every((call) => call.method.startsWith("/team/"))).toBe(true);

      files.type("one\ntwo\n");
      expect(files.dirty()).toBe(true);
      await files.save();
      expect([disk["src/a.ts"], files.dirty()]).toEqual(["one\ntwo\n", false]);

      // The employee changed the file meanwhile: its work stays until the user decides.
      files.type("mine\n");
      disk["src/a.ts"] = "theirs\n";
      await files.save();
      expect(disk["src/a.ts"]).toBe("theirs\n");
      expect(files.editor().conflict === null).toBe(false);
      files.takeRemote();
      expect([files.editor().draft, files.dirty()]).toEqual(["theirs\n", false]);

      // A new file does not empty one of the same name.
      files.startCreate("file");
      files.typedName.set("a.ts");
      await files.create();
      expect(disk["src/a.ts"]).toBe("theirs\n");
      files.typedName.set("b.ts");
      await files.create();
      expect([disk["src/b.ts"], files.path(), files.creating()]).toEqual(["", "src/b.ts", null]);

      files.startRename("src/b.ts");
      files.typedName.set("src/c.ts");
      await files.rename();
      expect([files.path(), "src/b.ts" in disk, disk["src/c.ts"]]).toEqual(["src/c.ts", false, ""]);

      // Changes that are not saved are there again after the page was left.
      files.type("draft");
      files.close();
      const again = new FolderFiles(work.folder()!);
      await again.open("src/c.ts");
      expect([again.editor().draft, again.dirty()]).toEqual(["draft", true]);
      again.forget();
      await again.open("src/c.ts");
      expect(again.dirty()).toBe(false);
      again.close();
    },
  );
});

test("the history is read page by page, and again as far as it was read", async () => {
  const all = Array.from({ length: 120 }, (_, index) => ({ id: `r${index}`, action: "update", field: "name" }));
  await withServer(
    ({ url }) => {
      const before = new URL(url).searchParams.get("before");
      const start = before ? all.findIndex((row) => row.id === before) + 1 : 0;
      const revisions = all.slice(start, start + 50);
      const has_more = start + 50 < all.length;
      return { revisions, has_more, next_cursor: has_more ? revisions[revisions.length - 1]!.id : null };
    },
    async (calls) => {
      const session = { mode: "real" as const, creds: CREDS };
      const shown = () => employeeRevisionsById()["e-1"];
      await loadEmployeeRevisions(session, "e-1");
      expect([shown()?.rows.length, shown()?.next]).toEqual([50, "r49"]);
      await loadEmployeeRevisions(session, "e-1", true);
      expect(shown()?.rows.length).toBe(100);
      all.unshift({ id: "new", action: "update", field: "model" });
      await loadEmployeeRevisions(session, "e-1");
      expect([shown()?.rows.length, shown()?.rows[0]?.id, shown()?.next]).toEqual([100, "new", "r98"]);
      await loadEmployeeRevisions(session, "e-1", true);
      expect([shown()?.rows.length, shown()?.next]).toEqual([121, null]);
      const asked = calls.length;
      await loadEmployeeRevisions(session, "e-1", true);
      expect(calls.length).toBe(asked);
    },
  );
});

test("a small change in a long text is shown alone", () => {
  const before = Array.from({ length: 900 }, (_, index) => `line ${index}`);
  const after = before.map((line, index) => (index === 450 ? "changed" : line));
  const lines = computeSkillLineDiff(before.join("\n"), after.join("\n"));
  expect(lines.filter((line) => line.kind !== "same")).toEqual([{ kind: "del", text: "line 450" }, { kind: "add", text: "changed" }]);
  expect(lines.length).toBe(901);
  expect(computeSkillLineDiff("", "a\nb")).toEqual([{ kind: "add", text: "a" }, { kind: "add", text: "b" }]);
  expect(computeSkillLineDiff("a\na", "a")).toEqual([{ kind: "same", text: "a" }, { kind: "del", text: "a" }]);
});

test("a run leads to its folder, and a link in a file to the file it names", () => {
  openRunWorkspace("e-1", "run-1");
  expect([requestedWorkspaceRun(), requestedEmployeeTab()]).toEqual(["run-1", "workspace"]);
  openEmployee("e-2");
  expect(requestedWorkspaceRun()).toBe(null);
  resetEmployeePages();
  expect(linkedPath("../b.md#top", "docs/a")).toBe("docs/b.md");
  expect(linkedPath("/x.md", "docs")).toBe("x.md");
  expect(linkedPath("https://x.test", "docs")).toBe(null);
  expect(linkedPath("#top", "docs")).toBe("");
});
