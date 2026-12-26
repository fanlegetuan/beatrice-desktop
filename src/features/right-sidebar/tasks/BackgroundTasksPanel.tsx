/**
 * [INPUT]:  The open conversation's workflows and background commands (`sidebarTaskStore`).
 * [OUTPUT]: The "background tasks" tab: running and finished ones, a command with its output, a workflow agent by agent.
 * [POS]:    `src/features/right-sidebar/tasks/`. Upstream: `plugins/background-tasks/BackgroundTasksBody.tsx`.
 */
import { Scroll, Text, View, computed, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { groupTasks, type SessionTask } from "../../../agent/tasks/sessionTasks";
import { formatTaskDuration, workflowAgentVisualState } from "../../../components/chat/chatCardsModel";
import { formatCompactTokens } from "../../../components/chat/messageActionBarModel";
import { Icon, type IconName } from "../../../components/Icon";
import { tr, trCount, trVars } from "../../../i18n";
import { activeSession, connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { openTask, openedTask, sessionBackgroundTasks } from "../../../state/sidebarTaskStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { fetchTaskOutput, fetchWorkflowProgress } from "../../../transport/nodeM3Client";
import type { WorkflowFileSnapshot } from "../../../transport/types";
import { CenteredState } from "../CenteredState";
import { GroupTitle, IconButton, Line, SelectableText, Spinner, ink } from "../PanelKit";
import { statusIcon } from "../subagents/SubagentsPanel";
import { WorkflowProgressTree } from "./WorkflowProgressTree";
import { buildWorkflowTreeModel, isTerminalWorkflowFileStatus } from "./workflowProgressModel";
import { taskStopper } from "./stopTask";
import { longDuration } from "../../solo/workGroupModel";

const OUTPUT_TAIL_BYTES = 65_536;
const WORKFLOW_RETRY_MS = 1500;

function kindIcon(task: SessionTask): IconName {
  if (task.kind === "workflow") return "workflow";
  return task.kind === "bash" ? "square-terminal" : "circle-dashed";
}

function titleOf(task: SessionTask): string {
  if (task.title) return task.title;
  if (task.kind === "workflow") return tr("chat.agentTask.provider.workflow");
  return tr(task.kind === "bash" ? "chat.agentTask.provider.shell" : "chat.agentTask.emptyTitle");
}

function agentCount(task: SessionTask): string {
  const agents = (task.workflowProgress ?? []).filter((entry) => entry.type === "workflow_agent");
  if (agents.length === 0) return "";
  const done = agents.filter((entry) => ["done", "failed"].includes(workflowAgentVisualState(entry.state))).length;
  return trVars("rightSidebar.backgroundTasks.progressSummary", { done, total: agents.length });
}

function metaOf(task: SessionTask): string {
  const { usage } = task;
  return [
    tr(`chat.agentTask.status.${task.status}`),
    agentCount(task),
    formatTaskDuration(usage?.durationMs, { formatLong: longDuration }),
    usage?.totalTokens !== undefined
      ? trVars("rightSidebar.backgroundTasks.tokens", { value: formatCompactTokens(usage.totalTokens) })
      : "",
    usage?.toolUses !== undefined ? trCount("rightSidebar.subagents.toolUses", usage.toolUses) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function BackgroundTasksPanel(): JSX.Element {
  const opened = () => openedTask("tasks");
  const groups = () => groupTasks(sessionBackgroundTasks());
  return (
    <View testID="right-sidebar-tasks" style={{ flex: 1, minHeight: 0 }}>
      <If
        when={opened()}
        else={
          <If
            when={sessionBackgroundTasks().length > 0}
            else={<CenteredState testID="rsb-tasks-empty" icon="list-todo" label={tr("rightSidebar.backgroundTasks.empty")} />}
          >
            <Scroll
              style={{ flex: 1, minHeight: 0 }}
              contentStyle={{ paddingHorizontal: SPACE["1"], paddingBottom: SPACE["2"] }}
            >
              <TaskGroup label={tr("rightSidebar.backgroundTasks.running")} tasks={groups().running} />
              <TaskGroup label={tr("rightSidebar.backgroundTasks.completed")} tasks={groups().finished} />
            </Scroll>
          </If>
        }
      >
        {(task) => (
          <If when={task().kind === "workflow"} else={<CommandDetail task={task()} />}>
            <WorkflowDetail task={task()} />
          </If>
        )}
      </If>
    </View>
  );
}

function TaskGroup(props: { label: string; tasks: readonly SessionTask[] }): JSX.Element {
  return (
    <If when={props.tasks.length > 0}>
      <View>
        <GroupTitle
          label={props.label}
          style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["3"], paddingBottom: SPACE["1"] }}
        />
        <Each of={props.tasks} key={(task) => task.key}>
          {(task) => <TaskRow task={task()} />}
        </Each>
      </View>
    </If>
  );
}

function KindBadge(props: { icon: IconName }): JSX.Element {
  return (
    <View
      style={{
        width: 20,
        height: 20,
        marginTop: 1,
        flexShrink: 0,
        borderRadius: RADIUS.full,
        backgroundColor: ink.chip(),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name={props.icon} size={12} color={ink.secondary()} />
    </View>
  );
}

function TaskRow(props: { task: SessionTask }): JSX.Element {
  const canOpen = () => props.task.kind === "workflow" || (props.task.kind === "bash" && Boolean(props.task.taskId));
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["1"] }}>
      <Button
        testID={`rsb-task-${props.task.key}`}
        disabled={!canOpen()}
        onPress={() => openTask("tasks", props.task.key)}
        hoverStyle={canOpen() ? { backgroundColor: ink.hover() } : undefined}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "flex-start",
          gap: SPACE["2"],
          borderRadius: RADIUS.lg,
          paddingHorizontal: SPACE["2"],
          paddingVertical: SPACE["1.5"],
        }}
      >
        <KindBadge icon={kindIcon(props.task)} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
            <Spinner
              icon={statusIcon(props.task.status)}
              size={13}
              spinning={props.task.status === "running"}
              color={props.task.status === "failed" ? ink.error() : ink.secondary()}
            />
            <Line grow text={titleOf(props.task)} size={FONT["13"]} height={20} />
          </View>
          <View style={{ marginTop: 2 }}>
            <Line text={metaOf(props.task)} size={FONT["11"]} height={16} color={ink.tertiary()} />
          </View>
        </View>
      </Button>
      <View style={{ paddingTop: SPACE["1.5"] }}>
        <StopButton task={props.task} />
      </View>
    </View>
  );
}

