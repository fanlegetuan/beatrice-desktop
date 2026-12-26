/**
 * INPUT:  `soloTurnActions`, `soloInteractiveActions`, `persistence.ts`, `BeatriceStore`,
 *         and `composerEditorBus` / `composerDraftStore`.
 * OUTPUT: Extended Batch 6 Task 1 unit + SQLite persistence regression suite verifying:
 *         1. Pure attachment-only sent user message -> fork prefills `""` and zero attachments.
 *         2. Multi-attachment sent user message -> fork prefills ONLY raw user text (zero regex stripping).
 *         3. Quoted + attached sent user message -> fork preserves inline quote chip (`composerHasAtomChips`)
 *            and user text while omitting client attachment prefix.
 *         4. Hand-typed `[附件: ...]` text with zero real attachments -> preserved verbatim on fork.
 *         5. Legacy history message (`userPromptText === undefined`) -> preserves `content` verbatim.
 *         6. Real `BeatriceStore` SQLite round-trip persists `userPromptText` (including `""` for
 *            attachment-only turns) across cold restart reload so forking after restart behaves identically.
 * POS:    Permanent Batch 6 Task 1 extended regression test suite (`src/protocol/`).
 */
import { expect, test } from "nsh/test";
import { BeatriceStore } from "beatrice-native";
import { composerHasAtomChips } from "../state/composerDraftStore";
import {
  activeSessionId,
  activeWorkspaceId,
  appMode,
  bumpAuthEpoch,
  composerDraft,
  connectionMode,
  credentials,
  messagesBySession,
  resetAccountScopedStores,
  sessions,
  setNativeStoreForTesting,
  workspaces,
} from "../state/app/coreSignals";
import { sendSoloMessage, stopStreaming } from "../state/app/soloTurnActions";
import { forkSessionAtMessage } from "../state/app/soloInteractiveActions";
import { composerAttachments } from "../state/m3Store";
import {
  accountNamespace,
  hydrateRealAccountState,
  persistRealAccountState,
  setActivePersistenceOwner,
} from "../state/persistence";
import type { AwbSessionCredentials, SoloWorkspaceItem } from "../transport/types";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.fork-ext.test",
  nodeId: "node-fork-ext",
  nodeUrl: "https://node.fork-ext.test",
  nodeAccessToken: "tok-fork-ext",
  nodeExpiresAt: Date.now() + 3_600_000,
  userId: "u-fork-ext",
  username: "fork-ext",
  displayName: "Fork Ext",
};

const OWNER = accountNamespace(CREDS);

function seedDemoBase(wsList: SoloWorkspaceItem[]) {
  stopStreaming();
  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set("demo");
  appMode.set("solo");
  workspaces.set(wsList);
  activeWorkspaceId.set(wsList[0].id);
  const now = 1_800_000_000_000;
  sessions.set([
    {
      id: "sess-src",
      workspaceId: wsList[0].id,
      title: "Source Session",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      permissionMode: "default",
      pinned: false,
      ephemeralDraft: false,
      updatedAt: now,
    },
  ]);
  messagesBySession.set({
    "sess-src": [
      {
        id: "m-0",
        sessionId: "sess-src",
        role: "user",
        content: "开场提问",
        createdAt: now - 2000,
      },
      {
        id: "m-1",
        sessionId: "sess-src",
        role: "assistant",
        content: "开场回复",
        createdAt: now - 1000,
      },
    ],
  });
  activeSessionId.set("sess-src");
}

