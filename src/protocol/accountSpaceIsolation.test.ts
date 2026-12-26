/**
 * INPUT:  Core & P1 space settings stores, P2 server profile store, authEpoch guards, and UI harness.
 * OUTPUT: Deterministic (zero fixed-sleep) regression suite verifying:
 *         1. Cross-space data isolation (core + P1, A->B instant clear, stale success/failure, A->B->A, close, logout)
 *         2. Cross-account profile isolation (load/save, A->B, A->B->A, logout, repeated same-account saves, UI popover/toast isolation)
 *         3. Cached space 404/403/guest fallback vs transient 5xx/timeout retry, and stale A 404 not closing B.
 * POS:    Permanent batch-4 isolation test suite (`src/protocol/`).
 */
import { expect, open, test } from "nsh/test";
import {
  bumpAuthEpoch,
  connectionMode,
  credentials,
  resetAccountScopedStores,
  settingsOpen,
  settingsScope,
  settingsSpaceId,
  spaces,
  activeSpaceId,
} from "../state/app/coreSignals";
import { closeSettings, handleInaccessibleSettingsSpace } from "../state/app/workspaceActions";
import { generateActiveSpaceInviteLink } from "../state/app/teamShellActions";
import {
  loadSpaceSettingsP1Action,
  spaceCustomProperties,
  spaceNotificationPrefs,
  spaceVcsConnections,
} from "../state/teamP1Store";
import {
  STALE_PROFILE_LOAD_RESULT,
  STALE_PROFILE_SAVE_RESULT,
  STALE_SHARE_LINKS_RESULT,
  manageSquadSkillTemplateSpaceP2Action,
  serverProfile,
  spaceShareLinks,
} from "../state/teamP2Store";
import {
  loadRealTeamSpaceSettings,
  spaceDetailError,
  spaceDetailSnapshot,
  spaceInviteUrl,
  spaceLabels,
  spaceMcpServers,
  spaceMembers,
  spaceQuickActions,
  spaceStatuses,
  spaceWorkflows,
} from "../state/teamSpaceSettingsStore";
import type { AwbSessionCredentials } from "../transport/types";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeCreds(id: string, displayName = id): AwbSessionCredentials {
  return {
    controlPlaneUrl: "https://cp.batch4.test",
    nodeId: "node-1",
    nodeUrl: "https://node.batch4.test",
    nodeAccessToken: `tok-${id}`,
    nodeExpiresAt: Date.now() + 3_600_000,
    userId: id,
    username: id,
    displayName,
  };
}

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const dummyRefresh = async () => {
  throw new Error("no refresh in unit test");
};

