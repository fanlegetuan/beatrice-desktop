/**
 * [INPUT]:  Messages chosen in `shareSelectionStore`, the chat's column width.
 * [OUTPUT]: The bar that stands in for the composer while messages are being chosen: select all, cancel, save
 *           or copy the picture. Also `ShareMessageCheckbox`, the round box beside each message.
 * [POS]:    `src/components/chat/share/`, for Solo and the team chats. Upstream: `components/chat/{ShareSelectionBar,ShareMessageCheckbox}.tsx`.
 */
import { Clipboard, Text, View, cleanup, effect, keymap, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../Icon";
import { showToast } from "../../ui";
import { pushModalEscape } from "../../ui/modalEscapeRegistry";
import { tr, trVars } from "../../../i18n";
import { reportSilentError } from "../../../state/diagnosticsStore";
import {
  chosenShareMessages,
  exitShareSelection,
  shareMessages,
  shareSelectedIds,
  shareSelectionSession,
  shareVisibleIds,
  toggleShareSelection,
} from "../../../state/shareSelectionStore";
import { thisWindow } from "../../../state/windowState";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { bytesToBase64 } from "../../../utils/base64";
import { saveBytesLocally } from "../../../utils/desktopDownload";

function RoundCheck(props: { checked: boolean; size: number }) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        borderRadius: RADIUS.full,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: props.checked ? 0 : 1,
        borderColor: themeColor("text-tertiary", tokens().textTertiary),
        backgroundColor: props.checked ? themeColor("accent-cta-bg-pure", tokens().accentBg) : "transparent",
      }}
    >
      <If when={props.checked}>
        <Icon name="check" size={props.size - 7} strokeWidth={2.5} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
      </If>
    </View>
  );
}

export function ShareMessageCheckbox(props: { messageId: string }) {
  const checked = () => shareSelectedIds().has(props.messageId);
  return (
    <Button
      testID={`share-check-${props.messageId}`}
      role="checkbox"
      accessibilityLabel={tr("chat.shareImage.checkboxLabel")}
      accessibilityState={{ checked: checked() }}
      onPress={() => toggleShareSelection(props.messageId)}
      style={{ position: "absolute", left: 0, top: 0, width: 32, height: 28, justifyContent: "center" }}
    >
      <RoundCheck checked={checked()} size={20} />
    </Button>
  );
}

function shareFileName(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `beatrice-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.png`;
}

