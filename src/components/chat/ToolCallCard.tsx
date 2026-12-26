/**
 * [INPUT]:  One tool call, or one of the steps Codex found in a command.
 * [OUTPUT]: Its row: whether it still runs, what it does in words, the file as a chip, the lines it changed. A press opens
 *           the file or the changes, or unfolds what went in and what came out.
 * [POS]:    `src/features/solo/`, inside `WorkGroupBlock.tsx`. Upstream: `AgentActionRow.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../Icon";
import { Spinner } from "../Spinner";
import { beatriceTooltip } from "../ui";
import { classifyFileTypeIcon } from "./chatCardsModel";
import { changedLines, describeCall, diffFilesOf, inputText, resultText, rowText } from "./toolCallModel";
import { ToolImages } from "./ToolImages";
import type { ToolHost } from "./toolHost";
import type { CommandIntent } from "./toolUse/commandIntent";
import { tr } from "../../i18n";
import { openChatFile, popupChatFileMenu, showInSidebar } from "../../state/app/chatFiles";
import { openToolPayloadLightbox } from "../../state/lightboxStore";
import { isBlockOpen, toggleBlock } from "../../state/openBlockStore";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { FONT, FONT_CODE, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloToolCall } from "../../transport/types";

/** Much more is slow to lay out and nobody reads it here. */
const SHOWN_CHARS = 20_000;
const shown = (text: string): string => (text.length > SHOWN_CHARS ? `${text.slice(0, SHOWN_CHARS)}…` : text);

