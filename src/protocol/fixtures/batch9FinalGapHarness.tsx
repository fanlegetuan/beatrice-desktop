/**
 * [INPUT]: Production EmployeeChatView, TeamDockedChatPanel, TeamFloatingChatPanel, and employeesChatModel
 * [OUTPUT]: Extended R2 gap test harness supporting delayed requestId write, delayed/failing chat creation, switching chats/accounts, external window draft writes, and Storage flush/reload
 * [POS]: Protocol test fixture under src/protocol/fixtures/ for Batch 9 Final R2 edge cases
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Storage } from "nsh";
import {
  bumpTeamChatDraftVersion,
  flushTeamChatDraftPersistence,
  getTeamChatDraft,
  loadEmployeesChatPrefs,
  resetEmployeesChatPrefs,
  saveTeamChatDraft,
  teamChatDraftKey,
} from "../../features/team/employeesChatModel";
import { host, mount, signal, Text, View } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { EmployeeChatView } from "../../features/team/EmployeeChatView";
import {
  TeamDockedChatPanel,
  TeamFloatingChatPanel,
} from "../../features/team/TeamChatWindowPanels";
import { initI18n } from "../../i18n";
import { activeTheme, initThemeSystem, themeColor } from "../../theme/themeStore";
import {
  activeSpaceId,
  connectionMode,
  credentials,
  resetAccountScopedStores,
} from "../../state/appStore";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../../state/app/coreSignals";
import { accountNamespace, setActivePersistenceOwner } from "../../state/persistence";
import {
  activeChatId,
  chatMessagesById,
  resetTeamDomainState,
  spaceEmployees,
  teamChats,
} from "../../state/teamStore";
import {
  openTeamFloatingChat,
  openTeamIssueDock,
  resetTeamChatWindowsState,
} from "../../state/teamChatWindowStore";
import { teamSpaceUiPrefs } from "../../features/team/spaceSettingsModel";
import type { TeamChatMessage, TeamChatSession, TeamEmployeeDetail } from "../../transport/types";

initI18n();
initThemeSystem();

const memStore = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(memStore);

interface DeferredPost {
  idx: number;
  chatId: string;
  content: string;
  requestId: string | null;
  resolve: (res: Response) => void;
}

const SPACE_ID = "space-b9-1";
const CHAT_A = "chat-b9-1";
const CHAT_B = "chat-b9-2";
const INITIAL_TIME = "2025-01-01T01:02:00.000Z";

let deferredPosts: DeferredPost[] = [];
let serverMessagesByChat: Record<string, TeamChatMessage[]> = {};
let serverMsgSeq = 0;
let createdChatSeq = 0;
let createStatusOverride = 200;
const pendingPostsSignal = signal<
  Array<{ idx: number; chatId: string; content: string; requestId: string | null }>
>([]);
const reloadedDraftsSignal = signal<Record<string, { content: string; pendingRequestId: string | null }>>({});
const reloadSeqSignal = signal(0);
const blockedAt = signal("");
const createFailedSignal = signal(0);
let releaseGate: (() => void) | undefined;
const origStorageSetItem = Storage.setItem.bind(Storage);

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeEmp(): TeamEmployeeDetail {
  return {
    id: "emp-b9-1",
    name: "amadeus",
    display_name: "Amadeus",
    role: "Engineer",
    engine: "claude-code",
    model: "claude-sonnet-4-6",
    status: "online",
    can_invoke: true,
    archived_at: null,
  };
}

function makeChat(id: string, title: string): TeamChatSession {
  return {
    id,
    employee_id: "emp-b9-1",
    employee_name: "Amadeus",
    title,
    project_id: null,
    issue_id: null,
    status: "active",
    archived: false,
    pinned: false,
    pinned_at: null,
    unread_count: 0,
    has_unread: false,
    last_message: {
      role: "assistant",
      content: `${id}-baseline`,
      failure_reason: null,
      created_at: INITIAL_TIME,
    },
    created_at: INITIAL_TIME,
    updated_at: INITIAL_TIME,
  };
}

async function pauseUntilReleased(stage: string): Promise<void> {
  await new Promise<void>((done) => {
    releaseGate = done;
    blockedAt.set(stage);
  });
}

function installMockFetch(): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();

    if (method === "POST" && url.includes(`/team/v1/spaces/${SPACE_ID}/chats`)) {
      await pauseUntilReleased("create");
      if (createStatusOverride >= 400) {
        createFailedSignal.update((n) => n + 1);
        return makeJsonResponse({ error: "create-failed" }, createStatusOverride);
      }
      const newChatId = `chat-new-${++createdChatSeq}`;
      serverMessagesByChat[newChatId] = [];
      return makeJsonResponse(
        {
          id: newChatId,
          employee_id: "emp-b9-1",
          employee_name: "Amadeus",
          title: `Created Chat ${createdChatSeq}`,
          status: "active",
          created_at: INITIAL_TIME,
          updated_at: INITIAL_TIME,
        },
        200,
      );
    }

    const msgMatch = url.match(/\/team\/v1\/chats\/([^/]+)\/messages/);
    if (msgMatch) {
      const cid = decodeURIComponent(msgMatch[1]);
      if (method === "POST") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          content?: string;
          request_id?: string;
        };
        const content = String(parsed.content ?? "");
        const requestId = typeof parsed.request_id === "string" ? parsed.request_id : null;
        return await new Promise<Response>((resolve) => {
          const idx = deferredPosts.length;
          deferredPosts.push({ idx, chatId: cid, content, requestId, resolve });
          pendingPostsSignal.set(
            deferredPosts.map((p) => ({
              idx: p.idx,
              chatId: p.chatId,
              content: p.content,
              requestId: p.requestId,
            })),
          );
        });
      }
      if (method === "GET") {
        return makeJsonResponse({
          messages: serverMessagesByChat[cid] ?? [],
          has_more: false,
          next_cursor: null,
        });
      }
    }

    if (method === "GET" && url.includes("/team/v1/chats/")) {
      return makeJsonResponse({ items: [], pending: null });
    }

    return makeJsonResponse({});
  }) as typeof fetch;
}

function seedState(opts?: { userId?: string; startAsNewChat?: boolean; createStatus?: number }): void {
  Storage.setItem = origStorageSetItem;
  const userId = opts?.userId ?? "u-b9-1";
  deferredPosts = [];
  pendingPostsSignal.set([]);
  reloadedDraftsSignal.set({});
  reloadSeqSignal.set(0);
  blockedAt.set("");
  createFailedSignal.set(0);
  releaseGate = undefined;
  createStatusOverride = opts?.createStatus ?? 200;
  serverMsgSeq = 0;
  createdChatSeq = 0;
  serverMessagesByChat = {
    [CHAT_A]: [
      {
        id: "m-confirmed-a",
        chat_id: CHAT_A,
        role: "assistant",
        author_name: "Amadeus",
        content: `${CHAT_A}-baseline`,
        created_at: INITIAL_TIME,
      },
    ],
    [CHAT_B]: [
      {
        id: "m-confirmed-b",
        chat_id: CHAT_B,
        role: "assistant",
        author_name: "Amadeus",
        content: `${CHAT_B}-baseline`,
        created_at: INITIAL_TIME,
      },
    ],
  };
  installMockFetch();

  resetAccountScopedStores();
  resetTeamDomainState();
  resetTeamChatWindowsState();
  bumpAuthEpoch();

  connectionMode.set("real");
  const nextCreds = {
    controlPlaneUrl: "https://cp.b9.test",
    nodeId: "node-b9",
    nodeUrl: "https://node.b9.test",
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId,
    username: `user-${userId}`,
    displayName: `User ${userId}`,
  };
  credentials.set(nextCreds);
  setActivePersistenceOwner(accountNamespace(nextCreds));
  activeSpaceId.set(SPACE_ID);
  teamSpaceUiPrefs.update((p) => ({ ...p, floatingChatEnabled: true }));

  const emp = makeEmp();
  spaceEmployees.set([emp]);
  if (opts?.startAsNewChat) {
    teamChats.set([]);
    activeChatId.set("");
    chatMessagesById.set({});
  } else {
    teamChats.set([makeChat(CHAT_A, "Chat A"), makeChat(CHAT_B, "Chat B")]);
    activeChatId.set(CHAT_A);
    chatMessagesById.set({
      [CHAT_A]: [...serverMessagesByChat[CHAT_A]],
      [CHAT_B]: [...serverMessagesByChat[CHAT_B]],
    });
  }
  openTeamIssueDock(CHAT_A);
  openTeamFloatingChat(CHAT_A);
}

seedState();

host.on("seed", (raw) => {
  seedState((raw ?? {}) as { userId?: string; startAsNewChat?: boolean; createStatus?: number });
});

host.on("release", () => {
  const fn = releaseGate;
  releaseGate = undefined;
  blockedAt.set("");
  fn?.();
});

host.on("delayWrite", () => {
  let armed = true;
  Storage.setItem = async (key, value) => {
    if (armed && String(value).includes("pendingRequestId")) {
      armed = false;
      await pauseUntilReleased("write");
    }
    return origStorageSetItem(key, value);
  };
});

host.on("seedExternalWindowDraft", async (raw) => {
  const args = raw as { chatId: string; content: string };
  const key = teamChatDraftKey(SPACE_ID, args.chatId);
  const ver = bumpTeamChatDraftVersion(key);
  await saveTeamChatDraft(key, args.content, undefined, { expectedVersion: ver });
});

host.on("injectOtherChatAndSwitch", (raw) => {
  const args = raw as { chatId: string };
  const other = makeChat(args.chatId, "Other Chat");
  teamChats.set([other, ...teamChats().filter((c) => c.id !== other.id)]);
  activeChatId.set(other.id);
});

host.on("switchAccount", async (raw) => {
  const args = raw as { userId: string };
  await flushTeamChatDraftPersistence();
  resetAccountScopedStores();
  resetTeamDomainState();
  resetTeamChatWindowsState();
  bumpAuthEpoch();
  const nextCreds = {
    controlPlaneUrl: "https://cp.b9.test",
    nodeId: "node-b9",
    nodeUrl: "https://node.b9.test",
    nodeAccessToken: `tok-${args.userId}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId: args.userId,
    username: `user-${args.userId}`,
    displayName: `User ${args.userId}`,
  };
  credentials.set(nextCreds);
  setActivePersistenceOwner(accountNamespace(nextCreds));
  activeSpaceId.set(SPACE_ID);
  teamSpaceUiPrefs.update((p) => ({ ...p, floatingChatEnabled: true }));
  spaceEmployees.set([makeEmp()]);
  teamChats.set([makeChat(CHAT_A, "Chat A")]);
  await loadEmployeesChatPrefs();
  activeChatId.set(CHAT_A);
  chatMessagesById.set({ [CHAT_A]: [...(serverMessagesByChat[CHAT_A] ?? [])] });
});

host.on("reloadStorage", async () => {
  await flushTeamChatDraftPersistence();
  resetEmployeesChatPrefs();
  await loadEmployeesChatPrefs();
  const keys = [
    teamChatDraftKey(SPACE_ID, CHAT_A),
    teamChatDraftKey(SPACE_ID, CHAT_B),
    teamChatDraftKey(SPACE_ID, "chat-new-1"),
    teamChatDraftKey(SPACE_ID, "chat-other-9"),
    teamChatDraftKey(SPACE_ID, null),
  ];
  const curId = activeChatId();
  if (curId && !keys.includes(teamChatDraftKey(SPACE_ID, curId))) {
    keys.push(teamChatDraftKey(SPACE_ID, curId));
  }
  const snap: Record<string, { content: string; pendingRequestId: string | null }> = {};
  for (const k of keys) {
    const entry = getTeamChatDraft(k);
    if (entry) {
      snap[k] = { content: entry.content, pendingRequestId: entry.pendingRequestId ?? null };
    }
  }
  reloadedDraftsSignal.set(snap);
  reloadSeqSignal.update((n) => n + 1);
});

host.on("resolvePost", (raw) => {
  const args = raw as { idx: number; status: number; replyContent?: string };
  const entry = deferredPosts.find((p) => p.idx === args.idx);
  if (!entry) return;
  if (args.status >= 200 && args.status < 300) {
    const ts = new Date().toISOString();
    const list = serverMessagesByChat[entry.chatId] ?? [];
    list.push({
      id: `srv-u-${++serverMsgSeq}`,
      chat_id: entry.chatId,
      role: "user",
      author_name: "Tester",
      content: entry.content,
      created_at: ts,
    });
    if (args.replyContent) {
      list.push({
        id: `srv-a-${++serverMsgSeq}`,
        chat_id: entry.chatId,
        role: "assistant",
        author_name: "Amadeus",
        content: args.replyContent,
        created_at: new Date(Date.parse(ts) + 1000).toISOString(),
      });
    }
    serverMessagesByChat[entry.chatId] = [...list];
    entry.resolve(makeJsonResponse({ run_id: `run-${serverMsgSeq}` }, args.status));
  } else {
    entry.resolve(makeJsonResponse({ error: "server-error" }, args.status));
  }
});

function Batch9FinalGapHarness() {
  const tokens = () => activeTheme().tokens;
  const probeJson = () => {
    const curId = activeChatId();
    const curChat = curId ? teamChats().find((c) => c.id === curId) : null;
    const savedA = getTeamChatDraft(teamChatDraftKey(SPACE_ID, CHAT_A));
    const savedNew = getTeamChatDraft(teamChatDraftKey(SPACE_ID, null));
    const savedChatNew1 = getTeamChatDraft(teamChatDraftKey(SPACE_ID, "chat-new-1"));
    const savedCur = curId ? getTeamChatDraft(teamChatDraftKey(SPACE_ID, curId)) : savedNew;
    return JSON.stringify({
      b9FinalGapProbe: true,
      blockedAt: blockedAt(),
      createFailed: createFailedSignal(),
      userId: credentials()?.userId ?? null,
      activeChatId: curId,
      savedA: savedA?.content ?? null,
      savedNew: savedNew?.content ?? null,
      savedChatNew1: savedChatNew1?.content ?? null,
      savedCur: savedCur?.content ?? null,
      savedCurPendingReqId: savedCur?.pendingRequestId ?? null,
      posts: pendingPostsSignal(),
      previewCur: curChat?.last_message?.content ?? null,
      reloadSeq: reloadSeqSignal(),
      reloadedDrafts: reloadedDraftsSignal(),
    });
  };
  return (
    <View
      testID="batch9-final-gap-root"
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        flexDirection: "row",
        backgroundColor: themeColor("content-area", tokens().surface),
        overflow: "hidden",
      }}
    >
      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <EmployeeChatView />
      </View>
      <TeamDockedChatPanel chatId={() => CHAT_A} onClose={() => {}} />
      <TeamFloatingChatPanel forceOpen inlineLayout chatId={() => CHAT_A} onClose={() => {}} />
      <Text testID="b9-final-gap-probe" style={{ position: "absolute", opacity: 0, width: 1, height: 1 }}>
        {probeJson()}
      </Text>
      <AppToastHost />
      <ConfirmDialogHost />
    </View>
  );
}

mount(() => <Batch9FinalGapHarness />);
