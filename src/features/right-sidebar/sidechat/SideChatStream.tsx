/**
 * [INPUT]:  A side chat's messages.
 * [OUTPUT]: The same message rows as the main conversation, in the compact type size, following the reply down, and what waits to be sent.
 * [POS]:    `src/features/right-sidebar/sidechat/`. The main stream's reading anchors, message rail and search are
 *           for long conversations and stay there.
 */
import { Scroll, View, signal, type JSX, type ScrollRef } from "nsh";
import { AssistantMessageRow } from "../../../components/chat/AssistantMessageRow";
import { ErrorMessageCard } from "../../../components/chat/ErrorMessageCard";
import { JumpToBottomChip } from "../../../components/chat/JumpToBottomChip";
import { SystemCard } from "../../../components/chat/SystemCard";
import { UserMessageBubble } from "../../../components/chat/UserMessageBubble";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import {
  activeStreamingSessionIds,
  deleteSoloMessage,
  editLastUserMessageAndResend,
  forkSessionAtMessage,
  messagesBySession,
  openRewindPreview,
  resolveApproval,
  selectSoloSession,
  undoOrReapplyTurnChanges,
} from "../../../state/appStore";
import { stopSessionTask } from "../../../state/sidebarTaskStore";
import { insertComposerMentionChip } from "../../../components/new-chat/composerEditorCommands";
import { pastedSessionChipAttrs } from "../../../components/new-chat/composerPasteListModel";
import { sideChatComposer } from "./sideChatActions";
import {
  editingMessageDraft,
  editingMessageId,
  editingMessageSubmitting,
  queuedMessagesBySession,
  rewindPreviewModal,
  turnChangesByMessageId,
} from "../../../state/soloInteractionStore";
import { SPACE } from "../../../theme/scale";
import { fade } from "../../../theme/blend";
import { activeTheme, themeColor, wallpaperMode } from "../../../theme/themeStore";
import type { SoloMessage } from "../../../transport/types";
import { PendingQueueBar } from "../../solo/PendingQueueBar";
import { distanceFromBottom } from "../../solo/scrollFollowModel";

/** Closer to the end than this, new text keeps the end in view. */
const FOLLOW_DISTANCE = 48;

