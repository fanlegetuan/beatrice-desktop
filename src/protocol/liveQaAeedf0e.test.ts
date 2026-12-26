/**
 * What the live QA of `aeedf0e` found, as far as it shows without a screen.
 */
import { expect, test } from "nsh/test";
import { buildSoloRuntimeLaunchConfig } from "../agent/agentManager";
import { readToolInput } from "../agent/tasks/toolInput";
import { deriveGeneratedFilesFromToolCalls } from "../components/chat/chatCardsModel";
import { pushModalEscape, consumeTopModalEscape } from "../components/ui/modalEscapeRegistry";
import { resolveCreateStatusChoices } from "../features/team/CreateIssuePickers";
import { setAppLocale } from "../i18n";
import { activeSessionId, activeWorkspaceId, messagesBySession, reviewEvidence, sessions, workspaces } from "../state/app/coreSignals";
import { chooseReviewSource, noteTurnStart, reviewFiles } from "../state/reviewStore";
import { DEFAULT_BUILTIN_TOOLS_STATE } from "../state/settingsP1Store";
import { fetchReviewEvidence } from "../transport/nodeClient";
import { execWorkspaceGitBatch } from "../transport/nodeM3/gitSavepointApi";
import type { AwbSessionCredentials, SoloMessage, SoloSessionItem, SoloToolCall, TeamStatusEntry } from "../transport/types";

const CREDS = { nodeUrl: "http://node.test", nodeAccessToken: "t", controlPlaneUrl: "http://cp.test" } as AwbSessionCredentials;

/** Answers the node's calls and says what was asked. */
async function withNode<T>(answer: (method: string, params: Record<string, unknown>) => unknown, run: (asked: Record<string, unknown>[]) => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const asked: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: Record<string, unknown> };
    asked.push(params);
    return new Response(JSON.stringify({ ok: true, result: answer(method, params) }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    return await run(asked);
  } finally {
    globalThis.fetch = real;
  }
}

const one = (text: string, exitCode = 0) => ({ exitCode, stdoutBase64: btoa(text), stderr: "" });

test("a single git command is answered without a list around it", async () => {
  // `git_exec.py`: one command gives the result itself, several give `{ results }`.
  const node = (_method: string, params: Record<string, unknown>) =>
    Array.isArray(params.commands) && params.commands.length > 1 ? { results: params.commands.map((_, n) => one(`r${n}`)) } : one("abc", params.commands ? 1 : 0);
  await withNode(node, async (asked) => {
    expect(await execWorkspaceGitBatch(CREDS, "awb://proj/sub", [{ argv: ["rev-parse", "HEAD"], timeout_sec: 60 }])).toEqual([{ exitCode: 0, stdout: "abc", stderr: "" }]);
    expect(asked[0]).toEqual({ workspace: "proj", cwd: "sub", argv: ["rev-parse", "HEAD"], timeout_sec: 60 });
    expect((await execWorkspaceGitBatch(CREDS, "awb://proj", [{ argv: ["status"] }, { argv: ["log"] }])).map((r) => r.stdout)).toEqual(["r0", "r1"]);
  });
  let error = "";
  await withNode(() => ({ results: [one("only one")] }), () => execWorkspaceGitBatch(CREDS, "awb://proj", [{ argv: ["status"] }, { argv: ["log"] }]).catch((err: Error) => void (error = err.message)));
  expect(error).toContain("another number");
});

test("a file Git does not know is told from a changed one", async () => {
  const diff = (path: string, status: string) => ({ path, status, additions: 1, deletions: 0, raw_header: `diff --git a/${path} b/${path}`, raw_patch: "" });
  const wire = { is_git_repo: true, untracked_files: 1, diffs: { staged: [diff("staged.txt", "added")], unstaged: [diff("known.txt", "modified"), diff("new.xlsx", "added")] } };
  const evidence = await withNode(() => wire, () => fetchReviewEvidence(CREDS, "awb://proj"));
  expect(evidence.untrackedFiles).toEqual(["new.xlsx"]);
  expect(evidence.stagedDiffEntries![0]!.status).toBe("added");
});

