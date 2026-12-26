import { test, expect } from "nsh/test";
import {
  activeSessionId,
  activeWorkspaceId,
  connectionMode,
  createSoloSession,
  messagesBySession,
  quickChatOpen,
  resetAccountScopedStores,
  reviewEvidence,
  selectSoloSession,
  sessions,
  sessionsForWorkspace,
  settingsScope,
  workspaces,
} from "../state/appStore";
import { appendMessage } from "../state/app/soloTurnActions";
import {
  matchTranscriptPathForSession,
  parseTranscriptJsonlToSoloMessages,
} from "../state/app/soloSessionHistory";
import { toggleQuickChatPopup } from "../components/layout/QuickChatPopup";

test("DIFF-001: parseTranscriptJsonlToSoloMessages parses Claude & Codex JSONL turns cleanly", () => {
  const sample = [
    JSON.stringify({ type: "summary", summary: "ignore me" }),
    JSON.stringify({
      type: "user",
      uuid: "u-1",
      timestamp: "2026-12-13T10:00:00Z",
      message: { role: "user", content: "检查 beatrice-client-nsh 项目" },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "a-1",
      timestamp: "2026-12-13T10:00:05Z",
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Inspecting repository structure" },
          { type: "tool_use", id: "t-1", name: "Read", input: { path: "App.tsx" } },
          { type: "text", text: "以下是五层改进建议。" },
        ],
      },
    }),
    JSON.stringify({
      type: "response_item",
      timestamp: 1765620010,
      payload: {
        role: "user",
        content: [{ type: "input_text", text: "不用了 先这样吧" }],
      },
    }),
    JSON.stringify({ type: "user", isMeta: true, message: { content: "meta ignored" } }),
  ].join("\n");

  const msgs = parseTranscriptJsonlToSoloMessages(sample, "sess-1");
  expect(msgs.length).toBe(3);
  expect(msgs[0].role).toBe("user");
  expect(msgs[0].content).toBe("检查 beatrice-client-nsh 项目");
  expect(msgs[1].role).toBe("assistant");
  expect(msgs[1].thinking).toBe("Inspecting repository structure");
  expect(msgs[1].toolCalls?.length).toBe(1);
  expect(msgs[1].content).toBe("以下是五层改进建议。");
  expect(msgs[2].content).toBe("不用了 先这样吧");

  const matched = matchTranscriptPathForSession(
    [
      { path: "/home/op/claude-home/projects/-repo/abc123456.jsonl", size: 1200 },
      { path: "/home/op/claude-home/projects/-repo/other.jsonl", size: 400 },
    ],
    { id: "s1", resumeId: "abc123456", serverSessionId: null },
  );
  expect(matched).toBe("/home/op/claude-home/projects/-repo/abc123456.jsonl");
});

test("DIFF-002 & DIFF-007: ephemeral draft sessions do not spam sidebar and workspace switch clears stale git branch", () => {
  resetAccountScopedStores();
  connectionMode.set("real");
  const now = Date.now();
  workspaces.set([
    { id: "ws-git", name: "beatrice-client-nsh", kind: "awb", rootUri: "awb://beatrice-client-nsh", updatedAt: now },
    { id: "ws-default", name: "default", kind: "awb", rootUri: "awb://default", updatedAt: now },
  ]);
  activeWorkspaceId.set("ws-git");

  // Repeated "New" clicks reuse single ephemeral draft and keep sidebar list clean (0 phantom items)
  createSoloSession("ws-git");
  const firstDraftId = activeSessionId();
  createSoloSession("ws-git");
  expect(activeSessionId()).toBe(firstDraftId);
  expect(sessionsForWorkspace("ws-git").length).toBe(0);

  // Sending a message materializes the draft into the sidebar
  appendMessage(firstDraftId, {
    id: "m-1",
    sessionId: firstDraftId,
    role: "user",
    content: "你好",
    createdAt: now,
  });
  expect(sessionsForWorkspace("ws-git").length).toBe(1);
  expect(sessions().find((s) => s.id === firstDraftId)?.ephemeralDraft).toBe(false);

  // Simulate stale branch from ws-git, then select a session in non-git ws-default -> branch cleared immediately
  reviewEvidence.set({
    isGitRepo: true,
    dirty: true,
    branch: "parity/ui-layout-alignment",
    stagedFiles: [],
    unstagedFiles: [],
    untrackedFiles: [],
    stagedDiff: "",
    unstagedDiff: "",
  });
  const defSess = {
    id: "sess-def",
    workspaceId: "ws-default",
    title: "新会话 2",
    engine: "codex" as const,
    model: "gpt-6-luna",
    permissionMode: "default" as const,
    updatedAt: now,
  };
  sessions.set([...sessions(), defSess]);
  messagesBySession.set({ ...messagesBySession(), "sess-def": [{ id: "m-def", sessionId: "sess-def", role: "user", content: "你好", createdAt: now }] });

  selectSoloSession("sess-def");
  expect(activeWorkspaceId()).toBe("ws-default");
  expect(reviewEvidence().branch).toBe("");
  expect(reviewEvidence().isGitRepo).toBe(false);

  // DIFF-003 & DIFF-006 signals reset cleanly on account switch
  toggleQuickChatPopup();
  expect(quickChatOpen()).toBe(true);
  settingsScope.set("team");
  resetAccountScopedStores();
  expect(quickChatOpen()).toBe(false);
  expect(settingsScope()).toBe("app");
});
