/**
 * [INPUT]:  The open Solo task and its messages.
 * [OUTPUT]: `MessageStream` with them: the row of each kind of message and what can be done with it; the choice of messages to
 *           share as an image; where the task was forked from.
 * [POS]:    `src/features/solo/`. How the stream scrolls is in `components/chat/MessageStream.tsx`.
 */
import { OrcaMessageCard } from "../../components/chat/OrcaMessageCard";
import { readOrcaMessage, type OrcaMessage } from "../../state/orcaMessages";
import {
  Text,
  View,
  computed,
  effect,
  untracked,
  type JSX,
} from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AssistantMessageRow } from "../../components/chat/AssistantMessageRow";
import { ErrorMessageCard } from "../../components/chat/ErrorMessageCard";
import { SessionHandoffCard } from "../../components/chat/SessionHandoffCard";
import { SystemCard } from "../../components/chat/SystemCard";
import { UserMessageBubble } from "../../components/chat/UserMessageBubble";
import { ShareMessageCheckbox } from "../../components/chat/share/ShareSelectionBar";
import type { EditRollbackHint } from "../../components/chat/UserMessageEditBox";
import {
  resolvePromotedTailErrorMessage,
  shouldSuppressInlineErrorCard,
} from "../../components/chat/chatErrorsModel";
import {
  appendComposerQuoteChip,
  insertComposerMentionChip,
} from "../../components/new-chat/composerEditorCommands";
import { pastedSessionChipAttrs } from "../../components/new-chat/composerEditorNodesModel";
import { requestConfirm, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  activeMessages,
  activeSession,
  activeWorkspace,
  credentialSwitchWaitBySession,
  deleteSoloMessage,
  editLastUserMessageAndResend,
  ensureRightSidebarVisible,
  forkSessionAtMessage,
  isStreaming,
  liveErrorBySession,
  openRewindPreview,
  resolveApproval,
  selectSoloSession,
  undoOrReapplyTurnChanges,
} from "../../state/appStore";
import { attachPictureToComposer } from "../../state/app/attachedPictures";
import { openNewSideChat } from "../right-sidebar/sidechat/sideChatActions";
import { stopSessionTask } from "../../state/sidebarTaskStore";
import type { SoloMessage } from "../../transport/types";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  editingMessageDraft,
  editingMessageId,
  editingMessageSubmitting,
  queuedMessagesBySession,
  rewindPreviewModal,
  sessionLineageMap,
  setSessionTodoExpanded,
  turnChangesByMessageId,
  userUuidByMessageId,
} from "../../state/soloInteractionStore";
import {
  enterShareSelection,
  exitShareSelection,
  isShareableMessage,
  shareSelectionSession,
  shareVisibleIds,
} from "../../state/shareSelectionStore";
import {
  buildSoloScrollScopeKey,
  readChatFollowLatestSeq,
} from "../../state/chatScrollStore";
import {
  type ResolvedChatColumnLayout,
} from "./chatLayoutModel";
import { MessageStream, type StreamRow, type StreamSource } from "../../components/chat/MessageStream";
import { PendingQueueBar } from "./PendingQueueBar";
import { HostWindow } from "../../state/frontWindow";
import { openTask } from "../../state/sidebarTaskStore";
import { bindWindow } from "../../state/windowState";

export interface SoloMessageStreamProps {
  /** The column, where the composer below shares it. */
  layout?: () => ResolvedChatColumnLayout;
  /** Whether its end, and so what waits to be sent, is shown here. */
  onEndShown?: (shown: boolean) => void;
}

const orcaMessageOf = (msg: SoloMessage): OrcaMessage | null => (msg.role === "user" ? readOrcaMessage(msg.content.replace(/^\[Steer\] /, "")) : null);

function openAgentTask(tab: "subagents" | "tasks", taskId: string): void {
  openTask(tab, taskId);
  ensureRightSidebarVisible(tab);
}