test("Batch 6 Task 1: pure-attachment, multi-attachment, quoted+attached, hand-typed, and legacy user-message forks", async () => {
  const wsList: SoloWorkspaceItem[] = [
    { id: "ws-a", name: "alpha", kind: "awb", rootUri: "awb://alpha", updatedAt: 1_800_000_000_000 },
  ];

  // 1. Pure attachment-only message (rawText === "") -> fork prefills "" and 0 attachments
  seedDemoBase(wsList);
  composerAttachments.set([
    { id: "a1", name: "only.png", remotePath: "uploads/100-only.png", size: 42, mimeType: "image/png" },
  ]);
  composerDraft.set("");
  await sendSoloMessage();
  const pureAttUser = (messagesBySession()["sess-src"] ?? []).filter((m) => m.role === "user").at(-1)!;
  expect(pureAttUser.content).toBe("[附件: uploads/100-only.png (42 B)]");
  expect(pureAttUser.userPromptText).toBe("");

  const pureFork = forkSessionAtMessage("sess-src", pureAttUser.id);
  expect(pureFork).not.toBeNull();
  expect(composerDraft()).toBe("");
  expect(composerAttachments()).toEqual([]);

  // 2. Multi-attachment message -> full wire payload keeps all attachments; fork prefills ONLY raw user text
  seedDemoBase(wsList);
  composerAttachments.set([
    { id: "m1", name: "one.txt", remotePath: "uploads/201-one.txt", size: 10, mimeType: "text/plain" },
    { id: "m2", name: "two.md", remotePath: "uploads/202-two.md", size: 20, mimeType: "text/markdown" },
  ]);
  composerDraft.set("请对比这两份文档");
  await sendSoloMessage();
  const multiUser = (messagesBySession()["sess-src"] ?? []).filter((m) => m.role === "user").at(-1)!;
  expect(multiUser.content).toBe("[附件: uploads/201-one.txt (10 B)] [附件: uploads/202-two.md (20 B)]\n\n请对比这两份文档");
  expect(multiUser.userPromptText).toBe("请对比这两份文档");

  const multiFork = forkSessionAtMessage("sess-src", multiUser.id);
  expect(multiFork).not.toBeNull();
  expect(composerDraft()).toBe("请对比这两份文档");
  expect(composerAttachments()).toEqual([]);

  // 3. Quoted + attached message -> fork preserves quote markers & atom chip while omitting attachment prefix
  seedDemoBase(wsList);
  const quotedPrompt = "> <!-- cindy-composer-quote -->\n> 引用一段关键代码\n\n请基于这段引用重构";
  composerAttachments.set([
    { id: "q1", name: "spec.md", remotePath: "uploads/301-spec.md", size: 88, mimeType: "text/markdown" },
  ]);
  composerDraft.set(quotedPrompt);
  await sendSoloMessage();
  const quotedUser = (messagesBySession()["sess-src"] ?? []).filter((m) => m.role === "user").at(-1)!;
  expect(quotedUser.content).toContain("uploads/301-spec.md");
  expect(quotedUser.content).toContain("请基于这段引用重构");
  expect(quotedUser.quotesEncoded).toBe(true);
  expect(quotedUser.userPromptText).toBe(quotedPrompt);

  const quotedFork = forkSessionAtMessage("sess-src", quotedUser.id);
  expect(quotedFork).not.toBeNull();
  expect(composerDraft()).toBe(quotedPrompt);
  expect(composerDraft()).not.toContain("uploads/301-spec.md");
  expect(composerHasAtomChips()).toBe(true);
  expect(composerAttachments()).toEqual([]);

  // 4. Hand-typed `[附件: ...]` text with NO client attachments -> userPromptText undefined, preserved verbatim
  seedDemoBase(wsList);
  const handTyped = "[附件: uploads/manual.txt (1 B)]\n\n用户手动粘贴的示例";
  composerAttachments.set([]);
  composerDraft.set(handTyped);
  await sendSoloMessage();
  const handUser = (messagesBySession()["sess-src"] ?? []).filter((m) => m.role === "user").at(-1)!;
  expect(handUser.userPromptText).toBeUndefined();
  expect(handUser.content).toBe(handTyped);

  const handFork = forkSessionAtMessage("sess-src", handUser.id);
  expect(handFork).not.toBeNull();
  expect(composerDraft()).toBe(handTyped);

  // 5. Legacy history row (no userPromptText metadata) -> fallback preserves content verbatim
  seedDemoBase(wsList);
  messagesBySession.set({
    "sess-src": [
      ...(messagesBySession()["sess-src"] ?? []),
      {
        id: "m-legacy",
        sessionId: "sess-src",
        role: "user",
        content: "[附件: uploads/legacy.txt (5 B)]\n\n旧历史文本",
        createdAt: 1_800_000_000_500,
      },
    ],
  });
  const legacyFork = forkSessionAtMessage("sess-src", "m-legacy");
  expect(legacyFork).not.toBeNull();
  expect(composerDraft()).toBe("[附件: uploads/legacy.txt (5 B)]\n\n旧历史文本");
});

