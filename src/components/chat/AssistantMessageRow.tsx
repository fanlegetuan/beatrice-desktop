/**
 * AssistantMessageRow — assistant message row inside SoloMessageStream combining
 * avatar header, WorkGroupBlock, MarkdownRenderer, TurnChangesCard, approval card,
 * and hover-revealed MessageActionBar (`align="left"`).
 *
 * Upstream source of truth:
 *   - client/apps/desktop/src/renderer/components/chat/AssistantMessage.tsx
 *   - client/apps/desktop/src/renderer/components/chat/MessageActionBar.tsx
 */
import { Text, View, computed, signal, type JSX } from "nsh";
import { Button, type TextViewSelectionEvent } from "nsh/base";
import { cardTasksOf } from "../../agent/tasks/sessionTasks";
import { tr } from "../../i18n";
import { showInSidebar } from "../../state/app/chatFiles";
import type { TurnChangesRecord } from "../../state/soloInteractionStore";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { SoloMessage } from "../../transport/types";
import { WorkGroupBlock } from "./WorkGroupBlock";
import { keepSame, shownContent, splitAnswer, timelineOf, type GroupItem, type TextItem, type Timeline } from "./workGroupModel";
import { AgentTaskCard } from "./AgentTaskCard";
import { AnswerText, type AnswerHost } from "./AnswerText";
import { ChatAudioCard } from "./ChatAudioCard";
import { ChatImageView, ChatVideoView, VideoSitePreview } from "./ChatMediaViews";
import { GeneratedFilesCard } from "./GeneratedFilesCard";
import {
  ProjectLinkChip,
  SessionLinkChip,
  SettingsLinkChip,
} from "./InlineLinkChips";
import { MessageActionBar } from "./MessageActionBar";
import { ToolImages } from "./ToolImages";
import type { ToolHost } from "./toolHost";
import { TurnChangesCard, type TurnChangesActions } from "./TurnChangesCard";
import { InlinePlanCard } from "./TodoListCard";
import { deriveGeneratedFilesFromToolCalls } from "./chatCardsModel";
import { findLinkifyMatches, stripMarkdownCodeSpansAndFences } from "./inlineChipsModel";
import { buildMessageDeepLink } from "./messageActionBarModel";
import { hasRichAnswer, richAnswerText } from "./richAnswerModel";

/** What differs where the reply is one of a digital employee: it worked on another computer. */
export interface ConversationRow {
  /** Instead of the link to a message of a task. */
  link: () => string;
  /** Names an action in tests. */
  testID: (action: string) => string;
  answer?: AnswerHost;
  /** The files of its work. */
  tools: ToolHost;
  /** Below the text: files, a failure. */
  below?: () => JSX.Element;
}

export interface AssistantMessageRowProps {
  message: () => SoloMessage;
  sessionId: () => string;
  matchCount: () => number;
  isCurrentMatch: () => boolean;
  turnChanges: () => TurnChangesRecord | undefined;
  /** Without it the changes are only shown. */
  changesActions?: () => TurnChangesActions | undefined;
  onResolveApproval?: (decision: "approved" | "approved_session" | "denied") => Promise<void>;
  onFork?: () => void | Promise<void>;
  onAddToChat: (deepLink: string) => void;
  onShareAsImage?: () => void;
  onRewind?: () => void;
  onDelete?: () => Promise<void>;
  /** For the replies in the chats of a team space. */
  conversation?: ConversationRow;
  onOpenAgentTaskPanel?: (tab: "subagents" | "tasks", taskId: string) => void;
  onStopAgentTask?: (taskId: string) => Promise<void> | void;
  onSelectionChange?: (event: TextViewSelectionEvent) => void;
  railCompact?: () => boolean;
  shortTableFitContent?: () => boolean;
}

