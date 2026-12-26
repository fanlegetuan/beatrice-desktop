/**
 * [INPUT]:  What was said to the AI that drafts a digital employee, and whether it is answering.
 * [OUTPUT]: The column at the left of the page for a new employee: drafts not finished yet and examples while nothing was said,
 *           then the talk. While it answers the button stops it; what was said comes back when it was stopped or failed.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/DraftChat.tsx`, `DraftExamples.tsx`, `UnfinishedDrafts.tsx`.
 */
import { Scroll, Text, View, effect, linkedSignal, signal, untracked, type JSX, type ScrollRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { tr, trCount, trVars } from "../../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { useSharedClock } from "../../../utils/sharedClock";
import type { EmployeeDraftSessionSummary } from "../../../transport/teamP2/employeesProjectsApi";
import { Hint, PillButton, paint } from "../../settings/SettingsKit";
import { shortTime } from "./runModel";

export interface DraftLine {
  role: "user" | "assistant";
  text: string;
}

const EXAMPLES = ["review", "research", "assistant"] as const;

function Choice(props: { testID: string; onPress: () => void; children?: JSX.Element }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ borderColor: paint.tertiary() }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        paddingHorizontal: SPACE["3"],
        paddingVertical: SPACE["2.5"],
        borderRadius: 10,
        borderWidth: 1,
        borderColor: paint.cardBorder(),
        backgroundColor: paint.card(),
      }}
    >
      {props.children}
    </Button>
  );
}

function Said(props: { text: string }): JSX.Element {
  return (
    <View style={{ alignSelf: "flex-end", maxWidth: "85%", paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.card() }}>
      <Hint size={FONT["13"]} text={props.text} color={paint.primary()} />
    </View>
  );
}

