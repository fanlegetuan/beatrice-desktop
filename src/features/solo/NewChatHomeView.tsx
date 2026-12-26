/**
 * INPUT:  Active draft session, workspace/worktree signals, unified `resolveChatColumnLayout`,
 *         and viewport container size (`containerWidth`, `containerHeight`).
 * OUTPUT: Blank New Chat home screen (`solo-home-view`) with narrow `< 560px` header stacking,
 *         Real-mode & narrow-viewport `HomeUsageDashboard` omission (`DIFF-019` / `M03`),
 *         and unified `BeatriceComposer` + starter prompts.
 * POS:    Solo blank/draft home surface (`src/features/solo/`).
 */
import { cleanup, computed, effect, platform, Scroll, signal, Storage, Text, untracked, View } from "nsh";
import { Button } from "nsh/base";
import { BrandLockup } from "../../components/BrandLockup";
import { Icon, type IconName } from "../../components/Icon";
import { reportSilentError } from "../../utils/diagnostics";
import { shouldHideContentHeader } from "../../components/layout/chromeLayoutModel";
import { InvisibleWindowDragStrip } from "../../components/layout/windowDrag";
import { FolderPickerPopover } from "../../components/new-chat/FolderPickerPopover";
import { GoalIndicator } from "../../components/new-chat/GoalIndicator";
import { HomeUsageDashboard } from "../../components/new-chat/HomeUsageDashboard";
import { WorktreeChipsRow } from "../../components/new-chat/WorktreeChipsRow";
import { homeSuggestionPreview } from "../../components/new-chat/composerEditorBus";
import { buildFolderPickerOptions } from "../../components/new-chat/composerPalettesModel";
import {
  buildUsageHistoryPayloadFromSources,
  localDayKey,
} from "../../components/new-chat/usageDashboardModel";
import { tr, trVars } from "../../i18n";
import {
  activeSession,
  activeWorkspace,
  composerDraft,
  connectionMode,
  createSoloSessionInWorkspace,
  credentials,
  deleteWorkspaceAction,
  leftSidebarCollapsed,
  leftSidebarRail,
  nodeConnectionState,
  pauseSessionGoal,
  pickAndImportLocalFolderAction,
  refreshCurrentCredentials,
  resumeSessionGoal,
  setSessionGoal,
  workspaces,
} from "../../state/appStore";
import { startForDraft } from "../../state/app/draftAgents";
import { scopedStorageKey } from "../../state/persistence";
import {
  addRemoteProjectModalOpen,
  homeUsageDashboardCollapsed,
  homeUsageDashboardEnabled,
  homeUsageDashboardRefreshing,
  refreshWorktreeBranchesAction,
  setHomeUsageDashboardCollapsed,
  setWorktreeEnabledPref,
  worktreeBranch,
  worktreeBranchesCurrent,
  worktreeBranchesFailed,
  worktreeBranchesList,
  worktreeBranchesLoading,
  worktreeDetectData,
  worktreeDetectLoading,
  worktreeEnabled,
} from "../../state/m3Store";
import { personalUsageHistoryRows } from "../../state/p2NodeStore";
import { operatorUsageRecords } from "../../state/settingsWaveDStore";
import { promptRecommendationEnabled } from "../settings/settingsAdvancedBatchModel";
import { activeWideChatWidthPercent } from "../../state/chatLayoutPreferenceStore";
import { openEditGoalDialog } from "../../state/soloInteractionStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { DEMO_FIXED_TS } from "../../transport/demoDefaults";
import { BeatriceComposer } from "./BeatriceComposer";
import { bindWindow } from "../../state/windowState";
import {
  NEW_CHAT_MIN_INPUT_WIDTH,
  STANDARD_CHAT_MESSAGE_WIDTH,
  resolveChatColumnLayout,
} from "./chatLayoutModel";

interface HomeSuggestionItem {
  id: string;
  icon: IconName;
  labelKey: string;
  promptKey: string;
}

