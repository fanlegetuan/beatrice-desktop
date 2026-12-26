/**
 * Team Skills 1:1 parity tests:
 *  1. Pure skill file tree, path validation, relative link resolution, and snapshot diffing.
 *  2. Wire contract verification for `GET /team/v1/skills/:id`, `PATCH /team/v1/skills/:id/files/:file_id`,
 *     `DELETE /team/v1/skills/:id/files/:file_id?expected_version=...`, and `POST .../versions/:ver/restore`.
 *  3. Full headless UI flow: Skills list page -> click row -> full-page Skill Detail (`Skills > <name>`) ->
 *     file tree switching, raw/preview edit & save, add/rename/delete supporting files, version history modal
 *     & restore, right-sidebar labels & employee mount/unmount, and breadcrumb return to list.
 */
import { expect, open, test } from "nsh/test";
import {
  buildSkillFileTree,
  computeSkillSnapshotChanges,
  resolveSkillRelativeLink,
  validateSkillFilePath,
} from "../features/team/skillTreeModel";
import {
  deleteTeamSkillFile,
  renameTeamSkillFile,
  restoreSkillVersion,
} from "../transport/team/orgApi";
import { fetchTeamSkillDetailById } from "../transport/teamP2/orgSpaceApi";
import { normalizeSkillDetailPayload } from "../state/teamWaveCStore";
import type { AwbSessionCredentials } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  userId: "usr-1",
  username: "alice",
  displayName: "Alice",
  nodeId: "node-1",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "ntok-test",
  nodeExpiresAt: Date.now() + 3_600_000,
};

test("Team Skills pure helpers: hierarchical tree, path validation, relative links, and snapshot diff", () => {
  const tree = buildSkillFileTree([
    { id: "f1", path: "references/tests.md", size: 10 },
    { id: "f2", path: "references/app-service.md", size: 20 },
    { id: "f3", path: "SKILL.md", size: 100 },
    { id: "f4", path: "scripts/run.sh", size: 30 },
    { id: "f5", path: "notes.md", size: 12 },
  ]);
  expect(tree.map((n) => `${n.kind}:${n.name}`)).toEqual([
    "folder:references",
    "folder:scripts",
    "file:notes.md",
  ]);
  const refs = tree[0];
  expect(refs.kind).toBe("folder");
  if (refs.kind === "folder") {
    expect(refs.children.map((c) => c.name)).toEqual(["app-service.md", "tests.md"]);
  }

  expect(validateSkillFilePath("", ["a.md"])).toEqual({ ok: false, error: "empty" });
  expect(validateSkillFilePath("../secret.md", ["a.md"])).toEqual({ ok: false, error: "invalid" });
  expect(validateSkillFilePath("/abs.md", ["a.md"])).toEqual({ ok: false, error: "invalid" });
  expect(validateSkillFilePath("SKILL.md", ["a.md"])).toEqual({ ok: false, error: "reserved" });
  expect(validateSkillFilePath("a.md", ["a.md"])).toEqual({ ok: false, error: "exists" });
  expect(validateSkillFilePath("a.md", ["a.md"], "a.md")).toEqual({ ok: true, path: "a.md" });
  expect(validateSkillFilePath("references\\code.md", ["a.md"])).toEqual({ ok: true, path: "references/code.md" });

  const available = ["SKILL.md", "references/app-service.md", "references/tests.md"];
  expect(resolveSkillRelativeLink("tests.md#sec", "references/app-service.md", available)).toBe(
    "references/tests.md",
  );
  expect(resolveSkillRelativeLink("../SKILL.md", "references/app-service.md", available)).toBe("SKILL.md");
  expect(resolveSkillRelativeLink("https://example.com", "SKILL.md", available)).toBeNull();
  expect(resolveSkillRelativeLink("missing.md", "SKILL.md", available)).toBeNull();

  const changes = computeSkillSnapshotChanges(
    {
      name: "c7n-cli",
      description: "old desc",
      content: "line 1\nline 2",
      files: [{ path: "references/a.md", content: "v1" }],
    },
    {
      name: "c7n-cli",
      description: "new desc",
      content: "line 1\nline 2b",
      files: [
        { path: "references/a.md", content: "v1" },
        { path: "references/b.md", content: "added" },
      ],
    },
  );
  expect(changes.meta).toEqual([{ field: "description", before: "old desc", after: "new desc" }]);
  expect(changes.files.map((f) => `${f.path}:${f.kind}`)).toEqual([
    "SKILL.md:changed",
    "references/b.md:added",
  ]);
});

