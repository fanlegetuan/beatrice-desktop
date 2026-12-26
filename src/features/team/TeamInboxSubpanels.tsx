/**
 * Extracted sub-panels for `TeamInboxPane`:
 *   - `TeamInboxDetailEmpty`: right-column 46px drag spacer + empty inbox / select prompt (`InboxPage.tsx:1533-1556`)
 *   - `TeamInboxP2Footer`: cross-space unread summary & archived loader strip
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { currentLocale, tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamInboxEntry } from "../../transport/types";
import { formatInboxSnoozeTime, INBOX_LIST_HEADER_HEIGHT, type InboxViewTab } from "./inboxModel";
import { TeamEmptyState } from "./TeamNavBits";

export function TeamInboxDetailEmpty(props: {
  isBlank: boolean;
  viewTab: InboxViewTab;
  narrow: boolean;
  undoTitle: string | null;
  snoozedCount: number;
  earliestSnoozeUntil?: string | null;
  onUndo: () => void;
  onOpenSnoozed: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View testID="team-inbox-detail-column" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      {/* Upstream InboxPage.tsx:1534: right detail pane reserves a 46px drag spacer before centering empty/select views. */}
      <View testID="team-inbox-detail-drag-spacer" style={{ height: INBOX_LIST_HEADER_HEIGHT, flexShrink: 0 }} />
      <If when={props.isBlank && props.viewTab === "inbox" && !props.narrow}>
        <TeamEmptyState
          testID="team-inbox-empty-state"
          icon="inbox"
          title={tr("team.inbox.list.empty")}
          action={
            <View style={{ alignItems: "center", gap: SPACE["2"] }}>
              <If when={Boolean(props.undoTitle)}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                  <Text
                    style={{
                      maxWidth: 240,
                      fontSize: FONT.xs,
                      color: themeColor("text-secondary", tokens().textSecondary),
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {props.undoTitle ?? ""}
                  </Text>
                  <Button
                    testID="team-inbox-empty-undo-btn"
                    onPress={props.onUndo}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 28,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.inbox.toast.undo")}
                    </Text>
                  </Button>
                </View>
              </If>
              <If when={props.snoozedCount > 0}>
                <Button
                  testID="team-inbox-empty-snoozed-btn"
                  onPress={props.onOpenSnoozed}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["2.5"],
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {props.earliestSnoozeUntil
                      ? `${tr("team.inbox.snooze.view")} · ${props.snoozedCount} · ${trVars("team.inbox.snooze.earliest", { time: formatInboxSnoozeTime(props.earliestSnoozeUntil, currentLocale()) })}`
                      : `${tr("team.inbox.snooze.view")} · ${props.snoozedCount}`}
                  </Text>
                </Button>
              </If>
            </View>
          }
        />
      </If>
      <If when={!props.isBlank}>
        <View
          testID="team-inbox-detail-empty"
          style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE["3"] }}
        >
          <View testID="team-inbox-detail-empty-icon" style={{ opacity: 0.6 }}>
            <Icon name="inbox" size={40} strokeWidth={1.3} color={themeColor("text-secondary", tokens().textSecondary)} />
          </View>
          <Text
            testID="team-inbox-detail-empty-prompt"
            style={{ fontSize: FONT["13"], lineHeight: 19.5, color: themeColor("text-secondary", tokens().textSecondary) }}
          >
            {tr("team.inbox.list.selectPrompt")}
          </Text>
        </View>
      </If>
    </View>
  );
}

export type TeamInboxUndoEntry =
  | { kind: "archive"; entry: TeamInboxEntry }
  | { kind: "mute"; entry: TeamInboxEntry; unsubscribedAt: string | null }
  | { kind: "snooze"; entry: TeamInboxEntry; previousUntil: string | null }
  | null;
