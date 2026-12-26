/**
 * [INPUT]:  The runs of a digital employee.
 * [OUTPUT]: `RunCards`: what it does now, with a button to stop it, and what it did last. `RunTable`: all of its runs, by state.
 *           A run opens its record; the arrow on its row leads to its issue or its chat.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/EmployeeRuns.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { beatriceTooltip } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import { activeTeamNav, connectionMode, credentials, openIssue, refreshCurrentCredentials } from "../../../state/appStore";
import { inspectTeamRunAction } from "../../../state/teamP2Store";
import { activeChatId, cancelIssueRunAction } from "../../../state/teamStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { useSharedClock } from "../../../utils/sharedClock";
import { Card, FullDivider, Hint, RoundIconButton, paint } from "../../settings/SettingsKit";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import { formatCompactTokens } from "../orgPagesModel";
import { tell } from "./employeeActions";
import {
  RUN_FILTERS,
  isActive,
  runDuration,
  runStatus,
  runTime,
  runTitle,
  runTone,
  runTrigger,
  runsFor,
  splitRuns,
  type EmployeeRun,
  type RunFilter,
  type Tone,
} from "./runModel";

/** On the overview; the others are in the table. */
const RECENT = 8;
/** Narrower, the trigger and the tokens go below the title. */
const WIDE = 760;

const t = () => activeTheme().tokens;
export const toneColor = (tone: Tone): string =>
  tone === "orange"
    ? themeColor("warning-accent", t().warning)
    : tone === "green"
      ? themeColor("card-status-done", t().success)
      : tone === "red"
        ? themeColor("error-fg", t().destructive)
        : paint.tertiary();

function StatusTag(props: { status: string }): JSX.Element {
  const tone = () => runTone(props.status);
  return (
    <View
      style={{
        flexShrink: 0,
        paddingHorizontal: SPACE["2"],
        paddingVertical: 2,
        borderRadius: RADIUS.full,
        backgroundColor: tone() === "gray" ? paint.chip() : `${toneColor(tone()).slice(0, 7)}24`,
      }}
    >
      <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: tone() === "gray" ? paint.secondary() : toneColor(tone()) }}>{runStatus(props.status)}</Text>
    </View>
  );
}

/** Every second while something runs. */
function clock(running: () => boolean): () => number {
  return useSharedClock(1000, running);
}

const openRecord = (run: EmployeeRun): void => {
  void tell("runRecord", () => inspectTeamRunAction(connectionMode(), credentials(), { kind: "open", runId: run.id }, refreshCurrentCredentials));
};

function goTo(run: EmployeeRun): void {
  if (run.issue_id) {
    void openIssue(run.issue_id);
    activeTeamNav.set("issues");
  } else if (run.chat_id) {
    activeChatId.set(run.chat_id);
    activeTeamNav.set("chat");
  }
}

const hasPlace = (run: EmployeeRun): boolean => Boolean(run.issue_id || run.chat_id);

function StopButton(props: { run: EmployeeRun }): JSX.Element {
  const stopping = signal(false);
  return (
    <RoundIconButton
      testID={`team-emp-run-stop-${props.run.id}`}
      icon="x"
      size={24}
      label={tr(stopping() ? "teamEmployees.runs.stopping" : "teamEmployees.runs.stop")}
      disabled={stopping()}
      onPress={() => {
        stopping.set(true);
        const { run } = props;
        void tell("stopRun", () =>
          cancelIssueRunAction({ mode: connectionMode(), creds: credentials(), issueId: run.issue_id ?? "", runId: run.id, refreshToken: refreshCurrentCredentials }),
        ).then((done) => done || stopping.set(false));
      }}
    />
  );
}

