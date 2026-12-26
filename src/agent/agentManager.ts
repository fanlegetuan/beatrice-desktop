import {
  assertSafeRelativePath,
  awbServerWorkdir,
  parseAwbWorkdir,
  parseSshProjectWorkingDir,
} from "../protocol/awbProfile";
import { liveSessionNeedsModelRebuild, reconcileSessionModel } from "../protocol/sessionModelStale";
import {
  createNodeSession,
  createNodeWorkspace,
  fetchAgentCapabilities,
  getNodeSession,
  getNodeWorkspace,
  setNodeSessionEngine,
  setNodeSessionResume,
  setSshTarget,
  type RefreshTokenFn,
} from "../transport/nodeClient";
import type { AwbSessionCredentials, PermissionMode, SoloSessionItem } from "../transport/types";
import {
  buildClaudeCustomMcpWire,
  buildCodexCustomMcpConfigOverrides,
  localMcpPrograms,
  type CustomMcpServerConfig,
} from "./desktop/customMcpWire";
import type { BuiltinToolsState } from "../state/settingsP1Store";
import { reportSilentError } from "../utils/diagnostics";
import { operatorGetFile, operatorPutFile } from "../transport/nodeM3/workspaceFsApi";
import { probeImageToolAttach } from "../transport/nodeP2Client";
import { listNodePlugins } from "../transport/nodeM3/skillsPluginsApi";
import { agentPrompt } from "./agentPrompt";
import { CLAUDE_OWN_OUTPUT_TOOLS, claudeEnvironment, claudeModelNames } from "./claudeEnvironment";
import { openCallbackBridge, type CallbackBridge } from "./desktop/callbackBridge";
import { newDesktopSessionId, openDesktopSession, type DesktopSession } from "./desktop/desktopSession";
import { HOST_SERVER, hostToolServer } from "./desktop/hostTools";
import { ensureDesktopToolsLoaded, offeredTools, type OfferedTools } from "./desktop/providers";
import { PROXY_COMMAND, proxyArgs } from "./desktop/toolServer";
import { memoryScope, readMemoryIndex } from "./serverMemory";
import { attachSoloTeamTools } from "./soloTeamTools";
import {
  DEFAULT_AWB_CLAUDE_BIN,
  type AgentApprovalResolution,
  type AgentEvent,
  type AgentRuntimeHandle,
  type connectNodeSocketWithRefresh,
  type ModelPicture,
} from "./types";

interface RuntimeEventSink {
  onSessionBound: (patch: { serverSessionId: string; resumeId?: string | null; model?: string }) => void;
  onEvent: (event: AgentEvent) => void;
  isOwned?: () => boolean;
}

interface RuntimeOwnerRef {
  epoch: number;
  gen: number;
  creds: AwbSessionCredentials;
  refreshToken?: RefreshTokenFn;
  registered: boolean;
}

interface TrackedRuntime {
  handle: AgentRuntimeHandle;
  configFingerprint: string;
  sink: RuntimeEventSink;
  owner: RuntimeOwnerRef;
}

/** Codex gives up on a tool after a minute otherwise; remote commands and questions to the user take longer. */
const CODEX_TOOL_TIMEOUT_SEC = 600;

const liveRuntimes = new Map<string, TrackedRuntime>();
const cachedClaudeBinByNode = new Map<string, string>();
const CLAUDE_START_META_TTL_MS = 60_000;
const claudeStartMetaCache = new Map<
  string,
  {
    expiresAt: number;
    imgProbe: { available: boolean };
    plugins: Awaited<ReturnType<typeof listNodePlugins>>;
  }
>();

function readCachedClaudeStartMeta(key: string) {
  const entry = claudeStartMetaCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    claudeStartMetaCache.delete(key);
    return null;
  }
  return entry;
}

function writeCachedClaudeStartMeta(
  key: string,
  imgProbe: { available: boolean },
  plugins: Awaited<ReturnType<typeof listNodePlugins>>,
): void {
  claudeStartMetaCache.set(key, {
    expiresAt: Date.now() + CLAUDE_START_META_TTL_MS,
    imgProbe,
    plugins,
  });
}

export function invalidateAgentStartMetaCache(): void {
  claudeStartMetaCache.clear();
}

let globalAgentEpoch = 0;
const sessionStartupGen = new Map<string, number>();
let testConnectSocketOverride: typeof connectNodeSocketWithRefresh | undefined;

/** Test-only WebSocket connector override for deterministic simulated Claude/Codex stream tests. */
export function setAgentConnectSocketForTesting(
  connector: typeof connectNodeSocketWithRefresh | undefined,
): void {
  testConnectSocketOverride = connector;
}

function nextSessionGen(sessionId: string): number {
  const next = (sessionStartupGen.get(sessionId) ?? 0) + 1;
  sessionStartupGen.set(sessionId, next);
  return next;
}

function isStartupCancelled(sessionId: string, epoch: number, gen: number): boolean {
  return epoch !== globalAgentEpoch || sessionStartupGen.get(sessionId) !== gen;
}

function normalizeWireEngine(raw: string | undefined): "claude-code" | "codex" {
  return raw === "codex" ? "codex" : "claude-code";
}

export interface SoloRuntimePreferences {
  compactionPct?: number;
  memoryEnabled?: boolean;
  claudeMemoryEnabled?: boolean;
  codexMemoryEnabled?: boolean;
  /** Model of Claude Code's subagents; empty leaves it to the agent. */
  subagentModel?: string;
  builtinTools?: BuiltinToolsState;
  silentEncryptedRetry?: boolean;
}

