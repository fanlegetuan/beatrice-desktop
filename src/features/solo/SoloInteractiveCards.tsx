import { Scroll, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { PinnedPlanPanel } from "../../components/new-chat/PinnedPlanPanel";
import { PlanActionCard } from "../../components/new-chat/PlanActionCard";
import { PlanViewerCard } from "../../components/new-chat/PlanViewerCard";
import { tr } from "../../i18n";
import {
  activeMessages,
  activeSession,
  approvePendingPlanAction,
  cancelPendingPlanAction,
  commitRewindAction,
  isStreaming,
  revisePendingPlanAction,
  skipPendingAskWizard,
  submitPendingAskWizard,
} from "../../state/appStore";
import {
  askAnswerKey,
  dismissSessionTodoPill,
  dismissedTodoSignatureBySession,
  encodeAskAnswer,
  pendingAskBySession,
  pendingPlanBySession,
  planFeedbackEditing,
  rewindPreviewModal,
  setPlanViewerMode,
  setSessionTodoExpanded,
  todosBySession,
  updatePendingAsk,
  updatePendingPlan,
  visibleAskOptions,
} from "../../state/soloInteractionStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";

/** Multi-step AskUserQuestion wizard matching Beatrice AskUserQuestionPrompt.tsx. */
export function AskUserQuestionWizardCard(
  props: { maxWidth?: number | (() => number); sessionId?: () => string } = {},
) {
  const tokens = () => activeTheme().tokens;
  const sessionId = () => props.sessionId?.() ?? activeSession()?.id ?? "";
  const state = () => (sessionId() ? pendingAskBySession()[sessionId()] : undefined);

  const currentQuestion = () => {
    const st = state();
    if (!st) return null;
    return st.questions[st.currentIndex] ?? st.questions[0] ?? null;
  };

  function getSelectedLabels(key: string, multi?: boolean): string[] {
    const st = state();
    const raw = st?.answers[key] ?? "";
    if (!raw) return [];
    if (multi && raw.startsWith("[")) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map(String);
      } catch {
        // fallback below
      }
    }
    return [raw];
  }

  function handleSelectOption(label: string): void {
    const st = state();
    const q = currentQuestion();
    if (!st || !q) return;
    const key = askAnswerKey(q);
    const custom = st.customDrafts[key] ?? "";
    if (q.multiSelect) {
      const existing = getSelectedLabels(key, true).filter((item) => item !== custom);
      const next = existing.includes(label)
        ? existing.filter((item) => item !== label)
        : [...existing, label];
      updatePendingAsk(st.sessionId, (prev) => ({
        ...prev,
        answers: { ...prev.answers, [key]: encodeAskAnswer(next, custom, true) },
      }));
    } else {
      updatePendingAsk(st.sessionId, (prev) => ({
        ...prev,
        customDrafts: { ...prev.customDrafts, [key]: "" },
        answers: { ...prev.answers, [key]: encodeAskAnswer([label], "", false) },
      }));
    }
  }

  function handleCustomChange(value: string): void {
    const st = state();
    const q = currentQuestion();
    if (!st || !q) return;
    const key = askAnswerKey(q);
    const prevCustom = st.customDrafts[key] ?? "";
    const existing = q.multiSelect
      ? getSelectedLabels(key, true).filter((item) => item !== prevCustom)
      : [];
    updatePendingAsk(st.sessionId, (prev) => ({
      ...prev,
      customDrafts: { ...prev.customDrafts, [key]: value },
      answers: { ...prev.answers, [key]: encodeAskAnswer(existing, value, q.multiSelect) },
    }));
  }

  return (
    <If when={state()}>
      {(st) => (
        <View
          testID="solo-ask-wizard-card"
          style={{
            width: "100%",
            maxWidth: typeof props.maxWidth === "function" ? props.maxWidth() : (props.maxWidth ?? 914),
            alignSelf: "center",
            padding: SPACE["4"],
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: themeColor("ask-card-border", tokens().borderDefault),
            backgroundColor: withBackdropAlpha(
              themeColor("ask-card-bg", tokens().surfaceElevated),
              wallpaperMode(),
              "f5",
            ),
            gap: SPACE["3"],
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1, minWidth: 0 }}>
              <If when={Boolean(currentQuestion()?.header)}>
                <View
                  style={{
                    paddingHorizontal: SPACE["2"],
                    paddingVertical: 2,
                    borderRadius: RADIUS.md,
                    backgroundColor: themeColor("ask-header-chip-bg", tokens().surfaceChip),
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("ask-header-text", tokens().textPrimary) }}>
                    {currentQuestion()?.header}
                  </Text>
                </View>
              </If>
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("ask-page-text", tokens().textTertiary) }}>
                {`${st().currentIndex + 1}/${st().questions.length}`}
              </Text>
            </View>
            <Button
              testID="solo-ask-toggle-minimize"
              onPress={() =>
                updatePendingAsk(st().sessionId, (prev) => ({
                  ...prev,
                  viewerState: prev.viewerState === "expanded" ? "minimized" : "expanded",
                }))
              }
              hoverStyle={{ backgroundColor: themeColor("ask-option-hover", tokens().surfaceHover) }}
              style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: 4, borderRadius: RADIUS.full }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("ask-page-text", tokens().textSecondary) }}>
                {st().viewerState === "expanded" ? tr("solo.plan.minimize") : tr("solo.plan.expand")}
              </Text>
            </Button>
          </View>

          <If when={st().viewerState === "expanded" && currentQuestion()}>
            <View style={{ gap: SPACE["3"] }}>
              <Text style={{ fontSize: FONT["15"], fontWeight: WEIGHT.medium, color: themeColor("ask-header-text", tokens().textPrimary) }}>
                {currentQuestion()!.question}
              </Text>
              <If when={Boolean(currentQuestion()!.isSecret)}>
                <Text style={{ fontSize: FONT.xs, color: tokens().warning }}>
                  {tr("solo.ask.secretNotice")}
                </Text>
              </If>

              {/* Upstream AskUserQuestionPrompt: single grouped bordered container with internal dividers & right-aligned shortcut badges */}
              <View
                style={{
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: themeColor("ask-option-border", tokens().borderDefault),
                  backgroundColor: themeColor("ask-option-list-bg", tokens().surfaceElevated),
                  overflow: "hidden",
                }}
              >
                <Each of={visibleAskOptions(currentQuestion()!.options)} key={(o) => o.label}>
                  {(opt, idx) => {
                    const key = () => askAnswerKey(currentQuestion()!);
                    const selected = () =>
                      getSelectedLabels(key(), currentQuestion()!.multiSelect).includes(opt().label);
                    return (
                      <Button
                        testID={`solo-ask-opt-${idx()}`}
                        onPress={() => handleSelectOption(opt().label)}
                        hoverStyle={{ backgroundColor: themeColor("ask-option-hover", tokens().surfaceHover) }}
                        style={{
                          paddingHorizontal: SPACE["4"],
                          paddingVertical: SPACE["3"],
                          borderTopWidth: idx() > 0 ? 1 : 0,
                          borderColor: themeColor("ask-option-divider", tokens().borderSubtle),
                          backgroundColor: selected()
                            ? themeColor("ask-option-hover", tokens().surfaceHover)
                            : "transparent",
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: SPACE["3"],
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("ask-option-label", tokens().textPrimary) }}>
                            {opt().label}
                          </Text>
                          <If when={Boolean(opt().description)}>
                            <Text style={{ fontSize: FONT.xs, color: themeColor("ask-option-desc", tokens().textSecondary) }}>
                              {opt().description}
                            </Text>
                          </If>
                        </View>
                        <View
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: RADIUS.lg,
                            backgroundColor: selected()
                              ? themeColor("ask-checkbox-checked-bg", tokens().accentBg)
                              : themeColor("ask-badge-bg", tokens().surfaceChip),
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: FONT.xs,
                              fontWeight: WEIGHT.semibold,
                              color: selected()
                                ? themeColor("ask-checkbox-checked-icon", tokens().accentFg)
                                : themeColor("ask-badge-text", tokens().textPrimary),
                            }}
                          >
                            {selected() ? "✓" : String(idx() + 1)}
                          </Text>
                        </View>
                      </Button>
                    );
                  }}
                </Each>
              </View>

              <If when={!currentQuestion()!.isSecret}>
                <Input
                  autoCorrect={false}
                  testID="solo-ask-custom-input"
                  value={st().customDrafts[askAnswerKey(currentQuestion()!)] ?? ""}
                  placeholder={tr("solo.ask.customPlaceholder")}
                  onChange={({ value }) => handleCustomChange(value)}
                  style={{
                    paddingHorizontal: SPACE["3.5"],
                    paddingVertical: SPACE["2.5"],
                    borderRadius: RADIUS.xl,
                    borderWidth: 1,
                    borderColor: themeColor("ask-input-border", tokens().chatInputBorder),
                    backgroundColor: themeColor("ask-input-bg", tokens().chatInputBg),
                    fontSize: FONT["13"],
                    color: themeColor("ask-input-text", tokens().textPrimary),
                    placeholderColor: themeColor("ask-input-placeholder", tokens().textTertiary),
                  }}
                />
              </If>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                  <If when={st().currentIndex > 0}>
                    <Button
                      testID="solo-ask-prev-btn"
                      onPress={() =>
                        updatePendingAsk(st().sessionId, (prev) => ({
                          ...prev,
                          currentIndex: Math.max(0, prev.currentIndex - 1),
                        }))
                      }
                      hoverStyle={{ backgroundColor: themeColor("confirm-btn-secondary-hover", tokens().surfaceHover) }}
                      style={{
                        paddingHorizontal: SPACE["4"],
                        paddingVertical: SPACE["2"],
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: themeColor("confirm-btn-secondary-border", tokens().borderDefault),
                      }}
                    >
                      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("confirm-btn-secondary-text", tokens().textPrimary) }}>
                        {tr("solo.ask.prev")}
                      </Text>
                    </Button>
                  </If>
                  <Button
                    testID="solo-ask-skip-btn"
                    onPress={() => {
                      void skipPendingAskWizard(st().sessionId);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("confirm-btn-secondary-hover", tokens().surfaceHover) }}
                    style={{
                      paddingHorizontal: SPACE["4"],
                      paddingVertical: SPACE["2"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("confirm-btn-secondary-border", tokens().borderDefault),
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("confirm-btn-secondary-text", tokens().textSecondary) }}>
                      {tr("solo.ask.skip")}
                    </Text>
                  </Button>
                </View>

                <If
                  when={st().currentIndex < st().questions.length - 1}
                  else={
                    <Button
                      testID="solo-ask-submit-btn"
                      onPress={() => {
                        void submitPendingAskWizard(st().sessionId);
                      }}
                      hoverStyle={{ opacity: 0.9 }}
                      style={{
                        paddingHorizontal: SPACE["5"],
                        paddingVertical: SPACE["2"],
                        borderRadius: RADIUS.full,
                        backgroundColor: themeColor("ask-send-bg", tokens().accentBg),
                      }}
                    >
                      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("ask-send-text", tokens().accentFg) }}>
                        {tr("solo.ask.submit")}
                      </Text>
                    </Button>
                  }
                >
                  <Button
                    testID="solo-ask-next-btn"
                    onPress={() =>
                      updatePendingAsk(st().sessionId, (prev) => ({
                        ...prev,
                        currentIndex: Math.min(prev.questions.length - 1, prev.currentIndex + 1),
                      }))
                    }
                    hoverStyle={{ opacity: 0.9 }}
                    style={{
                      paddingHorizontal: SPACE["5"],
                      paddingVertical: SPACE["2"],
                      borderRadius: RADIUS.full,
                      backgroundColor: themeColor("ask-send-bg", tokens().accentBg),
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("ask-send-text", tokens().accentFg) }}>
                      {tr("solo.ask.next")}
                    </Text>
                  </Button>
                </If>
              </View>
            </View>
          </If>
        </View>
      )}
    </If>
  );
}