const HOME_SUGGESTION_BATCHES: ReadonlyArray<ReadonlyArray<HomeSuggestionItem>> = [
  [
    { id: "watchWebpage", icon: "eye", labelKey: "solo.suggestions.watchWebpage", promptKey: "solo.suggestions.watchWebpagePrompt" },
    { id: "writeReadme", icon: "file-text", labelKey: "solo.suggestions.writeReadme", promptKey: "solo.suggestions.writeReadmePrompt" },
    { id: "uncommittedChanges", icon: "folder-git-2", labelKey: "solo.suggestions.tests", promptKey: "solo.suggestions.testsPrompt" },
    { id: "explainFlow", icon: "route", labelKey: "solo.suggestions.explainFlow", promptKey: "solo.suggestions.explainFlowPrompt" },
  ],
  [
    { id: "initAgentDoc", icon: "file-text", labelKey: "solo.suggestions.initAgentDoc", promptKey: "solo.suggestions.initAgentDocPrompt" },
    { id: "whatCanDo", icon: "sparkles", labelKey: "solo.suggestions.whatCanDo", promptKey: "solo.suggestions.whatCanDoPrompt" },
    { id: "fixTests", icon: "flask-conical", labelKey: "solo.suggestions.fixTests", promptKey: "solo.suggestions.fixTestsPrompt" },
    { id: "explainFlow2", icon: "route", labelKey: "solo.suggestions.explainFlow", promptKey: "solo.suggestions.explainFlowPrompt" },
  ],
  [
    { id: "arch", icon: "book-open", labelKey: "solo.suggestions.arch", promptKey: "solo.suggestions.archPrompt" },
    { id: "diff", icon: "message-square-plus", labelKey: "solo.suggestions.diff", promptKey: "solo.suggestions.diffPrompt" },
    { id: "tests", icon: "folder-git-2", labelKey: "solo.suggestions.tests", promptKey: "solo.suggestions.testsPrompt" },
    { id: "ssh", icon: "server", labelKey: "solo.suggestions.ssh", promptKey: "solo.suggestions.sshPrompt" },
  ],
];

const HOME_SUGGESTIONS_HIDDEN_SUFFIX = "homeSuggestionsHidden.v1";

