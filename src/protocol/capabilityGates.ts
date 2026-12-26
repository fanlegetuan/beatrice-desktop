import { isValidCron } from "./cronSchedule";
import { isTimeZone } from "./timeZones";
import type { AgentEngine } from "../transport/types";

/**
 * Pure product capability gates matching AGENTS.md & AWB-隐藏清单.md.
 * Keeps Dual-Engine and Dual-Scheme (awb:// vs ssh://) invariants testable.
 */

export function isAwbDefaultUri(rootUri: string): boolean {
  const clean = rootUri.trim();
  return clean === "awb://default" || clean === "default";
}

export function isSshWorkspaceUri(rootUri: string): boolean {
  return rootUri.trim().startsWith("ssh://");
}

export function isWorktreeSupportedForWorkdir(rootUri: string): {
  supported: boolean;
  reason?: string;
} {
  if (!rootUri.trim() || isAwbDefaultUri(rootUri)) {
    return {
      supported: false,
      reason: "默认对话目录不支持 Git Worktree，请先选择具体项目工作区",
    };
  }
  if (isSshWorkspaceUri(rootUri)) {
    return {
      supported: false,
      reason: "SSH 远端项目暂不支持托管 Git Worktree，请直接在远端分支工作或改用 awb:// 工作区",
    };
  }
  return { supported: true };
}

export function isSavepointSupportedForWorkdir(rootUri: string): {
  supported: boolean;
  reason?: string;
} {
  if (!rootUri.trim() || isAwbDefaultUri(rootUri)) {
    return {
      supported: false,
      reason: "请先选择具体项目工作区再创建与回退 Git 快照",
    };
  }
  if (isSshWorkspaceUri(rootUri)) {
    return {
      supported: false,
      reason: "SSH 远端项目不支持 Server Git Savepoints 快照链，仅 awb:// 工作区可用",
    };
  }
  return { supported: true };
}

/** Schedules are looked at twice a minute. */
export const MIN_INTERVAL_MS = 60_000;
const MAX_WEBHOOK_EVENTS = 20;
const WEBHOOK_EVENT = /^[a-z0-9][a-z0-9_.:-]{0,128}$/i;

export function validateAutomationConfig(input: {
  name: string;
  workspaceUri: string;
  engine: string;
  mode: "agent" | "script";
  cron: string;
  timezone?: string;
  intervalMs?: number;
  webhook?: { source: string; events: readonly string[] };
  triggerMode?: "automatic" | "manually" | "webhook";
  runSessionMode?: "fresh" | "persistent" | "bound";
  boundSessionId?: string | null;
  boundSessionExists?: boolean;
  prompt: string;
  preRunHook?: string;
  useWorktree?: boolean;
}): { ok: true; engine: AgentEngine } | { ok: false; error: string } {
  if (!input.name.trim()) {
    return { ok: false, error: "请输入自动任务名称" };
  }
  const automatic = (input.triggerMode ?? "automatic") === "automatic";
  if (automatic && input.intervalMs !== undefined) {
    if (!Number.isSafeInteger(input.intervalMs) || input.intervalMs < MIN_INTERVAL_MS) return { ok: false, error: "间隔至少为 1 分钟" };
  } else if (automatic && !input.cron.trim()) {
    return { ok: false, error: "请输入调度 Cron 表达式" };
  } else if (automatic && !isValidCron(input.cron)) {
    return { ok: false, error: `Cron 表达式「${input.cron.trim()}」无效，应为 5 段：分 时 日 月 周，例如 0 9 * * 1-5` };
  }
  if (input.timezone && !isTimeZone(input.timezone)) {
    return { ok: false, error: `不认识的时区「${input.timezone}」，请填 IANA 名称，例如 Asia/Shanghai、America/New_York` };
  }
  if (input.triggerMode === "webhook" && input.webhook) {
    const { events } = input.webhook;
    if (events.length > MAX_WEBHOOK_EVENTS || events.some((event) => !WEBHOOK_EVENT.test(event))) {
      return { ok: false, error: `最多填写 ${MAX_WEBHOOK_EVENTS} 个事件，只能使用英文字母、数字、点、下划线、冒号和连字符` };
    }
  }
  if (!input.prompt.trim()) {
    return { ok: false, error: "请输入执行指令或脚本内容" };
  }
  const engineRes = assertRequiredAgentEngine(input.engine);
  if (!engineRes.ok) {
    return engineRes;
  }
  if (input.mode === "agent" && input.runSessionMode === "bound") {
    if (!input.boundSessionId?.trim() || input.boundSessionExists === false) {
      return {
        ok: false,
        error: "绑定已有任务模式需要先选择一个未归档的已有任务",
      };
    }
  }
  if (input.mode === "script") {
    const cleanWs = input.workspaceUri.trim();
    if (!cleanWs || cleanWs === "awb://default") {
      return {
        ok: false,
        error: "脚本模式需要选择本地项目目录，不能在「对话」中运行",
      };
    }
  }
  if (isSshWorkspaceUri(input.workspaceUri)) {
    if (input.mode === "script") {
      return {
        ok: false,
        error:
          "SSH 项目不支持脚本模式自动任务（脚本直执行依赖 Server 托管沙箱）；请改用智能体（Agent）模式或切换为 awb:// 工作区",
      };
    }
    if (input.preRunHook?.trim()) {
      return {
        ok: false,
        error: "SSH 项目不支持前置检查（pre-run hook is not supported for SSH projects yet）",
      };
    }
    if (input.useWorktree) {
      return {
        ok: false,
        error: "SSH 项目不支持工作副本（Git Worktree）",
      };
    }
  }
  return { ok: true, engine: engineRes.engine };
}

export function assertRequiredAgentEngine(
  rawEngine: string | null | undefined,
): { ok: true; engine: AgentEngine } | { ok: false; error: string } {
  const clean = String(rawEngine ?? "").trim();
  if (clean === "claude-code" || clean === "codex") {
    return { ok: true, engine: clean };
  }
  return {
    ok: false,
    error: `engine 必填且仅支持 claude-code 或 codex（收到：${clean || "<empty>"}）`,
  };
}
