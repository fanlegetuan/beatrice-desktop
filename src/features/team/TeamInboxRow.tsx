/**
 * Team Inbox list row (`InboxRow`) aligned with upstream `components/listRow.ts`, `InboxSnooze.tsx`,
 * and `pages/InboxPage.tsx:353-546`.
 */
import { Text, View, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppContextMenu, AppMenu, AppMenuItem, AppMenuSeparator, AppSubmenu } from "../../components/ui";
import { currentLocale, tr } from "../../i18n";
import { activeSpaceId } from "../../state/appStore";
import { resolveActorName } from "../../team/spaceCatalog";
import { blend } from "../../theme/blend";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamInboxEntry } from "../../transport/types";
import {
  formatInboxDetailLabel,
  formatInboxRelativeTime,
  formatInboxSnoozeTime,
  GOAL_CONTRACT_TYPES,
  INBOX_COMPACT_ROW_HEIGHT,
  INBOX_ROW_HEIGHT,
  INBOX_SNOOZE_PRESETS,
  presetSnoozeTime,
  type InboxViewTab,
} from "./inboxModel";
import { IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { TeamAvatarBadge } from "./TeamNavBits";

export interface TeamInboxRowProps {
  entry: TeamInboxEntry;
  viewTab: InboxViewTab;
  selected: boolean;
  compact: boolean;
  activity: "running" | "queued" | null;
  hasMuteUndo: boolean;
  onSelect: (entry: TeamInboxEntry) => void;
  onArchiveOrRestore: (entry: TeamInboxEntry) => void;
  onSnooze: (entry: TeamInboxEntry, until: string | null) => void;
  onCustomSnooze?: (entry: TeamInboxEntry) => void;
  onToggleRead: (entry: TeamInboxEntry, markRead: boolean) => void;
  onMuteArchive: (entry: TeamInboxEntry, scope?: "issue" | "subtree") => void;
  onUndoMute: (entry: TeamInboxEntry) => void;
}

/** The buttons at the end of the title while the mouse is over the row. */
const ACTION_SIZE = 24;
const ACTION_GAP = 4;
const UNDO_WIDTH = 40;

export function TeamInboxRow(props: TeamInboxRowProps) {
  const tokens = () => activeTheme().tokens;
  const hovered = signal(false);
  const snoozeOpen = signal(false);
  const menuOpen = signal(false);

  const unread = () => props.entry.unread && props.viewTab === "inbox";
  const showActions = () => hovered() || snoozeOpen() || menuOpen() || props.hasMuteUndo;
  const displayTime = () =>
    props.entry.snoozed_until
      ? formatInboxSnoozeTime(props.entry.snoozed_until, currentLocale())
      : formatInboxRelativeTime(props.entry.updated_at);
  const actorName = () => resolveActorName(activeSpaceId(), props.entry.actor_type === "employee" ? "employee" : "member", props.entry.actor_id, props.entry.actor_name || props.entry.identifier);
  const secondaryText = () => formatInboxDetailLabel(props.entry);

  const rowKey = () => props.entry.issue_id || props.entry.id;

  const canSnooze = () => props.viewTab !== "archived" && Boolean(props.entry.issue_id);
  const snoozeLabel = () => tr(props.viewTab === "snoozed" ? "team.inbox.snooze.change" : "team.inbox.snooze.action");
  /** What the buttons over the end of the title need, so the title ends before them. */
  const actionsWidth = () =>
    ACTION_SIZE + ACTION_GAP + (canSnooze() ? ACTION_SIZE + ACTION_GAP : 0) + (props.hasMuteUndo ? UNDO_WIDTH + ACTION_GAP : 0);

  const actionButton = (testID: string, icon: IconName, label: () => string) => (
    <Button
      testID={testID}
      accessibilityLabel={label()}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{ width: ACTION_SIZE, height: ACTION_SIZE, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name={icon} size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
    </Button>
  );

  const snoozeItems = () => (
    <>
      <Each of={INBOX_SNOOZE_PRESETS} key={(p) => p.key}>
        {(preset) => (
          <AppMenuItem
            testID={`team-inbox-snooze-opt-${preset().key}`}
            label={tr(`team.inbox.snooze.${preset().key}`)}
            onSelect={() => props.onSnooze(props.entry, presetSnoozeTime(new Date(), preset().hours, preset().days))}
          />
        )}
      </Each>
      <If when={Boolean(props.onCustomSnooze)}>
        <AppMenuItem
          testID={`team-inbox-snooze-custom-${rowKey()}`}
          label={tr("team.inbox.snooze.custom")}
          onSelect={() => props.onCustomSnooze?.(props.entry)}
        />
      </If>
      <If when={props.viewTab === "snoozed"}>
        <AppMenuSeparator />
        <AppMenuItem
          testID={`team-inbox-snooze-return-${rowKey()}`}
          label={tr("team.inbox.snooze.returnNow")}
          onSelect={() => props.onSnooze(props.entry, null)}
        />
      </If>
    </>
  );

  /** The same items behind the three dots and on a right click, as upstream's `RowMenuItems`. */
  const menuItems = () => (
    <>
      <AppMenuItem icon="arrow-up-right" label={tr("team.inbox.context.open")} onSelect={() => props.onSelect(props.entry)} />
      <AppMenuSeparator />
      <If when={props.viewTab === "inbox"}>
        <AppMenuItem
          testID={`team-inbox-unread-${rowKey()}`}
          icon={props.entry.unread ? "check" : "circle-dot"}
          label={tr(props.entry.unread ? "team.inbox.context.markRead" : "team.inbox.context.markUnread")}
          onSelect={() => props.onToggleRead(props.entry, props.entry.unread)}
        />
      </If>
      <If when={canSnooze()}>
        <AppSubmenu icon="clock-3" label={snoozeLabel()}>
          {snoozeItems()}
        </AppSubmenu>
      </If>
      <AppMenuItem
        testID={`team-inbox-archive-${rowKey()}`}
        icon={props.viewTab === "archived" ? "archive-restore" : "archive"}
        label={tr(props.viewTab === "archived" ? "team.inbox.context.unarchive" : "team.inbox.context.archive")}
        onSelect={() => props.onArchiveOrRestore(props.entry)}
      />
      <If when={props.viewTab !== "archived" && Boolean(props.entry.can_unsubscribe_archive)}>
        <AppMenuItem
          testID={`team-inbox-mute-${rowKey()}`}
          icon="bell-off"
          label={tr("team.inbox.context.unsubscribeArchive")}
          onSelect={() => props.onMuteArchive(props.entry, "issue")}
        />
        <AppMenuItem
          testID={`team-inbox-mute-subtree-${rowKey()}`}
          icon="bell-off"
          label={tr("team.inbox.context.unsubscribeArchiveSubtree")}
          onSelect={() => props.onMuteArchive(props.entry, "subtree")}
        />
      </If>
    </>
  );

  const rowContent = (
    <View
      testID={`team-inbox-row-box-${rowKey()}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      style={{
        position: "relative",
        height: props.compact ? INBOX_COMPACT_ROW_HEIGHT : INBOX_ROW_HEIGHT,
        paddingHorizontal: props.selected ? SPACE["2"] - 1 : SPACE["2"],
        borderRadius: RADIUS.md,
        borderWidth: props.selected ? 1 : 0,
        borderColor: props.selected
          ? themeColor("border-default", tokens().borderDefault)
          : "transparent",
        backgroundColor: props.selected
          ? themeColor("surface-chip", tokens().surfaceElevated)
          : showActions()
            ? themeColor("surface-hover", tokens().surfaceHover)
            : "transparent",
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2.5"],
      }}
    >
      <Button
        testID={`team-inbox-item-${rowKey()}`}
        accessibilityState={{ selected: props.selected }}
        onPress={() => props.onSelect(props.entry)}
        style={{
          flex: 1,
          minWidth: 0,
          height: "100%",
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2.5"],
        }}
      >
        <View style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <TeamAvatarBadge
            name={actorName()}
            id={props.entry.actor_id}
            kind={props.entry.actor_type === "employee" ? "employee" : "member"}
            size={props.compact ? "md" : "lg"}
          />
        </View>

        <View style={{ flex: 1, minWidth: 0, justifyContent: "center", gap: props.compact ? 0 : 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingRight: showActions() ? actionsWidth() : 0 }}>
            <If when={props.compact}>
              <If
                when={(props.entry.type && GOAL_CONTRACT_TYPES.has(props.entry.type)) || Boolean(props.entry.goal_id && !props.entry.issue_id)}
                else={
                  <IssueStatusSvgIcon
                    statusKey={props.entry.status_key}
                    statusCategory={props.entry.status_category}
                    size={14}
                  />
                }
              >
                <Icon name="target" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
              </If>
            </If>
            <Text
              testID={`team-inbox-row-title-${props.entry.issue_id}`}
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: FONT.sm,
                lineHeight: 20,
                fontWeight: unread() ? WEIGHT.semibold : WEIGHT.medium,
                color: themeColor("text-primary", tokens().textPrimary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {props.entry.title}
            </Text>
            <If when={props.compact && Boolean(props.entry.failed)}>
              <Icon name="circle-alert" size={13} color={themeColor("error-fg", tokens().destructive)} />
            </If>
            <If when={props.compact && Boolean(props.activity)}>
              <Icon
                name={props.activity === "running" ? "circle-dot" : "clock-3"}
                size={12}
                color={
                  props.activity === "running"
                    ? themeColor("warning-fg", tokens().warning)
                    : themeColor("text-tertiary", tokens().textTertiary)
                }
              />
            </If>
            <If when={!showActions() && unread()}>
              <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <View
                  testID={`team-inbox-unread-dot-${props.entry.issue_id}`}
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: RADIUS.full,
                    backgroundColor: props.entry.failed
                      ? themeColor("card-status-error", tokens().destructive)
                      : themeColor("card-status-done", tokens().success),
                  }}
                />
              </View>
            </If>
            <If when={props.compact && !showActions() && Boolean(displayTime())}>
              <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                {displayTime()}
              </Text>
            </If>
          </View>

          <If when={!props.compact}>
            <View style={{ height: 18, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
              <If
                when={(props.entry.type && GOAL_CONTRACT_TYPES.has(props.entry.type)) || Boolean(props.entry.goal_id && !props.entry.issue_id)}
                else={
                  <IssueStatusSvgIcon
                    statusKey={props.entry.status_key}
                    statusCategory={props.entry.status_category}
                    size={14}
                  />
                }
              >
                <Icon name="target" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
              </If>
              <If when={Boolean(props.entry.failed)}>
                <View
                  testID={`team-inbox-failed-${props.entry.issue_id}`}
                  style={{
                    paddingHorizontal: 4,
                    borderRadius: RADIUS.sm,
                    backgroundColor: themeColor("error-bg", tokens().surfaceElevated),
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("error-fg", tokens().destructive) }}>
                    {tr("team.inbox.list.failedBadge")}
                  </Text>
                </View>
              </If>
              <Text
                style={{
                  fontSize: FONT.xs,
                  lineHeight: 18,
                  color: unread()
                    ? themeColor("text-secondary", tokens().textSecondary)
                    : themeColor("text-tertiary", tokens().textTertiary),
                  flexShrink: 0,
                }}
              >
                {props.entry.identifier}
              </Text>
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: FONT.xs,
                  lineHeight: 18,
                  color: unread()
                    ? themeColor("text-secondary", tokens().textSecondary)
                    : themeColor("text-tertiary", tokens().textTertiary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {secondaryText()}
              </Text>
              <If when={Boolean(props.activity)}>
                <Text
                  style={{
                    fontSize: FONT["11"],
                    fontWeight: WEIGHT.medium,
                    color:
                      props.activity === "running"
                        ? blend(themeColor("warning-accent", tokens().warning), themeColor("text-primary", tokens().textPrimary), 0.75)
                        : themeColor("text-tertiary", tokens().textTertiary),
                    flexShrink: 0,
                  }}
                >
                  {props.activity === "running"
                    ? tr("team.inbox.list.activityRunning")
                    : tr("team.inbox.list.activityQueued")}
                </Text>
              </If>
              <If when={Boolean(displayTime())}>
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                  {displayTime()}
                </Text>
              </If>
            </View>
          </If>
        </View>
      </Button>

      <If when={showActions()}>
        <View
          style={{
            position: "absolute",
            right: SPACE["2"],
            top: 6,
            height: ACTION_SIZE,
            flexDirection: "row",
            alignItems: "center",
            gap: ACTION_GAP,
          }}
        >
          <If when={props.hasMuteUndo}>
            <Button
              testID={`team-inbox-mute-undo-${props.entry.issue_id}`}
              onPress={() => props.onUndoMute(props.entry)}
              style={{
                width: UNDO_WIDTH,
                paddingVertical: 2,
                borderRadius: RADIUS.sm,
                backgroundColor: themeColor("surface-chip", tokens().accentSoft),
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.inbox.toast.undo")}
              </Text>
            </Button>
          </If>
          <If when={canSnooze()}>
            <AppMenu
              testID={`team-inbox-snooze-menu-${rowKey()}`}
              open={snoozeOpen()}
              onOpenChange={({ open }) => snoozeOpen.set(open)}
              trigger={actionButton(`team-inbox-snooze-${rowKey()}`, "clock-3", snoozeLabel)}
            >
              {snoozeItems()}
            </AppMenu>
          </If>
          <AppMenu
            testID={`team-inbox-row-menu-popup-${rowKey()}`}
            open={menuOpen()}
            onOpenChange={({ open }) => menuOpen.set(open)}
            trigger={actionButton(`team-inbox-row-menu-${rowKey()}`, "more-horizontal", () => tr("team.inbox.list.actionsAria"))}
          >
            {menuItems()}
          </AppMenu>
        </View>
      </If>
    </View>
  );

  return <AppContextMenu row={rowContent}>{menuItems()}</AppContextMenu>;
}
