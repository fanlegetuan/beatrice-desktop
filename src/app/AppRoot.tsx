import { ErrorBoundary, Text, View, computed, effect, setFontScale, untracked, type TextStyle, type ViewStyle } from "nsh";
import { Application, Window, displays, isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import { AppShell } from "./AppShell";
import {
  attachNotificationPressListener,
  pendingNotificationDeepLink,
  syncAppNotificationBadge,
  type NotificationDeepLinkTarget,
} from "./notificationsController";
import { stopAgentBrowsers } from "../agent/browser/agentBrowser";
import { setDesktopToolsLoader } from "../agent/desktop/providers";
import { reportSilentError } from "../state/diagnosticsStore";
import { markTeamInboxRead } from "../transport/team/spacesApi";
import { startAutoUpdates } from "./autoUpdate";
import { startSidebarBrowser } from "./sidebarBrowserHost";
import { attachSystemTray, requestTrayQuit, syncSystemTraySnapshot } from "./trayController";
import {
  attachMainWindowPersistence,
  registerMainWindowPersistenceHandle,
} from "./windowStateModel";
import { WallpaperBackdrop } from "../components/WallpaperBackdrop";
import { ActivationShield } from "../components/layout/ActivationShield";
import { SplashScreen } from "../components/splash/SplashScreen";
import { appBootstrapHydrated } from "../components/splash/splashModel";
import { AppToastHost, ChibiCompletionToastHost } from "../components/ui";
import { createLazyComponent } from "../components/LazyMount";
import { findInterrupted, interruptedTasks } from "../state/app/interruptedTasks";
import { feedbackDraft } from "../state/feedbackDraftStore";

const LoginView = createLazyComponent<Record<string, never>>("LoginView", async () => {
  const mod = await import("../features/auth/LoginView");
  return mod.LoginView;
});
const InterruptedTasksDialog = createLazyComponent<Record<string, never>>("InterruptedTasksDialog", async () => {
  const mod = await import("../features/solo/InterruptedTasksDialog");
  return mod.InterruptedTasksDialog;
});
const FeedbackConfirmDialogHost = createLazyComponent<Record<string, never>>("FeedbackConfirmDialogHost", async () => {
  const mod = await import("../features/solo/FeedbackConfirmDialog");
  return mod.FeedbackConfirmDialogHost;
});
import {
  DEFAULT_UI_FONT_SIZE,
  buildPreviewFontFamily,
  codeFontFamily,
  uiFontFamily,
  uiFontSize,
} from "../features/settings/settingsAppearanceSoloModel";
import { tr } from "../i18n";
import { FONT_UI } from "../theme/scale";
import {
  activeSpaceId,
  activeTeamNav,
  appMode,
  closeSettings,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  nodeConnectionState,
  openIssueInMain,
  runDueAutomations,
  selectSoloSession,
  sessions,
  spaces,
  switchActiveSpace,
  teamInbox,
} from "../state/appStore";
import { resumeAtStart } from "../state/app/afterTurn";
import { fillSummaries, tasksWithoutSummary } from "../state/app/pinnedSummaries";
import { restoreSplit, splitToSave, writeSplit } from "../state/splitView";
import { getAuthEpoch } from "../state/authEpoch";
import { soloAutomations, soloAutomationsLoaded } from "../state/m3Store";
import { startWebhookWorker, wakeWebhookWorker } from "../state/soloWebhookStore";
import {
  startSchedulerHostLoop,
  stopSchedulerHostLoop,
} from "../state/schedulerHostStore";
import { realPersister, saveCurrentWorkspaceNavState } from "../state/app/coreSignals";
import { activeChatId } from "../state/teamStore";
import { syncSystemColorScheme, syncThemeFonts } from "../theme/themeStore";
import { inMain } from "../state/windowState";
import { messageOf } from "../utils/errors";

/** In the main window, whichever was used last. */
const navigateFromOsNotification = (target: NotificationDeepLinkTarget): void => inMain(() => navigateTo(target));

function navigateTo(target: NotificationDeepLinkTarget): void {
  if (!credentials() || !appBootstrapHydrated()) {
    pendingNotificationDeepLink.set(target);
    return;
  }
  closeSettings();
  if (target.kind === "solo") {
    const found = sessions().find((s) => s.id === target.sessionId);
    if (!found) return;
    appMode.set("solo");
    selectSoloSession(found.id);
    return;
  }
  if (target.kind === "team-inbox") {
    if (!target.spaceId || !spaces().some((s) => s.id === target.spaceId)) return;
    appMode.set("team");
    activeTeamNav.set("inbox");
    const markIfNonIssue = () => {
      const creds = credentials();
      if (!target.issueId && target.itemId && creds && connectionMode() === "real") {
        void markTeamInboxRead(creds, target.spaceId, target.itemId, refreshCurrentCredentials).catch((err) =>
          reportSilentError("notifications.markInboxRead", err),
        );
      }
    };
    if (activeSpaceId() !== target.spaceId) {
      void switchActiveSpace(target.spaceId).then(() => {
        if (activeSpaceId() !== target.spaceId) return;
        if (target.issueId) void openIssueInMain(target.issueId);
        else markIfNonIssue();
      });
    } else if (target.issueId) {
      void openIssueInMain(target.issueId);
    } else {
      markIfNonIssue();
    }
    return;
  }
  if (target.kind === "team-chat") {
    if (!target.spaceId || !spaces().some((s) => s.id === target.spaceId)) return;
    appMode.set("team");
    activeTeamNav.set("chat");
    if (activeSpaceId() !== target.spaceId) {
      void switchActiveSpace(target.spaceId).then(() => {
        if (target.chatId && activeSpaceId() === target.spaceId) activeChatId.set(target.chatId);
      });
    } else if (target.chatId) {
      activeChatId.set(target.chatId);
    }
  }
}

export function AppRoot() {
  // What was under way when the app was closed last, once per account.
  const tasksRead = computed(() => connectionMode() === "real" && Boolean(credentials()) && nodeConnectionState() === "connected");
  let resumedFor = -1;
  effect(() => {
    if (!tasksRead() || resumedFor === getAuthEpoch()) return;
    resumedFor = getAuthEpoch();
    untracked(resumeAtStart);
    void untracked(restoreSplit);
    void untracked(findInterrupted);
  });
  effect(() => writeSplit(splitToSave()));
  effect(() => {
    if (tasksRead() && tasksWithoutSummary().length > 0) untracked(() => void fillSummaries());
  });
  setDesktopToolsLoader(async () => {
    const [{ ensureDesktopToolsHostRegistered }, mod] = await Promise.all([
      import("../state/desktopToolsHost"),
      import("../desktop-tools"),
    ]);
    ensureDesktopToolsHostRegistered();
    mod.registerDesktopTools();
  });
  startSidebarBrowser();
  void import("../state/themeFolderActions")
    .then((mod) => mod.refreshThemeFolder())
    .catch((err) => reportSilentError("theme.folder", err));
  // 0. Follow OS light/dark color scheme until the user explicitly picks a theme.
  effect(() => syncSystemColorScheme());
  // 0b. Re-apply theme font stacks whenever Appearance font overrides change.
  effect(() => {
    void uiFontFamily();
    void codeFontFamily();
    queueMicrotask(() => syncThemeFonts());
  });
  // 0c. Sync global GPUI text zoom with uiFontSize (Ctrl++/Ctrl+-/Ctrl+0 & Appearance slider).
  effect(() => {
    const sz = uiFontSize();
    const scale = sz === DEFAULT_UI_FONT_SIZE ? 1 : Number((sz / DEFAULT_UI_FONT_SIZE).toFixed(3));
    try {
      setFontScale(scale);
    } catch {
      // Non-fatal in environments without font scaling
    }
  });

  // 1. OS notification press listener (mount-once, zero tracked signals).
  effect(() => attachNotificationPressListener(navigateFromOsNotification));

  // 2. Drain any cold-start notification click queued before bootstrap & workspaces finished hydrating.
  effect(() => {
    const creds = credentials();
    const pending = pendingNotificationDeepLink();
    const hydrated = appBootstrapHydrated();
    if (!creds || !pending || !hydrated) return;
    pendingNotificationDeepLink.set(null);
    navigateFromOsNotification(pending);
  });

  // 3. System tray lifecycle (mount-once reopen + unmount dispose) and reactive menu/quitMode sync.
  effect(() => {
    if (!isDesktopWindowAvailable) return;
    return attachSystemTray();
  });
  effect(() => {
    if (!isDesktopWindowAvailable) return;
    syncSystemTraySnapshot();
  });

  // 3b. New versions, when the user wants them to come by themselves.
  startAutoUpdates();

  // 4. Main window placement persistence & quit flush.
  effect(() => {
    if (!isDesktopWindowAvailable) return;
    const winRef = Window.get("main");
    if (!winRef) return;
    const handle = attachMainWindowPersistence(winRef, {
      getDisplays: () => displays(),
    });
    registerMainWindowPersistenceHandle(handle);
    const unsubQuit = Application.on("quit", async () => {
      realPersister.flush();
      // Left alone, the agents' browser would stay open behind an app that is gone.
      const browser = stopAgentBrowsers().catch((err) => reportSilentError("app.stopAgentBrowsers", err));
      await handle.flushNow();
      await browser;
    });
    const unsubQuitRequest = Application.on("quitRequest", () => {
      void requestTrayQuit();
    });
    return () => {
      unsubQuitRequest();
      unsubQuit();
      handle.dispose();
      registerMainWindowPersistenceHandle(null);
    };
  });

  // 5. Sync OS app icon / taskbar badge with unread Team Inbox count when signed in.
  effect(() => {
    const unread = credentials() ? teamInbox().filter((item) => item.unread).length : 0;
    void syncAppNotificationBadge(unread);
  });

  // 6. Persist account-scoped workspace mode / active space / Team nav page across restarts (D-202).
  effect(() => {
    void appMode();
    void activeSpaceId();
    void activeTeamNav();
    void saveCurrentWorkspaceNavState();
  });

  // 7. Auto-start Solo scheduler host loop in Real mode whenever signed in with enabled automatic schedules (Batch 4).
  // Computed, so that a run noting its time on its schedule does not restart the timer.
  const schedulerWanted = computed(
    () =>
      connectionMode() === "real" &&
      Boolean(credentials()) &&
      soloAutomations().some((a) => a.enabled && (a.triggerMode ?? "automatic") === "automatic"),
  );
  effect(() => {
    if (!schedulerWanted()) {
      queueMicrotask(() => {
        if (!untracked(schedulerWanted)) stopSchedulerHostLoop();
      });
      return;
    }
    let alive = true;
    queueMicrotask(() => {
      if (!alive || !untracked(schedulerWanted)) return;
      startSchedulerHostLoop(() => {
        void runDueAutomations();
      });
    });
    return () => {
      alive = false;
      queueMicrotask(() => {
        if (!untracked(schedulerWanted)) stopSchedulerHostLoop();
      });
    };
  });

  // Also without any such automation: the server is told once that there is none left.
  const webhooksWanted = computed(() => connectionMode() === "real" && Boolean(credentials()) && soloAutomationsLoaded());
  effect(() => {
    if (!webhooksWanted()) return;
    return untracked(() => startWebhookWorker());
  });
  effect(() => {
    if (!webhooksWanted()) return;
    // Subscribe to automation list updates so an idle webhook worker wakes immediately on add/edit/delete.
    soloAutomations();
    untracked(() => wakeWebhookWorker());
  });

  return (
    <ErrorBoundary
      fallback={(err) => (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 }}>
          <Text style={{ fontSize: 16, fontWeight: "700", color: "#ef4444" }}>
            {`${tr("app.title")} — ${tr("app.uiError")}`}
          </Text>
          <Text style={{ fontSize: 12, color: "#94a3b8" }}>
            {messageOf(err)}
          </Text>
        </View>
      )}
    >
      <View
        class="antialiased"
        style={
          {
            width: "100%",
            height: "100%",
            overflow: "hidden",
            fontFamily: buildPreviewFontFamily(uiFontFamily(), FONT_UI),
            ...(uiFontSize() !== DEFAULT_UI_FONT_SIZE ? { fontSize: uiFontSize() } : {}),
            paddingTop: "env(safe-area-inset-top)",
            paddingRight: "env(safe-area-inset-right)",
            paddingBottom: "env(safe-area-inset-bottom)",
            paddingLeft: "env(safe-area-inset-left)",
          } as ViewStyle & Pick<TextStyle, "fontFamily" | "fontSize">
        }
      >
        <WallpaperBackdrop />
        <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          <If when={Boolean(credentials())} else={<LoginView />}>
            <AppShell />
          </If>
        </View>
        <If when={Boolean(feedbackDraft())}>
          <FeedbackConfirmDialogHost />
        </If>
        <If when={interruptedTasks().length > 0}>
          <InterruptedTasksDialog />
        </If>
        <AppToastHost />
        <ChibiCompletionToastHost />
        <SplashScreen />
        <ActivationShield />
      </View>
    </ErrorBoundary>
  );
}