function RunRow(props: { run: EmployeeRun; now: () => number; stoppable: boolean }): JSX.Element {
  const over = signal(false);
  const run = () => props.run;
  return (
    <View
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], backgroundColor: over() ? paint.hover() : "transparent" }}
    >
      <Button
        testID={`team-emp-run-${run().id}`}
        disabled={run().restricted}
        tooltip={beatriceTooltip(run().restricted ? runTitle(run()) : tr("teamEmployees.runs.openTranscript"))}
        onPress={() => openRecord(run())}
        style={{ flex: 1, minWidth: 0, gap: SPACE["1"], paddingVertical: SPACE["2.5"], alignItems: "stretch" }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <If when={run().issue_identifier}>
            {(number) => <Text style={{ flexShrink: 0, fontFamily: FONT_CODE, fontSize: FONT.xs, color: paint.secondary() }}>{number()}</Text>}
          </If>
          <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{runTitle(run())}</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["2"], rowGap: 2 }}>
          <StatusTag status={run().status} />
          <Hint text={runTrigger(run())} />
          <Hint text="·" />
          <Hint text={runDuration(run(), props.now())} />
          <Hint text="·" />
          <Hint text={runTime(run())} />
        </View>
      </Button>
      <If when={hasPlace(run())}>
        <View style={{ opacity: over() ? 1 : 0 }}>
          <RoundIconButton
            testID={`team-emp-run-go-${run().id}`}
            icon="arrow-up-right"
            size={24}
            label={tr(run().issue_id ? "teamEmployees.runs.openIssue" : "teamEmployees.runs.openChat")}
            onPress={() => goTo(run())}
          />
        </View>
      </If>
      <If when={props.stoppable && !run().restricted}>
        <StopButton run={run()} />
      </If>
    </View>
  );
}

function RunCard(props: { testID: string; title: string; count?: string; empty: string; runs: readonly EmployeeRun[]; now: () => number; stoppable?: boolean; children?: JSX.Element }): JSX.Element {
  return (
    <Card testID={props.testID}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingTop: SPACE["3.5"], paddingBottom: SPACE["2"] }}>
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.title() }}>{props.title}</Text>
        <If when={props.count}>{(count) => <Hint text={count()} />}</If>
      </View>
      <If
        when={props.runs.length > 0}
        else={
          <View style={{ paddingHorizontal: SPACE["4"], paddingBottom: SPACE["4"] }}>
            <Hint size={FONT["13"]} text={props.empty} />
          </View>
        }
      >
        <Each of={props.runs} key={(run) => run.id}>
          {(run) => (
            <>
              <FullDivider />
              <RunRow run={run()} now={props.now} stoppable={Boolean(props.stoppable)} />
            </>
          )}
        </Each>
      </If>
      {props.children}
    </Card>
  );
}

export function RunCards(props: { runs: readonly EmployeeRun[]; loaded: boolean; onShowAll: () => void }): JSX.Element {
  const parts = () => splitRuns(props.runs);
  const now = clock(() => parts().active.length > 0);
  const empty = (key: string) => tr(props.loaded ? key : "teamEmployees.common.loading");
  return (
    <>
      <RunCard
        testID="team-emp-overview-running"
        title={tr("teamEmployees.runs.now")}
        count={parts().active.length ? trVars("teamEmployees.runs.nowCount", { count: parts().active.length }) : undefined}
        empty={empty("teamEmployees.runs.nowEmpty")}
        runs={parts().active}
        now={now}
        stoppable
      />
      <RunCard testID="team-emp-overview-recent" title={tr("teamEmployees.runs.recent")} empty={empty("teamEmployees.runs.recentEmpty")} runs={parts().done.slice(0, RECENT)} now={now}>
        <If when={props.runs.length > 0}>
          <FullDivider />
          <Button
            testID="team-emp-runs-all"
            onPress={props.onShowAll}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2"], alignItems: "flex-start" }}
          >
            <Hint text={trCount("teamEmployees.runs.showAll", props.runs.length)} />
          </Button>
        </If>
      </RunCard>
    </>
  );
}

const COLUMN = { status: 92, trigger: 104, duration: 92, tokens: 76, time: 116, record: 88 } as const;