const SSH_TOOL_DISABLED_NOTE =
  "用户已在设置 → 工具关闭「SSH 远程命令」，当前无法操作远程项目文件。需要操作时请告知用户开启开关并新建或重启会话。";

/** Asked about it, an agent would otherwise claim to have what it knows by name only. */
const DOCS_TOOL_DISABLED_NOTE = "用户已在设置 → 工具关闭「文档工坊」，本会话没有 beatrice_docs 工具。";

/**
 * An `ssh://` project runs in an empty scratch directory on the node. Without this note the agent edits
 * files there and reports success on a project it never touched (upstream `awb-cc.ts` / `codex-cc.ts`).
 */
function sshProjectNote(workspaceRootUri: string, sshToolMounted: boolean): string | null {
  const target = parseSshProjectWorkingDir(workspaceRootUri);
  if (!target) return null;
  return [
    `本项目的文件在远程主机 ${target.host} 的 ${target.dir} 目录下，不在你的当前工作目录里。`,
    sshToolMounted
      ? "读写这些文件必须用 beatrice_ssh 的 ssh_read / ssh_write / ssh_edit / ssh_list / ssh_glob / ssh_grep，命令用 ssh_exec；这些工具已经默认指向本项目的主机和目录。"
      : SSH_TOOL_DISABLED_NOTE,
    "你自己的文件和命令工具（Read / Write / Edit / Glob / Grep / Bash、shell、apply_patch）作用在服务端的一个临时目录上，对本项目文件无效 —— 用它们不会报错，但改不到任何东西。临时目录只适合放草稿和下载的文件。",
    "用户在对话框里拖入或粘贴的附件会上传到这个临时目录的 uploads/ 下，用你自己的读文件工具按相对路径打开（不是 ssh_read，它们不在远程主机上）。",
  ].join("\n");
}

const SSH_READING_TOOLS = ["ssh_read", "ssh_list", "ssh_glob", "ssh_grep"] as const;
/** What Claude may use in a conversation that changes nothing; asking for anything else is refused. */
const READING_TOOLS: readonly string[] = ["Read", "Glob", "Grep", "LS", "NotebookRead", ...SSH_READING_TOOLS.map((tool) => `mcp__beatrice_ssh__${tool}`)];
const READ_ONLY_CODEX_CONFIG: Record<string, unknown> = {
  web_search: "disabled",
  "features.apps": false,
  "features.hooks": false,
  "features.multi_agent": false,
  "features.remote_plugin": false,
};
const READ_ONLY_TURN = {
  userSystemPrompt: undefined,
  customMcpServers: undefined,
  runtimePrefs: { memoryEnabled: false, claudeMemoryEnabled: false, codexMemoryEnabled: false } as SoloRuntimePreferences,
};

function sshReadingNote(workspaceRootUri: string): string | null {
  const target = parseSshProjectWorkingDir(workspaceRootUri);
  if (!target) return null;
  return `本项目的文件在远程主机 ${target.host} 的 ${target.dir} 目录下，不在你的当前工作目录里。读取它们只能用 beatrice_ssh 的 ${SSH_READING_TOOLS.join(" / ")}，这些工具已经默认指向本项目的主机和目录。`;
}

/**
 * Pure builder translating App Settings (`compactionPct`, memory switches, built-in tools &
 * computer use preferences) into verified Execution Node `/cc-mgr` & `/codex-app-server` launch
 * parameters matching upstream `awb-cc.ts` and `codex-cc.ts`.
 */
