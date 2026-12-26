/**
 * [INPUT]:  A message a worker wrote to the Lead of its team.
 * [OUTPUT]: A card on the left that opens to the text: it is not the user who speaks there.
 * [POS]:    `src/components/chat/`. Upstream: `UserMessage.tsx` (`orcaCommunication`).
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { trVars, tr } from "../../i18n";
import type { OrcaMessage } from "../../state/orcaMessages";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { MarkdownRenderer } from "./MarkdownRenderer";

export function OrcaMessageCard(props: { message: OrcaMessage; testID?: string }): JSX.Element {
  const open = signal(false);
  const border = () => themeColor("msg-tool-card-border", activeTheme().tokens.borderDefault);
  const muted = () => themeColor("msg-tool-card-chevron", activeTheme().tokens.textSecondary);
  const text = () => themeColor("msg-tool-card-text", activeTheme().tokens.textPrimary);
  const title = () => {
    if (props.message.from === "lead") return tr("orca.card.fromLead");
    return props.message.role ? trVars("orca.card.fromWorker", { role: props.message.role }) : tr("orca.card.fromSomeWorker");
  };
  return (
    <View
      testID={props.testID}
      style={{
        width: "100%",
        maxWidth: 560,
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: themeColor("msg-tool-card-bg", activeTheme().tokens.surfaceCard),
        overflow: "hidden",
      }}
    >
      <Button
        accessibilityLabel={title()}
        onPress={() => open.set(!open())}
        hoverStyle={{ backgroundColor: themeColor("cmd-palette-item-hover", activeTheme().tokens.surfaceHover) }}
        style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}
      >
        <Icon name="bot" size={14} color={muted()} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: text(), numberOfLines: 1, textOverflow: "ellipsis" }}>{title()}</Text>
        <Icon name={open() ? "chevron-down" : "chevron-right"} size={14} color={muted()} />
      </Button>
      <If when={open()}>
        <View style={{ borderTopWidth: 1, borderColor: border(), paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}>
          <MarkdownRenderer content={props.message.body} />
        </View>
      </If>
    </View>
  );
}
