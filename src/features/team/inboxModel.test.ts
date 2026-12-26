import { describe, expect, test } from "nsh/test";
import { setAppLocale } from "../../i18n";
import type { TeamInboxEntry } from "../../transport/types";
import { formatInboxDetailLabel } from "./inboxModel";

function makeEntry(patch: Partial<TeamInboxEntry>): TeamInboxEntry {
  return {
    id: "inb-test",
    issue_id: "iss-1",
    identifier: "BEA-101",
    title: "Test issue",
    status_name: "进行中",
    priority: "high",
    unread: true,
    summary: "Body line 1\nBody line 2",
    updated_at: "2026-12-14T03:26:00.000Z",
    ...patch,
  };
}

describe("inboxModel.formatInboxDetailLabel (upstream InboxPage.tsx parity)", () => {
  test("renders normalized body for mentioned/new_comment and first line for goal_digest", () => {
    setAppLocale("zh-CN");
    expect(formatInboxDetailLabel(makeEntry({ type: "mentioned", summary: "  Hello   world \n next " }))).toBe(
      "Hello world next",
    );
    expect(formatInboxDetailLabel(makeEntry({ type: "new_comment", summary: "Reviewed diff" }))).toBe(
      "Reviewed diff",
    );
    expect(formatInboxDetailLabel(makeEntry({ type: "goal_digest", summary: "First line\nSecond" }))).toBe(
      "First line",
    );
  });

  test("maps known types to localized labels and falls back to raw type for unmapped kinds (matches Electron)", () => {
    setAppLocale("zh-CN");
    expect(formatInboxDetailLabel(makeEntry({ type: "status_changed" }))).toBe("状态已更改");
    expect(formatInboxDetailLabel(makeEntry({ type: "mention" }))).toBe("mention");
    expect(formatInboxDetailLabel(makeEntry({ type: undefined, summary: "Legacy summary" }))).toBe(
      "Legacy summary",
    );
  });
});