export function buildSoloRuntimeLaunchConfig(input: {
  serverSessionId: string;
  workspaceRootUri: string;
  /** The working directory on the server. */
  cwd?: string;
  userSystemPrompt?: string;
  customMcpServers?: readonly CustomMcpServerConfig[];
  prefs?: SoloRuntimePreferences;
  /** From the callback bridge of a Codex conversation. */
  callbackEnv?: Record<string, string>;
  offered?: Pick<OfferedTools, "programs" | "instructions">;
  /** Nothing is mounted then but what an SSH project is read with. */
  readOnly?: boolean;
}): {
  claudeEnv: Record<string, string>;
  claudeAutoMemoryEnabled?: boolean;
  claudeMcpServers: Record<string, Record<string, unknown>>;
  codexConfigOverrides: Record<string, unknown>;
  /** What the user switched off stays off, also where a settings file on the server brings it along. */
  claudeDisallowedTools: string[];
  effectiveSystemPrompt?: string;
} {
  const prefs = input.prefs ?? {};
  const claudeEnv: Record<string, string> = {};
  const claudeMcpServers: Record<string, Record<string, unknown>> = input.customMcpServers?.length
    ? { ...buildClaudeCustomMcpWire(input.customMcpServers) }
    : {};
  const codexConfigOverrides: Record<string, unknown> = input.customMcpServers?.length
    ? { ...buildCodexCustomMcpConfigOverrides(input.customMcpServers) }
    : {};

  /** A program of the server that both engines start for the session. */
  const mount = (name: string, command: string, args: readonly string[] | ((kind: "claude-code" | "codex") => readonly string[])): void => {
    const of = (kind: "claude-code" | "codex") => [...(typeof args === "function" ? args(kind) : args)];
    claudeMcpServers[name] = { type: "stdio", command, args: of("claude-code") };
    codexConfigOverrides[`mcp_servers.${name}.command`] = command;
    codexConfigOverrides[`mcp_servers.${name}.args`] = of("codex");
    codexConfigOverrides[`mcp_servers.${name}.tool_timeout_sec`] = CODEX_TOOL_TIMEOUT_SEC;
  };
  /** Tools of this computer. Claude's connection carries the questions; Codex has to be told where to put them. */
  const mountDesktop = (name: string, args: readonly string[] = proxyArgs(name)): void => {
    claudeMcpServers[name] = { type: "stdio", command: PROXY_COMMAND, args: [...args] };
    if (!input.callbackEnv) return;
    mount(name, PROXY_COMMAND, args);
    codexConfigOverrides[`mcp_servers.${name}.env`] = { ...input.callbackEnv };
  };
  for (const id of localMcpPrograms(input.customMcpServers ?? []).keys()) mountDesktop(id);

  if (typeof prefs.compactionPct === "number" && Number.isFinite(prefs.compactionPct)) {
    const pct = Math.max(50, Math.min(95, Math.round(prefs.compactionPct)));
    claudeEnv.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = String(pct);
  }
  if (prefs.subagentModel) claudeEnv.CLAUDE_CODE_SUBAGENT_MODEL = prefs.subagentModel;
  if (prefs.silentEncryptedRetry !== undefined) {
    claudeEnv.BEATRICE_SILENT_ENCRYPTED_RETRY = prefs.silentEncryptedRetry ? "1" : "0";
  }

  let claudeAutoMemoryEnabled: boolean | undefined;
  const scopeKey = memoryScope(input.workspaceRootUri || "awb://default");
  if (prefs.memoryEnabled === true) {
    mount("beatrice_memory", "node", ["--no-warnings", "/opt/awb/cc-mgr/beatrice-memory.cjs", "--scope", scopeKey]);
    // It asks this computer for earlier conversations.
    if (input.callbackEnv) codexConfigOverrides["mcp_servers.beatrice_memory.env"] = { ...input.callbackEnv };
    claudeAutoMemoryEnabled = false;
    codexConfigOverrides["features.memories"] = false;
  } else if (prefs.memoryEnabled === false) {
    claudeAutoMemoryEnabled = prefs.claudeMemoryEnabled !== false;
    if (!claudeAutoMemoryEnabled) {
      claudeEnv.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
    }
    codexConfigOverrides["features.memories"] = prefs.codexMemoryEnabled !== false;
  }

  let effectiveSystemPrompt = input.userSystemPrompt?.trim() || undefined;
  const tools = prefs.builtinTools;
  if (tools) {
    if (tools.ssh && input.serverSessionId) mount("beatrice_ssh", "node", ["/opt/awb/cc-mgr/beatrice-ssh.cjs", "--session", input.serverSessionId]);
    if (tools.soloTeamTools && input.serverSessionId) {
      mount("beatrice_team", "python3", ["/opt/awb/libexec/awb-team-mcp.py", "--session", input.serverSessionId]);
    }
    if (tools.hostExec) mountDesktop(HOST_SERVER);
    for (const [name, args] of Object.entries(input.offered?.programs ?? {})) mountDesktop(name, args);
    // The document tools of the server itself, as digital employees use them: they write into the working directory.
    if (tools.docs && input.cwd) {
      mount("beatrice_docs", "node", (kind) => ["--no-warnings", "/opt/awb/cc-mgr/beatrice-docs.cjs", "--cwd", input.cwd!, "--agent-kind", kind]);
    }
  }

  // Goals are driven by this app; Codex's own would start turns nobody here knows of.
  codexConfigOverrides["features.goals"] = false;

  if (input.readOnly) {
    Object.assign(codexConfigOverrides, READ_ONLY_CODEX_CONFIG);
    if (parseSshProjectWorkingDir(input.workspaceRootUri) && input.serverSessionId) {
      mount("beatrice_ssh", "node", ["/opt/awb/cc-mgr/beatrice-ssh.cjs", "--session", input.serverSessionId]);
      codexConfigOverrides["mcp_servers.beatrice_ssh.enabled_tools"] = [...SSH_READING_TOOLS];
    }
  }

  const docsOff = tools?.docs === false;
  const sshNote = input.readOnly ? sshReadingNote(input.workspaceRootUri) : sshProjectNote(input.workspaceRootUri, "beatrice_ssh" in claudeMcpServers);
  effectiveSystemPrompt = [effectiveSystemPrompt, sshNote, docsOff ? DOCS_TOOL_DISABLED_NOTE : null, ...(input.offered?.instructions ?? [])].filter(Boolean).join("\n\n") || undefined;

  return {
    claudeEnv,
    claudeAutoMemoryEnabled,
    claudeMcpServers,
    codexConfigOverrides,
    claudeDisallowedTools: docsOff ? ["mcp__beatrice_docs"] : [],
    effectiveSystemPrompt,
  };
}

/** Codex speaks no SSE; said here, the agent does not look for tools it was never given. */
function codexWithoutSse(servers: readonly CustomMcpServerConfig[] | undefined): string {
  const names = (servers ?? []).filter((server) => server.enabled && server.transport === "sse").map((server) => server.name || server.id);
  return names.length === 0
    ? ""
    : `以下自定义 MCP 使用 SSE，当前 Codex 引擎不支持，因此本会话未加载：${names.join("、")}。请使用 Claude 模式，或在服务提供 Streamable HTTP 端点时修改配置。`;
}

