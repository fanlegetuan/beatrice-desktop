/**
 * [INPUT]:  The tasks of Solo with their conversations, queues and tags, and the account's use of tokens.
 * [OUTPUT]: The sets `beatrice_helper` (look things up, name, archive and tag tasks, write to another task) and
 *           `beatrice_memory`, which the memory program of the server asks for earlier conversations.
 * [POS]:    `src/desktop-tools/`. Upstream: `lizi-mcps/src/lizi_xdtHelperMcpServer.ts`. As there, the tools stand behind
 *           `list_tools` and `call_tool`: described all at once they would cost every conversation their length.
 */
import type { Conversation, ToolProvider } from "../agent/desktop/providers";
import { done, failed, readInput, text, type ToolAnswer, type ToolDefinition } from "../agent/desktop/toolServer";
import type { QueuedFollowUpItem } from "../state/soloInteractionStore";
import type { TaskTagColor } from "../state/taskTagsStore";
import { fetchPersonalUsageHistory, fetchPersonalUsageTaskRanking } from "../transport/nodeP2Client";
import type { AgentEngine, SoloMessage, SoloSessionItem } from "../transport/types";
import { helperToolsDefinitions } from "./definitions/helperTools";
import { desktopToolsHost } from "./hostBridge";
import { reportSilentError } from "../utils/diagnostics";
import { queueEditor } from "./messageQueue";
import { asArguments, toolSet, type Run } from "./toolSet";

const MAX_TEXT = 4_000;
const kindOf = (engine: AgentEngine) => (engine === "codex" ? "codex" : "cc");
const iso = (ms: number) => new Date(ms).toISOString();
const linkTo = (id: string) => `beatrice://session/${encodeURIComponent(id)}`;
const shorten = (value: string, max = MAX_TEXT) => (value.length > max ? `${value.slice(0, max)}…` : value);

/** Tasks somebody wrote in; empty drafts are nobody's history. */
const known = (): SoloSessionItem[] => {
  const { messageCount, sessions } = desktopToolsHost();
  return sessions().filter((session) => session.purpose?.kind !== "review" && (!session.ephemeralDraft || messageCount(session.id) > 0));
};
const folderOf = (session: SoloSessionItem): string | null => {
  const { sessionWorkdir, workspaces } = desktopToolsHost();
  const project = workspaces().find((entry) => entry.id === session.workspaceId);
  return project ? sessionWorkdir(session, project) : null;
};
const timeOf = (session: SoloSessionItem) => desktopToolsHost().firstMessageAt(session.id) ?? session.updatedAt;

type Input = Record<string, unknown>;
const range = (input: Input): { from: number; to: number } | null => {
  const read = (value: unknown, otherwise: number) => (value === undefined ? otherwise : Date.parse(String(value)));
  const [from, to] = [read(input.from, -Infinity), read(input.to, Infinity)];
  return Number.isNaN(from) || Number.isNaN(to) ? null : { from, to };
};

function page<T>(items: readonly T[], input: Input, name: string): ToolAnswer {
  const start = Number(input.cursor ?? 0);
  if (!Number.isInteger(start) || start < 0) return failed("cursor 无效，请从头开始读取。", "INVALID_FILTER");
  const end = start + Number(input.limit);
  return done({ [name]: items.slice(start, end), hasMore: end < items.length, nextCursor: end < items.length ? String(end) : null });
}

function matching(input: Input): SoloSessionItem[] | ToolAnswer {
  const { workspaces } = desktopToolsHost();
  const when = range(input);
  if (!when) return failed("from / to 不是有效的时间。", "INVALID_FILTER");
  const wanted = input.session_ids as string[] | undefined;
  return known().filter(
    (session) =>
      (!wanted || wanted.includes(session.id)) &&
      (!input.workdir || folderOf(session) === input.workdir || workspaces().find((entry) => entry.id === session.workspaceId)?.rootUri === input.workdir) &&
      (!input.agent_kind || kindOf(session.engine) === input.agent_kind),
  );
}

