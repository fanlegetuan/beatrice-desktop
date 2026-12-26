/**
 * INPUT:  Active Team chats/messages/employees from `teamStore`, window toggle signals from
 *         `teamChatWindowStore`, `teamSpaceUiPrefs().floatingChatEnabled`, and compact chat controller/subcomponents
 * OUTPUT: `TeamDockedChatPanel` (`windowId="dock"` for IssueDetailPane right split) and
 *         `TeamFloatingChatPanel` (`windowId="floating"` for TeamWorkspace bottom-right "问 Beatrice" overlay)
 * POS:    Team multi-window chat containers (`src/features/team/`)
 */
import { View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import {
  activeTeamNav,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { MAIN_WINDOW } from "../../state/frontWindow";
import {
  closeTeamFloatingChat,
  closeTeamIssueDock,
  isIssueDockIn,
  rememberVisitedFloatingChat,
  teamFloatingChatExpanded,
  teamFloatingChatId,
  teamFloatingChatInputFocused,
  teamFloatingChatOpen,
  teamIssueDockChatId,
} from "../../state/teamChatWindowStore";
import {
  activeChatId,
  chatHistoryCursorById,
  chatLoadingOlderById,
  loadOlderTeamChatMessagesAction,
} from "../../state/teamStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueDetail } from "../../transport/types";
import { ChatMessageStream, ChatShareBar, isSharingChat, withPassage } from "./ChatMessageStream";
import {
  createCompactTeamChatController,
  type CompactTeamChatSurfaceProps,
} from "./compactTeamChatController";
import {
  CompactTeamChatHeader,
  CompactTeamChatHistoryOverlay,
} from "./CompactTeamChatHeader";
import {
  CompactTeamChatIssueChip,
  CompactTeamChatWelcome,
} from "./CompactTeamChatWelcome";
import { teamSpaceUiPrefs } from "./spaceSettingsModel";
import { SuggestedReply } from "./SuggestedReply";
import { ChatAttachmentStrip } from "./teamAttachmentUpload";
import { TeamBeatriceOfferBanner } from "./TeamBeatriceOfferBanner";
import { TeamChatAddMenu, TeamChatProjectChip } from "./TeamChatAddMenu";
import {
  executeTeamChatEditResend,
  executeTeamChatFork,
  executeTeamChatRollback,
} from "./teamChatCommands";

function CompactTeamChatSurface(props: CompactTeamChatSurfaceProps) {
  const tokens = () => activeTheme().tokens;
  const ctrl = createCompactTeamChatController(props);

  return (
    <View
      testID={props.panelTestID}
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor: themeColor("surface", tokens().surface),
        overflow: "hidden",
        position: "relative",
      }}
    >
      {/* Top `✨ 启用团队助手 Amadeus` Offer Banner (Electron `BeatriceOffer.tsx`) */}
      <If when={ctrl.showOfferBanner()}>
        <TeamBeatriceOfferBanner
          spaceId={ctrl.spaceId}
          onEnabled={(empId) => ctrl.handleStartNewChat(empId)}
        />
      </If>

      {/* Header: `[square-pen]` New chat + `新对话 ⌄` History dropdown | Open in Chat, Expand, Minimize */}
      <CompactTeamChatHeader
        panelTestID={props.panelTestID}
        windowInset={props.windowInset}
        explicitChatBinding={props.explicitChatBinding}
        minimizeIcon={props.minimizeIcon}
        expanded={props.expanded}
        onToggleExpand={props.onToggleExpand}
        onOpenInChatPage={props.onOpenInChatPage}
        onClose={props.onClose}
        ctrl={ctrl}
      />

      {/* Main Content Area: New Chat Welcome OR Live Message Stream */}
      <If
        when={ctrl.showNewChatWelcome()}
        else={
          <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
            <ChatMessageStream
              windowId={props.windowId}
              spaceId={ctrl.spaceId}
              activeChat={ctrl.activeChat}
              activeEmployee={ctrl.activeEmployee}
              messages={ctrl.messages}
              blocked={ctrl.blocked}
              currentStage={ctrl.currentStage}
              hasMoreOlder={() => {
                const cid = ctrl.activeChat()?.id;
                return Boolean(cid && chatHistoryCursorById()[cid]);
              }}
              loadingOlder={() => {
                const cid = ctrl.activeChat()?.id;
                return Boolean(cid && chatLoadingOlderById()[cid]);
              }}
              onLoadOlder={() => {
                const cid = ctrl.activeChat()?.id;
                if (!cid) return;
                return loadOlderTeamChatMessagesAction({
                  creds: credentials(),
                  mode: connectionMode(),
                  chatId: cid,
                  refreshToken: refreshCurrentCredentials,
                });
              }}
              onFillPrompt={(text) => ctrl.updateLocalDraft(text)}
              onInsert={(text) => ctrl.updateLocalDraft(withPassage(ctrl.draft(), text))}
              onSendPicture={ctrl.sendPicture}
              onStopRun={() => void ctrl.handleStopCurrentRun()}
              onForkMessage={(msg) => {
                const cid = ctrl.activeChat()?.id;
                if (!cid) return;
                return executeTeamChatFork({
                  chatId: cid,
                  msg,
                  spaceId: ctrl.spaceId(),
                  onSwitchChat: (targetId) => {
                    ctrl.setDraftMode(false);
                    props.onSelectChatId(targetId);
                    if (props.windowId === "floating") rememberVisitedFloatingChat(targetId);
                  },
                });
              }}
              onEditResendMessage={(msg, nextText) => {
                const cid = ctrl.activeChat()?.id;
                if (!cid) return false;
                return executeTeamChatEditResend({
                  chatId: cid,
                  msg,
                  nextText,
                  spaceId: ctrl.spaceId(),
                });
              }}
              onRewindMessage={(msg) => {
                const cid = ctrl.activeChat()?.id;
                if (!cid) return false;
                return executeTeamChatRollback({
                  chatId: cid,
                  msg,
                  spaceId: ctrl.spaceId(),
                });
              }}
            />

            {/* Compact bottom composer for active conversation */}
            <If when={isSharingChat(props.windowId, ctrl.activeChat()?.id)}>
              <View style={{ paddingHorizontal: SPACE["3"], paddingBottom: SPACE["2"] }}>
                <ChatShareBar maxWidth={props.windowId === "dock" ? 400 : 560} />
              </View>
            </If>
            <If when={!isSharingChat(props.windowId, ctrl.activeChat()?.id)}>
              <View
                style={{
                  paddingHorizontal: SPACE["3"],
                  paddingVertical: SPACE["2.5"],
                  borderTopWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderSubtle),
                  gap: SPACE["1.5"],
                  flexShrink: 0,
                }}
              >
                <View
                  style={{
                    borderRadius: RADIUS.xl,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
                    paddingHorizontal: SPACE["2.5"],
                    paddingVertical: SPACE["1.5"],
                    gap: SPACE["1.5"],
                  }}
                >
                  <ChatAttachmentStrip
                    testIDPrefix={`${props.panelTestID}-active`}
                    items={ctrl.pendingAttachments}
                    onRemove={(id) =>
                      ctrl.pendingAttachments.set(ctrl.pendingAttachments().filter((a) => a.id !== id))
                    }
                  />
                  <If when={ctrl.issueRef()}>
                    <View style={{ flexDirection: "row" }}>
                      <CompactTeamChatIssueChip panelTestID={props.panelTestID} ctrl={ctrl} />
                    </View>
                  </If>
                  <If when={Boolean(ctrl.effectiveProject())}>
                    <View style={{ flexDirection: "row", alignItems: "center" }}>
                      <TeamChatProjectChip
                        testID={`${props.panelTestID}-active-project-chip`}
                        projectName={ctrl.effectiveProject()?.name ?? ""}
                        removable={!ctrl.blocked()}
                        onRemove={() => void ctrl.handleSelectProject(null)}
                      />
                    </View>
                  </If>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                    <TeamChatAddMenu
                      triggerTestID={`${props.panelTestID}-active-attach-btn`}
                      selectedProjectId={ctrl.effectiveProjectId}
                      disabled={() => Boolean(ctrl.blocked())}
                      attaching={() => ctrl.attaching()}
                      placement="top"
                      triggerSize={26}
                      onBeforeOpen={() => {
                        ctrl.historyOpen.set(false);
                      }}
                      onAttachFiles={() => void ctrl.handleAttachChatFiles()}
                      onSelectProject={(pid) => void ctrl.handleSelectProject(pid)}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Input
                        autoCorrect={false}
                        ref={ctrl.bindInputRef}
                        testID={`${props.panelTestID}-input`}
                        multiline
                        submitBehavior={ctrl.chatInput.submitBehavior()}
                        pasteBehavior={ctrl.chatInput.pasteBehavior}
                        onPaste={ctrl.chatInput.onPaste}
                        value={ctrl.draft()}
                        placeholder={
                          ctrl.suggestion()
                            ? ""
                            : trVars("team.chat.input.placeholder", { name: ctrl.empDisplayName() })
                        }
                        disabled={Boolean(ctrl.blocked())}
                        onFocusIn={() => {
                          ctrl.focused.set(true);
                          props.onInputFocusChange?.(true);
                        }}
                        onFocusOut={() => {
                          ctrl.focused.set(false);
                          props.onInputFocusChange?.(false);
                        }}
                        onFocus={() => ctrl.chatInput.focus(true)}
                        onBlur={() => {
                          ctrl.composing.set(false);
                          ctrl.chatInput.focus(false);
                        }}
                        onCompositionChange={({ composing: c }) => ctrl.composing.set(c)}
                        onChange={({ value }) => ctrl.updateLocalDraft(value)}
                        onSubmit={() => {
                          if (ctrl.composing()) return;
                          void ctrl.handleSend();
                        }}
                        style={{
                          maxHeight: 120,
                          paddingHorizontal: SPACE["1"],
                          paddingVertical: SPACE["1"],
                          borderWidth: 0,
                          backgroundColor: "transparent",
                          fontSize: FONT["13"],
                          color: themeColor("text-primary", tokens().textPrimary),
                          placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                        }}
                      />
                      <If when={ctrl.suggestion()}>
                        {(text) => (
                          <SuggestedReply
                            testID={`${props.panelTestID}-suggestion`}
                            text={text()}
                            last={ctrl.messages().at(-1)}
                            focused={ctrl.focused() && !ctrl.composing()}
                            size={FONT["13"]}
                            onAccept={ctrl.updateLocalDraft}
                          />
                        )}
                      </If>
                    </View>
                    <Button
                      testID={`${props.panelTestID}-send-btn`}
                      disabled={
                        (!ctrl.draft().trim() && ctrl.pendingAttachments().length === 0) ||
                        Boolean(ctrl.blocked()) ||
                        ctrl.sending()
                      }
                      onPress={() => void ctrl.handleSend()}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: RADIUS.full,
                        backgroundColor:
                          (ctrl.draft().trim() || ctrl.pendingAttachments().length > 0) &&
                          !ctrl.blocked() &&
                          !ctrl.sending()
                            ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                            : themeColor("text-tertiary", "#9A9A98"),
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Icon name="send" size={12} color="#ffffff" />
                    </Button>
                  </View>
                </View>
              </View>
            </If>
          </View>
        }
      >
        <CompactTeamChatWelcome
          panelTestID={props.panelTestID}
          onClose={props.onClose}
          onInputFocusChange={props.onInputFocusChange}
          ctrl={ctrl}
        />
      </If>

      {/* Floating History Menu Overlay (`新对话 ⌄`) */}
      <CompactTeamChatHistoryOverlay panelTestID={props.panelTestID} ctrl={ctrl} />
    </View>
  );
}

