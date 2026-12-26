/**
 * [INPUT]:  The last reply of a team chat, which carries what one may answer.
 * [OUTPUT]: The suggested answer in the empty field, in the place of its hint. Tab, or a press on "Tab", puts it into the field;
 *           beside it one can ask for another.
 * [POS]:    `src/features/team/`, over the field of the chat page, the docked and the floating chat. Upstream:
 *           `chat/ChatComposer.tsx` (`data-chat-prediction`).
 */
import { Text, View, effect, keymap, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { regenerateChatQuickActionsAction } from "../../state/teamP2Store";
import { FONT, RADIUS } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamChatMessage } from "../../transport/types";
import { promptRecommendationEnabled } from "../settings/settingsAdvancedBatchModel";
import { messageOf } from "../../utils/errors";

/** None while a run is under way, after a failure, or when it was switched off. */
export function suggestedReply(messages: readonly TeamChatMessage[], busy: boolean): string {
  const last = messages.at(-1);
  if (busy || !promptRecommendationEnabled() || last?.role !== "assistant" || last.failure_reason) return "";
  return last.quick_actions?.[0]?.prompt ?? "";
}

export function SuggestedReply(props: { testID: string; text: string; last: TeamChatMessage | undefined; focused: boolean; size: number; onAccept: (text: string) => void }): JSX.Element {
  const faint = () => themeColor("chat-input-placeholder", activeTheme().tokens.textDisabled);
  // The field would hand Tab on to the next control and never tells of it.
  effect(() => {
    if (!props.focused) return;
    const { text } = props;
    return keymap.bind("tab", () => props.onAccept(text), { when: "always", overFocused: true });
  });
  async function another(): Promise<void> {
    const { last } = props;
    if (!last) return;
    try {
      await regenerateChatQuickActionsAction(connectionMode(), credentials(), last.chat_id, last.id, refreshCurrentCredentials);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }
  return (
    <View testID={props.testID} style={{ position: "absolute", left: 4, right: 4, top: 0, bottom: 0, pointerEvents: "box-none", flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text style={{ pointerEvents: "none", flexShrink: 1, minWidth: 0, fontSize: props.size, color: faint(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.text}</Text>
      <Button
        testID={`${props.testID}-tab`}
        accessibilityLabel={`Tab: ${props.text}`}
        onPress={() => props.onAccept(props.text)}
        style={{ height: 16, minWidth: 22, flexShrink: 0, paddingHorizontal: 3, borderRadius: RADIUS.sm, borderWidth: 1, borderColor: faint(), alignItems: "center", justifyContent: "center" }}
      >
        <Text style={{ fontSize: FONT["11"], lineHeight: 13, color: faint() }}>Tab</Text>
      </Button>
      <Button testID={`${props.testID}-another`} accessibilityLabel={tr("team.p2.regenActions")} tooltip={beatriceTooltip(tr("team.p2.regenActions"))} onPress={() => void another()} hoverStyle={{ opacity: 0.7 }} style={{ width: 16, height: 16, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
        <Icon name="refresh-cw" size={12} color={faint()} />
      </Button>
    </View>
  );
}