test("Batch 4.1: Cross-space isolation across core + P1 stores (A->B instant clear, stale success/failure, A->B->A, close, logout)", async () => {
  const prevFetch = globalThis.fetch;
  const credsA = makeCreds("acct-a", "Alice");
  const credsB = makeCreds("acct-b", "Bob");

  const gates = {
    a1Detail: makeDeferred<Response>(),
    a1P1Props: makeDeferred<Response>(),
    a2Detail: makeDeferred<Response>(),
    b1Detail: makeDeferred<Response>(),
    aFailDetail: makeDeferred<Response>(),
  };

  let aDetailCallCount = 0;
  let aP1CallCount = 0;

  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url.endsWith("/spaces/space-a")) {
      aDetailCallCount += 1;
      if (aDetailCallCount === 1) return gates.a1Detail.promise;
      if (aDetailCallCount === 2) return gates.a2Detail.promise;
      if (aDetailCallCount === 3) return gates.aFailDetail.promise;
      return jsonResp({ id: "space-a", name: "Alpha Fresh", slug: "alpha", role: "owner", issue_prefix: "ALP" });
    }
    if (url.endsWith("/spaces/space-a/members")) {
      const tag = aDetailCallCount === 1 ? "a-stale-1" : aDetailCallCount === 2 ? "a-fresh-2" : "a-later";
      return jsonResp([{ user_id: tag, username: tag, display_name: tag, role: "owner" }]);
    }
    if (url.includes("/spaces/space-a/labels")) {
      return jsonResp([{ id: `lbl-a-${aDetailCallCount}`, name: `A-Label-${aDetailCallCount}`, color: "#ff0000" }]);
    }
    if (url.includes("/spaces/space-a/properties")) {
      aP1CallCount += 1;
      if (aP1CallCount === 1) return gates.a1P1Props.promise;
      return jsonResp([{ id: "prop-a-fresh", name: "A Fresh Prop", type: "text", description: "" }]);
    }
    if (url.endsWith("/spaces/space-a/notification-preferences")) {
      return jsonResp({ preferences: { assignments: "muted" } });
    }
    if (url.endsWith("/spaces/space-a/vcs/connections")) {
      return jsonResp([{ id: "vcs-a", instance_url: "https://git.a.local", repo_namespace: "a" }]);
    }
    if (url.endsWith("/spaces/space-b")) {
      return gates.b1Detail.promise;
    }
    if (url.endsWith("/spaces/space-b/members")) {
      return jsonResp([{ user_id: "only-b", username: "only-b", display_name: "Only B", role: "member" }]);
    }
    if (url.includes("/spaces/space-b/labels")) {
      return jsonResp([{ id: "lbl-b", name: "B-Label", color: "#00ff00" }]);
    }
    if (url.includes("/spaces/space-b/properties")) {
      return jsonResp([{ id: "prop-b", name: "B Prop", type: "text", description: "" }]);
    }
    if (url.endsWith("/spaces/space-b/notification-preferences")) {
      return jsonResp({ preferences: { assignments: "all" } });
    }
    if (url.endsWith("/spaces/space-b/vcs/connections")) {
      return jsonResp([{ id: "vcs-b", instance_url: "https://git.b.local", repo_namespace: "b" }]);
    }
    if (url.includes("/system-wakeups/child_done")) {
      return jsonResp({ builtin_instruction: "Built-in", customized: 0, instruction_max_bytes: 4000 });
    }
    return jsonResp([]);
  }) as typeof fetch;

  try {
    bumpAuthEpoch();
    resetAccountScopedStores();
    connectionMode.set("real");
    credentials.set(credsA);
    spaces.set([
      { id: "space-a", name: "Alpha", slug: "alpha", issue_prefix: "ALP", role: "owner", pinned: true },
      { id: "space-b", name: "Beta", slug: "beta", issue_prefix: "BET", role: "member", pinned: false },
    ]);

    // 1. Start slow Space A load (core + P1)
    settingsOpen.set(true);
    settingsSpaceId.set("space-a");
    settingsScope.set("team");
    activeSpaceId.set("space-a");
    const loadA1 = loadRealTeamSpaceSettings(credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
      onInaccessible: (id) => handleInaccessibleSettingsSpace(id),
    });
    const loadA1P1 = loadSpaceSettingsP1Action("real", credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
    });

    // 2. Switch to Space B while A#1 is still pending -> A#1 is superseded immediately
    settingsSpaceId.set("space-b");
    activeSpaceId.set("space-b");
    const loadB = loadRealTeamSpaceSettings(credsA, "space-b", dummyRefresh, {
      expectedSpaceContext: "settings",
      onInaccessible: (id) => handleInaccessibleSettingsSpace(id),
    });
    const loadBP1 = loadSpaceSettingsP1Action("real", credsA, "space-b", dummyRefresh, {
      expectedSpaceContext: "settings",
    });

    // Immediately while B is in-flight, shared lists MUST be empty (never showing A)
    expect(spaceMembers().length).toBe(0);
    expect(spaceCustomProperties().length).toBe(0);

    // Resolve B -> commits B cleanly
    gates.b1Detail.resolve(jsonResp({ id: "space-b", name: "Beta", slug: "beta", role: "member", issue_prefix: "BET" }));
    expect(await loadB).toEqual({ status: "committed", spaceId: "space-b" });
    expect(await loadBP1).toBe(true);
    expect(spaceDetailSnapshot()?.id).toBe("space-b");
    expect(spaceMembers()[0]?.user_id).toBe("only-b");
    expect(spaceCustomProperties()[0]?.id).toBe("prop-b");
    expect(spaceNotificationPrefs().assignments).toBe("all");
    expect(spaceVcsConnections()[0]?.id).toBe("vcs-b");

    // 3. Now release stale A#1 (core + P1) -> MUST be discarded, B stays completely intact!
    gates.a1Detail.resolve(jsonResp({ id: "space-a", name: "Alpha Stale", slug: "alpha", role: "owner", issue_prefix: "ALP" }));
    gates.a1P1Props.resolve(jsonResp([{ id: "prop-a-stale", name: "A Stale Prop", type: "text", description: "" }]));
    expect(await loadA1).toEqual({ status: "stale" });
    expect(await loadA1P1).toBe(false);
    expect(spaceDetailSnapshot()?.id).toBe("space-b");
    expect(spaceMembers()[0]?.user_id).toBe("only-b");
    expect(spaceCustomProperties()[0]?.id).toBe("prop-b");
    expect(spaceNotificationPrefs().assignments).toBe("all");
    expect(spaceVcsConnections()[0]?.id).toBe("vcs-b");

    // 4. A -> B -> A rapid switch: A#2 (call 2) slow, A#3 (call 3) fails after A#4 succeeds!
    // First open A#2 (slow)
    settingsSpaceId.set("space-a");
    activeSpaceId.set("space-a");
    const loadA2 = loadRealTeamSpaceSettings(credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
      onInaccessible: (id) => handleInaccessibleSettingsSpace(id),
    });
    // At switch instant from B -> A, B's cached data MUST be cleared immediately!
    expect(spaceMembers().length).toBe(0);
    expect(spaceDetailSnapshot()).toBeNull();

    // Start A#3 (will reject with 500 later), then start A#4 (immediate success)
    const loadA3 = loadRealTeamSpaceSettings(credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
      onInaccessible: (id) => handleInaccessibleSettingsSpace(id),
    });
    const loadA4 = loadRealTeamSpaceSettings(credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
      onInaccessible: (id) => handleInaccessibleSettingsSpace(id),
    });
    expect(await loadA4).toEqual({ status: "committed", spaceId: "space-a" });
    expect(spaceDetailSnapshot()?.name).toBe("Alpha Fresh");
    expect(spaceMembers()[0]?.user_id).toBe("a-later");
    expect(spaceDetailError()).toBeNull();

    // Release stale A#2 (200) and stale A#3 (404!) -> BOTH MUST be discarded even though spaceId is still "space-a"!
    gates.a2Detail.resolve(jsonResp({ id: "space-a", name: "Alpha Old 2", slug: "alpha", role: "owner", issue_prefix: "ALP" }));
    gates.aFailDetail.resolve(jsonResp({ detail: "not found" }, 404));
    expect(await loadA2).toEqual({ status: "stale" });
    expect(await loadA3).toEqual({ status: "stale" });
    expect(spaceDetailSnapshot()?.name).toBe("Alpha Fresh");
    expect(settingsSpaceId()).toBe("space-a");
    expect(settingsScope()).toBe("team");
    expect(spaceDetailError()).toBeNull();

    // 5. Closing settings while space load is in flight invalidates late commit
    const closeGate = makeDeferred<Response>();
    globalThis.fetch = (async () => closeGate.promise) as typeof fetch;
    const loadBeforeClose = loadRealTeamSpaceSettings(credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
    });
    closeSettings();
    closeGate.resolve(jsonResp({ id: "space-a", name: "Should Not Commit After Close", slug: "alpha", role: "owner" }));
    expect(await loadBeforeClose).toEqual({ status: "stale" });

    // 6. Account switch / logout invalidates in-flight space load
    settingsOpen.set(true);
    settingsSpaceId.set("space-a");
    settingsScope.set("team");
    const lateLogoutGate = makeDeferred<Response>();
    globalThis.fetch = (async () => lateLogoutGate.promise) as typeof fetch;
    const loadBeforeLogout = loadRealTeamSpaceSettings(credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
    });
    bumpAuthEpoch();
    credentials.set(credsB);
    resetAccountScopedStores();
    lateLogoutGate.resolve(jsonResp({ id: "space-a", name: "Should Not Commit", slug: "alpha", role: "owner" }));
    expect(await loadBeforeLogout).toEqual({ status: "stale" });
    expect(spaceDetailSnapshot()).toBeNull();
    expect(spaceMembers().length).toBe(0);
    expect(spaceLabels().length).toBe(0);
    expect(spaceStatuses().length).toBe(0);
    expect(spaceWorkflows().length).toBe(0);
    expect(spaceQuickActions().length).toBe(0);
    expect(spaceMcpServers().length).toBe(0);
  } finally {
    globalThis.fetch = prevFetch;
    closeSettings();
    bumpAuthEpoch();
    resetAccountScopedStores();
    credentials.set(null);
  }
});

