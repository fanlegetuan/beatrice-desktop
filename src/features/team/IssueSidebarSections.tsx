/**
 * [INPUT]:  An issue, and the layout of its properties the user has chosen.
 * [OUTPUT]: `IssueSidebarSections`: what stands beside its page, section by section in that order: properties, quick actions, wakeups, what it
 *           waits for, its parent, duplicates, merge requests, deliverables, runs, details. `IssueQuickActions`: also as a menu for the title bar.
 *           SVN is left out (AWB hide list, ADR-0039).
 * [POS]:    `src/features/team/`, in `IssueDetailPane.tsx`. Upstream: `issues/detail/IssueSidebarLayout.tsx`, `quick-actions/QuickActionsSection.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { AppMenu, AppMenuItem, beatriceTooltip, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { activeSpaceId, connectionMode, credentials, postTeamComment, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { issueDeliverablesByIssue } from "../../state/teamP1Store";
import { spaceQuickActions } from "../../state/teamSpaceSettingsStore";
import { runsByIssue, spaceIssues } from "../../state/teamStore";
import { runQuickActionOnIssueAction } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueDetail } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import { IssueDeliverables } from "./IssueDeliverables";
import { IssueExecutionLogSection } from "./IssueExecutionLogSection";
import { IssueSidebarCustomizePopover } from "./IssueHeaderOverlays";
import { IssuePropertiesSection } from "./IssuePropertiesSection";
import { IssuePullRequestsSection } from "./IssuePullRequestsSection";
import { IssueBlockersSection, IssueDuplicatesSection, IssueParentSection } from "./IssueRelationSections";
import { IssueWakeupsSection } from "./IssueWakeupsSection";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { TeamAvatarBadge } from "./TeamNavBits";
import { resolveActorWithMe } from "./issueActivityFormat";
import { issueSidebarLayout, type IssueSidebarSectionId } from "./issueDetailModel";
import { isIssueClosed } from "./issueStages";
import { formatTeamTimestamp } from "./orgPagesModel";
import { fullTime } from "./teamTime";

/** The day; the tooltip has the time. */
function When(props: { iso: string }) {
  return (
    <View tooltip={beatriceTooltip(fullTime(props.iso))} style={{ alignSelf: "flex-start", paddingHorizontal: SPACE["1.5"] }}>
      <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{formatTeamTimestamp(props.iso)}</Text>
    </View>
  );
}

/** So many are shown before the rest is asked for. */
const ACTIONS = 5;
type QuickAction = ReturnType<typeof spaceQuickActions>[number];

export function IssueQuickActions(props: { issueId: string; /** One button with a menu. */ compact?: boolean }): JSX.Element {
  const open = signal(true);
  const all = signal(false);
  const running = signal<ReadonlySet<string>>(new Set());
  const actions = () => spaceQuickActions().filter((action) => (action as { status?: string }).status !== "archived");
  async function run(action: QuickAction): Promise<void> {
    if (running().has(action.id)) return;
    running.set(new Set([...running(), action.id]));
    const { issueId } = props;
    try {
      await runQuickActionOnIssueAction({
        mode: connectionMode(),
        creds: credentials(),
        issueId,
        quickActionId: action.id,
        quickActionName: action.name,
        refreshToken: refreshCurrentCredentials,
        onDemoComment: (text) => void postTeamComment(text, { issueId }),
      });
      showToast({ title: `${tr("team.qaTriggered")}: ${action.name}`, tone: "info" });
    } catch (err) {
      reportSilentError("team.quickAction", err);
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      running.set(new Set([...running()].filter((id) => id !== action.id)));
    }
  }
  const title = () => tr("teamIssues.sidebar.quickActions");
  const list = (): JSX.Element => (
    <View testID="team-issue-quickactions-section">
      <SidebarSectionHeader testID="team-issue-section-hdr-quickactions" title={title()} expanded={open()} onToggle={() => open.set(!open())} />
      <If when={open()}>
        <>
          <Each of={all() ? actions() : actions().slice(0, ACTIONS)} key={(action) => action.id}>
            {(action) => (
              <Button testID={`team-issue-qa-run-${action().id}`} disabled={running().has(action().id)} onPress={() => void run(action())} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 32, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, opacity: running().has(action().id) ? 0.6 : 1 }}>
                <If when={running().has(action().id)} else={<Icon name="zap" size={14} color={paint.tertiary()} />}>
                  <Spinner size={14} color={paint.tertiary()} />
                </If>
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{action().name}</Text>
              </Button>
            )}
          </Each>
          <If when={!all() && actions().length > ACTIONS}>
            <Button testID="team-issue-qa-more" onPress={() => all.set(true)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 28, justifyContent: "center", alignItems: "flex-start", paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}>
              <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{`${tr("team.board.showMoreIssues")} (${actions().length - ACTIONS})`}</Text>
            </Button>
          </If>
        </>
      </If>
    </View>
  );
  const menu = (): JSX.Element => (
    <AppMenu
      testID="team-issue-qa-menu"
      popupStyle={{ minWidth: 192 }}
      trigger={
        <Button testID="team-issue-qa-menu-btn" accessibilityLabel={title()} tooltip={beatriceTooltip(title())} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}>
          <Icon name="zap" size={14} color={paint.primary()} />
        </Button>
      }
    >
      <Each of={actions()} key={(action) => action.id}>{(action) => <AppMenuItem testID={`team-issue-qa-item-${action().id}`} label={action().name} onSelect={() => void run(action())} />}</Each>
    </AppMenu>
  );
  return <If when={actions().length > 0}>{props.compact ? menu() : list()}</If>;
}

