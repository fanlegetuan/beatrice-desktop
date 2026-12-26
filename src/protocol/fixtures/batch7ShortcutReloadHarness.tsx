/**
 * INPUT:  Host messages driving shortcut rebinds, Storage inspection, and account switch/rehydrate.
 * OUTPUT: Real `<AppShell />` harness verifying live keyboard dispatch (`Mod+/` vs `Mod+K`) after
 *         chain/swap reassignments survive persistence and `hydrateSettingsP1ForAccount` reload.
 * POS:    Test fixture (`src/protocol/fixtures/`) for `batch7FinalEdge.test.ts`.
 */
import { host, mount, signal, Storage, Text, View } from "nsh";
import { AppShell } from "../../app/AppShell";
import { sidebarSearchFocused } from "../../components/sidebar/SidebarTopNav";
import { initI18n } from "../../i18n";
import {
  activeSessionId,
  activeWorkspaceId,
  appMode,
  connectionMode,
  leftSidebarCollapsed,
  messagesBySession,
  sessions,
  settingsOpen,
  workspaces,
} from "../../state/app/coreSignals";
import { commandPaletteOpen } from "../../state/commandPaletteStore";
import { homeUsageDashboardEnabled, soloView } from "../../state/m3Store";
import { scopedStorageKey, setActivePersistenceOwner } from "../../state/persistence";
import {
  effectiveShortcutCombo,
  hydrateSettingsP1ForAccount,
  resetSettingsP1State,
  setShortcutOverrideAction,
  shortcutOverrides,
} from "../../state/settingsP1Store";
import { initThemeSystem } from "../../theme/themeStore";

initI18n();
initThemeSystem();
homeUsageDashboardEnabled.set(false);

const stateTick = signal(0);
let lastStoredOverrides: Record<string, string | null> | null = null;

function seedSolo(): void {
  const now = Date.now();
  connectionMode.set("demo");
  appMode.set("solo");
  soloView.set("chat");
  settingsOpen.set(false);
  leftSidebarCollapsed.set(false);
  workspaces.set([
    { id: "ws-main", name: "alpha-project", kind: "awb", rootUri: "awb://ws-main", updatedAt: now },
  ]);
  sessions.set([
    {
      id: "sess-1",
      workspaceId: "ws-main",
      title: "Shortcut Swap Session",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      updatedAt: now,
    },
  ]);
  messagesBySession.set({ "sess-1": [] });
  activeWorkspaceId.set("ws-main");
  activeSessionId.set("sess-1");
}

seedSolo();

host.on("apply-swap-and-reload", async (raw) => {
  const { owner, otherOwner, mode } = raw as {
    owner: string;
    otherOwner: string;
    mode: "chain" | "swap";
  };
  const key = scopedStorageKey("appShortcuts.v1", owner)!;
  resetSettingsP1State();
  setActivePersistenceOwner(owner);
  setShortcutOverrideAction("command-palette", "Mod+/");
  setShortcutOverrideAction("solo-sidebar-search", "Mod+Shift+9");
  if (mode === "swap") {
    setShortcutOverrideAction("toggle-sidebar", "Mod+K");
    setShortcutOverrideAction("solo-sidebar-search", "Mod+B");
  }
  await new Promise((r) => setTimeout(r, 25));
  const rawJson = await Storage.getItem(key);
  lastStoredOverrides = rawJson ? (JSON.parse(rawJson).overrides ?? null) : null;

  // Switch away to other account, confirm clean state, then return & hydrate original account.
  setActivePersistenceOwner(otherOwner);
  await hydrateSettingsP1ForAccount(otherOwner);
  setActivePersistenceOwner(owner);
  await hydrateSettingsP1ForAccount(owner);
  await Storage.removeItem(key);
  stateTick.set(stateTick() + 1);
});

function Harness() {
  const probe = () => {
    stateTick();
    return JSON.stringify({
      focused: sidebarSearchFocused(),
      commandPaletteOpen: commandPaletteOpen(),
      leftSidebarCollapsed: leftSidebarCollapsed(),
      paletteCombo: effectiveShortcutCombo("command-palette"),
      searchCombo: effectiveShortcutCombo("solo-sidebar-search"),
      toggleSidebarCombo: effectiveShortcutCombo("toggle-sidebar"),
      overrides: shortcutOverrides(),
      lastStoredOverrides,
    });
  };
  return (
    <View style={{ flex: 1, width: "100%", height: "100%" }}>
      <AppShell />
      <Text testID="b7-shortcut-reload-state" style={{ fontSize: 1, height: 1, opacity: 0.01 }}>
        {probe()}
      </Text>
    </View>
  );
}

mount(Harness);