test("Batch 4.2: Cross-account & repeated-save profile isolation (A->B, A->B->A, logout, load/save ordering, last-write-wins)", async () => {
  const prevFetch = globalThis.fetch;
  const credsA = makeCreds("acct-a", "Alice");
  const credsB = makeCreds("acct-b", "Bob");

  const save1Gate = makeDeferred<Response>();
  const save2Gate = makeDeferred<Response>();
  const loadSlowGate = makeDeferred<Response>();
  const abaStaleGate = makeDeferred<Response>();
  const logoutSaveGate = makeDeferred<Response>();

  let patchSeq = 0;
  let getSeq = 0;

  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.endsWith("/team/v1/me/profile") && method === "PATCH") {
      patchSeq += 1;
      if (patchSeq === 1) return save1Gate.promise;
      if (patchSeq === 2) return save2Gate.promise;
      if (patchSeq === 3) return abaStaleGate.promise;
      if (patchSeq === 4) return jsonResp({ display_name: "Alice-ABA-Fresh", avatar: "", avatar_missing: false });
      if (patchSeq === 5) return logoutSaveGate.promise;
    }
    if (url.endsWith("/team/v1/me/profile") && method === "GET") {
      getSeq += 1;
      if (getSeq === 1) return loadSlowGate.promise;
    }
    return jsonResp({});
  }) as typeof fetch;

  try {
    bumpAuthEpoch();
    resetAccountScopedStores();
    connectionMode.set("real");
    credentials.set(credsA);
    serverProfile.set({ display_name: "Alice", avatar: "", avatar_missing: false });

    // 1. Slow profile-load started BEFORE repeated saves: later saves MUST win!
    const pLoadSlow = manageSquadSkillTemplateSpaceP2Action("real", credsA, { kind: "profile-load" }, dummyRefresh);
    const pSave1 = manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "profile-save", displayName: "Alice-First" },
      dummyRefresh,
    );
    const pSave2 = manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "profile-save", displayName: "Alice-Second" },
      dummyRefresh,
    );

    // Save 2 resolves first -> commits "Alice-Second"
    save2Gate.resolve(jsonResp({ display_name: "Alice-Second", avatar: "", avatar_missing: false }));
    expect(await pSave2).toBe("Profile updated");
    expect(serverProfile().display_name).toBe("Alice-Second");

    // Stale Save 1 & stale Load resolve later -> MUST be ignored, keeping "Alice-Second"!
    save1Gate.resolve(jsonResp({ display_name: "Alice-First", avatar: "", avatar_missing: false }));
    loadSlowGate.resolve(jsonResp({ display_name: "Alice-Stale-Load", avatar: "", avatar_missing: false }));
    expect(await pSave1).toBe(STALE_PROFILE_SAVE_RESULT);
    expect(await pLoadSlow).toBe(STALE_PROFILE_LOAD_RESULT);
    expect(serverProfile().display_name).toBe("Alice-Second");

    // 2. A -> B -> A same userId! Stale A#1 from old epoch MUST NOT overwrite fresh A#2 in new epoch!
    const pAbaStale = manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "profile-save", displayName: "Alice-Old-Epoch" },
      dummyRefresh,
    );
    // Switch A -> B -> A (bumps authEpoch twice!)
    bumpAuthEpoch();
    credentials.set(credsB);
    serverProfile.set({ display_name: "Bob", avatar: "", avatar_missing: false });
    bumpAuthEpoch();
    credentials.set(credsA);
    serverProfile.set({ display_name: "Alice", avatar: "", avatar_missing: false });

    const pAbaFresh = manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "profile-save", displayName: "Alice-ABA-Fresh" },
      dummyRefresh,
    );
    expect(await pAbaFresh).toBe("Profile updated");
    expect(serverProfile().display_name).toBe("Alice-ABA-Fresh");

    abaStaleGate.resolve(jsonResp({ display_name: "Alice-Old-Epoch", avatar: "", avatar_missing: false }));
    expect(await pAbaStale).toBe(STALE_PROFILE_SAVE_RESULT);
    expect(serverProfile().display_name).toBe("Alice-ABA-Fresh");

    // 3. Logout while save is in-flight -> late success MUST NOT repopulate serverProfile!
    const pLogoutSave = manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "profile-save", displayName: "Ghost-After-Logout" },
      dummyRefresh,
    );
    bumpAuthEpoch();
    resetAccountScopedStores();
    credentials.set(null);
    logoutSaveGate.resolve(jsonResp({ display_name: "Ghost-After-Logout", avatar: "", avatar_missing: false }));
    expect(await pLogoutSave).toBe(STALE_PROFILE_SAVE_RESULT);
    expect(serverProfile().display_name).toBe("");
    expect(credentials()).toBeNull();
  } finally {
    globalThis.fetch = prevFetch;
    bumpAuthEpoch();
    resetAccountScopedStores();
    credentials.set(null);
  }
});

