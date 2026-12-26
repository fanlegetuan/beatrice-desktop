/**
 * [INPUT]:  The button it hangs on.
 * [OUTPUT]: Eight emoji that are used often; behind "more" all of them in groups, to be searched.
 * [POS]:    `src/features/team/`, for comments. Upstream: `EmojiPicker` in `issues/detail/Reactions.tsx`.
 */
import { Scroll, Text, View, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { AppPopover } from "../../components/ui";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";
import { EMOJI_BY_GROUP, searchEmoji, type EmojiEntry } from "./emojiData";
import { QUICK_EMOJI } from "./issueDetailModel";

export function EmojiPopover(props: { testID: string; trigger: JSX.Element; /** At the left end of the page it opens to the right. */ align?: "start" | "end"; onPick: (emoji: string) => void }): JSX.Element {
  const open = signal(false);
  const all = signal(false);
  const query = signal("");
  const show = (next: boolean): void => {
    open.set(next);
    if (next) return;
    all.set(false);
    query.set("");
  };
  const cell = (emoji: () => string): JSX.Element => (
    <Button
      testID={`${props.testID}-${emoji()}`}
      accessibilityLabel={emoji()}
      onPress={() => {
        show(false);
        props.onPick(emoji());
      }}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ width: 32, height: 32, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
    >
      <Text style={{ fontSize: FONT.lg }}>{emoji()}</Text>
    </Button>
  );
  const cells = (entries: () => readonly EmojiEntry[]): JSX.Element => (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
      <Each of={entries()} key={(entry) => entry.emoji}>{(entry) => cell(() => entry().emoji)}</Each>
    </View>
  );
  return (
    <AppPopover open={open()} onOpenChange={({ open: next }) => show(next)} placement="bottom" align={props.align ?? "end"} trigger={props.trigger} popupStyle={{ padding: SPACE["1.5"] }}>
      <If
        when={all()}
        else={
          <View>
            <View style={{ flexDirection: "row", gap: 2 }}>
              <Each of={QUICK_EMOJI} key={(emoji) => emoji}>{(emoji) => cell(emoji)}</Each>
            </View>
            <Button testID={`${props.testID}-more`} onPress={() => all.set(true)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ marginTop: SPACE["1"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, alignItems: "center" }}>
              <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamIssues.emoji.more")}</Text>
            </Button>
          </View>
        }
      >
        <View style={{ width: 280, gap: SPACE["1.5"] }}>
          <Input
            autoCorrect={false}
            autoFocus
            value={query()}
            placeholder={tr("teamIssues.emoji.search")}
            onChange={({ value }) => query.set(value)}
            style={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), fontSize: FONT.sm, color: paint.primary() }}
          />
          <Scroll style={{ maxHeight: 256 }}>
            <If
              when={query().trim()}
              else={
                <Each of={EMOJI_BY_GROUP} key={(group) => group.id}>
                  {(group) => (
                    <View>
                      <Text style={{ paddingHorizontal: SPACE["1"], paddingVertical: SPACE["1"], fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>{tr(`teamIssues.emoji.group.${group().id}`)}</Text>
                      {cells(() => group().entries)}
                    </View>
                  )}
                </Each>
              }
            >
              <If when={searchEmoji(query()).length > 0} else={<Text style={{ paddingVertical: SPACE["3"], textAlign: "center", fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamIssues.emoji.none")}</Text>}>
                {cells(() => searchEmoji(query()))}
              </If>
            </If>
          </Scroll>
        </View>
      </If>
    </AppPopover>
  );
}