export function IssueSidebarSections(props: {
  issue: () => TeamIssueDetail;
  /** Goes to a comment on the page. */
  onLocate: (commentId: string) => void;
}): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const customizeOpen = signal(false);
  const runs = () => runsByIssue()[props.issue().id] ?? [];
  /** Its runs may all be of its sub-issues. */
  const hasChildren = () => spaceIssues().some((entry) => entry.parent_issue_id === props.issue().id);
  const deliverables = () => issueDeliverablesByIssue()[props.issue().id] ?? [];
  const sections = (): IssueSidebarSectionId[] => {
    const { order, hidden } = issueSidebarLayout();
    return order.filter((id) => !hidden.includes(id));
  };

  function section(id: IssueSidebarSectionId): JSX.Element {
    if (id === "properties") return <IssuePropertiesSection issue={props.issue()} runFailed={runs()[0]?.status === "failed"} />;
    if (id === "quickActions") return <IssueQuickActions issueId={props.issue().id} />;
    if (id === "wakeups") return <IssueWakeupsSection issue={props.issue()} closed={isIssueClosed(props.issue())} />;
    if (id === "waiting") return <IssueBlockersSection issue={props.issue()} />;
    if (id === "parent") return <IssueParentSection issue={props.issue()} />;
    if (id === "duplicates") return <IssueDuplicatesSection issue={props.issue()} />;
    if (id === "pullRequests") return <IssuePullRequestsSection issue={props.issue()} />;
    if (id === "deliverables")
      return (
        <If when={deliverables().length > 0}>
          <IssueDeliverables files={deliverables()} identifier={props.issue().identifier} onLocate={props.onLocate} />
        </If>
      );
    if (id === "execution")
      return (
        <If when={runs().length > 0 || hasChildren()}>
          <IssueExecutionLogSection issue={props.issue()} />
        </If>
      );
    return <IssueDetails issue={props.issue()} />;
  }

  return (
    <View testID="team-issue-right-inspector" style={{ gap: SPACE["4"], width: "100%", minWidth: 0 }}>
      {/* Top-right inspector customize button (`#54`, `#55`, `#58`) */}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center" }}>
        <Button
          testID="team-issue-sidebar-customize-btn"
          accessibilityLabel={tr("team.detail.sidebarCustomize")}
          tooltip={beatriceTooltip(tr("team.detail.sidebarCustomize"))}
          onPress={() => customizeOpen.set(!customizeOpen())}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            width: 26,
            height: 26,
            borderRadius: RADIUS.md,
            backgroundColor: customizeOpen() ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="sliders-horizontal" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
      </View>

      <If when={customizeOpen()}>
        <IssueSidebarCustomizePopover />
      </If>

      <Each of={sections()} key={(id) => id}>{(id) => section(id())}</Each>
    </View>
  );
}

function IssueDetails(props: { issue: TeamIssueDetail }): JSX.Element {
  const open = signal(true);
  const creator = () => {
    const { creator_id, creator_type, space_id } = props.issue;
    return resolveActorWithMe({ spaceId: space_id || activeSpaceId(), actorType: creator_type === "employee" ? "employee" : "member", actorId: creator_id, currentUserId: credentials()?.userId, currentDisplayName: credentials()?.displayName });
  };
  const row = (label: string, value: JSX.Element): JSX.Element => (
    <View style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"] }}>
      <Text style={{ width: 56, flexShrink: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1 }}>{label}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>{value}</View>
    </View>
  );
  return (
    <View testID="team-issue-details-section">
      <SidebarSectionHeader testID="team-issue-section-hdr-details" title={tr("team.detail.details")} expanded={open()} onToggle={() => open.set(!open())} />
      <If when={open()}>
        <>
          <If when={props.issue.creator_id}>
            {row(
              tr("team.detail.creator"),
              <View style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["1.5"] }}>
                <TeamAvatarBadge name={creator().name} avatar={creator().avatar} id={props.issue.creator_id} kind={creator().kind} size="sm" />
                <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{creator().name}</Text>
              </View>,
            )}
          </If>
          {row(tr("team.detail.createdAt"), <When iso={props.issue.created_at || props.issue.updated_at} />)}
          {row(tr("team.detail.updatedAt"), <When iso={props.issue.updated_at} />)}
        </>
      </If>
    </View>
  );
}