/** A message as the parts upstream keeps in rows of their own. */
function partsOf(message: SoloMessage): Array<{ role: string; content: string }> {
  return [
    ...(message.thinking?.trim() ? [{ role: "thinking", content: message.thinking }] : []),
    ...(message.toolCalls ?? []).flatMap((call) => [
      { role: "tool_use", content: `${call.name}: ${call.input ? JSON.stringify(call.input) : call.summary}` },
      ...(call.output ? [{ role: "tool_result", content: call.output }] : []),
    ]),
    ...(message.content.trim() ? [{ role: message.role, content: message.content }] : []),
  ];
}

interface Hit {
  session: SoloSessionItem;
  message: SoloMessage;
  index: number;
  role: string;
  snippet: string;
  score: number;
}

/** Those that may have the words: the database is asked before any is read. What agents thought and did is not in its texts. */
async function withText(query: string, among: readonly SoloSessionItem[], roles: readonly string[]): Promise<readonly SoloSessionItem[]> {
  const { loadedMessages, readAhead, tasksContaining } = desktopToolsHost();
  const [word] = query.split(/\s+/).filter(Boolean);
  const some = word && roles.every((role) => role === "user" || role === "assistant") ? await tasksContaining(word) : null;
  const left = some ? among.filter(({ id }) => some.has(id) || loadedMessages(id)) : among;
  await readAhead(left.map(({ id }) => id));
  return left;
}

/** Texts with every word of the query, those with most of them first, then the latest. */
function search(query: string, among: readonly SoloSessionItem[], roles: readonly string[], when = { from: -Infinity, to: Infinity }): Hit[] {
  const { messagesBySession } = desktopToolsHost();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hits: Hit[] = [];
  for (const session of among) {
    for (const [index, message] of (messagesBySession()[session.id] ?? []).entries()) {
      if (message.createdAt < when.from || message.createdAt > when.to) continue;
      for (const { role, content } of partsOf(message)) {
        const lower = content.toLowerCase();
        if (!roles.includes(role) || !words.every((word) => lower.includes(word))) continue;
        const score = words.reduce((sum, word) => sum + lower.split(word).length - 1, 0) / Math.log2(content.length + 2);
        const at = Math.max(0, lower.indexOf(words[0]!) - 80);
        hits.push({ session, message, index, role, snippet: `${at > 0 ? "…" : ""}${content.slice(at, at + 240)}${at + 240 < content.length ? "…" : ""}`, score });
      }
    }
  }
  return hits.sort((a, b) => b.score - a.score || b.message.createdAt - a.message.createdAt);
}

const shownTag = (tag: { id: string; name: string; color: string }) => ({ id: tag.id, name: tag.name, color: tag.color, taskCount: Object.values(desktopToolsHost().sessionTagIds()).filter((ids) => ids.includes(tag.id)).length });

/** Changing many names is shown first; the token stands for exactly the changes that were shown. */
const tokenOf = (changes: unknown): string => {
  let hash = 5381;
  for (const char of JSON.stringify(changes)) hash = ((hash << 5) + hash + char.charCodeAt(0)) >>> 0;
  return `rename-${hash.toString(36)}`;
};

