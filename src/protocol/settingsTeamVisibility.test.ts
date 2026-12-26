import { expect, open, test } from "nsh/test";

test("DIFF-006: Solo settings hides App group label, Team Space nav, and Team search hits; General shows account edit entry", async () => {
  await using app = await open("./fixtures/settingsEntryHarness.tsx", {
    width: 1440,
    height: 900,
    colorScheme: "dark",
  });

  await app.waitFor("id:solo-workspace");
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");

  // Solo entry MUST NOT show "应用" group header or Team Space settings section, even when user belongs to Team spaces
  expect(app.shows("id:settings-group-app-label")).toBe(false);
  expect(app.shows("id:settings-team-space-nav")).toBe(false);

  // Searching team-space-only keywords in Solo settings MUST NOT surface Team Space settings hits
  await app.type("id:settings-search-input", "空间信息");
  expect(app.shows("id:settings-team-space-nav")).toBe(false);
  expect(app.shows("id:settings-team-search-hit-general")).toBe(false);
  await app.press("id:settings-search-clear-btn");

  // General tab retains profile card edit entry (upstream UserProfileCard.tsx pencil button) and About you section
  await app.press("id:settings-tab-general");
  await app.waitFor("id:settings-general-panel");
  expect(app.shows("id:settings-profile-edit-btn")).toBe(true);
  expect(app.shows("id:settings-team-profile-section")).toBe(true);
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-popover");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "Allen Renamed");
  await app.press("id:settings-profile-edit-save-btn");
  expect(app.texts().includes("Allen Renamed")).toBe(true);

  await app.press("id:settings-close-btn");
  expect(app.shows("id:settings-dialog")).toBe(false);
});

test("DIFF-006: Team A / Team B / direct space settings preserve space name, role locks, search, tab switching, return, and inaccessible-space fallback", async () => {
  await using app = await open("./fixtures/settingsEntryHarness.tsx", {
    width: 1440,
    height: 900,
    colorScheme: "dark",
  });

  // 1. Open Settings from Team Alpha (owner) -> shows App group label, Team Alpha nav, NO admin locks
  await app.host.send("setContext", { mode: "team", spaceId: "space-a" });
  await app.waitFor("id:team-workspace");
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.waitFor("id:settings-team-space-nav");

  expect(app.shows("id:settings-group-app-label")).toBe(true);
  expect(app.shows("id:settings-team-space-nav")).toBe(true);
  expect(app.shows("id:team-settings-panel-content")).toBe(true);
  expect(app.texts().includes("团队空间「Team Alpha」")).toBe(true);
  expect(app.shows("id:settings-team-lock-general")).toBe(false);

  // Switch to an App settings tab while in Team Alpha settings -> keeps Team Alpha nav mounted on the left
  await app.press("id:settings-tab-appearance");
  await app.waitFor("id:settings-wallpaper-grid");
  expect(app.shows("id:settings-team-space-nav")).toBe(true);
  expect(app.shows("id:settings-group-app-label")).toBe(true);

  // Team settings search works in Team context & jumps to the matching team tab (selection clears query)
  await app.type("id:settings-search-input", "固定在底部");
  await app.waitFor("id:settings-team-search-hit-preferences#sticky-comment-bar");
  await app.press("id:settings-team-search-hit-preferences#sticky-comment-bar");
  await app.waitFor("id:team-settings-preferences-tab");
  expect(app.shows("id:settings-search-clear-btn")).toBe(false);

  // Close settings returns cleanly to Team workspace
  await app.press("id:settings-close-btn");
  expect(app.shows("id:settings-dialog")).toBe(false);
  expect(app.shows("id:team-workspace")).toBe(true);

  // 2. Open Settings from Team Beta (member) -> shows Team Beta (NOT spaces()[0]!), admin locks on admin tabs, readonly notice
  await app.host.send("setContext", { mode: "team", spaceId: "space-b" });
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-team-space-nav");
  expect(app.texts().includes("团队空间「Team Beta」")).toBe(true);
  expect(app.texts().includes("团队空间「Team Alpha」")).toBe(false);
  expect(app.shows("id:settings-team-lock-general")).toBe(true);
  expect(app.shows("id:settings-team-lock-members")).toBe(true);
  expect(app.shows("id:settings-team-lock-preferences")).toBe(false);
  expect(app.shows("id:team-settings-readonly-notice")).toBe(true);
  await app.press("id:settings-close-btn");

  // 3. Direct space entry to Team Beta from Solo -> opens Team Beta; removing Team Beta strips team nav cleanly without falling back to Team Alpha!
  await app.host.send("setContext", { mode: "solo" });
  await app.waitFor("id:solo-workspace");
  await app.host.send("openDirectTeamSettings", { spaceId: "space-b", tab: "members" });
  await app.waitFor("id:settings-team-space-nav");
  expect(app.texts().includes("团队空间「Team Beta」")).toBe(true);
  expect(app.texts().includes("团队空间「Team Alpha」")).toBe(false);

  // Space removed / revoked / 404 while open -> falls back to App Settings, NEVER Team Alpha!
  await app.host.send("removeSpace", { spaceId: "space-b" });
  expect(app.shows("id:settings-team-space-nav")).toBe(false);
  expect(app.shows("id:settings-group-app-label")).toBe(false);
  expect(app.shows("id:team-settings-panel-content")).toBe(false);
  await app.press("id:settings-close-btn");

  // 4. Direct entry to Guest space or nonexistent 404 space -> lands cleanly in App Settings with zero Team nav
  await app.host.send("restoreSpaces", {});
  await app.host.send("openDirectTeamSettings", { spaceId: "space-guest", tab: "general" });
  await app.waitFor("id:settings-dialog");
  expect(app.shows("id:settings-team-space-nav")).toBe(false);
  expect(app.shows("id:settings-group-app-label")).toBe(false);
  await app.press("id:settings-close-btn");

  await app.host.send("openDirectTeamSettings", { spaceId: "space-nonexistent-404", tab: "general" });
  await app.waitFor("id:settings-dialog");
  expect(app.shows("id:settings-team-space-nav")).toBe(false);
  expect(app.shows("id:settings-group-app-label")).toBe(false);
  await app.press("id:settings-close-btn");

  // 5. Re-opening Settings from Solo after Team visits remains clean (no stale space context leak)
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  expect(app.shows("id:settings-team-space-nav")).toBe(false);
  expect(app.shows("id:settings-group-app-label")).toBe(false);
});