export function ToolCallCard(props: { toolCall: SoloToolCall; blockKey: string; intent?: CommandIntent; running?: boolean; /** The work was done elsewhere than in the open task. */ host?: ToolHost }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const muted = () => themeColor("msg-tool-card-chevron", tokens().textSecondary);
  const call = () => props.toolCall;
  const row = () => rowText(call(), props.intent);
  const stats = () => changedLines(call());
  /** The path of the file read elsewhere, if it can be shown. */
  const copy = (): string | null => {
    const { file } = row();
    return file && props.host?.canOpen(call(), file) ? file : null;
  };
  /** Reading and editing open something; the rest unfolds. */
  const opens = () => {
    const { kind } = describeCall(call()).descriptor;
    return props.host ? diffFilesOf(call()) !== null || Boolean(copy()) : kind === "file" || kind === "fileChange";
  };
  const open = () => isBlockOpen(props.blockKey);
  const input = () => inputText(call());
  const output = () => resultText(call());

  function activate(): void {
    const { descriptor } = describeCall(call());
    const files = diffFilesOf(call());
    if (files) openToolPayloadLightbox({ payload: { kind: "diff", files }, ...(props.host ? {} : { onRevealFile: (path: string) => void showInSidebar(path) }) });
    else if (copy()) props.host?.open(call(), copy()!);
    else if (!props.host && descriptor.kind === "file" && descriptor.action === "read") void openChatFile(descriptor.filePath);
    else toggleBlock(props.blockKey);
  }

  const label = (text: string, strong: boolean): JSX.Element => (
    <Text style={{ flexShrink: strong ? 1 : 0, minWidth: 0, fontSize: FONT.sm, color: muted(), numberOfLines: 1, textOverflow: "ellipsis", ...(strong ? { fontWeight: "500" as const } : {}) }}>{text}</Text>
  );
  const code = (text: string, color: () => string): JSX.Element => (
    <Text style={{ fontFamily: resolvedCodeFontFamily(), fontSize: FONT["13"], lineHeight: 18, color: color() }}>{text}</Text>
  );

  return (
    <View testID={`tool-card-${call().id}`} style={{ minWidth: 0 }}>
      <Button
        testID={`tool-toggle-${call().id}`}
        accessibilityLabel={[row().verb, row().text].filter(Boolean).join(" ")}
        tooltip={row().file ? beatriceTooltip(row().file!) : undefined}
        onPress={activate}
        onContextMenu={(event) => {
          const { file } = row();
          if (file && !props.host) popupChatFileMenu(file, event.pagePosition);
        }}
        hoverStyle={{ backgroundColor: themeColor("msg-code-inline-bg", tokens().surfaceHover) }}
        style={{ width: "100%", minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.lg }}
      >
        <View style={{ width: 16, height: 18, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <If when={!props.running} else={<Spinner size={13} color={muted()} testID={`tool-running-${call().id}`} />}>
            <Icon name="check" size={13} color={muted()} />
          </If>
        </View>
        <If when={row().verb}>{(verb) => label(verb(), false)}</If>
        <If when={row().file} else={<If when={row().text}>{(text) => label(text(), true)}</If>}>
          {(file) => (
            <View
              style={{
                flexShrink: 1,
                minWidth: 0,
                flexDirection: "row",
                alignItems: "center",
                gap: 3,
                paddingHorizontal: 5,
                paddingVertical: 0.5,
                borderRadius: RADIUS.sm,
                borderWidth: 1,
                borderColor: themeColor("chat-input-chip-border", tokens().borderSubtle),
                backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
              }}
            >
              <Icon name={classifyFileTypeIcon(file())} size={12} color={themeColor("chat-input-chip-icon", tokens().textTertiary)} />
              <Text style={{ flexShrink: 1, minWidth: 0, fontFamily: resolvedCodeFontFamily(), fontSize: FONT["13"], lineHeight: 18, color: themeColor("chat-input-chip-text", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                {row().text ?? ""}
              </Text>
            </View>
          )}
        </If>
        <View style={{ flex: 1 }} />
        <If when={stats()}>
          {(lines) => (
            <View style={{ flexDirection: "row", gap: 4, flexShrink: 0 }}>
              <Text style={{ fontFamily: FONT_CODE, fontSize: FONT["13"], fontWeight: "500", color: themeColor("diff-add-fg", tokens().success) }}>{`+${lines().add}`}</Text>
              <Text style={{ fontFamily: FONT_CODE, fontSize: FONT["13"], fontWeight: "500", color: themeColor("diff-del-fg", tokens().destructive) }}>{`-${lines().del}`}</Text>
            </View>
          )}
        </If>
        <View style={{ width: 18, height: 18, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <Icon name={open() && !opens() ? "chevron-down" : "chevron-right"} size={13} color={muted()} />
        </View>
      </Button>

      <If when={open() ? null : row().rawCommand}>
        {(command) => (
          <Text style={{ paddingLeft: 30, paddingRight: 8, paddingBottom: 3, fontFamily: resolvedCodeFontFamily(), fontSize: FONT.xs, lineHeight: 18, color: muted(), numberOfLines: 1, textOverflow: "ellipsis" }}>
            {command().replace(/\s*\n\s*/g, " ")}
          </Text>
        )}
      </If>

      <ToolImages call={call()} delivered={false} host={props.host} indent={30} />

      <If when={open()}>
        <View
          testID={`tool-inline-${call().id}`}
          selectable
          style={{
            marginHorizontal: 8,
            marginVertical: 4,
            paddingHorizontal: 10,
            paddingVertical: 8,
            gap: SPACE["2"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("msg-user-border", tokens().borderSubtle),
            backgroundColor: themeColor("msg-user-bg", tokens().surfaceElevated),
          }}
        >
          <If when={input()}>{(text) => code(shown(text()), () => themeColor("text-primary", tokens().textPrimary))}</If>
          <If when={Boolean(input()) && Boolean(output())}>
            <View style={{ height: 1, backgroundColor: muted(), opacity: 0.2 }} />
          </If>
          <If when={output()}>{(text) => code(shown(text()), muted)}</If>
          <If when={!input() && !output()}>
            <Text style={{ fontSize: FONT.xs, color: muted() }}>{tr("chat.agentActionRow.noContent")}</Text>
          </If>
        </View>
      </If>
    </View>
  );
}
