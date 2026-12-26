import { computed, platform, signal, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import type { SoloWorkspaceItem } from "../../transport/types";
import { buildSessionDeepLink } from "../../components/chat/inlineChipsModel";
import { AgentSelect } from "../../components/new-chat/AgentSelect";
import type { AtMentionPanelProps, ComposerPlusQuickAction } from "../../components/new-chat/AtMentionPanel";
import { ComposerRichInput } from "../../components/new-chat/ComposerRichInput";
import { createLazyComponent } from "../../components/LazyMount";

const AtMentionPanel = createLazyComponent<AtMentionPanelProps>("AtMentionPanel", async () => {
  const mod = await import("../../components/new-chat/AtMentionPanel");
  return mod.AtMentionPanel;
});
import { ExtraDirsButton } from "../../components/new-chat/ExtraDirsButton";
import { FolderPickerPopover } from "../../components/new-chat/FolderPickerPopover";
import { ModelSelector } from "../../components/new-chat/ModelSelector";
import { PermissionSelector } from "../../components/new-chat/PermissionSelector";
import { PlanModeIndicator } from "../../components/new-chat/PlanModeIndicator";
import { SendButton } from "../../components/new-chat/SendButton";
import { SendDeliveryTip } from "../../components/new-chat/SendDeliveryTip";
import { WorktreeChipsRow } from "../../components/new-chat/WorktreeChipsRow";
import { WorktreeCreatingOverlay } from "../../components/new-chat/WorktreeCreatingOverlay";
import { requestComposerEditorFocus } from "../../components/new-chat/composerEditorBus";
import { ComposerTaskOf } from "../../components/new-chat/composerTask";
import { insertComposerMentionChip } from "../../components/new-chat/composerEditorCommands";
import { buildFolderPickerOptions } from "../../components/new-chat/composerPalettesModel";
import {
  agentKindOfEngine,
  engineOfAgentKind,
} from "../../components/new-chat/unifiedModelSelectionModel";
import { alternateFollowUpMode } from "../../components/new-chat/worktreeQueueModel";
import { AttachmentTile } from "../../components/new-chat/AttachmentTile";
import { beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  applyUnifiedSessionModelSelection,
  attachFilesToComposer,
  capabilitiesByEngine,
  connectionMode,
  createSoloSessionInWorkspace,
  credentials,
  deleteWorkspaceAction,
  exitPlanMode,
  filesEntries,
  openSettingsAt,
  pickAndImportLocalFolderAction,
  refreshCurrentCredentials,
  selectWorkspace,
  listedSessions,
  messagesBySession,
  setRightSidebarTab,
  setSessionEffort,
  setSessionEngine,
  setSessionFastMode,
  setSessionModel,
  setSessionPermissionMode,
  stopStreaming,
  toggleSessionPlanMode,
  workspaces,
} from "../../state/appStore";
import { cancelQueueEdit, queueEditSaving } from "../../state/app/queueEdit";
import { browserCommentsOf } from "../../state/browserCommentStore";
import { BrowserCommentsChip } from "./BrowserCommentsChip";
import {
  confirmAndEndOrcaTeam,
  isOrcaWorkerSession,
  openOrcaCreateModal,
  orcaTeamsByLead,
} from "../../state/orcaStore";
import { closeRightSidebarTab, openRightSidebarTabs } from "../right-sidebar/rightSidebarChromeModel";
import {
  createModelMemoryAccessors,
  getSessionFavoriteAnchor,
  setSessionFavoriteAnchor,
} from "../../state/modelPrefsStore";
import {
  addReferenceDirForWorkspace,
  addRemoteProjectModalOpen,
  composerSendKey,
  pluginsByEngine,
  referenceDirsByWorkspace,
  refreshWorktreeBranchesAction,
  removeReferenceDirForWorkspace,
  setWorktreeEnabledPref,
  worktreeBranch,
  worktreeBranchesCurrent,
  worktreeBranchesFailed,
  worktreeBranchesList,
  worktreeBranchesLoading,
  worktreeCreatingBranch,
  worktreeDetectData,
  worktreeDetectLoading,
  worktreeEnabled,
} from "../../state/m3Store";
import { followUpBehavior, openNewGoalDialog, setFollowUpBehavior } from "../../state/soloInteractionStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import { computeComposerToolbarCompactness } from "./chatLayoutModel";
import {
  acceptOpenComposerPalette,
  ComposerPalettes,
  stepOpenComposerPalette,
} from "./ComposerPalettes";
import { RunningStatusBar } from "./RunningStatusBar";
import { draggedTask, isDraggedTask } from "./taskDrag";
import { pastedSessionChipAttrs } from "../../components/new-chat/composerEditorNodesModel";
import { sessionUsageOf } from "./sessionUsage";
import { SoloSessionStatusStrip } from "./SoloSessionStatusStrip";
import { requestCompactActiveSession } from "./SoloHeaderActions";

const MODEL_MEMORY = createModelMemoryAccessors();

/**
 * Beatrice ChatInput card aligned 1:1 with upstream `components/new-chat/ChatInput.tsx`:
 *   - Max width 934px (20px wider than the 914px message stream), flat 12px bordered card (no drop shadow)
 *   - Focus-reactive border (`chat-input-border-focus`), `px-[11px] pt-[11px] pb-[6px]`, `min-h-[86px]` chat / `140px` home
 *   - Left toolbar: `[+ ExtraDirsButton]` + `[PermissionSelector]`
 *   - Right toolbar: `[AgentSelect (home)]` + `[ModelSelector]` + `[SendButton]`
 *   - Writes for the open task, or for the side chat `ComposerTaskOf` names
 *   - Below chat composer: subtle metadata strip (project FolderPicker + worktree chip on left, task tokens + context % on right)
 */
export function BeatriceComposer(props: {
  variant: "home" | "chat";
  disabled?: boolean | (() => boolean);
  railCompact?: () => boolean;
  /** Unified input column maxWidth derived from `resolveChatColumnLayout().inputWidth`. */
  maxWidth?: number | (() => number);
}) {
  const tokens = () => activeTheme().tokens;
  const task = ComposerTaskOf();
  const { draft: composerDraft, attachments: composerAttachments, hasAtomChips: composerHasAtomChips } = task;
  const { slashOpen: composerSlashOpen, mentionOpen: composerMentionOpen, plusOpen: composerExtraDirsOpen } = task;
  /** Left out for the open task, so that the action finds it itself. */
  const target = () => (task.main ? undefined : task.id());
  const named = (main: string, side: string) => (task.main ? main : `sidechat-${side}`);
  const send = (delivery?: "queue" | "steer") => {
    composerSlashOpen.set(false);
    composerMentionOpen.set(false);
    task.send(undefined, delivery);
  };
  const focusEditor = () => (task.main ? requestComposerEditorFocus() : task.bridge()?.focus());
  const isDisabled = () =>
    typeof props.disabled === "function" ? props.disabled() : Boolean(props.disabled);
  const composerFocused = signal(false);
  const previewAlternateDelivery = signal(false);
  const extraDirsQuery = signal("");
  const toolbarWidth = signal(0);
  const toolbarCompact = () => computeComposerToolbarCompactness(toolbarWidth());

  const hasSendableDraft = () =>
    composerDraft().trim().length > 0 ||
    composerHasAtomChips() ||
    composerAttachments().length > 0 ||
    (!task.editing() && browserCommentsOf(task.id()).length > 0);
  // Upstream ChatInput.tsx:8244-8246: default SendButton keeps paper-plane; only morphs when previewing alternate delivery.
  const runningGlyph = () =>
    previewAlternateDelivery() ? alternateFollowUpMode(followUpBehavior()) : null;

  const usage = computed(() => sessionUsageOf(task.session()));

  const renderFolderPicker = () => (
    <FolderPickerPopover
      options={() => buildFolderPickerOptions(workspaces())}
      activeRootUri={() => task.workspace()?.rootUri ?? ""}
      activeLabel={() => task.workspace()?.name ?? ""}
      activeIsSsh={() => task.workspace()?.kind === "ssh"}
      triggerVariant={props.variant === "chat" ? "ghost" : "pill"}
      compact={Boolean(props.railCompact?.())}
      onSelectProject={(opt) =>
        props.variant === "home"
          ? createSoloSessionInWorkspace(opt.workspaceId)
          : selectWorkspace(opt.workspaceId)
      }
      onDeleteAwbProject={(opt) => deleteWorkspaceAction(opt.workspaceId)}
      onImportLocalFolder={async () => {
        await pickAndImportLocalFolderAction();
      }}
      onAddRemoteProject={() => addRemoteProjectModalOpen.set(true)}
    />
  );

  const renderWorktreeRow = () => (
    <WorktreeChipsRow
      compact
      cwd={() => task.workspace()?.rootUri ?? null}
      enabled={worktreeEnabled}
      onEnabledChange={(next) => setWorktreeEnabledPref(next)}
      sourceBranch={worktreeBranch}
      onSourceBranchChange={(branch) => worktreeBranch.set(branch)}
      branches={worktreeBranchesList}
      branchesCurrent={worktreeBranchesCurrent}
      branchesLoading={worktreeBranchesLoading}
      branchesFailed={worktreeBranchesFailed}
      detectLoading={worktreeDetectLoading}
      detectData={worktreeDetectData}
      onOpenBranches={() => {
        const root = task.workspace()?.rootUri ?? "";
        void refreshWorktreeBranchesAction(
          connectionMode(),
          credentials(),
          root,
          refreshCurrentCredentials,
        );
      }}
      onRetryBranches={() => {
        const root = task.workspace()?.rootUri ?? "";
        void refreshWorktreeBranchesAction(
          connectionMode(),
          credentials(),
          root,
          refreshCurrentCredentials,
        );
      }}
    />
  );

  const resolvedMaxWidth = () =>
    typeof props.maxWidth === "function" ? props.maxWidth() : (props.maxWidth ?? 934);

  return (
    <View
      style={{
        width: "100%",
        maxWidth: resolvedMaxWidth(),
        alignSelf: "center",
        gap: SPACE["1.5"],
      }}
    >
      <If
        when={Boolean(worktreeCreatingBranch())}
        else={
          <View style={{ width: "100%", gap: SPACE["3.5"] }}>
            <If when={props.variant === "chat"}>
              <RunningStatusBar sessionId={() => task.id()} />
            </If>

            <If when={Boolean(task.session()?.planModeEnabled) || task.session()?.permissionMode === "plan"}>
              <View style={{ width: "100%", marginBottom: -SPACE["1.5"] }}>
                <PlanModeIndicator onExit={() => exitPlanMode(target())} />
              </View>
            </If>

            <ComposerPalettes />

            {/* Flat bordered ChatInput card (upstream rounded-[12px], no shadow, focus-within border) */}
            <View
              testID={named("solo-composer-card", "composer-card")}
              canDrop={(value) => isDraggedTask(value) && !isDisabled()}
              onDrop={({ value }) => {
                const dragged = draggedTask(value);
                if (dragged) task.bridge()?.insertMentionChip(pastedSessionChipAttrs({ href: `beatrice://session/${encodeURIComponent(dragged.task)}`, label: dragged.title || null }));
              }}
              style={{
                borderRadius: RADIUS.xl,
                borderWidth: 1,
                borderColor:
                  composerFocused() && !isDisabled()
                    ? themeColor("chat-input-border-focus", tokens().chatInputBorderFocus)
                    : themeColor("chat-input-border", tokens().chatInputBorder),
                backgroundColor: withBackdropAlpha(
                  themeColor("chat-input-bg", tokens().chatInputBg),
                  wallpaperMode(),
                  "f2",
                ),
                opacity: isDisabled() ? 0.55 : 1,
                paddingHorizontal: 11,
                paddingTop: 11,
                paddingBottom: 6,
                minHeight: props.variant === "home" ? 140 : 86,
                justifyContent: "space-between",
                gap: SPACE["1.5"],
              }}
            >
              <View style={{ gap: SPACE["1.5"] }}>
                <If when={!task.editing()}>
                  <BrowserCommentsChip sessionId={task.id()} />
                </If>
                <If when={composerAttachments().length > 0}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"], paddingTop: 6 }}>
                    <Each of={composerAttachments()} key={(a) => a.id}>
                      {(att) => (
                        <AttachmentTile
                          testID={named(`composer-att-${att().id}`, `att-${att().id}`)}
                          file={att()}
                          folder={task.workspace()?.rootUri}
                          onRemove={() => composerAttachments.update((list) => list.filter((x) => x.id !== att().id))}
                          onDraw={(file) => composerAttachments.update((list) => list.map((x) => (x.id === file.id ? file : x)))}
                        />
                      )}
                    </Each>
                  </View>
                </If>

                <ComposerRichInput
                  variant={props.variant}
                  disabled={isDisabled}
                  onStepPalette={(delta) => stepOpenComposerPalette(task, delta)}
                  onAcceptPalette={() => acceptOpenComposerPalette(task)}
                  onFocusChange={(f) => composerFocused.set(f)}
                />
              </View>

              {/* Upstream ChatInput bottom toolbar: Left = [+ ExtraDirs] + [Permission]; Right = [Agent (home)] + [Model] + [Send] */}
              <View
                testID={named("solo-composer-toolbar", "toolbar")}
                onLayout={({ bounds }) => {
                  if (bounds.size.width > 0 && Math.abs(bounds.size.width - toolbarWidth()) >= 0.01) {
                    toolbarWidth.set(bounds.size.width);
                  }
                }}
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  columnGap: SPACE["2"],
                  rowGap: SPACE["1.5"],
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    // Upstream `ChatInput.tsx:7916`: `gap-1` (4px) in compact chat toolbar (<520px), else `gap-2` (8px).
                    gap: toolbarCompact().dense && props.variant !== "home" ? SPACE["1"] : SPACE["2"],
                    flexShrink: 1,
                    minWidth: 0,
                  }}
                >
                  {(() => {
                    const isRemoteWorkspace = () => {
                      const root = task.workspace()?.rootUri ?? "";
                      return !root || root.startsWith("awb://") || root.startsWith("ssh://");
                    };
                    // Upstream NewMakerDraftRoute.tsx:5516 & CCAgentSessionView.tsx:5198:
                    // Real AWB/SSH workspaces do not expose local host directory picker extraDirs;
                    // local paths and Demo sandbox preserve the text-path reference dir picker.
                    const canEditExtraDirs = () =>
                      connectionMode() === "demo" || !isRemoteWorkspace();
                    const closePlusMenu = (restoreFocus = true) => {
                      composerExtraDirsOpen.set(false);
                      extraDirsQuery.set("");
                      if (restoreFocus) focusEditor();
                    };
                    const plusQuickActions = (): ComposerPlusQuickAction[] => {
                      const sess = task.session();
                      const sid = sess?.id ?? "";
                      const engine = sess?.engine ?? "claude-code";
                      const cap = capabilitiesByEngine()[engine];
                      const busy = task.running();
                      const planSupported = cap ? cap.planModeSupported !== false : true;
                      const inPlan = Boolean(sess?.planModeEnabled) || sess?.permissionMode === "plan";
                      const collabEligible = task.main && Boolean(sid) && !isOrcaWorkerSession(sid);
                      const collabEnabled = Boolean(sid && orcaTeamsByLead()[sid]?.status === "active");

                      const actions: ComposerPlusQuickAction[] = [
                        {
                          id: "new-goal",
                          testID: "composer-plus-goal-btn",
                          icon: "target",
                          label: tr("goal.newGoalMenuItem"),
                          disabled: !sess || busy,
                          disabledReason: busy ? tr("solo.streaming") : undefined,
                          onSelect: () => {
                            closePlusMenu(false);
                            openNewGoalDialog({
                              sessionId: sess?.id,
                              initialObjective: composerDraft(),
                            });
                          },
                        },
                        {
                          id: "plan-mode",
                          testID: "composer-plus-plan-btn",
                          icon: "clipboard-list",
                          label: tr("planMode.menuItem"),
                          checked: inPlan,
                          disabled: !sess || busy || !planSupported,
                          disabledReason: !planSupported
                            ? tr("planMode.unsupported")
                            : busy
                              ? tr("solo.streaming")
                              : undefined,
                          onSelect: () => {
                            closePlusMenu(true);
                            toggleSessionPlanMode(undefined, target());
                          },
                        },
                      ];

                      if (collabEligible) {
                        actions.push({
                          id: "collaboration",
                          testID: "composer-plus-collab-btn",
                          icon: "users",
                          label: tr("solo.collabMode"),
                          checked: collabEnabled,
                          emphasized: collabEnabled,
                          disabled: busy,
                          disabledReason: busy ? tr("solo.streaming") : undefined,
                          onSelect: () => {
                            closePlusMenu(true);
                            if (collabEnabled) {
                              void confirmAndEndOrcaTeam(sid, {
                                onCloseTab: () => {
                                  const next = closeRightSidebarTab(
                                    "orca",
                                    "orca",
                                    openRightSidebarTabs(),
                                  );
                                  if (next) setRightSidebarTab(next);
                                },
                              }).then((res) => {
                                if (res.error) {
                                  showToast({ title: res.error, tone: "error" });
                                } else if (res.ended) {
                                  showToast({ title: tr("orca.teamEnded"), tone: "info" });
                                }
                              });
                            } else {
                              openOrcaCreateModal({
                                leadSessionId: sid,
                                mode: "enable",
                                showWorkdir: false,
                              });
                            }
                          },
                        });
                      }
                      return actions;
                    };

                    return (
                      <ExtraDirsButton
                        extraDirsCount={() => {
                          const root = task.workspace()?.rootUri ?? "";
                          return root ? (referenceDirsByWorkspace()[root]?.length ?? 0) : 0;
                        }}
                        hasReferenceDirs={canEditExtraDirs}
                        open={composerExtraDirsOpen}
                        onOpenChange={(next) => {
                          composerExtraDirsOpen.set(next);
                          if (next) {
                            composerSlashOpen.set(false);
                            composerMentionOpen.set(false);
                          } else {
                            extraDirsQuery.set("");
                            focusEditor();
                          }
                        }}
                        visualVariant={props.variant === "home" ? "create-agent" : "default"}
                        panel={
                          <If when={composerExtraDirsOpen()}>
                            <AtMentionPanel
                            embedded
                            maxHeight={props.variant === "home" ? 240 : 300}
                            query={extraDirsQuery}
                            onQueryChange={(q) => extraDirsQuery.set(q)}
                            files={filesEntries}
                            plugins={() =>
                              pluginsByEngine()[task.session()?.engine ?? "claude-code"] ?? []
                            }
                            sessions={listedSessions}
                            activeSessionId={task.id}
                            workingDir={() => task.workspace()?.rootUri ?? ""}
                            quickActions={plusQuickActions}
                            referenceDirs={() => {
                              const root = task.workspace()?.rootUri ?? "";
                              return root ? (referenceDirsByWorkspace()[root] ?? []) : [];
                            }}
                            onAddReferenceDir={
                              canEditExtraDirs()
                                ? (dirPath) => {
                                    const root = task.workspace()?.rootUri ?? "";
                                    if (root) addReferenceDirForWorkspace(root, dirPath);
                                  }
                                : undefined
                            }
                            onRemoveReferenceDir={
                              canEditExtraDirs()
                                ? (dirPath) => {
                                    const root = task.workspace()?.rootUri ?? "";
                                    if (root) removeReferenceDirForWorkspace(root, dirPath);
                                  }
                                : undefined
                            }
                            onAttachFiles={() => void attachFilesToComposer(target())}
                            onSelectFile={(relPath) => {
                              closePlusMenu(true);
                              const base = relPath.split(/[\\/]/).filter(Boolean).pop() || relPath;
                              insertComposerMentionChip({
                                kind: relPath.endsWith("/") ? "dir" : "file",
                                label: base,
                                path: relPath.replace(/\/+$/, ""),
                              }, undefined, task);
                            }}
                            onSelectSession={({ sessionId, title }) => {
                              closePlusMenu(true);
                              insertComposerMentionChip({
                                kind: "session",
                                label: title || sessionId,
                                path: buildSessionDeepLink(sessionId),
                                titled: Boolean(title),
                              }, undefined, task);
                            }}
                            onSelectPlugin={(pluginName) => {
                              closePlusMenu(true);
                              insertComposerMentionChip(
                                {
                                  kind: "slash",
                                  label: pluginName.replace(/^\/+/, ""),
                                  path: pluginName.replace(/^\/+/, ""),
                                },
                                "/",
                                task,
                              );
                            }}
                            onClose={() => closePlusMenu(true)}
                            />
                          </If>
                        }
                      />
                    );
                  })()}

                  <PermissionSelector
                    testID={named("solo-permission-select", "perm-select")}
                    engine={task.session()?.engine ?? "claude-code"}
                    capabilityModes={
                      capabilitiesByEngine()[task.session()?.engine ?? "claude-code"]
                        ?.permissionModes
                    }
                    permissionMode={task.session()?.permissionMode ?? "default"}
                    dense={false}
                    disabled={task.editing()}
                    iconOnly={toolbarCompact().compact}
                    visualVariant={props.variant === "home" ? "create-agent" : "default"}
                    onPermissionModeChange={(mode) => setSessionPermissionMode(mode, target())}
                  />
                </View>

                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    // Upstream `ChatInput.tsx:8005`: `gap-1` (4px) in compact chat toolbar (<520px), else `gap-2` (8px).
                    gap: toolbarCompact().dense && props.variant !== "home" ? SPACE["1"] : SPACE["2"],
                    flexShrink: 1,
                    minWidth: 0,
                    overflow: "hidden",
                  }}
                >
                  <If when={props.variant === "home"}>
                    <AgentSelect
                      testID="solo-engine-select"
                      value={engineOfAgentKind(task.session()?.engine ?? "claude-code")}
                      visualVariant="create-agent"
                      onChange={(vendor) => setSessionEngine(agentKindOfEngine(vendor))}
                    />
                  </If>

                  <ModelSelector
                    testID={named("solo-model-select", "model-select")}
                    unifiedPanel={false}
                    scope={props.variant === "home" ? "draft" : "session"}
                    capabilitiesByEngine={capabilitiesByEngine()}
                    engine={task.session()?.engine ?? "claude-code"}
                    modelId={
                      task.session()?.model ||
                      (capabilitiesByEngine()[task.session()?.engine ?? "claude-code"]?.defaultModel ?? "")
                    }
                    effort={task.session()?.effort ?? null}
                    fastMode={Boolean(task.session()?.fastMode)}
                    dense={false}
                    disabled={task.editing()}
                    compactToolbar={toolbarCompact().dense}
                    ultraCompactToolbar={toolbarCompact().compact}
                    agentIdentity={
                      props.variant === "chat"
                        ? {
                            vendorKey: engineOfAgentKind(task.session()?.engine ?? "claude-code"),
                            state: "current",
                          }
                        : undefined
                    }
                    modelMemory={MODEL_MEMORY}
                    selectedFavoriteUid={getSessionFavoriteAnchor(task.session()?.id)}
                    onSessionFavoriteAnchorChange={(uid) => {
                      const sess = task.session();
                      if (sess) setSessionFavoriteAnchor(sess.id, uid);
                    }}
                    onModelChange={(model) => setSessionModel(model, target())}
                    onEffortChange={(eff) => setSessionEffort(eff, target())}
                    onFastModeChange={(enabled) => setSessionFastMode(enabled, target())}
                    onNavigateToProviders={
                      connectionMode() === "real" ? undefined : () => openSettingsAt("providers")
                    }
                    // Another engine could not go on from the copy of the task's conversation.
                    agentSwitch={
                      task.main && props.variant === "chat"
                        ? {
                            currentVendor: engineOfAgentKind(task.session()?.engine ?? "claude-code"),
                            confirmBrowseSwitch: async (targetVendor) => {
                              if (!messagesBySession()[task.id()]?.length) return true;
                              const targetLabel =
                                targetVendor === "codex" ? "Codex" : "Claude Code";
                              return requestConfirm({
                                testID: "cross-engine-switch-confirm",
                                title: trVars("newChat.modelSelector.agentSwitch.confirmTitle", {
                                  agent: targetLabel,
                                }),
                                description: trVars(
                                  "newChat.modelSelector.agentSwitch.confirmDesc",
                                  { agent: targetLabel },
                                ),
                                confirmLabel: tr(
                                  "newChat.modelSelector.agentSwitch.confirmAction",
                                ),
                                cancelLabel: tr("common.cancel"),
                              });
                            },
                            onSwitch: (args) => {
                              applyUnifiedSessionModelSelection({
                                engine: args.targetAgent,
                                model: args.modelId,
                                effort: args.effort === "" ? null : args.effort,
                              });
                            },
                          }
                        : undefined
                    }
                  />

                  <If when={!task.editing() && task.running() && hasSendableDraft()}>
                    <SendButton
                      testID={named("solo-stop-btn", "stop-btn")}
                      isStreaming
                      disabled={false}
                      visualVariant={props.variant === "home" ? "create-agent" : "default"}
                      onPress={() => stopStreaming(target())}
                    />
                  </If>

                  <If when={task.editing()}>
                    <Button
                      testID={named("solo-queue-edit-cancel", "queue-edit-cancel")}
                      accessibilityLabel={tr("newChat.pendingQueue.editCancelAria")}
                      tooltip={beatriceTooltip(tr("newChat.pendingQueue.editCancelAria"), undefined, "top")}
                      disabled={queueEditSaving(task.id())}
                      onPress={() => cancelQueueEdit(task.id())}
                      hoverStyle={{ backgroundColor: themeColor("model-trigger-hover", tokens().surfaceHover) }}
                      style={{
                        width: 30,
                        height: 30,
                        flexShrink: 0,
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        backgroundColor: themeColor("composer-pill-bg", tokens().chatInputBg),
                        opacity: queueEditSaving(task.id()) ? 0.4 : 1,
                      }}
                    >
                      <Icon name="x" size={15} strokeWidth={2} color={themeColor("composer-pill-icon", tokens().textSecondary)} />
                    </Button>
                    <SendButton
                      testID={named("solo-queue-edit-save", "queue-edit-save")}
                      action="save"
                      ariaLabel={tr("newChat.pendingQueue.editSaveAria")}
                      disabled={isDisabled() || queueEditSaving(task.id()) || !hasSendableDraft()}
                      onPress={() => send()}
                    />
                  </If>

                  <If when={!task.editing()}>
                    <If
                      when={task.running() && hasSendableDraft()}
                      else={
                        <SendButton
                          testID={task.running() ? named("solo-stop-btn", "stop-btn") : named("solo-send-btn", "send-btn")}
                          isStreaming={task.running()}
                          disabled={isDisabled() || (!task.running() && !hasSendableDraft())}
                          visualVariant={props.variant === "home" ? "create-agent" : "default"}
                          onPress={() => {
                            if (isDisabled()) {
                              showToast({ title: tr("solo.foreignWorkspaceReadOnly"), tone: "warning" });
                              return;
                            }
                            if (task.running()) {
                              stopStreaming(target());
                              return;
                            }
                            send();
                          }}
                        />
                      }
                    >
                      <SendDeliveryTip
                        enabled={() => task.running() && hasSendableDraft()}
                        defaultMode={followUpBehavior}
                        modifierSendsAlternate={() => composerSendKey() === "enter"}
                        platform={platform.os}
                        onSend={send}
                        onDefaultChange={(mode) => setFollowUpBehavior(mode)}
                        onAlternatePreviewChange={(active) => previewAlternateDelivery.set(active)}
                      >
                        <SendButton
                          testID={named("solo-queue-send-btn", "queue-send-btn")}
                          disabled={false}
                          suppressTooltip
                          alternateGlyph={runningGlyph()}
                          visualVariant={props.variant === "home" ? "create-agent" : "default"}
                          onPress={() => {
                            send();
                          }}
                        />
                      </SendDeliveryTip>
                    </If>
                  </If>
                </View>
              </View>
            </View>

            {/* Upstream CCAgentSessionView.tsx:5253-5369: subtle h-5 (20px) metadata strip 16px below chat composer */}
            <If when={props.variant === "chat"}>
              <View
                testID={named("solo-composer-meta-strip", "meta-strip")}
                style={{
                  marginTop: 2,
                  minHeight: 20,
                  paddingHorizontal: SPACE["1"],
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  columnGap: SPACE["3"],
                  rowGap: SPACE["1"],
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minWidth: 0, flexShrink: 1 }}>
                  <If when={task.main} else={<TaskFolder workspace={task.workspace()} />}>
                    {renderFolderPicker()}
                    <If when={!isDisabled()}>{renderWorktreeRow()}</If>
                  </If>
                </View>

                <SoloSessionStatusStrip
                  engine={() => task.session()?.engine ?? "claude-code"}
                  sessionTokenTotal={() => usage().tokenTotal}
                  sessionCostUsd={() => usage().costUsd}
                  sessionTokensFromLedger={() => usage().fromLedger}
                  latestTurnUsage={() => usage().latestTurn}
                  contextTokens={() => usage().contextTokens}
                  contextWindow={() => usage().contextWindow}
                  contextUsagePct={() => usage().contextPct}
                  compacting={task.running}
                  onCompact={
                    task.main && !isDisabled()
                      ? () => {
                          void requestCompactActiveSession();
                        }
                      : undefined
                  }
                />
              </View>
            </If>
          </View>
        }
      >
        <WorktreeCreatingOverlay branchName={() => worktreeCreatingBranch() ?? ""} />
      </If>
    </View>
  );
}

/** Where a side chat works: the folder of the task beside it, which is not changed here. */
function TaskFolder(props: { workspace: SoloWorkspaceItem | null }): JSX.Element {
  const name = () => (props.workspace?.rootUri === "awb://default" ? `${tr("quickChat.dialogue")} default` : (props.workspace?.name ?? ""));
  return (
    <View style={{ flexShrink: 1, minWidth: 0, maxWidth: 160, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
      <Icon name={props.workspace?.kind === "ssh" ? "cloud" : "monitor"} size={12} color={themeColor("workingdir-icon", activeTheme().tokens.textTertiary)} />
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["11"], color: themeColor("workingdir-text", activeTheme().tokens.textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
    </View>
  );
}
