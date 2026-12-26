/**
 * [INPUT]:  A team chat in one of its windows (`"page" | "dock" | "floating"`): its messages, the digital employee and what can be
 *           done with a message.
 * [OUTPUT]: `MessageStream` with them, in the rows Solo uses too: the work of a reply, its text, the actions below. What belongs
 *           to a team chat comes in between: the issue it is about, files, a failure, the state of the run. An empty chat shows
 *           who one talks to and how to begin.
 * [POS]:    `src/features/team/`. Upstream: `chat/ChatWindow.tsx` over `components/chat/MessageStream.tsx`.
 */
import { Scroll, Text, View, cleanup, computed, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AssistantMessageRow, type ConversationRow } from "../../components/chat/AssistantMessageRow";
import { MessageStream, type StreamRow, type StreamSource } from "../../components/chat/MessageStream";
import { FindInPageBar } from "../../components/chat/FindInPageBar";
import { ShareMessageCheckbox, ShareSelectionBar } from "../../components/chat/share/ShareSelectionBar";
import type { ToolHost } from "../../components/chat/toolHost";
import { UserMessageBubble, type ConversationQuestion } from "../../components/chat/UserMessageBubble";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { activeSpaceId, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { getAuthEpoch, isAuthEpochCurrent } from "../../state/authEpoch";
import { buildTeamScrollScopeKey, readChatFollowLatestSeq, type TeamChatWindowId } from "../../state/chatScrollStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { closeFindBar, findBarOpen } from "../../state/findInPageStore";
import { orNothing } from "../../state/orNothing";
import { enterShareSelection, exitShareSelection, isShareableMessage, shareSelectionSession, shareVisibleIds } from "../../state/shareSelectionStore";
import { chatCallSeq } from "../../state/teamP2/chatConversationStore";
import { chatFileFor, loadChatImage, openChatCopy } from "../../state/teamP2/chatFileStore";
import { openTeamThing } from "../../state/teamPlaces";
import { chatChangesOf, chatForkAnchorsByChatId, chatPendingOf, chatRepliesOf, loadChatConversation, manageChatQueueAction, showChatConversation } from "../../state/teamP2Store";
import { chatMessagesById } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import { retryIssueRun } from "../../transport/teamClient";
import { isForkableChatAnchor } from "../../transport/teamP2Client";
import type { SoloMessage, TeamChatMessage, TeamChatSession, TeamEmployeeDetail } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { resolveChatColumnLayout } from "../solo/chatLayoutModel";
import { TeamAvatarBadge } from "./TeamNavBits";
import { teamAnswerHost } from "./TeamMarkdown";
import type { SendPicture } from "../../components/chat/pictureFile";
import { ChatRunStatus } from "./ChatRunStatus";
import { createChatRows, isFailed } from "./chatRows";
import { changeRunFiles } from "./teamChatCommands";
import { FALLBACK_STARTERS, splitChatIssueRef, type ChatBlockedReason, type ChatRunStage } from "./employeesChatModel";
import { TeamMessageAttachmentChips } from "./teamAttachmentUpload";

/** The messages are no wider than this, as in the original. */
const COLUMN = 880;

/** The chat in one of its windows, while messages of it are chosen to be shared. */
const shareScope = (windowId: TeamChatWindowId, chatId: string): string => `team:${windowId}:${chatId}`;
export const isSharingChat = (windowId: TeamChatWindowId, chatId: string | undefined): boolean => Boolean(chatId) && shareSelectionSession() === shareScope(windowId, chatId!);

/** In place of the message field while messages are chosen. */
export const ChatShareBar = (props: { maxWidth: number }): JSX.Element => <ShareSelectionBar maxWidth={() => props.maxWidth} contentWidth={() => Math.min(COLUMN, props.maxWidth)} />;

/** Behind what is written already. */
export const withPassage = (draft: string, passage: string): string => (draft.trim() ? `${draft.trimEnd()}\n\n${passage}` : passage);

export interface ChatMessageStreamProps {
  activeChat: () => TeamChatSession | null;
  activeEmployee: () => TeamEmployeeDetail | undefined;
  messages: () => TeamChatMessage[];
  blocked: () => ChatBlockedReason;
  currentStage: () => ChatRunStage | null;
  onFillPrompt: (text: string) => void;
  /** Adds to the message being written. */
  onInsert: (text: string) => void;
  /** Puts a picture with it. */
  onSendPicture?: SendPicture;
  onStopRun: () => void;
  onForkMessage?: (message: TeamChatMessage) => void | Promise<void>;
  onEditResendMessage?: (message: TeamChatMessage, nextText: string) => Promise<boolean | void> | boolean | void;
  onRewindMessage?: (message: TeamChatMessage) => Promise<boolean | void> | boolean | void;
  /** Each window keeps its own place in a chat. */
  windowId?: TeamChatWindowId;
  spaceId?: () => string;
  hasMoreOlder?: () => boolean;
  loadingOlder?: () => boolean;
  onLoadOlder?: () => Promise<boolean> | void;
}

export function ChatMessageStream(props: ChatMessageStreamProps): JSX.Element {
  const windowId: TeamChatWindowId = props.windowId ?? "page";
  const suffix = windowId === "page" ? "" : `-${windowId}`;
  const spaceId = () => props.spaceId?.() ?? activeSpaceId();
  const chatId = () => props.activeChat()?.id ?? "";
  /** An issue beside it has a search of its own. */
  const finds = windowId !== "dock";
  const tokens = () => activeTheme().tokens;

  // While it is on screen the server's events are put into the replies as they come.
  effect(() => {
    const id = chatId();
    if (!id) return;
    return untracked(() => {
      const creds = credentials();
      if (connectionMode() === "real" && creds) void orNothing(loadChatConversation(creds, id, refreshCurrentCredentials), "chat.events");
      return showChatConversation(id);
    });
  });

  const running = () => chatPendingOf(chatId())?.run_id ?? null;
  const toRows = createChatRows();
  const rows = computed(() => toRows(props.messages(), chatRepliesOf(chatId()), running()));
  const entryOf = (message: SoloMessage): TeamChatMessage | undefined => rows().entries.get(message.id);
  const link = (messageId: string) => `beatrice://team/${encodeURIComponent(spaceId())}/chat/${encodeURIComponent(chatId())}?message=${encodeURIComponent(messageId)}`;

  // Files that were put aside for this chat are what a path in it stands for.
  const fileOf = (runId: string | null | undefined, path: string, callId?: string) => (runId ? chatFileFor(chatId(), runId, path, callId ? chatCallSeq(chatId(), runId, callId) : undefined) : undefined);
  const toolsOf = (runId: () => string | null | undefined): ToolHost => ({
    canOpen: (call, path) => Boolean(fileOf(runId(), path, call.id)),
    open: (call, path) => {
      const file = fileOf(runId(), path, call.id);
      if (file) void openChatCopy(chatId(), file);
    },
    loadImage: (path, call) => {
      const file = fileOf(runId(), path, call?.id) ?? fileOf(runId(), path);
      return file ? loadChatImage(chatId(), file) : Promise.resolve("");
    },
  });

  const sharing = () => isSharingChat(windowId, chatId());
  /** With its files, which stand beside the text here. */
  const drawn = (message: SoloMessage): SoloMessage => {
    const files = (entryOf(message)?.attachments ?? []).filter((file) => !file.embedded);
    if (files.length === 0) return message;
    const isPicture = (file: (typeof files)[number]) => Boolean(file.blob_id && file.content_type?.startsWith("image/"));
    return {
      ...message,
      mediaItems: files.filter(isPicture).map((file) => ({ kind: "image" as const, id: file.id, src: `attachment://${file.blob_id}`, filename: file.filename })),
      attachedFiles: files.filter((file) => !isPicture(file)).map((file) => ({ name: file.filename, remotePath: file.filename })),
    };
  };
  const share = (message: () => SoloMessage) =>
    !sharing() && isShareableMessage(drawn(message()))
      ? () => {
          editing.set(null);
          enterShareSelection(shareScope(windowId, chatId()), message().id, () => rows().messages.map(drawn));
        }
      : undefined;
  cleanup(() => {
    if (untracked(shareSelectionSession)?.startsWith(shareScope(windowId, ""))) exitShareSelection();
    if (finds && untracked(findBarOpen)) closeFindBar();
  });

  const editing = signal<string | null>(null);
  const draft = signal("");
  const saving = signal(false);
  let alive = true;
  cleanup(() => {
    alive = false;
  });

  /** It can be gone back to or forked from: a run made it and nothing stands in the way. */
  const mayChange = (entry: TeamChatMessage | undefined): entry is TeamChatMessage => Boolean(entry?.run_id && !props.blocked());
  const firstUserId = computed(() => rows().messages.find((m) => m.role === "user")?.id ?? null);
  const canForkUser = (msgId: string, entry: TeamChatMessage | undefined): boolean => {
    if (!props.onForkMessage || !entry?.run_id) return false;
    const anchors = chatForkAnchorsByChatId()[chatId()] ?? [];
    if (anchors.length > 0) {
      return anchors.some((a) => a.runId === entry.run_id && a.kind === "user" && isForkableChatAnchor(a));
    }
    return msgId !== firstUserId();
  };
  const canForkAssistant = (entry: TeamChatMessage | undefined): boolean => {
    if (!props.onForkMessage || !entry?.run_id) return false;
    const anchors = chatForkAnchorsByChatId()[chatId()] ?? [];
    if (anchors.length > 0) {
      return anchors.some((a) => a.runId === entry.run_id && a.kind === "assistant" && isForkableChatAnchor(a));
    }
    return true;
  };
  const addLink = (messageId: string) => {
    const text = rows().messages.find((message) => message.id === messageId)?.content ?? "";
    const label = text.replace(/[\s[\]]+/g, " ").trim().slice(0, 24) || tr("team.nav.chat");
    props.onInsert(`[${label}](${link(messageId)}) `);
  };

  const question = (msg: () => SoloMessage, row: StreamRow): JSX.Element => {
    const entry = () => entryOf(msg());
    const issue = () => splitChatIssueRef(entry()?.content ?? "").ref;
    const conversation: ConversationQuestion = {
      link: () => link(msg().id),
      testID: (action) => `team-chat-${action}${suffix}-${msg().id}`,
      source: () => entry()?.content ?? msg().content,
      editable: () => Boolean(props.onEditResendMessage) && mayChange(entry()),
      above: () => (
        <>
          <TeamMessageAttachmentChips testIDPrefix={`team-chat-msg-${msg().id}`} end attachments={() => entry()?.attachments} />
          <If when={issue()}>
            {(ref) => (
              <Button
                testID={`team-chat-issue-chip-${ref().id}`}
                onPress={() => openTeamThing("issue", ref().id)}
                hoverStyle={{ opacity: 0.8 }}
                style={{ alignSelf: "flex-end", paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, borderWidth: 1, borderColor: themeColor("chat-input-chip-border", tokens().borderDefault), backgroundColor: themeColor("chat-input-chip-bg", tokens().accentSoft) }}
              >
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>{ref().label}</Text>
              </Button>
            )}
          </If>
        </>
      ),
    };
    return (
      <UserMessageBubble
        message={msg}
        sessionId={chatId}
        isFirstUser={() => false}
        isLastUser={() => false}
        isEditing={() => editing() === msg().id}
        sessionRunning={() => false}
        matchCount={row.matchCount}
        isCurrentMatch={row.isCurrentMatch}
        railCompact={row.railCompact}
        onSelectionChange={row.onSelectionChange}
        editDraft={draft}
        onEditDraftChange={(text) => draft.set(text)}
        onEditSubmittingChange={(busy) => saving.set(busy)}
        onStartEdit={(text) => {
          draft.set(text);
          editing.set(msg().id);
        }}
        onCancelEdit={() => editing.set(null)}
        onCommitEdit={async ({ text }) => {
          const from = entry();
          if (from && (await props.onEditResendMessage?.(from, text)) !== false && alive) editing.set(null);
        }}
        onAddToChat={() => addLink(msg().id)}
        onFork={
          canForkUser(msg().id, entry())
            ? () => {
                const cur = entry();
                return cur ? props.onForkMessage?.(cur) : undefined;
              }
            : undefined
        }
        onShareAsImage={share(msg)}
        onRewind={props.onRewindMessage && mayChange(entry()) ? () => void props.onRewindMessage?.(entry()!) : undefined}
        conversation={conversation}
      />
    );
  };

  const reply = (msg: () => SoloMessage, row: StreamRow): JSX.Element => {
    const entry = () => entryOf(msg());
    const runId = () => entry()?.run_id ?? running();
    const tools = toolsOf(runId);
    const changes = () => chatChangesOf(chatId()).get(runId() ?? "");
    const conversation: ConversationRow = {
      link: () => link(msg().id),
      testID: (action) => `team-chat-${action}${suffix}-${msg().id}`,
      answer: teamAnswerHost((text) => props.onFillPrompt(text), tools),
      tools,
      below: () => (
        <>
          <TeamMessageAttachmentChips testIDPrefix={`team-chat-msg-${msg().id}`} attachments={() => entry()?.attachments} />
          <If when={entry() && isFailed(entry()!) ? entry() : undefined}>{(failed) => <Failure testID={(action) => `team-chat-${action}${suffix}-${msg().id}`} message={failed()} mayRetry={!props.blocked()} />}</If>
        </>
      ),
    };
    return (
      <AssistantMessageRow
        message={msg}
        sessionId={chatId}
        matchCount={row.matchCount}
        isCurrentMatch={row.isCurrentMatch}
        turnChanges={changes}
        changesActions={() => ({ apply: changes()?.reversible ? (reverse) => changeRunFiles(chatId(), runId() ?? "", reverse) : undefined, busy: () => running() !== null })}
        onShareAsImage={share(msg)}
        railCompact={row.railCompact}
        shortTableFitContent={row.shortTableFitContent}
        onSelectionChange={row.onSelectionChange}
        onAddToChat={() => addLink(msg().id)}
        onFork={
          canForkAssistant(entry())
            ? () => {
                const cur = entry();
                return cur ? props.onForkMessage?.(cur) : undefined;
              }
            : undefined
        }
        onRewind={props.onRewindMessage && mayChange(entry()) ? () => void props.onRewindMessage?.(entry()!) : undefined}
        conversation={conversation}
      />
    );
  };

  const source: StreamSource = {
    testID: {
      scroll: `team-chat-scroll${suffix}`,
      column: `team-chat-column${suffix}`,
      row: (id) => `team-chat-row${suffix}-${id}`,
      unread: `team-new-message-indicator${suffix}`,
      jump: `team-jump-to-bottom-chip${suffix}`,
    },
    id: () => (chatId() ? buildTeamScrollScopeKey(spaceId(), chatId(), windowId) : ""),
    messages: () => rows().messages,
    scope: (id) => id,
    latestSeq: () => readChatFollowLatestSeq("team", chatId(), spaceId(), windowId),
    row: (msg, row) => (
      <View style={{ width: "100%", minWidth: 0, paddingLeft: sharing() ? 40 : 0 }}>
        <If when={sharing() && isShareableMessage(drawn(msg()))}>
          <ShareMessageCheckbox messageId={msg().id} />
        </If>
        <If when={msg().role === "user"} else={reply(msg, row)}>
          {question(msg, row)}
        </If>
      </View>
    ),
    find: finds,
    onVisible: (messages) => {
      if (sharing()) shareVisibleIds.set(messages.filter((message) => isShareableMessage(drawn(message))).map((message) => message.id));
      else if (shareSelectionSession()?.startsWith(shareScope(windowId, ""))) exitShareSelection();
    },
    older: { more: () => Boolean(props.hasMoreOlder?.()), loading: () => Boolean(props.loadingOlder?.()), load: () => props.onLoadOlder?.() },
    sendPicture: () => (props.blocked() ? null : (props.onSendPicture ?? null)),
    quote: { add: ({ text }) => props.onInsert(`${text.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`) },
    isConversation: true,
    onEnter: () => {
      if (!saving() && untracked(editing) !== null) editing.set(null);
    },
    paddingBottom: 32,
    bottomFadeColor: () =>
      windowId === "page"
        ? wallpaperMode() === "off"
          ? themeColor("content-area", tokens().surface)
          : null
        : themeColor("surface", tokens().surface),
  };

  return (
    <If when={props.messages().length > 0 || props.currentStage()} else={<Welcome {...{ chat: props.activeChat, employee: props.activeEmployee, blocked: props.blocked, onFillPrompt: props.onFillPrompt }} />}>
      <If when={finds}>
        <FindInPageBar messages={() => rows().messages} />
      </If>
      <MessageStream source={source} layout={(width) => resolveChatColumnLayout({ containerWidth: width, standardCap: COLUMN, widePercent: null })} />
      <If when={props.currentStage()}>
        {(stage) => (
          <ChatRunStatus
            testID={`team-chat-live-stage${suffix}`}
            stage={stage()}
            pending={chatPendingOf(chatId())}
            reply={chatRepliesOf(chatId()).get(running() ?? "")}
            name={props.activeEmployee()?.display_name || props.activeEmployee()?.name || props.activeChat()?.employee_name || ""}
            avatar={props.activeEmployee()?.avatar}
            employeeId={props.activeChat()?.employee_id}
            maxWidth={COLUMN + 20}
            trailing={
              windowId === "page" ? undefined : (
                <Button testID={`team-chat-stop-btn${suffix}`} onPress={() => props.onStopRun()} hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }} style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, flexShrink: 0 }}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>{tr("team.chat.input.stop")}</Text>
                </Button>
              )
            }
          />
        )}
      </If>
    </If>
  );
}

