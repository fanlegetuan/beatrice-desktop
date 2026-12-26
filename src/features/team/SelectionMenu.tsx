/**
 * [INPUT]:  An editor for comments and what is selected in it.
 * [OUTPUT]: `createSelectionMenu`: the tools over the selection: headings, marks, a link (also Ctrl+K), lists, quote; a sub-issue made of the
 *           selected text, which its number then stands for; and a remark on it. It comes once the selection rests, and goes with the focus.
 * [POS]:    `src/features/team/`, the `bubbleMenu` of `CommentEditorView`. Upstream: `comments/RichBubbleMenu.tsx`.
 */
import { Text, View, cleanup, effect, keymap, platform, signal, type InputRef, type JSX } from "nsh";
import { Button, Input, extendMarkRange, setLink, setTextSelection, toggleList, toggleMark, toggleNode, toggleWrap, unsetLink, type RichCommand } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import type { RichCommentEditor } from "./commentEditors";
import { KEPT_INLINE, referenceTo } from "./keptPieces";

export interface SelectionTools {
  /** Makes a sub-issue of this name; throws if it cannot. */
  subIssue?: (title: string) => Promise<{ id: string; identifier: string }>;
  /** `run` gets the selected text. */
  remark?: { label: string; run: (quote: string) => void };
}

/** While the mouse still draws the selection there is none. */
const REST_MS = 200;
/** A press on a tool may take the focus first. */
const LINGER_MS = 300;

/** One line of the selected text. */
export const subIssueTitle = (selected: string): string => selected.replace(/[\s￼]+/g, " ").trim().slice(0, 200);

const keys = (key: string, shift = false): string => (platform.os === "macos" ? `⌘${shift ? "⇧" : ""}${key}` : `Ctrl+${shift ? "Shift+" : ""}${key}`);

