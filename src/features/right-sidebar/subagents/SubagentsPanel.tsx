/**
 * [INPUT]:  The open conversation's subagents (`sidebarTaskStore`).
 * [OUTPUT]: The "Subagent" tab: running and finished ones, and what one was asked, did and answered.
 * [POS]:    `src/features/right-sidebar/subagents/`. Upstream: `plugins/subagents/{RunList,DetailView,SubagentChrome}.tsx`.
 *           Neither Claude Code nor Codex hands over a subagent's own transcript, so the detail is the summary view
 *           upstream shows for them.
 */
import { Scroll, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { groupTasks, type SessionTask } from "../../../agent/tasks/sessionTasks";
import { formatTaskDuration, type AgentTaskActivity } from "../../../components/chat/chatCardsModel";
import { ErrorNotice } from "../../../components/chat/ErrorNotice";
import { MarkdownRenderer } from "../../../components/chat/MarkdownRenderer";
import { formatCompactTokens, formatRelativeTime } from "../../../components/chat/messageActionBarModel";
import type { IconName } from "../../../components/Icon";
import { tr, trCount, trVars } from "../../../i18n";
import { openTask, openedTask, sessionSubagents } from "../../../state/sidebarTaskStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { useSharedClock } from "../../../utils/sharedClock";
import { CenteredState } from "../CenteredState";
import { GroupTitle, IconButton, Line, PanelHeader, SelectableText, Spinner, ink, translate } from "../PanelKit";
import { classifySubagentError } from "./subagentErrors";
import { taskStopper } from "../tasks/stopTask";
import { longDuration } from "../../solo/workGroupModel";

const RELATIVE_TICK_MS = 30_000;

/** Status is shown as an icon only; its name is the tooltip. */
export function statusIcon(status: SessionTask["status"]): IconName {
  if (status === "completed") return "check-circle-2";
  if (status === "failed") return "circle-alert";
  if (status === "stopped") return "circle-stop";
  return "loader-circle";
}

function StatusGlyph(props: { status: SessionTask["status"] }): JSX.Element {
  return (
    <Spinner
      icon={statusIcon(props.status)}
      size={14}
      spinning={props.status === "running"}
      color={props.status === "failed" ? ink.error() : ink.tertiary()}
      label={tr(`chat.agentTask.status.${props.status}`)}
    />
  );
}

function harness(task: SessionTask): string {
  return task.provider === "codex" ? "Codex" : "Claude Code";
}

function metaOf(task: SessionTask): string {
  const { usage } = task;
  return [
    harness(task),
    task.model,
    formatTaskDuration(usage?.durationMs, { formatLong: longDuration }),
    usage?.totalTokens ? trVars("rightSidebar.subagents.tokens", { value: formatCompactTokens(usage.totalTokens) }) : "",
    usage?.toolUses ? trCount("rightSidebar.subagents.toolUses", usage.toolUses) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function SubagentsPanel(): JSX.Element {
  const opened = () => openedTask("subagents");
  return (
    <View testID="right-sidebar-subagents" style={{ flex: 1, minHeight: 0 }}>
      <If
        when={opened()}
        else={
          <If
            when={sessionSubagents().length > 0}
            else={<CenteredState testID="rsb-subagents-empty" icon="bot" label={tr("rightSidebar.subagents.empty")} />}
          >
            <RunList />
          </If>
        }
      >
        {(task) => <RunDetail task={task()} />}
      </If>
    </View>
  );
}

function RunList(): JSX.Element {
  const now = useSharedClock(RELATIVE_TICK_MS);
  const groups = () => groupTasks(sessionSubagents());
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <PanelHeader icon="bot" title={tr("rightSidebar.tabs.kinds.subagents")} />
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE["2"], gap: SPACE["2"] }}>
        <RunGroup label={tr("rightSidebar.subagents.running")} runs={groups().running} now={now()} />
        <RunGroup label={tr("rightSidebar.subagents.finished")} runs={groups().finished} now={now()} />
      </Scroll>
    </View>
  );
}

