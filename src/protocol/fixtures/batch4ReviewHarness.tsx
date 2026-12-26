/**
 * [INPUT] 第四批现有测试夹具、模拟账号及空间
 * [OUTPUT] 提供请求体和邀请链接的断言标记，控制请求返回顺序
 * [POS] batch4Review.test.ts 专用隔离测试入口
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { spaceInviteUrl } from "../../state/teamSpaceSettingsStore";
import { host, mount, signal, Text, View } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppShell } from "../../app/AppShell";
import { AppToastHost } from "../../components/ui";
import {
  bumpAuthEpoch,
  connectionMode,
  credentials,
  resetAccountScopedStores,
  setNativeStoreForTesting,
} from "../../state/app/coreSignals";
import {
  switchActiveSpace,
  activeSpaceId,
  appMode,
  bootstrapApp,
  closeSettings,
  openTeamSpaceSettings,
  rightSidebarOpen,
  settingsTab,
  spaces,
} from "../../state/appStore";
import { serverProfile } from "../../state/teamP2Store";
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

let mode: "transient-retry" | "stale-a-404" | "profile-ui-switch" | "profile-ui-switch-fail" = "transient-retry";
let transientFailOnce = true;
let spaceADetailGate: Deferred<Response> | null = null;
let profileSaveAGate: Deferred<Response> | null = null;
let profileSaveAHitCount = 0;
const releaseAck = signal(0);

async function flushAsyncTasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 15));
  releaseAck.update((n) => n + 1);
}

const patch = signal("none");
const linkHit = signal("none");
let scenario = "";
let countA = 0;
const gate = makeDeferred<void>();
host.on<{ scenario: string }>("scenario", msg => { scenario = msg.scenario; });
host.on<{ id: string }>("switchSpace", async msg => {
  await switchActiveSpace(msg.id);
});
host.on("settle", () => { void flushAsyncTasks(); });
host.on("releaseLink", () => {
  gate.resolve();
  void flushAsyncTasks();
});

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();

  const links = url.match(/spaces\/space-([ab])\/share-links$/);
  if (links) {
    const space = links[1];
    if (method === "POST") {
      linkHit.set("generate");
      await gate.promise;
      return jsonResponse({ id: "new-a", url: "https://example.invalid/A-created", code: "A-created" });
    }
    const first = space === "a" && ++countA === 1;
    if (space === "b" && scenario === "cached") {
      linkHit.set("waiting-b");
      await gate.promise;
    }
    if (first && scenario !== "generate") linkHit.set(scenario);
    if (first && scenario === "return") await gate.promise;
    const id = space === "b" ? "B" : first ? "A-old" : "A-new";
    return jsonResponse([{ id, role: "member", code: id, url: "https://example.invalid/" + id }]);
  }
  if (url.endsWith("/team/v1/me/profile") && method === "PATCH") {
    profileSaveAHitCount += 1;
    const body = init?.body ? (JSON.parse(String(init.body)) as { display_name?: string }) : {};
    const auth = (init?.headers as Record<string, string>)?.Authorization;
    const owner = auth === "Bearer tok-user-a" ? "user-a" : auth === "Bearer tok-user-b" ? "user-b" : "unknown";
    patch.set(owner + ":" + body.display_name);
    if ((mode === "profile-ui-switch" || mode === "profile-ui-switch-fail") && profileSaveAGate && profileSaveAHitCount === 1) {
      return profileSaveAGate.promise;
    }
    return jsonResponse({ display_name: body.display_name ?? "", avatar: "", avatar_missing: false });
  }

  const spaceMatch = url.match(/\/team\/v1\/spaces\/(space-[ab])(\/members)?$/);
  if (spaceMatch) {
    const spId = spaceMatch[1];
    const isMembers = Boolean(spaceMatch[2]);
    if (mode === "transient-retry" && spId === "space-a") {
      if (!isMembers && transientFailOnce) {
        transientFailOnce = false;
        return jsonResponse({ error: "Service Unavailable" }, 503);
      }
      if (isMembers) {
        return jsonResponse([{ user_id: "u-alpha", username: "alpha-u", display_name: "Alpha Member", role: "owner" }]);
      }
      return jsonResponse({ id: "space-a", name: "Team Alpha", slug: "alpha", role: "owner", issue_prefix: "ALP" });
    }
    if (mode === "stale-a-404" && spId === "space-a") {
      if (!isMembers && spaceADetailGate) {
        return spaceADetailGate.promise;
      }
      if (isMembers) {
        return jsonResponse([{ user_id: "u-alpha", username: "alpha-u", display_name: "Alpha Member", role: "owner" }]);
      }
    }
    if (spId === "space-a") {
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

host.on<{ mode: "transient-retry" | "stale-a-404" | "profile-ui-switch" | "profile-ui-switch-fail" }>("configure", (msg) => {
  mode = msg.mode;
  transientFailOnce = true;
  profileSaveAHitCount = 0;
  releaseAck.set(0);
  spaceADetailGate = msg.mode === "stale-a-404" ? makeDeferred<Response>() : null;
  profileSaveAGate =
    msg.mode === "profile-ui-switch" || msg.mode === "profile-ui-switch-fail" ? makeDeferred<Response>() : null;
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

host.on("releaseSpaceA404", () => {
  spaceADetailGate?.resolve(jsonResponse({ detail: "not found" }, 404));
  void flushAsyncTasks();
});

host.on("switchToAccountB", () => {
  bumpAuthEpoch();
  credentials.set(makeCreds("user-b", "Account B"));
  serverProfile.set({ display_name: "Account B", avatar: "", avatar_missing: false });
});

host.on("logoutAccount", () => {
  bumpAuthEpoch();
  resetAccountScopedStores();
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
    <Text>{'patch:' + patch()}</Text>
    <Text>{'hit:' + linkHit()}</Text>
    <Text>{'invite:' + (spaceInviteUrl().includes("A-created") ? "A-created" : "clean")}</Text>
    <Text testID="isolation-probe-ack" style={{ fontSize: 1, opacity: 0 }}>
      {`ack:${releaseAck()}`}
    </Text>
  </View>
));
