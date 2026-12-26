/**
 * Minimal UI test harness seeding two 80-message Solo sessions (`sess-d42-a` and `sess-d42-b`)
 * to verify D-42 long-session switching has zero blank/NewChatHomeView flash and zero jump.
 */
import { mount } from "nsh";
import { AppShell } from "../../app/AppShell";
import { enterDemoMode } from "../../state/app/demoMode";
import {
  activeSessionId,
  activeWorkspaceId,
  appMode,
  bootstrapApp,
  messagesBySession,
  sessions,
  workspaces,
} from "../../state/appStore";

bootstrapApp();
enterDemoMode();

const wsId = activeWorkspaceId() || workspaces()[0]?.id || "ws-demo-1";
const now = 1_797_218_760_000;

function buildLongMessages(sessionId: string, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${sessionId}-m-${i}`,
    sessionId,
    role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
    content:
      i % 2 === 0
        ? `长会话 ${sessionId} 第 ${i + 1} 轮提问：验证 D-42 切换无白帧与无跳位。`
        : `长会话 ${sessionId} 第 ${i + 1} 轮回复：\n- 段落 A：校验渲染稳定性。\n- 段落 B：校验滚动锚点恢复。`,
    createdAt: now + i * 1000,
  }));
}

sessions.set([
  {
    id: "sess-d42-a",
    workspaceId: wsId,
    title: "D-42 长会话 Alpha",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    updatedAt: now - 5_000,
  },
  {
    id: "sess-d42-b",
    workspaceId: wsId,
    title: "D-42 长会话 Beta",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    permissionMode: "default",
    updatedAt: now - 15_000,
  },
]);
messagesBySession.set({
  "sess-d42-a": buildLongMessages("sess-d42-a", 80),
  "sess-d42-b": buildLongMessages("sess-d42-b", 80),
});
activeSessionId.set("sess-d42-a");
appMode.set("solo");

mount(() => <AppShell />);