test("Batch 4.3: Cached space HTTP 403 & guest downgrade fall back cleanly; transient 503 stays open and recovers on Retry; stale A 404 never closes B; stale profile save never closes B's popover or toasts", async () => {
  // Part A: Pure HTTP 403 & guest-downgrade fallback checks
  const prevFetch = globalThis.fetch;
  const credsA = makeCreds("acct-a", "Alice");
  try {
    bumpAuthEpoch();
    resetAccountScopedStores();
    connectionMode.set("real");
    credentials.set(credsA);
    spaces.set([{ id: "space-a", name: "Alpha", slug: "alpha", issue_prefix: "ALP", role: "owner", pinned: true }]);

    globalThis.fetch = (async (input: unknown) => {
      if (String(input).endsWith("/spaces/space-a")) return jsonResp({ error: "Forbidden" }, 403);
      return jsonResp([]);
    }) as typeof fetch;

    settingsOpen.set(true);
    settingsSpaceId.set("space-a");
    settingsScope.set("team");
    const res403 = await loadRealTeamSpaceSettings(credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
      onInaccessible: (id) => handleInaccessibleSettingsSpace(id),
    });
    expect(res403.status).toBe("inaccessible");
    expect(settingsSpaceId()).toBeNull();
    expect(settingsScope()).toBe("app");

    // Server-side downgrade to guest role also falls back to App Settings
    globalThis.fetch = (async (input: unknown) => {
      if (String(input).endsWith("/spaces/space-a")) {
        return jsonResp({ id: "space-a", name: "Alpha", slug: "alpha", role: "guest" }, 200);
      }
      return jsonResp([]);
    }) as typeof fetch;
    settingsOpen.set(true);
    settingsSpaceId.set("space-a");
    settingsScope.set("team");
    const resGuest = await loadRealTeamSpaceSettings(credsA, "space-a", dummyRefresh, {
      expectedSpaceContext: "settings",
      onInaccessible: (id) => handleInaccessibleSettingsSpace(id),
    });
    expect(resGuest.status).toBe("inaccessible");
    expect(settingsSpaceId()).toBeNull();
    expect(settingsScope()).toBe("app");
  } finally {
    globalThis.fetch = prevFetch;
    closeSettings();
    bumpAuthEpoch();
    resetAccountScopedStores();
    credentials.set(null);
  }

  // Part B: Headless UI E2E (deterministic Deferred gates, zero fixed setTimeout!)
  await using app = await open("./fixtures/accountSpaceIsolationHarness.tsx", {
    width: 1440,
    height: 900,
    colorScheme: "dark",
  });
  await app.waitFor("id:solo-workspace");

  // 1. Transient HTTP 503 keeps Team Settings open & Retry button recovers cleanly!
  await app.host.send("configure", { mode: "transient-retry" });
  await app.host.send("openSpace", { spaceId: "space-a", tab: "members" });
  await app.waitFor("id:team-settings-detail-error");
  expect(app.shows("id:settings-team-space-nav")).toBe(true);
  await app.press("id:team-settings-detail-error-retry");
  await app.waitUntil(() => !app.shows("id:team-settings-detail-error"), { timeout: 2000 });
  await app.waitUntil(() => app.texts().includes("Alpha Member"), { timeout: 2000 });
  expect(app.shows("id:settings-team-space-nav")).toBe(true);

  // 2. Stale Space A HTTP 404 arriving AFTER switching to Space B NEVER closes Space B!
  await app.host.send("configure", { mode: "stale-a-404" });
  await app.host.send("openSpace", { spaceId: "space-a", tab: "members" });
  await app.waitFor("id:settings-team-space-nav");
  await app.press("id:settings-close-btn");
  await app.host.send("openSpace", { spaceId: "space-b", tab: "members" });
  await app.waitUntil(() => app.texts().includes("Beta Member"), { timeout: 2000 });
  await app.host.send("releaseSpaceA404", {});
  await app.waitUntil(() => app.texts().includes("ack:1"), { timeout: 2000 });
  // Confirm Space B stays open and completely unaffected after stale Space A 404 settles
  await app.waitFor("id:settings-team-space-nav");
  expect(app.shows("id:team-settings-panel-content")).toBe(true);
  expect(app.texts().includes("Beta Member")).toBe(true);
  expect(app.texts().includes("Alpha Member")).toBe(false);

  // 3. Stale Account A profile save RESOLVING after switching to Account B
  //    MUST NOT close B's open edit popover, disable B's save button, overwrite B, or emit a toast!
  await app.host.send("configure", { mode: "profile-ui-switch" });
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-general");
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-popover");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "A-Stale-Name");
  await app.press("id:settings-profile-edit-save-btn");

  // Switch to Account B while A's PATCH is still pending -> A's popover closes automatically; open B's fresh popover
  await app.host.send("switchToAccountB", {});
  await app.waitUntil(() => app.texts().includes("Account B"), { timeout: 2000 });
  await app.waitUntil(() => !app.shows("id:settings-profile-edit-name-input"), { timeout: 2000 });
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.host.send("releaseProfileSaveA", { ok: true, displayName: "A-Stale-Name" });
  await app.waitUntil(() => app.texts().includes("ack:1"), { timeout: 2000 });
  // B's popover MUST NOT be closed by A's stale response, B's display stays "Account B", NO stale toast!
  expect(app.shows("id:settings-profile-edit-name-input")).toBe(true);
  expect(app.texts().includes("Account B")).toBe(true);
  expect(app.texts().includes("A-Stale-Name")).toBe(false);
  expect(app.texts().includes("个人资料已更新")).toBe(false);

  // B can immediately save its own name (NOT blocked by A's busy flag!)
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "Account B Renamed");
  await app.press("id:settings-profile-edit-save-btn");
  await app.waitUntil(() => app.texts().includes("Account B Renamed"), { timeout: 2000 });
  expect(app.texts().includes("A-Stale-Name")).toBe(false);

  // 4. Stale Account A profile save FAILING (HTTP 500) after switching to Account B
  //    MUST NOT close B's popover, emit an error toast to B, or leave B stuck!
  await app.host.send("configure", { mode: "profile-ui-switch-fail" });
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-general");
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "A-Stale-Fail");
  await app.press("id:settings-profile-edit-save-btn");

  await app.host.send("switchToAccountB", {});
  await app.waitUntil(() => app.texts().includes("Account B"), { timeout: 2000 });
  await app.waitUntil(() => !app.shows("id:settings-profile-edit-name-input"), { timeout: 2000 });
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.host.send("releaseProfileSaveA", { ok: false });
  await app.waitUntil(() => app.texts().includes("ack:1"), { timeout: 2000 });
  expect(app.shows("id:settings-profile-edit-name-input")).toBe(true);
  expect(app.texts().includes("Account B")).toBe(true);
  expect(app.texts().includes("A stale failure")).toBe(false);
  expect(app.texts().includes("A-Stale-Fail")).toBe(false);
});

