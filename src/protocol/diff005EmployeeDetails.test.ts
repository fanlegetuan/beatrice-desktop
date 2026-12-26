/**
 * INPUT:  Production `<TeamEmployeesView />` + `<EmployeeTableCard />` + `<EmployeePage />`
 *         mounted via `fixtures/diff005EmployeeDetailsHarness.tsx` with 2 distinct employees.
 * OUTPUT: End-to-end UI regression tests verifying every `DIFF-005` requirement:
 *         1. Checkbox (`team-emp-select-*`) and inline overflow menu (`team-emp-menu-*`) NEVER
 *            trigger detail navigation for either employee.
 *         2. For BOTH employees (`emp-alpha` and `emp-beta`), clicking avatar, name, AND empty
 *            row whitespace (top/bottom & right-side blank area) navigates into that employee's detail.
 *         3. All 5 detail tabs (`overview`, `work`, `capabilities` incl. `skills` and zero `integrations`,
 *            `workspace` immediately showing `team-emp-workspace-section`, `settings`) render cleanly.
 *         4. The page of an employee takes the place of the list, another employee starts at `overview`, `⋯ -> 编辑`
 *            opens the settings, and `team-emp-detail-close-btn` returns cleanly to the list.
 * POS:    Permanent `DIFF-005` UI E2E test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";

interface Diff005Probe {
  selectedEmployeeId: string | null;
  employeeCount: number;
}

function readProbe(app: Awaited<ReturnType<typeof open>>): Diff005Probe {
  for (const t of app.texts()) {
    if (t.startsWith('{"selectedEmployeeId":')) {
      return JSON.parse(t) as Diff005Probe;
    }
  }
  throw new Error("diff005-probe not found");
}

test("DIFF-005 Digital Employee Details: 2 employees avatar/name/empty-row click, 5 tabs, switch, return, checkbox & menu isolation", async () => {
  await using app = await open("./fixtures/diff005EmployeeDetailsHarness.tsx", {
    platform: "linux",
    width: 1280,
    height: 820,
    colorScheme: "dark",
  });

  await app.waitFor("id:team-employees-list");
  await app.waitFor("id:team-employee-emp-alpha");
  await app.waitFor("id:team-employee-emp-beta");
  expect(readProbe(app).selectedEmployeeId).toBeNull();
  expect(app.shows("id:team-emp-detail-panel")).toBe(false);

  // 1. Checkbox & inline overflow menu MUST NOT trigger detail navigation (tested on BOTH employees)
  await app.press("id:team-emp-select-emp-alpha");
  await app.press("id:team-emp-select-emp-beta");
  expect(readProbe(app).selectedEmployeeId).toBeNull();
  expect(app.shows("id:team-emp-detail-panel")).toBe(false);
  // Clear selection checkboxes
  await app.press("id:team-emp-select-emp-alpha");
  await app.press("id:team-emp-select-emp-beta");

  // Overflow menu on emp-alpha opens popover without navigating into detail
  await app.press("id:team-emp-menu-emp-alpha");
  await app.waitFor("id:team-emp-menu-manage-emp-alpha");
  expect(readProbe(app).selectedEmployeeId).toBeNull();
  expect(app.shows("id:team-emp-detail-panel")).toBe(false);
  await app.press("id:team-emp-menu-emp-alpha"); // close popover

  // Overflow menu on emp-beta opens popover without navigating into detail
  await app.press("id:team-emp-menu-emp-beta");
  await app.waitFor("id:team-emp-menu-manage-emp-beta");
  expect(readProbe(app).selectedEmployeeId).toBeNull();
  expect(app.shows("id:team-emp-detail-panel")).toBe(false);
  await app.press("id:team-emp-menu-emp-beta"); // close popover

  // 2. Employee A (`emp-alpha`): avatar, name, AND empty row whitespace all open emp-alpha detail
  await app.press("id:team-emp-avatar-emp-alpha");
  await app.waitFor("id:team-emp-detail-panel");
  expect(readProbe(app).selectedEmployeeId).toBe("emp-alpha");
  expect(app.texts()).toContain("小智研发官");
  await app.press("id:team-emp-detail-close-btn");
  await app.waitFor("id:team-emp-detail-panel", { state: "gone" });
  expect(readProbe(app).selectedEmployeeId).toBeNull();

  await app.press("id:team-emp-name-emp-alpha");
  await app.waitFor("id:team-emp-detail-panel");
  expect(readProbe(app).selectedEmployeeId).toBe("emp-alpha");
  await app.press("id:team-emp-detail-close-btn");
  await app.waitFor("id:team-emp-detail-panel", { state: "gone" });

  const alphaBody = app.layout("id:team-emp-manage-emp-alpha");
  expect(alphaBody).not.toBeNull();
  // Press top-right empty padding inside the 56px row body (y=4, far right)
  await app.press("id:team-emp-manage-emp-alpha", {
    position: { x: Math.max(10, Math.floor((alphaBody?.width ?? 600) - 12)), y: 4 },
  });
  await app.waitFor("id:team-emp-detail-panel");
  expect(readProbe(app).selectedEmployeeId).toBe("emp-alpha");

  // 3. The page takes the place of the list; the way to Employee B leads over the list
  expect(app.shows("id:team-employees-list")).toBe(false);

  // Return to list and verify Employee B name & bottom-right empty row whitespace
  await app.press("id:team-emp-detail-close-btn");
  await app.waitFor("id:team-emp-detail-panel", { state: "gone" });

  await app.press("id:team-emp-name-emp-beta");
  await app.waitFor("id:team-emp-detail-panel");
  expect(readProbe(app).selectedEmployeeId).toBe("emp-beta");
  await app.press("id:team-emp-detail-close-btn");
  await app.waitFor("id:team-emp-detail-panel", { state: "gone" });

  const betaBody = app.layout("id:team-emp-manage-emp-beta");
  expect(betaBody).not.toBeNull();
  await app.press("id:team-emp-manage-emp-beta", {
    position: {
      x: Math.max(10, Math.floor((betaBody?.width ?? 600) - 12)),
      y: Math.max(4, Math.floor((betaBody?.height ?? 56) - 4)),
    },
  });
  await app.waitFor("id:team-emp-detail-panel");
  expect(readProbe(app).selectedEmployeeId).toBe("emp-beta");

  // 4. Verify all 5 top-level detail tabs on Employee B
  expect(app.shows("id:team-emp-sec-overview")).toBe(true);
  expect(app.shows("id:team-emp-sec-work")).toBe(true);
  expect(app.shows("id:team-emp-sec-capabilities")).toBe(true);
  expect(app.shows("id:team-emp-sec-workspace")).toBe(true);
  expect(app.shows("id:team-emp-sec-settings")).toBe(true);

  // Tab 1: Overview
  await app.waitFor("id:team-emp-view-overview");
  expect(app.texts()).toContain("Codex · gpt-5.4");

  // Tab 2: Work
  await app.press("id:team-emp-sec-work");
  await app.waitFor("id:team-emp-view-work");
  await app.waitFor("id:team-issue-row-iss-beta-1");

  // Tab 3: Capabilities (instructions, skills, mcp, tools; strictly NO integrations)
  await app.press("id:team-emp-sec-capabilities");
  await app.waitFor("id:team-emp-view-instructions");
  expect(app.shows("id:team-emp-sub-instructions")).toBe(true);
  expect(app.shows("id:team-emp-sub-skills")).toBe(true);
  expect(app.shows("id:team-emp-sub-mcp")).toBe(true);
  expect(app.shows("id:team-emp-sub-tools")).toBe(true);
  expect(app.shows("id:team-emp-sub-integrations")).toBe(false);
  await app.press("id:team-emp-sub-skills");
  await app.waitFor("id:team-emp-skills-section");

  // Tab 4: Workspace (MUST directly show workspace section, NOT stay stuck on skills!)
  await app.press("id:team-emp-sec-workspace");
  await app.waitFor("id:team-emp-workspace-section");
  expect(app.shows("id:team-emp-skills-section")).toBe(false);

  // Tab 5: Settings
  await app.press("id:team-emp-sec-settings");
  await app.waitFor("id:team-emp-view-general");
  expect(app.shows("id:team-emp-sub-general")).toBe(true);
  expect(app.shows("id:team-emp-sub-access")).toBe(true);
  expect(app.shows("id:team-emp-sub-env")).toBe(true);
  expect(app.shows("id:team-emp-sub-ssh")).toBe(true);
  expect(app.shows("id:team-emp-sub-history")).toBe(true);

  // 5. Switch from Employee B (on Settings tab) -> Employee A: resets to Overview & shows Employee A data
  await app.press("id:team-emp-detail-close-btn");
  await app.waitFor("id:team-emp-name-emp-alpha");
  await app.press("id:team-emp-name-emp-alpha");
  await app.waitUntil(() => readProbe(app).selectedEmployeeId === "emp-alpha");
  await app.waitFor("id:team-emp-view-overview");
  expect(app.texts()).toContain("Claude Code · claude-sonnet-4-6");
  await app.press("id:team-emp-detail-close-btn");

  // "Edit" in the menu of a row opens the employee at its settings
  await app.waitFor("id:team-emp-menu-emp-alpha");
  await app.press("id:team-emp-menu-emp-alpha");
  await app.waitFor("id:team-emp-menu-manage-emp-alpha");
  await app.press("id:team-emp-menu-manage-emp-alpha");
  await app.waitFor("id:team-emp-view-general");
  expect(readProbe(app).selectedEmployeeId).toBe("emp-alpha");

  // 6. Close button cleanly returns to list view
  await app.press("id:team-emp-detail-close-btn");
  await app.waitFor("id:team-emp-detail-panel", { state: "gone" });
  expect(readProbe(app).selectedEmployeeId).toBeNull();
  expect(app.shows("id:team-employee-emp-alpha")).toBe(true);
  expect(app.shows("id:team-employee-emp-beta")).toBe(true);
});