/** Beatrice New Chat / Empty Session home screen mirroring upstream NewMakerDraftRoute. */
export function NewChatHomeView() {
  const own = bindWindow();
  const tokens = () => activeTheme().tokens;
  const containerHeight = signal(825);
  const containerWidth = signal(1180);
  const suggestionBatchIdx = signal(0);
  const suggestionsHidden = signal(false);
  const suggestionsGroupHovered = signal(false);

  const hiddenKey = scopedStorageKey(HOME_SUGGESTIONS_HIDDEN_SUFFIX);
  if (hiddenKey) {
    void Storage.getItem(hiddenKey)
      .then((raw) => {
        if (raw === "1") suggestionsHidden.set(true);
      })
      .catch((err) => reportSilentError("homeSuggestions.loadHidden", err));
  }

  cleanup(() => {
    homeSuggestionPreview.set(null);
  });

  const draftId = computed(() => (nodeConnectionState() === "connected" ? (activeSession()?.id ?? "") : ""));
  effect(() => {
    const id = draftId();
    if (id) return untracked(() => startForDraft(id));
  });

  const visibleSuggestions = () => {
    const batch = HOME_SUGGESTION_BATCHES[suggestionBatchIdx() % HOME_SUGGESTION_BATCHES.length];
    return isDraftNarrow() ? batch.slice(0, 2) : batch;
  };
  const defaultDialogueWorkspace = () =>
    workspaces().find((w) => w.rootUri === "awb://default") ?? null;
  const homeLayout = () =>
    resolveChatColumnLayout({
      containerWidth: containerWidth(),
      standardCap: STANDARD_CHAT_MESSAGE_WIDTH,
      widePercent: activeWideChatWidthPercent(),
      minInputWidth: NEW_CHAT_MIN_INPUT_WIDTH,
    });
  // Upstream NewMakerDraftRoute.tsx:690, 5297-5322: narrow draft (< 560px content pane)
  // tightens top padding to max(64px, 18vh)+32 and stacks FolderPicker/Worktree under BrandLockup.
  const isDraftNarrow = () => containerWidth() < 560;
  const homePaddingTop = () => {
    const winH = containerHeight() + 75;
    return isDraftNarrow()
      ? Math.max(64, Math.round(winH * 0.18)) + 32
      : Math.max(96, Math.round(winH * 0.28)) + 32;
  };
  // Upstream NewMakerDraftRoute.tsx & newMakerCreateAgentVisualContract.test.ts:39 omit
  // HomeUsageDashboard in real workspaces and narrow/short windows so the card never clips.
  // Keep Demo-mode tall desktop (>=760px content height) widget path intact for M3 Batch 4b.
  const showHomeUsageDashboard = () =>
    homeUsageDashboardEnabled() &&
    connectionMode() === "demo" &&
    !isDraftNarrow() &&
    containerHeight() >= 760;
  const usageHistory = () =>
    buildUsageHistoryPayloadFromSources({
      historyRows: personalUsageHistoryRows(),
      operatorRecords: operatorUsageRecords(),
      todayKey: localDayKey(DEMO_FIXED_TS),
    });

  const needsInvisibleDragStrip = () =>
    shouldHideContentHeader({
      isMac: platform.os === "macos",
      sidebarVisible: !leftSidebarCollapsed() && !leftSidebarRail(),
      hasHeaderContent: false,
      rightSidebarAvailable: true,
    });

  return (
    <View
      style={{ flex: 1, minHeight: 0, width: "100%", position: "relative" }}
      onLayout={({ bounds }) => {
        if (bounds.size.height > 0 && Math.abs(bounds.size.height - containerHeight()) >= 0.01) {
          containerHeight.set(bounds.size.height);
        }
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - containerWidth()) >= 0.01) {
          containerWidth.set(bounds.size.width);
        }
      }}
    >
      <If when={needsInvisibleDragStrip()}>
        <InvisibleWindowDragStrip />
      </If>
      <Scroll style={{ flex: 1, minHeight: 0, width: "100%" }}>
        <View
          testID="solo-home-view"
          style={{
            width: "100%",
            minHeight: "100%",
            alignItems: "center",
            justifyContent: "flex-start",
            paddingHorizontal: homeLayout().outerInputPad,
            paddingTop: homePaddingTop(),
            paddingBottom: SPACE["12"],
          }}
        >
          <View testID="solo-home-column" style={{ width: "100%", maxWidth: homeLayout().inputWidth }}>
            {/* Upstream NewMakerDraftRoute.tsx:5305-5414: BrandLockup + FolderPicker & Worktree (stacks on narrow <560px pane) */}
            <View
              testID="home-header-row"
              style={{
                width: "100%",
                flexDirection: isDraftNarrow() ? "column" : "row",
                alignItems: isDraftNarrow() ? "flex-start" : "flex-end",
                justifyContent: isDraftNarrow() ? "flex-start" : "space-between",
                gap: SPACE["3"],
                marginBottom: 15,
              }}
            >
              <BrandLockup testID="home-brand-lockup" />
              <View
                testID="home-header-controls"
                style={{
                  flexDirection: "row",
                  flexWrap: isDraftNarrow() ? "wrap" : "nowrap",
                  alignItems: "center",
                  gap: SPACE["2"],
                  flexShrink: isDraftNarrow() ? 1 : 0,
                }}
              >
                <FolderPickerPopover
                  placement="bottom"
                  align="end"
                  allowDialogue={Boolean(defaultDialogueWorkspace())}
                  options={() => buildFolderPickerOptions(workspaces())}
                  activeRootUri={() => activeWorkspace()?.rootUri ?? ""}
                  activeLabel={() => activeWorkspace()?.name ?? ""}
                  activeIsSsh={() => activeWorkspace()?.kind === "ssh"}
                  onSelectDialogue={() => {
                    const defWs = defaultDialogueWorkspace();
                    if (defWs) createSoloSessionInWorkspace(defWs.id);
                  }}
                  onSelectProject={(opt) => createSoloSessionInWorkspace(opt.workspaceId)}
                  onDeleteAwbProject={(opt) => deleteWorkspaceAction(opt.workspaceId)}
                  onImportLocalFolder={async () => {
                    await pickAndImportLocalFolderAction();
                  }}
                  onAddRemoteProject={() => {
                    addRemoteProjectModalOpen.set(true);
                  }}
                />
                <WorktreeChipsRow
                  compact
                  cwd={() => activeWorkspace()?.rootUri ?? null}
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
                    const root = activeWorkspace()?.rootUri ?? "";
                    void refreshWorktreeBranchesAction(
                      connectionMode(),
                      credentials(),
                      root,
                      refreshCurrentCredentials,
                    );
                  }}
                  onRetryBranches={() => {
                    const root = activeWorkspace()?.rootUri ?? "";
                    void refreshWorktreeBranchesAction(
                      connectionMode(),
                      credentials(),
                      root,
                      refreshCurrentCredentials,
                    );
                  }}
                />
              </View>
            </View>

            <View style={{ width: "100%", gap: SPACE["2"] }}>
              <GoalIndicator
                maxWidth={() => homeLayout().inputWidth}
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
              <BeatriceComposer
                variant="home"
                maxWidth={() => homeLayout().inputWidth}
                railCompact={() => homeLayout().isRailCompact}
              />
            </View>

            {/* Upstream HomeSuggestionList.tsx:102-171: mt-4, gap-px, h-[38px], rounded-full, px-3, gap-2.5, 16px icon + hover Shuffle/Dismiss */}
            <If when={promptRecommendationEnabled() && !suggestionsHidden()}>
              <View
                testID="home-suggestions"
                onMouseEnter={() => suggestionsGroupHovered.set(true)}
                onMouseLeave={own(() => {
                  suggestionsGroupHovered.set(false);
                  homeSuggestionPreview.set(null);
                })}
                style={{
                  width: "100%",
                  alignItems: "flex-start",
                  marginTop: SPACE["4"],
                  gap: 2,
                }}
              >
                <View style={{ width: "100%", alignItems: "flex-start", gap: 1 }}>
                  <Each of={visibleSuggestions()} key={(item) => item.id}>
                    {(item, index) => (
                      <Button
                        testID={`home-suggestion-${index()}`}
                        onMouseEnter={own(() => homeSuggestionPreview.set(trVars(item().promptKey, { appTitle: tr("app.title") })))}
                        onMouseLeave={own(() => homeSuggestionPreview.set(null))}
                        onPress={() => {
                          homeSuggestionPreview.set(null);
                          composerDraft.set(trVars(item().promptKey, { appTitle: tr("app.title") }));
                        }}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{
                          height: 38,
                          paddingHorizontal: SPACE["3"],
                          borderRadius: RADIUS.full,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE["2.5"],
                        }}
                      >
                        <Icon
                          name={item().icon}
                          size={16}
                          strokeWidth={1.85}
                          color={themeColor("text-secondary", tokens().textSecondary)}
                        />
                        <Text
                          style={{
                            fontSize: FONT.sm,
                            color: themeColor("text-secondary", tokens().textSecondary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {trVars(item().labelKey, { appTitle: tr("app.title") })}
                        </Text>
                      </Button>
                    )}
                  </Each>
                </View>

                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                    paddingLeft: SPACE["1.5"],
                    marginTop: 2,
                    opacity: suggestionsGroupHovered() ? 1 : 0,
                  }}
                >
                  <Button
                    testID="home-suggestions-shuffle"
                    onPress={() => {
                      homeSuggestionPreview.set(null);
                      suggestionBatchIdx.set((suggestionBatchIdx() + 1) % HOME_SUGGESTION_BATCHES.length);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 24,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.full,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1"],
                    }}
                  >
                    <Icon name="shuffle" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {tr("solo.suggestions.shuffle")}
                    </Text>
                  </Button>
                  <Button
                    testID="home-suggestions-dismiss"
                    onPress={() => {
                      homeSuggestionPreview.set(null);
                      suggestionsHidden.set(true);
                      const k = scopedStorageKey(HOME_SUGGESTIONS_HIDDEN_SUFFIX);
                      if (k) void Storage.setItem(k, "1").catch((err) => reportSilentError("homeSuggestions.saveHidden", err));
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 24,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.full,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1"],
                    }}
                  >
                    <Icon name="x" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {tr("solo.suggestions.dismiss")}
                    </Text>
                  </Button>
                </View>
              </View>
            </If>

            <If when={showHomeUsageDashboard()}>
              <View style={{ width: "100%", marginTop: SPACE["5"] }}>
                <HomeUsageDashboard
                  history={usageHistory}
                  collapsed={homeUsageDashboardCollapsed}
                  refreshing={homeUsageDashboardRefreshing}
                  onToggleCollapsed={() => setHomeUsageDashboardCollapsed(!homeUsageDashboardCollapsed())}
                />
              </View>
            </If>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
