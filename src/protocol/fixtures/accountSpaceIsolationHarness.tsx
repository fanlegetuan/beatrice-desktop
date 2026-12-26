/**
 * INPUT:  Host messages driving synthetic Real-mode fetch responses with explicit Deferred gates.
 * OUTPUT: Headless UI E2E harness mounting production `<AppShell />` + `<AppToastHost />` to verify
 *         cross-space isolation, cross-account profile popover/toast isolation, and 404/403 vs 5xx retry.
 * POS:    Test-only fixture for `src/protocol/accountSpaceIsolation.test.ts`.
 */
import { host, mount, signal, Text, View } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import {
  bumpAuthEpoch,
  connectionMode,
  credentials,
  setNativeStoreForTesting,
} from "../../state/app/coreSignals";
import {
  activeSpaceId,
  appMode,
  bootstrapApp,
  closeSettings,
  openTeamSpaceSettings,
  rightSidebarOpen,
  settingsTab,
  spaces,
} from "../../state/appStore";
import { invalidateServerProfileRequests, serverProfile } from "../../state/teamP2Store";
import { spaceInviteUrl } from "../../state/teamSpaceSettingsStore";
import { setClipboardWriterForTesting } from "../../utils/clipboard";
import { applyVisualParityFixture } from "./applyParityFixtures";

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