function runtimeConfigFingerprint(params: {
  effort?: string;
  fastMode?: boolean;
  userSystemPrompt?: string;
  customMcpServers?: readonly CustomMcpServerConfig[];
  runtimePrefs?: SoloRuntimePreferences;
  workspaceRootUri: string;
  offeredKey: string;
}): string {
  const mcpKey = (params.customMcpServers ?? [])
    .map((m) => {
      const argsKey = Array.isArray(m.args) ? m.args.join(",") : "";
      const headersKey = m.headers
        ? Object.keys(m.headers)
            .sort()
            .map((k) => `${k}=${m.headers![k]}`)
            .join(";")
        : "";
      const envKey = m.env
        ? Object.keys(m.env)
            .sort()
            .map((k) => `${k}=${m.env![k]}`)
            .join(";")
        : "";
      return `${m.id}:${m.enabled}:${m.transport}:${m.url ?? ""}:${m.command ?? ""}:${argsKey}:${headersKey}:${envKey}:${m.bearerToken ?? ""}`;
    })
    .join("|");
  const p = params.runtimePrefs;
  const prefKey = p
    ? `${p.compactionPct ?? ""}:${p.memoryEnabled ?? ""}:${p.claudeMemoryEnabled ?? ""}:${p.codexMemoryEnabled ?? ""}:${p.subagentModel ?? ""}:${p.silentEncryptedRetry ?? ""}:${
        p.builtinTools
          ? `${p.builtinTools.ssh},${p.builtinTools.docs},${p.builtinTools.hostExec},${p.builtinTools.soloTeamTools}`
          : ""
      }`
    : "";
  return `${params.workspaceRootUri}::${params.effort ?? ""}::${Boolean(params.fastMode)}::${params.userSystemPrompt ?? ""}::${mcpKey}::${prefKey}::${params.offeredKey}`;
}

function isWorkspaceNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: number; code?: string; message?: string };
  if (e.status === 404) return true;
  if (typeof e.code === "string" && /not[_-]?found|enoent/i.test(e.code)) return true;
  if (typeof e.message === "string" && /not\s*found|no such workspace|does not exist/i.test(e.message)) {
    return true;
  }
  return false;
}

export async function ensureServerCwd(
  creds: AwbSessionCredentials,
  rootUri: string,
  awbSessionId: string,
  refreshToken?: RefreshTokenFn,
  isCancelled?: () => boolean,
): Promise<string> {
  if (isCancelled?.()) return "";
  const ssh = parseSshProjectWorkingDir(rootUri);
  const serverWorkdir = awbServerWorkdir(rootUri);
  const { workspace, rel } = parseAwbWorkdir(serverWorkdir);
  const safeRel = assertSafeRelativePath(rel, true);

  let wsInfo: { path: string };
  try {
    wsInfo = await getNodeWorkspace(creds, workspace, refreshToken);
  } catch (err) {
    if (isCancelled?.()) return "";
    if (!isWorkspaceNotFoundError(err)) {
      throw err;
    }
    await createNodeWorkspace(creds, workspace, refreshToken);
    if (isCancelled?.()) return "";
    wsInfo = await getNodeWorkspace(creds, workspace, refreshToken);
  }

  if (isCancelled?.()) return "";

  if (ssh && awbSessionId) {
    await setSshTarget(
      creds,
      { sessionId: awbSessionId, host: ssh.host, cwd: ssh.dir },
      refreshToken,
    ).catch((err) => reportSilentError("agent.setSshTarget", err));
  }

  if (isCancelled?.()) return "";

  return safeRel ? `${wsInfo.path.replace(/\/+$/, "")}/${safeRel}` : wsInfo.path;
}