/** The card goes at once, and comes back when the server does not agree. */
function dismissFailure(message: TeamChatMessage): void {
  const epoch = getAuthEpoch();
  const mark = (dismissed: boolean) =>
    chatMessagesById.update((all) => ({ ...all, [message.chat_id]: (all[message.chat_id] ?? []).map((other) => (other.id === message.id ? { ...other, failure_dismissed: dismissed } : other)) }));
  mark(true);
  void manageChatQueueAction(connectionMode(), credentials(), message.chat_id, { kind: "dismiss-failure", messageId: message.id }, refreshCurrentCredentials).catch((err) => {
    reportSilentError("team.chat.dismissFailure", err);
    if (isAuthEpochCurrent(epoch)) mark(false);
    showToast({ title: messageOf(err), tone: "error" });
  });
}

function Failure(props: { testID: (action: string) => string; message: TeamChatMessage; mayRetry: boolean }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID={props.testID("failure")}
      style={{
        padding: SPACE["2.5"],
        borderRadius: RADIUS.lg,
        backgroundColor: themeColor("error-bg", tokens().surfaceCard),
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE["2"],
        flexWrap: "wrap",
        minWidth: 0,
      }}
    >
      <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive), flex: 1, minWidth: 0 }}>
        {[`${tr("team.chat.failure.generic")} · ${props.message.failure_reason}`, props.message.content.trim()].filter(Boolean).join("\n")}
      </Text>
      <View style={{ flexDirection: "row", gap: SPACE["1.5"], flexShrink: 0 }}>
        <If when={Boolean(props.message.run_id) && props.mayRetry}>
          <Button
            testID={props.testID("retry")}
            onPress={() => {
              const runId = props.message.run_id;
              if (!runId) return;
              if (connectionMode() === "real" && credentials()) {
                void retryIssueRun(credentials()!, runId, false, refreshCurrentCredentials)
                  .then(() => showToast({ title: tr("team.chat.failure.retry"), tone: "info" }))
                  .catch((err) => showToast({ title: messageOf(err), tone: "error" }));
              } else {
                showToast({ title: tr("team.chat.failure.retry"), tone: "info" });
              }
            }}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.md,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
              {tr("team.chat.failure.retry")}
            </Text>
          </Button>
        </If>
        <Button
          testID={props.testID("dismiss-fail")}
          onPress={() => {
            dismissFailure(props.message);
          }}
          style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"] }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.chat.failure.dismiss")}
          </Text>
        </Button>
      </View>
    </View>
  );
}