export function AssistantMessageRow(props: AssistantMessageRowProps) {
  const tokens = () => activeTheme().tokens;
  const hovered = signal(false);

  const deepLink = () => {
    if (props.conversation) return props.conversation.link();
    const sid = props.sessionId();
    return sid ? buildMessageDeepLink(sid, props.message().id) : undefined;
  };

  const imageGallery = () =>
    (props.message().mediaItems ?? [])
      .filter((item): item is Extract<typeof item, { kind: "image" }> => item.kind === "image")
      .map((item) => ({ src: item.src, title: item.filename }));

  let shown: Timeline[] = [];
  const timeline = computed(() => splitAnswer((shown = keepSame(shown, timelineOf(props.message())))));
  const firstGroup = () => timeline().work.find((item) => item.kind === "group")?.key;
  const testID = (action: string) => props.conversation?.testID(action) ?? `solo-msg-${action}-${props.message().id}`;
  const generatedFiles = computed(() => (props.conversation ? [] : props.message().generatedFiles?.length ? props.message().generatedFiles! : deriveGeneratedFilesFromToolCalls(props.message().toolCalls)));
  const deepLinkChips = computed(() =>
    findLinkifyMatches(stripMarkdownCodeSpansAndFences(props.message().content)).filter(
      (m): m is Extract<typeof m, { kind: "session" | "project" | "settings" }> =>
        m.kind === "session" || m.kind === "project" || m.kind === "settings",
    ),
  );
  const copyPlainText = computed(() => {
    const raw = shownContent(props.message());
    return hasRichAnswer(raw) ? richAnswerText(raw) : raw;
  });

  const answerText = (item: () => TextItem) => (
    <AnswerText
      text={item().text}
      testID={item().key === timeline().answer[0]?.key ? `solo-textview-${props.message().id}` : undefined}
      scope={`${props.sessionId()}:${props.message().id}${item().key === "text-0" ? "" : `:${item().key}`}`}
      streaming={Boolean(props.message().streaming)}
      railCompact={Boolean(props.railCompact?.())}
      shortTableFitContent={Boolean(props.shortTableFitContent?.())}
      onSelectionChange={props.onSelectionChange}
      host={props.conversation?.answer}
    />
  );

  return (
    <View
      testID="solo-msg-assistant"
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      style={{
        width: "100%",
        minWidth: 0,
        gap: SPACE["1.5"],
        ...(props.matchCount() > 0
          ? {
              padding: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: props.isCurrentMatch() ? tokens().accentBg : tokens().borderDefault,
              backgroundColor: tokens().surfaceCard,
            }
          : {}),
      }}
    >
      {/* Upstream AssistantMessage.tsx:333-352: NO avatar, NO name header, and NO "正在流式输出..." placeholder above assistant messages. */}
      <If when={props.matchCount() > 0}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            testID={`find-match-badge-${props.message().id}`}
            style={{
              paddingHorizontal: 6,
              paddingVertical: 1,
              borderRadius: 6,
              backgroundColor: props.isCurrentMatch() ? tokens().accentBg : tokens().accentSoft,
            }}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: props.isCurrentMatch() ? tokens().accentFg : tokens().textPrimary,
              }}
            >
              {`${props.matchCount()} ${tr("find.matchBadge")}`}
            </Text>
          </View>
        </View>
      </If>

      {/* Work and remarks in the order they came; a finished reply folds all but its answer. */}
      <Each of={timeline().work} key={(item) => item.key}>
        {(item) => (
          <If when={item().kind === "group"} else={answerText(() => item() as TextItem)}>
            <WorkGroupBlock item={item() as GroupItem} scope={props.message().id} testID={item().key === firstGroup() ? props.message().id : undefined} renderText={answerText} host={props.conversation?.tools} />
          </If>
        )}
      </Each>

      {/* A picture that was asked for is part of the reply, not of the work. */}
      <Each of={(props.message().toolCalls ?? []).filter((call) => call.images?.some((image) => image.delivered))} key={(call) => call.id}>
        {(call) => <ToolImages call={call()} delivered host={props.conversation?.tools} />}
      </Each>

      <If when={(props.message().inlinePlanTodos?.length ?? 0) > 0}>
        <InlinePlanCard
          testID={`solo-inline-plan-${props.message().id}`}
          todos={props.message().inlinePlanTodos ?? []}
          animated={Boolean(props.message().streaming)}
        />
      </If>

      <If when={cardTasksOf(props.message()).length > 0}>
        <View style={{ width: "100%", gap: 6 }}>
          <Each of={cardTasksOf(props.message())} key={(t) => t.taskId}>
            {(task) => (
              <AgentTaskCard task={task()} onOpenPanel={props.onOpenAgentTaskPanel} onStop={props.onStopAgentTask} />
            )}
          </Each>
        </View>
      </If>

      <Each of={timeline().answer} key={(item) => item.key}>
        {(item) => answerText(item)}
      </Each>

      <If when={deepLinkChips().length > 0}>
        <View
          testID={`solo-assistant-deeplinks-${props.message().id}`}
          style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"] }}
        >
          <Each
            of={deepLinkChips().map((m, idx) => ({ m, idx }))}
            key={(e) => `${e.idx}-${e.m.href}`}
          >
            {(entry) => (
              <View>
                <If when={entry().m.kind === "session"}>
                  <SessionLinkChip href={entry().m.href} label={entry().m.label} />
                </If>
                <If when={entry().m.kind === "project"}>
                  <ProjectLinkChip href={entry().m.href} label={entry().m.label} />
                </If>
                <If when={entry().m.kind === "settings"}>
                  <SettingsLinkChip href={entry().m.href} label={entry().m.label} />
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={(props.message().mediaItems?.length ?? 0) > 0}>
        <View testID={`solo-media-list-${props.message().id}`} style={{ width: "100%", gap: SPACE["2.5"] }}>
          <Each of={props.message().mediaItems ?? []} key={(item) => item.id}>
            {(item) => {
              const cur = () => item();
              const imgIndex = () => {
                const target = cur();
                if (target.kind !== "image") return 0;
                return Math.max(0, imageGallery().findIndex((g) => g.src === target.src));
              };
              return (
                <View style={{ width: "100%", minWidth: 0 }}>
                  <If when={cur().kind === "image"}>
                    <ChatImageView
                      testID={`solo-media-image-${cur().id}`}
                      src={cur().kind === "image" ? (cur() as Extract<ReturnType<typeof cur>, { kind: "image" }>).src : ""}
                      filename={cur().kind === "image" ? (cur() as Extract<ReturnType<typeof cur>, { kind: "image" }>).filename : ""}
                      variant={
                        cur().kind === "image"
                          ? ((cur() as Extract<ReturnType<typeof cur>, { kind: "image" }>).variant ?? "tool-output")
                          : "tool-output"
                      }
                      workspaceRelPath={
                        cur().kind === "image"
                          ? (cur() as Extract<ReturnType<typeof cur>, { kind: "image" }>).workspaceRelPath
                          : undefined
                      }
                      gallery={imageGallery()}
                      galleryIndex={imgIndex()}
                      onRevealInFiles={(path) => void showInSidebar(path)}
                    />
                  </If>
                  <If when={cur().kind === "video"}>
                    <ChatVideoView
                      testID={`solo-media-video-${cur().id}`}
                      src={cur().kind === "video" ? (cur() as Extract<ReturnType<typeof cur>, { kind: "video" }>).src : ""}
                      filename={cur().kind === "video" ? (cur() as Extract<ReturnType<typeof cur>, { kind: "video" }>).filename : ""}
                      poster={cur().kind === "video" ? (cur() as Extract<ReturnType<typeof cur>, { kind: "video" }>).poster : undefined}
                    />
                  </If>
                  <If when={cur().kind === "audio"}>
                    <ChatAudioCard
                      testID={`solo-media-audio-${cur().id}`}
                      track={
                        cur().kind === "audio"
                          ? (cur() as Extract<ReturnType<typeof cur>, { kind: "audio" }>).track
                          : { audioUrl: "" }
                      }
                    />
                  </If>
                  <If when={cur().kind === "video-site"}>
                    <VideoSitePreview
                      testID={`solo-media-site-${cur().id}`}
                      src={cur().kind === "video-site" ? (cur() as Extract<ReturnType<typeof cur>, { kind: "video-site" }>).src : ""}
                      title={cur().kind === "video-site" ? (cur() as Extract<ReturnType<typeof cur>, { kind: "video-site" }>).title : ""}
                    />
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <If when={props.turnChanges()}>
        {(changes) => (
          <If when={changes().files.length > 0 || changes().partial}>
            <TurnChangesCard testID={`solo-turn-changes-${props.message().id}`} undoTestID={`solo-turn-changes-undo-${props.message().id}`} changes={changes()} actions={props.changesActions?.()} />
          </If>
        )}
      </If>

      <If when={props.message().approval?.status === "pending" ? props.message().approval : undefined}>
        {(apr) => (
          <View
            testID="solo-approval-card"
            style={{
              padding: SPACE["4"],
              borderRadius: RADIUS.xl,
              borderWidth: 1,
              borderColor: themeColor("chat-input-border", tokens().chatInputBorder),
              backgroundColor: withBackdropAlpha(
                themeColor("chat-input-bg", tokens().chatInputBg),
                wallpaperMode(),
                "f0",
              ),
              gap: SPACE["2.5"],
            }}
          >
            <View style={{ gap: SPACE["1"] }}>
              <Text
                style={{
                  fontSize: FONT["15"],
                  fontWeight: WEIGHT.semibold,
                  color: themeColor("chat-input-text", tokens().textPrimary),
                }}
              >
                {tr("solo.approvalTitle")}
              </Text>
              <If when={Boolean(apr().reason)}>
                <Text style={{ fontSize: FONT["13"], color: themeColor("status-bar-meta", tokens().textSecondary) }}>
                  {apr().reason}
                </Text>
              </If>
            </View>

            <View
              style={{
                paddingHorizontal: SPACE["3.5"],
                paddingVertical: SPACE["2.5"],
                borderRadius: RADIUS.lg,
                borderWidth: 1,
                borderColor: themeColor("perm-code-border", tokens().borderDefault),
                backgroundColor: themeColor("perm-code-bg", tokens().surface),
              }}
            >
              <Text
                style={{
                  fontFamily: resolvedCodeFontFamily(),
                  fontSize: FONT["13"],
                  lineHeight: 19,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              >
                {apr().commandOrPath}
              </Text>
            </View>

            <If
              when={apr().status === "pending"}
              else={
                <Text
                  testID="solo-approval-status"
                  style={{
                    fontSize: FONT["13"],
                    fontWeight: WEIGHT.medium,
                    color: apr().status === "denied" ? tokens().destructive : tokens().success,
                  }}
                >
                  {apr().status === "approved_session"
                    ? tr("solo.approvedSession")
                    : apr().status === "approved"
                      ? tr("solo.approved")
                      : tr("solo.denied")}
                </Text>
              }
            >
              <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: SPACE["2"], flexWrap: "wrap", paddingTop: SPACE["1"] }}>
                <Button
                  testID="solo-deny-btn"
                  onPress={() => {
                    void props.onResolveApproval?.("denied");
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    minHeight: 34,
                    paddingHorizontal: SPACE["3"],
                    paddingVertical: SPACE["1.5"],
                    borderRadius: RADIUS.lg,
                    borderWidth: 1,
                    borderColor: themeColor("chat-input-border", tokens().borderDefault),
                    backgroundColor: "transparent",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("solo.deny")}
                  </Text>
                </Button>
                <Button
                  testID="solo-approve-session-btn"
                  onPress={() => {
                    void props.onResolveApproval?.("approved_session");
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    minHeight: 34,
                    paddingHorizontal: SPACE["3"],
                    paddingVertical: SPACE["1.5"],
                    borderRadius: RADIUS.lg,
                    borderWidth: 1,
                    borderColor: themeColor("chat-input-border", tokens().borderDefault),
                    backgroundColor: "transparent",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("solo.approveSession")}
                  </Text>
                </Button>
                <Button
                  testID="solo-approve-btn"
                  onPress={() => {
                    void props.onResolveApproval?.("approved");
                  }}
                  hoverStyle={{ opacity: 0.9 }}
                  style={{
                    minHeight: 34,
                    paddingHorizontal: SPACE["3.5"],
                    paddingVertical: SPACE["1.5"],
                    borderRadius: RADIUS.lg,
                    backgroundColor: themeColor("perm-allow-btn-bg", tokens().accentBg),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT["13"],
                      fontWeight: WEIGHT.medium,
                      color: themeColor("perm-allow-btn-text", tokens().accentFg),
                    }}
                  >
                    {tr("solo.approve")}
                  </Text>
                </Button>
              </View>
            </If>
          </View>
        )}
      </If>

      {props.conversation?.below?.()}

      {/* Upstream AssistantMessage.tsx:441: preserve min-h-6 (24px) during streaming without mounting controls. */}
      <View style={{ minHeight: SPACE["6"], justifyContent: "center" }}>
        <If when={!props.message().streaming}>
          <MessageActionBar
            testID={testID("actions")}
            createdAt={props.conversation ? (props.message().completedAt ?? props.message().createdAt) : props.message().createdAt}
            copyText={copyPlainText()}
            copyLinkText={deepLink()}
            align="left"
            hovered={hovered}
            onFork={props.onFork}
            onAddToChat={
              deepLink()
                ? () => {
                    const link = deepLink();
                    if (link) props.onAddToChat(link);
                  }
                : undefined
            }
            onShareAsImage={props.onShareAsImage}
            onRewind={props.onRewind}
            onDelete={props.onDelete}
            isConversation={Boolean(props.conversation)}
            usage={props.message().usage}
            copyTestID={testID("copy")}
            forkTestID={testID("fork")}
            shareTestID={testID("share")}
            moreTestID={testID("more")}
            addToChatTestID={testID("add-to-chat")}
            copyLinkTestID={testID("copy-link")}
            rewindTestID={testID("rewind")}
            deleteTestID={testID("delete")}
            timeTestID={testID("time")}
            usageTestID={testID("usage")}
          />
        </If>
      </View>

      <GeneratedFilesCard testID={`solo-generated-files-${props.message().id}`} files={generatedFiles()} />
    </View>
  );
}