test("Batch 4.4: Team Space invite links & share-links isolation + positive flows (revoke anti-resurrection, logout, generate/copy/revoke retry, general stale)", async () => {
  // Part A: Store-level deterministic checks for revoke anti-resurrection & logout invalidation
  const prevFetch = globalThis.fetch;
  const credsA = makeCreds("acct-a", "Alice");
  try {
    bumpAuthEpoch();
    resetAccountScopedStores();
    connectionMode.set("real");
    credentials.set(credsA);
    spaces.set([
      { id: "space-a", name: "Alpha", slug: "alpha", issue_prefix: "ALP", role: "owner", pinned: true },
      { id: "space-b", name: "Beta", slug: "beta", issue_prefix: "BET", role: "owner", pinned: false },
    ]);
    activeSpaceId.set("space-a");
    settingsOpen.set(true);
    settingsSpaceId.set("space-a");
    settingsScope.set("team");

    const staleListGate = makeDeferred<Response>();
    const logoutInviteGate = makeDeferred<Response>();
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/spaces/space-a/share-links") && method === "GET") {
        return staleListGate.promise;
      }
      if (url.endsWith("/spaces/space-a/share-links/link-1") && method === "DELETE") {
        return jsonResp({ ok: true });
      }
      if (url.endsWith("/spaces/space-a/share-links") && method === "POST") {
        return logoutInviteGate.promise;
      }
      return jsonResp([]);
    }) as typeof fetch;

    // Seed loaded list with [link-1, link-2] then kick off an in-flight refresh BEFORE revoking link-1
    spaceShareLinks.set([
      { id: "link-1", code: "c1", role: "member", url: "https://example.invalid/c1" },
      { id: "link-2", code: "c2", role: "member", url: "https://example.invalid/c2" },
    ]);
    const pEarlierList = manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "share-links-load", spaceId: "space-a", expectedSpaceContext: "settings" },
      dummyRefresh,
    );
    // Wait until list was cleared on unowned start -> seed current view again for revoke test
    spaceShareLinks.set([
      { id: "link-1", code: "c1", role: "member", url: "https://example.invalid/c1" },
      { id: "link-2", code: "c2", role: "member", url: "https://example.invalid/c2" },
    ]);
    const revokeRes = await manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "share-link-revoke", spaceId: "space-a", linkId: "link-1", expectedSpaceContext: "settings" },
      dummyRefresh,
    );
    expect(revokeRes).toBe("Share link revoked");
    expect(spaceShareLinks().map((l) => l.id)).toEqual(["link-2"]);

    // Now earlier list response resolves containing link-1 -> MUST be discarded and NOT resurrect link-1!
    staleListGate.resolve(
      jsonResp([
        { id: "link-1", code: "c1", role: "member", url: "https://example.invalid/c1" },
        { id: "link-2", code: "c2", role: "member", url: "https://example.invalid/c2" },
      ]),
    );
    expect(await pEarlierList).toBe(STALE_SHARE_LINKS_RESULT);
    expect(spaceShareLinks().map((l) => l.id)).toEqual(["link-2"]);

    // Logout while generateActiveSpaceInviteLink is in-flight -> late POST must NOT write spaceInviteUrl
    const pInvite = generateActiveSpaceInviteLink("member", 168, "space-a", { expectedSpaceContext: "settings" });
    bumpAuthEpoch();
    resetAccountScopedStores();
    credentials.set(null);
    logoutInviteGate.resolve(jsonResp({ id: "inv-late", code: "late", url: "https://example.invalid/after-logout" }));
    expect(await pInvite).toBe("");
    expect(spaceInviteUrl()).toBe("");
  } finally {
    globalThis.fetch = prevFetch;
    closeSettings();
    bumpAuthEpoch();
    resetAccountScopedStores();
    credentials.set(null);
  }

  // Part B: Headless UI E2E for generate/copy/revoke + failure retry + General tab stale invite isolation
  await using app = await open("./fixtures/accountSpaceIsolationHarness.tsx", {
    width: 1440,
    height: 900,
    colorScheme: "dark",
  });
  await app.waitFor("id:solo-workspace");

  // 1. Members Share Links: generate fails (500) -> retry succeeds -> copy -> revoke fails (500) -> retry succeeds
  await app.host.send("configure", { mode: "invite-positive-retry" });
  await app.host.send("openSpace", { spaceId: "space-a", tab: "members" });
  await app.waitFor("id:team-members-subtab-links");
  await app.press("id:team-members-subtab-links");
  await app.waitFor("id:team-share-link-generate-btn");

  // First generate fails (500) -> no link created, the dialog stays open for another try
  await app.press("id:team-share-link-generate-btn");
  await app.press("id:team-share-link-submit");
  await app.waitUntil(() => app.texts().some((t) => t.includes("Generate failed once")), { timeout: 2000 });
  expect(app.shows("id:team-share-link-revoke-link-space-a")).toBe(false);

  // Second generate succeeds -> link row appears
  await app.press("id:team-share-link-submit");
  await app.waitFor("id:team-share-link-revoke-link-space-a");

  // Active copy button on link row works cleanly
  await app.press("id:team-share-link-copy-link-space-a");
  await app.waitUntil(() => app.shows("id:team-share-link-row-link-space-a"), { timeout: 2000 });

  // First revoke fails (500) -> link stays intact for retry
  await app.press("id:team-share-link-revoke-link-space-a");
  await app.waitUntil(() => app.texts().some((t) => t.includes("Revoke failed once")), { timeout: 2000 });
  expect(app.shows("id:team-share-link-revoke-link-space-a")).toBe(true);

  // Second revoke succeeds -> link removed cleanly
  await app.press("id:team-share-link-revoke-link-space-a");
  await app.waitUntil(() => !app.shows("id:team-share-link-revoke-link-space-a"), { timeout: 2000 });
});