let made = 0;
/** A task of its own for a message from another one; the window stays where it is. */
function newTask(input: Input, from: SoloSessionItem | undefined): SoloSessionItem | string {
  const { messagesBySession, modelIdsOf, sessions, syncRealPersistence, workspaces } = desktopToolsHost();
  const wanted = input.working_dir ? String(input.working_dir).replace(/\/+$/, "") : null;
  const project = wanted ? workspaces().find((entry) => [entry.rootUri.replace(/\/+$/, ""), entry.name].includes(wanted)) : workspaces().find((entry) => entry.id === from?.workspaceId);
  if (!project) return wanted ? `找不到项目 ${wanted}。可用：${workspaces().map((entry) => entry.rootUri).join(", ")}` : "找不到当前任务所在的项目，请传 working_dir。";
  const engine = (input.agent_kind as AgentEngine | undefined) ?? from?.engine ?? "claude-code";
  const models = modelIdsOf(engine);
  const model = input.model ? String(input.model) : engine === from?.engine ? from.model : (models[0] ?? "");
  if (input.model && models.length > 0 && !models.includes(model)) return `模型 ${model} 不可用。可用：${models.join(", ")}`;
  const title = String(input.title ?? "").trim() || shorten(String(input.message).replace(/\s+/g, " ").trim(), 60);
  const session: SoloSessionItem = {
    id: `sess-handoff-${Date.now()}-${(made += 1)}`,
    workspaceId: project.id,
    title,
    engine,
    model,
    permissionMode: from?.permissionMode ?? "default",
    ...(input.effort ? { effort: String(input.effort) } : from?.effort && engine === from.engine ? { effort: from.effort } : {}),
    ...(input.fast === true ? { fastMode: true } : {}),
    pinned: false,
    updatedAt: Date.now(),
  };
  sessions.set([session, ...sessions()]);
  messagesBySession.set({ ...messagesBySession(), [session.id]: [] });
  syncRealPersistence(session.id);
  return session;
}

