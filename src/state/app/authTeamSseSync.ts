/**
 * [INPUT]:  Authenticated Control Plane credentials, auth epoch, and local hydration context.
 * [OUTPUT]: `syncRemoteTeamSpace` (initial Team domain/settings/inbox load + targeted Team SSE dispatcher)
 *           and `isTeamSseConnected()`.
 * [POS]:    `src/state/app/`, extracted from `authLifecycle.ts`.
 */
import { tr } from "../../i18n";
import { fetchAgentCapabilities, fetchQuotaStatus } from "../../transport/nodeClient";
import { fetchTeamInboxPage, fetchTeamSpaces, startTeamEventStream } from "../../transport/teamClient";
import { fetchChatUnreadSummary } from "../../transport/teamP2Client";
import type { AwbSessionCredentials, SoloWorkspaceItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { reportSilentError } from "../diagnosticsStore";
import { loadEmployeeRevisions } from "../employeePageStore";
import { issueWindows } from "../issueWindowStore";
import { setModelCatalog } from "../modelCatalogStore";
import { myIssuesActiveScope } from "../myIssuesScope";
import { notifyTeamInboxItems, seedSeenTeamInboxItems } from "../notificationsController";
import { oneAtATime } from "../oneAtATime";
import { refreshSubscriptionQuotasAction } from "../p2NodeStore";
import { loadProjectPreferences } from "../projectPreferences";
import { hydrateSoloTeamToolsFromServer } from "../settingsP1Store";
import { loadRealWaveDData } from "../settingsWaveDStore";
import { applyIssueEvents } from "../team/issueEvents";
import { loadSpaceChannelsAction, loadTeamChannelsConfigAction } from "../teamChannelsStore";
import {
  getLastUsageQuery,
  loadProjectResourceFilesAction,
  loadSavedViewsAction,
  loadSpaceSettingsP1Action,
  loadSpaceUsageOverviewAction,
  projectResourcesByProject,
} from "../teamP1Store";
import {
  activeRunTranscript,
  chatUnreadBySpace,
  isChatShown,
  loadAndAckFeedbackUpdatesAction,
  loadChatP2StateAction,
  loadIssueP2ExtrasAction,
  manageInboxP2Action,
  manageSquadSkillTemplateSpaceP2Action,
  takeChatEvent,
} from "../teamP2Store";
import { loadRealTeamSpaceSettings } from "../teamSpaceSettingsStore";
import { createTeamSseDispatcher, mergeRunMessagesBySeq } from "../teamSseDispatcher";
import {
  activeChatId,
  bumpWakeupsRefreshRev,
  loadIssueRunsAction,
  loadRealTeamDomain,
  mergeTeamInboxFirstPage,
  refreshActiveChatMessages,
  refreshSpaceAutopilotsAction,
  refreshSpaceChatsListAction,
  refreshSpaceEmployeesAndRunsAction,
  refreshSpaceGoalsAction,
  refreshSpacePinsAction,
  refreshSpaceProjectsAction,
  refreshSpaceSkillsAction,
  refreshSpaceSquadsAction,
  reloadSpaceIssuesAction,
  subscriptionTurn,
  teamInboxCursor,
  teamInboxHasMore,
  teamIssuesLoading,
} from "../teamStore";
import { loadTeamTemplatesAction, loadTemplateInstalls } from "../teamTemplatesStore";
import {
  loadIssueWaveCExtras,
  noteChatsRead,
  refreshOpenAutopilotDetail,
  refreshOpenTeamDetails,
} from "../teamWaveCStore";
import { usageChanged } from "../usageHistoryStore";
import { inMain } from "../windowState";
import {
  activeIssueId,
  activeSpace,
  activeSpaceId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  isAuthEpochCurrent,
  loadPersistedWorkspaceNavState,
  loadSpaceDictionary,
  quotaStatus,
  refreshCurrentCredentials,
  setActiveNavPersistenceOwner,
  setTeamSseRuntime,
  spaces,
  teamError,
  teamInbox,
} from "./coreSignals";
import { isIssueShown, loadIssueDetail, openIssueInMain, switchActiveSpace } from "./teamShellActions";

export interface LocalAccountHydrationResult {
  ownerNs: string;
  savedSshList: SoloWorkspaceItem[];
  savedNav: Awaited<ReturnType<typeof loadPersistedWorkspaceNavState>>;
  initialAppMode: "solo" | "team";
  initialSpaceId: string;
  initialTeamNav: ReturnType<typeof activeTeamNav>;
  cachedWsIds: ReadonlySet<string>;
  hydratedFromLocal: boolean;
}

let teamSseConnected = false;

export function isTeamSseConnected(): boolean {
  return teamSseConnected;
}

export async function syncRemoteTeamSpace(
  creds: AwbSessionCredentials,
  epoch: number,
  local: LocalAccountHydrationResult,
): Promise<void> {
  const isStale = () => !isAuthEpochCurrent(epoch) || connectionMode() !== "real";
  if (isStale()) return;

  try {
    const loadedSpaces = await fetchTeamSpaces(creds, refreshCurrentCredentials);
    if (isStale()) return;
    spaces.set(loadedSpaces);
    void hydrateSoloTeamToolsFromServer(creds, refreshCurrentCredentials);
    const savedNav = local.savedNav ?? (await loadPersistedWorkspaceNavState(local.ownerNs));
    if (isStale()) return;
    void manageInboxP2Action("real", creds, { kind: "refresh-summary" }, refreshCurrentCredentials).catch((err) =>
      reportSilentError("team.loadUnreadSummary", err),
    );
    const userMovedSpace = activeSpaceId() !== local.initialSpaceId && Boolean(activeSpaceId());
    const preferredSpace =
      (userMovedSpace ? loadedSpaces.find((s) => s.id === activeSpaceId()) : undefined) ??
      (savedNav?.activeSpaceId ? loadedSpaces.find((s) => s.id === savedNav.activeSpaceId) : undefined) ??
      loadedSpaces[0];
    if (preferredSpace) {
      const spId = preferredSpace.id;
      activeSpaceId.set(spId);
      const userMovedMode = inMain(appMode) !== local.initialAppMode;
      const userMovedNav = activeTeamNav() !== local.initialTeamNav;
      if (!userMovedNav) {
        const restoredNav = savedNav?.lastTeamNavBySpace[spId] ?? savedNav?.activeTeamNav ?? "inbox";
        activeTeamNav.set(restoredNav);
      }
      if (!userMovedMode) {
        inMain(() => appMode.set(savedNav?.appMode === "team" ? "team" : "solo"));
      }
      if (preferredSpace.role === "guest") {
        void manageSquadSkillTemplateSpaceP2Action(
          "real",
          creds,
          { kind: "guest-portal-load", spaceId: spId },
          refreshCurrentCredentials,
        ).catch((err) => reportSilentError("team.guestPortalLoad", err));
      } else {
        const inboxLoad = fetchTeamInboxPage(creds, spId, undefined, refreshCurrentCredentials).then(
          async (inboxPage) => {
            if (isStale() || activeSpaceId() !== spId) return;
            teamInbox.set(inboxPage.items);
            teamInboxCursor.set(inboxPage.next_cursor);
            teamInboxHasMore.set(inboxPage.has_more);
            seedSeenTeamInboxItems(spId, inboxPage.items);
            if (inboxPage.items[0] && activeTeamNav() === "inbox" && !activeIssueId()) {
              await openIssueInMain(inboxPage.items[0].issue_id);
            }
          },
        );
        await Promise.all([
          loadSpaceDictionary(creds, spId).catch((err) => reportSilentError("team.loadCatalog", err)),
          inboxLoad,
          loadRealTeamDomain(creds, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("team.loadDomain", err),
          ),
          loadRealTeamSpaceSettings(creds, spId, refreshCurrentCredentials, {
            expectedSpaceContext: "active",
          }).catch((err) => reportSilentError("team.loadSpaceSettings", err)),
          loadTeamChannelsConfigAction("real", creds, refreshCurrentCredentials).catch((err) =>
            reportSilentError("team.loadChannelsConfig", err),
          ),
          loadSavedViewsAction("real", creds, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("team.loadSavedViews", err),
          ),
          loadSpaceSettingsP1Action("real", creds, spId, refreshCurrentCredentials, {
            expectedSpaceContext: "active",
          }).catch((err) => reportSilentError("team.loadSpaceSettingsP1", err)),
          loadSpaceUsageOverviewAction("real", creds, spId, 30, refreshCurrentCredentials).catch((err) =>
            reportSilentError("team.loadUsageOverview", err),
          ),
          loadTeamTemplatesAction("real", creds, refreshCurrentCredentials).catch((err) =>
            reportSilentError("team.loadTemplates", err),
          ),
          loadRealWaveDData(creds, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("team.loadWaveD", err),
          ),
        ]);
        if (isStale()) return;
      }
    } else {
      inMain(() => {
        if (appMode() === local.initialAppMode) appMode.set("solo");
      });
      if (activeTeamNav() === local.initialTeamNav) activeTeamNav.set("inbox");
      void loadRealWaveDData(creds, undefined, refreshCurrentCredentials).catch((err) =>
        reportSilentError("team.loadWaveD", err),
      );
    }
    setActiveNavPersistenceOwner(local.ownerNs);

    if (isStale()) return;

    const refreshTeamDomainInTurn = oneAtATime((err) => reportSilentError("sse.refreshTeamDomain", err));
    const dispatcher = createTeamSseDispatcher({
      getActiveSpaceId: () => activeSpaceId(),
      getShownIssueIds: () =>
        [...new Set([activeIssueId(), ...issueWindows().map((window) => window.issueId)])].filter(Boolean),
      getActiveChatId: () => activeChatId(),
      getActiveRunId: () => activeRunTranscript()?.runId ?? null,
      isActiveSpaceGuest: () => activeSpace()?.role === "guest",
      appendRunMessages: (runId, batch) => {
        if (isStale()) return;
        const cur = activeRunTranscript();
        if (!cur || cur.runId !== runId) return;
        activeRunTranscript.set({
          ...cur,
          messages: mergeRunMessagesBySeq(cur.messages, batch),
        });
      },
      onSessionRevoked: () => {
        if (isStale()) return;
        void refreshCurrentCredentials().catch((err) => reportSilentError("sse.sessionRevokedRefresh", err));
      },
      refreshQuotaAndSubscriptions: () => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur) return;
        void fetchQuotaStatus(cur, refreshCurrentCredentials)
          .then((q) => {
            if (!isStale()) quotaStatus.set(q);
          })
          .catch((err) => reportSilentError("sse.refreshQuota", err));
        void refreshSubscriptionQuotasAction("real", cur, false, refreshCurrentCredentials).catch((err) =>
          reportSilentError("sse.refreshSubscriptions", err),
        );
      },
      refreshPersonalUsage: () => {
        if (!isStale()) usageChanged("personal");
      },
      refreshNodeUsage: () => {
        if (!isStale()) usageChanged("node");
      },
      refreshFeedbackUpdates: () => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur) return;
        void loadAndAckFeedbackUpdatesAction("real", cur, undefined, refreshCurrentCredentials).catch((err) =>
          reportSilentError("sse.refreshFeedback", err),
        );
      },
      refreshModelCatalog: () => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur) return;
        void Promise.all([
          fetchAgentCapabilities(cur, "claude-code", refreshCurrentCredentials).catch((err) => {
            reportSilentError("auth.refreshClaudeCapabilities", err);
            return null;
          }),
          fetchAgentCapabilities(cur, "codex", refreshCurrentCredentials).catch((err) => {
            reportSilentError("auth.refreshCodexCapabilities", err);
            return null;
          }),
        ]).then(([ccCap, cxCap]) => {
          if (isStale()) return;
          if (ccCap) setModelCatalog("claude-code", ccCap);
          if (cxCap) setModelCatalog("codex", cxCap);
        });
      },
      refreshSpaces: () => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur) return;
        void fetchTeamSpaces(cur, refreshCurrentCredentials)
          .then((list) => {
            if (isStale()) return;
            spaces.set(list);
            if (activeSpaceId() && !list.some((s) => s.id === activeSpaceId())) {
              const fallback = list[0];
              if (fallback) void switchActiveSpace(fallback.id);
              else activeSpaceId.set("");
            }
          })
          .catch((err) => reportSilentError("sse.refreshSpaces", err));
      },
      refreshCatalog: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void loadSpaceDictionary(cur, spId).catch((err) => reportSilentError("sse.refreshCatalog", err));
        }
      },
      refreshInbox: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur || !spId || spId !== activeSpaceId()) return;
        void fetchTeamInboxPage(cur, spId, undefined, refreshCurrentCredentials)
          .then((page) => {
            if (isStale() || spId !== activeSpaceId()) return;
            const prev = teamInbox();
            const merged = mergeTeamInboxFirstPage(prev, page.items, true);
            teamInbox.set(merged);
            if (!teamInboxCursor() && page.next_cursor) {
              teamInboxCursor.set(page.next_cursor);
              teamInboxHasMore.set(page.has_more);
            }
            const spName = spaces().find((s) => s.id === spId)?.name ?? tr("app.title");
            void notifyTeamInboxItems({
              spaceId: spId,
              spaceName: spName,
              prevItems: prev,
              nextItems: merged,
            });
          })
          .catch((err) => reportSilentError("sse.refreshInbox", err));
      },
      refreshInboxUnreadSummary: () => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur) return;
        void manageInboxP2Action("real", cur, { kind: "refresh-summary" }, refreshCurrentCredentials).catch(
          (err) => reportSilentError("sse.refreshInboxUnread", err),
        );
      },
      refreshChatUnreadSummary: () => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur) return;
        void fetchChatUnreadSummary(cur, refreshCurrentCredentials)
          .then((summary) => {
            if (!isStale()) chatUnreadBySpace.set(summary);
          })
          .catch((err) => reportSilentError("sse.refreshChatUnread", err));
      },
      noteChatsRead: (chatIds) => {
        if (!isStale()) noteChatsRead(chatIds);
      },
      refreshProjectPreferences: (spId) => {
        if (!isStale() && spId === activeSpaceId()) void loadProjectPreferences(spId);
      },
      refreshTeamDomain: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          refreshTeamDomainInTurn(async () => {
            await loadRealTeamDomain(cur, spId, refreshCurrentCredentials);
            if (!isStale() && spId === activeSpaceId()) await refreshOpenTeamDetails(cur, refreshCurrentCredentials);
          });
        }
      },
      refreshIssues: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void reloadSpaceIssuesAction(cur, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshIssues", err),
          );
        }
      },
      applyIssueEvents: (spId, events) =>
        isStale() || spId !== activeSpaceId()
          ? "none"
          : applyIssueEvents(spId, events, { scope: myIssuesActiveScope(), loading: teamIssuesLoading() }),
      refreshMyIssues: (spId) => {
        const cur = credentials();
        if (isStale() || !cur || spId !== activeSpaceId()) return;
        void reloadSpaceIssuesAction(cur, spId, refreshCurrentCredentials, true).catch((err) =>
          reportSilentError("sse.refreshMyIssues", err),
        );
      },
      refreshGoals: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void refreshSpaceGoalsAction(cur, spId, refreshCurrentCredentials)
            .then(() => (isStale() ? undefined : refreshOpenTeamDetails(cur, refreshCurrentCredentials)))
            .catch((err) => reportSilentError("sse.refreshGoals", err));
        }
      },
      refreshProjects: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void refreshSpaceProjectsAction(cur, spId, refreshCurrentCredentials)
            .then(() => (isStale() ? undefined : refreshOpenTeamDetails(cur, refreshCurrentCredentials)))
            .catch((err) => reportSilentError("sse.refreshProjects", err));
        }
      },
      refreshSquads: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void refreshSpaceSquadsAction(cur, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshSquads", err),
          );
        }
      },
      refreshSkills: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void refreshSpaceSkillsAction(cur, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshSkills", err),
          );
        }
      },
      refreshEmployeesAndRuns: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void refreshSpaceEmployeesAndRunsAction(cur, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshEmployeesAndRuns", err),
          );
        }
      },
      refreshChatsList: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void refreshSpaceChatsListAction(cur, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshChatsList", err),
          );
        }
      },
      refreshSubscriptions: (spId) => {
        if (!isStale() && spId === activeSpaceId()) subscriptionTurn.update((turn) => turn + 1);
      },
      refreshPins: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void refreshSpacePinsAction(cur, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshPins", err),
          );
        }
      },
      refreshAutopilots: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void refreshSpaceAutopilotsAction(cur, spId, refreshCurrentCredentials)
            .then(() => (isStale() ? undefined : refreshOpenAutopilotDetail(cur, refreshCurrentCredentials)))
            .catch((err) => reportSilentError("sse.refreshAutopilots", err));
        }
      },
      refreshWakeups: (spId) => {
        if (isStale()) return;
        if (spId && spId === activeSpaceId()) {
          bumpWakeupsRefreshRev();
          const cur = credentials();
          const shownIssueId = activeIssueId();
          if (cur && shownIssueId) {
            void loadIssueWaveCExtras("real", cur, shownIssueId, refreshCurrentCredentials).catch((err) =>
              reportSilentError("sse.refreshIssueWakeups", err),
            );
            void loadIssueP2ExtrasAction("real", cur, shownIssueId, refreshCurrentCredentials).catch((err) =>
              reportSilentError("sse.refreshIssueChildDone", err),
            );
          }
        }
      },
      refreshChannels: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur || !spId || spId !== activeSpaceId()) return;
        void loadSpaceChannelsAction("real", cur, spId, refreshCurrentCredentials, {
          expectedSpaceContext: "active",
        }).catch((err) => reportSilentError("sse.refreshChannels", err));
      },
      refreshSpaceSettings: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur || !spId || spId !== activeSpaceId()) return;
        void loadRealTeamSpaceSettings(cur, spId, refreshCurrentCredentials, {
          expectedSpaceContext: "active",
        }).catch((err) => reportSilentError("sse.refreshSpaceSettings", err));
        void loadSpaceSettingsP1Action("real", cur, spId, refreshCurrentCredentials, {
          expectedSpaceContext: "active",
        }).catch((err) => reportSilentError("sse.refreshSpaceSettingsP1", err));
      },
      refreshSavedViews: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          void loadSavedViewsAction("real", cur, spId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshSavedViews", err),
          );
        }
      },
      refreshUsageOverview: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && spId && spId === activeSpaceId()) {
          const q = getLastUsageQuery();
          const days = q.spaceId === spId ? q.days : 30;
          const pid = q.spaceId === spId ? q.projectId : undefined;
          void loadSpaceUsageOverviewAction("real", cur, spId, days, refreshCurrentCredentials, pid).catch((err) =>
            reportSilentError("sse.refreshUsageOverview", err),
          );
        }
      },
      refreshTemplates: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur) return;
        void loadTeamTemplatesAction("real", cur, refreshCurrentCredentials).catch((err) =>
          reportSilentError("sse.refreshTemplates", err),
        );
        if (spId && spId === activeSpaceId()) {
          void loadTemplateInstalls({ mode: "real", creds: cur, refreshToken: refreshCurrentCredentials, spaceId: spId });
        }
      },
      refreshShareLinks: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur || !spId || spId !== activeSpaceId()) return;
        void manageSquadSkillTemplateSpaceP2Action(
          "real",
          cur,
          { kind: "share-links-load", spaceId: spId },
          refreshCurrentCredentials,
        ).catch((err) => reportSilentError("sse.refreshShareLinks", err));
      },
      refreshIssueDetail: (issueId) => {
        if (isStale()) return;
        if (isIssueShown(issueId)) void loadIssueDetail(issueId);
      },
      refreshIssueRuns: (issueId) => {
        if (isStale()) return;
        const cur = credentials();
        if (cur && isIssueShown(issueId)) {
          void loadIssueRunsAction("real", cur, issueId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshIssueRuns", err),
          );
        }
      },
      takeChatEvent: (payload) => !isStale() && takeChatEvent(payload),
      refreshChat: (spId, chatId, includeP2) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur || !chatId || (chatId !== activeChatId() && !isChatShown(chatId))) return;
        if (spId && spId !== activeSpaceId()) return;
        void refreshActiveChatMessages(cur, chatId, refreshCurrentCredentials, {
          expectedSpaceId: spId || activeSpaceId() || undefined,
        });
        if (includeP2 && spId && spId === activeSpaceId()) {
          void loadChatP2StateAction("real", cur, spId, chatId, refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshChatP2", err),
          );
        }
      },
      refreshProjectResourceFiles: (resId) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur || !resId) return;
        const allRes = Object.values(projectResourcesByProject()).flat();
        const match = allRes.find((r) => r.id === resId);
        if (match) {
          void loadProjectResourceFilesAction("real", cur, match, "", refreshCurrentCredentials).catch((err) =>
            reportSilentError("sse.refreshProjectFiles", err),
          );
        }
      },
      refreshEmployeeRevisions: (empId) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur || !empId) return;
        void loadEmployeeRevisions({ mode: "real", creds: cur, refreshToken: refreshCurrentCredentials }, empId).catch(
          (err) => reportSilentError("sse.refreshEmployeeRevisions", err),
        );
      },
      refreshGuestPortal: (spId) => {
        if (isStale()) return;
        const cur = credentials();
        if (!cur || !spId || spId !== activeSpaceId()) return;
        void manageSquadSkillTemplateSpaceP2Action(
          "real",
          cur,
          { kind: "guest-portal-load", spaceId: spId },
          refreshCurrentCredentials,
        ).catch((err) => reportSilentError("sse.refreshGuestPortal", err));
      },
    });
    if (isStale()) {
      dispatcher.dispose();
      return;
    }
    teamSseConnected = false;
    const stopFn = startTeamEventStream(
      () => (isStale() ? null : credentials()),
      refreshCurrentCredentials,
      (frame) => {
        if (isStale()) return;
        if (frame.type === "connection") {
          teamSseConnected = frame.state === "open";
        }
        dispatcher.handle(frame);
      },
    );
    setTeamSseRuntime(dispatcher, () => {
      teamSseConnected = false;
      stopFn();
    });
  } catch (err) {
    if (!isStale()) {
      teamError.set(messageOf(err));
    }
  }
}
