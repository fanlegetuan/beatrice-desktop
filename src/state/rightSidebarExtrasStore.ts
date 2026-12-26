import { signal } from "nsh";
import { tr } from "../i18n";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { runModelOneshot } from "../transport/nodeM3Client";
import type { AgentEngine, AwbSessionCredentials, ConnectionMode } from "../transport/types";
import { messageOf } from "../utils/errors";

export interface SideChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

export const sideChatByWorkspace = signal<Record<string, SideChatMessage[]>>({});
export const sideChatBusy = signal(false);
export const sideChatDraft = signal("");
let sideChatGeneration = 0;


export function clearSideChat(workspaceKey: string): void {
  sideChatByWorkspace.update((map) => ({ ...map, [workspaceKey]: [] }));
}

export async function sendSideChatQuestion(
  workspaceKey: string,
  text: string,
  opts?: {
    mode?: ConnectionMode;
    creds?: AwbSessionCredentials | null;
    engine?: AgentEngine;
    model?: string;
    workspaceUri?: string | null;
    refreshToken?: RefreshTokenFn;
  },
): Promise<void> {
  const clean = text.trim();
  if (!clean || sideChatBusy()) return;
  const key = workspaceKey || "default";
  const gen = sideChatGeneration;
  const wireWorkspace =
    opts?.workspaceUri !== undefined
      ? opts.workspaceUri || undefined
      : /^(?:awb|ssh):\/\//i.test(key)
        ? key
        : undefined;
  const userMsg: SideChatMessage = {
    id: `sc-u-${Date.now()}`,
    role: "user",
    content: clean,
    createdAt: "刚刚",
  };
  sideChatByWorkspace.update((map) => ({
    ...map,
    [key]: [...(map[key] ?? []), userMsg],
  }));

  sideChatBusy.set(true);
  try {
    let replyText = "";
    if (opts?.mode === "real" && opts.creds) {
      try {
        const engine: AgentEngine = opts.engine === "codex" ? "codex" : "claude-code";
        const res = await runModelOneshot(
          opts.creds,
          `[Workspace: ${key}]\n${clean}`,
          engine,
          { model: opts.model, ...(wireWorkspace ? { workspace: wireWorkspace } : {}) },
          opts.refreshToken,
        );
        replyText = res.text || tr("rsb.sidechat.emptyReply");
      } catch (err) {
        const reason = messageOf(err);
        replyText = `${tr("rsb.sidechat.fallbackPrefix")}: ${reason}`;
      }
    } else {
      replyText = `[${tr("app.title")} Side Chat · ${key}] 已收到旁白提问：「${clean}」。当前分析独立于主会话上下文，可直接继续主任务而不会污染对话历史。`;
    }
    if (gen !== sideChatGeneration) return;
    const assistantMsg: SideChatMessage = {
      id: `sc-a-${Date.now() + 1}`,
      role: "assistant",
      content: replyText,
      createdAt: "刚刚",
    };
    sideChatByWorkspace.update((map) => ({
      ...map,
      [key]: [...(map[key] ?? []), assistantMsg],
    }));
  } finally {
    if (gen === sideChatGeneration) {
      sideChatBusy.set(false);
    }
  }
}

export function resetRightSidebarExtrasDemo(): void {
  sideChatGeneration += 1;
  sideChatByWorkspace.set({});
  sideChatBusy.set(false);
  sideChatDraft.set("");
}

/** Clears demo seed entries when signing in to a live Control Plane session. */
export function clearExtrasForRealMode(): void {
  sideChatGeneration += 1;
  sideChatByWorkspace.set({});
  sideChatBusy.set(false);
  sideChatDraft.set("");
}