export async function dispatchRealAgentTurn(requested: {
  creds: AwbSessionCredentials;
  session: SoloSessionItem;
  workspaceRootUri: string;
  catalogIds: readonly string[];
  /** Tokens each of these models holds. */
  contextWindows?: Readonly<Record<string, number>>;
  text: string;
  /** Uploaded images, relative to the session's working directory. */
  imagePaths?: readonly string[];
  pictures?: readonly ModelPicture[];
  /** `"warm"`: starts the agent for a message that is still being written. */
  mode?: "turn" | "compact" | "warm";
  /** Nothing has been said yet: whatever an agent started for it calls its conversation cannot be gone on with. */
  fresh?: boolean;
  compactInstructions?: string;
  userSystemPrompt?: string;
  customMcpServers?: readonly CustomMcpServerConfig[];
  runtimePrefs?: SoloRuntimePreferences;
  claudeBin?: string | null;
  forkSession?: boolean;
  resumeSessionAt?: string | null;
  /** A review: it reads the project and changes nothing, whatever it asks for is refused. */
  readOnly?: boolean;
  refreshToken?: RefreshTokenFn;
  getCreds?: () => AwbSessionCredentials | null;
  connectSocket?: typeof connectNodeSocketWithRefresh;
  isOwned?: () => boolean;
  onSessionBound: (patch: { serverSessionId: string; resumeId?: string | null; model?: string }) => void;
  onEvent: (event: AgentEvent) => void;
}): Promise<boolean> {
  const params = requested.readOnly ? { ...requested, ...READ_ONLY_TURN } : requested;
  const fallbackModel = reconcileSessionModel(params.session.model, params.catalogIds);
  const effectiveModel = fallbackModel ?? params.session.model;
  const builtin = params.runtimePrefs?.builtinTools;
  if (builtin) {
    await ensureDesktopToolsLoaded();
  }
  const offered = offeredTools(
    builtin ? { sessionId: params.session.id, engine: params.session.engine, workspaceRootUri: params.workspaceRootUri, tools: builtin } : null,
  );
  const desiredFingerprint = runtimeConfigFingerprint({
    offeredKey: offered.key,
    effort: params.session.effort,
    fastMode: params.session.fastMode,
    userSystemPrompt: params.userSystemPrompt,
    customMcpServers: params.customMcpServers,
    runtimePrefs: params.runtimePrefs,
    workspaceRootUri: params.workspaceRootUri,
  });

  const startEpoch = globalAgentEpoch;
  const startGen = nextSessionGen(params.session.id);
  const stillOwned = (): boolean =>
    !isStartupCancelled(params.session.id, startEpoch, startGen) &&
    (params.isOwned ? params.isOwned() : true);

  if (!stillOwned()) return false;

  let tracked = liveRuntimes.get(params.session.id);

  if (tracked) {
    const staleModel = liveSessionNeedsModelRebuild({
      liveModel: tracked.handle.appliedModel,
      desiredModel: effectiveModel,
      catalogIds: params.catalogIds,
    });
    if (
      tracked.handle.engine !== params.session.engine ||
      staleModel ||
      tracked.configFingerprint !== desiredFingerprint
    ) {
      if (liveRuntimes.get(params.session.id) === tracked) {
        liveRuntimes.delete(params.session.id);
      }
      await tracked.handle.close().catch((err) => reportSilentError("agent.closeRebuild", err));
      if (!stillOwned()) return false;
      tracked = undefined;
    }
  }

  if (!tracked) {
    const { workspace } = parseAwbWorkdir(awbServerWorkdir(params.workspaceRootUri));
    let serverSessionId = params.session.serverSessionId;
    let effectiveResumeId = params.fresh ? undefined : params.session.resumeId;

    const isAwbNotFound = (err: unknown): boolean => {
      if (!err || typeof err !== "object") return false;
      const e = err as { status?: number; code?: string };
      return e.status === 404 || e.code === "not_found" || e.code === "awb_workspace_not_found";
    };

    if (serverSessionId) {
      let existing: { id: string; workspace_name: string; engine: string; resume_id: string | null } | null = null;
      try {
        existing = await getNodeSession(params.creds, serverSessionId, params.refreshToken);
      } catch (err) {
        if (!stillOwned()) return false;
        if (!isAwbNotFound(err)) {
          throw err;
        }
        existing = null;
      }
      if (!stillOwned()) return false;
      if (!existing || (existing.workspace_name && existing.workspace_name !== workspace)) {
        serverSessionId = undefined;
        effectiveResumeId = undefined;
      } else if (normalizeWireEngine(existing.engine) !== params.session.engine) {
        await setNodeSessionEngine(
          params.creds,
          serverSessionId,
          params.session.engine,
          params.refreshToken,
        );
        if (!stillOwned()) return false;
        const rechecked = await getNodeSession(params.creds, serverSessionId, params.refreshToken);
        if (!stillOwned()) return false;
        if (!rechecked || normalizeWireEngine(rechecked.engine) !== params.session.engine) {
          throw new Error(`session_engine_mismatch: failed to switch server session ${serverSessionId} to ${params.session.engine}`);
        }
        effectiveResumeId = params.fresh ? undefined : (rechecked.resume_id ?? undefined);
        params.onSessionBound({
          serverSessionId,
          resumeId: effectiveResumeId ?? null,
          ...(fallbackModel ? { model: effectiveModel } : {}),
        });
      } else {
        let resumeRecovered = false;
        if (!effectiveResumeId && existing.resume_id && !params.fresh) {
          effectiveResumeId = existing.resume_id;
          resumeRecovered = true;
        }
        if (fallbackModel || resumeRecovered) {
          params.onSessionBound({
            serverSessionId,
            resumeId: effectiveResumeId ?? null,
            ...(fallbackModel ? { model: effectiveModel } : {}),
          });
        }
      }
    }

    if (!stillOwned()) return false;

    if (!serverSessionId) {
      const created = await createNodeSession(
        params.creds,
        { workspace, title: params.session.title, engine: params.session.engine },
        params.refreshToken,
      );
      if (!stillOwned()) return false;
      serverSessionId = created.id;
      params.onSessionBound({
        serverSessionId,
        resumeId: effectiveResumeId ?? null,
        ...(fallbackModel ? { model: effectiveModel } : {}),
      });
    }

    if (!stillOwned()) return false;

    const cwd = await ensureServerCwd(
      params.creds,
      params.workspaceRootUri,
      serverSessionId,
      params.refreshToken,
      () => !stillOwned(),
    );
    if (!stillOwned()) return false;

    let createdHandle: AgentRuntimeHandle | undefined;
    let closedDelivered = false;
    /** Tools of this computer, for as long as the agent runs. */
    let desktop: DesktopSession | null = null;
    let bridge: CallbackBridge | null = null;
    const closeDesktop = () => {
      desktop?.close();
      bridge?.close();
    };
    const owner: RuntimeOwnerRef = {
      epoch: startEpoch,
      gen: startGen,
      creds: params.creds,
      refreshToken: params.refreshToken,
      registered: false,
    };
    const getLiveCreds = (): AwbSessionCredentials => params.getCreds?.() ?? owner.creds;
    const sink: RuntimeEventSink = {
      onSessionBound: params.onSessionBound,
      onEvent: params.onEvent,
      isOwned: params.isOwned,
    };
    const isRuntimeCallbackOwned = (): boolean => {
      if (owner.epoch !== globalAgentEpoch) return false;
      if (!owner.registered) {
        if (isStartupCancelled(params.session.id, owner.epoch, owner.gen)) return false;
      } else if (createdHandle === undefined || liveRuntimes.get(params.session.id)?.handle !== createdHandle) {
        return false;
      }
      return sink.isOwned ? sink.isOwned() : true;
    };
    const common = {
      creds: params.creds,
      getCreds: getLiveCreds,
      awbSessionId: serverSessionId,
      cwd,
      model: effectiveModel,
      permissionMode: params.session.permissionMode,
      planMode: Boolean(params.session.planModeEnabled),
      resumeId: effectiveResumeId,
      forkSession: params.forkSession,
      resumeSessionAt: params.resumeSessionAt,
      effort: params.session.effort,
      fastMode: params.session.fastMode,
      userSystemPrompt: params.userSystemPrompt,
      refreshToken: params.refreshToken,
      onEvent: (ev: AgentEvent) => {
        if (ev.type === "closed") {
          closeDesktop();
          // Verify handle, epoch, and turn ownership BEFORE removing the live registration
          // so valid terminal close notifications are delivered once while stale closes after
          // stop/account-switch/handle-replacement cannot affect newer turns or handles.
          const isRegisteredCurrent =
            owner.registered &&
            createdHandle !== undefined &&
            liveRuntimes.get(params.session.id)?.handle === createdHandle;
          const startupStillOwned =
            !owner.registered && !isStartupCancelled(params.session.id, owner.epoch, owner.gen);
          const canUpdateUi =
            !closedDelivered &&
            owner.epoch === globalAgentEpoch &&
            (isRegisteredCurrent || startupStillOwned) &&
            (sink.isOwned ? sink.isOwned() : true);
          // Resource cleanup: remove strictly this registered handle BEFORE invoking UI callback
          // so a synchronous re-send/retry inside `sink.onEvent` cannot have its fresh handle deleted.
          if (isRegisteredCurrent) {
            liveRuntimes.delete(params.session.id);
          }
          if (canUpdateUi) {
            closedDelivered = true;
            sink.onEvent(ev);
          }
          return;
        }
        if (!isRuntimeCallbackOwned()) return;
        if (params.readOnly && ev.type === "approval_request") {
          void createdHandle?.resolveApproval(ev.requestId, { behavior: "deny", reason: "This task only reads." }).catch((err) => reportSilentError("agent.readOnly", err));
          return;
        }
        if (ev.type === "session_ready" && ev.resumeId && serverSessionId) {
          sink.onSessionBound({ serverSessionId, resumeId: ev.resumeId });
          void setNodeSessionResume(
            getLiveCreds(),
            serverSessionId,
            ev.resumeId,
            owner.refreshToken,
          ).catch((err) => reportSilentError("agent.setResume", err));
        }
        sink.onEvent(ev);
      },
    };

    const tools = params.runtimePrefs?.builtinTools;
    // Only request a solo team-tools token when the user actually has soloTeamTools enabled.
    const teamTools = tools?.soloTeamTools
      ? await attachSoloTeamTools(params.creds, serverSessionId, params.refreshToken)
      : false;
    if (!stillOwned()) return false;
    const effectiveConnectSocket = params.connectSocket ?? testConnectSocketOverride;
    const programs = localMcpPrograms(params.customMcpServers ?? []);
    const nodeFiles = {
      put: async (path: string, bytes: Uint8Array, overwrite: boolean) => {
        const put = await operatorPutFile(getLiveCreds(), path, bytes, overwrite, owner.refreshToken);
        if (put.alreadyExists) throw new Error(`Server 上已有 ${path}。确认要覆盖就传 overwrite: true。`);
        return put;
      },
      get: (path: string, maxBytes: number) => operatorGetFile(getLiveCreds(), path, maxBytes, owner.refreshToken),
    };
    const servers = offered.open({ cwd: params.workspaceRootUri.startsWith("ssh://") ? null : cwd, files: nodeFiles });
    if (tools?.hostExec || programs.size > 0 || servers.size > 0) {
      const id = newDesktopSessionId(serverSessionId);
      desktop = openDesktopSession({
        id,
        serverSessionId,
        servers: tools?.hostExec ? servers.set(HOST_SERVER, hostToolServer(id, cwd, nodeFiles)) : servers,
        programs,
      });
      if (params.session.engine === "codex") {
        // The conversation works without it, only without the tools of this computer.
        bridge = await openCallbackBridge({
          creds: params.creds,
          getCreds: getLiveCreds,
          refreshToken: params.refreshToken,
          serverSessionId,
          desktop,
          connectSocket: effectiveConnectSocket,
        }).catch((err) => {
          reportSilentError("agent.callbackBridge", err);
          return null;
        });
        if (!stillOwned()) {
          closeDesktop();
          return false;
        }
      }
    }
    const memoryIndex = params.runtimePrefs?.memoryEnabled === true ? await readMemoryIndex(params.creds, params.workspaceRootUri, params.refreshToken) : null;
    if (!stillOwned()) {
      closeDesktop();
      return false;
    }
    const launchConfig = buildSoloRuntimeLaunchConfig({
      readOnly: params.readOnly,
      callbackEnv: bridge?.env,
      offered,
      serverSessionId,
      workspaceRootUri: params.workspaceRootUri,
      cwd,
      userSystemPrompt: params.userSystemPrompt,
      customMcpServers: params.customMcpServers,
      prefs: tools ? { ...params.runtimePrefs, builtinTools: { ...tools, soloTeamTools: teamTools } } : params.runtimePrefs,
    });
    const window = params.contextWindows?.[effectiveModel];
    const systemPrompt = [
      agentPrompt({ engine: params.session.engine, memoryIndex, readOnly: params.readOnly }),
      params.session.engine === "codex" && !params.readOnly ? codexWithoutSse(params.customMcpServers) : "",
      launchConfig.effectiveSystemPrompt,
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      if (params.session.engine === "codex") {
        const { startCodexRuntime } = await import("./codexRuntime");
        createdHandle = await startCodexRuntime({
          ...common,
          readOnly: params.readOnly,
          userSystemPrompt: systemPrompt,
          connectSocket: effectiveConnectSocket,
          configOverrides: {
            ...launchConfig.codexConfigOverrides,
            // Codex takes a small window for a model it does not know, and compacts long before it has to.
            ...(window ? { model_context_window: window, model_auto_compact_token_limit: Math.floor(window * 0.9) } : {}),
          },
        });
      } else {
        const mergedMcp: Record<string, Record<string, unknown>> = { ...launchConfig.claudeMcpServers };
        const nodeCacheKey = params.creds.nodeUrl.replace(/\/+$/, "");
        const probeCacheKey = `${startEpoch}::${nodeCacheKey}::${params.creds.username ?? ""}`;
        const cachedProbe = !params.readOnly ? readCachedClaudeStartMeta(probeCacheKey) : null;
        const [imgProbe, plugins] = params.readOnly
          ? [{ available: false }, []]
          : cachedProbe
            ? [cachedProbe.imgProbe, cachedProbe.plugins]
            : await Promise.all([
                probeImageToolAttach(params.creds, params.refreshToken).catch((err) => {
                  reportSilentError("agent.probeImageTool", err);
                  return { available: false };
                }),
                listNodePlugins(params.creds, "claude-code", params.refreshToken).catch((err) => {
                  reportSilentError("agent.plugins", err);
                  return [];
                }),
              ]).then(([img, pl]) => {
                writeCachedClaudeStartMeta(probeCacheKey, img, pl);
                return [img, pl] as const;
              });
        if (!stillOwned()) {
          closeDesktop();
          return false;
        }
        if (imgProbe.available && serverSessionId) {
          mergedMcp.beatrice_image = {
            type: "stdio",
            command: "python3",
            args: ["/opt/awb/libexec/awb-image-mcp.py", "--session", serverSessionId],
          };
        }
        let resolvedClaudeBin = params.claudeBin?.trim() || cachedClaudeBinByNode.get(nodeCacheKey) || "";
        if (!resolvedClaudeBin) {
          const caps = await fetchAgentCapabilities(params.creds, "claude-code", params.refreshToken).catch((err) => {
            reportSilentError("agent.claudeCapabilities", err);
            return null;
          });
          if (!stillOwned()) {
            closeDesktop();
            return false;
          }
          resolvedClaudeBin = caps?.claudeBin?.trim() || DEFAULT_AWB_CLAUDE_BIN;
        }
        cachedClaudeBinByNode.set(nodeCacheKey, resolvedClaudeBin);
        const { startClaudeRuntime } = await import("./claudeRuntime");
        createdHandle = await startClaudeRuntime({
          ...common,
          contextWindow: window,
          userSystemPrompt: systemPrompt,
          env: { ...claudeEnvironment(effectiveModel), ...launchConfig.claudeEnv },
          availableModels: claudeModelNames(params.catalogIds, params.contextWindows, effectiveModel),
          pluginPaths: plugins.flatMap((plugin) => (plugin.enabled && plugin.path ? [plugin.path] : [])),
          readingTools: params.readOnly ? READING_TOOLS : undefined,
          autoMemoryEnabled: launchConfig.claudeAutoMemoryEnabled,
          connectSocket: effectiveConnectSocket,
          mcpServers: Object.keys(mergedMcp).length > 0 ? mergedMcp : undefined,
          disallowedTools: [...CLAUDE_OWN_OUTPUT_TOOLS, ...launchConfig.claudeDisallowedTools],
          pathToClaudeCodeExecutable: resolvedClaudeBin,
          onDesktopRequest: (method, requestParams) => desktop?.answer(method, requestParams),
        });
      }
    } catch (err) {
      closeDesktop();
      throw err;
    }
    // Ending the agent ourselves reports nothing, so its shell and programs are ended here.
    const runtime = createdHandle;
    const endRuntime = runtime.close.bind(runtime);
    runtime.close = async () => {
      closeDesktop();
      await endRuntime();
    };
    if (!stillOwned()) {
      await createdHandle.close().catch((err) => reportSilentError("agent.closeCancelledStartup", err));
      return false;
    }
    const existingAfterAwait = liveRuntimes.get(params.session.id);
    if (existingAfterAwait && existingAfterAwait.handle !== createdHandle) {
      await existingAfterAwait.handle.close().catch((err) => reportSilentError("agent.closeReplaced", err));
      if (!stillOwned()) {
        await createdHandle.close().catch((err) => reportSilentError("agent.closeCancelledStartup", err));
        return false;
      }
    }
    owner.registered = true;
    tracked = { handle: createdHandle, configFingerprint: desiredFingerprint, sink, owner };
    liveRuntimes.set(params.session.id, tracked);
  } else {
    // Rebind live callbacks and current turn ownership before reusing the existing connection.
    tracked.owner.epoch = startEpoch;
    tracked.owner.gen = startGen;
    tracked.owner.creds = params.creds;
    tracked.owner.refreshToken = params.refreshToken;
    tracked.sink.onSessionBound = params.onSessionBound;
    tracked.sink.onEvent = params.onEvent;
    tracked.sink.isOwned = params.isOwned;
    // Keep orthogonal permissionMode and planMode synchronized on reused runtimes (R05).
    await tracked.handle.setPermissionMode(params.session.permissionMode);
    if (!stillOwned()) return false;
    if (tracked.handle.setPlanMode) {
      await tracked.handle.setPlanMode(Boolean(params.session.planModeEnabled));
    }
  }

  if (!stillOwned() || params.mode === "warm") return false;
  if (params.mode === "compact") {
    if (tracked.handle.compact) {
      await tracked.handle.compact(params.compactInstructions);
    } else {
      const cmd = params.compactInstructions?.trim()
        ? `/compact ${params.compactInstructions.trim()}`
        : "/compact";
      await tracked.handle.send(cmd);
    }
    return true;
  }
  await tracked.handle.send(params.text, params.imagePaths, params.pictures);
  return true;
}

