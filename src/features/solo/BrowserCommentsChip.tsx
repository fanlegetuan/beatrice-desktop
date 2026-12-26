/**
 * [INPUT]:  The comments on web pages waiting in a conversation's composer.
 * [OUTPUT]: "N comments" above the input, with the comments in a card on hover: each can be taken out, or all.
 * [POS]:    `src/features/solo/`. Upstream: the browser comment chip in `components/new-chat/ChatInput.tsx`.
 */
import { Scroll, Text, View, type JSX } from "nsh";
import { Icon } from "../../components/Icon";
import { AppHoverCard, createPinnableHover } from "../../components/ui/AppHoverCard";
import { Button } from "nsh/base";
import { tr, trCount } from "../../i18n";
import { browserCommentsOf, clearBrowserComments, removeBrowserComment, targetTag } from "../../state/browserCommentStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { IconButton, ink } from "../right-sidebar/PanelKit";

export function BrowserCommentsChip(props: { sessionId: string }): JSX.Element {
  const hover = createPinnableHover();
  const comments = () => browserCommentsOf(props.sessionId);
  return (
    <If when={comments().length > 0}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
        <AppHoverCard
          testID="browser-comments-card"
          hover={hover}
          align="start"
          trigger={
            <Button
              testID="browser-comments-chip"
              onPress={hover.press}
              style={{
                height: 26,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: ink.border(),
              }}
            >
              <Icon name="message-square-plus" size={14} color={ink.secondary()} />
              <Text style={{ fontSize: FONT.xs, color: ink.secondary() }}>
                {trCount("chat.browserComment.count", comments().length)}
              </Text>
            </Button>
          }
        >
          <Scroll style={{ width: 296, maxHeight: 264 }} contentStyle={{ gap: SPACE["2"] }}>
            <Each of={comments()} key={(comment) => comment.id}>
              {(comment, index) => (
                <View testID={`browser-comment-${index()}`} style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"] }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                      <View
                        style={{
                          minWidth: 16,
                          height: 16,
                          alignItems: "center",
                          justifyContent: "center",
                          paddingHorizontal: SPACE["1"],
                          borderRadius: RADIUS.full,
                          backgroundColor: ink.focus(),
                        }}
                      >
                        <Text style={{ fontSize: FONT["10"], fontWeight: WEIGHT.semibold, color: "#ffffff" }}>
                          {String(comment().markerNumber)}
                        </Text>
                      </View>
                      <View style={{ paddingHorizontal: SPACE["1"], paddingVertical: 1, borderRadius: RADIUS.sm, backgroundColor: ink.chip() }}>
                        <Text style={{ fontFamily: FONT_CODE, fontSize: FONT["10"], color: ink.tertiary() }}>{targetTag(comment())}</Text>
                      </View>
                    </View>
                    <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: ink.secondary(), numberOfLines: 2, textOverflow: "ellipsis" }}>
                      {comment().comment || tr("chat.browserComment.noText")}
                    </Text>
                  </View>
                  <IconButton
                    testID={`browser-comment-remove-${index()}`}
                    icon="x"
                    iconSize={12}
                    size={20}
                    label={tr("chat.browserComment.removeOne")}
                    onPress={() => removeBrowserComment(props.sessionId, comment().id)}
                  />
                </View>
              )}
            </Each>
          </Scroll>
        </AppHoverCard>
        <IconButton
          testID="browser-comments-clear"
          icon="x"
          iconSize={12}
          size={20}
          label={tr("chat.browserComment.clear")}
          onPress={() => clearBrowserComments(props.sessionId)}
        />
      </View>
    </If>
  );
}