function StopButton(props: { task: SessionTask }): JSX.Element {
  const { stopping, stop } = taskStopper(() => props.task);
  return (
    <If when={props.task.status === "running" && Boolean(props.task.taskId)}>
      <IconButton
        testID={`rsb-task-stop-${props.task.key}`}
        icon="square"
        iconSize={12}
        radius={RADIUS.lg}
        label={tr("rightSidebar.backgroundTasks.stop")}
        disabled={stopping()}
        onPress={() => void stop()}
      />
    </If>
  );
}

function DetailHeader(props: { task: SessionTask; children?: JSX.Element }): JSX.Element {
  return (
    <View
      style={{
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1.5"],
        borderBottomWidth: 1,
        borderColor: ink.border(),
        paddingHorizontal: SPACE["2"],
        paddingVertical: SPACE["1.5"],
      }}
    >
      <IconButton
        testID="rsb-task-detail-back"
        icon="arrow-left"
        iconSize={14}
        radius={RADIUS.lg}
        label={tr("rightSidebar.backgroundTasks.back")}
        onPress={() => openTask("tasks", null)}
      />
      <KindBadge icon={kindIcon(props.task)} />
      <Line grow text={titleOf(props.task)} size={FONT["13"]} height={20} weight={WEIGHT.medium} />
      {props.children}
      <StopButton task={props.task} />
    </View>
  );
}

function Hint(props: { text: string }): JSX.Element {
  return (
    <Text
      style={{
        paddingHorizontal: SPACE["2"],
        paddingVertical: SPACE["6"],
        textAlign: "center",
        fontSize: FONT.xs,
        color: ink.tertiary(),
      }}
    >
      {props.text}
    </Text>
  );
}

function Mono(props: { testID?: string; text: string; boxed?: boolean }): JSX.Element {
  return (
    <SelectableText
      testID={props.testID}
      text={props.text}
      style={{
        fontFamily: FONT_CODE,
        fontSize: FONT["11"],
        lineHeight: 16,
        color: ink.secondary(),
        paddingHorizontal: props.boxed ? SPACE["2"] : SPACE["1"],
        ...(props.boxed ? { paddingVertical: SPACE["1.5"], borderRadius: RADIUS.lg, backgroundColor: ink.chip() } : {}),
      }}
    />
  );
}

