import { expect, test } from "nsh/test";
import { stampCompletion } from "../state/app/soloTurnActions";
import type { SoloMessage } from "../transport/types";
import { fillTemplate, formatDuration } from "../utils/duration";

const assistant = (over: Partial<SoloMessage>): SoloMessage => ({
  id: "a1",
  sessionId: "s1",
  role: "assistant",
  content: "",
  createdAt: 1_000_000,
  ...over,
});

// Upstream packages/maker-shared/src/messageRender.ts formatDuration + usageDetails.duration* long format.
test("work group duration format matches upstream formatDuration", () => {
  expect(formatDuration(0)).toBe("1s");
  expect(formatDuration(12_400)).toBe("12s");
  expect(formatDuration(180_000)).toBe("3m");
  expect(formatDuration(185_000)).toBe("3m 5s");
  expect(formatDuration(2 * 3_600_000 + 5 * 60_000)).toBe("2h 5m");
  expect(formatDuration(26 * 3_600_000)).toBe("1d 2h 0m");
  expect(fillTemplate("已工作 {duration}", { duration: "3m" })).toBe("已工作 3m");
  expect(fillTemplate("{a}-{missing}", { a: 1 })).toBe("1-{missing}");
});

test("completion stamp", () => {
  // Streaming -> done stamps completedAt once; non-transitions and user rows are untouched.
  const done = stampCompletion(assistant({ streaming: true }), assistant({ streaming: false }));
  expect(typeof done.completedAt).toBe("number");
  const kept = stampCompletion(assistant({ streaming: true }), assistant({ streaming: false, completedAt: 5 }));
  expect(kept.completedAt).toBe(5);
  expect(stampCompletion(assistant({}), assistant({})).completedAt).toBe(undefined);
  const user = assistant({ role: "user", streaming: true });
  expect(stampCompletion(user, { ...user, streaming: false }).completedAt).toBe(undefined);
});