function hiddenTools(own: string): Record<string, Run> {
  const {
    archiveSoloSession,
    connectionMode,
    createTaskTag,
    credentials,
    isSessionActivelyStreaming,
    messageCount,
    messagesBySession,
    queuePausedBySession,
    queuedMessagesBySession,
    readAhead,
    refreshCurrentCredentials,
    renameSession,
    sendSoloMessage,
    sessionTagIds,
    sessions,
    steerActiveTurn,
    steerQueuedMessageAction,
    stopStreaming,
    tagsForSession,
    taskTags,
    toggleSessionTag,
    workspaces,
  } = desktopToolsHost();
  const here = () => sessions().find((session) => session.id === own);
  const find = (id: unknown) => known().find((session) => session.id === id);
  const missing = (id: unknown) => failed(`没有任务 ${String(id)}。用 list_sessions 查看现有任务。`, "NOT_FOUND");
  const withTask = (input: Input, run: (session: SoloSessionItem) => ToolAnswer | Promise<ToolAnswer>) => {
    const session = find(input.session_id);
    return session ? run(session) : missing(input.session_id);
  };
  const queueOf = (id: string) =>
    queueEditor<QueuedFollowUpItem>({
      read: () => queuedMessagesBySession()[id] ?? [],
      write: (items) => queuedMessagesBySession.set({ ...queuedMessagesBySession(), [id]: items }),
      mine: (item) => (item.origin?.kind ?? "user") === "user",
      withText: (item, body) => ({ ...item, text: body }),
      foreign: { code: "NOT_USER_MESSAGE", hint: "这条消息来自协同或自动化，不能在这里修改。" },
    });
  const shownQueue = (id: string) =>
    (queuedMessagesBySession()[id] ?? []).map((item, position) => ({ queued_message_id: item.id, position, source: item.origin?.kind ?? "user", content: item.text, consuming: false }));
  const setArchived = (input: Input, archived: boolean): ToolAnswer => {
    const ids = input.session_ids as string[];
    const unknown = ids.filter((id) => !find(id));
    if (unknown.length > 0) return failed(`这些任务不存在，没有改动任何任务：${unknown.join(", ")}`, "NOT_FOUND");
    if (archived && ids.includes(own)) return failed("不能归档正在进行的当前任务。", "INVALID_ARGS");
    const refused = ids.filter((id) => !archiveSoloSession(id, archived));
    return done({ session_ids: ids.filter((id) => !refused.includes(id)), ...(refused.length > 0 ? { refused, hint: "正在运行的任务不能归档，请先停止。" } : {}) });
  };
  const tagged = (input: Input, on: boolean): ToolAnswer => {
    const [tags, tasks] = [input.tag_ids as string[], (input.session_ids as string[] | undefined) ?? [own]];
    const unknown = [...tags.filter((id) => !taskTags().some((tag) => tag.id === id)), ...tasks.filter((id) => !find(id))];
    if (unknown.length > 0) return failed(`这些标签或任务不存在，没有改动：${unknown.join(", ")}`, "NOT_FOUND");
    for (const task of tasks) for (const tag of tags) if ((sessionTagIds()[task] ?? []).includes(tag) !== on) toggleSessionTag(task, tag);
    return done({ tasks: tasks.map((id) => ({ session_id: id, tags: tagsForSession(id).map(shownTag) })) });
  };
  const account = () => {
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) throw new Error("没有登录，查不到用量。");
    return creds;
  };

  return {
    get_current_session_id: () => (here() ? done({ session_id: own, sessionUrl: linkTo(own) }) : failed("当前调用没有绑定任务。", "NO_SESSION_CONTEXT")),
    get_usage_history: async (input) => done({ data: await fetchPersonalUsageHistory(account(), Number(input.days), refreshCurrentCredentials) }),
    get_usage_task_ranking: async (input) => done({ data: await fetchPersonalUsageTaskRanking(account(), String(input.start_date), String(input.end_date), refreshCurrentCredentials) }),
    set_current_session_title(input) {
      if (!here()) return failed("当前调用没有绑定任务。", "NO_SESSION_CONTEXT");
      const title = String(input.title).replace(/\s+/g, " ").trim();
      if (!title) return failed("标题不能为空。", "INVALID_ARGS");
      renameSession(own, title);
      return done({ session_id: own, title });
    },
    rename_sessions(input) {
      const changes = (input.changes as Array<Record<string, string>>).map((change) => ({ ...change, title: change.title!.replace(/\s+/g, " ").trim() })) as Array<{ session_id: string; title: string; expected_current_title?: string; expected_updated_at?: string }>;
      const planned = changes.map((change) => {
        const session = find(change.session_id);
        const conflict = !session
          ? "NOT_FOUND"
          : change.expected_current_title !== undefined && session.title !== change.expected_current_title
            ? "TITLE_CHANGED"
            : change.expected_updated_at !== undefined && Date.parse(change.expected_updated_at) !== session.updatedAt
              ? "SESSION_CHANGED"
              : null;
        return { session_id: change.session_id, current_title: session?.title ?? null, title: change.title, ...(conflict ? { conflict } : {}) };
      });
      const token = tokenOf(changes);
      if (planned.some((change) => change.conflict)) return failed("有改动不能执行，没有修改任何标题。", "PRECONDITION_FAILED", { changes: planned });
      if (input.dry_run !== false) return done({ dry_run: true, changes: planned, confirmation_token: token });
      if (input.confirmation_token !== token) return failed("请先用 dry_run 预览，再带上返回的 confirmation_token 执行。", "CONFIRMATION_REQUIRED");
      for (const change of changes) renameSession(change.session_id, change.title);
      return done({ changes: planned });
    },
    archive_sessions: (input) => setArchived(input, true),
    unarchive_sessions: (input) => setArchived(input, false),
    list_workdirs(input) {
      const folders = new Map<string, SoloSessionItem[]>();
      for (const session of known()) {
        const folder = folderOf(session);
        if (folder) folders.set(folder, [...(folders.get(folder) ?? []), session]);
      }
      const rows = [...folders].map(([workingDir, list]) => ({
        workingDir,
        sessionCount: list.length,
        firstSessionAt: Math.min(...list.map(timeOf)),
        lastSessionAt: Math.max(...list.map((session) => session.updatedAt)),
        agentKinds: [...new Set(list.map((session) => kindOf(session.engine)))],
      }));
      rows.sort((a, b) => (input.order === "asc" ? a.lastSessionAt - b.lastSessionAt : b.lastSessionAt - a.lastSessionAt));
      return page(rows.map((row) => ({ ...row, firstSessionAt: iso(row.firstSessionAt), lastSessionAt: iso(row.lastSessionAt) })), input, "workdirs");
    },
    list_sessions(input) {
      const [found, when] = [matching(input), range(input)];
      if (!Array.isArray(found)) return found;
      const rows = found.filter((session) => session.updatedAt >= when!.from && session.updatedAt <= when!.to).sort((a, b) => (input.order === "asc" ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt));
      return page(
        rows.map((session) => ({
          id: session.id,
          title: session.title,
          sessionUrl: linkTo(session.id),
          workingDir: folderOf(session),
          agentKind: kindOf(session.engine),
          model: session.model,
          status: session.archived ? "archived" : "active",
          isRunning: isSessionActivelyStreaming(session.id),
          createdAt: iso(timeOf(session)),
          updatedAt: iso(session.updatedAt),
          messageCount: messageCount(session.id),
          queuedCount: queuedMessagesBySession()[session.id]?.length ?? 0,
          tags: tagsForSession(session.id).map((tag) => tag.name),
        })),
        input,
        "sessions",
      );
    },
    async get_chat_history(input) {
      const [found, when] = [matching(input), range(input)];
      if (!Array.isArray(found)) return found;
      if (!input.session_ids && !input.workdir && !input.from && !input.to) return failed("请至少限定 session_ids、workdir 或时间范围之一。", "INVALID_FILTER");
      const roles = (input.roles as string[] | undefined) ?? ["user", "assistant"];
      await readAhead(found.map(({ id }) => id));
      const rows = found.flatMap((session) =>
        (messagesBySession()[session.id] ?? [])
          .filter((message) => message.createdAt >= when!.from && message.createdAt <= when!.to)
          .flatMap((message) =>
            partsOf(message)
              .filter((part) => roles.includes(part.role))
              .map((part) => ({ id: message.id, sessionId: session.id, sessionTitle: session.title, role: part.role, content: shorten(part.content), at: message.createdAt })),
          ),
      );
      rows.sort((a, b) => (input.order === "asc" ? a.at - b.at : b.at - a.at));
      return page(rows.map(({ at, ...row }) => ({ ...row, createdAt: iso(at) })), input, "messages");
    },
    async search_chat_history(input) {
      const [found, when] = [matching(input), range(input)];
      if (!Array.isArray(found)) return found;
      const roles = (input.roles as string[] | undefined) ?? ["user", "assistant"];
      const hits = search(String(input.query), await withText(String(input.query), found, roles), roles, when!);
      const around = Number(input.context_radius);
      return page(
        hits.map(({ session, message, index, role, snippet }) => ({
          messageId: message.id,
          sessionId: session.id,
          sessionTitle: session.title,
          sessionUrl: linkTo(session.id),
          workingDir: folderOf(session),
          role,
          createdAt: iso(message.createdAt),
          snippet,
          context: (messagesBySession()[session.id] ?? [])
            .slice(Math.max(0, index - around), index + around + 1)
            .filter((near) => near.content.trim())
            .map((near) => ({ id: near.id, role: near.role, content: shorten(near.content, 800), isHit: near.id === message.id })),
        })),
        input,
        "hits",
      );
    },
    list_session_queue: (input) =>
      withTask(input, (session) => done({ session_id: session.id, is_running: isSessionActivelyStreaming(session.id), queue_paused: queuePausedBySession()[session.id] === true, queue: shownQueue(session.id) })),
    update_session_queued_message: (input) => withTask(input, ({ id }) => queueOf(id).update(String(input.queued_message_id), String(input.message)) ?? done({ queued_message_id: input.queued_message_id })),
    cancel_session_queued_message: (input) => withTask(input, ({ id }) => queueOf(id).cancel(String(input.queued_message_id)) ?? done({ queued_message_id: input.queued_message_id })),
    move_session_queued_message: (input) =>
      withTask(input, ({ id }) => {
        const at = queueOf(id).move(String(input.queued_message_id), Number(input.position));
        return typeof at === "number" ? done({ queued_message_id: input.queued_message_id, position: at }) : at;
      }),
    steer_session_queued_message: (input) =>
      withTask(input, async ({ id }) => {
        const queue = queueOf(id);
        const found = queue.find(String(input.queued_message_id));
        if (queue.refused(found)) return found;
        await steerQueuedMessageAction(id, found.item.id);
        return done({ queued_message_id: found.item.id, delivery: (queuedMessagesBySession()[id] ?? []).some((item) => item.id === found.item.id) ? "queued" : "steered" });
      }),
    steer_session: (input) =>
      withTask(input, async ({ id }) => {
        if (id === own) return failed("不能给自己插话。", "INVALID_ARGS");
        if (!isSessionActivelyStreaming(id)) return failed("这个任务没有在运行，请用 send_to_session。", "NOT_RUNNING");
        return (await steerActiveTurn(String(input.message), [], id)) ? done({ session_id: id, delivery: "steered" }) : failed("没能确认插话是否送达。", "STEER_UNCERTAIN");
      }),
    stop_session_turn: (input) =>
      withTask(input, ({ id }) => {
        if (id === own) return failed("不能停止自己。", "INVALID_ARGS");
        if (!isSessionActivelyStreaming(id)) return done({ session_id: id, stop_outcome: "no-active-turn" });
        stopStreaming(id);
        return done({ session_id: id, stop_outcome: "requested" });
      }),
    list_task_tags: () => done({ tags: taskTags().map(shownTag) }),
    get_task_tags: (input) => done({ tasks: ((input.session_ids as string[] | undefined) ?? [own]).map((id) => ({ session_id: id, tags: tagsForSession(id).map(shownTag) })) }),
    find_tasks_by_tag(input) {
      const rows = known().filter((session) => (sessionTagIds()[session.id] ?? []).includes(String(input.tag_id)));
      const [offset, limit] = [Number(input.offset ?? 0), Number(input.limit ?? 50)];
      return done({ total: rows.length, tasks: rows.slice(offset, offset + limit).map((session) => ({ session_id: session.id, title: session.title, sessionUrl: linkTo(session.id) })) });
    },
    create_task_tag(input) {
      const tag = createTaskTag(String(input.name), input.color as TaskTagColor);
      return tag ? done({ tag: shownTag(tag) }) : failed("标签名不能为空。", "INVALID_ARGS");
    },
    add_task_tags: (input) => tagged(input, true),
    remove_task_tags: (input) => tagged(input, false),
    async send_to_session(input) {
      const target = input.target_session_id === undefined ? null : find(input.target_session_id);
      if (target === undefined) return missing(input.target_session_id);
      if (target?.id === own) return failed("不能把消息发给当前任务自己。", "INVALID_ARGS");
      if (target?.archived) return failed("目标任务已归档，请先取消归档。", "ARCHIVED");
      if (input.use_worktree === true) return failed("新任务暂不支持自动建 worktree，请去掉 use_worktree。", "UNSUPPORTED_CAPABILITY");
      const session = target ?? newTask(input, here());
      if (typeof session === "string") return failed(session, "INVALID_ARGS");
      const busy = isSessionActivelyStreaming(session.id);
      // Its start is not waited for: what goes wrong there is shown in that task.
      void sendSoloMessage(String(input.message), { sessionId: session.id, independent: true, literalText: true, background: true, delivery: "queue", attachments: [] }).catch((err) =>
        reportSilentError("helperTools.wakeSession", err),
      );
      return done({ target_session_id: session.id, sessionUrl: linkTo(session.id), target_title: session.title, agent_kind: session.engine, wake_kind: target ? (busy ? "queued" : "resumed") : "created" });
    },
  };
}

