/** The project tree beside the file browser (docs handoff §35): its rows, filter, Git marks, and lazy reading. */
import { expect, test } from "nsh/test";
import {
  ancestorDirs,
  filterFilePaths,
  flattenTree,
  gitMarks,
  groupMatchesByFile,
} from "../features/right-sidebar/files/fileTreeModel";
import { activeWorkspaceId, connectionMode, credentials, workspaces } from "../state/app/coreSignals";
import {
  adoptTreeDir,
  collapseTree,
  projectFilePaths,
  refreshTree,
  resetFilesTreeStore,
  revealInTree,
  toggleTreeDir,
  treeOfWorkFolder,
} from "../state/filesTreeStore";
import type { AwbSessionCredentials, ReviewEvidenceResult, WorkspaceFsEntry } from "../transport/types";

const entry = (path: string, type: WorkspaceFsEntry["type"] = "file"): WorkspaceFsEntry => ({
  path, type, size: 1, name: path.slice(path.lastIndexOf("/") + 1),
});

test("tree rows: folders first, names without regard to case, system files left out", () => {
  const entries = {
    "": [entry("b.ts"), entry("A.md"), entry(".DS_Store"), entry("src", "dir"), entry(".github", "dir")],
    src: [entry("src/index.ts"), entry("src/lib", "dir")],
    "src/lib": [entry("src/lib/deep.ts")],
  };
  const paths = (open: string[], only?: Map<string, "M">) =>
    flattenTree(entries, new Set(open), only).map((row) => `${row.depth}:${row.entry.path}`);
  expect(paths([])).toEqual(["0:.github", "0:src", "0:A.md", "0:b.ts"]);
  expect(paths(["src"])).toEqual(["0:.github", "0:src", "1:src/lib", "1:src/index.ts", "0:A.md", "0:b.ts"]);
  // Changed files only, with the folders that lead to them.
  expect(paths(["src", "src/lib"], new Map([["src/lib/deep.ts", "M"]]))).toEqual(["0:src", "1:src/lib", "2:src/lib/deep.ts"]);
  expect(ancestorDirs("a/b/c.ts")).toEqual(["a", "a/b"]);
});

test("filter puts hits in the name before hits in the folder; marks and matches are grouped per file", () => {
  expect(filterFilePaths("team", ["src/team/a.ts", "docs/x.md", "src/Team.tsx"])).toEqual(["src/Team.tsx", "src/team/a.ts"]);
  expect(filterFilePaths("  ", ["a"])).toEqual([]);
  const marks = gitMarks({
    isGitRepo: true, dirty: true, branch: "main", stagedDiff: "", unstagedDiff: "",
    stagedFiles: ["new.ts"], unstagedFiles: ["old.ts"], untrackedFiles: ["note.md"],
    stagedDiffEntries: [{ path: "new.ts", status: "added" }],
  } as unknown as ReviewEvidenceResult);
  expect([...marks]).toEqual([["new.ts", "A"], ["old.ts", "M"], ["note.md", "U"]]);
  const groups = groupMatchesByFile([
    { path: "a", line: 1, text: "x" }, { path: "b", line: 1, text: "x" }, { path: "a", line: 9, text: "x" },
  ]);
  expect(groups.map((g) => [g.path, g.matches.map((m) => m.line)])).toEqual([["a", [1, 9]], ["b", [1]]]);
});

test("a project inside a workspace reads one folder at a time and lists its files by its own paths", async () => {
  const calls: Array<{ method: string; path: string }> = [];
  const dirs: Record<string, Array<{ name: string; type: string }>> = {
    app: [{ name: "src", type: "dir" }, { name: "README.md", type: "file" }],
    "app/src": [{ name: "lib", type: "dir" }],
    "app/src/lib": [{ name: "deep.ts", type: "file" }],
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const { method, params, id } = JSON.parse(String(init?.body)) as { method: string; id: unknown; params: { path: string } };
    calls.push({ method, path: params.path });
    if (method === "fs_list" && !dirs[params.path]) {
      return new Response(JSON.stringify({ id, error: { code: "fs_not_found", message: "path not found" } }), { status: 200 });
    }
    const result =
      method === "fs_tree"
        ? { items: [{ type: "file", name: "deep.ts", relPath: "app/src/lib/deep.ts" }, { type: "dir", name: "src", relPath: "app/src" }] }
        : { entries: dirs[params.path] };
    return new Response(JSON.stringify({ id, result }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  try {
    resetFilesTreeStore();
    credentials.set({ controlPlaneUrl: "https://cp", nodeUrl: "https://node", token: "t", username: "u" } as unknown as AwbSessionCredentials);
    connectionMode.set("real");
    workspaces.set([{ id: "w", name: "app", kind: "awb", rootUri: "awb://ws/app", updatedAt: 0 }]);
    activeWorkspaceId.set("w");

    await revealInTree("src/lib/deep.ts");
    expect(calls.map((c) => c.path).sort()).toEqual(["app", "app/src", "app/src/lib"]);
    const rows = () => flattenTree(treeOfWorkFolder().entries, new Set(treeOfWorkFolder().expanded)).map((r) => r.entry.path);
    expect(rows()).toEqual(["src", "src/lib", "src/lib/deep.ts", "README.md"]);

    // Closing and opening again needs no new reading; a refresh reads what is open.
    await toggleTreeDir("src");
    await toggleTreeDir("src");
    expect(calls.length).toBe(3);
    delete dirs["app/src/lib"];
    await refreshTree();
    expect(calls.length).toBe(6);
    expect(treeOfWorkFolder().expanded).toEqual(["src"]);

    adoptTreeDir("", [entry("renamed.md")]);
    expect(rows()).toEqual(["renamed.md"]);
    collapseTree();
    expect(treeOfWorkFolder().expanded).toEqual([]);

    expect(await projectFilePaths()).toEqual(["src/lib/deep.ts"]);
    expect(await projectFilePaths()).toEqual(["src/lib/deep.ts"]);
    expect(calls.filter((c) => c.method === "fs_tree").length).toBe(1);
  } finally {
    globalThis.fetch = realFetch;
    resetFilesTreeStore();
    connectionMode.set("demo");
    credentials.set(null);
  }
});
