/**
 * UserMessageBubble — right-aligned user chat bubble with QuoteChip parsing,
 * long-message auto-collapse (>14 visual lines → 10-line clamp), inline
 * UserMessageEditBox, and hover-revealed MessageActionBar.
 *
 * Upstream source of truth:
 *   - client/apps/desktop/src/renderer/components/chat/UserMessage.tsx
 *   - Bubble geometry: max-w-[520px], rounded-xl (12px), border-[var(--msg-user-border)],
 *     bg-[var(--msg-user-bg)], px-4 py-3 (16px × 12px), CHAT_BODY_CLASS (15px / 24px).
 */
import { Text, View, computed, signal, type Bounds, type JSX } from "nsh";
import { Button, type TextViewSelectionEvent } from "nsh/base";
import { computeChatTypographyScale } from "../../state/models/chatLayoutModel";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { SoloMessage } from "../../transport/types";
import { Icon } from "../Icon";
import { ChatImageView } from "./ChatMediaViews";
import {
  SentAgentReferenceChip,
} from "./InlineLinkChips";
import { MessageActionBar } from "./MessageActionBar";
import { UserMessageEditBox, type EditRollbackHint, type UserMessageEditSubmission } from "./UserMessageEditBox";
import {
  hasExplicitQuoteMarkers,
  joinChatQuoteTextSegments,
  parseChatQuoteSegments,
  stripChatQuoteMarkerLines,
} from "./chatQuotesModel";
import {
  stripAgentReferenceSpans,
} from "./inlineChipsModel";
import { isSentPicture } from "../../state/app/attachedPictures";
import { SentPicture } from "./SentPicture";
import { SentText } from "./SentText";
import { displayAttachmentFilename, resolveUserMessageAttachedFiles } from "./userMessageAttachments";
import {
  LONG_USER_MESSAGE_COLLAPSED_LINES,
  buildMessageDeepLink,
  shouldAutoCollapseUserMessageContent,
} from "./messageActionBarModel";

/** Upstream `UserMessage.tsx:1447-1448`: view bubble max-w-[488px], inline edit box max-w-[720px]. */
const USER_BUBBLE_MAX_WIDTH = 488;
const USER_EDIT_MAX_WIDTH = 720;
/** 10 lines × 24px line height (`line-clamp-10` with `CHAT_BODY_CLASS` 15px / 1.6). */
const COLLAPSED_BODY_MAX_HEIGHT = LONG_USER_MESSAGE_COLLAPSED_LINES * 24;

export interface ConversationQuestion {
  link: () => string;
  /** Names an action in tests. */
  testID: (action: string) => string;
  /** Above the text: files, the issue it is about. */
  above?: () => JSX.Element;
  /** What the message was written as, to go on from; shown are the names of what it mentions. */
  source: () => string;
  editable: () => boolean;
}

export interface UserMessageBubbleProps {
  message: () => SoloMessage;
  sessionId: () => string;
  isFirstUser: () => boolean;
  isLastUser: () => boolean;
  isEditing: () => boolean;
  sessionRunning: () => boolean;
  matchCount: () => number;
  isCurrentMatch: () => boolean;
  editDraft: () => string;
  onEditDraftChange: (value: string) => void;
  onEditSubmittingChange?: (submitting: boolean) => void;
  rollbackHint?: () => EditRollbackHint;
  onStartEdit: (initialVisibleText: string) => void;
  onCancelEdit: () => void;
  onCommitEdit: (submission: UserMessageEditSubmission) => Promise<void>;
  onFork?: () => void | Promise<void>;
  onAddToChat: (deepLink: string) => void;
  onShareAsImage?: () => void;
  onRewind?: () => void;
  onDelete?: () => Promise<void>;
  /** For the messages in the chats of a team space. */
  conversation?: ConversationQuestion;
  rewindInFlight?: () => boolean;
  onSelectionChange?: (event: TextViewSelectionEvent) => void;
  onLayout?: (event: { bounds: Bounds }) => void;
  railCompact?: () => boolean;
}

