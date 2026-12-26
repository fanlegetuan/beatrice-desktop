/**
 * [INPUT]:  Tasks that were cut off when the app was closed last (`state/app/interruptedTasks.ts`).
 * [OUTPUT]: The dialog after the start that lets several of them go on at once. One left alone says so itself when it is opened.
 * [POS]:    `src/features/solo/`, once in the main window (`AppRoot.tsx`). Upstream: `InterruptedTasksResumeDialog.tsx`.
 */
import { Scroll, Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { rowText } from "../../components/chat/toolCallModel";
import { showToast } from "../../components/ui";
import { currentLocale, tr, trCount, trVars } from "../../i18n";
import { sessions, workspaces } from "../../state/appStore";
import { continueTasks, interruptedTasks, leaveInterrupted, type InterruptedTask } from "../../state/app/interruptedTasks";
import { reportSilentError } from "../../state/diagnosticsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme } from "../../theme/themeStore";
import { Checkbox, paint } from "../settings/SettingsKit";
import { TeamDialogShell } from "../team/TeamDialogShell";
import { formatSidebarRelativeTime } from "./chatLayoutModel";

const MOMENT = 60_000;

function about(task: InterruptedTask): string {
  const session = sessions().find((entry) => entry.id === task.sessionId);
  const folder = workspaces().find((entry) => entry.id === session?.workspaceId)?.name;
  const call = task.lastCall ? rowText(task.lastCall) : null;
  const time = formatSidebarRelativeTime(new Date(task.interruptedAt).toISOString(), Date.now(), currentLocale() === "en-US" ? "en" : "zh-CN");
  const when = Date.now() - task.interruptedAt < MOMENT || !time ? tr("chat.interruptedResumeDialog.interruptedJustNow") : trVars("chat.interruptedResumeDialog.interruptedAgo", { time });
  return [folder, call && [call.verb, call.text].filter(Boolean).join(" "), when].filter(Boolean).join(" · ");
}

export function InterruptedTasksDialog(): JSX.Element {
  return (
    <If when={interruptedTasks().length > 0}>
      <Choice />
    </If>
  );
}

function Choice(): JSX.Element {
  const left = signal<ReadonlySet<string>>(new Set());
  const sending = signal(false);
  const chosen = () => interruptedTasks().filter((task) => !left().has(task.sessionId));
  const choose = (task: string, on: boolean): void => {
    const next = new Set(left());
    if (on) next.delete(task);
    else next.add(task);
    left.set(next);
  };
  const failed = (count: number) => showToast({ title: trCount("chat.interruptedResumeDialog.continueFailed", count), tone: "error" });
  const go = async (): Promise<void> => {
    const tasks = chosen();
    if (sending() || tasks.length === 0) return;
    sending.set(true);
    try {
      const count = await continueTasks(tasks);
      if (count > 0) failed(count);
      leaveInterrupted();
    } catch (err) {
      reportSilentError("solo.continueInterrupted", err);
      failed(tasks.length);
    } finally {
      sending.set(false);
    }
  };
  return (
    <TeamDialogShell
      testID="solo-interrupted-tasks"
      escapeId="solo-interrupted-tasks"
      onClose={leaveInterrupted}
      canDismiss={() => !sending()}
      onSubmitShortcut={() => void go()}
      cardStyle={() => ({ width: 460, maxWidth: "94%", maxHeight: "84%", padding: SPACE["5"], gap: SPACE["3"] })}
    >
      <Text style={{ fontSize: FONT["15"], fontWeight: WEIGHT.semibold, color: paint.primary() }}>{tr("chat.interruptedResumeDialog.title")}</Text>
      <Text style={{ fontSize: FONT["13"], lineHeight: 20, color: paint.secondary() }}>{trCount("chat.interruptedResumeDialog.description", interruptedTasks().length)}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Checkbox
          testID="solo-interrupted-all"
          label={tr("chat.interruptedResumeDialog.selectAll")}
          checked={chosen().length === interruptedTasks().length}
          mixed={chosen().length > 0}
          disabled={sending()}
          onChange={(on) => left.set(new Set(on ? [] : interruptedTasks().map((task) => task.sessionId)))}
        />
        <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{trVars("chat.interruptedResumeDialog.selectedCount", { selected: chosen().length, total: interruptedTasks().length })}</Text>
      </View>
      <Scroll style={{ flexShrink: 1, minHeight: 0, maxHeight: 320, borderTopWidth: 1, borderBottomWidth: 1, borderColor: paint.border() }}>
        <View style={{ paddingVertical: SPACE["1"] }}>
          <Each of={interruptedTasks()} key={(task) => task.sessionId}>
            {(task) => {
              const session = () => sessions().find((entry) => entry.id === task().sessionId);
              const on = () => !left().has(task().sessionId);
              return (
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                  <Checkbox testID={`solo-interrupted-${task().sessionId}`} label="" accessibilityLabel={session()?.title} checked={on()} disabled={sending()} onChange={(next) => choose(task().sessionId, next)} />
                  <Button disabled={sending()} onPress={() => choose(task().sessionId, !on())} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], padding: SPACE["2"], borderRadius: RADIUS.lg, opacity: on() ? 1 : 0.5 }}>
                    <Icon name={session()?.engine === "codex" ? "codex-mark" : "claude-mark"} size={14} color={paint.secondary()} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{session()?.title ?? ""}</Text>
                      <Text style={{ fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{about(task())}</Text>
                    </View>
                  </Button>
                </View>
              );
            }}
          </Each>
        </View>
      </Scroll>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
        <Button testID="solo-interrupted-later" disabled={sending()} onPress={leaveInterrupted} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 32, paddingHorizontal: SPACE["3"], borderRadius: RADIUS.lg, justifyContent: "center" }}>
          <Text style={{ fontSize: FONT["13"], color: paint.primary() }}>{tr("chat.interruptedResumeDialog.later")}</Text>
        </Button>
        <Button testID="solo-interrupted-continue" disabled={sending() || chosen().length === 0} onPress={() => void go()} style={{ height: 32, paddingHorizontal: SPACE["3"], borderRadius: RADIUS.lg, justifyContent: "center", backgroundColor: activeTheme().tokens.accentBg, opacity: sending() || chosen().length === 0 ? 0.5 : 1 }}>
          <Text style={{ fontSize: FONT["13"], color: activeTheme().tokens.accentFg }}>{chosen().length > 0 ? trCount("chat.interruptedResumeDialog.continueSelected", chosen().length) : tr("chat.interruptedBanner.continueAction")}</Text>
        </Button>
      </View>
    </TeamDialogShell>
  );
}
