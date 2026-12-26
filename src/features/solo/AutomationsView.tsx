import { Scroll, Text, View, cleanup, signal } from "nsh";
import { Button, type SelectItem } from "nsh/base";
import { Icon } from "../../components/Icon";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { isSshWorkspaceUri, validateAutomationConfig } from "../../protocol/capabilityGates";
import { webhookEvents } from "../../protocol/soloWebhook";
import {
  activeWorkspace,
  capabilitiesByEngine,
  connectionMode,
  credentials,
  getAuthEpoch,
  isAuthEpochCurrent,
  refreshCurrentCredentials,
  runAutomationNow,
  runDueAutomations,
  selectSoloSession,
  sessions,
  workspaces,
} from "../../state/appStore";
import { patchAutomation, removeAutomation } from "../../state/app/automationActions";
import {
  automationTemplates,
  createAutomationAction,
  soloAutomations,
  soloView,
  type AutomationTemplateItem,
} from "../../state/m3Store";
import {
  assertPreRunHookCommandSyntax,
  schedulerHostRunning,
  schedulerPreRunHooks,
  schedulerRuns,
  setSchedulePreRunHook,
  toggleSchedulerHostLoop,
} from "../../state/schedulerHostStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine, SoloAutomationItem } from "../../transport/types";
import { AutomationFormPanel } from "./AutomationFormPanel";
import { DEFAULT_TIMING, timingOf, type AutomationTiming } from "./AutomationTiming";
import {
  AutomationRunHistoryPane,
  AutomationTaskListPane,
  AutomationTemplateGallery,
  type AutomationStatusFilter,
} from "./AutomationsSubpanels";

/**
 * Dedicated Solo Automations view mirroring upstream `SchedulerPage.tsx`:
 *   - 68px header bar (hides right CTA when empty; single `+ 新建自动化` CTA when populated)
 *   - Empty state: exact top-aligned `pt-12` (`48pt`) hero + `从模板开始` gallery (`maxWidth: 800`, `gap: 32`)
 *   - Populated state: `TaskListPane` (`300pt` left) + `RunHistoryPane` (`flex: 1` right)
 */