export function SideChatStream(props: { sessionId: string }): JSX.Element {
  const messages = () => messagesBySession()[props.sessionId] ?? [];
  const running = () => Boolean(activeStreamingSessionIds()[props.sessionId]);
  const users = () => messages().filter((m) => m.role === "user");
  const follows = signal(true);
  let scroll: ScrollRef | null = null;

  function toEnd(animated: boolean): void {
    try {
      scroll?.scrollToEnd({ animated });
    } catch {
      // The tab closed meanwhile.
    }
  }

  function addLink(link: string): void {
    insertComposerMentionChip(pastedSessionChipAttrs({ href: link, label: null }), undefined, sideChatComposer(props.sessionId));
  }

  async function remove(id: string): Promise<void> {
    if (running()) {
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
    if (ok) deleteSoloMessage(props.sessionId, id);
  }

  const row = (msg: () => SoloMessage) => {
    const id = () => msg().id;
    return (
      <If
        when={msg().errorRecord}
        else={
          <If
            when={msg().systemCard}
            else={
              <If
                when={msg().role === "user"}
                else={
                  <AssistantMessageRow
                    message={msg}
                    sessionId={() => props.sessionId}
                    matchCount={() => 0}
                    isCurrentMatch={() => false}
                    turnChanges={() => turnChangesByMessageId()[id()]}
                    railCompact={() => true}
                    changesActions={() => ({ apply: (reverse) => undoOrReapplyTurnChanges(props.sessionId, id(), reverse) })}
                    onResolveApproval={(decision) => resolveApproval(id(), decision, props.sessionId)}
                    onFork={() => void forkSessionAtMessage(props.sessionId, id())}
                    onAddToChat={addLink}
                    onDelete={() => remove(id())}
                    onStopAgentTask={(taskId) => stopSessionTask(props.sessionId, taskId)}
                  />
                }
              >
                <UserMessageBubble
                  message={msg}
                  sessionId={() => props.sessionId}
                  isFirstUser={() => users()[0]?.id === id()}
                  isLastUser={() => users().at(-1)?.id === id()}
                  isEditing={() => editingMessageId() === id()}
                  sessionRunning={running}
                  matchCount={() => 0}
                  isCurrentMatch={() => false}
                  railCompact={() => true}
                  editDraft={editingMessageDraft}
                  onEditDraftChange={(text) => editingMessageDraft.set(text)}
                  onEditSubmittingChange={(busy) => editingMessageSubmitting.set(busy)}
                  onStartEdit={(text) => {
                    if (queuedMessagesBySession()[props.sessionId]?.length) {
                      showToast({ title: tr("chat.userMessage.editQueueNotEmpty"), tone: "error" });
                      return;
                    }
                    editingMessageId.set(id());
                    editingMessageDraft.set(text);
                  }}
                  onCancelEdit={() => {
                    editingMessageId.set(null);
                    editingMessageDraft.set("");
                  }}
                  onCommitEdit={(edit) =>
                    editLastUserMessageAndResend(
                      props.sessionId,
                      id(),
                      edit.text,
                      edit.allowFileRestore ?? true,
                      edit.quotesEncoded ? { quotesEncoded: true } : undefined,
                    )
                  }
                  onFork={() => void forkSessionAtMessage(props.sessionId, id())}
                  onAddToChat={addLink}
                  onRewind={() => void openRewindPreview(props.sessionId, id())}
                  onDelete={() => remove(id())}
                  rewindInFlight={() => rewindPreviewModal()?.messageId === id()}
                />
              </If>
            }
          >
            {(card) => (
              <SystemCard
                cardType={card().cardType}
                data={card().data}
                sessionId={props.sessionId}
                onOpenSession={(target) => selectSoloSession(target)}
              />
            )}
          </If>
        }
      >
        {(error) => <ErrorMessageCard message={error().rawMessage} reason={error().reason} kind={error().kind} />}
      </If>
    );
  };

  return (
    <View style={{ flex: 1, minHeight: 0, position: "relative" }}>
      <Scroll
        testID="sidechat-scroll"
        ref={(node) => {
          scroll = node;
        }}
        scrollEventThrottle={16}
        onLayout={() => {
          if (follows()) toEnd(false);
        }}
        onScroll={(event) => {
          const next = distanceFromBottom(event) <= FOLLOW_DISTANCE;
          if (next !== follows()) follows.set(next);
        }}
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{ paddingHorizontal: SPACE["5"], paddingTop: SPACE["4"], paddingBottom: SPACE["6"] }}
      >
        <View
          onLayout={() => {
            if (follows()) toEnd(false);
          }}
          style={{ width: "100%", minWidth: 0, gap: SPACE["2.5"] }}
        >
          <Each of={messages()} key={(m) => m.id}>
            {(msg) => (
              <View testID={`sidechat-msg-${msg().role}`} style={{ width: "100%", minWidth: 0 }}>
                {row(msg)}
              </View>
            )}
          </Each>
          <PendingQueueBar sessionId={() => props.sessionId} inConversation railCompact />
        </View>
      </Scroll>
      <If when={wallpaperMode() === "off"}>
        <View
          testID="sidechat-stream-bottom-fade"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: 24,
            pointerEvents: "none",
            backgroundImage: (() => {
              const bg = themeColor("panel-bg", activeTheme().tokens.surface);
              return `linear-gradient(to top, ${bg}, ${fade(bg, 0)})`;
            })(),
          }}
        />
      </If>
      <JumpToBottomChip
        testID="sidechat-jump-to-bottom"
        visible={!follows() && messages().length > 0}
        onPress={() => {
          follows.set(true);
          toEnd(true);
        }}
      />
    </View>
  );
}
