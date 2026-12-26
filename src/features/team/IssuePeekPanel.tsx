/**
 * [INPUT]:  The issue that is previewed (`issuePeekStore.ts`) and those around it in the list below.
 * [OUTPUT]: Its page in a panel over the right side of the list. J and K or the arrows go to the issues before and after, H and L to the columns
 *           beside, Escape closes it; while the pointer reads in the panel the arrows are left to it. `createPeekKeys`: the space bar previews
 *           the issue under the pointer.
 * [POS]:    `src/features/team/`, in `IssueViewBody.tsx`. Upstream: `IssuePeekPanel`, `IssuePeekHost` in `issues/peek.tsx`.
 */
import { Text, View, cleanup, effect, keymap, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { hasPendingConfirm } from "../../components/ui/ConfirmDialog";
import { pushModalEscape } from "../../components/ui/modalEscapeRegistry";
import { tr } from "../../i18n";
import { activeIssueId, appMode, hasOpenModal, settingsOpen } from "../../state/appStore";
import { PEEK_WIDTH, closePeek, isPeeking, openPeekedPage, peekIssue, peekPlace, pointedIssueId, type PeekPlace } from "../../state/issuePeekStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import { paint } from "../settings/SettingsKit";
import { commentBoxFocused } from "./IssueCommentComposer";
import { IssueDetailPane } from "./IssueDetailPane";

const LETTERS: Record<string, "previous" | "next" | "left" | "right"> = { k: "previous", j: "next", h: "left", l: "right" };
const ARROWS: typeof LETTERS = { up: "previous", down: "next", left: "left", right: "right" };

const free = (): boolean => appMode() === "team" && !settingsOpen() && !hasOpenModal() && !hasPendingConfirm();

/** For the page the list is on: lasts as long as it does. */
export function createPeekKeys(): void {
  // The pointer does not tell that it left a row that went.
  cleanup(() => pointedIssueId.set(""));
  effect(() => {
    const pointed = pointedIssueId();
    if (!pointed) return;
    const toggle = (): void => {
      if (!free()) return;
      if (isPeeking() && activeIssueId() === pointed) closePeek();
      else peekIssue(pointed);
    };
    return keymap.bind("space", toggle, { when: "notEditing", overFocused: "pointer" });
  });
}

export function IssuePeekPanel(): JSX.Element {
  const reading = signal(false);
  const go = (way: keyof Pick<PeekPlace, "previous" | "next" | "left" | "right">): void => {
    const issueId = free() ? peekPlace()?.[way] : null;
    if (issueId) peekIssue(issueId);
  };
  const bind = (keys: typeof LETTERS): (() => void) => keymap.bind(Object.fromEntries(Object.entries(keys).map(([key, way]) => [key, () => go(way)])), { when: "notEditing" });
  effect(() => bind(LETTERS));
  effect(() => {
    if (!reading()) return bind(ARROWS);
  });
  effect(() =>
    pushModalEscape("team-issue-peek", () => {
      if (commentBoxFocused()) return false;
      closePeek();
      return true;
    }),
  );
  const tool = (testID: string, label: string, key: string | undefined, icon: IconName, disabled: () => boolean, onPress: () => void): JSX.Element => (
    <Button testID={testID} accessibilityLabel={label} tooltip={beatriceTooltip(label, key)} disabled={disabled()} onPress={onPress} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", opacity: disabled() ? 0.4 : 1 }}>
      <Icon name={icon} size={16} color={paint.secondary()} />
    </Button>
  );
  const never = () => false;
  return (
    <View
      testID="team-issue-peek-drawer"
      accessibilityLabel={tr("teamIssues.peek.panel")}
      onMouseEnter={() => reading.set(true)}
      onMouseLeave={() => reading.set(false)}
      style={{ position: "absolute", top: SPACE["2"], right: SPACE["2"], bottom: SPACE["2"], width: PEEK_WIDTH, maxWidth: "98%", zIndex: 30, overflow: "hidden", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border(), backgroundColor: themeColor("surface", paint.elevated()), boxShadow: themeShadow("menu") }}
    >
      <IssueDetailPane
        peek={{
          leading: () => (
            <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center" }}>
              {tool("team-issue-peek-previous", tr("teamIssues.peek.previous"), "K", "chevron-up", () => !peekPlace()?.previous, () => go("previous"))}
              {tool("team-issue-peek-next", tr("teamIssues.peek.next"), "J", "chevron-down", () => !peekPlace()?.next, () => go("next"))}
              <If when={peekPlace()}>{(place) => <Text style={{ marginHorizontal: SPACE["1"], fontSize: FONT.xs, color: paint.tertiary() }}>{`${place().at} / ${place().of}`}</Text>}</If>
            </View>
          ),
          trailing: () => (
            <>
              {tool("team-issue-peek-expand-btn", tr("teamIssues.peek.openFullPage"), undefined, "maximize-2", never, openPeekedPage)}
              {tool("team-issue-peek-close-btn", tr("teamIssues.peek.close"), "Esc", "x", never, closePeek)}
            </>
          ),
        }}
      />
    </View>
  );
}