test("made documents are named after their file, patches name theirs", () => {
  const input = { markdown: "\n本报告用于验证", outPath: "docs/报告.docx" };
  expect(readToolInput("mcp__beatrice_docs__make_docx", input)).toEqual({ outPath: "docs/报告.docx" });
  expect(readToolInput("mcpToolCall", { server: "beatrice_docs", tool: "make_xlsx", arguments: { outPath: "a.xlsx" } })).toEqual({ outPath: "a.xlsx" });
  const call = (patch: Partial<SoloToolCall>): SoloToolCall => ({ id: "1", name: "mcp__beatrice_docs__make_docx", summary: JSON.stringify(input).slice(0, 120), output: '{"ok":true}', ...patch });
  const named = (patch: Partial<SoloToolCall>) => deriveGeneratedFilesFromToolCalls([call(patch)]).map((file) => [file.path, file.name]);
  expect(named({ input: { outPath: "docs/报告.docx" } })).toEqual([["docs/报告.docx", "报告.docx"]]);
  // Messages of the version before have only the shortened arguments.
  expect(named({})).toEqual([["docs/报告.docx", "报告.docx"]]);
  expect(named({ summary: '{"markdown":"\\n本报告' })).toEqual([]);
  const patch = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-1\n+2\n*** Add File: b.txt\n+x\n*** End Patch";
  expect(readToolInput("apply_patch", patch)).toEqual({ paths: ["src/a.ts", "b.txt"] });
  expect(readToolInput("shell", { command: ["apply_patch", patch] })).toEqual({ paths: ["src/a.ts", "b.txt"] });
});

test("switched off document tools are neither started nor claimed", () => {
  const config = (docs: boolean) =>
    buildSoloRuntimeLaunchConfig({ serverSessionId: "s", workspaceRootUri: "awb://p", cwd: "/w", prefs: { builtinTools: { ...DEFAULT_BUILTIN_TOOLS_STATE, docs } } });
  expect("beatrice_docs" in config(true).claudeMcpServers).toBe(true);
  expect(config(true).claudeDisallowedTools).toEqual([]);
  const off = config(false);
  expect("beatrice_docs" in off.claudeMcpServers).toBe(false);
  expect(Object.keys(off.codexConfigOverrides).some((key) => key.includes("beatrice_docs"))).toBe(false);
  expect(off.claudeDisallowedTools).toEqual(["mcp__beatrice_docs"]);
  expect(off.effectiveSystemPrompt).toContain("没有 beatrice_docs");
});

test("statuses of the server are chosen in the language of the app", () => {
  setAppLocale("zh-CN");
  const status = (key: string, name: string, is_system: boolean) => ({ id: key, key, name, category: "unstarted", is_system }) as unknown as TeamStatusEntry;
  expect(resolveCreateStatusChoices([status("todo", "Todo", true), status("own", "QA 状态", false)]).map((choice) => choice.name)).toEqual(["待办", "QA 状态"]);
});

test("a dialog that goes does not take the Escape of the one opened after it", () => {
  const closed: string[] = [];
  const first = pushModalEscape("same", () => closed.push("first") > 0);
  const second = pushModalEscape("same", () => closed.push("second") > 0);
  first();
  expect(consumeTopModalEscape()).toBe("same");
  expect(closed).toEqual(["second"]);
  second();
});

test("the last turn lists what a command changed, not what was changed before", () => {
  const entry = (path: string, text: string) => ({ path, oldPath: null, source: "unstaged", status: "modified", additions: 1, deletions: 0, isBinary: false, isSubmodule: false, isTooLarge: false, rawHeader: `diff --git a/${path} b/${path}`, rawPatch: `--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n a\n+${text}` }) as const;
  const show = (...entries: ReturnType<typeof entry>[]) => reviewEvidence.set({ ...reviewEvidence(), isGitRepo: true, stagedDiffEntries: [], unstagedDiffEntries: entries });
  const before = [workspaces(), sessions(), messagesBySession(), activeSessionId(), activeWorkspaceId(), reviewEvidence()] as const;
  workspaces.set([{ id: "w", name: "w", rootUri: "awb://w", kind: "awb", updatedAt: 0 }]);
  sessions.set([{ id: "s", workspaceId: "w", title: "", engine: "codex", model: "m", permissionMode: "default", updatedAt: 0 }] as SoloSessionItem[]);
  activeWorkspaceId.set("w");
  activeSessionId.set("s");
  messagesBySession.set({ s: [{ id: "u1", sessionId: "s", role: "user", content: "", createdAt: 0 }] as SoloMessage[] });
  show(entry("old.txt", "x"), entry("both.txt", "x"));
  noteTurnStart("u1");
  chooseReviewSource({ kind: "last-turn" });
  expect(reviewFiles().value).toEqual([]);
  show(entry("old.txt", "x"), entry("both.txt", "y"), entry("new.txt", "x"));
  expect(reviewFiles().value.map((file) => file.path)).toEqual(["both.txt", "new.txt"]);
  // Another message starts over.
  messagesBySession.set({ s: [...messagesBySession().s!, { id: "u2", sessionId: "s", role: "user", content: "", createdAt: 1 } as SoloMessage] });
  expect(reviewFiles().value).toEqual([]);
  workspaces.set(before[0]);
  sessions.set(before[1]);
  messagesBySession.set(before[2]);
  activeSessionId.set(before[3]);
  activeWorkspaceId.set(before[4]);
  reviewEvidence.set(before[5]);
});