function makeCreds(id: string, displayName = id) {
  return {
    controlPlaneUrl: "https://cp.isolation.test",
    nodeId: "node-1",
    nodeUrl: "https://node.isolation.test",
    nodeAccessToken: `tok-${id}`,
    nodeExpiresAt: Date.now() + 3_600_000,
    userId: id,
    username: id,
    displayName,
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type HarnessMode =
  | "transient-retry"
  | "stale-a-404"
  | "profile-ui-switch"
  | "profile-ui-switch-fail"
  | "invite-positive-retry"
  | "invite-general-stale"
  | "draft-positive-lifecycle";

let mode: HarnessMode = "transient-retry";
let transientFailOnce = true;
let spaceADetailGate: Deferred<Response> | null = null;
let profileSaveAGate: Deferred<Response> | null = null;
let profileSaveAHitCount = 0;
let invitePostFailOnce = true;
let inviteDeleteFailOnce = true;
let invitePostGate: Deferred<Response> | null = null;
let inviteLinksStore: Array<{ id: string; code: string; role: string; url: string; use_count: number }> = [];
let profileRetryFailOnce = true;
const patchLog = signal("none");
const clipLog = signal("count:0|last:none");
let clipMode: "ok" | "reject" | "failed" = "ok";
let clipCount = 0;
let clipLast = "none";
const releaseAck = signal(0);

setClipboardWriterForTesting(async (text: string) => {
  clipCount += 1;
  clipLast = text;
  clipLog.set(`count:${clipCount}|last:${clipLast}`);
  if (clipMode === "reject") {
    throw new Error("Mock clipboard denied");
  }
  if (clipMode === "failed") {
    return "failed";
  }
  return "written";
});

async function flushAsyncTasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 15));
  releaseAck.update((n) => n + 1);
}

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();

  if (url.endsWith("/team/v1/me/profile") && method === "PATCH") {
    profileSaveAHitCount += 1;
    const body = init?.body ? (JSON.parse(String(init.body)) as { display_name?: string }) : {};
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    const owner = auth === "Bearer tok-user-a" ? "user-a" : auth === "Bearer tok-user-b" ? "user-b" : "unknown";
    patchLog.set(`${owner}:${body.display_name ?? ""}`);
    if ((mode === "profile-ui-switch" || mode === "profile-ui-switch-fail") && profileSaveAGate && profileSaveAHitCount === 1) {
      return profileSaveAGate.promise;
    }
    if (mode === "draft-positive-lifecycle" && profileRetryFailOnce) {
      profileRetryFailOnce = false;
      return jsonResponse({ error: "Transient profile save error" }, 500);
    }
    return jsonResponse({ display_name: body.display_name ?? "", avatar: "", avatar_missing: false });
  }

  const shareDeleteMatch = url.match(/\/team\/v1\/spaces\/(space-[ab])\/share-links\/([^/?]+)$/);
  if (shareDeleteMatch && method === "DELETE") {
    const linkId = shareDeleteMatch[2];
    if (mode === "invite-positive-retry" && inviteDeleteFailOnce) {
      inviteDeleteFailOnce = false;
      return jsonResponse({ error: "Revoke failed once" }, 500);
    }
    inviteLinksStore = inviteLinksStore.filter((l) => l.id !== linkId);
    return jsonResponse({ ok: true });
  }

  const shareLinksMatch = url.match(/\/team\/v1\/spaces\/(space-[ab])\/share-links$/);
  if (shareLinksMatch) {
    const spId = shareLinksMatch[1];
    if (method === "POST") {
      if (mode === "invite-positive-retry" && invitePostFailOnce) {
        invitePostFailOnce = false;
        return jsonResponse({ error: "Generate failed once" }, 500);
      }
      if (mode === "invite-general-stale" && spId === "space-a" && invitePostGate) {
        return invitePostGate.promise;
      }
      const created = {
        id: `link-${spId}`,
        code: `code-${spId}`,
        role: "member",
        url: `https://example.invalid/${spId}-created`,
        use_count: 0,
      };
      inviteLinksStore = [created, ...inviteLinksStore.filter((l) => l.id !== created.id)];
      return jsonResponse(created);
    }
    return jsonResponse(inviteLinksStore);
  }

  const spaceMatch = url.match(/\/team\/v1\/spaces\/(space-[ab])(\/members)?$/);
  if (spaceMatch) {
    const spId = spaceMatch[1];
    const isMembers = Boolean(spaceMatch[2]);
    if (spId === "space-a") {
      if (mode === "transient-retry" && !isMembers && transientFailOnce) {
        transientFailOnce = false;
        return jsonResponse({ error: "Service Unavailable" }, 503);
      }
      if (mode === "stale-a-404" && !isMembers && spaceADetailGate) {
        return spaceADetailGate.promise;
      }
      if (isMembers) {
        return jsonResponse([{ user_id: "u-alpha", username: "alpha-u", display_name: "Alpha Member", role: "owner" }]);
      }
      return jsonResponse({ id: "space-a", name: "Team Alpha", slug: "alpha", role: "owner", issue_prefix: "ALP" });
    }
    if (spId === "space-b") {
      if (isMembers) {
        return jsonResponse([{ user_id: "u-beta", username: "beta-u", display_name: "Beta Member", role: "owner" }]);
      }
      return jsonResponse({ id: "space-b", name: "Team Beta", slug: "beta", role: "owner", issue_prefix: "BET" });
    }
  }
  return jsonResponse([]);
}) as typeof fetch;

bootstrapApp();
setNativeStoreForTesting(BeatriceStore.openPath(":memory:"));
applyVisualParityFixture("populated", "cindy-dark");
rightSidebarOpen.set(false);
connectionMode.set("real");
credentials.set(makeCreds("user-a", "Account A"));
serverProfile.set({ display_name: "Account A", avatar: "", avatar_missing: false });
spaces.set([
  { id: "space-a", name: "Team Alpha", slug: "alpha", issue_prefix: "ALP", role: "owner", pinned: true },
  { id: "space-b", name: "Team Beta", slug: "beta", issue_prefix: "BET", role: "owner", pinned: false },
]);
activeSpaceId.set("space-a");
appMode.set("solo");
closeSettings();
settingsTab.set("general");

