/**
 * [INPUT]:  A `sidechat` tab and the task it stands beside.
 * [OUTPUT]: The side chat: where it comes from, its conversation, and a composer like the main one.
 * [POS]:    `src/features/right-sidebar/sidechat/`. Upstream: `plugins/side-chat/index.tsx`, which shows the
 *           main conversation view in its compact form.
 */
import { Text, View, effect, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../../i18n";
import { activeSession, messagesBySession, sessions } from "../../../state/appStore";
import { canHostSideChat, createSideChat, sideChatOfTab } from "../../../state/sideChatStore";
import { FONT, RADIUS, SPACE } from "../../../theme/scale";
import type { RightSidebarTab, SoloSessionItem } from "../../../transport/types";
import { CenteredState } from "../CenteredState";
import { Line, ink } from "../PanelKit";
import { SideChatComposer } from "./SideChatComposer";
import { SideChatStream } from "./SideChatStream";
import { saveSideChat } from "./sideChatActions";

export function SideChatPanel(props: { tabId: RightSidebarTab; active: boolean }): JSX.Element {
  const chat = () => sideChatOfTab(props.tabId);

  // The plain tab has a side chat for every task it is looked at from.
  effect(() => {
    if (!props.active || props.tabId !== "sidechat" || chat()) return;
    const host = activeSession();
    if (canHostSideChat(host)) untracked(() => createSideChat(host));
  });

  return (
    <View testID="right-sidebar-sidechat" style={{ flex: 1, minHeight: 0 }}>
      <Each of={[chat()].filter((c): c is SoloSessionItem => c !== null)} key={(c) => c.id}>
        {(c) => <Conversation chat={c()} />}
      </Each>
      <If when={!chat()}>
        <CenteredState
          testID="sidechat-needs-host"
          icon="messages-square"
          label={tr("rightSidebar.tabs.sideChat.needsHostMessage")}
        />
      </If>
    </View>
  );
}

function Conversation(props: { chat: SoloSessionItem }): JSX.Element {
  const hostTitle = () => sessions().find((s) => s.id === props.chat.sideChat?.hostSessionId)?.title.trim();
  const hasMessages = () => (messagesBySession()[props.chat.id]?.length ?? 0) > 0;
  const saved = () => Boolean(props.chat.sideChat?.saved);
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          flexShrink: 0,
          minHeight: 25,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
          borderBottomWidth: 1,
          borderColor: ink.border(),
          paddingHorizontal: SPACE["3"],
          paddingVertical: SPACE["1"],
        }}
      >
        <View testID="sidechat-derived-header" style={{ flex: 1, minWidth: 0 }}>
          <Line
            text={
              hostTitle()
                ? trVars("rightSidebar.tabs.sideChat.derivedFrom", { title: hostTitle()! })
                : tr("rightSidebar.tabs.sideChat.derivedFromUnknown")
            }
            height={16}
            color={ink.tertiary()}
          />
        </View>
        <If when={saved()}>
          <Text testID="sidechat-saved" style={{ flexShrink: 0, fontSize: FONT.xs, color: ink.tertiary() }}>
            {tr("rightSidebar.tabs.sideChat.saved")}
          </Text>
        </If>
        <If when={!saved() && hasMessages()}>
          <Button
            testID="sidechat-save-btn"
            onPress={() => saveSideChat(props.chat.id)}
            hoverStyle={{ backgroundColor: ink.hover() }}
            style={{
              height: 20,
              flexShrink: 0,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: ink.border(),
              backgroundColor: ink.elevated(),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT["11"], color: ink.primary() }}>
              {tr("rightSidebar.tabs.sideChat.saveToSidebar")}
            </Text>
          </Button>
        </If>
      </View>
      <SideChatStream sessionId={props.chat.id} />
      <SideChatComposer chat={props.chat} />
    </View>
  );
}