/** 4-state Plan Viewer & Plan Action Card (upstream PlanViewerCard + PlanActionCard). */
export function PlanViewerAndActionCard(
  props: { maxWidth?: number | (() => number); sessionId?: () => string } = {},
) {
  const sessionId = () => props.sessionId?.() ?? activeSession()?.id ?? "";
  const state = () => (sessionId() ? pendingPlanBySession()[sessionId()] : undefined);

  return (
    <If when={state()}>
      {(st) => (
        <View style={{ width: "100%", gap: SPACE["2"] }}>
          <PlanViewerCard
            maxWidth={props.maxWidth}
            plan={() => st().editedPlan}
            viewerState={() => st().viewerState}
            lastExpandedState={() => st().lastExpandedState}
            onStateChange={(next) => setPlanViewerMode(st().sessionId, next)}
            onPlanContentChange={(nextContent) =>
              updatePendingPlan(st().sessionId, (prev) => ({ ...prev, editedPlan: nextContent }))
            }
            onCancel={() => {
              planFeedbackEditing.set(false);
              void cancelPendingPlanAction(st().sessionId);
            }}
          />
          <PlanActionCard
            maxWidth={props.maxWidth}
            requestId={() => st().requestId}
            feedbackDraft={() => st().feedbackDraft}
            onFeedbackDraftChange={(next) =>
              updatePendingPlan(st().sessionId, (prev) => ({ ...prev, feedbackDraft: next }))
            }
            editing={planFeedbackEditing}
            onEditingChange={(editing) => planFeedbackEditing.set(editing)}
            onRespond={(_reqId, approved, feedback) => {
              planFeedbackEditing.set(false);
              if (approved) {
                void approvePendingPlanAction(st().sessionId);
                return;
              }
              if (feedback) {
                updatePendingPlan(st().sessionId, (prev) => ({ ...prev, feedbackDraft: feedback }));
                void revisePendingPlanAction(st().sessionId);
              }
            }}
          />
        </View>
      )}
    </If>
  );
}