export function createSelectionMenu({ rich }: RichCommentEditor, tools: () => SelectionTools) {
  const range = signal<{ from: number; to: number } | null>(null);
  /** Counts what may change which tools are on. */
  const turn = signal(0);
  const here = signal(false);
  const linking = signal(false);
  const making = signal(false);
  const href = signal("");
  let resting: ReturnType<typeof setTimeout> | null = null;
  let leaving: ReturnType<typeof setTimeout> | null = null;
  const stop = (timer: ReturnType<typeof setTimeout> | null): null => (timer !== null && clearTimeout(timer), null);

  function look(): void {
    const { type, anchor, head } = rich.selection;
    resting = stop(resting);
    turn.update((n) => n + 1);
    if (type !== "text" || anchor === undefined || head === undefined || anchor === head || rich.isActive("codeBlock")) {
      range.set(null);
      linking.set(false);
      return;
    }
    const next = { from: Math.min(anchor, head), to: Math.max(anchor, head) };
    if (range()) range.set(next);
    else resting = setTimeout(() => range.set(next), REST_MS);
  }
  const off = [rich.on("selectionUpdate", look), rich.on("update", look)];
  cleanup(() => {
    off.forEach((end) => end());
    stop(resting);
    stop(leaving);
  });

  function link(): void {
    href.set(String((rich.getAttributes("link") as { href?: unknown }).href ?? ""));
    linking.set(true);
  }
  function endLink(): void {
    linking.set(false);
    rich.focus();
  }
  const isLink = (): boolean => (turn(), rich.isActive("link"));
  /** The whole link the selection is in. */
  const wholeLink = (): void => void (rich.isActive("link") && rich.run(extendMarkRange("link")));
  function apply(): void {
    const address = href().trim();
    wholeLink();
    rich.run(address ? setLink({ href: /^[a-z][\w+.-]*:/i.test(address) ? address : `https://${address}` }) : unsetLink());
    endLink();
  }
  effect(() => {
    if (!here() || !range()) return;
    return keymap.bind("mod+k", link, { when: "always", overFocused: true });
  });
  effect(() => {
    if (!linking()) return;
    return keymap.bind("escape", endLink, { when: "always", overFocused: true });
  });

  async function makeSubIssue(): Promise<void> {
    const make = tools().subIssue;
    const place = range();
    if (!make || !place || making()) return;
    const selected = rich.textBetween(place.from, place.to, " ");
    const title = subIssueTitle(selected);
    if (!title) return;
    making.set(true);
    try {
      const { id, identifier } = await make(title);
      showToast({ title: trVars("teamIssues.editor.subIssueCreated", { identifier }), tone: "success" });
      // Not over something that was written there meanwhile.
      if (placed(place) !== selected) return;
      rich.run(setTextSelection(place.from, place.to));
      rich.insertContent([{ type: KEPT_INLINE, attrs: { raw: referenceTo(identifier, `mention://issue/${id}`) } }, { type: "text", text: " " }], "json");
      rich.focus();
    } catch (err) {
      showToast({ title: messageOf(err) || tr("teamIssues.editor.subIssueFailed"), tone: "error" });
    } finally {
      making.set(false);
    }
  }
  const placed = ({ from, to }: { from: number; to: number }): string | null => {
    try {
      return rich.textBetween(from, to, " ");
    } catch {
      // The text is shorter by now, or gone with its view.
      return null;
    }
  };

  const run = (command: RichCommand) => (): void => {
    rich.run(command);
    rich.focus();
  };
  const tool = (key: string, icon: IconName, onPress: () => void, on: () => boolean = () => false, shortcut = ""): JSX.Element => {
    const label = tr(`teamIssues.editor.${key}`);
    return (
      <Button
        testID={`team-selection-${key}`}
        accessibilityLabel={label}
        accessibilityState={{ selected: on() }}
        focusable={false}
        tooltip={beatriceTooltip(label, shortcut || undefined, "top")}
        onPress={onPress}
        hoverStyle={{ backgroundColor: paint.hover() }}
        style={{ width: 28, height: 28, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", backgroundColor: on() ? paint.hover() : "transparent" }}
      >
        <Icon name={icon} size={16} color={on() ? paint.primary() : paint.secondary()} />
      </Button>
    );
  };
  const active = (name: string, attrs?: Record<string, unknown>) => (): boolean => (turn(), rich.isActive(name, attrs));
  const line = (): JSX.Element => <View style={{ width: 1, height: 16, marginHorizontal: 2, backgroundColor: paint.border() }} />;

  const linkBar = (): JSX.Element => (
    <>
      <Input
        autoCorrect={false}
        testID="team-selection-url"
        accessibilityLabel={tr("teamIssues.editor.url")}
        placeholder="https://"
        value={href()}
        ref={(node: InputRef) => void setTimeout(() => node?.focus(), 0)}
        onChange={({ value }) => href.set(value)}
        onSubmit={apply}
        onBlur={() => void setTimeout(() => linking.set(false), LINGER_MS)}
        style={{ width: 256, height: 28, paddingHorizontal: SPACE["2"], borderWidth: 0, backgroundColor: "transparent", fontSize: FONT.sm, color: paint.primary(), placeholderColor: paint.tertiary() }}
      />
      {tool("linkApply", "check", apply)}
      <If when={isLink()}>
        {tool("linkRemove", "unlink", () => {
          wholeLink();
          rich.run(unsetLink());
          endLink();
        })}
      </If>
      {tool("linkClose", "x", endLink)}
    </>
  );

  const bar = (): JSX.Element => (
    <>
      {([1, 2, 3] as const).map((level) => tool(`heading${level}`, `heading-${level}`, run(toggleNode("heading", "paragraph", { level })), active("heading", { level })))}
      {line()}
      {tool("bold", "bold", run(toggleMark("bold")), active("bold"), keys("B"))}
      {tool("italic", "italic", run(toggleMark("italic")), active("italic"), keys("I"))}
      {tool("strike", "strikethrough", run(toggleMark("strike")), active("strike"), keys("S", true))}
      {tool("code", "code", run(toggleMark("code")), active("code"), keys("E"))}
      {tool("highlight", "highlighter", run(toggleMark("highlight")), active("highlight"), keys("H", true))}
      {tool("link", "link-2", link, isLink, keys("K"))}
      {line()}
      {tool("bulletList", "list", run(toggleList("bulletList", "listItem")), active("bulletList"))}
      {tool("orderedList", "list-ordered", run(toggleList("orderedList", "listItem")), active("orderedList"))}
      {tool("taskList", "list-todo", run(toggleList("taskList", "taskItem")), active("taskList"))}
      {tool("quote", "quote", run(toggleWrap("blockquote")), active("blockquote"))}
      <If when={tools().subIssue}>
        <>
          {line()}
          <If when={making()} else={tool("subIssue", "file-plus", () => void makeSubIssue())}>
            <View style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
              <Spinner size={16} color={paint.secondary()} />
            </View>
          </If>
        </>
      </If>
      <If when={tools().remark}>
        {(remark) => (
          <Button
            testID="team-selection-remark"
            focusable={false}
            onPress={() => {
              const place = range();
              if (place) remark().run(rich.textBetween(place.from, place.to, "\n").replace(/￼/g, "").trim());
            }}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ height: 28, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.sm }}
          >
            <Icon name="message-square-plus" size={14} color={paint.secondary()} />
            <Text style={{ fontSize: FONT.xs, color: paint.primary() }}>{remark().label}</Text>
          </Button>
        )}
      </If>
    </>
  );

  return {
    focus(on: boolean): void {
      leaving = stop(leaving);
      if (on) here.set(true);
      else leaving = setTimeout(() => here.set(false), LINGER_MS);
    },
    open: (): boolean => range() !== null && (here() || linking() || making()),
    menu: (): JSX.Element => (
      <View testID="team-selection-menu" style={{ maxWidth: 520, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 2, padding: SPACE["1"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), boxShadow: themeShadow("menu") }}>
        <If when={linking()} else={bar()}>{linkBar()}</If>
      </View>
    ),
  };
}
