/**
 * INPUT:  The open task of the window, or of the pane of it that this is drawn in (`StateWindow`).
 * OUTPUT: `TaskView`: the conversation (`SoloMessageStream`, `SoloHistoryStatusCard`), what is asked and told above the composer, and the
 *         composer. `isHistoryShown`: there is nothing of it here yet and it is being read.
 * POS:    `src/features/solo/`, placed by `SoloWorkspace.tsx` for one task and by `SplitView.tsx` for several.
 */
import { Text, View, computed, effect, signal, untracked, type JSX } from "nsh";
import { GoalIndicator } from "../../components/new-chat/GoalIndicator";
import {
  activeMessages,
  activeModelsForSession,
  activeSession,
  activeSessionReadOnly,
  isClosedTask,
  activeWorkspace,
  cancelAwbQuotaAutoResume,
  connectionMode,
  continueAfterTailError,
  credentialSwitchWaitBySession,
  credentials,
  diagnoseSessionError,
  dismissLiveSessionError,
  dismissTailErrorMessage,
  hydratingSessionIds,
  hydrationStateBySession,
  isStreaming,
  liveErrorBySession,
  nodeConnectionState,
  openSettingsAt,
  pauseSessionGoal,
  refreshCurrentCredentials,
  refreshReviewEvidence,
  resumeSessionGoal,
  retryLastFailedTurn,
  retryRemoteSoloSessionHistory,
  sessions,
  setCredentialSwitchWait,
  setSessionGoal,
  shouldShowRemoteHistoryPanel,
} from "../../state/appStore";
import { wakeGoal } from "../../state/app/goals";
import { continueTask, forgetInterruption, isInterrupted } from "../../state/app/interruptedTasks";
import { bindWindow } from "../../state/windowState";
import {
  openEditGoalDialog,
  pendingAskBySession,
  pendingPlanBySession,
  queuedMessagesBySession,
  removeQueuedMessage,
  todosBySession,
} from "../../state/soloInteractionStore";
import { activeWideChatWidthPercent } from "../../state/chatLayoutPreferenceStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { ErrorBanner } from "../../components/chat/ErrorBanner";
import {
  ContextUsageNoticeBanner,
  CredentialSwitchWaitBanner,
  ErrorTailErrorBanner,
  InterruptedTurnBanner,
  WorktreeRestoreBanner,
} from "../../components/chat/ChatBanners";
import { APP_EXIT_INTERRUPTED_REASON, computeSessionContextUsagePct, resolvePromotedTailErrorMessage } from "../../components/chat/chatErrorsModel";
import { shareSelectionSession } from "../../state/shareSelectionStore";
import { createLazyComponent } from "../../components/LazyMount";
import { BeatriceComposer } from "./BeatriceComposer";
import { FindInPageBar } from "../../components/chat/FindInPageBar";
import { PendingQueueBar } from "./PendingQueueBar";
import { SoloMessageStream } from "./SoloMessageStream";
import { STANDARD_CHAT_MESSAGE_WIDTH, resolveChatColumnLayout } from "./chatLayoutModel";
import { SoloHistoryStatusCard } from "./SoloHistoryStatusCard";

const ShareSelectionBar = createLazyComponent<{ maxWidth: () => number; contentWidth: () => number }>("ShareSelectionBar", async () => {
  const mod = await import("../../components/chat/share/ShareSelectionBar");
  return mod.ShareSelectionBar;
});
const AskUserQuestionWizardCard = createLazyComponent<{ maxWidth?: number | (() => number); sessionId?: () => string }>("AskUserQuestionWizardCard", async () => {
  const mod = await import("./SoloInteractiveCards");
  return mod.AskUserQuestionWizardCard;
});
const PlanViewerAndActionCard = createLazyComponent<{ maxWidth?: number | (() => number); sessionId?: () => string }>("PlanViewerAndActionCard", async () => {
  const mod = await import("./SoloInteractiveCards");
  return mod.PlanViewerAndActionCard;
});
const StickyTodoProgressBar = createLazyComponent<{ maxWidth?: number | (() => number) }>("StickyTodoProgressBar", async () => {
  const mod = await import("./SoloInteractiveCards");
  return mod.StickyTodoProgressBar;
});