const ENTRY: ToolDefinition[] = [
  {
    name: "list_tools",
    description:
      "查看 beatrice_helper 有哪些工具。不传 category 返回各类的数量。" +
      "beatrice = 当前任务和用量（get_current_session_id / get_usage_history / get_usage_task_ranking）；" +
      "history = 查这台电脑上的任务和聊天记录（list_workdirs / list_sessions / get_chat_history 按条件取，search_chat_history 按关键词找，list_session_queue、标签查询）；" +
      "control = 改标题、归档、管理排队消息、插话、停止、打标签；" +
      "handoff = 把消息发给另一个已有任务，或新建一个任务（send_to_session）。" +
      "要多个 agent 分工协作请用 beatrice_orca 的 start_team / create_worker，不要用 handoff。给用户提到某个任务时，用返回的 sessionUrl 写成链接。",
    inputSchema: { type: "object", properties: { category: text("工具类目，不传时返回概览", { enum: ["beatrice", "control", "history", "handoff"] }) } },
  },
  {
    name: "call_tool",
    description: "调用 beatrice_helper 的一个工具。先用 list_tools 取得工具名和参数说明。返回 hasMore=true 时，带上 nextCursor 再次调用取下一页。",
    inputSchema: { type: "object", properties: { name: text("工具名"), args: { description: "工具参数（JSON 对象）" } }, required: ["name"] },
  },
];

