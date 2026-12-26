/**
 * [INPUT]:  The automations of Solo and their runs.
 * [OUTPUT]: The set `beatrice_scheduler`: look at them, make, change, pause, run and delete them.
 * [POS]:    `src/desktop-tools/`. Upstream: `lizi-mcps/src/cindy_schedulerMcpServer.ts`. Making and changing are described
 *           here: this scheduler has no worktrees, script protocol or Feishu messages.
 */
import type { Conversation, ToolProvider } from "../agent/desktop/providers";
import { done, failed, flag, integer, text, type ToolAnswer, type ToolDefinition } from "../agent/desktop/toolServer";
import { nextCronAt } from "../protocol/cronSchedule";
import type { WebhookWish } from "../protocol/soloWebhook";
import { isTimeZone, localTimeZone } from "../protocol/timeZones";
import type { SchedulerRunRecord } from "../state/schedulerHostStore";
import { execWorkspaceShell } from "../transport/nodeM3Client";
import { MIN_INTERVAL_MS, validateAutomationConfig } from "../protocol/capabilityGates";
import type { AgentEngine, SoloAutomationItem } from "../transport/types";
import { reportSilentError } from "../utils/diagnostics";
import { schedulerDefinitions } from "./definitions/scheduler";
import { desktopToolsHost } from "./hostBridge";
import { toolSet } from "./toolSet";

