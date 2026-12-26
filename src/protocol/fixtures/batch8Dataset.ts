/**
 * INPUT:  `SoloMessage`, `SoloSessionItem`, `TeamChatMessage`, `TeamChatSession` types.
 * OUTPUT: Deterministic synthetic datasets for Phase 2 Batch 8 (S01 Solo + DIFF-012 Team)
 *         identical across Before-Fix and After-Fix verification:
 *         - Solo: 2 sessions × 160 messages (long Chinese, wide code blocks, expandable work group, delayed image)
 *         - Team: 2 chats × 6 turns (12 messages) + 3-turn older history page (long Chinese, wide code, timestamps, run_id)
 * POS:    Shared Batch 8 test fixture dataset (`src/protocol/fixtures/`).
 */
import type {
  SoloMessage,
  SoloSessionItem,
  TeamChatMessage,
  TeamChatSession,
  TeamEmployeeDetail,
} from "../../transport/types";

export const BATCH8_FIND_NEEDLE = "BATCH8_OUT_OF_WINDOW_NEEDLE";

/** Tiny valid 1x1 PNG data URI (decoded natively without external network dependency) */
export const BATCH8_TEST_IMAGE_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const LONG_ZH_PARAGRAPH =
  "在长对话阅读与流式输出并行发生的场景中，桌面客户端必须严格区分用户主动向上翻阅历史与系统自动贴底跟随两种意图；哪怕用户仅向上轻滚一格，界面也必须立刻锁定当前阅读行，确保同一条回复持续增长、迟到图片完成解码或上方卡片展开折叠时，当前视口内的首行锚点与相对偏移保持稳定。";

const WIDE_CODE_SNIPPET = [
  "```ts",
  "export function computeDeterministicViewportCompensation(anchorTopPx: number, previousSignedOffsetPx: number, maxScrollExtentPx: number): number {",
  "  const targetScrollTopPx = Math.max(0, Math.min(maxScrollExtentPx, anchorTopPx - previousSignedOffsetPx));",
  "  return Math.round(targetScrollTopPx * 100) / 100;",
  "}",
  "```",
].join("\n");

export function buildSoloSyntheticSession(
  sessionId: string,
  title: string,
  prefix: string,
  count = 160,
): { session: SoloSessionItem; messages: SoloMessage[] } {
  const baseTs = 1_765_000_000_000;
  const session: SoloSessionItem = {
    id: sessionId,
    workspaceId: "ws-b8",
    title,
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    serverSessionId: `srv-${sessionId}`,
    resumeId: `res-${sessionId}`,
    updatedAt: baseTs + count * 1000,
  };

  const messages: SoloMessage[] = [];
  for (let i = 0; i < count; i += 1) {
    const isUser = i % 2 === 0;
    const turn = Math.floor(i / 2) + 1;
    const id = `${prefix}-msg-${String(i).padStart(3, "0")}`;
    if (isUser) {
      messages.push({
        id,
        sessionId,
        role: "user",
        content: `【${prefix.toUpperCase()} 第 ${turn} 轮提问 #${i}】请核对滚动锚点、窗口恢复与中文换行排版稳定性。`,
        createdAt: baseTs + i * 1000,
      });
    } else {
      const extraNeedle = i === 25 ? `\n\n定位标记：${BATCH8_FIND_NEEDLE}（窗口外检索目标 #25）` : "";
      const includeCode = turn % 5 === 0 || i === 159;
      const includeWorkGroup = i === 31 || i === 145;
      const content = [
        `【${prefix.toUpperCase()} 第 ${turn} 轮回复 #${i}】${LONG_ZH_PARAGRAPH}`,
        includeCode ? `\n${WIDE_CODE_SNIPPET}` : "",
        extraNeedle,
      ]
        .filter(Boolean)
        .join("\n");
      messages.push({
        id,
        sessionId,
        role: "assistant",
        content,
        ...(includeWorkGroup
          ? {
              thinking: `第 ${turn} 轮详细思考过程：\n1. 读取会话滚动快照与锚点偏移。\n2. 核对窗口裁剪边界与历史补页高度补偿。\n3. 验证折叠卡片展开时不造成视口下方阅读行漂移。\n4. 确认所有过期回调在切换会话时彻底取消。`,
              toolCalls: [
                {
                  id: `${id}-tc-1`,
                  name: "read_file",
                  summary: `src/features/solo/SoloMessageStream.tsx (${id})`,
                  output:
                    "Verified viewport anchor calculation, scroll compensation, and unread deduplication across 160 messages.",
                },
                {
                  id: `${id}-tc-2`,
                  name: "grep_search",
                  summary: "resolveNearBottomOnScroll",
                  output: "src/features/solo/scrollFollowModel.ts:39",
                },
              ],
            }
          : {}),
        createdAt: baseTs + i * 1000,
        completedAt: baseTs + i * 1000 + 3200,
      });
    }
  }
  return { session, messages };
}

