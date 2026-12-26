import { host, mount } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppShell } from "../../app/AppShell";
import { setNativeStoreForTesting } from "../../state/app/coreSignals";
import {
  activeSpaceId,
  appMode,
  bootstrapApp,
  rightSidebarOpen,
  settingsOpen,
  settingsScope,
  settingsTab,
  spaces,
} from "../../state/appStore";
import * as appStore from "../../state/appStore";
import { applyVisualParityFixture } from "./applyParityFixtures";

bootstrapApp();

const db = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(db);

applyVisualParityFixture("populated", "cindy-dark");
rightSidebarOpen.set(false);

const INITIAL_SPACES = [
  { id: "space-a", name: "Team Alpha", slug: "team-alpha", issue_prefix: "ALP", role: "owner" as const, pinned: true },
  { id: "space-b", name: "Team Beta", slug: "team-beta", issue_prefix: "BET", role: "member" as const, pinned: false },
  { id: "space-guest", name: "Guest Portal Space", slug: "guest-portal", issue_prefix: "GST", role: "guest" as const, pinned: false },
];

spaces.set(INITIAL_SPACES);
activeSpaceId.set("space-a");
appMode.set("solo");
settingsOpen.set(false);
settingsScope.set("app");
settingsTab.set("general");

host.on<{ mode?: "solo" | "team"; spaceId?: string }>("setContext", (msg) => {
  if (msg?.mode === "solo" || msg?.mode === "team") {
    appMode.set(msg.mode);
  }
  if (typeof msg?.spaceId === "string") {
    activeSpaceId.set(msg.spaceId);
  }
});

host.on<{ spaceId: string; tab?: string }>("openDirectTeamSettings", (msg) => {
  const fn = (appStore as Record<string, unknown>).openTeamSpaceSettings as
    | ((spaceId: string, tab?: string) => boolean)
    | undefined;
  if (typeof fn === "function") {
    fn(msg.spaceId, msg.tab);
  } else {
    settingsScope.set("team");
    settingsOpen.set(true);
  }
});

host.on<{ spaceId: string }>("removeSpace", (msg) => {
  spaces.set(spaces().filter((s) => s.id !== msg.spaceId));
});

host.on("restoreSpaces", () => {
  spaces.set(INITIAL_SPACES);
});

mount(() => <AppShell />);