function Cell(props: { width: number; text: string }): JSX.Element {
  return (
    <Text style={{ width: props.width, flexShrink: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.text}</Text>
  );
}

export function RunTable(props: { runs: readonly EmployeeRun[]; loaded: boolean; onBack: () => void }): JSX.Element {
  const filter = signal<RunFilter>("all");
  const width = signal(0);
  const wide = () => width() === 0 || width() >= WIDE;
  const shown = () => runsFor(props.runs, filter());
  const now = clock(() => shown().some(isActive));
  const tokens = (run: EmployeeRun) => (run.tokens > 0 ? formatCompactTokens(run.tokens) : "—");
  const row = { flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2.5"] } as const;
  return (
    <View testID="team-emp-runs-table" style={{ gap: SPACE["3"] }}>
      <Button testID="team-emp-runs-back" onPress={props.onBack} hoverStyle={{ opacity: 0.7 }} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
        <Icon name="arrow-left" size={13} color={paint.secondary()} />
        <Hint size={FONT["13"]} text={tr("teamEmployees.runs.backToOverview")} />
      </Button>
      <View style={{ flexDirection: "row" }}>
        <SettingsSegmentedControl
          ariaLabel={tr("teamEmployees.runs.filter")}
          value={filter()}
          options={RUN_FILTERS.map((id) => ({ value: id, label: `${tr(`teamEmployees.runs.filters.${id}`)} ${runsFor(props.runs, id).length}`, testID: `team-emp-runs-filter-${id}` }))}
          onValueChange={(next) => filter.set(next)}
        />
      </View>
      <View onLayout={({ bounds }) => bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1 && width.set(bounds.size.width)}>
        <Card>
          <If
            when={shown().length > 0}
            else={
              <View style={{ alignItems: "center", paddingVertical: SPACE["8"] }}>
                <Hint size={FONT["13"]} text={tr(!props.loaded ? "teamEmployees.common.loading" : props.runs.length ? "teamEmployees.runs.noMatch" : "teamEmployees.runs.empty")} />
              </View>
            }
          >
            <View style={{ ...row, paddingVertical: SPACE["2"] }}>
              <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamEmployees.runs.col.issue")}</Text>
              <Cell width={COLUMN.status} text={tr("teamEmployees.runs.col.status")} />
              <If when={wide()}><Cell width={COLUMN.trigger} text={tr("teamEmployees.runs.col.trigger")} /></If>
              <Cell width={COLUMN.duration} text={tr("teamEmployees.runs.col.duration")} />
              <If when={wide()}><Cell width={COLUMN.tokens} text={tr("teamEmployees.runs.col.tokens")} /></If>
              <Cell width={COLUMN.time} text={tr("teamEmployees.runs.col.time")} />
              <If when={wide()}>
                <View style={{ width: COLUMN.record }} />
              </If>
            </View>
            <Each of={shown()} key={(run) => run.id}>
              {(run) => (
                <>
                  <FullDivider />
                  {/* The title leads to the issue or the chat, the rest of the row to the record. */}
                  <View style={{ ...row, paddingVertical: 0 }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2, paddingVertical: SPACE["2.5"] }}>
                      <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                        <If when={run().issue_identifier}>
                          {(number) => <Text style={{ flexShrink: 0, paddingTop: 1, fontFamily: FONT_CODE, fontSize: FONT.xs, color: paint.secondary() }}>{number()}</Text>}
                        </If>
                        <Button
                          disabled={run().restricted}
                          onPress={() => (hasPlace(run()) ? goTo(run()) : openRecord(run()))}
                          hoverStyle={{ opacity: 0.7 }}
                          style={{ flexShrink: 1, minWidth: 0, alignItems: "flex-start" }}
                        >
                          <Text style={{ fontSize: FONT["13"], color: paint.primary(), numberOfLines: 2, textOverflow: "ellipsis" }}>{runTitle(run())}</Text>
                        </Button>
                      </View>
                      <If when={!wide()}>
                        <Hint text={`${runTrigger(run())} · ${trVars("teamEmployees.runs.tokensInline", { value: tokens(run()) })}`} />
                      </If>
                    </View>
                    <Button
                      testID={`team-emp-run-record-${run().id}`}
                      disabled={run().restricted}
                      onPress={() => openRecord(run())}
                      hoverStyle={run().restricted ? undefined : { backgroundColor: paint.hover() }}
                      style={{ flexShrink: 0, alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}
                    >
                      <View style={{ width: COLUMN.status, flexShrink: 0, flexDirection: "row" }}>
                        <StatusTag status={run().status} />
                      </View>
                      <If when={wide()}>
                        <Cell width={COLUMN.trigger} text={runTrigger(run())} />
                      </If>
                      <Cell width={COLUMN.duration} text={runDuration(run(), now())} />
                      <If when={wide()}>
                        <Cell width={COLUMN.tokens} text={tokens(run())} />
                      </If>
                      <Cell width={COLUMN.time} text={runTime(run())} />
                      <If when={wide()}>
                        <View style={{ width: COLUMN.record, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["1"], opacity: run().restricted ? 0.4 : 1 }}>
                          <Icon name="scroll-text" size={13} color={paint.secondary()} />
                          <Hint text={tr("teamRuns.transcript")} />
                        </View>
                      </If>
                    </Button>
                  </View>
                </>
              )}
            </Each>
          </If>
        </Card>
      </View>
    </View>
  );
}