host.on<{ mode: HarnessMode }>("configure", (msg) => {
  mode = msg.mode;
  transientFailOnce = true;
  profileSaveAHitCount = 0;
  invitePostFailOnce = true;
  inviteDeleteFailOnce = true;
  profileRetryFailOnce = true;
  inviteLinksStore = [];
  patchLog.set("none");
  clipMode = "ok";
  clipCount = 0;
  clipLast = "none";
  clipLog.set("count:0|last:none");
  releaseAck.set(0);
  spaceADetailGate = msg.mode === "stale-a-404" ? makeDeferred<Response>() : null;
  profileSaveAGate =
    msg.mode === "profile-ui-switch" || msg.mode === "profile-ui-switch-fail" ? makeDeferred<Response>() : null;
  invitePostGate = msg.mode === "invite-general-stale" ? makeDeferred<Response>() : null;
  applyVisualParityFixture("populated", "cindy-dark");
  rightSidebarOpen.set(false);
  connectionMode.set("real");
  credentials.set(makeCreds("user-a", "Account A"));
  serverProfile.set({ display_name: "Account A", avatar: "", avatar_missing: false });
  spaces.set([
    { id: "space-a", name: "Team Alpha", slug: "alpha", issue_prefix: "ALP", role: "owner", pinned: true },
    { id: "space-b", name: "Team Beta", slug: "beta", issue_prefix: "BET", role: "owner", pinned: false },
  ]);
  closeSettings();
  settingsTab.set("general");
});

host.on<{ spaceId: string; tab?: "general" | "members" }>("openSpace", (msg) => {
  openTeamSpaceSettings(msg.spaceId, msg.tab ?? "members");
});

host.on("openAccountTab", () => {
  settingsTab.set("general");
});

host.on("releaseSpaceA404", () => {
  spaceADetailGate?.resolve(jsonResponse({ detail: "not found" }, 404));
  void flushAsyncTasks();
});

host.on("releaseInvitePostA", () => {
  invitePostGate?.resolve(
    jsonResponse({ id: "link-a-stale", code: "A-stale", role: "member", url: "https://example.invalid/A-general-stale" }),
  );
  void flushAsyncTasks();
});

host.on("switchToAccountB", () => {
  bumpAuthEpoch();
  credentials.set(makeCreds("user-b", "Account B"));
  serverProfile.set({ display_name: "Account B", avatar: "", avatar_missing: false });
});

host.on("switchBackToAccountA", () => {
  bumpAuthEpoch();
  credentials.set(makeCreds("user-a", "Account A Fresh"));
  serverProfile.set({ display_name: "Account A Fresh", avatar: "", avatar_missing: false });
});

host.on<{ displayName: string }>("updateServerProfileOnly", (msg) => {
  serverProfile.set({ display_name: msg.displayName, avatar: "", avatar_missing: false });
});

host.on("resetPatchLogAndRetryFail", () => {
  patchLog.set("none");
  profileRetryFailOnce = true;
});

host.on<{ mode: "ok" | "reject" | "failed" }>("setClipboardMode", (msg) => {
  clipMode = msg.mode;
});

host.on("settle", () => {
  void flushAsyncTasks();
});

host.on("logoutAccount", () => {
  bumpAuthEpoch();
  invalidateServerProfileRequests();
  serverProfile.set({ display_name: "", avatar: "", avatar_missing: false });
  credentials.set(null);
});

host.on<{ ok: boolean; displayName?: string }>("releaseProfileSaveA", (msg) => {
  if (msg.ok) {
    profileSaveAGate?.resolve(
      jsonResponse({ display_name: msg.displayName ?? "A-stale-name", avatar: "", avatar_missing: false }),
    );
  } else {
    profileSaveAGate?.resolve(jsonResponse({ error: "A stale failure" }, 500));
  }
  void flushAsyncTasks();
});

mount(() => (
  <View style={{ flex: 1 }}>
    <AppShell />
    <AppToastHost />
    <Text testID="isolation-probe-patch" style={{ fontSize: 1, opacity: 0 }}>
      {`patch:${patchLog()}`}
    </Text>
    <Text testID="isolation-probe-clip" style={{ fontSize: 1, opacity: 0 }}>
      {`clip:${clipLog()}`}
    </Text>
    <Text testID="isolation-probe-invite" style={{ fontSize: 1, opacity: 0 }}>
      {`invite:${spaceInviteUrl() || "empty"}`}
    </Text>
    <Text testID="isolation-probe-ack" style={{ fontSize: 1, opacity: 0 }}>
      {`ack:${releaseAck()}`}
    </Text>
  </View>
));