test("Batch 6 Task 1: SQLite cold-restart persistence preserves userPromptText (including empty string for pure attachments)", async () => {
  const store = BeatriceStore.openPath(":memory:");
  setNativeStoreForTesting(store);
  const wsList: SoloWorkspaceItem[] = [
    { id: "ws-a", name: "alpha", kind: "awb", rootUri: "awb://alpha", updatedAt: 1_800_000_000_000 },
  ];

  try {
    resetAccountScopedStores();
    bumpAuthEpoch();
    connectionMode.set("real");
    credentials.set(CREDS);
    setActivePersistenceOwner(OWNER);
    workspaces.set(wsList);
    activeWorkspaceId.set("ws-a");

    const now = 1_800_000_000_000;
    const sess = {
      id: "sess-sqlite-fork",
      workspaceId: "ws-a",
      title: "SQLite Fork Test",
      engine: "claude-code" as const,
      model: "claude-sonnet-4-6",
      permissionMode: "default" as const,
      pinned: false,
      ephemeralDraft: false,
      updatedAt: now,
    };
    const msgs = [
      {
        id: "m-att-text",
        sessionId: sess.id,
        role: "user" as const,
        content: "[附件: uploads/401-a.txt (12 B)]\n\n重启后仍只保留正文",
        userPromptText: "重启后仍只保留正文",
        createdAt: now,
      },
      {
        id: "m-att-only",
        sessionId: sess.id,
        role: "user" as const,
        content: "[附件: uploads/402-only.png (99 B)]",
        userPromptText: "",
        createdAt: now + 100,
      },
    ];

    persistRealAccountState(OWNER, store, [sess], { [sess.id]: msgs });

    // Simulate cold restart reload from SQLite
    resetAccountScopedStores();
    bumpAuthEpoch();
    connectionMode.set("real");
    credentials.set(CREDS);
    setActivePersistenceOwner(OWNER);
    workspaces.set(wsList);
    activeWorkspaceId.set("ws-a");

    const hydrated = await hydrateRealAccountState(OWNER, store, wsList);
    expect(hydrated).not.toBeNull();
    const reloadedMsgs = hydrated!.messagesBySession[sess.id] ?? [];
    expect(reloadedMsgs.length).toBe(2);
    expect(reloadedMsgs[0].userPromptText).toBe("重启后仍只保留正文");
    expect(reloadedMsgs[1].userPromptText).toBe("");

    sessions.set(hydrated!.sessions);
    messagesBySession.set(hydrated!.messagesBySession);
    activeSessionId.set(sess.id);

    // Forking text+attachment after reload -> ONLY raw text
    const f1 = forkSessionAtMessage(sess.id, "m-att-text");
    expect(f1).not.toBeNull();
    expect(composerDraft()).toBe("重启后仍只保留正文");
    expect(composerAttachments()).toEqual([]);

    // Forking pure-attachment after reload -> empty composer
    const f2 = forkSessionAtMessage(sess.id, "m-att-only");
    expect(f2).not.toBeNull();
    expect(composerDraft()).toBe("");
    expect(composerAttachments()).toEqual([]);
  } finally {
    setNativeStoreForTesting(null);
    resetAccountScopedStores();
  }
});
