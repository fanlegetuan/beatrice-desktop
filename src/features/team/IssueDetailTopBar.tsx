/**
 * [INPUT]:  Active `TeamIssueDetail`, inbox/nav context, runs, pin/snooze/more/aside callbacks.
 * [OUTPUT]: `IssueDetailTopBar` (46px breadcrumb + actions header bar), `HeaderFields`, and `IssueInboxRestoreButton` re-exported by `IssueDetailHeaderAndEditor.tsx`.
 * [POS]:    `src/features/team/` (deferred `TeamWorkspace` chunk).
 */
import { Text, View, effect, platform, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import { Icon } from "../../components/Icon";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  activeIssueId,
  activeSpaceId,
  activeTeamNav,
  connectionMode,
  credentials,
  openIssueInWindow,
  patchIssue,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { toggleTeamIssueDock } from "../../state/teamChatWindowStore";
import { issueSnoozeByIssue } from "../../state/teamP2Store";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import {
  pinnedTeamItems,
  runsByIssue,
  spaceProjects,
  togglePinTeamItem,
} from "../../state/teamStore";
import { fetchArchivedInboxPage, unarchiveInboxItem } from "../../transport/teamP2/issuesInboxApi";
import { CHROME, FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueDetail, TeamIssueRunItem, TeamIssueSummary } from "../../transport/types";
import { IssueQuickActions } from "./IssueSidebarSections";
import { IssueTableCell } from "./IssueTableCells";
import { openTeamThing } from "../../state/teamPlaces";
import { IssueWorkingChip } from "./IssueWorkingChip";
import { WakeupCue } from "./IssueCardExtras";
import { resolveIssueStatusLabel } from "./issueActivityFormat";
import { messageOf } from "../../utils/errors";

export function IssueDetailTopBar(props: {
  issue: () => TeamIssueDetail;
  /** The page is a window: there is no list to go back to. */
  ownWindow?: boolean;
  /** A preview over the list: what stands at both ends instead of what only its page has. */
  peek?: { leading: () => JSX.Element; trailing: () => JSX.Element };
  /** Little room: some of the buttons are only in the menu. */
  tight: () => boolean;
  /** The list it was opened from stands at its left. */
  besideList: () => boolean;
  /** The private chat is open. */
  docked: () => boolean;
  /** The buttons of the window lie over its right end. */
  windowInset: () => boolean;
  asideOpen: () => boolean;
  onToggleAside: () => void;
  /** Someone's run was pressed. */
  onOpenRun: (run: TeamIssueRunItem) => void;
  moreMenuOpen: () => boolean;
  onToggleMore: () => void;
  snoozeMenuOpen: () => boolean;
  onToggleSnooze: () => void;
  snoozed: () => boolean;
  isArchivedInbox?: () => boolean;
  canUnsubscribeArchive?: () => boolean;
  onInboxUnsubscribeArchive?: () => void;
  onInboxArchive: () => void;
  onCopyIdentifier: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const isInbox = () => !props.ownWindow && activeTeamNav() === "inbox";
  const isTerminalDoneOrClosed = () => {
    const it = props.issue();
    const cat = (it.status_category ?? "").toLowerCase();
    const key = (it.status_key ?? "").toLowerCase();
    return cat === "done" || cat === "completed" || cat === "closed" || key === "done" || key === "cancelled";
  };
  const backLabel = () => {
    const nav = activeTeamNav();
    if (nav === "inbox") return tr("team.nav.inbox");
    if (nav === "my-issues") return tr("team.nav.my-issues");
    return tr("team.nav.issues");
  };
  const projectName = () => {
    const pid = props.issue().project_id;
    return pid ? (spaceProjects().find((p) => p.id === pid)?.name ?? "") : "";
  };
  const runs = () => runsByIssue()[props.issue().id] ?? [];
  const isPinned = () => pinnedTeamItems().some((p) => p.id === props.issue().id);
  const reserveCaption = () => platform.os !== "macos" && props.windowInset();

  return (
    <View
      testID="team-issue-topbar"
      desktop={props.peek ? undefined : WINDOW_DRAG_DESKTOP}
      style={{
        height: CHROME.headerHeight,
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: props.ownWindow && platform.os === "macos" ? 80 : SPACE["3"],
        paddingRight: reserveCaption() ? 142 : SPACE["3"],
        borderBottomWidth: 1,
        borderColor: themeColor("border-default", tokens().borderSubtle),
        gap: SPACE["2"],
      }}
    >
      {/* Left breadcrumb: < 收件箱 / 我的任务 / 任务 > [Project >] DEMO-1 */}
      <View
        desktop={WINDOW_NO_DRAG_DESKTOP}
        style={{ flex: 1, minWidth: 0, overflow: "hidden", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}
      >
        <If when={props.peek}>{(peek) => peek().leading()}</If>
        <If when={!props.ownWindow && !props.peek && !props.besideList()}>
          <Button
            testID="team-issue-back-btn"
            onPress={() => activeIssueId.set("")}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 26,
              paddingHorizontal: SPACE["1.5"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1"],
              flexShrink: 0,
            }}
          >
            <Icon name="chevron-left" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
            <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {backLabel()}
            </Text>
          </Button>
          <Icon name="chevron-right" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
        </If>

        <If when={Boolean(projectName())}>
          {/* It gives way first: the number is read whole. */}
          <Button
            testID="team-issue-project-btn"
            tooltip={beatriceTooltip(projectName())}
            onPress={() => openTeamThing("project", props.issue().project_id!)}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{ flexShrink: 1, minWidth: 0, height: 26, justifyContent: "center", paddingHorizontal: SPACE["1"], borderRadius: RADIUS.sm }}
          >
            <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
              {projectName()}
            </Text>
          </Button>
          <Icon name="chevron-right" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
        </If>

        <Button
          testID="team-issue-identifier-btn"
          onPress={props.onCopyIdentifier}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 26,
            paddingHorizontal: SPACE["1.5"],
            borderRadius: RADIUS.md,
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
            {props.issue().identifier}
          </Text>
        </Button>
      </View>

      {/* Right actions matching #54/#55 (Inbox) and #58 (Full Issue Page) */}
      <View
        desktop={WINDOW_NO_DRAG_DESKTOP}
        style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], flexShrink: 0 }}
      >
        <If when={!props.peek && !props.asideOpen()}>
          <If when={!props.tight()}>
            <HeaderFields issue={props.issue()} />
          </If>
          <IssueQuickActions compact issueId={props.issue().id} />
        </If>
        <If when={!props.peek}>
          <Button
            testID="team-issue-dock-toggle-btn"
            accessibilityLabel={tr("team.detail.askEmployee")}
            tooltip={beatriceTooltip(tr("team.detail.askEmployee"))}
            onPress={() => toggleTeamIssueDock(props.issue().id)}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.full,
              backgroundColor: props.docked() ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="message-circle" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.detail.askEmployee")}
            </Text>
          </Button>
        </If>

        <IssueWorkingChip runs={runs()} onOpen={props.onOpenRun} />
        <WakeupCue issue={props.issue() as unknown as TeamIssueSummary} />

        <If when={!props.tight()}>
          <Button
            testID="team-issue-pin-btn"
            accessibilityLabel={isPinned() ? tr("team.detail.unpin") : tr("team.detail.pin")}
            tooltip={beatriceTooltip(isPinned() ? tr("team.detail.unpin") : tr("team.detail.pin"))}
            onPress={() => {
              void togglePinTeamItem(
                { id: props.issue().id, identifier: props.issue().identifier, title: props.issue().title, item_type: "issue" },
                {
                  mode: connectionMode(),
                  creds: credentials(),
                  spaceId: props.issue().space_id || activeSpaceId(),
                  refreshToken: refreshCurrentCredentials,
                },
              );
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
          >
            <Icon
              name={isPinned() ? "pin-off" : "pin"}
              size={16}
              color={themeColor("text-primary", tokens().textPrimary)}
            />
          </Button>
        </If>

        <If when={!props.ownWindow && !props.peek && isDesktopWindowAvailable}>
          <Button
            testID="team-issue-open-window-btn"
            accessibilityLabel={tr("teamIssues.detail.openInWindow")}
            tooltip={beatriceTooltip(tr("teamIssues.detail.openInWindow"))}
            onPress={() => openIssueInWindow(props.issue().id)}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="app-window" size={16} color={themeColor("text-primary", tokens().textPrimary)} />
          </Button>
        </If>

        <Button
          testID="team-issue-more-btn"
          accessibilityLabel={tr("team.detail.more")}
          tooltip={beatriceTooltip(tr("team.detail.more"))}
          onPress={props.onToggleMore}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            width: 28,
            height: 28,
            borderRadius: RADIUS.md,
            backgroundColor: props.moreMenuOpen() ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="more-horizontal" size={16} color={themeColor("text-primary", tokens().textPrimary)} />
        </Button>

        <If when={isInbox() && !props.isArchivedInbox?.()}>
          <If when={!isTerminalDoneOrClosed()}>
            <Button
              testID="team-inbox-detail-mark-done-btn"
              accessibilityLabel={tr("team.detail.markDone")}
              tooltip={beatriceTooltip(tr("team.detail.markDone"))}
              onPress={async () => {
                try {
                  const doneStatus = spaceStatuses().find((s) => s.category === "done" || s.key === "done");
                  const doneKey = doneStatus?.key ?? "done";
                  const doneLabel = resolveIssueStatusLabel(doneKey, doneStatus?.name ?? "done", spaceStatuses());
                  const saved = await patchIssue(props.issue().id, { status: doneKey, status_name: doneLabel });
                  if (saved) {
                    props.onInboxArchive();
                  }
                } catch (err) {
                  reportSilentError("team.inboxDetail.markDone", err);
                  showToast({
                    title: `${tr("team.detail.saveFailed")}: ${messageOf(err)}`,
                    tone: "error",
                  });
                }
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="check" size={16} color={themeColor("text-primary", tokens().textPrimary)} />
            </Button>
          </If>
          <Button
            testID="team-inbox-detail-archive-btn"
            accessibilityLabel={tr("team.detail.archive")}
            tooltip={beatriceTooltip(tr("team.detail.archive"))}
            onPress={() => props.onInboxArchive()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="archive" size={16} color={themeColor("text-primary", tokens().textPrimary)} />
          </Button>
          <If when={Boolean(props.canUnsubscribeArchive?.()) && Boolean(props.onInboxUnsubscribeArchive)}>
            <Button
              testID="team-inbox-detail-unsub-archive-btn"
              accessibilityLabel={tr("team.inbox.context.unsubscribeArchive")}
              tooltip={beatriceTooltip(tr("team.inbox.context.unsubscribeArchive"))}
              onPress={() => props.onInboxUnsubscribeArchive?.()}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="bell-off" size={16} color={themeColor("text-primary", tokens().textPrimary)} />
            </Button>
          </If>
        </If>

        <If when={!isInbox() && !props.peek && connectionMode() === "real"}>
          <IssueInboxRestoreButton issueId={() => props.issue().id} spaceId={() => props.issue().space_id || activeSpaceId()} />
        </If>

        <If when={!props.peek && !props.isArchivedInbox?.() && (isInbox() || issueSnoozeByIssue()[props.issue().id]?.eligible !== false)}>
          <Button
            testID={isInbox() ? "team-inbox-detail-snooze-btn" : "team-issue-snooze-btn"}
            accessibilityLabel={props.snoozed() ? tr("team.inbox.snooze.change") : tr("team.inbox.snooze.action")}
            tooltip={beatriceTooltip(props.snoozed() ? tr("team.inbox.snooze.change") : tr("team.inbox.snooze.action"))}
            onPress={props.onToggleSnooze}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 28,
              height: 28,
              borderRadius: RADIUS.md,
              backgroundColor: props.snoozeMenuOpen() ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name="clock-3"
              size={16}
              color={props.snoozed() ? themeColor("warning-fg", tokens().warning) : themeColor("text-primary", tokens().textPrimary)}
            />
          </Button>
        </If>

        <If when={isInbox()}>
          <Button
            testID="team-inbox-detail-open-page-btn"
            onPress={() => {
              const targetId = props.issue().id;
              activeIssueId.set(targetId);
              activeTeamNav.set("issues");
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1"],
              justifyContent: "center",
            }}
          >
            <Icon name="external-link" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.detail.openInIssuePage")}
            </Text>
          </Button>
        </If>

        <If
          when={props.peek}
          else={
            <Button
              testID="team-issue-aside-toggle-btn"
              accessibilityLabel={tr("team.detail.asideToggle")}
              onPress={props.onToggleAside}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 28,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.full,
                backgroundColor: props.asideOpen() ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
              }}
            >
              <Icon
                name="panel-right"
                size={14}
                color={props.asideOpen() ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary)}
              />
              <Text
                style={{
                  fontSize: FONT.xs,
                  color: props.asideOpen() ? themeColor("text-primary", tokens().textPrimary) : themeColor("text-secondary", tokens().textSecondary),
                }}
              >
                {tr("team.detail.asideToggle")}
              </Text>
            </Button>
          }
        >
          {(peek) => peek().trailing()}
        </If>
      </View>
    </View>
  );
}