export function SoloMessageStream(props: SoloMessageStreamProps = {}): JSX.Element {
  /** Each window keeps its own place in a task. */
  const own = bindWindow();
  const windowId = HostWindow();
  const tokens = () => activeTheme().tokens;
  const sessionId = () => activeSession()?.id ?? "";

  const sharing = () => shareSelectionSession() !== null && shareSelectionSession() === sessionId();
  const shareAction = (msg: () => SoloMessage) =>
    !sharing() && isShareableMessage(msg())
      ? () => {
          editingMessageId.set(null);
          enterShareSelection(sessionId(), msg().id, activeMessages);
        }
      : undefined;

  const firstUserMsgId = computed(() => activeMessages().find((message) => message.role === "user")?.id ?? null);
  const lastUserMsgId = computed(() => activeMessages().findLast((message) => message.role === "user")?.id ?? null);
  const msgIndexById = computed(() => {
    const map = new Map<string, number>();
    const msgs = activeMessages();
    for (let i = 0; i < msgs.length; i += 1) {
      map.set(msgs[i]!.id, i);
    }
    return map;
  });

  async function handleFork(msgId: string): Promise<void> {
    const sid = sessionId();
    if (!sid) return;
    const ok = await requestConfirm({
      testID: "confirm-fork-message-dialog",
      title: tr("chat.messageActionBar.forkConfirmTitle"),
      description: tr("chat.messageActionBar.forkConfirmDescription"),
      confirmLabel: tr("chat.messageActionBar.forkConfirm"),
      cancelLabel: tr("chat.messageActionBar.forkCancel"),
    });
    if (!ok) return;
    const created = forkSessionAtMessage(sid, msgId);
    if (created) {
      showToast({ title: `${tr("solo.msg.forked")}: ${created.title}`, tone: "success" });
    }
  }

  function handleAddLinkToChat(deepLink: string): void {
    insertComposerMentionChip(pastedSessionChipAttrs({ href: deepLink, label: null }));
  }

  async function handleDeleteMessage(msgId: string): Promise<void> {
    const sid = sessionId();
    if (!sid) return;
    if (isStreaming()) {
      showToast({ title: tr("chat.messageActionBar.deleteBusy"), tone: "warning" });
      return;
    }
    const ok = await requestConfirm({
      testID: "confirm-delete-message-dialog",
      title: tr("chat.messageActionBar.deleteConfirmTitle"),
      description: tr("chat.messageActionBar.deleteConfirmDescription"),
      confirmLabel: tr("chat.messageActionBar.deleteConfirm"),
      cancelLabel: tr("chat.messageActionBar.deleteCancel"),
      destructive: true,
    });
    if (!ok) return;
    deleteSoloMessage(sid, msgId);
  }

  function rollbackHintForUserMessage(userMsgId: string): EditRollbackHint {
    const ws = activeWorkspace();
    const sess = activeSession();
    if (ws && (ws.kind === "ssh" || ws.rootUri.startsWith("ssh://") || ws.rootUri === "awb://default")) {
      return { kind: "conversation-only" };
    }
    const msgs = activeMessages();
    const idx = msgIndexById().get(userMsgId) ?? -1;
    if (idx < 0) return null;
    const next = msgs[idx + 1];
    if (next && next.role === "assistant") {
      const files = turnChangesByMessageId()[next.id]?.files ?? [];
      if (files.length > 0) return { kind: "files", count: files.length };
    }
    if (sess?.engine === "claude-code") {
      if (!userUuidByMessageId()[userMsgId]) {
        return { kind: "conversation-only" };
      }
      return null;
    }
    return null;
  }

  const activeForkOrigin = computed(() => {
    const sess = activeSession();
    if (!sess) return null;
    if (sess.forkOrigin) return sess.forkOrigin;
    const lineage = sessionLineageMap()[sess.id];
    if (!lineage) return null;
    return {
      parentSessionId: lineage.parentSessionId,
      forkedAtMessageId: lineage.forkedAtMessageId,
      copiedCount: lineage.copiedMessageCount ?? 0,
    };
  });

  const forkDividerAfterMessageId = computed(() => {
    const origin = activeForkOrigin();
    if (!origin || origin.copiedCount <= 0) return null;
    const all = activeMessages();
    if (all.length === 0) return null;
    const targetIdx = Math.min(origin.copiedCount, all.length) - 1;
    return all[targetIdx]?.id ?? null;
  });

  // A newer message of the user ends an edit, so that one that is no longer seen never swallows Escape. The one of a side chat
  // is none of these messages.
  effect(() => {
    const editId = editingMessageId();
    if (!editId || editingMessageSubmitting() || editId === lastUserMsgId() || !msgIndexById().has(editId)) {
      return;
    }
    let alive = true;
    queueMicrotask(
      own(() => {
        if (!alive) return;
        if (untracked(editingMessageId) === editId && !untracked(editingMessageSubmitting)) {
          editingMessageId.set(null);
          editingMessageDraft.set("");
        }
      }),
    );
    return () => {
      alive = false;
    };
  });

  const promotedTailContext = computed(() => {
    const sid = sessionId();
    const messages = activeMessages();
    const hasLiveError = Boolean(liveErrorBySession()[sid]);
    const promoted = resolvePromotedTailErrorMessage({
      messages,
      hasLiveError,
      hasCredentialSwitchWait: Boolean(credentialSwitchWaitBySession()[sid]),
      isStreaming: isStreaming(),
    });
    return {
      lastId: messages.at(-1)?.id ?? null,
      hasLiveError,
      promotedTailId: promoted?.id ?? null,
    };
  });

  /** Shown above the composer instead. */
  const isToldBelow = (message: SoloMessage): boolean => {
    if (!message.errorRecord) return false;
    const ctx = promotedTailContext();
    return shouldSuppressInlineErrorCard({
      msg: message,
      isLastMessage: ctx.lastId === message.id,
      hasLiveError: ctx.hasLiveError,
      promotedTailId: ctx.promotedTailId,
    });
  };

  const row = (msg: () => SoloMessage, row: StreamRow): JSX.Element => {
    const turnChanges = () => turnChangesByMessageId()[msg().id];
    const isFirstUser = () => msg().role === "user" && msg().id === firstUserMsgId();
    const isLastUser = () => msg().role === "user" && msg().id === lastUserMsgId();
    const isEditing = () => editingMessageId() === msg().id;
    return (
      <View style={{ width: "100%", minWidth: 0, paddingLeft: sharing() ? 40 : 0 }}>
      <If when={sharing() && isShareableMessage(msg())}>
        <ShareMessageCheckbox messageId={msg().id} />
      </If>
      <If
        when={msg().errorRecord}
        else={
          <If
            when={msg().systemCard}
            else={
              <If
                when={msg().handoff}
                else={
                  <If
                    when={msg().role === "user"}
                    else={
                      <AssistantMessageRow
                        message={msg}
                        sessionId={sessionId}
                        matchCount={row.matchCount}
                        isCurrentMatch={row.isCurrentMatch}
                        turnChanges={turnChanges}
                        railCompact={row.railCompact}
                        shortTableFitContent={row.shortTableFitContent}
                        changesActions={() => ({ apply: (reverse) => undoOrReapplyTurnChanges(sessionId(), msg().id, reverse), busy: isStreaming })}
                        onResolveApproval={(decision) => resolveApproval(msg().id, decision)}
                        onFork={() => {
                          void handleFork(msg().id);
                        }}
                        onAddToChat={handleAddLinkToChat}
                        onShareAsImage={shareAction(msg)}
                        onDelete={() => handleDeleteMessage(msg().id)}
                        onOpenAgentTaskPanel={openAgentTask}
                        onStopAgentTask={(taskId) => stopSessionTask(sessionId(), taskId)}
                        onSelectionChange={row.onSelectionChange}
                      />
                    }
                  >
                    <If
                      when={orcaMessageOf(msg())}
                      else={
                        <UserMessageBubble
                          message={msg}
                          sessionId={sessionId}
                          isFirstUser={isFirstUser}
                          isLastUser={isLastUser}
                          isEditing={isEditing}
                          sessionRunning={isStreaming}
                          matchCount={row.matchCount}
                          isCurrentMatch={row.isCurrentMatch}
                          railCompact={row.railCompact}
                          editDraft={editingMessageDraft}
                          onEditDraftChange={(val) => editingMessageDraft.set(val)}
                          onEditSubmittingChange={(busy) => editingMessageSubmitting.set(busy)}
                          rollbackHint={() => rollbackHintForUserMessage(msg().id)}
                          onStartEdit={(initialVisible) => {
                            if (queuedMessagesBySession()[sessionId()]?.length) {
                              showToast({ title: tr("chat.userMessage.editQueueNotEmpty"), tone: "error" });
                              return;
                            }
                            editingMessageId.set(msg().id);
                            editingMessageDraft.set(initialVisible);
                          }}
                          onCancelEdit={() => {
                            editingMessageId.set(null);
                            editingMessageDraft.set("");
                          }}
                          onCommitEdit={async (submission) => {
                            const hint = rollbackHintForUserMessage(msg().id);
                            const allowRestore =
                              submission.allowFileRestore ?? (hint?.kind !== "conversation-only");
                            await editLastUserMessageAndResend(
                              sessionId(),
                              msg().id,
                              submission.text,
                              allowRestore,
                              submission.quotesEncoded ? { quotesEncoded: true } : undefined,
                            );
                          }}
                          onFork={() => {
                            void handleFork(msg().id);
                          }}
                          onAddToChat={handleAddLinkToChat}
                          onShareAsImage={shareAction(msg)}
                          onRewind={() => {
                            void openRewindPreview(sessionId(), msg().id);
                          }}
                          onDelete={() => handleDeleteMessage(msg().id)}
                          rewindInFlight={() => rewindPreviewModal()?.messageId === msg().id}
                          onSelectionChange={row.onSelectionChange}
                        />
                      }
                    >
                      {(orca) => <OrcaMessageCard testID={`solo-orca-card-${msg().id}`} message={orca()} />}
                    </If>
                  </If>
                }
              >
                {(handoff) => (
                  <SessionHandoffCard
                    testID={`solo-handoff-card-${msg().id}`}
                    handoff={handoff()}
                    onNavigate={(targetSessionId) => selectSoloSession(targetSessionId)}
                  />
                )}
              </If>
            }
          >
            {(sysCard) => (
              <SystemCard
                testID={`solo-system-card-${msg().id}`}
                cardType={sysCard().cardType}
                data={sysCard().data}
                sessionId={sessionId()}
                onOpenSession={(targetSessionId) => selectSoloSession(targetSessionId)}
              />
            )}
          </If>
        }
      >
        {(errRec) => (
          <ErrorMessageCard
            testID="error-message-card"
            message={errRec().rawMessage}
            reason={errRec().reason}
            kind={errRec().kind}
          />
        )}
      </If>
      <If when={forkDividerAfterMessageId() === msg().id && Boolean(activeForkOrigin())}>
        <View
          testID="solo-fork-origin-divider"
          style={{
            width: "100%",
            paddingTop: SPACE["3"],
            paddingBottom: SPACE["1"],
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["3"],
          }}
        >
          <View
            style={{
              flex: 1,
              height: 1,
              backgroundColor: themeColor("border-default", tokens().borderSubtle),
            }}
          />
          <Button
            testID="solo-fork-origin-btn"
            onPress={() => {
              const origin = activeForkOrigin();
              if (origin?.parentSessionId) {
                selectSoloSession(origin.parentSessionId);
              }
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              paddingHorizontal: SPACE["2.5"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.full,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="git-branch" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
            <Text
              style={{
                fontSize: FONT.xs,
                fontWeight: WEIGHT.medium,
                color: themeColor("text-secondary", tokens().textSecondary),
              }}
            >
              {tr("chat.forkOrigin.label")}
            </Text>
          </Button>
          <View
            style={{
              flex: 1,
              height: 1,
              backgroundColor: themeColor("border-default", tokens().borderSubtle),
            }}
          />
        </View>
      </If>
      </View>
    );
  };

  const source: StreamSource = {
    testID: { scroll: "solo-message-scroll", column: "solo-stream-comfortable", row: (id) => `solo-msg-row-${id}` },
    id: sessionId,
    messages: activeMessages,
    scope: (id) => buildSoloScrollScopeKey(id, windowId),
    latestSeq: (id) => readChatFollowLatestSeq("solo", id, undefined, windowId),
    row,
    hides: isToldBelow,
    find: true,
    paddingBottom: 48,
    sendPicture: () => attachPictureToComposer,
    quote: { add: appendComposerQuoteChip, ask: (quote) => openNewSideChat({ quote }) },
    onEnter: () => {
      if (!editingMessageId() || editingMessageSubmitting()) return;
      editingMessageId.set(null);
      editingMessageDraft.set("");
    },
    onLeave: (id) => setSessionTodoExpanded(id, false),
    next: {
      row: () => (
        <If when={!sharing()}>
          <PendingQueueBar inConversation />
        </If>
      ),
      shown: (shown) => props.onEndShown?.(shown),
    },
    onVisible: (messages) => {
      const open = shareSelectionSession();
      if (open === null) return;
      // The choice belongs to one task; another one in view ends it.
      if (open === sessionId()) shareVisibleIds.set(messages.filter(isShareableMessage).map((message) => message.id));
      else if (!open.startsWith("team:")) exitShareSelection();
    },
  };
  return (
    <MessageStream
      source={source}
      layout={props.layout}
    />
  );
}