/** Right-side Docked Chat panel hosted inside IssueDetailPane (`windowId="dock"`). */
export function TeamDockedChatPanel(props: {
  chatId?: () => string | null;
  onClose?: () => void;
  issue?: () => TeamIssueDetail;
  width?: number;
  /** Its head is at the top of the window: room for the buttons there. */
  windowInset?: boolean;
} = {}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      style={{
        ...(props.windowInset ? { flex: 1 } : {}),
        width: props.width ?? 380,
        minWidth: 320,
        maxWidth: props.width ?? 480,
        minHeight: 0,
        borderLeftWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        flexShrink: 0,
      }}
    >
      <CompactTeamChatSurface
        windowId="dock"
        windowInset={props.windowInset}
        issue={props.issue}
        panelTestID="team-docked-chat-panel"
        headerTitle={() => tr("team.nav.chat")}
        selectedChatId={() => (props.chatId ? props.chatId() : teamIssueDockChatId())}
        onSelectChatId={(cid) => teamIssueDockChatId.set(cid)}
        explicitChatBinding={Boolean(props.chatId)}
        onClose={() => (props.onClose ? props.onClose() : closeTeamIssueDock())}
        onOpenInChatPage={(cid) => {
          if (cid) activeChatId.set(cid);
          closeTeamIssueDock();
          activeTeamNav.set("chat");
        }}
      />
    </View>
  );
}