const activeHydrationState = () => {
  const sid = activeSession()?.id;
  return sid ? hydrationStateBySession()[sid] : undefined;
};
const activeIsHydrating = () => {
  const sid = activeSession()?.id;
  return Boolean(sid && hydratingSessionIds()[sid]);
};

export const isHistoryShown = () =>
  shouldShowRemoteHistoryPanel({
    session: activeSession(),
    messagesCount: activeMessages().length,
    hydrationState: activeHydrationState(),
    isHydrating: activeIsHydrating(),
    mode: connectionMode(),
  });

export interface TaskViewProps {
  onWidth?: (width: number) => void;
}

export function TaskView(props: TaskViewProps): JSX.Element {
  const own = bindWindow();
  const tokens = () => activeTheme().tokens;
  const hasMessages = () => activeMessages().length > 0;
  const chatAreaWidth = signal(1180);
  const endShown = signal(false);
  const isSharing = () => shareSelectionSession() !== null && shareSelectionSession() === activeSession()?.id;
  const chatLayout = computed(() =>
    resolveChatColumnLayout({
      containerWidth: chatAreaWidth(),
      standardCap: STANDARD_CHAT_MESSAGE_WIDTH,
      widePercent: activeWideChatWidthPercent(),
    }),
  );

  // A goal goes on where the last run of the app has left it.
  effect(() => {
    const id = activeSession()?.id;
    if (!id || nodeConnectionState() !== "connected") return;
    let alive = true;
    queueMicrotask(
      own(() => {
        if (!alive) return;
        untracked(() => {
          if (activeSession()?.id === id && nodeConnectionState() === "connected") {
            wakeGoal(id);
          }
        });
      }),
    );
    return () => {
      alive = false;
    };
  });

  return (
    <View
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - chatAreaWidth()) >= 0.01) {
          chatAreaWidth.set(bounds.size.width);
          props.onWidth?.(bounds.size.width);
        }
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0 }}
    >
      <FindInPageBar messages={activeMessages} />
      <If
        when={hasMessages()}
        else={
          <SoloHistoryStatusCard
            state={activeHydrationState}
            isHydrating={activeIsHydrating}
            onRetry={() => {
              const sid = activeSession()?.id;
              if (sid) void retryRemoteSoloSessionHistory(sid);
            }}
          />
        }
      >
        <SoloMessageStream
          layout={chatLayout}
          onEndShown={(shown) => {
            if (untracked(endShown) !== shown) endShown.set(shown);
          }}
        />
      </If>
      <View
        style={{
          paddingHorizontal: chatLayout().outerInputPad,
          paddingTop: SPACE["1.5"],
          // Upstream `CCAgentSessionView`: 20px bottom padding below the h-5 (20px) meta strip
          // keeps both composerCard (y=729@1440 / 626@820) and workingDir row (y=835@1440 / 732@820) exact.
          paddingBottom: SPACE["5"],
          gap: SPACE["2"],
        }}
      >
        <View style={{ width: "100%", maxWidth: chatLayout().inputWidth, alignSelf: "center", gap: SPACE["2"] }}>
          {/* 1. CredentialSwitchWaitBanner (mutually exclusive with live error) */}
          <If
            when={(() => {
              const sid = activeSession()?.id;
              if (!sid || liveErrorBySession()[sid]) return null;
              return credentialSwitchWaitBySession()[sid] ?? null;
            })()}
          >
            {(wait) => (
              <CredentialSwitchWaitBanner
                blockedBySessionIds={() => wait().blockedBySessionIds}
                allSessions={sessions}
                onCancel={() => {
                  const sid = activeSession()?.id;
                  if (!sid) return;
                  const targetId = wait().clientId ?? queuedMessagesBySession()[sid]?.[0]?.id;
                  if (targetId) removeQueuedMessage(sid, targetId);
                  setCredentialSwitchWait(sid, null);
                }}
              />
            )}
          </If>

          {/* Cut off when the app was closed. An error below the conversation says more. */}
          <If when={isInterrupted(activeSession()) && !activeMessages().at(-1)?.errorRecord}>
            <InterruptedTurnBanner onContinue={() => continueTask(activeSession()!.id)} onDismiss={() => forgetInterruption(activeSession()!.id)} />
          </If>

          {/* 2. Promoted trailing error row (InterruptedTurnBanner or ErrorTailErrorBanner) */}
          <If
            when={(() => {
              const sid = activeSession()?.id;
              if (!sid) return null;
              return resolvePromotedTailErrorMessage({
                messages: activeMessages(),
                hasLiveError: Boolean(liveErrorBySession()[sid]),
                hasCredentialSwitchWait: Boolean(credentialSwitchWaitBySession()[sid]),
                isStreaming: isStreaming(),
              });
            })()}
          >
            {(tailMsg) => (
              <If
                when={tailMsg().errorRecord?.reason === APP_EXIT_INTERRUPTED_REASON}
                else={
                  <ErrorTailErrorBanner
                    errorText={tailMsg().errorRecord?.rawMessage ?? ""}
                    errorReason={tailMsg().errorRecord?.reason}
                    engine={activeSession()?.engine}
                    modelId={activeSession()?.model}
                    awbQuotaResumeAt={tailMsg().errorRecord?.quotaResumeAt}
                    onContinue={() => {
                      const sid = activeSession()?.id;
                      if (sid) return continueAfterTailError(sid, tailMsg().id);
                    }}
                    onDismiss={() => {
                      const sid = activeSession()?.id;
                      if (sid) dismissTailErrorMessage(sid, tailMsg().id);
                    }}
                    onSilentStopContinue={() => {
                      const sid = activeSession()?.id;
                      if (sid) void continueAfterTailError(sid, tailMsg().id);
                    }}
                    onAwbQuotaContinueNow={() => {
                      const sid = activeSession()?.id;
                      if (!sid) return;
                      cancelAwbQuotaAutoResume(sid, tailMsg().id);
                      void continueAfterTailError(sid, tailMsg().id);
                    }}
                    onAwbQuotaCancelAutoResume={() => {
                      const sid = activeSession()?.id;
                      if (sid) cancelAwbQuotaAutoResume(sid, tailMsg().id);
                    }}
                    onOpenAutoReviewModelSettings={() => {
                      openSettingsAt("providers");
                    }}
                    onDiagnose={(src) => {
                      const sid = activeSession()?.id;
                      if (sid) diagnoseSessionError(sid, src);
                    }}
                  />
                }
              >
                <InterruptedTurnBanner
                  onContinue={() => {
                    const sid = activeSession()?.id;
                    if (sid) return continueAfterTailError(sid, tailMsg().id);
                  }}
                  onDismiss={() => {
                    const sid = activeSession()?.id;
                    if (sid) dismissTailErrorMessage(sid, tailMsg().id);
                  }}
                />
              </If>
            )}
          </If>

          {/* 3. Live ErrorBanner */}
          <If
            when={(() => {
              const sid = activeSession()?.id;
              return sid ? liveErrorBySession()[sid] ?? null : null;
            })()}
          >
            {(liveErr) => (
              <ErrorBanner
                error={liveErr().message}
                errorReason={liveErr().reason}
                retryText={liveErr().retryText}
                queuedSendRecovery={liveErr().queuedSendRecovery}
                isRecoverable={liveErr().recoverable}
                engine={activeSession()?.engine}
                modelId={activeSession()?.model}
                awbQuotaResumeAt={liveErr().awbQuotaResumeAt}
                onRetry={() => {
                  const sid = activeSession()?.id;
                  if (sid) return retryLastFailedTurn(sid);
                }}
                onContinueAfterError={() => {
                  const sid = activeSession()?.id;
                  if (sid) return continueAfterTailError(sid);
                }}
                onSilentStopContinue={() => {
                  const sid = activeSession()?.id;
                  if (sid) void continueAfterTailError(sid);
                }}
                onAwbQuotaContinueNow={() => {
                  const sid = activeSession()?.id;
                  if (!sid) return;
                  cancelAwbQuotaAutoResume(sid);
                  void continueAfterTailError(sid);
                }}
                onAwbQuotaCancelAutoResume={() => {
                  const sid = activeSession()?.id;
                  if (sid) cancelAwbQuotaAutoResume(sid);
                }}
                onOpenAutoReviewModelSettings={() => {
                  openSettingsAt("providers");
                }}
                onDiagnose={(src) => {
                  const sid = activeSession()?.id;
                  if (sid) diagnoseSessionError(sid, src);
                }}
                onCancel={() => {
                  const sid = activeSession()?.id;
                  if (sid) dismissLiveSessionError(sid);
                }}
              />
            )}
          </If>

          {/* 4. WorktreeRestoreBanner (idle only; strictly gated off on ssh://) */}
          <If when={Boolean(activeSession() && !isStreaming())}>
            <WorktreeRestoreBanner
              session={() => activeSession() ?? null}
              workdir={() => activeWorkspace()?.rootUri ?? ""}
              connectionMode={connectionMode}
              credentials={credentials}
              refreshToken={refreshCurrentCredentials}
              onRestored={() => refreshReviewEvidence()}
            />
          </If>

          {/* 5. ContextUsageNoticeBanner (self-gating at > 60%, persisted per session) */}
          <ContextUsageNoticeBanner
            sessionId={() => activeSession()?.id}
            percentage={() => {
              const sess = activeSession();
              if (!sess) return 0;
              const catalogModels = activeModelsForSession();
              const found = catalogModels.find(
                (m) => m.id === sess.model || m.id.endsWith(`/${sess.model}`),
              ) as { contextWindow?: number } | undefined;
              return computeSessionContextUsagePct(
                activeMessages(),
                sess.model,
                found?.contextWindow ?? null,
              );
            }}
          />
        </View>

        <If when={(() => { const sid = activeSession()?.id; return Boolean(sid && pendingAskBySession()[sid]); })()}>
          <AskUserQuestionWizardCard maxWidth={() => chatLayout().messageWidth} />
        </If>
        <If when={(() => { const sid = activeSession()?.id; return Boolean(sid && pendingPlanBySession()[sid]); })()}>
          <PlanViewerAndActionCard maxWidth={() => chatLayout().messageWidth} />
        </If>
        <If when={(() => { const sid = activeSession()?.id; return Boolean(sid && (todosBySession()[sid]?.items.length ?? 0) >= 2); })()}>
          <StickyTodoProgressBar maxWidth={() => chatLayout().inputWidth} />
        </If>
        <GoalIndicator
          maxWidth={() => chatLayout().inputWidth}
          sessionId={() => activeSession()?.id ?? ""}
          goal={() => activeSession()?.goal}
          onEdit={() => {
            const sid = activeSession()?.id;
            if (sid) openEditGoalDialog(sid);
          }}
          onPause={() => {
            const sid = activeSession()?.id;
            if (sid) pauseSessionGoal(sid);
          }}
          onResume={() => {
            const sid = activeSession()?.id;
            if (sid) resumeSessionGoal(sid);
          }}
          onClear={() => {
            const sid = activeSession()?.id;
            if (sid) setSessionGoal(sid, null);
          }}
        />
        {/* Upstream CCAgentSessionView.tsx:4750-4810: interaction cards mutually replace queue & composer */}
        <If
          when={(() => {
            const sid = activeSession()?.id;
            return !sid || (!pendingAskBySession()[sid] && !pendingPlanBySession()[sid]);
          })()}
        >
          {/* Else it stands at the end of the conversation. */}
          <If when={!(hasMessages() && endShown()) && !isSharing()}>
            <PendingQueueBar maxWidth={() => chatLayout().inputWidth} />
          </If>
          <If when={activeSessionReadOnly()}>
            <View
              testID="solo-foreign-workspace-banner"
              style={{
                alignSelf: "center",
                maxWidth: chatLayout().inputWidth,
                marginBottom: SPACE["2"],
                paddingHorizontal: SPACE["4"],
                paddingVertical: SPACE["2"],
                borderRadius: RADIUS.xl,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("warning-bg-soft", tokens().surfaceCard),
              }}
            >
              <Text
                style={{
                  fontSize: FONT.xs,
                  lineHeight: 18,
                  color: themeColor("text-secondary", tokens().textSecondary),
                }}
              >
                {activeSessionReadOnly()}
              </Text>
            </View>
          </If>
          <If
            when={isSharing()}
            else={
              <BeatriceComposer
                variant="chat"
                disabled={() => Boolean(activeSessionReadOnly()) || isClosedTask(activeSession())}
                maxWidth={() => chatLayout().inputWidth}
                railCompact={() => chatLayout().isRailCompact}
              />
            }
          >
            <ShareSelectionBar
              maxWidth={() => chatLayout().inputWidth}
              contentWidth={() => chatLayout().messageWidth}
            />
          </If>
        </If>
      </View>
    </View>
  );
}