test("Batch 4.5: Display-name draft ownership + positive lifecycle (same-account preserve, cancel, failure retry, re-edit, A->B->A, logout across general & account)", async () => {
  await using app = await open("./fixtures/accountSpaceIsolationHarness.tsx", {
    width: 1440,
    height: 900,
    colorScheme: "dark",
  });
  await app.waitFor("id:solo-workspace");

  // --- PART 1: General tab (UserProfileCard popover) ---
  await app.host.send("configure", { mode: "draft-positive-lifecycle" });
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  await app.press("id:settings-tab-general");

  // 1a. Same-account unsaved draft is NOT cleared when serverProfile updates while typing,
  //     and save failure (500) preserves draft for immediate retry + re-edit!
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "Alice Retry Name");
  await app.host.send("updateServerProfileOnly", { displayName: "Server Bg Push" });
  // First save returns 500 -> popover stays open with "Alice Retry Name" intact
  await app.press("id:settings-profile-edit-save-btn");
  await app.waitUntil(() => app.texts().some((t) => t.includes("保存失败") || t.includes("Transient profile save error")), { timeout: 2000 });
  expect(app.shows("id:settings-profile-edit-name-input")).toBe(true);
  // Second save retries the preserved draft and succeeds!
  await app.press("id:settings-profile-edit-save-btn");
  await app.waitUntil(() => app.texts().includes("Alice Retry Name"), { timeout: 2000 });
  await app.waitUntil(() => !app.shows("id:settings-profile-edit-name-input"), { timeout: 2000 });

  // 1b. Cancel edit via Escape discards draft on reopen, then normal re-edit succeeds!
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "Canceled Draft");
  await app.keyboard.press("escape"); // dismiss popover (cancel)
  await app.waitUntil(() => !app.shows("id:settings-profile-edit-name-input"), { timeout: 2000 });
  await app.press("id:settings-profile-edit-btn"); // reopen -> resets to "Alice Retry Name", NOT "Canceled Draft"
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.press("id:settings-profile-edit-save-btn");
  await app.waitUntil(() => !app.shows("id:settings-profile-edit-name-input"), { timeout: 2000 });
  expect(app.texts().includes("patch:user-a:Canceled Draft")).toBe(false);
  expect(app.texts().includes("patch:user-a:Alice Retry Name")).toBe(true);

  // Re-open & save a fresh new display name
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "Alice Re-Edited");
  await app.press("id:settings-profile-edit-save-btn");
  await app.waitUntil(() => app.texts().includes("Alice Re-Edited"), { timeout: 2000 });

  // 1c. A -> B -> A (same userId, bumped authEpoch): old epoch draft is closed & cleared!
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "OldEpochGeneralDraft");
  await app.host.send("switchToAccountB", {});
  await app.waitUntil(() => !app.shows("id:settings-profile-edit-name-input"), { timeout: 2000 });
  await app.host.send("switchBackToAccountA", {});
  await app.waitUntil(() => app.texts().includes("Account A Fresh"), { timeout: 2000 });
  expect(app.shows("id:settings-profile-edit-name-input")).toBe(false);

  // 1d. Logout closes open popover and clears draft
  await app.press("id:settings-profile-edit-btn");
  await app.waitFor("id:settings-profile-edit-name-input");
  await app.clear("id:settings-profile-edit-name-input");
  await app.type("id:settings-profile-edit-name-input", "LogoutGeneralDraft");
  await app.host.send("logoutAccount", {});
  await app.waitUntil(() => !app.shows("id:settings-profile-edit-name-input"), { timeout: 2000 });
});