const FIELDS = {
  name: text("展示名（列表和通知里出现）", { minLength: 1 }),
  prompt: text("触发时发给 agent 的消息。executionMode=script 时不用传。", { minLength: 1 }),
  cronExpr: text('5 段 cron：分 时 日 月 周，按 timezone 的时间算。例 "0 9 * * *"（每天 9 点）、"*/15 * * * *"（每 15 分钟）、"0 9 * * 1-5"（工作日 9 点）', { minLength: 1 }),
  timezone: text('cronExpr 所用时区的 IANA 名称，例 "Asia/Shanghai"、"America/New_York"。不传就是用户电脑所在的时区；用户说的是别的时区时直接传那个时区，不要自己换算。'),
  intervalMs: { type: ["integer", "null"], minimum: MIN_INTERVAL_MS, description: "相对间隔毫秒，至少 60000。设置后优先于 cronExpr：上一次运行结束后再等这么久；首次从创建时算起。例：每 10 分钟传 600000。null 改回按 cronExpr。" },
  webhookTrigger: {
    type: ["object", "null"],
    description: "由外部事件触发，不再按时间触发。保存后需要用户在「自动化」详情的「连接设置」里取得接收地址和签名密钥并填到发送方，你不能代办，也不要索要密钥。null 取消事件触发。",
    properties: {
      source: { type: "string", enum: ["github", "generic"], description: "github = GitHub 仓库的 Webhook；generic = 其他能对正文做 HMAC-SHA256 签名的发送方" },
      events: { type: "array", items: { type: "string" }, maxItems: 20, description: "只接收这些事件，例 pull_request.closed；空数组接收全部" },
    },
    required: ["source", "events"],
  },
  recurring: flag("true=循环触发；false=触发一次后停用"),
  manual: flag("true 关闭定时，只能手动运行；与 webhookTrigger 一起用时由事件触发"),
  agentKind: text("用哪个 agent 执行", { enum: ["claude-code", "codex"] }),
  model: text("模型 id；不传用该 agent 的默认模型，绑定会话时沿用会话的模型"),
  effort: text("思考强度；不传用默认", { enum: ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"] }),
  workingDir: text("在哪个项目里运行：项目地址或名称。不传就是当前会话所在的项目。"),
  targetSessionId: text("每次都在这个已有会话里运行。跟进当前对话请用 bindToCurrentSession。"),
  bindToCurrentSession: flag("true=每次都在当前这个对话里运行"),
  persistentSession: flag("true=第一次新建会话，以后每次都在那个会话里继续"),
  silentWhenIdle: flag("true=没有需要处理的内容时不通知用户（agent 回复 NOOP）。提醒类任务不要开。"),
  executionMode: text("agent（默认）= 启动 agent 执行 prompt；script = 直接在 Server 的项目目录里运行一条命令，不用模型", { enum: ["agent", "script"] }),
  scriptConfig: {
    type: "object",
    description: "executionMode=script 时必填。退出码 0 或 2 算成功，输出记进运行历史。",
    properties: { command: text("用 shell 运行的命令", { minLength: 1 }), timeoutMs: integer("超时毫秒，不传不限时", { minimum: 1 }) },
    required: ["command"],
  },
  expireAt: integer("Unix 毫秒时间戳，到期后不再自动触发"),
} as const;

const only = (names: ReadonlyArray<keyof typeof FIELDS>) => Object.fromEntries(names.map((name) => [name, FIELDS[name]]));
const ERRORS = " 错误码：`NOT_FOUND` = 没有这个任务；`INVALID_PARAMS` = 参数不对，按提示修正。";

/** Ours take the place of upstream's descriptions of the same name. */
const OWN: Record<string, ToolDefinition> = {
  schedule_create: {
    name: "schedule_create",
    description:
      '创建一条自动化任务。例：用户说「每天早上 9 点跑 /standup」→ cronExpr="0 9 * * *", recurring=true, prompt="/standup"。' +
      "用户主动让你建任务时，凡是用户没说清、又会实质影响任务行为的参数（触发时间和频率、执行内容里的关键对象等），先问清再创建，不要自作主张填默认值；用户已经说清的不重复问。" +
      "跟进当前这条对话就传 bindToCurrentSession=true。轮询类任务（有新内容才处理）创建后再用 schedule_set_pre_run_hook 加前置检查，没有新内容时不启动 agent。" +
      "触发方式三选一：固定时刻用 cronExpr，上次结束后隔多久用 intervalMs，外部事件用 webhookTrigger。" +
      "任务由用户电脑上的客户端触发，客户端没开时不会运行。" +
      ERRORS,
    inputSchema: { type: "object", properties: only(Object.keys(FIELDS) as Array<keyof typeof FIELDS>), required: ["name", "recurring"] },
  },
  schedule_update: {
    name: "schedule_update",
    description: "修改一条自动化任务，只改传入的字段。暂停和恢复用 schedule_pause / schedule_resume。用户没说清要改成什么时先问，不要顺手改别的字段。" + ERRORS,
    inputSchema: {
      type: "object",
      properties: { id: text("任务 id", { minLength: 1 }), ...only(Object.keys(FIELDS) as Array<keyof typeof FIELDS>), expireAt: { type: ["integer", "null"], description: "到期时间（Unix 毫秒）；null 清除" } },
      required: ["id"],
    },
  },
  schedule_set_pre_run_hook: {
    name: "schedule_set_pre_run_hook",
    description:
      "给一条任务设置前置检查：每次触发前先在 Server 的项目目录里运行这条命令。退出码 0 = 继续运行；2 = 跳过这一次，不启动 agent；其他退出码 = 阻止这一次并记为失败。" +
      "设置时会立即试运行一次并返回结果，结果不符合预期就改了再设。脚本较长时先把脚本文件写进项目，这里只传运行它的命令。command 传空字符串取消检查。SSH 项目不支持。" +
      ERRORS,
    inputSchema: { type: "object", properties: { scheduleId: text("任务 id", { minLength: 1 }), command: text("检查命令") }, required: ["scheduleId", "command"] },
  },
};

type Change = Omit<Partial<SoloAutomationItem>, "webhook"> & { webhook?: WebhookWish };

const ranOnce = (item: SoloAutomationItem) => item.runOnce === true && !item.enabled && !Number.isNaN(Date.parse(item.lastRunAt ?? ""));
const expired = (item: SoloAutomationItem) => ranOnce(item) || (item.expiresAt !== undefined && Date.now() >= item.expiresAt);
const statusOf = (item: SoloAutomationItem) => (expired(item) ? "expired" : item.enabled ? "active" : "paused");
const isManual = (item: SoloAutomationItem) => item.triggerMode !== undefined && item.triggerMode !== "automatic";

function shown(item: SoloAutomationItem) {
  const { nextIntervalAt, schedulerPreRunHooks } = desktopToolsHost();
  const status = statusOf(item);
  const next = status !== "active" || isManual(item) ? null : item.intervalMs !== undefined ? nextIntervalAt(item) : nextCronAt(item.cron, new Date(), item.timezone);
  const last = Date.parse(item.lastRunAt ?? "");
  const hook = schedulerPreRunHooks()[item.id];
  return {
    id: item.id,
    name: item.name,
    executionMode: item.mode,
    ...(item.mode === "script" ? { scriptConfig: { command: item.prompt, ...(item.timeoutSeconds ? { timeoutMs: item.timeoutSeconds * 1000 } : {}) } } : { prompt: item.prompt }),
    cronExpr: item.cron,
    timezone: item.timezone ?? localTimeZone(),
    intervalMs: item.intervalMs ?? null,
    webhookTrigger: item.triggerMode === "webhook" && item.webhook ? { source: item.webhook.source, events: item.webhook.events } : null,
    recurring: item.runOnce !== true,
    manual: isManual(item),
    agentKind: item.engine,
    model: item.model ?? null,
    effort: item.effort ?? null,
    workingDir: item.workspaceUri,
    targetSessionId: item.boundSessionId ?? null,
    persistentSession: item.runSessionMode === "persistent",
    silentWhenIdle: item.silentIfNoop === true,
    preRunHook: hook ? { command: hook } : null,
    expireAt: item.expiresAt ?? null,
    status,
    lastFiredAt: Number.isNaN(last) ? null : last,
    nextFireAt: next !== null && (item.expiresAt === undefined || next < item.expiresAt) ? next : null,
  };
}

const shownRun = (run: SchedulerRunRecord) => ({
  id: run.id,
  scheduleId: run.scheduleId,
  status: run.status,
  firedAt: run.startedAt,
  finishedAt: run.finishedAt ?? null,
  sessionId: run.sessionId ?? null,
  model: run.resolvedModel ?? null,
  exitCode: run.exitCode ?? null,
  preRunHookResult: run.preCheckResult ? { decision: run.preCheckResult === "failed" ? "block" : run.preCheckResult === "skipped" ? "skip" : "allow" } : null,
  output: run.output,
});

function openTools({ sessionId, engine: ownEngine }: Conversation) {
  const {
    assertPreRunHookCommandSyntax,
    classifyPreRunHookExit,
    connectionMode,
    createAutomationAction,
    credentials,
    modelIdsOf,
    patchAutomation,
    refreshCurrentCredentials,
    removeAutomation,
    runAutomationNow,
    runOfTurn,
    schedulerPreRunHooks,
    schedulerRuns,
    sessions,
    setRunAttention,
    setSchedulePreRunHook,
    soloAutomations,
    workspaces,
  } = desktopToolsHost();
  const find = (id: unknown) => soloAutomations().find((item) => item.id === id);
  const missing = (id: unknown) => failed(`没有 id 为 ${String(id)} 的任务。用 schedule_list 查看现有任务。`, "NOT_FOUND");
  const withItem = (id: unknown, run: (item: SoloAutomationItem) => ToolAnswer | Promise<ToolAnswer>) => {
    const item = find(id);
    return item ? run(item) : missing(id);
  };
  const here = () => workspaces().find((project) => project.id === sessions().find((session) => session.id === sessionId)?.workspaceId);

  /** The fields of an automation the input speaks of, or what is wrong with them. */
  function read(input: Record<string, unknown>, before?: SoloAutomationItem): Change | string {
    const patch: Change = {};
    if (input.timezone !== undefined) {
      const zone = String(input.timezone).trim();
      if (!isTimeZone(zone)) return `不认识的时区 ${zone}，请传 IANA 名称，例如 Asia/Shanghai。`;
      patch.timezone = zone;
    }
    if (input.intervalMs !== undefined) patch.intervalMs = input.intervalMs === null ? undefined : Number(input.intervalMs);
    if (input.name !== undefined) patch.name = String(input.name).trim();
    if (input.prompt !== undefined) patch.prompt = String(input.prompt).trim();
    if (input.cronExpr !== undefined) patch.cron = String(input.cronExpr).trim();
    if (input.recurring !== undefined) patch.runOnce = input.recurring === false;
    if (input.manual !== undefined) patch.triggerMode = input.manual === true ? (before?.triggerMode === "webhook" ? "webhook" : "manually") : "automatic";
    if (input.webhookTrigger === null) {
      if (before?.triggerMode === "webhook" || patch.triggerMode === "webhook") patch.triggerMode = input.manual === false ? "automatic" : "manually";
    } else if (input.webhookTrigger !== undefined) {
      if (input.manual === false) return "webhookTrigger 和 manual:false 不能一起用：事件触发的任务不按时间运行。";
      patch.triggerMode = "webhook";
      patch.webhook = input.webhookTrigger as WebhookWish;
    }
    if (input.agentKind !== undefined) patch.engine = input.agentKind as AgentEngine;
    if (input.model !== undefined) patch.model = String(input.model).trim();
    if (input.effort !== undefined) patch.effort = String(input.effort);
    if (input.silentWhenIdle !== undefined) patch.silentIfNoop = input.silentWhenIdle === true;
    if (input.expireAt !== undefined) patch.expiresAt = input.expireAt === null ? undefined : Number(input.expireAt);
    if (input.workingDir !== undefined) {
      const wanted = String(input.workingDir).replace(/\/+$/, "");
      const project = workspaces().find((entry) => [entry.rootUri.replace(/\/+$/, ""), entry.name].includes(wanted));
      if (!project) return `找不到项目 ${wanted}。可用：${workspaces().map((entry) => entry.rootUri).join(", ")}`;
      patch.workspaceUri = project.rootUri;
    }
    const bound = input.bindToCurrentSession === true ? sessionId : input.targetSessionId;
    if (bound !== undefined) {
      const session = sessions().find((entry) => entry.id === bound && !entry.archived);
      if (!session) return input.bindToCurrentSession === true ? "当前会话不能绑定（它不是 Solo 任务，或已归档）。" : `没有会话 ${String(bound)}。`;
      patch.runSessionMode = "bound";
      patch.boundSessionId = session.id;
      patch.engine = session.engine;
      patch.workspaceUri = workspaces().find((entry) => entry.id === session.workspaceId)?.rootUri ?? patch.workspaceUri;
    } else if (input.persistentSession !== undefined) {
      patch.runSessionMode = input.persistentSession === true ? "persistent" : "fresh";
      patch.boundSessionId = undefined;
    }
    if (input.executionMode !== undefined) patch.mode = input.executionMode as "agent" | "script";
    const script = input.scriptConfig as { command: string; timeoutMs?: number } | undefined;
    if (script) {
      patch.prompt = script.command.trim();
      patch.timeoutSeconds = script.timeoutMs ? Math.ceil(script.timeoutMs / 1000) : undefined;
    }
    return patch;
  }

  function problemOf(item: Omit<SoloAutomationItem, "webhook"> & Pick<Change, "webhook">): string | null {
    if (item.model && item.mode === "agent" && modelIdsOf(item.engine).length > 0 && !modelIdsOf(item.engine).includes(item.model)) {
      return `模型 ${item.model} 不可用。${item.engine} 可用的模型：${modelIdsOf(item.engine).join(", ")}`;
    }
    const checked = validateAutomationConfig({ ...item, boundSessionExists: sessions().some((session) => session.id === item.boundSessionId && !session.archived), preRunHook: schedulerPreRunHooks()[item.id] });
    return checked.ok ? null : checked.error;
  }

  return toolSet(
    schedulerDefinitions.map((definition) => OWN[definition.name] ?? definition),
    {
      schedule_list: (input) => {
        const items = soloAutomations().map(shown);
        return done({ data: input.status ? items.filter((item) => item.status === input.status) : items });
      },
      schedule_get: (input) => {
        const item = find(input.id);
        return done({ data: item ? shown(item) : null });
      },
      schedule_list_runs: (input) =>
        done({
          data: schedulerRuns()
            .filter((run) => run.scheduleId === input.scheduleId)
            .slice(0, Number(input.limit ?? 50))
            .map(shownRun),
        }),
      schedule_create(input) {
        const patch = read(input);
        if (typeof patch === "string") return failed(patch, "INVALID_PARAMS");
        const item = { id: "", name: "", engine: ownEngine, mode: "agent" as const, cron: "", prompt: "", enabled: true, ...patch, workspaceUri: patch.workspaceUri ?? here()?.rootUri ?? "awb://default" };
        const problem = problemOf(item);
        if (problem) return failed(problem, "INVALID_PARAMS");
        const made = createAutomationAction({ ...item, boundSessionExists: true });
        if (!made.ok) return failed(made.error, "INVALID_PARAMS");
        return done({ data: shown(soloAutomations()[0]!) });
      },
      schedule_update: (input) =>
        withItem(input.id, (item) => {
          const patch = read(input, item);
          if (typeof patch === "string") return failed(patch, "INVALID_PARAMS");
          // The model of one agent means nothing to the other.
          if (patch.engine && patch.engine !== item.engine && !patch.model) patch.model = undefined;
          const problem = problemOf({ ...item, ...patch });
          if (problem) return failed(problem, "INVALID_PARAMS");
          patchAutomation(item.id, patch);
          return done({ data: shown(find(item.id)!) });
        }),
      schedule_set_pre_run_hook: (input) =>
        withItem(input.scheduleId, async (item) => {
          const command = String(input.command).trim();
          if (!command) {
            setSchedulePreRunHook(item.id, "");
            return done({ data: { scheduleId: item.id, command: null } });
          }
          if (item.workspaceUri.startsWith("ssh://")) return failed("SSH 项目不支持前置检查。", "INVALID_PARAMS");
          const creds = credentials();
          if (connectionMode() !== "real" || !creds) return failed("没有登录，不能试运行。", "SCHEDULER_NOT_READY");
          const syntax = await assertPreRunHookCommandSyntax({ mode: "real", creds, workspaceUri: item.workspaceUri, command, refreshToken: refreshCurrentCredentials });
          if (!syntax.ok) return failed(syntax.error, "INVALID_PARAMS");
          const tried = await execWorkspaceShell(creds, item.workspaceUri, command, refreshCurrentCredentials);
          const verdict = classifyPreRunHookExit(tried.exitCode, tried.timedOut, tried.error);
          const test = { decision: verdict === "failed" ? "block" : verdict === "skipped" ? "skip" : "allow", exitCode: tried.exitCode, stdout: tried.stdout.slice(-2_000), stderr: (tried.stderrTail || tried.error || "").slice(-2_000) };
          if (verdict === "failed") return failed("试运行没有通过，检查没有保存。修好命令后再设置。", "INVALID_PARAMS", { test });
          setSchedulePreRunHook(item.id, command);
          return done({ data: { scheduleId: item.id, command, test } });
        }),
      schedule_pause: (input) =>
        withItem(input.id, (item) => {
          patchAutomation(item.id, { enabled: false });
          return done({ data: shown(find(item.id)!) });
        }),
      schedule_resume: (input) =>
        withItem(input.id, (item) => {
          if (item.expiresAt !== undefined && Date.now() >= item.expiresAt) return failed("任务已到期，先用 schedule_update 修改 expireAt。", "INVALID_PARAMS");
          patchAutomation(item.id, { enabled: true });
          return done({ data: shown(find(item.id)!) });
        }),
      schedule_run_now: (input) =>
        withItem(input.id, (item) => {
          const before = new Set(schedulerRuns().map((run) => run.id));
          // It may be told to run in the very conversation that asks, and would then wait for itself.
          void runAutomationNow(item).catch((err) => reportSilentError("schedulerTools.runNow", err));
          return done({ data: { runId: schedulerRuns().find((run) => !before.has(run.id))?.id ?? null } });
        }),
      schedule_silence_current_run: (input) => attention(input, "silent"),
      schedule_notify_current_run: (input) => attention(input, "notify"),
      schedule_delete: (input) =>
        withItem(input.id, (item) => {
          removeAutomation(item.id);
          return done({ data: { id: item.id, deleted: true } });
        }),
    },
  );

  function attention(input: Record<string, unknown>, kind: "silent" | "notify"): ToolAnswer {
    const run = input.runId ? schedulerRuns().find((entry) => entry.id === input.runId && entry.status === "running") : runOfTurn(sessionId);
    if (!run) return failed("当前会话没有正在进行的自动化运行。", "NOT_FOUND");
    setRunAttention(run.id, kind);
    return done({ data: { runId: run.id, [kind === "silent" ? "silenced" : "notify"]: true } });
  }
}

export const schedulerTools: ToolProvider = { name: "beatrice_scheduler", offer: () => ({}), open: openTools };