export async function steerLiveAgent(sessionId: string, text: string, pictures?: readonly ModelPicture[]): Promise<void> {
  const tracked = liveRuntimes.get(sessionId);
  if (!tracked) {
    throw new Error("No active live turn to steer");
  }
  await tracked.handle.steer(text, pictures);
}

export function hasLiveAgentRuntime(sessionId: string): boolean {
  return liveRuntimes.has(sessionId);
}

export async function getLiveContextUsage(sessionId: string): Promise<unknown> {
  const tracked = liveRuntimes.get(sessionId);
  if (!tracked) return null;
  if (!tracked.handle.getContextUsage) {
    throw new Error(`Agent ${tracked.handle.engine} does not support context usage`);
  }
  return tracked.handle.getContextUsage();
}

export async function rewindLiveAgentFiles(
  sessionId: string,
  userUuid: string,
  dryRun: boolean,
): Promise<{
  canRewind: boolean;
  error?: string;
  filesChanged?: string[];
  insertions?: number;
  deletions?: number;
}> {
  const tracked = liveRuntimes.get(sessionId);
  if (!tracked?.handle.rewindFiles) {
    return { canRewind: false, error: "Live runtime does not support query/rewindFiles" };
  }
  return tracked.handle.rewindFiles(userUuid, dryRun);
}