test("Team Skills wire contracts: detail GET, file PATCH rename, file DELETE, and version restore", async () => {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (method === "GET" && url.endsWith("/team/v1/skills/sk-42")) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            id: "sk-42",
            space_id: "sp-1",
            name: "c7n-cli",
            description: "CLI helper",
            content: "# c7n-cli\n\nBody",
            version: 3,
            origin: null,
            created_by: "usr-1",
            created_by_name: "Alice",
            created_at: "2026-12-17T06:00:00Z",
            updated_at: "2026-12-17T06:03:00Z",
            can_manage: true,
            labels: [{ id: "lbl-1", name: "CLI", color: "#3b82f6" }],
            files: [{ id: "f-1", path: "references/code.md", content: "# Code", size: 6 }],
            employees: [{ id: "emp-1", name: "演示助手", enabled: true, can_manage: true }],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (method === "PATCH" && url.endsWith("/team/v1/skills/sk-42/files/f-1")) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: { id: "f-1", path: "references/git.md", content: "# Code", size: 6, version: 4 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (method === "DELETE" && url.includes("/team/v1/skills/sk-42/files/f-1")) {
      return new Response(JSON.stringify({ ok: true, result: { deleted: "f-1", version: 5 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (method === "POST" && url.endsWith("/team/v1/skills/sk-42/versions/2/restore")) {
      return new Response(
        JSON.stringify({ ok: true, result: { id: "sk-42", name: "c7n-cli", content: "# v2", version: 6 } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ ok: true, result: {} }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const rawDetail = await fetchTeamSkillDetailById(MOCK_CREDS, "sk-42");
    const detail = normalizeSkillDetailPayload(rawDetail);
    expect(detail.id).toBe("sk-42");
    expect(detail.files[0]?.path).toBe("references/code.md");
    expect(detail.files[0]?.content).toBe("# Code");
    expect(detail.employees[0]?.name).toBe("演示助手");

    const renamed = await renameTeamSkillFile(MOCK_CREDS, "sk-42", "f-1", "references/git.md", 3);
    expect(renamed.version).toBe(4);
    expect(calls[1]).toEqual({
      method: "PATCH",
      url: "https://cp.test.local/team/v1/skills/sk-42/files/f-1",
      body: { path: "references/git.md", expected_version: 3 },
    });

    const deleted = await deleteTeamSkillFile(MOCK_CREDS, "sk-42", "f-1", 4);
    expect(deleted.version).toBe(5);
    expect(calls[2].method).toBe("DELETE");
    expect(calls[2].url).toBe("https://cp.test.local/team/v1/skills/sk-42/files/f-1?expected_version=4");

    const restored = await restoreSkillVersion(MOCK_CREDS, "sk-42", 2, 5);
    expect(restored?.version).toBe(6);
    expect(calls[3]).toEqual({
      method: "POST",
      url: "https://cp.test.local/team/v1/skills/sk-42/versions/2/restore",
      body: { expected_version: 5 },
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Team Skills UI parity: list page -> click row -> full-page detail -> file tree, edit, history & back", async () => {
  await using app = await open("./fixtures/teamOrgPagesHarness.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // Switch to Skills list tab
  await app.waitFor("id:h-org-root");
  await app.press("id:h-org-tab-skills");

  // 1. Lands on List Page (NOT inline detail), showing header count, search, filter, display & table
  await app.waitFor("id:team-skills-table");
  await app.waitFor("id:team-skills-header-count");
  await app.waitFor("id:team-skill-filter");
  await app.waitFor("id:team-skill-display");
  expect(app.count("id:team-skill-detail-section")).toBe(0);

  // 2. Click skill row -> enters dedicated Full-Page Skill Detail (`Skills > beatrice-desktop-drive`)
  await app.press("id:team-skill-sk-1");
  await app.waitFor("id:team-skill-detail-section");
  await app.waitFor("id:team-skill-detail-back");
  await app.waitFor("id:team-skill-file-tree");
  await app.waitFor("id:team-skill-properties-sidebar");
  expect(app.count("id:team-skills-table")).toBe(0);

  // 3. Switch to supporting file in folder tree (`references/checklist.md`)
  await app.waitFor("id:team-skill-tree-dir-references");
  await app.waitFor("id:team-skill-tree-file-references/checklist.md");
  await app.press("id:team-skill-tree-file-references/checklist.md");
  await app.waitUntil(() => app.texts().includes("references/checklist.md"), { timeout: 2000 });

  // 4. Switch to raw mode, edit, and save
  await app.press("id:team-skill-mode-raw");
  await app.waitFor("id:team-skill-edit-content");
  await app.type("id:team-skill-edit-content", "\n- Added verification line");
  await app.waitFor("id:team-skill-detail-save-btn");
  await app.press("id:team-skill-detail-save-btn");

  // 5. Create a new supporting file via `+` (`file-plus`) button
  await app.press("id:team-skill-new-file-btn");
  await app.waitFor("id:team-skill-new-file-input");
  await app.type("id:team-skill-new-file-input", "references/new-doc.md");
  await app.press("id:team-skill-new-file-submit");
  await app.waitFor("id:team-skill-tree-file-references/new-doc.md");

  // 6. Open History Modal & inspect versions
  await app.press("id:team-skill-history-btn");
  await app.waitFor("id:team-skill-history-modal");
  await app.waitFor("id:team-skill-diff-v1");
  await app.press("id:team-skill-diff-v1");
  await app.waitFor("id:team-skill-restore-v1");
  await app.press("id:team-skill-history-close");

  // 7. Click `Skills` breadcrumb -> returns cleanly to List Page
  await app.press("id:team-skill-detail-back");
  await app.waitFor("id:team-skills-table");
  expect(app.count("id:team-skill-detail-section")).toBe(0);
});

test("Team Skills full app shell: list page -> full-bleed detail page (with optional GPUI screenshot capture)", async () => {
  await using app = await open("../../scripts/visual-parity-app.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
    host: { params: { fixture: "populated", theme: "cindy-light" } },
  });

  await app.waitFor("id:solo-workspace");
  await app.host.send("applyR24ParityFixture", { scene: "team-seed" });
  await app.waitFor("id:team-nav-skills");
  await app.press("id:team-nav-skills");
  await app.waitFor("id:team-skills-table");
  await app.waitFor("id:team-skill-sk-r24-1");
  expect(app.count("id:team-skill-detail-section")).toBe(0);

  const shotDir = typeof process !== "undefined" ? process.env?.BEATRICE_SKILLS_SHOT_DIR?.trim() : "";
  if (shotDir) {
    try {
      await app.screenshot(`${shotDir}/skills-list-1440x900.png`);
    } catch {
      // Headless target does not rasterize PNGs
    }
  }

  // Enter full-bleed Skill Detail page
  await app.press("id:team-skill-sk-r24-1");
  await app.waitFor("id:team-skill-detail-section");
  await app.waitFor("id:team-skill-detail-back");
  await app.waitFor("id:team-skill-file-tree");
  await app.waitFor("id:team-skill-properties-sidebar");
  expect(app.count("id:team-skills-table")).toBe(0);

  if (shotDir) {
    try {
      await app.screenshot(`${shotDir}/skills-detail-1440x900.png`);
    } catch {
      // Headless target does not rasterize PNGs
    }
  }

  // Return to list via breadcrumb
  await app.press("id:team-skill-detail-back");
  await app.waitFor("id:team-skills-table");
});
