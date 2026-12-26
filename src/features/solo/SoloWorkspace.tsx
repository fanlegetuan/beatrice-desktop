/**
 * INPUT:  Active Solo session, messages, hydration state, and view route from `src/state/appStore.ts`.
 * OUTPUT: Solo main pane (`ContentHeader`, `ShellBanners`, `SoloMessageStream`, `SoloHistoryStatusCard`,
 *         `NewChatHomeView`, interactive cards, and `BeatriceComposer`).
 * POS:    Primary Solo workspace view (`src/features/solo/`). See `src/features/solo/AGENTS.md`.
 */
import { Text, View, effect, linkedSignal, signal, untracked } from "nsh";
import { Icon } from "../../components/Icon";
import { requestConfirm, showToast } from "../../components/ui";
import { ContentHeader } from "../../components/layout/ContentHeader";
import { FadeSwitcher } from "../../components/layout/FadeSwitcher";
import { ShellBanners } from "../../components/layout/ShellBanners";
import { rightSidebarDetached } from "../../components/layout/sidebarWindowModel";
import { WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { tr } from "../../i18n";
import {
  activeMessages,
  activeSession,
  deleteSoloSession,
  leftSidebarCollapsed,
  leftSidebarRail,
  leftSidebarWidth,
  renameSession,
  rightSidebarOpen,
} from "../../state/appStore";
import { soloView } from "../../state/m3Store";
import { SPACE } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import { createLazyComponent } from "../../components/LazyMount";
import { NewChatHomeView } from "./NewChatHomeView";
import { SessionRenameInput } from "./SessionRenameInput";
import { SoloHeaderWorkdirButtons, SoloSessionMoreMenu } from "./SoloHeaderActions";
import { orcaCreateModalRequest } from "../../state/orcaStore";
import { SoloWorkspaceModals } from "./SoloWorkspaceModals";
import { SplitView, TaskDropPlace } from "./SplitView";
import { TaskView, isHistoryShown } from "./TaskView";
import { closeStrayPanes, hasStrayPane, splitRoot } from "../../state/splitView";
import { bindWindow } from "../../state/windowState";

const AutomationsView = createLazyComponent<Record<string, never>>("AutomationsView", async () => {
  const mod = await import("./AutomationsView");
  return mod.AutomationsView;
});
const FeedbackPage = createLazyComponent<Record<string, never>>("FeedbackPage", async () => {
  const mod = await import("./FeedbackPage");
  return mod.FeedbackPage;
});
const PluginsSkillsView = createLazyComponent<Record<string, never>>("PluginsSkillsView", async () => {
  const mod = await import("./PluginsSkillsView");
  return mod.PluginsSkillsView;
});
const WorkdirBrowseView = createLazyComponent<Record<string, never>>("WorkdirBrowseView", async () => {
  const mod = await import("./WorkdirBrowseView");
  return mod.WorkdirBrowseView;
});
const OrcaCreateWorkerModalHost = createLazyComponent<Record<string, never>>("OrcaCreateWorkerModalHost", async () => {
  const mod = await import("./OrcaCreateWorkerModal");
  return mod.OrcaCreateWorkerModalHost;
});

/** Solo workspace main area routing Chat, Automations, and Plugins/Skills with Session Goal & Rename header controls. */
export function SoloWorkspace() {
  const own = bindWindow();
  const tokens = () => activeTheme().tokens;
  const hasMessages = () => activeMessages().length > 0;
  const showSessionShell = () => hasMessages() || isHistoryShown();
  const chatAreaWidth = signal(1180);
  const editingSessionId = linkedSignal<string | null>(() => {
    void activeSession()?.id;
    return null;
  });
  const editingTitle = () => editingSessionId() !== null;

  effect(() => {
    if (!hasStrayPane()) return;
    let alive = true;
    queueMicrotask(
      own(() => {
        if (alive && untracked(hasStrayPane)) closeStrayPanes();
      }),
    );
    return () => {
      alive = false;
    };
  });

  function startRename(): void {
    const cur = activeSession();
    if (!cur) return;
    editingSessionId.set(cur.id);
  }

  function endRename(): void {
    editingSessionId.set(null);
  }

  async function handleMenuDeleteSession(): Promise<void> {
    const cur = activeSession();
    if (!cur) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("ccAgent.sidebar.confirmDelete.title"),
      description: `${cur.title} — ${tr("ccAgent.sidebar.confirmDelete.description")}`,
      destructive: true,
    });
    if (!ok) return;
    deleteSoloSession(cur.id);
    showToast({ title: `${tr("toast.sessionDeleted")}: ${cur.title}`, tone: "info" });
  }

  const hasHeader = () => soloView() === "chat" && showSessionShell();

  return (
    <View
      testID="solo-workspace"
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor:
          wallpaperMode() !== "off"
            ? "transparent"
            : themeColor("content-area", tokens().surface),
      }}
    >
      <ContentHeader
        testID="solo-content-header"
        sidebarVisible={!leftSidebarCollapsed() && !leftSidebarRail()}
        showCollapsedActions={leftSidebarCollapsed() || leftSidebarRail()}
        isSidebarRail={leftSidebarRail() && !leftSidebarCollapsed()}
        sidebarWidth={leftSidebarWidth()}
        hasHeaderContent={hasHeader()}
        rightSidebarAvailable={soloView() === "chat"}
        reserveRightChrome={!(rightSidebarOpen() && !rightSidebarDetached() && soloView() === "chat")}
        topRightToggleCount={soloView() === "chat" ? 2 : 0}
        showBorder={hasHeader()}
      >
        {/* Keep middle ContentHeader container draggable (upstream SessionContentHeader); only interactive children opt into no-drag */}
        <View
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: SPACE["1"] }}
        >
          <If when={soloView() === "chat" && showSessionShell()}>
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 2 }}>
              <If when={!editingTitle() && Boolean(activeSession()?.pinned)}>
                <View style={{ marginRight: 4, flexShrink: 0 }}>
                  <Icon
                    name="pin"
                    size={13}
                    color={themeColor("cmd-palette-item-meta", tokens().textTertiary)}
                  />
                </View>
              </If>
              <If
                when={editingTitle()}
                else={
                  <View
                    testID="solo-rename-btn"
                    desktop={WINDOW_NO_DRAG_DESKTOP}
                    onPress={(ev) => {
                      if (ev.clickCount >= 2) startRename();
                    }}
                    style={{
                      flexShrink: 1,
                      minWidth: 0,
                      height: 28,
                      paddingLeft: 0,
                      flexDirection: "row",
                      alignItems: "center",
                      maxWidth: Math.max(320, Math.round((chatAreaWidth() || 960) * 0.5)),
                    }}
                  >
                    <Text
                      style={{
                        flexShrink: 1,
                        minWidth: 0,
                        fontSize: 14,
                        fontWeight: "500",
                        color: themeColor("text-primary", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {activeSession()?.title ?? tr("app.mode.solo")}
                    </Text>
                  </View>
                }
              >
                <SessionRenameInput
                  testID="solo-rename-input"
                  sessionId={editingSessionId() ?? ""}
                  title={activeSession()?.title ?? ""}
                  onRename={(title) => {
                    const id = editingSessionId();
                    if (id) renameSession(id, title);
                  }}
                  onClose={endRename}
                />
              </If>

              {/* Upstream SessionContentHeader.tsx:580-765: [⋯] + project appearance icon + git branch switcher */}
              <If when={!editingTitle()}>
                <SoloSessionMoreMenu onStartRename={startRename} onDeleteSession={() => void handleMenuDeleteSession()} />
              </If>
              <SoloHeaderWorkdirButtons />
            </View>
          </If>
        </View>
      </ContentHeader>

      <ShellBanners />

      <FadeSwitcher testID="solo-route-fade-switcher" routeKey={soloView()}>
        <If when={soloView() === "automations"}>
          <AutomationsView />
        </If>

      <If when={soloView() === "plugins"}>
        <PluginsSkillsView />
      </If>

      <If when={soloView() === "workdir-browse"}>
        <WorkdirBrowseView />
      </If>

      <If when={soloView() === "feedback"}>
        <FeedbackPage />
      </If>

      <If when={soloView() === "chat"}>
        <If when={showSessionShell()} else={<NewChatHomeView />}>
          <If
            when={splitRoot()}
            else={
              <TaskDropPlace pane={null}>
                <TaskView onWidth={(width) => chatAreaWidth.set(width)} />
              </TaskDropPlace>
            }
          >
            {(root) => <SplitView root={root()} />}
          </If>
        </If>
      </If>
      </FadeSwitcher>

      <SoloWorkspaceModals />
      <If when={orcaCreateModalRequest()}>
        <OrcaCreateWorkerModalHost />
      </If>
    </View>
  );
}