export async function stopLiveAgentTask(sessionId: string, taskId: string): Promise<void> {
  const tracked = liveRuntimes.get(sessionId);
  if (tracked?.handle.stopTask) {
    await tracked.handle.stopTask(taskId).catch((err) => reportSilentError("agent.stopTask", err));
  }
}

export async function closeLiveAgent(sessionId: string): Promise<void> {
  nextSessionGen(sessionId);
  const tracked = liveRuntimes.get(sessionId);
  if (tracked) {
    liveRuntimes.delete(sessionId);
    await tracked.handle.close().catch((err) => reportSilentError("agent.close", err));
  }
}

export async function interruptLiveAgent(sessionId: string): Promise<void> {
  // Always advance per-session startup generation so any in-flight pre-handle startup
  // (`session_create`, `ensureServerCwd`, `ssh_target_set`, handshake, or pre-send) is cancelled
  // immediately even when no live handle is registered yet — while still preserving an existing
  // live handle in `liveRuntimes` for reuse on subsequent turns.
  nextSessionGen(sessionId);
  const tracked = liveRuntimes.get(sessionId);
  if (!tracked) return;
  try {
    await tracked.handle.interrupt();
  } catch (err) {
    reportSilentError("agent.interrupt", err);
    // Upstream session.ts:109 — if interrupt failed on a broken transport, tear down handle so next turn rebuilds cleanly.
    if (liveRuntimes.get(sessionId) === tracked) {
      liveRuntimes.delete(sessionId);
    }
    await tracked.handle.close().catch((closeErr) => reportSilentError("agent.interruptClose", closeErr));
  }
}