export function buildSoloEarlierPage(sessionId: string, prefix: string, count = 8): SoloMessage[] {
  const baseTs = 1_764_999_000_000;
  const out: SoloMessage[] = [];
  for (let i = 0; i < count; i += 1) {
    const isUser = i % 2 === 0;
    const id = `${prefix}-old-${String(i).padStart(2, "0")}`;
    out.push({
      id,
      sessionId,
      role: isUser ? "user" : "assistant",
      content: isUser
        ? `【补载历史提问 #${i}】这是更早的一页历史提问记录，不应触发跳底或计入未读。`
        : `【补载历史回复 #${i}】${LONG_ZH_PARAGRAPH}`,
      createdAt: baseTs + i * 1000,
    });
  }
  return out;
}

export function buildTeamSyntheticData(spaceId = "space-b8"): {
  employees: TeamEmployeeDetail[];
  chats: TeamChatSession[];
  messagesById: Record<string, TeamChatMessage[]>;
  olderPageA: TeamChatMessage[];
} {
  const employees: TeamEmployeeDetail[] = [
    {
      id: "emp-b8-alpha",
      name: "amadeus",
      display_name: "Amadeus 架构助手",
      description: "负责端到端架构与滚动阅读体验核对",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      role: "engineer",
      status: "online",
      can_invoke: true,
      can_manage: true,
    },
    {
      id: "emp-b8-beta",
      name: "codex-qa",
      display_name: "Codex 质量助手",
      description: "负责回归验证与性能对比",
      engine: "codex",
      model: "gpt-5.4",
      role: "qa",
      status: "online",
      can_invoke: true,
      can_manage: true,
    },
  ];

  const chats: TeamChatSession[] = [
    {
      id: "chat-b8-a",
      employee_id: "emp-b8-alpha",
      employee_name: "Amadeus 架构助手",
      title: "Team 滚动与排版验收对话 A",
      unread_count: 0,
      has_unread: false,
      status: "active",
      archived: false,
      can_invoke: true,
      updated_at: "2026-12-18T02:30:00Z",
    },
    {
      id: "chat-b8-b",
      employee_id: "emp-b8-beta",
      employee_name: "Codex 质量助手",
      title: "Team 切换与回调隔离对话 B",
      unread_count: 0,
      has_unread: false,
      status: "active",
      archived: false,
      can_invoke: true,
      updated_at: "2026-12-18T02:20:00Z",
    },
  ];

  const makeTurns = (chatId: string, prefix: string, turns = 6): TeamChatMessage[] => {
    const out: TeamChatMessage[] = [];
    for (let t = 1; t <= turns; t += 1) {
      const minute = String(t * 2).padStart(2, "0");
      out.push({
        id: `${prefix}-u-${t}`,
        chat_id: chatId,
        role: "user",
        author_name: "Allen",
        content: `【${spaceId}/${prefix} 第 ${t} 轮提问】请在 820×768 窄窗口与正常窗口下同时检查长中文段落换行、宽代码块不撑破、悬停操作栏与末条时间戳完整可见。`,
        run_id: `run-${prefix}-${t}`,
        created_at: `2026-12-18T02:${minute}:00Z`,
      });
      out.push({
        id: `${prefix}-a-${t}`,
        chat_id: chatId,
        role: "assistant",
        author_name: chatId === "chat-b8-a" ? "Amadeus 架构助手" : "Codex 质量助手",
        content: [
          `【${spaceId}/${prefix} 第 ${t} 轮回复】${LONG_ZH_PARAGRAPH}`,
          t % 2 === 0 ? `\n${WIDE_CODE_SNIPPET}` : "",
          `\n本轮末行核对标记：${prefix.toUpperCase()}_TURN_${t}_TAIL_OK`,
        ]
          .filter(Boolean)
          .join("\n"),
        run_id: `run-${prefix}-${t}`,
        created_at: `2026-12-18T02:${minute}:25Z`,
      });
    }
    return out;
  };

  const olderPageA: TeamChatMessage[] = [];
  for (let t = 1; t <= 3; t += 1) {
    const minute = String(t).padStart(2, "0");
    olderPageA.push({
      id: `tm-a-old-u-${t}`,
      chat_id: "chat-b8-a",
      role: "user",
      author_name: "Allen",
      content: `【Team 补载旧历史 第 ${t} 轮提问】向上补入更早历史页面时，阅读锚点不应漂移，也不应增加未读。`,
      run_id: `run-old-${t}`,
      created_at: `2026-12-18T01:${minute}:00Z`,
    });
    olderPageA.push({
      id: `tm-a-old-a-${t}`,
      chat_id: "chat-b8-a",
      role: "assistant",
      author_name: "Amadeus 架构助手",
      content: `【Team 补载旧历史 第 ${t} 轮回复】${LONG_ZH_PARAGRAPH}`,
      run_id: `run-old-${t}`,
      created_at: `2026-12-18T01:${minute}:20Z`,
    });
  }

  return {
    employees,
    chats,
    messagesById: {
      "chat-b8-a": makeTurns("chat-b8-a", "tm-a", 6),
      "chat-b8-b": makeTurns("chat-b8-b", "tm-b", 6),
    },
    olderPageA,
  };
}
