/**
 * INPUT:  Mocked Execution Node JSON-RPC responses injected via `nsh/test` `open({ network })`.
 * OUTPUT: Minimal mountable NSH harness hosting `SoloWorkspace` to verify DIFF-001 & H-1 UI state
 *         transitions (error with real message -> retry -> empty -> retry -> hydrated stream,
 *         engine switch on 0-message remote session without stuck loading, and true draft -> NewChatHomeView).
 * POS:    Headless UI E2E fixture for `src/protocol/soloHistoryRecovery.test.ts`.
 */
import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { SoloWorkspace } from "../../features/solo/SoloWorkspace";
import { initI18n } from "../../i18n";
import { initThemeSystem } from "../../theme/themeStore";
import {
  connectionMode,
  createSoloSession,
  credentials,
  hydratingSessionIds,
  hydrationStateBySession,
  messagesBySession,
  resetAccountScopedStores,
  selectSoloSession,
  sessions,
  setSessionEngine,
  workspaces,
} from "../../state/appStore";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../../state/app/coreSignals";
import { BeatriceStore } from "beatrice-native";

initI18n();
initThemeSystem();

const memStore = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(memStore);

function seedRealHarnessState(): void {
  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set({
    controlPlaneUrl: "https://cp.test",
    nodeId: "node-1",
    nodeUrl: "https://node.test",
    nodeAccessToken: "tok-harness",
    nodeExpiresAt: Date.now() + 3600_000,
    userId: "u-harness",
    username: "alice",
    displayName: "Alice",
  });
  workspaces.set([
    {
      id: "ws-repo",
      name: "beatrice-client-nsh",
      kind: "awb",
      rootUri: "awb://beatrice-client-nsh",
      updatedAt: 1000,
    },
  ]);
  sessions.set([
    {
      id: "sess-remote-1",
      workspaceId: "ws-repo",
      title: "beatrice-client-nsh项目改进建议",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      serverSessionId: "srv-remote-1",
      resumeId: "res-remote-1",
      updatedAt: 1000,
    },
  ]);
  messagesBySession.set({ "sess-remote-1": [] });
  createSoloSession("ws-repo");
}

seedRealHarnessState();

export default function SoloHistoryRecoveryHarness() {
  return (
    <View testID="solo-history-harness" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <View style={{ flexDirection: "row", gap: 6, padding: 6 }}>
        <Button
          testID="harness-open-remote-session"
          onPress={() => selectSoloSession("sess-remote-1")}
        >
          <Text>Open Remote</Text>
        </Button>
        <Button
          testID="harness-open-new-draft"
          onPress={() => createSoloSession("ws-repo")}
        >
          <Text>New Draft</Text>
        </Button>
        <Button
          testID="harness-switch-engine-codex"
          onPress={() => setSessionEngine("codex")}
        >
          <Text>Switch Codex</Text>
        </Button>
        <Button
          testID="harness-enter-loading-state"
          onPress={() => {
            messagesBySession.set({ ...messagesBySession(), "sess-remote-1": [] });
            hydratingSessionIds.set({ ...hydratingSessionIds(), "sess-remote-1": true });
            hydrationStateBySession.set({
              ...hydrationStateBySession(),
              "sess-remote-1": {
                status: "loading",
                updatedAt: Date.now(),
                bindingKey: "ws-repo|claude-code|srv-remote-1|res-remote-1",
              },
            });
          }}
        >
          <Text>Loading</Text>
        </Button>
      </View>
      <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
        <SoloWorkspace />
      </View>
    </View>
  );
}

mount(() => <SoloHistoryRecoveryHarness />);