export async function setLivePermissionMode(sessionId: string, mode: PermissionMode): Promise<void> {
  const tracked = liveRuntimes.get(sessionId);
  if (tracked) {
    await tracked.handle.setPermissionMode(mode).catch((err) => reportSilentError("agent.setPermissionMode", err));
  }
}

export async function setLivePlanMode(sessionId: string, enabled: boolean): Promise<void> {
  const tracked = liveRuntimes.get(sessionId);
  if (tracked?.handle.setPlanMode) {
    await tracked.handle.setPlanMode(enabled).catch((err) => reportSilentError("agent.setPlanMode", err));
  }
}

export async function resolveLiveApproval(
  sessionId: string,
  requestId: string,
  resolution: AgentApprovalResolution,
): Promise<void> {
  const tracked = liveRuntimes.get(sessionId);
  if (tracked) await tracked.handle.resolveApproval(requestId, resolution);
}

export async function closeAllLiveAgents(): Promise<void> {
  globalAgentEpoch += 1;
  sessionStartupGen.clear();
  cachedClaudeBinByNode.clear();
  claudeStartMetaCache.clear();
  const entries = [...liveRuntimes.values()];
  liveRuntimes.clear();
  await Promise.all(
    entries.map((t) => t.handle.close().catch((err) => reportSilentError("agent.closeAll", err))),
  );
}