function RunGroup(props: { label: string; runs: readonly SessionTask[]; now: number }): JSX.Element {
  return (
    <If when={props.runs.length > 0}>
      <View style={{ gap: 2 }}>
        <GroupTitle label={props.label} style={{ paddingHorizontal: SPACE["3"], paddingTop: SPACE["2"], paddingBottom: SPACE["1"] }} />
        <Each of={props.runs} key={(run) => run.key}>
          {(run) => <RunRow run={run()} now={props.now} />}
        </Each>
      </View>
    </If>
  );
}

function RunRow(props: { run: SessionTask; now: number }): JSX.Element {
  // A finished one's summary is its answer, which the detail shows in full; for the others it is the reason.
  const reason = () => (props.run.status === "completed" ? "" : (props.run.summary ?? ""));
  return (
    <Button
      testID={`rsb-subagent-${props.run.key}`}
      onPress={() => openTask("subagents", props.run.key)}
      hoverStyle={{ backgroundColor: ink.hover() }}
      style={{
        width: "100%",
        flexDirection: "row",
        alignItems: "flex-start",
        gap: SPACE["2.5"],
        borderRadius: RADIUS.xl,
        paddingHorizontal: SPACE["3"],
        paddingVertical: SPACE["2.5"],
      }}
    >
      <View
        style={{
          width: 24,
          height: 24,
          marginTop: 2,
          flexShrink: 0,
          borderRadius: RADIUS.full,
          backgroundColor: ink.chip(),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <StatusGlyph status={props.run.status} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Line
            grow
            text={props.run.title || tr("rightSidebar.subagents.untitled")}
            size={FONT["13"]}
            height={20}
            weight={WEIGHT.medium}
          />
          <Text style={{ flexShrink: 0, fontSize: FONT["10"], lineHeight: 16, color: ink.tertiary() }}>
            {formatRelativeTime(props.run.updatedAt, props.now, translate)}
          </Text>
        </View>
        <If when={Boolean(reason())}>
          <Text
            style={{
              marginTop: 2,
              fontSize: FONT.xs,
              lineHeight: 16,
              color: ink.secondary(),
              numberOfLines: 2,
              textOverflow: "ellipsis",
            }}
          >
            {reason()}
          </Text>
        </If>
        <View style={{ marginTop: SPACE["1"] }}>
          <Line text={metaOf(props.run)} size={FONT["11"]} height={16} color={ink.tertiary()} />
        </View>
      </View>
    </Button>
  );
}

function RunDetail(props: { task: SessionTask }): JSX.Element {
  const { stopping, stop } = taskStopper(() => props.task);
  const failure = () => (props.task.status === "failed" && !props.task.result ? (props.task.summary ?? "") : "");
  const update = () => (props.task.result || failure() ? "" : (props.task.summary ?? ""));


  return (
    <View testID="rsb-subagent-detail-view" style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          height: 44,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
          borderBottomWidth: 1,
          borderColor: ink.border(),
          paddingHorizontal: SPACE["3"],
        }}
      >
        <IconButton
          testID="rsb-subagent-detail-back"
          icon="arrow-left"
          label={tr("rightSidebar.subagents.back")}
          size={28}
          iconSize={15}
          onPress={() => openTask("subagents", null)}
        />
        <Line
          grow
          text={props.task.title || tr("rightSidebar.subagents.untitled")}
          size={FONT["13"]}
          weight={WEIGHT.medium}
        />
        <If when={props.task.status === "running" && Boolean(props.task.taskId)}>
          <IconButton
            testID="rsb-subagent-detail-stop"
            icon="square"
            label={tr("chat.agentTask.stop")}
            size={28}
            iconSize={12}
            disabled={stopping()}
            onPress={() => void stop()}
          />
        </If>
        <StatusGlyph status={props.task.status} />
      </View>

      <Scroll
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{
          paddingHorizontal: SPACE["4"],
          paddingTop: SPACE["3"],
          paddingBottom: SPACE["6"],
          gap: SPACE["5"],
        }}
      >
        <View style={{ gap: SPACE["1"] }}>
          <Fact label={tr("rightSidebar.subagents.harness")} value={harness(props.task)} />
          <If when={Boolean(props.task.model)}>
            <Fact label={tr("rightSidebar.subagents.model")} value={props.task.model ?? ""} />
          </If>
          <Fact label={tr("rightSidebar.subagents.context")} value={tr("rightSidebar.subagents.contextValues.unknown")} />
        </View>

        <If when={Boolean(props.task.assignment)}>
          <Section title={tr("rightSidebar.subagents.assignment")}>
            <Paragraph text={props.task.assignment ?? ""} />
          </Section>
        </If>

        <If when={Boolean(props.task.result)}>
          <Section title={tr("rightSidebar.subagents.returnedResult")}>
            <MarkdownRenderer testID="rsb-subagent-result" railCompact content={props.task.result ?? ""} />
          </Section>
        </If>
        <If when={Boolean(failure())}>
          <ErrorNotice
            testID="rsb-subagent-error"
            message={() => tr(`rightSidebar.subagents.errors.${classifySubagentError(failure())}`)}
            details={failure}
          />
        </If>
        <If when={Boolean(update())}>
          <Section title={tr("rightSidebar.subagents.latestUpdate")}>
            <Paragraph text={update()} />
          </Section>
        </If>

        <Section title={tr("rightSidebar.subagents.activity")}>
          <If
            when={props.task.activity.length > 0}
            else={
              <Text style={{ fontSize: FONT.xs, color: ink.tertiary() }}>{tr("rightSidebar.subagents.noActivity")}</Text>
            }
          >
            <View style={{ gap: SPACE["3"] }}>
              <Each of={props.task.activity.map((entry, index) => ({ entry, index }))} key={(item) => String(item.index)}>
                {(item) => <ActivityRow entry={item().entry} />}
              </Each>
            </View>
          </If>
        </Section>

        <View
          style={{
            borderRadius: RADIUS.xl,
            backgroundColor: ink.surface(),
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["2"],
          }}
        >
          <Text style={{ fontSize: FONT["11"], lineHeight: 16, color: ink.tertiary() }}>
            {tr("rightSidebar.subagents.transcriptUnavailable")}
          </Text>
        </View>
      </Scroll>
    </View>
  );
}

