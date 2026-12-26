/**
 * [INPUT]:  What the user wrote in a message that was sent, or waits to be.
 * [OUTPUT]: `SentText`: it, with what was quoted, links, and mentioned tasks, projects and settings as chips.
 * [POS]:    `src/components/chat/`, for `UserMessageBubble.tsx` and the queued messages (`new-chat/PendingQueuePanel.tsx`).
 *           Upstream: `SentInlineAtomBody.tsx`.
 */
import { Text, View, computed, type JSX } from "nsh";
import { SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { ProjectLinkChip, SessionLinkChip, SettingsLinkChip, UserMessageImageLink, UserMessageUrlLink } from "./InlineLinkChips";
import { QuoteChip } from "./QuoteChip";
import { parseChatQuoteSegments } from "./chatQuotesModel";
import { findLinkifyMatches, splitUserMessageInlineSegments } from "./inlineChipsModel";

export interface SentTextProps {
  /** Tells the parts of this message from those of others in tests. */
  prefix: string;
  testID?: string;
  text: () => string;
  /** Whether what looks like a quote of the composer is one. */
  quotes: () => boolean;
  size: () => { fontSize: number; lineHeight: number };
  /** It takes more lines than were written. */
  onWrapped?: () => void;
}

export function SentText(props: SentTextProps): JSX.Element {
  const segments = computed(() => (props.quotes() ? parseChatQuoteSegments(props.text()) : []));
  const style = () => ({ ...props.size(), color: themeColor("msg-user-text", activeTheme().tokens.textPrimary) });

  const plain = (text: () => string, prefix: string, testID?: string): JSX.Element => (
    <If
      when={findLinkifyMatches(text()).length > 0}
      else={
        <Text
          testID={testID}
          onTextLayout={({ lines }) => {
            if (lines.length > text().split("\n").length) props.onWrapped?.();
          }}
          style={style()}
        >
          {text()}
        </Text>
      }
    >
      <View testID={testID} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1"], minWidth: 0 }}>
        <Each of={splitUserMessageInlineSegments(text()).map((segment, index) => ({ segment, index }))} key={({ segment, index }) => `${index}-${JSON.stringify(segment)}`}>
          {(entry) => {
            const { segment, index } = entry();
            const part = (kind: string) => `user-${kind}-${prefix}-${index}`;
            return (
              <View style={{ maxWidth: "100%" }}>
                {segment.kind === "url" ? (
                  <UserMessageUrlLink testID={part("url")} url={segment.url} />
                ) : segment.kind === "img" ? (
                  <UserMessageImageLink testID={part("img-link")} path={segment.path} />
                ) : segment.kind === "session" ? (
                  <SessionLinkChip testID={part("session-chip")} href={segment.href} label={segment.label} />
                ) : segment.kind === "project" ? (
                  <ProjectLinkChip testID={part("project-chip")} href={segment.href} label={segment.label} />
                ) : segment.kind === "settings" ? (
                  <SettingsLinkChip testID={part("settings-chip")} href={segment.href} label={segment.label} />
                ) : (
                  <Text style={style()}>{segment.text}</Text>
                )}
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );

  return (
    <If when={segments().some((segment) => segment.kind === "quote")} else={plain(() => props.text(), props.prefix, props.testID)}>
      <View style={{ gap: SPACE["1.5"], minWidth: 0 }}>
        <Each of={segments().map((segment, index) => ({ segment, index }))} key={({ segment, index }) => `${index}-${segment.kind}`}>
          {(entry) => {
            const textOf = () => {
              const { segment } = entry();
              return segment.kind === "text" ? segment.text : "";
            };
            const quoteOf = () => {
              const { segment } = entry();
              return segment.kind === "quote" ? segment.quote : { text: "" };
            };
            return (
              <If when={entry().segment.kind === "quote"} else={plain(textOf, `${props.prefix}-q${entry().index}`)}>
                <View style={{ alignSelf: "flex-start", maxWidth: "100%" }}>
                  <QuoteChip quote={quoteOf()} />
                </View>
              </If>
            );
          }}
        </Each>
      </View>
    </If>
  );
}