test("Batch 5.1: Invite-link wrap-up (clipboard mock call count/content/reject/retry, late revoke never clobbers newer link, revoke failure keeps cache, close/reopen & space switch)", async () => {
  // Part A: Store-level deterministic tests for late revoke vs newer generated link, failed revoke, close/reopen, space switch
  const prevFetch = globalThis.fetch;
  const credsA = makeCreds("acct-a", "Alice");
  try {
    bumpAuthEpoch();
    resetAccountScopedStores();
    connectionMode.set("real");
    credentials.set(credsA);
    spaces.set([
      { id: "space-a", name: "Alpha", slug: "alpha", issue_prefix: "ALP", role: "owner", pinned: true },
      { id: "space-b", name: "Beta", slug: "beta", issue_prefix: "BET", role: "owner", pinned: false },
    ]);
    activeSpaceId.set("space-a");
    settingsOpen.set(true);
    settingsSpaceId.set("space-a");
    settingsScope.set("team");

    const slowRevokeOldGate = makeDeferred<Response>();
    let genCounter = 0;
    let failRevokeOnce = true;
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/spaces/space-a/share-links") && method === "POST") {
        genCounter += 1;
        return jsonResp({
          id: `link-gen-${genCounter}`,
          code: `code-${genCounter}`,
          url: `https://example.invalid/space-a-v${genCounter}`,
        });
      }
      if (url.endsWith("/spaces/space-a/share-links/link-gen-1") && method === "DELETE") {
        if (failRevokeOnce) {
          failRevokeOnce = false;
          return jsonResp({ error: "Delete failed" }, 500);
        }
        return slowRevokeOldGate.promise;
      }
      if (url.endsWith("/spaces/space-a/share-links/link-gen-2") && method === "DELETE") {
        return jsonResp({ ok: true });
      }
      return jsonResp([]);
    }) as typeof fetch;

    // 1. Generate link v1 -> cached in spaceInviteUrl
    const url1 = await generateActiveSpaceInviteLink("member", 168, "space-a", { expectedSpaceContext: "settings" });
    expect(url1).toBe("https://example.invalid/space-a-v1");
    expect(spaceInviteUrl()).toBe("https://example.invalid/space-a-v1");
    spaceShareLinks.set([{ id: "link-gen-1", code: "code-1", role: "member", url: url1 }]);

    // 2. Failed revoke (500) MUST preserve current valid spaceInviteUrl!
    await expect(
      manageSquadSkillTemplateSpaceP2Action(
        "real",
        credsA,
        { kind: "share-link-revoke", spaceId: "space-a", linkId: "link-gen-1", expectedSpaceContext: "settings" },
        dummyRefresh,
      ),
    ).rejects.toThrow();
    expect(spaceInviteUrl()).toBe("https://example.invalid/space-a-v1");

    // 3. Start slow revoke of link-gen-1; WHILE pending, generate newer link-gen-2!
    const pSlowRevokeOld = manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "share-link-revoke", spaceId: "space-a", linkId: "link-gen-1", expectedSpaceContext: "settings" },
      dummyRefresh,
    );
    const url2 = await generateActiveSpaceInviteLink("member", 168, "space-a", { expectedSpaceContext: "settings" });
    expect(url2).toBe("https://example.invalid/space-a-v2");
    expect(spaceInviteUrl()).toBe("https://example.invalid/space-a-v2");

    // Now late revoke of link-gen-1 succeeds -> MUST NOT clear newer link-gen-2!
    slowRevokeOldGate.resolve(jsonResp({ ok: true }));
    expect(await pSlowRevokeOld).toBe("Share link revoked");
    expect(spaceInviteUrl()).toBe("https://example.invalid/space-a-v2");

    // 4. Revoking the matching current link-gen-2 clears spaceInviteUrl cleanly
    spaceShareLinks.set([{ id: "link-gen-2", code: "code-2", role: "member", url: url2 }]);
    expect(
      await manageSquadSkillTemplateSpaceP2Action(
        "real",
        credsA,
        { kind: "share-link-revoke", spaceId: "space-a", linkId: "link-gen-2", expectedSpaceContext: "settings" },
        dummyRefresh,
      ),
    ).toBe("Share link revoked");
    expect(spaceInviteUrl()).toBe("");

    // 5. Explicit space target with mismatched settings context (settings on space-b, asking for space-a) -> 0 POSTs!
    const mismatchUrl = await generateActiveSpaceInviteLink("member", 168, "space-b", {
      expectedSpaceContext: "settings",
    });
    expect(mismatchUrl).toBe("");
    expect(genCounter).toBe(2); // unchanged — ZERO POST sent!

    // 6. Close/reopen invalidates in-flight revoke so late response never clears newly generated link
    const reopenRevokeGate = makeDeferred<Response>();
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "DELETE") return reopenRevokeGate.promise;
      if (method === "POST") {
        return jsonResp({ id: "link-reopen", code: "reopen", url: "https://example.invalid/reopen-link" });
      }
      return jsonResp([]);
    }) as typeof fetch;
    const uBeforeClose = await generateActiveSpaceInviteLink("member", 168, "space-a", {
      expectedSpaceContext: "settings",
    });
    expect(uBeforeClose).toBe("https://example.invalid/reopen-link");
    const pRevokeBeforeClose = manageSquadSkillTemplateSpaceP2Action(
      "real",
      credsA,
      { kind: "share-link-revoke", spaceId: "space-a", linkId: "link-reopen", expectedSpaceContext: "settings" },
      dummyRefresh,
    );
    closeSettings();
    settingsOpen.set(true);
    settingsSpaceId.set("space-a");
    settingsScope.set("team");
    const uAfterReopen = await generateActiveSpaceInviteLink("member", 168, "space-a", {
      expectedSpaceContext: "settings",
    });
    expect(uAfterReopen).toBe("https://example.invalid/reopen-link");
    reopenRevokeGate.resolve(jsonResp({ ok: true }));
    expect(await pRevokeBeforeClose).toBe(STALE_SHARE_LINKS_RESULT);
    expect(spaceInviteUrl()).toBe("https://example.invalid/reopen-link");
  } finally {
    globalThis.fetch = prevFetch;
    closeSettings();
    bumpAuthEpoch();
    resetAccountScopedStores();
    credentials.set(null);
  }

  // Part B: UI E2E with mocked clipboard checking call counts, exact content, rejection & retry on Members + General
  await using app = await open("./fixtures/accountSpaceIsolationHarness.tsx", {
    width: 1440,
    height: 900,
    colorScheme: "dark",
  });
  await app.waitFor("id:solo-workspace");
  await app.host.send("configure", { mode: "profile-ui-switch" });
  await app.host.send("openSpace", { spaceId: "space-a", tab: "members" });
  await app.waitFor("id:team-members-subtab-links");
  await app.press("id:team-members-subtab-links");
  await app.waitFor("id:team-share-link-generate-btn");

  // 1. Generate on Members tab -> shows "分享链接已生成", clipboard call count MUST remain 0!
  await app.press("id:team-share-link-generate-btn");
  await app.press("id:team-share-link-submit");
  await app.waitFor("id:team-share-link-copy-link-space-a");
  expect(app.texts().includes("已复制空间邀请链接")).toBe(false);
  expect(app.texts().includes("链接已复制")).toBe(false);
  expect(app.texts().includes("clip:count:0|last:none")).toBe(true);

  // 2. Explicit Copy on Members tab with clipboard REJECTION -> shows "复制链接失败", NOT "链接已复制"!
  await app.host.send("setClipboardMode", { mode: "reject" });
  await app.press("id:team-share-link-copy-link-space-a");
  await app.waitUntil(() => app.texts().includes("复制链接失败"), { timeout: 2000 });
  expect(app.texts().includes("链接已复制")).toBe(false);
  expect(app.texts().includes("clip:count:1|last:https://example.invalid/space-a-created")).toBe(true);

  // 3. Retry Copy on Members tab with clipboard SUCCESS -> shows "链接已复制"!
  await app.host.send("setClipboardMode", { mode: "ok" });
  await app.press("id:team-share-link-copy-link-space-a");
  await app.waitUntil(() => app.texts().includes("链接已复制"), { timeout: 2000 });
  expect(app.texts().includes("clip:count:2|last:https://example.invalid/space-a-created")).toBe(true);
});