export function ShareSelectionBar(props: { maxWidth: () => number; contentWidth: () => number }) {
  const tokens = () => activeTheme().tokens;
  const busy = signal<"copy" | "save" | null>(null);
  const barWidth = signal(0);
  const compact = () => barWidth() > 0 && barWidth() < 640;
  const count = () => shareSelectedIds().size;
  const allSelected = () => {
    const visible = shareVisibleIds();
    return visible.length > 0 && visible.length === count() && visible.every((id) => shareSelectedIds().has(id));
  };
  /** What was chosen before "select all", to go back to when it is pressed again. */
  let beforeAll: ReadonlySet<string> = new Set();

  function toggleAll(): void {
    if (busy()) return;
    if (allSelected()) {
      shareSelectedIds.set(beforeAll);
    } else {
      beforeAll = shareSelectedIds();
      shareSelectedIds.set(new Set(shareVisibleIds()));
    }
  }

  async function run(kind: "copy" | "save"): Promise<void> {
    const sessionId = shareSelectionSession();
    const chosen = chosenShareMessages(shareMessages()());
    if (busy() || !sessionId || chosen.length === 0) return;
    busy.set(kind);
    // Leaving the task or cancelling while the picture is made means it is no longer wanted.
    const here = thisWindow();
    const wanted = () => here(() => shareSelectionSession() === sessionId);
    let tooLargeErrorClass: (new (...args: never[]) => Error) | null = null;
    try {
      const shareMod = await import("./shareImage");
      tooLargeErrorClass = shareMod.ShareImageTooLargeError;
      const png = await shareMod.buildShareImage(chosen, props.contentWidth());
      if (!wanted()) return;
      if (kind === "copy") {
        await Clipboard.writeImage(`data:image/png;base64,${bytesToBase64(png)}`);
        showToast({ title: tr("chat.shareImage.copied"), tone: "success" });
      } else {
        const saved = await saveBytesLocally(shareFileName(), png, "image/png");
        showToast({ title: trVars("chat.shareImage.savedTo", { path: saved.path }), tone: "success" });
      }
      here(exitShareSelection);
    } catch (err) {
      reportSilentError("chat.shareImage", err);
      if (wanted()) {
        showToast({
          title: tr(tooLargeErrorClass && err instanceof tooLargeErrorClass ? "chat.shareImage.tooLarge" : "chat.shareImage.failed"),
          tone: "error",
        });
      }
    } finally {
      busy.set(null);
    }
  }

  cleanup(
    pushModalEscape("share-selection", () => {
      if (!busy()) exitShareSelection();
      return true;
    }),
  );
  effect(() => keymap.bind("mod+a", toggleAll, { when: "notEditing" }));

  const pillStyle = (primary: boolean, disabled: boolean) => ({
    height: 36,
    paddingHorizontal: SPACE["5"],
    borderRadius: RADIUS.full,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    opacity: disabled ? 0.5 : 1,
    backgroundColor: primary
      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
      : themeColor("surface-chip", tokens().surfaceChip),
  });
  const pillText = (primary: boolean) => ({
    fontSize: FONT["13"],
    fontWeight: WEIGHT.medium,
    color: primary
      ? themeColor("accent-pure-cta-fg", tokens().accentFg)
      : themeColor("text-primary", tokens().textPrimary),
  });
  const idle = () => busy() === null;
  const label = (kind: "copy" | "save") =>
    tr(busy() === kind ? "chat.shareImage.generating" : kind === "copy" ? "chat.shareImage.copy" : "chat.shareImage.download");

  return (
    <View
      testID="share-selection-bar"
      onLayout={({ bounds }) => barWidth.set(bounds.size.width)}
      style={{
        alignSelf: "center",
        width: "100%",
        maxWidth: props.maxWidth(),
        paddingVertical: SPACE["3"],
        borderTopWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        flexDirection: compact() ? "column" : "row",
        alignItems: compact() ? "stretch" : "center",
        gap: SPACE["3"],
      }}
    >
      <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
        <Button
          testID="share-select-all"
          role="checkbox"
          accessibilityState={{ checked: allSelected() }}
          disabled={!idle() || shareVisibleIds().length === 0}
          onPress={toggleAll}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 32,
            flexShrink: 0,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <RoundCheck checked={allSelected()} size={16} />
          <Text style={pillText(false)}>{tr("chat.shareImage.selectAll")}</Text>
        </Button>
        <View style={{ flexShrink: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("chat.shareImage.title")}
          </Text>
          <Text
            testID="share-selected-count"
            style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}
          >
            {trVars("chat.shareImage.subtitle", { count: count() })}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: SPACE["2"], flexShrink: 0 }}>
        <Button
          testID="share-cancel"
          disabled={!idle()}
          onPress={exitShareSelection}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={pillStyle(false, !idle())}
        >
          <Text style={pillText(false)}>{tr("chat.shareImage.cancel")}</Text>
        </Button>
        <Button
          testID="share-save"
          disabled={!idle() || count() === 0}
          onPress={() => void run("save")}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={pillStyle(false, !idle() || count() === 0)}
        >
          <Text style={pillText(false)}>{label("save")}</Text>
        </Button>
        <Button
          testID="share-copy"
          disabled={!idle() || count() === 0}
          onPress={() => void run("copy")}
          hoverStyle={{ opacity: 0.9 }}
          style={pillStyle(true, !idle() || count() === 0)}
        >
          <Text style={pillText(true)}>{label("copy")}</Text>
        </Button>
      </View>
    </View>
  );
}
