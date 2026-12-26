/**
 * [INPUT]:  `GuestIssueDetail`, comment composer signals, and subscription/reaction/comment
 *           callbacks from `TeamGuestPortalView.tsx`.
 * [OUTPUT]: Guest Issue Detail pane (`GuestIssueDetailPane`) with subscription controls,
 *           comment list (reactions, edit, delete), and `@mention`-capable comment composer.
 * [POS]:    Decomposed issue detail view for `TeamGuestPortalView.tsx` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { GuestIssueDetail } from "../../transport/team/spaceSettingsGuestApi";
import {
  GUEST_COMMENT_MAX_LENGTH,
  GUEST_REACTION_EMOJIS,
  appendGuestMention,
  sanitizeGuestMentionText,
} from "./spaceSettingsModel";

export function GuestIssueDetailPane(props: {
  detail: () => GuestIssueDetail | null;
  busy: () => boolean;
  commentDraft: Signal<string>;
  editingComment: Signal<{ id: string; revision: number } | null>;
  onBack: () => void;
  onSubscription: (action: "subscribe" | "unsubscribe" | "subtree" | "undo") => Promise<void>;
  onReact: (commentId: string, emoji: string, active: boolean) => Promise<void>;
  onSubmitComment: () => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
}) {
  const tokens = () => activeTheme().tokens;

  return (
    <View testID="guest-issue-detail-view" style={{ gap: SPACE["3.5"] }}>
      <Button
        testID="guest-issue-back-btn"
        onPress={props.onBack}
        style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}
      >
        <Icon name="arrow-left" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
        <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
          {tr("team.guest.backToList")}
        </Text>
      </Button>

      <If when={props.detail()}>
        {(det) => (
          <View style={{ gap: SPACE["3"] }}>
            <View style={{ gap: SPACE["1.5"] }}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {`${det().identifier} · ${det().status}`}
              </Text>
              <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                {det().title}
              </Text>
              <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                {det().description}
              </Text>
              <If when={Boolean(det().active_employee)}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("info-700", tokens().info) }}>
                  {trVars("team.guest.employeeWorking", { name: det().active_employee?.name ?? "" })}
                </Text>
              </If>
            </View>

            {/* Subscription Controls (Upstream GuestSpace.tsx:165-175) */}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
              <Button
                testID="guest-issue-subscribe-btn"
                disabled={props.busy()}
                onPress={() => void props.onSubscription(det().subscribed ? "unsubscribe" : "subscribe")}
                style={{
                  paddingHorizontal: SPACE["2.5"],
                  paddingVertical: SPACE["1"],
                  borderRadius: RADIUS.lg,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {det().subscribed ? tr("team.guest.unsubscribe") : tr("team.guest.subscribe")}
                </Text>
              </Button>
              <If when={det().subscribed}>
                <Button
                  testID="guest-issue-unsub-subtree-btn"
                  disabled={props.busy()}
                  onPress={() => void props.onSubscription("subtree")}
                  style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"], borderRadius: RADIUS.lg }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("team.guest.unsubscribeSubtree")}
                  </Text>
                </Button>
              </If>
              <If when={det().can_undo_unsubscribe}>
                <Button
                  testID="guest-issue-undo-unsub-btn"
                  disabled={props.busy()}
                  onPress={() => void props.onSubscription("undo")}
                  style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"], borderRadius: RADIUS.lg }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("info-700", tokens().info) }}>
                    {tr("team.guest.undoUnsubscribe")}
                  </Text>
                </Button>
              </If>
            </View>

            {/* Comments List */}
            <View style={{ gap: SPACE["2"] }}>
              <Each of={det().comments ?? []} key={(c) => c.id}>
                {(entry) => (
                  <View
                    testID={`guest-comment-${entry().id}`}
                    style={{
                      padding: SPACE["3"],
                      borderRadius: RADIUS.lg,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderSubtle),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
                      gap: SPACE["1.5"],
                    }}
                  >
                    <If when={entry().deleted}>
                      <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.guest.commentDeleted")}
                      </Text>
                    </If>
                    <If when={!entry().deleted}>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {entry().author || tr("team.guest.employeeFallback")}
                      </Text>
                      <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {sanitizeGuestMentionText(entry().content)}
                      </Text>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"] }}>
                        <Each of={entry().reactions ?? []} key={(r) => r.emoji}>
                          {(rx) => (
                            <Button
                              testID={`guest-comment-react-${entry().id}-${rx().emoji}`}
                              disabled={props.busy()}
                              onPress={() => void props.onReact(entry().id, rx().emoji, !rx().mine)}
                              style={{
                                paddingHorizontal: SPACE["2"],
                                paddingVertical: 2,
                                borderRadius: RADIUS.full,
                                backgroundColor: rx().mine
                                  ? themeColor("surface-chip", tokens().accentSoft)
                                  : themeColor("surface", tokens().surface),
                                borderWidth: 1,
                                borderColor: themeColor("border-default", tokens().borderSubtle),
                              }}
                            >
                              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                                {`${rx().emoji} ${rx().count}`}
                              </Text>
                            </Button>
                          )}
                        </Each>
                        <Each of={[...GUEST_REACTION_EMOJIS.slice(0, 3)]} key={(em) => em}>
                          {(em) => (
                            <Button
                              disabled={props.busy()}
                              onPress={() => void props.onReact(entry().id, em(), true)}
                              style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: 2, borderRadius: RADIUS.full }}
                            >
                              <Text style={{ fontSize: FONT.xs }}>{em()}</Text>
                            </Button>
                          )}
                        </Each>
                        <If when={entry().mine}>
                          <Button
                            testID={`guest-comment-edit-${entry().id}`}
                            disabled={props.busy()}
                            onPress={() => {
                              props.editingComment.set({ id: entry().id, revision: entry().revision });
                              props.commentDraft.set(entry().content);
                            }}
                            style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: 2 }}
                          >
                            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {tr("team.settings.labels.edit")}
                            </Text>
                          </Button>
                          <Button
                            testID={`guest-comment-delete-${entry().id}`}
                            disabled={props.busy()}
                            onPress={() => void props.onDeleteComment(entry().id)}
                            style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: 2 }}
                          >
                            <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                              {tr("team.chat.list.deleteConfirm")}
                            </Text>
                          </Button>
                        </If>
                      </View>
                    </If>
                  </View>
                )}
              </Each>
            </View>

            {/* Comment Composer (maxLength 10000 + @mention candidates) */}
            <View style={{ gap: SPACE["2"] }}>
              <Input
                autoCorrect={false}
                testID="guest-comment-input"
                multiline
                value={props.commentDraft()}
                placeholder={tr("team.guest.commentPlaceholder")}
                onChange={({ value }) => props.commentDraft.set(value.slice(0, GUEST_COMMENT_MAX_LENGTH))}
                style={{
                  minHeight: 72,
                  padding: SPACE["2.5"],
                  borderRadius: RADIUS.lg,
                  borderWidth: 1,
                  borderColor: themeColor("settings-input-border", tokens().chatInputBorder),
                  backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                  fontSize: FONT["13"],
                  color: themeColor("settings-input-text", tokens().textPrimary),
                }}
              />
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE["2"] }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"] }}>
                  <Each of={det().mention_candidates ?? []} key={(c) => c.id}>
                    {(person) => (
                      <Button
                        testID={`guest-mention-${person().id}`}
                        onPress={() => props.commentDraft.set(appendGuestMention(props.commentDraft(), person()))}
                        style={{
                          paddingHorizontal: SPACE["2"],
                          paddingVertical: 2,
                          borderRadius: RADIUS.full,
                          backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                        }}
                      >
                        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                          {`@${person().name}`}
                        </Text>
                      </Button>
                    )}
                  </Each>
                </View>
                <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                  <If when={Boolean(props.editingComment())}>
                    <Button
                      onPress={() => {
                        props.editingComment.set(null);
                        props.commentDraft.set("");
                      }}
                      style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.lg }}
                    >
                      <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {tr("common.cancel")}
                      </Text>
                    </Button>
                  </If>
                  <Button
                    testID="guest-comment-submit-btn"
                    disabled={props.busy() || !props.commentDraft().trim()}
                    onPress={() => void props.onSubmitComment()}
                    style={{
                      paddingHorizontal: SPACE["3"],
                      paddingVertical: SPACE["1.5"],
                      borderRadius: RADIUS.lg,
                      backgroundColor: themeColor("accent-cta-bg", tokens().accentBg),
                      opacity: props.busy() || !props.commentDraft().trim() ? 0.5 : 1,
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                      {props.editingComment() ? tr("team.guest.saveComment") : tr("team.guest.sendComment")}
                    </Text>
                  </Button>
                </View>
              </View>
            </View>
          </View>
        )}
      </If>
    </View>
  );
}
