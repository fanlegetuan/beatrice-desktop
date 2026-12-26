/**
 * Isolated test harness for `ModelSelector` in `unifiedPanel` mode (UnifiedModelPanel,
 * UnifiedModelRail, ModelConfigFlyout, EffortSlider, and Taffy non-collapsed scroll height).
 */
import { mount, signal, View } from "nsh";
import { ModelSelector } from "../../components/new-chat/ModelSelector";
import {
  agentKindOfEngine,
  type Effort,
} from "../../components/new-chat/unifiedModelSelectionModel";
import { initI18n } from "../../i18n";
import { createModelMemoryAccessors, resetModelPrefsState } from "../../state/modelPrefsStore";
import { initThemeSystem } from "../../theme/themeStore";
import { DEMO_CAPABILITIES } from "../../transport/mockScenario";
import type { AgentEngine } from "../../transport/types";

initI18n();
initThemeSystem();
resetModelPrefsState();

function UnifiedModelPanelHarness() {
  const engine = signal<AgentEngine>("claude-code");
  const modelId = signal("claude-sonnet-4-6");
  const effort = signal<Effort | null>("high");
  const fastMode = signal(false);
  const favUid = signal<string | null>(null);
  const memory = createModelMemoryAccessors();

  return (
    <View style={{ flex: 1, padding: 24, alignItems: "flex-start", justifyContent: "flex-end" }}>
      <ModelSelector
        testID="unified-harness-trigger"
        unifiedPanel
        scope="session"
        capabilitiesByEngine={DEMO_CAPABILITIES}
        engine={engine()}
        modelId={modelId()}
        effort={effort()}
        fastMode={fastMode()}
        modelMemory={memory}
        selectedFavoriteUid={favUid()}
        onSessionFavoriteAnchorChange={(uid) => favUid.set(uid)}
        onModelChange={(next) => modelId.set(next)}
        onEffortChange={(next) => effort.set(next)}
        onFastModeChange={(next) => fastMode.set(next)}
        sessionEngineFilter={{
          currentAgent: engine(),
          runtimeAgent: engine(),
          onCrossEngineSelect: (args) => {
            engine.set(args.targetAgent);
            modelId.set(args.modelId);
            if (args.effort) effort.set(args.effort);
            if (args.fast !== undefined) fastMode.set(args.fast);
            if (args.favoriteUid !== undefined) favUid.set(args.favoriteUid);
            return true;
          },
        }}
        onUnifiedSelect={(sel) => {
          engine.set(agentKindOfEngine(sel.engine));
          modelId.set(sel.modelId);
          if (sel.effort) effort.set(sel.effort);
          fastMode.set(sel.fast);
          favUid.set(sel.favoriteUid);
        }}
      />
    </View>
  );
}

mount(UnifiedModelPanelHarness);
