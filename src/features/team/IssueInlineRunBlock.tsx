/**
 * [INPUT]:  A run that a comment set off, or that belongs to no comment.
 * [OUTPUT]: Who is at it and what they are doing just now, for how long; its whole log, a way to stop it or to try again, and under "view
 *           activity" its steps.
 * [POS]:    `src/features/team/`, at the end of a discussion and of the timeline (`IssueCommentsSection.tsx`). Upstream:
 *           `issues/detail/InlineRunBlock.tsx`.
 */
import { Scroll, Text, View, computed, effect, signal, untracked, type JSX, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { showToast } from "../../components/ui";
import { tr, trCount, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { cancelIssueRunAction, retryIssueRunAction } from "../../state/teamStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { fetchRunMessages, type TeamRunMessageEntry } from "../../transport/teamP2/issuesInboxApi";
import type { TeamIssueRunItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import { IconButton, openRunLog } from "./IssueCommentCard";
import { TeamAvatarBadge } from "./TeamNavBits";
import { TeamMarkdown } from "./TeamMarkdown";
import { STEP_ICON, readable, runSteps, stepLine, type RunStep } from "./runSteps";
import { createNow, isRunUnderWay, runElapsed, shortDuration } from "./teamTime";

/** Upstream `inlineRuns`: of the failed ones the caller leaves out those a comment already reports. */
export function isInlineDisplayableRun(run: TeamIssueRunItem): boolean {
  if (run.status === "deferred") return false;
  return isRunUnderWay(run) || run.status === "failed" || (run.status === "completed" && Boolean(run.timeline_output?.trim()));
}

/** Its steps are asked for again this often while it works. */
const REFRESH_MS = 3_000;
const PAGE = 20;
const WAITS: Record<string, string> = { node_busy: "nodeBusy", employee_busy: "employeeBusy", goal_paused: "goalPaused" };

export function IssueInlineRunBlock(props: { issueId: () => string; run: () => TeamIssueRunItem; place?: (node: ViewRef) => void }): JSX.Element {
  const expanded = signal(false);
  const busy = signal(false);
  const messages = signal<readonly TeamRunMessageEntry[] | null>(null);
  const failed = signal(false);
  const limit = signal(PAGE);
  const id = computed(() => props.run().id);
  const status = computed(() => props.run().status);
  const active = () => isRunUnderWay(props.run());
  const now = createNow(1_000, active);
  const elapsed = () => runElapsed(props.run(), now());
  const steps = computed(() => runSteps(messages() ?? []));
  const working = () => status() === "running";

  async function read(): Promise<void> {
    const creds = credentials();
    const run = id();
    if (connectionMode() !== "real" || !creds) return messages.set([]);
    const known = untracked(messages) ?? [];
    try {
      const fresh = await fetchRunMessages(creds, run, known.at(-1)?.seq ?? 0, refreshCurrentCredentials);
      if (id() !== run) return;
      failed.set(false);
      if (fresh.length > 0 || untracked(messages) === null) messages.set([...known, ...fresh]);
    } catch (err) {
      reportSilentError("team.run.messages", err);
      if (id() === run) failed.set(true);
    }
  }
  effect(() => {
    if (!working() && !expanded()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    const next = async (): Promise<void> => {
      await read();
      if (!ended && status() === "running") timer = setTimeout(() => void next(), REFRESH_MS);
    };
    untracked(() => void next());
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  });

  const headline = (): string => {
    const run = props.run();
    if (run.status === "failed") return tr("teamRuns.inline.error");
    if (run.status === "queued") return tr(`teamRuns.inline.${WAITS[run.wait_reason ?? ""] ?? "queued"}`);
    if (run.status === "dispatched") return tr("teamRuns.inline.starting");
    if (run.status === "waiting_local_directory") return tr("teamRuns.inline.waitingDirectory");
    if (run.status === "completed") return tr("teamRuns.status.completed");
    const last = steps().at(-1);
    return last ? stepLine(last) : tr("teamRuns.inline.waitingResponse");
  };
  const tone = () => (status() === "failed" ? paint.error() : paint.secondary());

  async function act(work: () => Promise<unknown>): Promise<void> {
    if (busy()) return;
    busy.set(true);
    try {
      await work();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }
  const place = () => ({ mode: connectionMode(), creds: credentials(), issueId: props.issueId(), runId: id(), refreshToken: refreshCurrentCredentials });

  return (
    <View
      ref={props.place}
      testID={`team-inline-run-${id()}`}
      accessibilityLabel={trVars("teamRuns.inline.label", { name: props.run().employee_name })}
      style={{ marginTop: SPACE["1"], marginBottom: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border() }}
    >
      <View style={{ minHeight: 28, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <TeamAvatarBadge name={props.run().employee_name} id={props.run().employee_id} kind="employee" size="sm" />
        <Text style={{ flexShrink: 0, maxWidth: "30%", fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.run().employee_name}</Text>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
          <If when={working() || status() === "dispatched"} else={<Icon name={status() === "failed" ? "circle-alert" : status() === "completed" ? "circle-check" : "clock"} size={14} color={tone()} />}>
            <Spinner size={14} color={tone()} />
          </If>
          <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: tone(), numberOfLines: 1, textOverflow: "ellipsis" }}>{headline()}</Text>
        </View>
        <If when={elapsed() !== null}>
          <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{shortDuration(elapsed() ?? 0)}</Text>
        </If>
        <If when={status() !== "queued" && status() !== "dispatched" && status() !== "waiting_local_directory"}>
          <IconButton testID={`team-inline-run-log-${id()}`} label={tr("teamRuns.inline.fullLog")} icon="scroll-text" onPress={() => openRunLog(id())} />
        </If>
        <If when={active()}>
          <IconButton testID={`team-inline-run-stop-${id()}`} label={tr(busy() ? "teamRuns.inline.stopping" : "teamRuns.stop")} icon="square" disabled={busy()} onPress={() => void act(() => cancelIssueRunAction(place()))} />
        </If>
        <If when={status() === "failed"}>
          <IconButton testID={`team-inline-run-retry-${id()}`} label={tr("teamRuns.retry")} icon="rotate-ccw" disabled={busy()} onPress={() => void act(() => retryIssueRunAction({ ...place(), fresh: false }))} />
        </If>
      </View>
      <If when={status() === "failed" ? props.run().error || props.run().failure_reason : null}>
        {(reason) => <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: paint.error(), numberOfLines: 6, textOverflow: "ellipsis" }}>{reason()}</Text>}
      </If>
      <If when={status() === "completed" ? props.run().timeline_output : null}>{(output) => <TeamMarkdown content={output()} />}</If>
      <Button testID={`team-inline-run-toggle-${id()}`} accessibilityState={{ expanded: expanded() }} onPress={() => expanded.set(!expanded())} style={{ alignSelf: "flex-start", marginTop: 2, paddingVertical: 2, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
        <Icon name={expanded() ? "chevron-down" : "chevron-right"} size={12} color={paint.secondary()} />
        <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamRuns.inline.viewActivity")}</Text>
        <If when={steps().length > 0}>
          <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{`· ${trCount("teamRuns.inline.steps", steps().length)}`}</Text>
        </If>
      </Button>
      <If when={expanded()}>
        <View testID={`team-inline-run-steps-${id()}`} style={{ marginTop: SPACE["1"], minWidth: 0 }}>
          <If when={steps().length === 0}>
            <Text style={{ fontSize: FONT.xs, color: failed() ? paint.error() : paint.secondary() }}>{tr(failed() ? "teamRuns.inline.loadFailed" : messages() === null ? "teamRuns.inline.loading" : "teamRuns.inline.empty")}</Text>
          </If>
          <If when={steps().length > limit()}>
            <Button onPress={() => limit.set(limit() + PAGE)} style={{ alignSelf: "flex-start", paddingVertical: SPACE["1"] }}>
              <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{trVars("teamRuns.inline.showEarlier", { count: steps().length - limit() })}</Text>
            </Button>
          </If>
          <Each of={steps().slice(-limit())} key={(step) => String(step.seq)}>{(step) => <Step step={step()} live={active()} />}</Each>
        </View>
      </If>
    </View>
  );
}

function Step(props: { step: RunStep; live: boolean }): JSX.Element {
  const open = signal(false);
  const wrong = () => props.step.kind === "error";
  const code = (text: string): JSX.Element => (
    <Scroll style={{ maxHeight: 256, borderRadius: RADIUS.md, backgroundColor: paint.chip() }}>
      <View selectable style={{ padding: SPACE["2"] }}>
        <Text style={{ fontFamily: FONT_CODE, fontSize: FONT["11"], lineHeight: 16, color: paint.secondary() }}>{text}</Text>
      </View>
    </Scroll>
  );
  return (
    <View style={{ minWidth: 0 }}>
      <Button onPress={() => open.set(!open())} accessibilityState={{ expanded: open() }} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["1"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.sm }}>
        <If when={props.live && props.step.call?.output === null} else={<Icon name={STEP_ICON[props.step.kind]} size={14} color={wrong() ? paint.error() : paint.secondary()} />}>
          <Spinner size={14} color={paint.secondary()} />
        </If>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: wrong() ? paint.error() : paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{stepLine(props.step)}</Text>
        <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} color={paint.tertiary()} />
      </Button>
      <If when={open()}>
        <View style={{ paddingLeft: 22, paddingBottom: SPACE["1.5"], gap: SPACE["1.5"], minWidth: 0 }}>
          <If when={props.step.call} else={<Text style={{ fontSize: FONT.xs, lineHeight: 18, color: wrong() ? paint.error() : paint.secondary() }}>{props.step.text}</Text>}>
            {(call) => (
              <>
                <If when={readable(call().input).length > 2}>{code(readable(call().input))}</If>
                <If when={readable(call().output)}>{(output) => code(output())}</If>
              </>
            )}
          </If>
        </View>
      </If>
    </View>
  );
}