export function DraftChat(props: {
  lines: readonly DraftLine[];
  sending: boolean;
  /** What is being answered; it is not in `lines` yet. */
  pending: string;
  problem: string | null;
  unfinished: readonly EmployeeDraftSessionSummary[];
  onResume: (id: string) => void;
  /** `false` when it failed or was stopped: the words go back into the field. */
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
  /** There is a talk that can be given up. */
  talking: boolean;
  onDiscard: () => void;
}): JSX.Element {
  const text = signal("");
  const listed = signal(false);
  const sendingStartedAt = linkedSignal(() => {
    void props.sending;
    return Date.now();
  });
  const now = useSharedClock(1000, () => props.sending);
  const seconds = () => (props.sending ? Math.max(0, Math.floor((now() - sendingStartedAt()) / 1000)) : 0);
  let list: ScrollRef | null = null;
  effect(() => {
    void props.lines.length;
    void props.sending;
    const timer = setTimeout(() => list?.scrollToEnd({ animated: false }), 30);
    return () => clearTimeout(timer);
  });
  const only = () => (props.unfinished.length === 1 ? props.unfinished[0]! : null);

  async function send(example?: string): Promise<void> {
    const words = (example ?? text()).trim();
    if (!words || props.sending) return;
    if (example === undefined) text.set("");
    // Something new may have been typed meanwhile.
    if (!(await props.onSend(words)) && !untracked(text)) text.set(words);
  }

  return (
    <View
      testID="team-emp-ai-draft-pane"
      accessibilityLabel={tr("teamEmployees.create.chat.title")}
      style={{ width: 380, flexShrink: 0, minHeight: 0, borderRightWidth: 1, borderColor: paint.cardBorder(), backgroundColor: themeColor("surface-hover", activeTheme().tokens.surfaceCard) }}
    >
      <View style={{ height: 48, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], borderBottomWidth: 1, borderColor: paint.cardBorder() }}>
        <Icon name="sparkles" size={15} color={paint.secondary()} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: paint.title(), numberOfLines: 1 }}>
          {tr(props.lines.length > 0 ? "teamEmployees.create.chat.title" : "teamEmployees.create.ai")}
        </Text>
        <If when={props.talking}>
          <PillButton testID="team-emp-ai-discard" size="xs" tone="quiet" icon="trash-2" label={tr("teamEmployees.create.chat.discard")} disabled={props.sending} onPress={props.onDiscard} />
        </If>
      </View>
      <Scroll
        ref={(node) => {
          list = node;
        }}
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{ flexGrow: 1, gap: SPACE["3.5"], padding: SPACE["4"], justifyContent: props.lines.length === 0 && !props.sending ? "center" : "flex-start" }}
      >
        <Each of={props.lines} key="index">
          {(line) => (
            <If
              when={line().role === "assistant"}
              else={<Said text={line().text} />}
            >
              <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                <View style={{ width: 22, height: 22, flexShrink: 0, borderRadius: RADIUS.md, backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
                  <Icon name="sparkles" size={12} color={paint.secondary()} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Hint size={FONT["13"]} text={line().text} color={paint.primary()} />
                </View>
              </View>
            </If>
          )}
        </Each>
        <If when={props.lines.length === 0 && !props.sending}>
          <View style={{ gap: SPACE["4"] }}>
            <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
              <Icon name="sparkles" size={18} color={paint.secondary()} />
            </View>
            <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: paint.primary() }}>{tr("teamEmployees.create.chat.emptyTitle")}</Text>
            <If when={props.unfinished.length > 0}>
              <View style={{ gap: 6 }}>
                <Choice testID="team-emp-ai-unfinished" onPress={() => (only() ? props.onResume(only()!.id) : listed.set(!listed()))}>
                  <Icon name="message-square" size={15} color={paint.secondary()} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Hint size={FONT["13"]} text={trCount("teamEmployees.create.drafts.banner", props.unfinished.length)} color={paint.primary()} />
                  </View>
                  <Icon name={listed() && !only() ? "chevron-down" : "chevron-right"} size={14} color={paint.secondary()} />
                </Choice>
                <If when={listed() && !only()}>
                  <Each of={props.unfinished} key={(draft) => draft.id}>
                    {(draft) => (
                      <Choice testID={`team-emp-ai-draft-${draft().id}`} onPress={() => props.onResume(draft().id)}>
                        <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                            <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                              {draft().name || tr("teamEmployees.create.drafts.untitled")}
                            </Text>
                            <Hint text={shortTime(draft().updated_at)} />
                          </View>
                          <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: paint.secondary(), numberOfLines: 2, textOverflow: "ellipsis" }}>{draft().last_message}</Text>
                        </View>
                      </Choice>
                    )}
                  </Each>
                </If>
              </View>
            </If>
            <View accessibilityLabel={tr("teamEmployees.create.examples.title")} style={{ gap: 6 }}>
              <Each of={EXAMPLES} key={(key) => key}>
                {(key, index) => (
                  <Choice testID={`team-emp-ai-example-${index()}`} onPress={() => void send(tr(`teamEmployees.create.examples.${key()}`))}>
                    <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{tr(`teamEmployees.create.examples.${key()}`)}</Text>
                    <Icon name="corner-down-left" size={13} color={paint.tertiary()} />
                  </Choice>
                )}
              </Each>
            </View>
          </View>
        </If>
        <If when={props.sending}>
          <Said text={props.pending} />
          <View style={{ paddingLeft: 30 }}>
            <Hint text={`${tr("teamEmployees.create.chat.thinking")}${seconds() > 0 ? ` ${trVars("teamEmployees.create.elapsed", { seconds: seconds() })}` : ""}`} />
          </View>
        </If>
      </Scroll>
      <View style={{ flexShrink: 0, gap: 6, paddingHorizontal: SPACE["3"], paddingBottom: SPACE["3"] }}>
        <If when={props.problem}>{(why) => <Hint testID="team-emp-ai-error" text={why()} color={paint.error()} />}</If>
        <View style={{ gap: 6, paddingLeft: SPACE["3"], paddingRight: SPACE["2.5"], paddingVertical: SPACE["2.5"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.card() }}>
          <Input
            autoCorrect={false}
            testID="team-emp-ai-draft-input"
            multiline
            submitBehavior="submit"
            maxLength={2000}
            accessibilityLabel={tr("teamEmployees.create.chat.input")}
            value={text()}
            placeholder={tr(props.lines.length > 0 ? "teamEmployees.create.chat.placeholder" : "teamEmployees.create.aiPlaceholder")}
            onChange={({ value }) => text.set(value)}
            onSubmit={() => void send()}
            style={{
              minHeight: 62,
              maxHeight: 180,
              padding: 0,
              borderWidth: 0,
              backgroundColor: "transparent",
              fontSize: FONT["13"],
              lineHeight: 20,
              color: paint.primary(),
              placeholderColor: paint.tertiary(),
            }}
          />
          <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
            <Button
              testID={props.sending ? "team-emp-ai-draft-stop" : "team-emp-ai-draft-send"}
              accessibilityLabel={tr(props.sending ? "teamEmployees.create.stop" : "teamEmployees.create.chat.send")}
              disabled={!props.sending && !text().trim()}
              onPress={() => (props.sending ? props.onStop() : void send())}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                width: 28,
                height: 28,
                borderRadius: RADIUS.full,
                borderWidth: props.sending ? 1 : 0,
                borderColor: paint.border(),
                backgroundColor: props.sending ? paint.elevated() : themeColor("accent-cta-bg-pure", activeTheme().tokens.accentBg),
                opacity: !props.sending && !text().trim() ? 0.5 : 1,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon
                name={props.sending ? "square" : "arrow-up"}
                size={props.sending ? 12 : 15}
                color={props.sending ? paint.primary() : themeColor("accent-pure-cta-fg", activeTheme().tokens.accentFg)}
              />
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
}
