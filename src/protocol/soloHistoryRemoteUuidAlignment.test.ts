/**
 * [INPUT]: Production mergeHydratedHistoryWithLiveMessages & parseTranscriptJsonlToSoloMessages from soloSessionHistory.ts
 * [OUTPUT]: Comprehensive edge test suite for Batch 9 Supplemental Task C (trusted ID/UUID priority, clock skew, repeated Q&A, code spaces/newlines, attachments, tool events, incomplete local replies, full/partial/single-message fallback, and double-reload idempotency)
 * [POS]: Protocol test suite under src/protocol/ for Batch 9 Supplemental Task C
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import { mergeHydratedHistoryWithLiveMessages as merge } from "../state/app/soloSessionHistory";
import type { SoloMessage } from "../transport/types";

function msg(overrides: Partial<SoloMessage> & Pick<SoloMessage, "id" | "role" | "content">): SoloMessage {
  return {
    sessionId: "sess-c",
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

test("Task C trusted identity: matching remoteUuid aligns across disjoint IDs; conflicting remoteUuid keeps distinct repeated Q&A", () => {
  const remoteSame = [
    msg({ id: "hist-u1", role: "user", content: "重复问答", remoteUuid: "uuid-1", createdAt: 1_700_000_000_000 }),
    msg({ id: "hist-a1", role: "assistant", content: "相同回复", remoteUuid: "uuid-a1", createdAt: 1_700_000_001_000 }),
  ];
  const localSame = [
    msg({ id: "msg-u1", role: "user", content: "重复问答", remoteUuid: "uuid-1", createdAt: 1_700_086_400_000 }),
    msg({ id: "msg-a1", role: "assistant", content: "相同回复", remoteUuid: "uuid-a1", createdAt: 1_700_086_401_000 }),
  ];
  const sameMerged = merge(remoteSame, localSame);
  expect(sameMerged.map((m) => m.id)).toEqual(["msg-u1", "msg-a1"]);

  // Conflicting remoteUuid with identical text -> genuinely distinct turns, MUST keep all 4!
  const localDistinct = [
    msg({ id: "msg-u2", role: "user", content: "重复问答", remoteUuid: "uuid-2", createdAt: 1_700_000_010_000 }),
    msg({ id: "msg-a2", role: "assistant", content: "相同回复", remoteUuid: "uuid-a2", createdAt: 1_700_000_011_000 }),
  ];
  const distinctMerged = merge(remoteSame, localDistinct);
  expect(distinctMerged.map((m) => m.id)).toEqual(["hist-u1", "hist-a1", "msg-u2", "msg-a2"]);
});

test("Task C distinct repeated Q&A: Case A reload does NOT swallow a brand-new second identical turn within 120s", () => {
  const t1u = msg({ id: "hist-1", role: "user", content: "hi", createdAt: 1000 });
  const t1a = msg({ id: "hist-2", role: "assistant", content: "ok", createdAt: 2000 });
  const t2u = msg({ id: "msg-3", role: "user", content: "hi", createdAt: 12_000 });
  const t2a = msg({ id: "msg-4", role: "assistant", content: "ok", createdAt: 13_000 });

  // Remote hasn't flushed Turn 2 yet -> Turn 2 must NOT be dropped against already-matched Turn 1!
  const beforeFlush = merge([t1u, t1a], [t1u, t1a, t2u, t2a]);
  expect(beforeFlush.map((m) => m.id)).toEqual(["hist-1", "hist-2", "msg-3", "msg-4"]);

  // Remote flushes Turn 2 with new hist IDs -> aligns 1-to-1 to exactly 4 messages (no 6-msg dup, no 2-msg loss)
  const h3 = msg({ id: "hist-3", role: "user", content: "hi", createdAt: 12_500 });
  const h4 = msg({ id: "hist-4", role: "assistant", content: "ok", createdAt: 13_500 });
  const afterFlush = merge([t1u, t1a, h3, h4], [t1u, t1a, t2u, t2a]);
  expect(afterFlush.map((m) => m.id)).toEqual(["hist-1", "hist-2", "msg-3", "msg-4"]);

  // User adds Turn 3 ("hi"/"ok") -> all 6 messages preserved!
  const t3u = msg({ id: "msg-5", role: "user", content: "hi", createdAt: 25_000 });
  const t3a = msg({ id: "msg-6", role: "assistant", content: "ok", createdAt: 26_000 });
  const threeTurns = merge([t1u, t1a, h3, h4], [t1u, t1a, t2u, t2a, t3u, t3a]);
  expect(threeTurns.map((m) => m.id)).toEqual(["hist-1", "hist-2", "msg-3", "msg-4", "msg-5", "msg-6"]);

  // Disjoint repeated user prompt with DIFFERENT assistant reply within 30s -> must NOT drop Turn 1!
  const diffReply = merge(
    [t1u, t1a],
    [
      msg({ id: "msg-u2", role: "user", content: "hi", createdAt: 20_000 }),
      msg({ id: "msg-a2", role: "assistant", content: "different reply", createdAt: 21_000 }),
    ],
  );
  expect(diffReply.map((m) => m.content)).toEqual(["hi", "ok", "hi", "different reply"]);
});

test("Task C preserves semantic differences: code spaces, newlines, attachments, tool events, and incomplete local streaming replies", () => {
  const tRemote = 1_700_000_000_000;
  const tLocal = 1_700_086_400_000;

  // 1. Attachments (mediaItems & generatedFiles)
  const remoteNoImg = [
    msg({ id: "h-u1", role: "user", content: "看看这张图", createdAt: tRemote }),
    msg({ id: "h-a1", role: "assistant", content: "好的", createdAt: tRemote + 1000 }),
  ];
  const localWithImg = [
    msg({
      id: "l-u1",
      role: "user",
      content: "看看这张图",
      mediaItems: [{ id: "img-1", kind: "image", src: "file:///a.png", filename: "a.png" }],
      createdAt: tLocal,
    }),
    msg({ id: "l-a1", role: "assistant", content: "好的", createdAt: tLocal + 1000 }),
  ];
  expect(merge(remoteNoImg, localWithImg).length).toBe(4);

  const remoteImgA = [
    msg({
      id: "h-u-imgA",
      role: "user",
      content: "看看这张图",
      mediaItems: [{ id: "img-1", kind: "image", src: "file:///a.png", filename: "a.png" }],
      createdAt: tRemote,
    }),
    msg({ id: "h-a-imgA", role: "assistant", content: "好的", createdAt: tRemote + 1000 }),
  ];
  const localImgB = [
    msg({
      id: "l-u-imgB",
      role: "user",
      content: "看看这张图",
      mediaItems: [{ id: "img-2", kind: "image", src: "file:///b.png", filename: "b.png" }],
      createdAt: tLocal,
    }),
    msg({ id: "l-a-imgB", role: "assistant", content: "好的", createdAt: tLocal + 1000 }),
  ];
  expect(merge(remoteImgA, localImgB).length).toBe(4);
  // Exact same attachment across clock skew -> deduped cleanly to 2!
  expect(merge(remoteImgA, localWithImg).length).toBe(2);

  // 2. Tool events
  const remoteToolRead = [
    msg({ id: "h-tu", role: "user", content: "检查文件", createdAt: tRemote }),
    msg({
      id: "h-ta",
      role: "assistant",
      content: "已执行",
      toolCalls: [{ id: "tc-1", name: "Read", summary: "a.ts", output: "ok" }],
      createdAt: tRemote + 1000,
    }),
  ];
  const localToolBash = [
    msg({ id: "l-tu", role: "user", content: "检查文件", createdAt: tLocal }),
    msg({
      id: "l-ta",
      role: "assistant",
      content: "已执行",
      toolCalls: [{ id: "tc-2", name: "Bash", summary: "ls -la", output: "ok" }],
      createdAt: tLocal + 1000,
    }),
  ];
  expect(merge(remoteToolRead, localToolBash).length).toBe(4);
  // Same tool name/summary/output across clock skew -> deduped to 2!
  const localSameTool = [
    msg({ id: "l-tu2", role: "user", content: "检查文件", createdAt: tLocal }),
    msg({
      id: "l-ta2",
      role: "assistant",
      content: "已执行",
      toolCalls: [{ id: "tc-1", name: "Read", summary: "a.ts", output: "ok" }],
      createdAt: tLocal + 1000,
    }),
  ];
  expect(merge(remoteToolRead, localSameTool).length).toBe(2);

  // 3. Incomplete local streaming reply MUST NOT be swallowed by earlier completed remote turn
  const completedRemote = [
    msg({ id: "h-cu", role: "user", content: "继续分析", createdAt: 1000 }),
    msg({ id: "h-ca", role: "assistant", content: "已完成分析", completedAt: 2000, createdAt: 2000 }),
  ];
  const incompleteLocal = [
    msg({ id: "l-su", role: "user", content: "继续分析", createdAt: 15_000 }),
    msg({ id: "l-sa", role: "assistant", content: "已完成", streaming: true, createdAt: 15_500 }),
  ];
  const keptIncomplete = merge(completedRemote, incompleteLocal);
  expect(keptIncomplete.map((m) => m.id)).toEqual(["h-cu", "h-ca", "l-su", "l-sa"]);
  expect(keptIncomplete[3].streaming).toBe(true);

  // 4. CRLF vs LF matches exact turn, while internal spaces & extra blank lines stay distinct
  const crlfRemote = [
    msg({ id: "h-lf-u", role: "user", content: "line1\r\nline2", createdAt: tRemote }),
    msg({ id: "h-lf-a", role: "assistant", content: "ok", createdAt: tRemote + 1000 }),
  ];
  const lfLocal = [
    msg({ id: "l-lf-u", role: "user", content: "line1\nline2", createdAt: tLocal }),
    msg({ id: "l-lf-a", role: "assistant", content: "ok", createdAt: tLocal + 1000 }),
  ];
  expect(merge(crlfRemote, lfLocal).length).toBe(2);

  const extraBlankLineLocal = [
    msg({ id: "l-lf-u2", role: "user", content: "line1\n\nline2", createdAt: tLocal }),
    msg({ id: "l-lf-a2", role: "assistant", content: "ok", createdAt: tLocal + 1000 }),
  ];
  expect(merge(crlfRemote, extraBlankLineLocal).length).toBe(4);
});

test("Task C full match, head/tail partial overlap, single-message fallback, and double-reload idempotency", () => {
  const r1 = msg({ id: "h1", role: "user", content: "T1", createdAt: 1000 });
  const r2 = msg({ id: "h2", role: "assistant", content: "A1", createdAt: 2000 });
  const r3 = msg({ id: "h3", role: "user", content: "T2", createdAt: 3000 });
  const r4 = msg({ id: "h4", role: "assistant", content: "A2", createdAt: 4000 });
  const r5 = msg({ id: "h5", role: "user", content: "T3", createdAt: 5000 });
  const r6 = msg({ id: "h6", role: "assistant", content: "A3", createdAt: 6000 });

  // 1. Full match where remote has older + newer turns around live
  const l3 = msg({ id: "m3", role: "user", content: "T2", createdAt: 99_003_000 });
  const l4 = msg({ id: "m4", role: "assistant", content: "A2", createdAt: 99_004_000 });
  const full1 = merge([r1, r2, r3, r4, r5, r6], [l3, l4]);
  expect(full1.map((m) => m.id)).toEqual(["h1", "h2", "m3", "m4", "h5", "h6"]);
  // Double reload MUST be identical!
  const full2 = merge([r1, r2, r3, r4, r5, r6], full1);
  expect(full2.map((m) => m.id)).toEqual(full1.map((m) => m.id));

  // 2. Partial suffix/prefix overlap (remote=[T1, T2], live=[T2, T3])
  const l5 = msg({ id: "m5", role: "user", content: "T3", createdAt: 99_005_000 });
  const l6 = msg({ id: "m6", role: "assistant", content: "A3", createdAt: 99_006_000 });
  const partial1 = merge([r1, r2, r3, r4], [l3, l4, l5, l6]);
  expect(partial1.map((m) => m.id)).toEqual(["h1", "h2", "m3", "m4", "m5", "m6"]);
  // Double reload MUST be identical!
  const partial2 = merge([r1, r2, r3, r4], partial1);
  expect(partial2.map((m) => m.id)).toEqual(partial1.map((m) => m.id));

  // 3. Single-message tail fallback does NOT eat an earlier repeated single message!
  const dupSingle = merge(
    [
      msg({ id: "h-ok-1", role: "user", content: "OK", createdAt: 1000 }),
      msg({ id: "h-ok-2", role: "user", content: "OK", createdAt: 5000 }),
    ],
    [msg({ id: "l-ok-2", role: "user", content: "OK", createdAt: 5200 })],
  );
  expect(dupSingle.map((m) => m.id)).toEqual(["h-ok-1", "l-ok-2"]);
  // Double reload of single-message fallback MUST be identical!
  const dupSingle2 = merge(
    [
      msg({ id: "h-ok-1", role: "user", content: "OK", createdAt: 1000 }),
      msg({ id: "h-ok-2", role: "user", content: "OK", createdAt: 5000 }),
    ],
    dupSingle,
  );
  expect(dupSingle2.map((m) => m.id)).toEqual(["h-ok-1", "l-ok-2"]);
});
