/**
 * [INPUT]: Automation form reactive signals, workspace options, templates, engine capabilities, and submit/cancel callbacks.
 * [OUTPUT]: Upstream-aligned 760px centered Create/Edit Automation modal (`ScheduleFormDialog.tsx`) preserving all `auto-new-*` testIDs and SSH capability gates.
 * [POS]: Modal dialog child of `AutomationsView.tsx` in `src/features/solo/`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View, cleanup, effect, signal, untracked } from "nsh";
import { Button, Dialog, Input, type SelectItem } from "nsh/base";
import { Icon } from "../../components/Icon";
import { pushModalEscape } from "../../components/ui/modalEscapeRegistry";
import { tr } from "../../i18n";
import { isSshWorkspaceUri } from "../../protocol/capabilityGates";
import { capabilitiesByEngine, listedSessions, sessions, workspaces } from "../../state/appStore";
import type { AutomationTemplateItem } from "../../state/m3Store";
import { ensureModelCatalog, modelCatalogState } from "../../state/modelCatalogStore";
import { modalOverlayColor, themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine } from "../../transport/types";
import type { AutomationTiming } from "./AutomationTiming";
import {
  AutomationScheduleFields,
  type AutomationRunSessionMode,
  type AutomationTriggerMode,
} from "./AutomationScheduleFields";
import { AutomationPromptSection } from "./AutomationPromptToolbar";
import {
  AutomationTemplateGallery,
  workspaceBasename,
} from "./AutomationsSubpanels";

type TriggerMode = AutomationTriggerMode;
type RunSessionMode = AutomationRunSessionMode;

/** Centered 760px Create/Edit automation modal mirroring upstream `ScheduleFormDialog.tsx` (`#01–#02`). */
export function AutomationFormPanel(props: {
  open: () => boolean;
  editing: () => boolean;
  formName: () => string;
  onNameChange: (v: string) => void;
  formWsUri: () => string;
  onWsUriChange: (v: string) => void;
  wsOptions: () => SelectItem[];
  formEngine: () => AgentEngine;
  onEngineChange: (v: AgentEngine) => void;
  formMode: () => "agent" | "script";
  onModeChange: (v: "agent" | "script") => void;
  formFastMode: () => boolean;
  onFastModeToggle: () => void;
  formModel?: () => string | null;
  onModelChange?: (v: string | null) => void;
  formEffort?: () => string | null;
  onEffortChange?: (v: string | null) => void;
  formTimeoutSeconds?: () => string;
  onTimeoutSecondsChange?: (v: string) => void;
  formTriggerMode?: () => TriggerMode;
  onTriggerModeChange?: (v: TriggerMode) => void;
  formRunOnce?: () => boolean;
  onRunOnceChange?: (v: boolean) => void;
  formRunSessionMode?: () => RunSessionMode;
  onRunSessionModeChange?: (v: RunSessionMode) => void;
  formBoundSessionId?: () => string | null;
  onBoundSessionIdChange?: (v: string | null) => void;
  onOpenBoundSession?: (sessionId: string) => void;
  formSilentIfNoop?: () => boolean;
  onSilentIfNoopChange?: (v: boolean) => void;
  formCron: () => string;
  onCronChange: (v: string) => void;
  timing: () => AutomationTiming;
  onTimingChange: (patch: Partial<AutomationTiming>) => void;
  formPrompt: () => string;
  onPromptChange: (v: string) => void;
  formPreHook: () => string;
  onPreHookChange: (v: string) => void;
  formError: () => string | null;
  submitting?: () => boolean;
  hostRunning: () => boolean;
  onToggleHost: () => void;
  templates: () => AutomationTemplateItem[];
  onSelectTemplate: (tpl: AutomationTemplateItem) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const isSsh = () => isSshWorkspaceUri(props.formWsUri());
  const isScript = () => !isSsh() && props.formMode() === "script";

  const modalTab = signal<"form" | "gallery">("form");
  const localTriggerMode = signal<TriggerMode>("automatic");
  const localRunSessionMode = signal<RunSessionMode>("fresh");
  const localBoundSessionId = signal<string | null>(null);
  const rememberedBoundSessionId = signal<string | null>(null);
  const localRunOnce = signal(false);
  const localSilentIfNoop = signal(false);
  const preHookEnabled = signal(false);
  const cronEditorOpen = signal(false);
  const promptExpanded = signal(false);
  const localSelectedModelId = signal<string | null>(null);
  const localSelectedEffort = signal<string | null>(null);
  const localTimeoutSeconds = signal<string>("");

  const triggerMode = () => (props.formTriggerMode ? props.formTriggerMode() : localTriggerMode());
  const setTriggerMode = (v: TriggerMode) => {
    if (props.onTriggerModeChange) props.onTriggerModeChange(v);
    else localTriggerMode.set(v);
  };
  const boundSessionId = () =>
    props.formBoundSessionId ? props.formBoundSessionId() : localBoundSessionId();
  const setBoundSessionId = (v: string | null) => {
    if (v) rememberedBoundSessionId.set(v);
    if (props.onBoundSessionIdChange) props.onBoundSessionIdChange(v);
    else localBoundSessionId.set(v);
  };
  const runSessionMode = () => (props.formRunSessionMode ? props.formRunSessionMode() : localRunSessionMode());
  const setRunSessionMode = (v: RunSessionMode) => {
    const prev = runSessionMode();
    const curBound = boundSessionId();
    if (prev === "bound" && curBound) {
      rememberedBoundSessionId.set(curBound);
    }
    if (props.onRunSessionModeChange) props.onRunSessionModeChange(v);
    else localRunSessionMode.set(v);
    if (v === "bound" && !curBound && rememberedBoundSessionId()) {
      setBoundSessionId(rememberedBoundSessionId());
    }
  };
  const activeSoloSessions = () =>
    listedSessions().filter((s) => !s.archived && !s.ephemeralDraft);
  const boundSessionObj = () => {
    const id = boundSessionId();
    return id ? (sessions().find((s) => s.id === id) ?? null) : null;
  };
  const boundSessionValid = () => {
    const s = boundSessionObj();
    return Boolean(s && !s.archived);
  };
  const boundSessionOptions = (): SelectItem[] => {
    const list: SelectItem[] = activeSoloSessions().map((s) => ({
      value: s.id,
      title: `${s.title} · ${s.engine === "codex" ? "Codex" : "Claude Code"}`,
    }));
    const curId = boundSessionId();
    if (curId && !list.some((opt) => opt.value === curId)) {
      const existing = boundSessionObj();
      list.unshift({
        value: curId,
        title: `${existing ? existing.title : curId} (${tr("auto.boundUnavailable")})`,
      });
    }
    return list;
  };
  const runOnce = () => (props.formRunOnce ? props.formRunOnce() : localRunOnce());
  const setRunOnce = (v: boolean) => {
    if (props.onRunOnceChange) props.onRunOnceChange(v);
    else localRunOnce.set(v);
  };
  const silentIfNoop = () => (props.formSilentIfNoop ? props.formSilentIfNoop() : localSilentIfNoop());
  const setSilentIfNoop = (v: boolean) => {
    if (props.onSilentIfNoopChange) props.onSilentIfNoopChange(v);
    else localSilentIfNoop.set(v);
  };
  const selectedModelId = () => (props.formModel ? props.formModel() : localSelectedModelId());
  const setSelectedModelId = (v: string | null) => {
    if (props.onModelChange) props.onModelChange(v);
    else localSelectedModelId.set(v);
  };
  const selectedEffort = () => (props.formEffort ? props.formEffort() : localSelectedEffort());
  const setSelectedEffort = (v: string | null) => {
    if (props.onEffortChange) props.onEffortChange(v);
    else localSelectedEffort.set(v);
  };
  const timeoutSecondsDraft = () =>
    props.formTimeoutSeconds ? props.formTimeoutSeconds() : localTimeoutSeconds();
  const setTimeoutSecondsDraft = (v: string) => {
    const clean = v.replace(/[^\d]/g, "");
    if (props.onTimeoutSecondsChange) props.onTimeoutSecondsChange(clean);
    else localTimeoutSeconds.set(clean);
  };

  function resetTransientState(): void {
    modalTab.set("form");
    cronEditorOpen.set(false);
    promptExpanded.set(false);
    preHookEnabled.set(false);
  }

  function handleCancel(): void {
    resetTransientState();
    props.onCancel();
  }

  let releaseEscape: (() => void) | null = null;
  effect(() => {
    const isOpen = props.open();
    if (releaseEscape) {
      releaseEscape();
      releaseEscape = null;
    }
    if (isOpen) {
      releaseEscape = pushModalEscape("auto-form-dialog", () => {
        if (!props.open()) return false;
        if (promptExpanded()) {
          promptExpanded.set(false);
          return true;
        }
        handleCancel();
        return true;
      });
    }
  });
  cleanup(() => {
    if (releaseEscape) {
      releaseEscape();
      releaseEscape = null;
    }
  });

  const isPreHookVisible = () =>
    !isSsh() && (preHookEnabled() || props.formPreHook().trim().length > 0);

  const isDialogueWs = () => {
    const uri = props.formWsUri().trim();
    return uri === "" || uri === "awb://default";
  };

  const wsDisplayLabel = () => {
    const uri = props.formWsUri().trim();
    if (!uri) return isScript() ? tr("auto.selectProject") : tr("newChat.folderPicker.dialogue");
    if (uri === "awb://default") return tr("newChat.folderPicker.dialogue");
    const match = workspaces().find((w) => w.rootUri === props.formWsUri());
    if (match?.name) return match.name;
    return workspaceBasename(props.formWsUri()) || props.formWsUri();
  };

  const engineCaps = () => capabilitiesByEngine()[props.formEngine()];
  const engineModels = () => engineCaps()?.availableModels ?? [];
  effect(() => {
    const engine = props.formEngine();
    if (props.open()) untracked(() => void ensureModelCatalog(engine));
  });

  const availableEffortLevels = (): string[] => {
    const chosenId = selectedModelId();
    const models = engineModels();
    const defaultId = engineCaps()?.defaultModel;
    const found =
      (chosenId ? models.find((m) => m.id === chosenId) : null) ??
      (defaultId ? models.find((m) => m.id === defaultId) : null) ??
      models[0];
    const fromModel = found?.effortLevels ?? [];
    if (fromModel.length > 0) return fromModel;
    return engineCaps()?.effortLevels ?? [];
  };

  const effortOptions = (): SelectItem[] => [
    { value: "__default__", title: tr("auto.effortDefault") },
    ...availableEffortLevels().map((lvl) => ({ value: lvl, title: lvl })),
  ];

  const activeModelDisplay = () => {
    const chosenId = selectedModelId();
    if (runSessionMode() === "bound" && !chosenId) {
      return tr("auto.boundFollowTask");
    }
    const models = engineModels();
    if (chosenId) return models.find((m) => m.id === chosenId)?.label || chosenId;
    const found = models.find((m) => m.id === engineCaps()?.defaultModel) ?? models[0];
    if (found) return found.label || found.id;
    return tr(
      modelCatalogState()[props.formEngine()].loading
        ? "common.loading"
        : "newChat.modelSelector.trigger.placeholder",
    );
  };

  const modelOptions = (): SelectItem[] => {
    const followOpt: SelectItem[] =
      runSessionMode() === "bound" ? [{ value: "__follow__", title: tr("auto.boundFollowTask") }] : [];
    const models = engineModels();
    const prefix = props.formEngine() === "codex" ? "Codex" : "Claude Code";
    return [...followOpt, ...models.map((m) => ({ value: m.id, title: `${prefix} · ${m.label || m.id}` }))];
  };

  const defaultModelValue = () =>
    runSessionMode() === "bound" ? "__follow__" : (engineCaps()?.defaultModel || (modelOptions()[0]?.value ?? ""));

  const segmentedTrackStyle = () => ({
    height: 34,
    flexShrink: 0,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 2,
    borderRadius: RADIUS.full,
    backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
    padding: 3,
  });

  function segmentItemStyle(active: boolean) {
    return {
      height: 28,
      paddingHorizontal: 12,
      borderRadius: RADIUS.full,
      borderWidth: 1,
      borderColor: active
        ? themeColor("confirm-btn-secondary-border", tokens().borderDefault)
        : "transparent",
      backgroundColor: active
        ? themeColor("cmd-palette-bg", tokens().surfaceElevated)
        : "transparent",
      alignItems: "center" as const,
      justifyContent: "center" as const,
    };
  }

  function segmentTextStyle(active: boolean) {
    return {
      fontSize: FONT.xs,
      fontWeight: WEIGHT.medium,
      color: active
        ? themeColor("msg-assistant-text", tokens().textPrimary)
        : themeColor("cmd-palette-item-meta", tokens().textSecondary),
    };
  }

  const labelStyle = () => ({
    fontSize: FONT.xs,
    lineHeight: 16,
    color: themeColor("cmd-palette-item-meta", tokens().textSecondary),
  });

  return (
    <If when={props.open()}>
      <Dialog
        testID="auto-form-dialog"
        open={props.open()}
        role="dialog"
        animation="fade"
        accessibilityLabel={props.editing() ? tr("auto.editTitle") : tr("auto.createTitle")}
        onOpenChange={({ open }) => {
          if (!open) {
            if (promptExpanded()) {
              promptExpanded.set(false);
            } else {
              handleCancel();
            }
          }
        }}
        backdropStyle={{ backgroundColor: modalOverlayColor() }}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          alignItems: "center",
          justifyContent: "center",
          padding: 16,
          pointerEvents: "box-none",
        }}
      >
        <View
          testID="auto-form-panel"
          style={{
            width: 760,
            maxWidth: "96%",
            maxHeight: "94%",
            borderRadius: RADIUS["2xl"],
            borderWidth: 1,
            borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
            backgroundColor: themeColor("confirm-bg", tokens().surfaceElevated),
            boxShadow: themeShadow("softPanel"),
            overflow: "hidden",
            pointerEvents: "auto",
          }}
        >
          {/* Header (72px): title + subtitle left, Blank / Guide segmented pill + Close X right */}
          <View
            style={{
              minHeight: 64,
              flexShrink: 0,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["4"],
              paddingTop: 18,
              paddingBottom: 10,
              paddingLeft: 24,
              paddingRight: 16,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text
                style={{
                  fontSize: 22,
                  lineHeight: 28,
                  fontWeight: WEIGHT.medium,
                  color: themeColor("msg-assistant-text", tokens().textPrimary),
                }}
              >
                {props.editing() ? tr("auto.editTitle") : tr("auto.createTitle")}
              </Text>
              <Text
                style={{
                  fontSize: FONT["13"],
                  lineHeight: 19,
                  color: themeColor("cmd-palette-item-meta", tokens().textSecondary),
                }}
              >
                {tr("auto.modalSubtitle")}
              </Text>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], flexShrink: 0 }}>
              <If when={!props.editing()}>
                <View style={segmentedTrackStyle()}>
                  <Button
                    testID="auto-modal-tab-blank"
                    onPress={() => modalTab.set("form")}
                    style={segmentItemStyle(modalTab() === "form")}
                  >
                    <Text style={segmentTextStyle(modalTab() === "form")}>
                      {tr("auto.modalTabBlank")}
                    </Text>
                  </Button>
                  <Button
                    testID="auto-modal-tab-templates"
                    onPress={() => modalTab.set("gallery")}
                    style={segmentItemStyle(modalTab() === "gallery")}
                  >
                    <Text style={segmentTextStyle(modalTab() === "gallery")}>
                      {tr("auto.modalTabGuide")}
                    </Text>
                  </Button>
                </View>
              </If>

              <Button
                testID="auto-form-cancel"
                accessibilityLabel={tr("common.cancel")}
                onPress={handleCancel}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: RADIUS.full,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="x" size={16} color={themeColor("cmd-palette-item-meta", tokens().textSecondary)} />
              </Button>
            </View>
          </View>

          <If
            when={!props.editing() && modalTab() === "gallery"}
            else={
              <Scroll
                style={{ flexShrink: 1, minHeight: 0 }}
                contentStyle={{
                  paddingHorizontal: 24,
                  paddingTop: 8,
                  paddingBottom: 18,
                  gap: 14,
                }}
              >
                <If when={props.formError()}>
                  {(err) => (
                    <View
                      testID="auto-form-error"
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 9,
                        borderRadius: RADIUS.lg,
                        borderWidth: 1,
                        borderColor: tokens().destructive,
                        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      }}
                    >
                      <Text style={{ fontSize: FONT["13"], color: tokens().destructive }}>{err()}</Text>
                    </View>
                  )}
                </If>

                {/* 1. Title */}
                <View style={{ gap: SPACE["2"] }}>
                  <Text style={labelStyle()}>{tr("auto.fieldTitle")}</Text>
                  <View
                    style={{
                      height: 44,
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("settings-input-border", tokens().borderDefault),
                      backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                      paddingHorizontal: 16,
                      justifyContent: "center",
                    }}
                  >
                    <Input
                      autoCorrect={false}
                      testID="auto-new-name"
                      value={props.formName()}
                      placeholder={tr("auto.namePlaceholder")}
                      onChange={({ value }) => props.onNameChange(value)}
                      style={{
                        borderWidth: 0,
                        backgroundColor: "transparent",
                        paddingHorizontal: 0,
                        paddingVertical: 0,
                        fontSize: FONT.sm,
                        color: themeColor("settings-input-text", tokens().textPrimary),
                        placeholderColor: themeColor("settings-input-placeholder", tokens().textTertiary),
                        caretColor: tokens().accentBg,
                      }}
                    />
                  </View>
                </View>

                <AutomationScheduleFields
                  isSsh={isSsh}
                  isScript={isScript}
                  formMode={props.formMode}
                  onModeChange={props.onModeChange}
                  triggerMode={triggerMode}
                  setTriggerMode={setTriggerMode}
                  cronEditorOpen={cronEditorOpen}
                  formCron={props.formCron}
                  onCronChange={props.onCronChange}
                  timing={props.timing}
                  onTimingChange={props.onTimingChange}
                  runOnce={runOnce}
                  setRunOnce={setRunOnce}
                  hostRunning={props.hostRunning}
                  onToggleHost={props.onToggleHost}
                  runSessionMode={runSessionMode}
                  setRunSessionMode={setRunSessionMode}
                  silentIfNoop={silentIfNoop}
                  setSilentIfNoop={setSilentIfNoop}
                  boundSessionId={boundSessionId}
                  setBoundSessionId={setBoundSessionId}
                  boundSessionObj={boundSessionObj}
                  boundSessionValid={boundSessionValid}
                  boundSessionOptions={boundSessionOptions}
                  onEngineChange={props.onEngineChange}
                  onClearSelectedModel={() => setSelectedModelId(null)}
                  onOpenBoundSession={props.onOpenBoundSession}
                />

                <AutomationPromptSection
                  editing={props.editing}
                  isSsh={isSsh}
                  isScript={isScript}
                  isPreHookVisible={isPreHookVisible}
                  onTogglePreHook={() => {
                    const next = !isPreHookVisible();
                    preHookEnabled.set(next);
                    if (!next) props.onPreHookChange("");
                  }}
                  formPreHook={props.formPreHook}
                  onPreHookChange={props.onPreHookChange}
                  promptExpanded={promptExpanded}
                  onTogglePromptExpanded={() => promptExpanded.set(!promptExpanded())}
                  formPrompt={props.formPrompt}
                  onPromptChange={props.onPromptChange}
                  formWsUri={props.formWsUri}
                  wsOptions={props.wsOptions}
                  onWsUriChange={props.onWsUriChange}
                  onDisablePreHook={() => preHookEnabled.set(false)}
                  isDialogueWs={isDialogueWs}
                  wsDisplayLabel={wsDisplayLabel}
                  timeoutSecondsDraft={timeoutSecondsDraft}
                  onTimeoutSecondsChange={setTimeoutSecondsDraft}
                  runSessionMode={runSessionMode}
                  boundSessionValid={boundSessionValid}
                  formEngine={props.formEngine}
                  onEngineChange={props.onEngineChange}
                  selectedModelId={selectedModelId}
                  onSelectedModelChange={setSelectedModelId}
                  modelOptions={modelOptions}
                  activeModelDisplay={activeModelDisplay}
                  defaultModelValue={defaultModelValue}
                  availableEffortLevels={availableEffortLevels}
                  effortOptions={effortOptions}
                  selectedEffort={selectedEffort}
                  onSelectedEffortChange={setSelectedEffort}
                  formFastMode={props.formFastMode}
                  onFastModeToggle={props.onFastModeToggle}
                  submitting={props.submitting}
                  onSubmit={props.onSubmit}
                />
              </Scroll>
            }
          >
            {/* Gallery tab (`新手帮助`) */}
            <Scroll
              style={{ height: 520, minHeight: 0 }}
              contentStyle={{ paddingHorizontal: 24, paddingTop: 10, paddingBottom: 22 }}
            >
              <AutomationTemplateGallery
                templates={props.templates}
                onSelect={(tpl) => {
                  props.onSelectTemplate(tpl);
                  modalTab.set("form");
                }}
              />
            </Scroll>
          </If>
        </View>
      </Dialog>
    </If>
  );
}