/** Floating Todo Progress Pill (upstream PinnedPlanPanel wrapping TodoListCard) above Composer. */
export function StickyTodoProgressBar(props: { maxWidth?: number | (() => number) } = {}) {
  const sessionId = () => activeSession()?.id ?? "";
  const todoState = () => (sessionId() ? todosBySession()[sessionId()] : undefined);
  const dismissedSig = () => (sessionId() ? dismissedTodoSignatureBySession()[sessionId()] : undefined);
  // Upstream CCAgentSessionView.tsx:4754: hide PinnedPlanPanel while an interaction card takes
  // over the composer bottom (keep visible for Demo sess-demo-plan fixture which showcases both).
  const panelVisible = () => {
    const sid = sessionId();
    if (!sid) return false;
    if (pendingAskBySession()[sid]) return false;
    const plan = pendingPlanBySession()[sid];
    if (plan && !plan.isDemo) return false;
    return true;
  };

  return (
    <PinnedPlanPanel
      maxWidth={props.maxWidth}
      sessionId={sessionId}
      todoState={todoState}
      messages={activeMessages}
      animated={isStreaming}
      streaming={isStreaming}
      visible={panelVisible}
      pinned={() => Boolean(todoState()?.expanded)}
      onPinnedChange={(next) => setSessionTodoExpanded(sessionId(), next)}
      dismissedSignature={dismissedSig}
      onDismiss={(sig) => dismissSessionTodoPill(sessionId(), sig)}
      testID="solo-sticky-todo-bar"
      toggleTestID="solo-sticky-todo-toggle"
      listTestID="solo-sticky-todo-list"
    />
  );
}