function openHelper({ sessionId }: Conversation) {
  const runs = hiddenTools(sessionId);
  const set = toolSet(helperToolsDefinitions, runs);
  const offered = helperToolsDefinitions.filter((tool) => runs[tool.name]);
  return toolSet(ENTRY, {
    list_tools(input) {
      if (!input.category) {
        const names = [...new Set(offered.map((tool) => tool.category))];
        return done({ categories: names.map((name) => ({ name, tool_count: offered.filter((tool) => tool.category === name).length })), hint: "用 list_tools({category}) 查看某一类的工具" });
      }
      const own = new Set(offered.filter((tool) => tool.category === input.category).map((tool) => tool.name));
      return done({ category: input.category, tools: set.tools.filter((tool) => own.has(tool.name)), hint: "调用用 call_tool({name, args})。" });
    },
    call_tool(input) {
      const tool = set.tools.find((entry) => entry.name === input.name);
      if (!tool) return failed(`没有工具 ${String(input.name)}。用 list_tools 查看。`, "UNKNOWN_TOOL");
      const args = readInput(tool.inputSchema, asArguments(input.args));
      return args.ok ? set.call(tool.name, args.value as Input) : failed(args.message, "INVALID_ARGS", { schema: tool.inputSchema });
    },
  });
}

export const helperTools: ToolProvider = { name: "beatrice_helper", offer: () => ({}), open: openHelper };

export const sessionSearchTools: ToolProvider = {
  name: "beatrice_memory",
  asked: true,
  offer: () => ({}),
  open: () => ({
    tools: [{ name: "session_search", description: "", inputSchema: { type: "object", properties: { query: text(""), sessionId: text(""), role: text(""), limit: { type: "integer" } }, required: ["query"] } }],
    call: async (_name, input) => {
      const among = known().filter((session) => !input.sessionId || session.id === input.sessionId);
      const roles = input.role ? [String(input.role)] : ["user", "assistant"];
      const hits = search(String(input.query), await withText(String(input.query), among, roles), roles)
        .slice(0, Number(input.limit ?? 10))
        .map(({ session, message, role, snippet }) => ({ sessionId: session.id, messageId: message.id, role, snippet, ts: message.createdAt }));
      return done({ data: { hits, count: hits.length } });
    },
  }),
};