/** Floating bottom-right Team Chat overlay ("问 Beatrice") hosted inside TeamWorkspace (`windowId="floating"`). */
export function TeamFloatingChatPanel(props: {
  forceOpen?: boolean;
  /** When true, renders the floating card in-flow (used by side-by-side multi-window harness so it never covers adjacent panes). */
  inlineLayout?: boolean;
  chatId?: () => string | null;
  onClose?: () => void;
} = {}) {
  const tokens = () => activeTheme().tokens;
  const visible = () => {
    if (props.forceOpen) return true;
    return (
      teamFloatingChatOpen() &&
      teamSpaceUiPrefs().floatingChatEnabled &&
      activeTeamNav() !== "chat" &&
      !isIssueDockIn(MAIN_WINDOW)
    );
  };

  return (
    <If when={visible()}>
      <View
        style={{
          ...(props.inlineLayout
            ? {
                alignSelf: "flex-end",
                margin: SPACE["4"],
                flexShrink: 0,
                width: 388,
                height: 580,
              }
            : teamFloatingChatExpanded()
              ? {
                  position: "absolute",
                  left: SPACE["4"],
                  right: SPACE["4"],
                  top: SPACE["3"],
                  bottom: SPACE["3"],
                  zIndex: 45,
                }
              : {
                  position: "absolute",
                  right: SPACE["4"],
                  bottom: SPACE["3"],
                  width: 388,
                  height: 580,
                  maxWidth: "92%",
                  maxHeight: "90%",
                  zIndex: 45,
                }),
          borderRadius: RADIUS["2xl"],
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface", tokens().surface),
          boxShadow: themeShadow("menu"),
          overflow: "hidden",
        }}
      >
        <CompactTeamChatSurface
          windowId="floating"
          panelTestID="team-floating-chat-panel"
          headerTitle={() => tr("team.nav.chat")}
          selectedChatId={() => (props.chatId ? props.chatId() : teamFloatingChatId())}
          onSelectChatId={(cid) => teamFloatingChatId.set(cid)}
          explicitChatBinding={Boolean(props.chatId)}
          offerBeatrice={!props.inlineLayout}
          minimizeIcon={!props.inlineLayout}
          expanded={() => teamFloatingChatExpanded()}
          onToggleExpand={
            props.inlineLayout
              ? undefined
              : () => teamFloatingChatExpanded.set(!teamFloatingChatExpanded())
          }
          autoFocusOnOpen={() => !props.inlineLayout && teamFloatingChatOpen()}
          onInputFocusChange={(focused) => {
            if (!props.inlineLayout) teamFloatingChatInputFocused.set(focused);
          }}
          onClose={() => (props.onClose ? props.onClose() : closeTeamFloatingChat())}
          onOpenInChatPage={(cid) => {
            if (cid) activeChatId.set(cid);
            closeTeamFloatingChat();
            activeTeamNav.set("chat");
          }}
        />
      </View>
    </If>
  );
}