/** Modal previewing files changed before committing a Solo conversation/workspace rewind. */
export function RewindPreviewModal() {
  const tokens = () => activeTheme().tokens;
  const modal = () => rewindPreviewModal();

  return (
    <If when={modal()?.open}>
      <View
        testID="solo-rewind-modal"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "rgba(0,0,0,0.48)",
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
          zIndex: 60,
        }}
      >
        <View
          style={{
            width: "100%",
            maxWidth: 480,
            padding: 16,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: tokens().borderDefault,
            backgroundColor: tokens().surfaceElevated,
            gap: 12,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="rotate-ccw" size={15} color={tokens().warning} />
              <Text style={{ fontSize: 14, fontWeight: "700", color: tokens().textPrimary }}>
                {tr("solo.rewind.title")}
              </Text>
            </View>
            <Button
              testID="solo-rewind-close"
              onPress={() => rewindPreviewModal.set(null)}
              style={{ padding: 4 }}
            >
              <Icon name="x" size={14} color={tokens().textSecondary} />
            </Button>
          </View>

          <If when={modal()!.status === "loading"}>
            <Text style={{ fontSize: 13, color: tokens().textSecondary }}>{tr("solo.rewind.loading")}</Text>
          </If>

          <If when={modal()!.status === "default"}>
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 13, color: tokens().textSecondary }}>
                {`${modal()!.files.length} ${tr("solo.rewind.filesAffected")} (+${modal()!.insertions} / -${modal()!.deletions})`}
              </Text>
              <Scroll style={{ maxHeight: 140 }}>
                <View style={{ gap: 4 }}>
                  <Each of={modal()!.files} key={(f) => f}>
                    {(filePath) => (
                      <Text style={{ fontSize: 12, color: tokens().textPrimary }}>{`• ${filePath()}`}</Text>
                    )}
                  </Each>
                </View>
              </Scroll>
              <Button
                testID="solo-rewind-toggle-files"
                onPress={() => {
                  const cur = rewindPreviewModal();
                  if (cur) rewindPreviewModal.set({ ...cur, allowFileRestore: !cur.allowFileRestore });
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 }}
              >
                <Icon
                  name={modal()!.allowFileRestore ? "check-square" : "square"}
                  size={13}
                  color={tokens().accentBg}
                />
                <Text style={{ fontSize: 13, color: tokens().textPrimary }}>
                  {tr("solo.rewind.restoreFilesToggle")}
                </Text>
              </Button>
            </View>
          </If>

          <If when={modal()!.status === "empty"}>
            <Text style={{ fontSize: 13, color: tokens().textSecondary }}>
              {tr("solo.rewind.conversationOnly")}
            </Text>
          </If>

          <If when={modal()!.status === "error"}>
            <Text style={{ fontSize: 13, color: tokens().destructive }}>
              {modal()!.error || tr("solo.rewind.conversationOnly")}
            </Text>
          </If>

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button
              testID="solo-rewind-cancel-btn"
              onPress={() => rewindPreviewModal.set(null)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: tokens().borderDefault,
              }}
            >
              <Text style={{ fontSize: 13, color: tokens().textSecondary }}>{tr("dialog.cancel")}</Text>
            </Button>
            <Button
              testID="solo-rewind-confirm-btn"
              disabled={modal()!.status === "loading"}
              onPress={() => {
                if (modal()!.status === "loading") return;
                void commitRewindAction();
              }}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: tokens().warning,
                opacity: modal()!.status === "loading" ? 0.5 : 1,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: "#ffffff" }}>
                {tr("solo.rewind.confirm")}
              </Text>
            </Button>
          </View>
        </View>
      </View>
    </If>
  );
}