export function AutomationsView() {
  const tokens = () => activeTheme().tokens;
  const formName = signal("");
  const formWsUri = signal(activeWorkspace()?.rootUri ?? "awb://beatrice-client-nsh");
  const formEngine = signal<AgentEngine>("claude-code");
  const formModel = signal<string | null>(null);
  const formEffort = signal<string | null>(null);
  const formMode = signal<"agent" | "script">("agent");
  const formTimeoutSeconds = signal<string>("");
  const formFastMode = signal(false);
  const formTriggerMode = signal<"automatic" | "manually" | "webhook">("automatic");
  const formRunOnce = signal(false);
  const formRunSessionMode = signal<"fresh" | "persistent" | "bound">("fresh");
  const formBoundSessionId = signal<string | null>(null);
  const formSilentIfNoop = signal(false);
  const formCron = signal("0 9 * * *");
  const formTiming = signal<AutomationTiming>(DEFAULT_TIMING);
  const formPrompt = signal("");
  const formPreHook = signal("");
  const formError = signal<string | null>(null);
  const formSubmitting = signal(false);
  const createOpen = signal(false);
  const editingId = signal<string | null>(null);
  const selectedId = signal<string | null>(null);
  const statusFilter = signal<AutomationStatusFilter>("all");
  let submitGen = 0;

  cleanup(() => {
    submitGen += 1;
  });

  const wsOptions = (): SelectItem[] => {
    const isScriptMode = formMode() === "script";
    return workspaces()
      .filter((w) => !isScriptMode || w.rootUri !== "awb://default")
      .map((w) => ({ value: w.rootUri, title: `${w.name} (${w.kind})` }));
  };

  const filteredAutomations = () => {
    const f = statusFilter();
    return soloAutomations().filter((item) => {
      if (f === "active") return item.enabled;
      if (f === "paused") return !item.enabled;
      return true;
    });
  };

  const activeSelection = (): SoloAutomationItem | null => {
    const list = filteredAutomations();
    if (list.length === 0) return null;
    const cur = selectedId();
    return list.find((a) => a.id === cur) ?? list[0];
  };

  const runsForSelected = () => {
    const sel = activeSelection();
    if (!sel) return [];
    return schedulerRuns().filter((r) => r.scheduleId === sel.id);
  };

  function sanitizeForWorkspace(wsUri: string): void {
    if (isSshWorkspaceUri(wsUri)) {
      formMode.set("agent");
      formPreHook.set("");
    }
  }

  function handleWorkspaceChange(nextUri: string): void {
    submitGen += 1;
    formSubmitting.set(false);
    formError.set(null);
    formWsUri.set(nextUri);
    sanitizeForWorkspace(nextUri);
  }

  function resetForm(prefillWs?: string): void {
    submitGen += 1;
    formSubmitting.set(false);
    editingId.set(null);
    formError.set(null);
    formName.set("");
    const wsUri = prefillWs ?? activeWorkspace()?.rootUri ?? "awb://beatrice-client-nsh";
    formWsUri.set(wsUri);
    formEngine.set("claude-code");
    formModel.set(null);
    formEffort.set(null);
    formMode.set("agent");
    formTimeoutSeconds.set("");
    formFastMode.set(false);
    formTriggerMode.set("automatic");
    formRunOnce.set(false);
    formRunSessionMode.set("fresh");
    formBoundSessionId.set(null);
    formSilentIfNoop.set(false);
    formCron.set("0 9 * * *");
    formTiming.set(DEFAULT_TIMING);
    formPrompt.set("");
    formPreHook.set("");
    sanitizeForWorkspace(wsUri);
  }

  function openCreateForm(prefillWs?: string): void {
    resetForm(prefillWs);
    createOpen.set(true);
  }

  function openTemplateForm(tpl: AutomationTemplateItem): void {
    resetForm();
    formName.set(tpl.name);
    formCron.set(tpl.cron);
    formPrompt.set(tpl.prompt);
    formEngine.set(tpl.engine ?? "claude-code");
    sanitizeForWorkspace(formWsUri());
    createOpen.set(true);
  }

  function openEditForm(item: SoloAutomationItem): void {
    submitGen += 1;
    formSubmitting.set(false);
    editingId.set(item.id);
    formError.set(null);
    formName.set(item.name);
    formWsUri.set(item.workspaceUri);
    formEngine.set(item.engine);
    formModel.set(item.model ?? null);
    formEffort.set(item.effort ?? null);
    formMode.set(item.mode);
    formTimeoutSeconds.set(
      typeof item.timeoutSeconds === "number" && item.timeoutSeconds > 0
        ? String(item.timeoutSeconds)
        : "",
    );
    formFastMode.set(Boolean(item.fastMode));
    formTriggerMode.set(item.triggerMode ?? "automatic");
    formRunOnce.set(Boolean(item.runOnce));
    formRunSessionMode.set(item.runSessionMode ?? "fresh");
    formBoundSessionId.set(item.boundSessionId ?? null);
    formSilentIfNoop.set(Boolean(item.silentIfNoop));
    formCron.set(item.cron);
    formTiming.set(timingOf(item));
    formPrompt.set(item.prompt);
    formPreHook.set(schedulerPreRunHooks()[item.id] ?? "");
    sanitizeForWorkspace(item.workspaceUri);
    createOpen.set(true);
  }

  async function handleSubmitForm(): Promise<void> {
    if (formSubmitting()) return;
    formError.set(null);
    const name = formName().trim();
    const wsUri = formWsUri();
    const isSsh = isSshWorkspaceUri(wsUri);
    const mode = isSsh ? "agent" : formMode();
    const preHook = isSsh || mode === "script" ? "" : formPreHook().trim();
    const engine = formEngine();
    const model = mode === "agent" ? (formModel()?.trim() || undefined) : undefined;
    const effort = mode === "agent" ? (formEffort()?.trim() || undefined) : undefined;
    const rawTimeout = formTimeoutSeconds().trim();
    const parsedTimeout = rawTimeout ? Number(rawTimeout) : NaN;
    const timeoutSeconds =
      mode === "script" && Number.isFinite(parsedTimeout) && parsedTimeout > 0
        ? Math.floor(parsedTimeout)
        : undefined;
    const triggerMode = formTriggerMode();
    const runOnce = triggerMode === "automatic" && formRunOnce();
    const runSessionMode = mode === "agent" ? formRunSessionMode() : undefined;
    const boundSessionId =
      mode === "agent" && (runSessionMode === "bound" || runSessionMode === "persistent")
        ? formBoundSessionId()
        : null;
    const boundSessionExists = Boolean(
      boundSessionId && sessions().some((s) => s.id === boundSessionId && !s.archived),
    );
    const silentIfNoop = mode === "agent" && formSilentIfNoop();
    const cron = formCron();
    const { intervalMs: interval, timezone: zone, webhookSource, webhookEvents: typedEvents } = formTiming();
    const intervalMs = triggerMode === "automatic" ? interval : undefined;
    const timezone = zone || undefined;
    const webhook = triggerMode === "webhook" ? { source: webhookSource, events: webhookEvents(typedEvents) } : undefined;
    const prompt = formPrompt();
    const fastFlag = formFastMode();
    const editTarget = editingId();

    const check = validateAutomationConfig({
      name,
      workspaceUri: wsUri,
      engine,
      mode,
      cron,
      timezone,
      intervalMs,
      webhook,
      triggerMode,
      runSessionMode,
      boundSessionId,
      boundSessionExists,
      prompt,
      preRunHook: preHook,
    });
    if (!check.ok) {
      formError.set(check.error);
      return;
    }

    const myGen = ++submitGen;
    const myEpoch = getAuthEpoch();

    if (preHook) {
      formSubmitting.set(true);
      try {
        const syntaxRes = await assertPreRunHookCommandSyntax({
          mode: connectionMode(),
          creds: credentials(),
          workspaceUri: wsUri,
          command: preHook,
          refreshToken: refreshCurrentCredentials,
        });
        // A02 race guard: discard late response if user switched project, cancelled, edited, or signed out.
        if (
          myGen !== submitGen ||
          !isAuthEpochCurrent(myEpoch) ||
          !createOpen() ||
          formWsUri() !== wsUri ||
          editingId() !== editTarget
        ) {
          return;
        }
        if (!syntaxRes.ok) {
          formError.set(syntaxRes.error);
          return;
        }
        if (syntaxRes.serviceUnavailable) {
          showToast({ title: tr("automations.hookSyntaxUnavailable"), tone: "warning" });
        }
      } finally {
        if (myGen === submitGen) formSubmitting.set(false);
      }
    }

    const canFast =
      mode === "agent" && Boolean(capabilitiesByEngine()[engine]?.hasFastMode);
    if (editTarget) {
      patchAutomation(editTarget, {
        name,
        workspaceUri: wsUri,
        engine,
        model,
        effort,
        mode,
        timeoutSeconds,
        fastMode: canFast && fastFlag,
        triggerMode,
        runOnce,
        runSessionMode,
        boundSessionId: boundSessionId ?? undefined,
        silentIfNoop,
        cron: cron.trim(),
        timezone,
        intervalMs,
        ...(webhook ? { webhook } : {}),
        prompt: prompt.trim(),
      });
      setSchedulePreRunHook(editTarget, preHook);
      selectedId.set(editTarget);
      createOpen.set(false);
      editingId.set(null);
      showToast({ title: tr("auto.saveSubmit"), description: name, tone: "success" });
      return;
    }

    const res = createAutomationAction({
      name,
      workspaceUri: wsUri,
      engine,
      model,
      effort,
      mode,
      timeoutSeconds,
      fastMode: canFast && fastFlag,
      triggerMode,
      runOnce,
      runSessionMode,
      boundSessionId,
      boundSessionExists,
      silentIfNoop,
      cron,
      timezone,
      intervalMs,
      webhook,
      prompt,
    });
    if (!res.ok) {
      formError.set(res.error);
      return;
    }
    const created = soloAutomations()[0];
    if (created) {
      if (preHook) setSchedulePreRunHook(created.id, preHook);
      selectedId.set(created.id);
    }
    resetForm();
    createOpen.set(false);
    showToast({ title: tr("toast.automationCreated"), description: name, tone: "success" });
  }

  async function handleConfirmDeleteAutomation(item: SoloAutomationItem): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("dialog.removeAutomationTitle"),
      description: item.name,
      destructive: true,
    });
    if (!ok) return;
    removeAutomation(item.id);
    if (selectedId() === item.id) selectedId.set(null);
    showToast({ title: tr("toast.automationRemoved"), description: item.name, tone: "info" });
  }

  function handleTogglePause(item: SoloAutomationItem): void {
    patchAutomation(item.id, { enabled: !item.enabled });
  }

  async function handleRunInHost(item: SoloAutomationItem, navigate = false): Promise<void> {
    const record = await runAutomationNow(item, navigate);
    showToast({
      title: `${item.name} — ${record.status}`,
      description: record.output.slice(0, 80),
      tone: record.status === "failed" ? "error" : "success",
    });
  }

  const isEmpty = () => soloAutomations().length === 0;

  return (
    <View testID="solo-automations-view" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      {/* Upstream SchedulerPage.tsx:587-618: 68px header bar, single CTA hidden when empty */}
      <View
        style={{
          minHeight: 68,
          flexShrink: 0,
          paddingHorizontal: SPACE["6"],
          paddingVertical: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["4"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
          <Icon name="timer" size={18} color={themeColor("settings-section-desc", tokens().textSecondary)} />
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2.5"] }}>
            <Text
              style={{
                fontSize: FONT.lg,
                fontWeight: WEIGHT.medium,
                color: themeColor("msg-assistant-text", tokens().textPrimary),
              }}
            >
              {tr("solo.nav.automations")}
            </Text>
            <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}>
              {trVars("auto.countLabel", { count: filteredAutomations().length })}
            </Text>
          </View>
        </View>

        <If when={!isEmpty()}>
          <Button
            testID="auto-new-toggle-btn"
            onPress={() => {
              if (createOpen()) {
                createOpen.set(false);
                editingId.set(null);
              } else {
                openCreateForm();
              }
            }}
            hoverStyle={{ opacity: 0.9 }}
            style={{
              height: 36,
              paddingHorizontal: SPACE["5"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("lightbox-cta-bg", tokens().accentBg),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="plus" size={14} strokeWidth={2.5} color={themeColor("lightbox-cta-fg", tokens().accentFg)} />
            <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("lightbox-cta-fg", tokens().accentFg) }}>
              {tr("auto.createShort")}
            </Text>
          </Button>
        </If>
      </View>

      <AutomationFormPanel
        open={createOpen}
        editing={() => editingId() !== null}
        formName={formName}
        onNameChange={(v) => formName.set(v)}
        formWsUri={formWsUri}
        onWsUriChange={handleWorkspaceChange}
        wsOptions={wsOptions}
        formEngine={formEngine}
        onEngineChange={(nextEngine) => {
          formEngine.set(nextEngine);
          formEffort.set(null);
          if (!capabilitiesByEngine()[nextEngine]?.hasFastMode) {
            formFastMode.set(false);
          }
        }}
        formMode={formMode}
        onModeChange={(nextMode) => {
          if (isSshWorkspaceUri(formWsUri()) && nextMode === "script") {
            formMode.set("agent");
            return;
          }
          formMode.set(nextMode);
          if (nextMode === "script") {
            formFastMode.set(false);
            formPreHook.set("");
            if (formWsUri().trim() === "awb://default") {
              const firstProject = workspaces().find(
                (w) => !isSshWorkspaceUri(w.rootUri) && w.rootUri !== "awb://default",
              );
              formWsUri.set(firstProject?.rootUri ?? "");
            }
          }
        }}
        formFastMode={formFastMode}
        onFastModeToggle={() => formFastMode.set(!formFastMode())}
        formModel={formModel}
        onModelChange={(v) => formModel.set(v)}
        formEffort={formEffort}
        onEffortChange={(v) => formEffort.set(v)}
        formTimeoutSeconds={formTimeoutSeconds}
        onTimeoutSecondsChange={(v) => formTimeoutSeconds.set(v)}
        formTriggerMode={formTriggerMode}
        onTriggerModeChange={(v) => formTriggerMode.set(v)}
        formRunOnce={formRunOnce}
        onRunOnceChange={(v) => formRunOnce.set(v)}
        formRunSessionMode={formRunSessionMode}
        onRunSessionModeChange={(v) => formRunSessionMode.set(v)}
        formBoundSessionId={formBoundSessionId}
        onBoundSessionIdChange={(v) => formBoundSessionId.set(v)}
        onOpenBoundSession={(sid) => {
          createOpen.set(false);
          editingId.set(null);
          selectSoloSession(sid);
          soloView.set("chat");
        }}
        formSilentIfNoop={formSilentIfNoop}
        onSilentIfNoopChange={(v) => formSilentIfNoop.set(v)}
        formCron={formCron}
        onCronChange={(v) => formCron.set(v)}
        timing={formTiming}
        onTimingChange={(patch) => formTiming.set({ ...formTiming(), ...patch })}
        formPrompt={formPrompt}
        onPromptChange={(v) => formPrompt.set(v)}
        formPreHook={formPreHook}
        onPreHookChange={(v) => formPreHook.set(v)}
        formError={formError}
        submitting={formSubmitting}
        hostRunning={schedulerHostRunning}
        onToggleHost={() => {
          const on = toggleSchedulerHostLoop(() => void runDueAutomations());
          showToast({ title: on ? tr("auto.hostStarted") : tr("auto.hostStopped"), tone: "info" });
        }}
        templates={automationTemplates}
        onSelectTemplate={(tpl) => openTemplateForm(tpl)}
        onSubmit={() => void handleSubmitForm()}
        onCancel={() => {
          submitGen += 1;
          formSubmitting.set(false);
          createOpen.set(false);
          editingId.set(null);
          formError.set(null);
        }}
      />

      {/* EmptyState: exact upstream `pt-12 px-8 pb-8`, `max-w-[800px]`, `gap-8` (stays rendered beneath modal scrim per #01–#02) */}
      <If when={isEmpty()}>
        <Scroll
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{
            paddingTop: 48,
            paddingHorizontal: 32,
            paddingBottom: 32,
            alignItems: "center",
          }}
        >
          <View style={{ width: "100%", maxWidth: 800, gap: 32 }}>
            <View
              testID="auto-empty-state"
              style={{
                alignItems: "center",
                gap: SPACE["3"],
              }}
            >
              <View
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="timer" size={28} strokeWidth={1.5} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
              </View>
              <Text
                testID="auto-empty-heading"
                style={{
                  fontSize: FONT.lg,
                  lineHeight: 28,
                  fontWeight: WEIGHT.medium,
                  color: themeColor("msg-assistant-text", tokens().textPrimary),
                }}
              >
                {tr("auto.emptyTitle")}
              </Text>
              <Text
                style={{
                  fontSize: FONT.sm,
                  lineHeight: 20,
                  maxWidth: 448,
                  textAlign: "center",
                  color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
                }}
              >
                {tr("auto.emptyDesc")}
              </Text>
              <Button
                testID="auto-new-toggle-btn"
                onPress={() => openCreateForm()}
                hoverStyle={{ opacity: 0.9 }}
                style={{
                  height: 36,
                  paddingHorizontal: SPACE["5"],
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("lightbox-cta-bg", tokens().accentBg),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Icon name="plus" size={14} strokeWidth={2.5} color={themeColor("lightbox-cta-fg", tokens().accentFg)} />
                <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("lightbox-cta-fg", tokens().accentFg) }}>
                  {tr("auto.createShort")}
                </Text>
              </Button>
            </View>

            <View testID="auto-template-section" style={{ gap: SPACE["2"] }}>
              <Text
                testID="auto-template-heading"
                style={{
                  fontSize: FONT.xs,
                  fontWeight: WEIGHT.medium,
                  letterSpacing: 0.6,
                  color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
                }}
              >
                {tr("auto.templateHeading")}
              </Text>
              <AutomationTemplateGallery
                templates={automationTemplates}
                onSelect={(tpl) => openTemplateForm(tpl)}
              />
            </View>
          </View>
        </Scroll>
      </If>

      {/* Populated Master-Detail Split: TaskListPane (300pt left) + RunHistoryPane (flex 1 right) */}
      <If when={!isEmpty()}>
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
          <AutomationTaskListPane
            items={filteredAutomations}
            selectedId={() => activeSelection()?.id ?? null}
            statusFilter={statusFilter}
            onStatusFilterChange={(next) => statusFilter.set(next)}
            onSelect={(id) => selectedId.set(id)}
            onCreateInWorkspace={(wsUri) => openCreateForm(wsUri)}
          />
          <If when={activeSelection()}>
            {(sel) => (
              <AutomationRunHistoryPane
                schedule={sel}
                runs={runsForSelected}
                preRunHook={() => schedulerPreRunHooks()[sel().id]}
                onRunNow={(item) => {
                  void handleRunInHost(item);
                }}
                onEdit={(item) => openEditForm(item)}
                onTogglePause={(item) => handleTogglePause(item)}
                onDelete={(item) => {
                  void handleConfirmDeleteAutomation(item);
                }}
                onOpenSession={(sessionId) => {
                  selectSoloSession(sessionId);
                  soloView.set("chat");
                }}
              />
            )}
          </If>
        </View>
      </If>
    </View>
  );
}