export function UserMessageBubble(props: UserMessageBubbleProps) {
  const tokens = () => activeTheme().tokens;
  const hovered = signal(false);
  const longMessageExpanded = signal(false);
  const softWrapped = signal(false);

  const attachedFiles = computed(() => resolveUserMessageAttachedFiles(props.message()));
  const displayRawContent = computed(() =>
    props.message().userPromptText !== undefined
      ? props.message().userPromptText!
      : props.message().content,
  );
  const quotesEnabled = computed(
    () => Boolean(props.message().quotesEncoded) || hasExplicitQuoteMarkers(displayRawContent()),
  );
  // Strip agent reference spans against full-message offsets BEFORE quote segmentation
  // so inline quotes + agentReferences never misalign or delete user text.
  const strippedContent = computed(() =>
    stripAgentReferenceSpans(displayRawContent(), props.message().agentReferences),
  );
  const quoteSegments = computed(() =>
    quotesEnabled() ? parseChatQuoteSegments(strippedContent()) : [],
  );
  const inlineQuoteCount = computed(() =>
    quoteSegments().filter((seg) => seg.kind === "quote").length,
  );
  const visibleCopyText = computed(() =>
    quotesEnabled() ? stripChatQuoteMarkerLines(displayRawContent()) : displayRawContent(),
  );
  const hasVisibleBubbleBody = computed(
    () =>
      strippedContent().trim().length > 0 ||
      (props.message().agentReferences?.length ?? 0) > 0 ||
      props.matchCount() > 0,
  );
  // Upstream UserMessage.tsx: quoted snippets collapse into 1-line QuoteChips, so measure only non-quote prose.
  const collapseMeasureBody = computed(() =>
    inlineQuoteCount() > 0 ? joinChatQuoteTextSegments(quoteSegments()) : visibleCopyText(),
  );
  const shouldCollapse = computed(() =>
    shouldAutoCollapseUserMessageContent(collapseMeasureBody()),
  );
  const isCollapsed = () => shouldCollapse() && !longMessageExpanded();

  const attachedImages = computed(() =>
    (props.message().mediaItems ?? []).filter(
      (item): item is Extract<typeof item, { kind: "image" }> => item.kind === "image",
    ),
  );
  const attachedGallery = computed(() =>
    attachedImages().map((img) => ({ src: img.src, title: img.filename })),
  );

  const testID = (action: string) => props.conversation?.testID(action) ?? `solo-msg-${action}-${props.message().id}`;
  const editText = () => props.conversation?.source() ?? visibleCopyText();

  const deepLink = () => {
    if (props.conversation) return props.conversation.link();
    const sid = props.sessionId();
    const mid = props.message().id;
    return sid && mid ? buildMessageDeepLink(sid, mid) : undefined;
  };

  const bubbleBg = () =>
    withBackdropAlpha(themeColor("msg-user-bg", tokens().surfaceCard), wallpaperMode(), "f0");
  const bubbleBorder = () =>
    props.matchCount() > 0
      ? props.isCurrentMatch()
        ? tokens().accentBg
        : themeColor("border-default", tokens().borderDefault)
      : themeColor("msg-user-border", tokens().borderSubtle);

  return (
    <View
      testID={`solo-user-row-${props.message().id}`}
      onLayout={props.onLayout}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      style={{
        width: "100%",
        alignItems: "flex-end",
        minWidth: 0,
      }}
    >
      <View
        onMouseEnter={() => hovered.set(true)}
        style={{
          alignSelf: "flex-end",
          alignItems: "flex-end",
          // As wide as the column where that is narrower than a bubble may be.
          width: "100%",
          maxWidth: props.isEditing() ? USER_EDIT_MAX_WIDTH : USER_BUBBLE_MAX_WIDTH,
          minWidth: 0,
          gap: SPACE["2"],
        }}
      >
      <If
        when={props.isEditing()}
        else={
          <>
            <If when={props.message().goalObjective}>
              <View style={{ alignSelf: "flex-end", flexDirection: "row", alignItems: "center", gap: SPACE["1"], borderRadius: RADIUS.full, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["0.5"], backgroundColor: themeColor("surface-chip", tokens().surfaceCard) }}>
                <Icon name="target" size={11} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr(props.message().goalObjective === "updated" ? "goal.objectiveBadgeUpdated" : "goal.objectiveBadge")}
                </Text>
              </View>
            </If>
            {props.conversation?.above?.()}
            <If when={attachedImages().length > 0}>
              <View
                testID={`solo-user-images-${props.message().id}`}
                style={{
                  alignSelf: "flex-end",
                  flexDirection: "row",
                  flexWrap: "wrap",
                  justifyContent: "flex-end",
                  gap: SPACE["2"],
                }}
              >
                <Each
                  of={attachedImages().map((img, idx) => ({ img, idx }))}
                  key={(entry) => entry.img.id}
                >
                  {(entry) => (
                    <ChatImageView
                      testID={`solo-user-image-${entry().img.id}`}
                      src={entry().img.src}
                      filename={entry().img.filename}
                      variant={entry().img.variant ?? "user-attached"}
                      workspaceRelPath={entry().img.workspaceRelPath}
                      gallery={attachedGallery()}
                      galleryIndex={entry().idx}
                    />
                  )}
                </Each>
              </View>
            </If>

            <If when={attachedFiles().length > 0}>
              <View
                testID={`solo-user-files-${props.message().id}`}
                style={{
                  alignSelf: "flex-end",
                  flexDirection: "row",
                  flexWrap: "wrap",
                  justifyContent: "flex-end",
                  gap: SPACE["1.5"],
                }}
              >
                <Each
                  of={attachedFiles().map((file, idx) => ({ file, idx }))}
                  key={(entry) => `${entry.idx}-${entry.file.remotePath}`}
                >
                  {(entry) => {
                    const pill = (): JSX.Element => (
                      <View
                        testID={`solo-user-file-chip-${props.message().id}-${entry().idx}`}
                        style={{
                          height: 28,
                          maxWidth: 280,
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          borderRadius: RADIUS.full,
                          borderWidth: 1,
                          borderColor: themeColor("msg-user-border", tokens().borderSubtle),
                          backgroundColor: bubbleBg(),
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <Icon
                          name="file-text"
                          size={13}
                          color={themeColor("text-secondary", tokens().textSecondary)}
                        />
                        <Text
                          style={{
                            flexShrink: 1,
                            minWidth: 0,
                            fontSize: FONT["13"],
                            fontWeight: WEIGHT.medium,
                            color: themeColor("msg-user-text", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {displayAttachmentFilename(entry().file.remotePath, entry().file.name)}
                        </Text>
                      </View>
                    );
                    // The files of a team chat are elsewhere; its pictures come as `mediaItems`.
                    return (
                      <If when={!props.conversation && isSentPicture(entry().file)} else={pill()}>
                        <SentPicture
                          testID={`solo-user-picture-${props.message().id}-${entry().idx}`}
                          sessionId={props.message().sessionId}
                          file={entry().file}
                          name={displayAttachmentFilename(entry().file.remotePath, entry().file.name)}
                          instead={pill()}
                        />
                      </If>
                    );
                  }}
                </Each>
              </View>
            </If>

            <If when={hasVisibleBubbleBody()}>
            <View
              testID={`solo-msg-user-box-${props.message().id}`}
              style={{ alignSelf: "flex-end", width: softWrapped() ? "100%" : undefined, maxWidth: "100%", minWidth: 0 }}
            >
              <View
                testID="solo-msg-user"
                style={{
                  width: softWrapped() ? "100%" : undefined,
                  minWidth: 0,
                  maxWidth: "100%",
                  paddingHorizontal: SPACE["4"],
                  paddingVertical: SPACE["3"],
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: bubbleBorder(),
                  backgroundColor: bubbleBg(),
                  gap: SPACE["1.5"],
                }}
              >
              <If when={props.matchCount() > 0}>
                <View
                  testID={`find-match-badge-${props.message().id}`}
                  style={{
                    alignSelf: "flex-end",
                    paddingHorizontal: SPACE["1.5"],
                    paddingVertical: 1,
                    borderRadius: RADIUS.md,
                    backgroundColor: props.isCurrentMatch() ? tokens().accentBg : tokens().accentSoft,
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT["11"],
                      fontWeight: WEIGHT.semibold,
                      color: props.isCurrentMatch() ? tokens().accentFg : tokens().textPrimary,
                    }}
                  >
                    {`${props.matchCount()} ${tr("find.matchBadge")}`}
                  </Text>
                </View>
              </If>

              <If when={(props.message().agentReferences?.length ?? 0) > 0}>
                <View
                  testID={`solo-user-refs-${props.message().id}`}
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <Each
                    of={(props.message().agentReferences ?? []).map((ref, idx) => ({ ref, idx }))}
                    key={(e) => `${e.idx}-${e.ref.kind}-${e.ref.href}`}
                  >
                    {(entry) => (
                      <SentAgentReferenceChip
                        testID={`solo-user-ref-${props.message().id}-${entry().idx}`}
                        reference={entry().ref}
                      />
                    )}
                  </Each>
                </View>
              </If>

              <View
                testID={`solo-user-body-${props.message().id}`}
                style={
                  isCollapsed()
                    ? { maxHeight: COLLAPSED_BODY_MAX_HEIGHT, overflow: "hidden", minWidth: 0 }
                    : { minWidth: 0 }
                }
              >
                <SentText
                  prefix={props.message().id}
                  testID={`solo-textview-${props.message().id}`}
                  text={strippedContent}
                  quotes={quotesEnabled}
                  size={() => {
                    const { bodySize, bodyLineHeight } = computeChatTypographyScale(Boolean(props.railCompact?.()));
                    return { fontSize: bodySize, lineHeight: bodyLineHeight };
                  }}
                  onWrapped={() => softWrapped() || softWrapped.set(true)}
                />
              </View>

              <If when={shouldCollapse()}>
                <Button
                  testID={`solo-user-collapse-${props.message().id}`}
                  onPress={() => longMessageExpanded.set(!longMessageExpanded())}
                  hoverStyle={{ opacity: 0.9 }}
                  focusVisibleStyle={{ borderWidth: 1, borderColor: themeColor("focus-ring", tokens().accentBg) }}
                  style={{
                    alignSelf: "flex-start",
                    marginTop: SPACE["1"],
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1"],
                    borderRadius: RADIUS.full,
                    paddingHorizontal: SPACE["1"],
                    paddingVertical: SPACE["0.5"],
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.xs,
                      fontWeight: WEIGHT.medium,
                      lineHeight: 20,
                      color: themeColor("text-secondary", tokens().textSecondary),
                    }}
                  >
                    {longMessageExpanded()
                      ? tr("chat.userMessage.collapseLongMessage")
                      : tr("chat.userMessage.expandLongMessage")}
                  </Text>
                  <Icon
                    name={longMessageExpanded() ? "chevron-up" : "chevron-down"}
                    size={13}
                    color={themeColor("text-secondary", tokens().textSecondary)}
                  />
                </Button>
              </If>
              </View>
            </View>
            </If>

            <View style={{ minHeight: SPACE["6"], justifyContent: "center", alignSelf: "flex-end" }}>
              <MessageActionBar
                testID={`solo-user-actions-${props.message().id}`}
                createdAt={props.message().createdAt}
                copyText={visibleCopyText()}
                copyLinkText={deepLink()}
                align="right"
                hovered={hovered}
                onFork={!props.isFirstUser() ? props.onFork : undefined}
                isConversation={Boolean(props.conversation)}
                onAddToChat={
                  deepLink()
                    ? () => {
                        const link = deepLink();
                        if (link) props.onAddToChat(link);
                      }
                    : undefined
                }
                onShareAsImage={props.onShareAsImage}
                onEdit={
                  (props.conversation ? props.conversation.editable() : props.isLastUser())
                    ? () => props.onStartEdit(editText())
                    : undefined
                }
                editInMenu={props.sessionRunning()}
                onRewind={!props.isFirstUser() || props.conversation ? props.onRewind : undefined}
                rewindInFlight={props.rewindInFlight?.() ?? false}
                onDelete={props.onDelete}
                copyTestID={testID("copy")}
                forkTestID={testID("fork")}
                shareTestID={testID("share")}
                editTestID={testID("edit")}
                moreTestID={testID("more")}
                addToChatTestID={testID("add-to-chat")}
                copyLinkTestID={testID("copy-link")}
                rewindTestID={testID("rewind")}
                deleteTestID={testID("delete")}
                timeTestID={testID("time")}
              />
            </View>
          </>
        }
      >
        <UserMessageEditBox
          initialText={editText()}
          initialSubmitText={quotesEnabled() ? displayRawContent() : undefined}
          quotesEncoded={quotesEnabled()}
          value={props.editDraft}
          onChange={props.onEditDraftChange}
          hasAttachments={attachedFiles().length > 0}
          rollbackHint={props.rollbackHint}
          onCancel={props.onCancelEdit}
          onCommit={props.onCommitEdit}
          onSubmittingChange={props.onEditSubmittingChange}
        />
      </If>
      </View>
    </View>
  );
}