/** An empty chat: who it is with, and a few ways to begin (matching upstream `StarterList.tsx`). */
function Welcome(props: { chat: () => TeamChatSession | null; employee: () => TeamEmployeeDetail | undefined; blocked: () => ChatBlockedReason; onFillPrompt: (text: string) => void }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const empName = () =>
    props.employee()?.display_name ||
    props.employee()?.name ||
    props.chat()?.employee_name ||
    tr("team.chat.window.newChat");
  const starters = () => {
    const emp = props.employee();
    const complete = (emp?.starters ?? []).filter((s) => s.label.trim() && s.prompt.trim()).slice(0, 3);
    if (complete.length > 0) return complete;
    return FALLBACK_STARTERS.map((k) => ({
      label: tr(`team.chat.starters.${k}.label`),
      prompt: tr(`team.chat.starters.${k}.prompt`),
    }));
  };
  return (
    <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ flexGrow: 1, justifyContent: "center", paddingHorizontal: SPACE["4"], paddingVertical: SPACE["6"] }}>
      <View
        testID="team-chat-onboarding"
        style={{
          maxWidth: COLUMN,
          width: "100%",
          alignSelf: "center",
          gap: SPACE["4"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
          <TeamAvatarBadge
            name={empName()}
            avatar={props.employee()?.avatar}
            kind="employee"
            size={40}
          />
          <Text
            style={{
              fontSize: FONT["20"],
              fontWeight: WEIGHT.semibold,
              color: themeColor("text-primary", tokens().textPrimary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {empName()}
          </Text>
        </View>
        <View style={{ alignItems: "flex-start", gap: 2 }}>
          <Each of={starters()} key={(st, idx) => `${idx}-${st.label}`}>
            {(st, idx) => (
              <Button
                testID={`team-chat-starter-${idx()}`}
                tooltip={beatriceTooltip(st().prompt)}
                disabled={Boolean(props.blocked())}
                onPress={() => props.onFillPrompt(st().prompt)}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 38,
                  maxWidth: "100%",
                  paddingHorizontal: SPACE["3"],
                  borderRadius: RADIUS.full,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2.5"],
                }}
              >
                <Icon name="message-square-text" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text
                  style={{
                    fontSize: FONT.sm,
                    color: themeColor("text-secondary", tokens().textSecondary),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {st().label}
                </Text>
              </Button>
            )}
          </Each>
        </View>
      </View>
    </Scroll>
  );
}
