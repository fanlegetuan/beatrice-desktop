/**
 * INPUT:  Host commands controlling a deterministic deferred mock fetch server for Team chat sends.
 * OUTPUT: Mountable NSH harness rendering real `EmployeeChatView` (including `ChatThreadListPane`),
 *         `TeamDockedChatPanel`, and `TeamFloatingChatPanel` simultaneously so Batch 9 Row 6 can
 *         verify rendered list preview text, list time, chat body, draft restoration, and retry.
 * POS:    Permanent Batch 9 real-component Team preview & multi-window harness (`src/protocol/fixtures/`).
 */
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
  content: string;
  resolve: (res: Response) => void;
}

const CHAT_ID = "chat-b9-1";
const SPACE_ID = "space-b9-1";
const INITIAL_TIME = "2025-01-01T01:02:00.000Z";

let deferredPosts: DeferredPost[] = [];
let serverMessages: TeamChatMessage[] = [];
let serverMsgSeq = 0;
const pendingPostsSignal = signal<Array<{ idx: number; content: string }>>([]);

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function installMockFetch(): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();

    if (method === "POST" && url.includes(`/team/v1/chats/${CHAT_ID}/messages`)) {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { content?: string };
      const content = String(parsed.content ?? "");
      return await new Promise<Response>((resolve) => {
        const idx = deferredPosts.length;
        deferredPosts.push({ idx, content, resolve });
        pendingPostsSignal.set(deferredPosts.map((p) => ({ idx: p.idx, content: p.content })));
      });
    }

    if (method === "GET" && url.includes(`/team/v1/chats/${CHAT_ID}/messages`)) {
      return makeJsonResponse({
        messages: serverMessages,
        has_more: false,
        next_cursor: null,
      });
    }

    if (method === "GET" && url.includes(`/team/v1/chats/${CHAT_ID}/`)) {
      return makeJsonResponse({ items: [], pending: null });
    }

    return makeJsonResponse({});
  }) as typeof fetch;
}

function seedMultiWindowRealChat(): void {
  deferredPosts = [];
  pendingPostsSignal.set([]);
  serverMsgSeq = 0;
  serverMessages = [
    {
      id: "m-confirmed",
      chat_id: CHAT_ID,
      role: "assistant",
      author_name: "Amadeus",
      content: "confirmed-baseline",
      created_at: INITIAL_TIME,
    },
  ];
  installMockFetch();

  resetAccountScopedStores();
  resetTeamDomainState();
  resetTeamChatWindowsState();
  bumpAuthEpoch();

  connectionMode.set("real");
  credentials.set({
    controlPlaneUrl: "https://cp.b9.test",
    nodeId: "node-b9",
    nodeUrl: "https://node.b9.test",
    nodeAccessToken: "tok-b9-real",
    nodeExpiresAt: Date.now() + 3600_000,
    userId: "u-b9-1",
    username: "b9-tester",
    displayName: "Batch9 Tester",
  });
  activeSpaceId.set(SPACE_ID);
  teamSpaceUiPrefs.update((p) => ({ ...p, floatingChatEnabled: true }));

  const emp: TeamEmployeeDetail = {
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
  spaceEmployees.set([emp]);

  const chat: TeamChatSession = {
    id: CHAT_ID,
    employee_id: emp.id,
    employee_name: emp.display_name,
    title: "Batch9 Multi-Window Chat",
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
      content: "confirmed-baseline",
      failure_reason: null,
      created_at: INITIAL_TIME,
    },
    created_at: INITIAL_TIME,
    updated_at: INITIAL_TIME,
  };
  teamChats.set([chat]);
  activeChatId.set(CHAT_ID);
  chatMessagesById.set({ [CHAT_ID]: [...serverMessages] });
  openTeamIssueDock(CHAT_ID);
  openTeamFloatingChat(CHAT_ID);
}

seedMultiWindowRealChat();

host.on("seed", () => {
  seedMultiWindowRealChat();
});

host.on("resolvePost", (raw) => {
  const args = raw as {
    idx: number;
    status: number;
    serverCreatedAt?: string;
    replyContent?: string;
  };
  const entry = deferredPosts.find((p) => p.idx === args.idx);
  if (!entry) return;
  if (args.status >= 200 && args.status < 300) {
    const ts = args.serverCreatedAt ?? new Date().toISOString();
    serverMessages = [
      ...serverMessages,
      {
        id: `srv-u-${++serverMsgSeq}`,
        chat_id: CHAT_ID,
        role: "user",
        author_name: "Batch9 Tester",
        content: entry.content,
        created_at: ts,
      },
    ];
    if (args.replyContent) {
      const replyTs = new Date(Date.parse(ts) + 1000).toISOString();
      serverMessages = [
        ...serverMessages,
        {
          id: `srv-a-${++serverMsgSeq}`,
          chat_id: CHAT_ID,
          role: "assistant",
          author_name: "Amadeus",
          content: args.replyContent,
          created_at: replyTs,
        },
      ];
    }
    entry.resolve(makeJsonResponse({ run_id: `run-${serverMsgSeq}` }, args.status));
  } else {
    entry.resolve(makeJsonResponse({ error: "server-error" }, args.status));
  }
});

function Batch9TeamPreviewHarness() {
  const tokens = () => activeTheme().tokens;
  const probeJson = () => {
    const chat = teamChats().find((c) => c.id === CHAT_ID);
    return JSON.stringify({
      b9PreviewProbe: true,
      posts: pendingPostsSignal(),
      preview: chat?.last_message?.content ?? null,
      previewRole: chat?.last_message?.role ?? null,
      updatedAt: chat?.updated_at ?? null,
      body: (chatMessagesById()[CHAT_ID] ?? []).map((m) => m.content),
    });
  };
  return (
    <View
      testID="batch9-team-preview-root"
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
      <TeamDockedChatPanel chatId={() => activeChatId()} onClose={() => {}} />
      <TeamFloatingChatPanel forceOpen inlineLayout chatId={() => activeChatId()} onClose={() => {}} />
      <Text testID="b9-preview-probe" style={{ position: "absolute", opacity: 0, width: 1, height: 1 }}>
        {probeJson()}
      </Text>
      <AppToastHost />
      <ConfirmDialogHost />
    </View>
  );
}

mount(() => <Batch9TeamPreviewHarness />);
