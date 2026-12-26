import { test, expect } from "nsh/test";
import { formatShortcutCombo } from "../components/ui/AppTooltip";
import {
  buildEmployeeActivityMap,
  formatChatListTime,
  formatTeamReplyTime,
  lastActiveDays,
} from "../features/team/employeesChatModel";
import { statusCategoryTintHex } from "../features/team/issueBoardStyleHelpers";
import { rightSidebarWidth } from "../state/app/coreSignals";
import { automationTemplates } from "../state/m3Store";
import { createSpaceIssue } from "../transport/team/issuesApi";
import type { AwbSessionCredentials } from "../transport/types";

test("DIFF-012: Team Chat timestamps use deterministic 24h format with zero AM/PM leak", () => {
  const now = new Date(2026, 11, 16, 15, 0, 0);
  const sameDay = new Date(2026, 11, 16, 14, 48, 0).toISOString();
  const prevDay = new Date(2026, 11, 14, 14, 48, 0).toISOString();

  expect(formatChatListTime(sameDay, "zh-CN", now)).toBe("14:48");
  expect(formatChatListTime(prevDay, "zh-CN", now)).toBe("12/14");
  const replyStr = formatTeamReplyTime(prevDay, "zh-CN", now);
  expect(replyStr).toBe("12/14 14:48");
  expect(replyStr.includes("PM")).toBe(false);
  expect(replyStr.includes("AM")).toBe(false);
});

test("DIFF-015: statusCategoryTintHex maps blocked=red, in_review=green, done=blue", () => {
  expect(statusCategoryTintHex("started", "blocked")).toBe("#ef4444");
  expect(statusCategoryTintHex("started", "in_review")).toBe("#22c55e");
  expect(statusCategoryTintHex("completed", "done")).toBe("#3b82f6");
});

test("DIFF-016: buildEmployeeActivityMap aggregates real daily buckets and computes exact lastActiveDays", () => {
  const today = new Date(2026, 11, 16);
  const map = buildEmployeeActivityMap(
    [
      { employee_id: "emp-codex", date: "2026-12-16", run_count: 5, failed_count: 1, cancelled_count: 0 },
      { employee_id: "emp-assistant", date: "2026-12-14", run_count: 3, failed_count: 0, cancelled_count: 0 },
    ],
    30,
    today,
  );
  const codexAct = map.get("emp-codex");
  const assistantAct = map.get("emp-assistant");
  expect(lastActiveDays(codexAct)).toBe(0);
  expect(lastActiveDays(assistantAct)).toBe(2);
  expect(codexAct?.buckets[29]).toEqual({ total: 5, completed: 4, failed: 1, cancelled: 0 });
});

test("DIFF-011 & DIFF-018 & DIFF-022: automation templates pre-seeded, RSB default width 460, Mod+ localized", () => {
  expect(automationTemplates().length).toBeGreaterThanOrEqual(6);
  expect(rightSidebarWidth()).toBe(460);
  expect(formatShortcutCombo("Mod+K", "windows")).toBe("Ctrl+K");
  expect(formatShortcutCombo("Mod+Shift+L", "linux")).toBe("Ctrl+Shift+L");
  expect(formatShortcutCombo("Mod+,", "macos")).toBe("⌘,");
});

test("DIFF-013: createSpaceIssue sends exact wire body including description and project_id", async () => {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url, method: init?.method ?? "GET", body });
    return new Response(
      JSON.stringify({
        id: "iss-999",
        space_id: "sp-1",
        identifier: "BEA-999",
        title: body.title,
        status: body.status ?? "todo",
        status_name: "待办",
        priority: body.priority ?? "high",
        project_id: body.project_id ?? null,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const creds: AwbSessionCredentials = {
      controlPlaneUrl: "https://cp.example.com",
      nodeUrl: "https://node.example.com",
      nodeId: "node-1",
      userId: "usr-1",
      username: "allen",
      displayName: "Allen",
      nodeAccessToken: "tok-1",
      nodeExpiresAt: Date.now() + 60_000,
    };
    const res = await createSpaceIssue(creds, "sp-1", {
      title: "Fix live audit issues",
      description: "Detailed acceptance criteria",
      priority: "high",
      status: "in_progress",
      project_id: "proj-42",
    });
    expect(calls.length).toBe(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://cp.example.com/team/v1/spaces/sp-1/issues");
    expect(calls[0].body).toEqual({
      title: "Fix live audit issues",
      description: "Detailed acceptance criteria",
      priority: "high",
      status: "in_progress",
      project_id: "proj-42",
    });
    expect(res.project_id).toBe("proj-42");
  } finally {
    globalThis.fetch = origFetch;
  }
});