function Fact(props: { label: string; value: string }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", gap: SPACE["3"] }}>
      <Text style={{ width: 84, flexShrink: 0, fontSize: FONT.xs, lineHeight: 16, color: ink.tertiary() }}>{props.label}</Text>
      <Line grow text={props.value} height={16} color={ink.secondary()} />
    </View>
  );
}

function Section(props: { title: string; children?: JSX.Element }): JSX.Element {
  return (
    <View style={{ minWidth: 0 }}>
      <GroupTitle label={props.title} style={{ marginBottom: SPACE["2"] }} />
      {props.children}
    </View>
  );
}

function Paragraph(props: { text: string }): JSX.Element {
  return (
    <SelectableText text={props.text} style={{ fontSize: FONT.xs, lineHeight: 20, color: ink.secondary() }} />
  );
}

/** Where a line says what the sections above say in full, only its name and time are shown. */
function ActivityRow(props: { entry: AgentTaskActivity }): JSX.Element {
  const time = () => new Date(props.entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <View style={{ flexDirection: "row", gap: SPACE["2"], paddingLeft: SPACE["1"] }}>
      <View
        style={{ width: 8, height: 8, marginTop: 4, flexShrink: 0, borderRadius: RADIUS.full, backgroundColor: ink.border() }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Line
            grow
            text={tr(`rightSidebar.subagents.activityKinds.${props.entry.kind}`)}
            weight={WEIGHT.medium}
            color={ink.secondary()}
          />
          <Text style={{ flexShrink: 0, fontSize: FONT["10"], color: ink.tertiary() }}>{time()}</Text>
        </View>
        <If when={props.entry.kind === "progress" && Boolean(props.entry.summary)}>
          <Text style={{ marginTop: 2, fontSize: FONT.xs, lineHeight: 16, color: ink.tertiary() }}>{props.entry.summary ?? ""}</Text>
        </If>
        <If when={Boolean(props.entry.tool)}>
          <View style={{ marginTop: 2 }}>
            <Line
              text={trVars("rightSidebar.subagents.lastTool", { tool: props.entry.tool ?? "" })}
              size={FONT["11"]}
              color={ink.tertiary()}
            />
          </View>
        </If>
      </View>
    </View>
  );
}