/** In the title bar, where the properties are not beside the page. */
function HeaderFields(props: { issue: TeamIssueDetail }): JSX.Element {
  const open = signal<"status" | "assignee" | null>(null);
  const cell = (column: "status" | "assignee"): JSX.Element => (
    <View style={{ maxWidth: 112, minWidth: 0, paddingLeft: 6 }}>
      <IssueTableCell
        onPage
        issue={props.issue as unknown as TeamIssueSummary}
        column={column}
        open={open() === column}
        onOpenChange={(on) => open.set(on ? column : null)}
      />
    </View>
  );
  return (
    <>
      {cell("status")}
      {cell("assignee")}
    </>
  );
}

/** Shows a restore-to-inbox button outside Inbox when the current issue has an archived inbox notification. */
function IssueInboxRestoreButton(props: { issueId: () => string; spaceId: () => string }) {
  const tokens = () => activeTheme().tokens;
  const archivedInboxId = signal<string | null>(null);
  const restoring = signal(false);
  let lastCheckedKey = "";

  effect(() => {
    const iid = props.issueId();
    const sp = props.spaceId();
    const creds = credentials();
    if (!iid || !sp || !creds || connectionMode() !== "real") {
      archivedInboxId.set(null);
      return;
    }
    const key = `${sp}:${iid}`;
    if (key === lastCheckedKey) return;
    lastCheckedKey = key;
    archivedInboxId.set(null);
    void fetchArchivedInboxPage(creds, sp, { groupId: iid, limit: 1 }, refreshCurrentCredentials)
      .then((res) => {
        if (props.issueId() !== iid) return;
        const first = res.items[0];
        const id = first && typeof first.id === "string" && first.id.trim() ? first.id.trim() : null;
        archivedInboxId.set(id);
      })
      .catch((err) => reportSilentError("team.issueTopBar.loadArchivedInbox", err));
  });

  return (
    <If when={Boolean(archivedInboxId())}>
      <Button
        testID="team-issue-restore-inbox-btn"
        disabled={restoring()}
        accessibilityLabel={tr("team.inbox.restoreToInbox")}
        tooltip={beatriceTooltip(tr("team.inbox.restoreToInbox"))}
        onPress={async () => {
          const inboxId = archivedInboxId();
          const creds = credentials();
          if (!inboxId || !creds || restoring()) return;
          restoring.set(true);
          try {
            await unarchiveInboxItem(creds, inboxId, refreshCurrentCredentials);
            archivedInboxId.set(null);
            showToast({ title: tr("team.inbox.restoredToInbox"), tone: "success" });
          } catch (err) {
            showToast({ title: messageOf(err), tone: "error" });
          } finally {
            restoring.set(false);
          }
        }}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name="archive-restore" size={16} color={themeColor("text-primary", tokens().textPrimary)} />
      </Button>
    </If>
  );
}