/** What was run and the end of what it printed: read when opened, when it ends, and on request. */
function CommandDetail(props: { task: SessionTask }): JSX.Element {
  const tail = signal<{ content: string; truncated: boolean } | null>(null);
  const loading = signal(false);
  const canRead = () => connectionMode() === "real" && Boolean(props.task.taskId && props.task.outputFile);
  let reading = 0;

  async function read(): Promise<void> {
    const creds = credentials();
    const { taskId, outputFile } = props.task;
    if (!creds || !taskId || !outputFile) return;
    const run = ++reading;
    loading.set(true);
    try {
      const output = await fetchTaskOutput(creds, taskId, outputFile, OUTPUT_TAIL_BYTES, refreshCurrentCredentials);
      // Nothing to read yet, or the file was moved away: what was read before is still worth showing.
      if (run === reading && output) tail.set(output);
    } catch (err) {
      reportSilentError("sidebar.taskOutput", err);
    } finally {
      if (run === reading) loading.set(false);
    }
  }

  // The task is made anew with every word of the conversation.
  const target = computed(() => (canRead() ? `${props.task.taskId}|${props.task.outputFile}|${props.task.status}` : ""));
  effect(() => {
    if (target()) untracked(() => void read());
  });

  return (
    <View testID="rsb-task-command-detail" style={{ flex: 1, minHeight: 0 }}>
      <DetailHeader task={props.task}>
        <If when={canRead()}>
          <IconButton
            testID="rsb-task-refresh"
            icon="rotate-cw"
            iconSize={12}
            radius={RADIUS.lg}
            label={tr("rightSidebar.backgroundTasks.refresh")}
            disabled={loading()}
            onPress={() => void read()}
          />
        </If>
      </DetailHeader>
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE["2"] }}>
        <If when={Boolean(props.task.command)}>
          <View style={{ marginBottom: SPACE["2"], gap: SPACE["1"] }}>
            <GroupTitle label={tr("rightSidebar.backgroundTasks.command")} style={{ paddingHorizontal: SPACE["1"] }} />
            <Mono testID="rsb-task-command" boxed text={props.task.command ?? ""} />
          </View>
        </If>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], marginBottom: SPACE["1"], paddingHorizontal: SPACE["1"] }}>
          <GroupTitle label={tr("rightSidebar.backgroundTasks.output")} />
          <If when={Boolean(tail()?.truncated)}>
            <Text style={{ fontSize: FONT["11"], color: ink.tertiary() }}>{tr("rightSidebar.backgroundTasks.outputTruncated")}</Text>
          </If>
        </View>
        <If when={Boolean(tail()?.content)} else={<Hint text={tr("rightSidebar.backgroundTasks.noOutput")} />}>
          <Mono testID="rsb-task-output" text={tail()?.content ?? ""} />
        </If>
      </Scroll>
    </View>
  );
}

function WorkflowDetail(props: { task: SessionTask }): JSX.Element {
  const file = signal<WorkflowFileSnapshot | null>(null);

  // The engine's own record adds logs and results to the live reports. It is written shortly after the end.
  const sessionId = computed(() => activeSession()?.serverSessionId ?? "");
  const taskId = computed(() => props.task.taskId ?? "");
  const hasEnded = computed(() => props.task.status !== "running");
  effect(() => startReading(sessionId(), taskId(), hasEnded()));

  function startReading(sessionId: string, taskId: string, ended: boolean): (() => void) | undefined {
    const creds = untracked(credentials);
    if (connectionMode() !== "real" || !creds || !sessionId || !taskId) return undefined;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (retries: number) => {
      fetchWorkflowProgress(creds, sessionId, taskId, undefined, refreshCurrentCredentials).then(
        (progress) => {
          if (closed) return;
          if (progress) file.set(progress);
          if (ended && retries > 0 && !isTerminalWorkflowFileStatus(progress?.status)) {
            timer = setTimeout(() => read(retries - 1), WORKFLOW_RETRY_MS);
          }
        },
        (err) => reportSilentError("sidebar.workflowProgress", err),
      );
    };
    read(ended ? 2 : 0);
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }

  const model = () =>
    buildWorkflowTreeModel({
      entries: props.task.workflowProgress,
      fileProgress: file(),
      taskStatus: props.task.status,
      usage: props.task.usage,
    });
  const text = () => props.task.summary ?? props.task.result ?? "";

  return (
    <View testID="rsb-task-workflow-detail" style={{ flex: 1, minHeight: 0 }}>
      <DetailHeader task={props.task} />
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE["2"] }}>
        <If
          when={model()}
          else={
            <If when={Boolean(text())} else={<Hint text={tr("rightSidebar.backgroundTasks.noProgress")} />}>
              <SelectableText
                text={text()}
                style={{ paddingHorizontal: SPACE["2"], fontSize: FONT.xs, lineHeight: 20, color: ink.secondary() }}
              />
            </If>
          }
        >
          {(tree) => <WorkflowProgressTree testID="rsb-task-workflow-tree" model={tree()} />}
        </If>
      </Scroll>
    </View>
  );
}
