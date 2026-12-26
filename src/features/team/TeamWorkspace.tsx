import "../../utils/pinyinPreload";
import { Text, View, effect, untracked } from "nsh";
import { ContentHeader } from "../../components/layout/ContentHeader";
import { FadeSwitcher } from "../../components/layout/FadeSwitcher";
import { ShellBanners } from "../../components/layout/ShellBanners";
import {
  activeIssueId,
  activeSpace,
  activeSpaceId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  leftSidebarCollapsed,
  leftSidebarWidth,
  refreshCurrentCredentials,
  spaces,
  teamError,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { MAIN_WINDOW } from "../../state/frontWindow";
import { isPeeking, openPeekedPage } from "../../state/issuePeekStore";
import { closeTeamIssueDock, isIssueDockIn, pushTeamNavHistory } from "../../state/teamChatWindowStore";
import { FONT, SPACE } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import { fetchTeamMeSettings } from "../../transport/teamP1Client";
import { CreateIssueDialogHost } from "./CreateIssueDialog";
import { IssueWritePromptHost } from "./IssueWritePrompts";
import { RunTranscriptDialog } from "./RunTranscriptDialog";
import { TeamAttachmentPreviewHost } from "./TeamAttachmentPreview";
import { EmployeeChatView } from "./EmployeeChatView";
import { IssueDetailPane } from "./IssueDetailPane";
import { employeePageOpen } from "../../state/employeePageStore";
import { shownTeamThing } from "../../state/teamPlaces";
import { rememberTeamItem } from "../../state/teamRecentStore";
import { selectedSquadId } from "../../state/teamSpaceSettingsStore";
import { selectedSkillId } from "../../state/teamStore";
import { selectedProjectDetailId } from "../../state/teamWaveCStore";
import { IssuesBoardView } from "./IssuesBoardView";
import { TeamDirectoryViews } from "./TeamDirectoryViews";
import { TeamFloatingChatPanel } from "./TeamChatWindowPanels";
import { TeamGuestPortalView } from "./TeamGuestPortalView";
import { TeamInboxPane } from "./TeamInboxPane";
import {
  needsTeamOnboarding,
  openTeamOnboarding,
  teamMeOnboardedAt,
  teamOnboardingOpen,
} from "./teamOnboardingModel";
import { TEAM_COMPACT_SWITCHER_WIDTH } from "./teamShellModel";

/** Team workspace main pane (`M6:team/TeamLayout`): 46px ContentHeader + active Team route content (or TeamGuestPortalView). */
export function TeamWorkspace() {
  const tokens = () => activeTheme().tokens;
  // What is opened from elsewhere is no preview, also when it is the issue that was previewed last.
  effect(() => {
    if (!isPeeking()) untracked(openPeekedPage);
  });
  effect(() => {
    if (appMode() !== "team" || isGuestSpace()) return;
    const shown = shownTeamThing();
    if (shown) untracked(() => void rememberTeamItem(activeSpaceId(), shown));
  });
  effect(() => {
    if (appMode() !== "team" || isGuestSpace()) return;
    pushTeamNavHistory(activeTeamNav(), activeIssueId());
  });
  // The private chat stands beside an issue and goes with it; while it is there the bar at the bottom offers no other.
  effect(() => {
    const shown = Boolean(activeIssueId()) && ["inbox", "issues", "my-issues"].includes(activeTeamNav());
    if (!shown && isIssueDockIn(MAIN_WINDOW)) closeTeamIssueDock();
  });
  const isGuestSpace = () => activeSpace()?.role === "guest";
  const isFullPageIssueDetail = () =>
    (activeTeamNav() === "issues" || activeTeamNav() === "my-issues") &&
    Boolean(activeIssueId()) &&
    !isPeeking();
  const overlayHeaderForInbox = () =>
    !isGuestSpace() &&
    (activeTeamNav() === "inbox" ||
      activeTeamNav() === "chat" ||
      activeTeamNav() === "members" ||
      isFullPageIssueDetail() ||
      (activeTeamNav() === "employees" && employeePageOpen()) ||
      (activeTeamNav() === "projects" && Boolean(selectedProjectDetailId())) ||
      (activeTeamNav() === "squads" && Boolean(selectedSquadId())) ||
      (activeTeamNav() === "skills" && Boolean(selectedSkillId())));

  // Upstream TeamLayout.tsx:362-371: entering Team mode with 0 spaces and never onboarded opens TeamOnboarding.
  effect(() => {
    if (appMode() !== "team" || teamOnboardingOpen()) return;
    if (spaces().length > 0) return;
    const cachedOnboarded = teamMeOnboardedAt();
    if (cachedOnboarded !== undefined) {
      if (needsTeamOnboarding({ onboarded_at: cachedOnboarded }, 0)) {
        openTeamOnboarding("solo");
      }
      return;
    }
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) return;
    let alive = true;
    void fetchTeamMeSettings(creds, refreshCurrentCredentials)
      .then((me) => {
        if (!alive) return;
        teamMeOnboardedAt.set(me.onboarded_at ?? null);
        if (needsTeamOnboarding(me, spaces().length)) {
          openTeamOnboarding("solo");
        }
      })
      .catch((err) => reportSilentError("team.autoOnboardingMe", err));
    return () => {
      alive = false;
    };
  });

  return (
    <View
      testID="team-workspace"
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
      {/* Upstream TeamLayout.tsx:527-556: borderless 46px drag strip on Windows.
          Inbox renders its own 46px pane header at y=0, so host ContentHeader as a
          pointer-events-box-none overlay on Inbox (matching Electron's InboxPage y=0..46). */}
      <View
        style={
          overlayHeaderForInbox()
            ? {
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                zIndex: 5,
                pointerEvents: "none",
              }
            : { flexShrink: 0 }
        }
      >
        <ContentHeader
          testID="team-content-header"
          sidebarVisible={!leftSidebarCollapsed()}
          showCollapsedActions={leftSidebarCollapsed()}
          isSidebarRail={false}
          sidebarWidth={leftSidebarWidth()}
          hasHeaderContent={false}
          rightSidebarAvailable={false}
          reserveRightChrome
          topRightToggleCount={0}
          showBorder={false}
          pointerEvents={overlayHeaderForInbox() ? "none" : undefined}
        >
          <View
            style={{
              flex: 1,
              minWidth: 0,
              paddingLeft: leftSidebarCollapsed() ? TEAM_COMPACT_SWITCHER_WIDTH + SPACE["2"] : 0,
            }}
          />
        </ContentHeader>
      </View>

      <ShellBanners />

      <If when={teamError()}>
        {(err) => (
          <View
            style={{
              padding: SPACE["2"],
              backgroundColor: themeColor("error-bg", tokens().surfaceCard),
            }}
          >
            <Text style={{ fontSize: FONT["13"], color: themeColor("error-fg", tokens().destructive) }}>
              {err()}
            </Text>
          </View>
        )}
      </If>

      <FadeSwitcher
        testID="team-route-fade-switcher"
        routeKey={isGuestSpace() ? "guest" : activeTeamNav()}
      >
        <If when={isGuestSpace()}>
          <TeamGuestPortalView />
        </If>

        <If when={!isGuestSpace()}>
          <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
            <If when={activeTeamNav() === "inbox"}>
              <TeamInboxPane />
            </If>

            <If when={activeTeamNav() === "issues" || activeTeamNav() === "my-issues"}>
              <If
                when={isFullPageIssueDetail()}
                else={
                  <IssuesBoardView />
                }
              >
                <IssueDetailPane />
              </If>
            </If>

            <If when={activeTeamNav() === "chat"}>
              <EmployeeChatView />
            </If>

            <If
              when={
                activeTeamNav() !== "inbox" &&
                activeTeamNav() !== "issues" &&
                activeTeamNav() !== "my-issues" &&
                activeTeamNav() !== "chat"
              }
            >
              <TeamDirectoryViews />
            </If>
          </View>
        </If>
      </FadeSwitcher>
      <RunTranscriptDialog />
      <TeamAttachmentPreviewHost />
      <If when={!isGuestSpace()}>
        <TeamFloatingChatPanel />
        <CreateIssueDialogHost />
        <IssueWritePromptHost />
      </If>
    </View>
  );
}
