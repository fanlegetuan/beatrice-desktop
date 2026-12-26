/**
 * [INPUT]: Production parseTranscriptJsonlToSoloMessages & mergeHydratedHistoryWithLiveMessages from soloSessionHistory.ts
 * [OUTPUT]: Exhaustive R3 verification for tool-only completed turns vs genuine same-turn partial tool chunks, conflicting tools, same text with distinct UUIDs, clock skew, and double-reload order/output stability
 * [POS]: Protocol test suite under src/protocol/ for Batch 9 Final R3
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import {
  mergeHydratedHistoryWithLiveMessages as merge,
  parseTranscriptJsonlToSoloMessages as parse,
} from "../state/app/soloSessionHistory";
import type { SoloMessage } from "../transport/types";

const BASE = 1_700_000_000_000;
const iso = (dt: number) => new Date(BASE + dt).toISOString();

test("R3 positive control: genuine in-flight same-turn tool-only chunk (no tool_result yet) deduplicates cleanly", () => {
  const remote = parse(
    [
      { type: "user", uuid: "u-live-flushed", timestamp: iso(0), message: { content: "检查目录" } },
      {
        type: "assistant",
        uuid: "a-live-flushed",
        timestamp: iso(600),
        message: { content: [{ type: "tool_use", id: "call-live-1", name: "Bash", input: { command: "ls" } }] },
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n"),
    "s-r3",
  );
  expect(remote[1].content).toBe("");
  expect(remote[1].toolCalls?.[0]?.output).toBe("");

  const local: SoloMessage[] = [
    { id: "msg-u", sessionId: "s-r3", role: "user", content: "检查目录", createdAt: BASE - 300 },
    {
      id: "msg-a",
      sessionId: "s-r3",
      role: "assistant",
      content: "正在执行",
      streaming: true,
      toolCalls: [{ id: "call-live-1", name: "Bash", summary: "ls", output: "" }],
      createdAt: BASE + 100,
    },
  ];
  const merged = merge(remote, local);
  expect(merged.map((m) => m.id)).toEqual(["msg-u", "msg-a"]);
  expect(merged[1].streaming).toBe(true);
  expect(merged[1].toolCalls?.[0]?.id).toBe("call-live-1");
});

test("R3 completed tool-only turn + repeated prompt preserves tool call ID, output, order & streaming even with 0ms delta or clock skew", () => {
  const remote = parse(
    [
      { type: "user", uuid: "old-u", timestamp: iso(0), message: { content: "继续分析" } },
      {
        type: "assistant",
        uuid: "old-a",
        timestamp: iso(1000),
        message: { content: [{ type: "tool_use", id: "call-read-1", name: "Read", input: { file_path: "a.ts" } }] },
      },
      {
        type: "user",
        uuid: "old-tr",
        timestamp: iso(1500),
        message: { content: [{ type: "tool_result", tool_use_id: "call-read-1", content: "old-result-content" }] },
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n"),
    "s-r3",
  );
  expect(remote[1].completedAt).toBe(BASE + 1500);

  // Even when client clock skew makes local createdAt equal remote createdAt (delta=0ms) OR 24h skewed!
  for (const offsetMs of [0, 15_000, -86_400_000, 86_400_000]) {
    const local: SoloMessage[] = [
      { id: "msg-u", sessionId: "s-r3", role: "user", content: "继续分析", createdAt: BASE + offsetMs },
      { id: "msg-a", sessionId: "s-r3", role: "assistant", content: "正在查找", streaming: true, createdAt: BASE + offsetMs + 500 },
    ];
    const r1 = merge(remote, local);
    const r2 = merge(remote, r1);
    expect(r1.map((m) => m.id)).toEqual(["hist-s-r3-old-u", "hist-s-r3-old-a", "msg-u", "msg-a"]);
    expect(r2.map((m) => m.id)).toEqual(r1.map((m) => m.id));
    expect(r1[1].toolCalls?.map((tc) => ({ id: tc.id, output: tc.output }))).toEqual([
      { id: "call-read-1", output: "old-result-content" },
    ]);
    expect(r1[3].streaming).toBe(true);
    expect(r1[3].content).toBe("正在查找");
  }
});

test("R3 different tools & same text with conflicting remoteUuid in same second are both preserved", () => {
  // 1) Different tools (Read a.ts vs Bash ls) within 500ms -> NEVER collapse
  const remoteRead: SoloMessage[] = [
    { id: "hist-u1", sessionId: "s-r3", role: "user", content: "检查项目", createdAt: BASE },
    {
      id: "hist-a1",
      sessionId: "s-r3",
      role: "assistant",
      content: "",
      toolCalls: [{ id: "tc-read", name: "Read", summary: "a.ts", output: "" }],
      createdAt: BASE + 200,
    },
  ];
  const localBash: SoloMessage[] = [
    { id: "msg-u2", sessionId: "s-r3", role: "user", content: "检查项目", createdAt: BASE + 500 },
    {
      id: "msg-a2",
      sessionId: "s-r3",
      role: "assistant",
      content: "",
      streaming: true,
      toolCalls: [{ id: "tc-bash", name: "Bash", summary: "ls -la", output: "" }],
      createdAt: BASE + 600,
    },
  ];
  const diffTools = merge(remoteRead, localBash);
  expect(diffTools.map((m) => m.id)).toEqual(["hist-u1", "hist-a1", "msg-u2", "msg-a2"]);
  expect(diffTools[1].toolCalls?.[0]?.id).toBe("tc-read");
  expect(diffTools[3].toolCalls?.[0]?.id).toBe("tc-bash");
  expect(diffTools[3].streaming).toBe(true);

  // 1b) Same tool name & summary in same second, but distinct real tool_use IDs -> NEVER collapse
  const localSameToolDistinctId: SoloMessage[] = [
    { id: "msg-u-read2", sessionId: "s-r3", role: "user", content: "检查项目", createdAt: BASE + 500 },
    {
      id: "msg-a-read2",
      sessionId: "s-r3",
      role: "assistant",
      content: "",
      streaming: true,
      toolCalls: [{ id: "tc-read-2", name: "Read", summary: "a.ts", output: "" }],
      createdAt: BASE + 600,
    },
  ];
  const sameToolDiffId = merge(remoteRead, localSameToolDistinctId);
  expect(sameToolDiffId.map((m) => m.id)).toEqual(["hist-u1", "hist-a1", "msg-u-read2", "msg-a-read2"]);
  expect(sameToolDiffId[1].toolCalls?.[0]?.id).toBe("tc-read");
  expect(sameToolDiffId[3].toolCalls?.[0]?.id).toBe("tc-read-2");
  expect(sameToolDiffId[3].streaming).toBe(true);

  // 2) Identical text + empty remote assistant within 200ms, but conflicting remoteUuid -> NEVER collapse
  const remoteUuidA: SoloMessage[] = [
    { id: "hist-uA", sessionId: "s-r3", role: "user", content: "继续分析", remoteUuid: "uuid-A", createdAt: BASE },
    {
      id: "hist-aA",
      sessionId: "s-r3",
      role: "assistant",
      content: "",
      toolCalls: [{ id: "tc-A", name: "Read", summary: "a.ts", output: "" }],
      createdAt: BASE + 100,
    },
  ];
  const localUuidB: SoloMessage[] = [
    { id: "msg-uB", sessionId: "s-r3", role: "user", content: "继续分析", remoteUuid: "uuid-B", createdAt: BASE + 200 },
    { id: "msg-aB", sessionId: "s-r3", role: "assistant", content: "正在查找", streaming: true, createdAt: BASE + 300 },
  ];
  const diffUuid = merge(remoteUuidA, localUuidB);
  expect(diffUuid.map((m) => m.id)).toEqual(["hist-uA", "hist-aA", "msg-uB", "msg-aB"]);
  expect(merge(remoteUuidA, diffUuid).map((m) => m.id)).toEqual(["hist-uA", "hist-aA", "msg-uB", "msg-aB"]);
});
