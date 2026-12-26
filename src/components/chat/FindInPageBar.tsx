import { effect, Text, View, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../Icon";
import { beatriceTooltip } from "../ui";
import { tr } from "../../i18n";
import { HostWindow } from "../../state/frontWindow";
import {
  closeFindBar,
  findBarFocusNonce,
  findCaseSensitive,
  findMatchIndex,
  findQuery,
  findSessionMatches,
  isFindBarIn,
  getMessageSearchableText,
  pendingFindTargetMessageId,
  resolvePendingFindTarget,
  setFindQuery,
  stepFindMatch,
  toggleFindCaseSensitive,
} from "../../state/findInPageStore";
import { activeTheme } from "../../theme/themeStore";
import type { SoloMessage } from "../../transport/types";

/** Above a conversation: what is looked for in it, and the way from one place to the next. */
export function FindInPageBar(props: { messages: () => readonly SoloMessage[] }) {
  const tokens = () => activeTheme().tokens;
  const window = HostWindow();
  const isOpen = () => isFindBarIn(window);
  let inputRef: ViewRef | null = null;
  let lastFocusNonce = findBarFocusNonce();
  effect(() => {
    const open = isOpen();
    const n = findBarFocusNonce();
    if (!open) {
      lastFocusNonce = n;
      return;
    }
    if (n !== lastFocusNonce || open) {
      lastFocusNonce = n;
      setTimeout(() => {
        try {
          inputRef?.focus();
        } catch {
          // Headless / unfocused environment
        }
      }, 0);
    }
  });
  const searchableMessages = () =>
    props.messages().map((m) => ({ id: m.id, text: getMessageSearchableText(m) }));

  effect(() => {
    if (!isOpen() || !pendingFindTargetMessageId()) return;
    resolvePendingFindTarget(searchableMessages());
  });

  const matches = () =>
    findSessionMatches(
      searchableMessages(),
      findQuery(),
      findCaseSensitive(),
    );

  const countText = () => {
    const q = findQuery();
    const list = matches();
    if (!q) return "";
    if (list.length === 0) return tr("find.noMatches");
    const active = Math.min(findMatchIndex() + 1, list.length);
    return `${active} / ${list.length}`;
  };

  return (
    <If when={isOpen()}>
      <View
        testID="solo-find-bar"
        style={{
          marginHorizontal: 24,
          marginTop: 10,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: tokens().borderDefault,
          backgroundColor: tokens().surfaceElevated,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <Icon name="search" size={13} color={tokens().textTertiary} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Input
            autoCorrect={false}
            ref={(el) => {
              inputRef = el;
            }}
            testID="find-in-page-input"
            autoFocus
            value={findQuery()}
            placeholder={tr("find.placeholder")}
            onChange={({ value }) => setFindQuery(value)}
            onSubmit={() => stepFindMatch(1, matches().length)}
            style={{
              backgroundColor: "transparent",
              borderWidth: 0,
              paddingVertical: 2,
              fontSize: 13,
              color: tokens().textPrimary,
              placeholderColor: tokens().textTertiary,
              caretColor: tokens().accentBg,
            }}
          />
        </View>

        <If when={Boolean(findQuery())}>
          <Text
            testID="find-in-page-count"
            style={{ fontSize: 12, color: matches().length === 0 ? tokens().warning : tokens().textSecondary }}
          >
            {countText()}
          </Text>
        </If>

        <Button
          testID="find-case-btn"
          tooltip={beatriceTooltip(tr("find.caseSensitive"))}
          onPress={() => toggleFindCaseSensitive()}
          hoverStyle={{ backgroundColor: tokens().surfaceHover }}
          style={{
            height: 24,
            paddingHorizontal: 6,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: findCaseSensitive() ? tokens().accentBg : tokens().borderSubtle,
            backgroundColor: findCaseSensitive() ? tokens().sidebarItemActive : "transparent",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: findCaseSensitive() ? tokens().accentBg : tokens().textSecondary,
            }}
          >
            Aa
          </Text>
        </Button>

        <Button
          testID="find-prev-btn"
          tooltip={beatriceTooltip(tr("find.prev"))}
          onPress={() => stepFindMatch(-1, matches().length)}
          disabled={matches().length === 0}
          hoverStyle={{ backgroundColor: tokens().surfaceHover }}
          style={{
            width: 24,
            height: 24,
            borderRadius: 6,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="chevron-up" size={13} color={tokens().textSecondary} />
        </Button>

        <Button
          testID="find-next-btn"
          tooltip={beatriceTooltip(tr("find.next"))}
          onPress={() => stepFindMatch(1, matches().length)}
          disabled={matches().length === 0}
          hoverStyle={{ backgroundColor: tokens().surfaceHover }}
          style={{
            width: 24,
            height: 24,
            borderRadius: 6,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="chevron-down" size={13} color={tokens().textSecondary} />
        </Button>

        <Button
          testID="find-close-btn"
          tooltip={beatriceTooltip(tr("find.close"))}
          onPress={() => closeFindBar()}
          hoverStyle={{ backgroundColor: tokens().surfaceHover }}
          style={{
            width: 24,
            height: 24,
            borderRadius: 6,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="x" size={13} color={tokens().textTertiary} />
        </Button>
      </View>
    </If>
  );
}
