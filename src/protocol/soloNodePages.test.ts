/**
 * What the Solo pages read from and write to the node, against replies shaped as `awb_node/rpc.py`
 * really gives them: file search and opening, usage, plan limits, memory, and installing skills.
 *
 * [INPUT]:  `transport/nodeM3/*`, `state/settingsWaveDStore.ts`, `state/m3Store.ts`, `state/p2NodeStore.ts`.
 * [OUTPUT]: `nsh test` contract tests.
 * [POS]:    Regression tests in `src/protocol/`.
 */
import { expect, test } from "nsh/test";
import { initI18n } from "../i18n";
import { pushReviewBranchAction } from "../state/gitReviewActions";
import { installSkillAction, personalSkills } from "../state/m3Store";
import { installPackageFromUrlAction, installSkillPackageAction, isPackageConflictError } from "../state/p2NodeStore";
import { DEMO_CREDENTIALS } from "../transport/mockScenario";
import { listWorkspaceDir } from "../transport/nodeClient";
import { fetchOperatorUsage, fetchSubscriptionUsageWindows } from "../transport/nodeM3/skillsPluginsApi";
import { grepWorkspaceFiles, readWorkspaceFileWithLargeFallback } from "../transport/nodeM3/workspaceFsApi";

const creds = { ...DEMO_CREDENTIALS, nodeExpiresAt: Date.now() + 3_600_000 };
initI18n();
type Call = { method: string; params: Record<string, unknown> };

async function withRpc(answers: Record<string, unknown>, run: (calls: Call[]) => Promise<void>): Promise<void> {
  const original = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    const url = String((input as { url?: string }).url ?? input);
    const body = url.endsWith("/rpc") || url.includes("/team/v1/") ? JSON.parse(String(init?.body)) : {};
    const method = body.method ?? new URL(url, "http://x").pathname;
    calls.push({ method, params: body.params ?? body });
    const answer = answers[method];
    if (answer instanceof Error) {
      return new Response(JSON.stringify({ error: "refused", code: answer.message }), { status: 400 });
    }
    return new Response(JSON.stringify(url.endsWith("/rpc") ? { result: answer ?? {} } : (answer ?? {})), { status: 200 });
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

test("file search gives paths below the folder it was asked about", async () => {
  await withRpc(
    { fs_grep: { matches: [{ relPath: "app/src/a.ts", lineNumber: 12, lineText: "const a = 1", submatches: [] }], truncated: false } },
    async (calls) => {
      expect(await grepWorkspaceFiles(creds, "awb://proj/app", "const")).toEqual([{ path: "src/a.ts", line: 12, text: "const a = 1" }]);
      expect((await grepWorkspaceFiles(creds, "awb://proj", "const"))[0]?.path).toBe("app/src/a.ts");
      expect(calls[0]?.params.path).toBe("app");
    },
  );
});

test("links show as links, and a binary file opens as one instead of failing", async () => {
  await withRpc(
    { fs_list: { entries: [{ name: "current", type: "link" }, { name: "src", type: "dir" }] }, fs_read: new Error("fs_binary") },
    async () => {
      const entries = await listWorkspaceDir(creds, "awb://proj", "");
      expect(entries.map((e) => [e.name, e.type]).sort()).toEqual([["current", "symlink"], ["src", "dir"]]);
      expect((await readWorkspaceFileWithLargeFallback(creds, "awb://proj", "logo.bin")).kind).toBe("binary");
    },
  );
});

test("usage comes from the per-day rows, cache included, and limits reset at real times", async () => {
  const row = { day: "2026-12-20", input_tokens: 10, output_tokens: 5, cache_read_tokens: 100, cache_creation_tokens: 20 };
  const resetsAt = Date.UTC(2026, 11, 22, 18) / 1000;
  await withRpc(
    {
      operator_usage: { daily_by_engine_model: [{ ...row, engine: "claude", model: "claude-sonnet-4-6" }, { ...row, engine: "codex", model: "" }] },
      claude_subscription_usage: { available: true, fiveHour: { utilization: 42, resetsAt } },
    },
    async (calls) => {
      const usage = await fetchOperatorUsage(creds, 7);
      expect(calls[0]?.params).toEqual({ days: 7, history: true });
      expect(usage.map((u) => [u.date, u.engine, u.model, u.inputTokens, u.outputTokens])).toEqual([
        ["2026-12-20", "claude-code", "claude-sonnet-4-6", 130, 5],
        ["2026-12-20", "codex", "unknown", 130, 5],
      ]);
      expect((await fetchSubscriptionUsageWindows(creds, "claude-code"))[0]?.resetsAt).toBe("2026-12-22T18:00:00.000Z");
    },
  );
});

test("installing never replaces a skill unasked, and leaves its name to the package", async () => {
  personalSkills.set([]);
  await withRpc(
    {
      skill_install: new Error("skill_exists"),
      skill_install_package: { name: "from-manifest", installed: true },
      "/team/v1/skills/fetch-url": { name: "Repo_Folder", archive_base64: "UEs=" },
    },
    async (calls) => {
      const refused = await installSkillAction("real", creds, "notes", "---\nname: notes\n---\n", false).then(() => null, (e: unknown) => e);
      expect(isPackageConflictError(refused)).toBe(true);
      expect(personalSkills()).toEqual([]);

      const input = { archiveBytes: new Uint8Array([80, 75]), overwrite: false };
      expect((await installSkillPackageAction("real", creds, input)).name).toBe("from-manifest");
      const url = "https://github.com/o/r/tree/main/Repo_Folder";
      await installPackageFromUrlAction("real", creds, { kind: "skill", url, overwrite: false });
      const installs = calls.filter((c) => c.method.startsWith("skill_install"));
      expect(installs.map((c) => [c.params.overwrite, c.params.name ?? null])).toEqual([[false, "notes"], [false, null], [false, null]]);
    },
  );
});

test("a push goes where the branch is set to go, and asks before the default branch", async () => {
  const git = (outputs: string[]) => ({
    git_exec: { exitCode: 0, results: outputs.map((o) => ({ exitCode: o ? 0 : 1, stdoutBase64: btoa(o), stderr: "" })) },
  });
  const push = (branch: string, confirmDefaultBranch = async () => true) =>
    pushReviewBranchAction(branch, { mode: "real", creds, workdir: "awb://proj", confirmDefaultBranch });
  const pushed = (calls: Call[]) => calls.map((c) => c.params.argv as string[] | undefined).filter((a) => a?.[0] === "push");

  await withRpc(git(["", "", "", "", "origin", "refs/remotes/origin/HEAD", ""]), async (calls) => {
    expect((await push("fix")).ok).toBe(true);
    expect(pushed(calls)).toEqual([["push", "--porcelain", "--set-upstream", "origin", "refs/heads/fix:refs/heads/fix"]]);
    expect(await push("main", async () => false)).toEqual({ ok: false, cancelled: true, message: "已取消推送" });
    expect(pushed(calls).length).toBe(1);
  });
  await withRpc(git(["fork", "refs/heads/topic", "", "", "fork\norigin", "", ""]), async (calls) => {
    await push("fix");
    expect(pushed(calls)).toEqual([["push", "--porcelain", "fork", "refs/heads/fix:refs/heads/topic"]]);
  });
  await withRpc(git(["", "", "", "", "", "", ""]), async (calls) => {
    expect((await push("fix")).ok).toBe(false);
    expect(pushed(calls)).toEqual([]);
  });
});
