/**
 * [INPUT] NSH host 事件、合成账号及空间
 * [OUTPUT] 延迟空间请求、返回 404、模拟换号后的界面状态
 * [POS] reviewUI.test.ts 的隔离入口。所有网络响应在本地生成。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { host, mount, signal, Text, View } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppShell } from "../../app/AppShell";
import {
  credentials, connectionMode, bumpAuthEpoch, setNativeStoreForTesting,
} from "../../state/app/coreSignals";
import {
  activeSpaceId, appMode, bootstrapApp, openTeamSpaceSettings,
  rightSidebarOpen, settingsOpen, settingsScope, settingsSpaceId, settingsTab, spaces,
} from "../../state/appStore";
import { serverProfile } from "../../state/teamP2/orgSpaceP2Store";
import { spaceMembers, spaceDetailSnapshot } from "../../state/teamSpaceSettingsStore";
import { applyVisualParityFixture } from "./applyParityFixtures";

function user(id: string) {
  return {
    controlPlaneUrl: "https://cp.test", nodeId: "node-1", nodeUrl: "https://node.test",
    nodeAccessToken: "fake-" + id, nodeExpiresAt: Date.now() + 3600000,
    userId: id, username: id, displayName: id,
  };
}

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

let resume!: () => void;
const waitA = new Promise<void>(resolve => { resume = resolve; });
const result = signal("");
let scenario = "";
let hit = false;

// --- 提交 A 的昵称后，模拟登录代次和本地账号切换 ---
globalThis.fetch = (async (url: unknown, init?: { method?: string }) => {
  const path = String(url);
  if (scenario === "profile" && path.endsWith("/me/profile") && init?.method === "PATCH") {
    hit = true;
    bumpAuthEpoch();
    credentials.set(user("B"));
    serverProfile.set({ display_name: "B", avatar: "", avatar_missing: false });
    return reply({ display_name: "A-saved" });
  }

  // --- 空间 A 的请求由测试控制释放，空间 B 立即返回 ---
  const space = path.match(/\/spaces\/space-([ab])(\/members)?$/);
  if (!space) return reply([]);
  if (scenario === "race" && space[1] === "a") await waitA;
  if (space[2]) {
    const id = "only-" + space[1];
    return reply([{ user_id: id, username: id, display_name: id, role: "member" }]);
  }
  if (scenario === "gone") {
    hit = true;
    return reply({ detail: "not found" }, 404);
  }
  return reply({ id: "space-" + space[1], name: space[1], role: "owner" });
}) as typeof fetch;

bootstrapApp();
setNativeStoreForTesting(BeatriceStore.openPath(":memory:"));
applyVisualParityFixture("populated", "cindy-dark");
rightSidebarOpen.set(false);
spaces.set([
  { id: "space-a", name: "Alpha", slug: "alpha", issue_prefix: "ALP", role: "owner", pinned: true },
  { id: "space-b", name: "Beta", slug: "beta", issue_prefix: "BET", role: "member", pinned: false },
]);
activeSpaceId.set("space-a");
appMode.set("solo");
settingsOpen.set(false);
settingsScope.set("app");
settingsTab.set("general");

host.on<{ scenario: string }>("setup", msg => {
  scenario = msg.scenario;
  connectionMode.set("real");
  credentials.set(user("A"));
});
host.on<{ spaceId: string }>("openMembers", msg => {
  openTeamSpaceSettings(msg.spaceId, "members");
});
host.on("finishA", () => { resume(); });
host.on("sample", async () => {
  await new Promise<void>(resolve => setTimeout(resolve, 60));
  result.set("probe/" + JSON.stringify({
    hit, context: settingsSpaceId(), scope: settingsScope(), detail: spaceDetailSnapshot()?.id,
    member: spaceMembers()[0]?.user_id, user: credentials()?.userId,
    display: credentials()?.displayName, profile: serverProfile().display_name,
  }));
});
mount(() => <View style={{ flex: 1 }}><AppShell /><Text>{result()}</Text></View>);
