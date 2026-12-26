/**
 * INPUT:  Host commands driving Solo (`SoloWorkspace`), Team (`EmployeeChatView`),
 *         simultaneous 3-window Team (`EmployeeChatView` + `TeamDockedChatPanel` +
 *         `TeamFloatingChatPanel`), unmount/remount (`blank`), account switch, and space switch.
 * OUTPUT: Mountable NSH harness for Phase 2 Batch 8 (`S01` + `DIFF-012`) headless E2E tests
 *         and GPUI sequential multi-frame captures across 1280x820 and 820x768 viewports.
 * POS:    Permanent Batch 8 interactive E2E harness (`src/protocol/fixtures/`).
 */
import { timelineOf } from "../../features/solo/workGroupModel";
import { toggleBlock } from "../../state/openBlockStore";
import { host, mount, signal, View } from "nsh";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { SoloWorkspace } from "../../features/solo/SoloWorkspace";
import { EmployeeChatView } from "../../features/team/EmployeeChatView";
import {
  TeamDockedChatPanel,
  TeamFloatingChatPanel,
} from "../../features/team/TeamChatWindowPanels";
import { initI18n } from "../../i18n";
import { activeTheme, initThemeSystem, themeColor } from "../../theme/themeStore";
import {
  activeSessionId,
  activeSpaceId,
  activeWorkspaceId,
  connectionMode,
  credentials,
  deleteSoloMessage,
  hydratingSessionIds,
  hydrationStateBySession,
  isStreaming,
  messagesBySession,
  resetAccountScopedStores,
  selectSoloSession,
  sessions,
  workspaces,
} from "../../state/appStore";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../../state/app/coreSignals";
import {
  buildSoloScrollScopeKey,
  readChatScrollDiagnostics,
  readChatScrollSnapshot,
} from "../../state/chatScrollStore";
import { closeFindBar, openFindBar, setFindQuery } from "../../state/findInPageStore";
import { messageNavRailEnabled } from "../../state/m3Store";
import {
  activeChatId,
  chatMessagesById,
  resetTeamDomainState,
  spaceEmployees,
  teamChats,
} from "../../state/teamStore";
import {
  activeChatDraftRestores,
  activeChatPending,
  pinnedChatEmployeeIds,
  spacePendingChats,
} from "../../state/teamP2Store";
import { showArchivedChats } from "../../state/teamWaveCStore";
import { BeatriceStore } from "beatrice-native";
import {
  BATCH8_TEST_IMAGE_DATA_URI,
  buildSoloEarlierPage,
  buildSoloSyntheticSession,
  buildTeamSyntheticData,
} from "./batch8Dataset";

initI18n();
initThemeSystem();

const memStore = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(memStore);

type HarnessView = "solo" | "team" | "team-3win" | "blank";
const harnessView = signal<HarnessView>("solo");

function makeCreds(userId: string, username: string) {
  return {
    controlPlaneUrl: "https://cp.test",
    nodeId: "node-b8",
    nodeUrl: "https://node.test",
    nodeAccessToken: `tok-${userId}`,
    nodeExpiresAt: Date.now() + 3600_000,
    userId,
    username,
    displayName: username,
  };
}

function seedSoloBase(mode: "demo" | "real" = "demo", userId = "u-b8-a", username = "Alice"): void {
  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set(mode);
  if (mode === "real") {
    credentials.set(makeCreds(userId, username));
  }
  workspaces.set([
    {
      id: "ws-b8",
      name: "beatrice-client-nsh",
      kind: "awb",
      rootUri: "awb://beatrice-client-nsh",
      updatedAt: 1000,
    },
  ]);
  activeWorkspaceId.set("ws-b8");
  const a = buildSoloSyntheticSession("sess-b8-a", "Solo 长会话 A (160条)", "sa", 160);
  const b = buildSoloSyntheticSession("sess-b8-b", "Solo 长会话 B (160条)", "sb", 160);
  sessions.set([a.session, b.session]);
  messagesBySession.set({
    "sess-b8-a": a.messages,
    "sess-b8-b": b.messages,
  });
  activeSessionId.set("sess-b8-a");
  messageNavRailEnabled.set(true);
  harnessView.set("solo");
}

function seedTeamBase(
  spaceId = "space-b8",
  view: "team" | "team-3win" = "team",
  opts?: { preserveScrollStore?: boolean; mode?: "demo" | "real"; userId?: string; username?: string },
): void {
  if (!opts?.preserveScrollStore) {
    resetAccountScopedStores();
    bumpAuthEpoch();
  } else {
    resetTeamDomainState();
  }
  const mode = opts?.mode ?? "demo";
  connectionMode.set(mode);
  if (mode === "real") {
    credentials.set(makeCreds(opts?.userId ?? "u-b8-a", opts?.username ?? "Alice"));
  }
  activeSpaceId.set(spaceId);
  const data = buildTeamSyntheticData(spaceId);
  spaceEmployees.set(data.employees);
  teamChats.set(data.chats);
  chatMessagesById.set(data.messagesById);
  activeChatId.set("chat-b8-a");
  showArchivedChats.set(false);
  pinnedChatEmployeeIds.set([]);
  spacePendingChats.set([]);
  activeChatPending.set({ run_id: null, status: null, queued: [] });
  activeChatDraftRestores.set([]);
  harnessView.set(view);
}

seedSoloBase("demo");

host.on("setView", (data) => {
  const v = (data as { view: HarnessView }).view;
  harnessView.set(v);
});

host.on("seedSoloLong", (data) => {
  const p = (data as { mode?: "demo" | "real"; userId?: string; username?: string } | null) ?? {};
  seedSoloBase(p.mode ?? "demo", p.userId ?? "u-b8-a", p.username ?? "Alice");
});

host.on("seedSoloDelayedRemote", () => {
  resetAccountScopedStores();
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set(makeCreds("u-b8-a", "Alice"));
  workspaces.set([
    {
      id: "ws-b8",
      name: "beatrice-client-nsh",
      kind: "awb",
      rootUri: "awb://beatrice-client-nsh",
      updatedAt: 1000,
    },
  ]);
  activeWorkspaceId.set("ws-b8");
  const a = buildSoloSyntheticSession("sess-b8-a", "Solo 延迟历史会话 A", "sa", 160);
  const b = buildSoloSyntheticSession("sess-b8-b", "Solo 长会话 B", "sb", 160);
  sessions.set([a.session, b.session]);
  messagesBySession.set({ "sess-b8-a": [], "sess-b8-b": b.messages });
  hydratingSessionIds.set({ "sess-b8-a": true });
  hydrationStateBySession.set({
    "sess-b8-a": { status: "loading", updatedAt: Date.now(), bindingKey: "b8-a" },
  });
  activeSessionId.set("sess-b8-a");
  messageNavRailEnabled.set(true);
  harnessView.set("solo");
});

host.on("resolveSoloDelayedRemote", (data) => {
  const sid = (data as { sessionId?: string } | null)?.sessionId ?? "sess-b8-a";
  const prefix = sid === "sess-b8-b" ? "sb" : "sa";
  const built = buildSoloSyntheticSession(sid, "Solo 延迟历史会话", prefix, 160);
  messagesBySession.update((map) => ({ ...map, [sid]: built.messages }));
  hydratingSessionIds.update((map) => {
    const next = { ...map };
    delete next[sid];
    return next;
  });
  hydrationStateBySession.update((map) => ({
    ...map,
    [sid]: { status: "ready", updatedAt: Date.now(), bindingKey: sid },
  }));
});

host.on("switchSoloSession", (data) => {
  const sid = (data as { sessionId: string }).sessionId;
  selectSoloSession(sid);
});

host.on("deleteSoloMsg", (data) => {
  const p = data as { sessionId?: string; messageId: string };
  deleteSoloMessage(p.sessionId ?? activeSessionId(), p.messageId);
});

host.on("streamAppendSolo", (data) => {
  const payload = data as { sessionId?: string; messageId?: string; chunk: string; streaming?: boolean };
  const sid = payload.sessionId ?? activeSessionId();
  isStreaming.set(payload.streaming ?? true);
  messagesBySession.update((map) => {
    const list = map[sid] ?? [];
    const targetId = payload.messageId ?? list[list.length - 1]?.id;
    return {
      ...map,
      [sid]: list.map((m) =>
        m.id === targetId
          ? { ...m, streaming: payload.streaming ?? true, content: `${m.content}\n\n${payload.chunk}` }
          : m,
      ),
    };
  });
});

host.on("appendSoloAssistantTurn", (data) => {
  const payload = data as { sessionId?: string; id: string; content: string; streaming?: boolean };
  const sid = payload.sessionId ?? activeSessionId();
  messagesBySession.update((map) => ({
    ...map,
    [sid]: [
      ...(map[sid] ?? []),
      {
        id: payload.id,
        sessionId: sid,
        role: "assistant",
        content: payload.content,
        streaming: payload.streaming ?? false,
        createdAt: Date.now(),
      },
    ],
  }));
});

host.on("replaceSoloTempWithFinal", (data) => {
  const payload = data as { sessionId?: string; tempId: string; finalId: string; content: string };
  const sid = payload.sessionId ?? activeSessionId();
  messagesBySession.update((map) => ({
    ...map,
    [sid]: (map[sid] ?? []).map((m) =>
      m.id === payload.tempId
        ? { ...m, id: payload.finalId, streaming: false, content: payload.content }
        : m,
    ),
  }));
});

host.on("prependSoloEarlier", (data) => {
  const payload = data as { sessionId?: string; count?: number };
  const sid = payload.sessionId ?? activeSessionId();
  const older = buildSoloEarlierPage(sid, "sa", payload.count ?? 8);
  messagesBySession.update((map) => ({
    ...map,
    [sid]: [...older, ...(map[sid] ?? [])],
  }));
});

host.on("attachDelayedImageSolo", (data) => {
  const payload = data as { sessionId?: string; messageId: string };
  const sid = payload.sessionId ?? activeSessionId();
  messagesBySession.update((map) => ({
    ...map,
    [sid]: (map[sid] ?? []).map((m) =>
      m.id === payload.messageId
        ? {
            ...m,
            mediaItems: [
              ...(m.mediaItems ?? []),
              {
                id: `img-delayed-${payload.messageId}-${(m.mediaItems?.length ?? 0) + 1}`,
                kind: "image" as const,
                src: BATCH8_TEST_IMAGE_DATA_URI,
                filename: "delayed-diagram.png",
                variant: "tool-output" as const,
              },
            ],
          }
        : m,
    ),
  }));
});

host.on("toggleSoloWorkGroup", (data) => {
  const payload = data as { messageId: string };
  const message = messagesBySession()[activeSessionId()]?.find((m) => m.id === payload.messageId);
  const group = message && timelineOf(message).find((item) => item.kind === "group");
  if (group) toggleBlock(`${payload.messageId}:${group.key}`);
});

host.on("openSoloFind", (data) => {
  const q = (data as { query: string }).query;
  openFindBar();
  setFindQuery(q);
});

host.on("closeSoloFind", () => {
  closeFindBar();
});

host.on("snapshotSoloScrollDiag", (data) => {
  const payload = (data as { label?: string; sessionId?: string } | null) ?? {};
  const sid = payload.sessionId ?? activeSessionId();
  const scopeKey = buildSoloScrollScopeKey(sid, "main");
  console.log(
    "BATCH8_SOLO_DIAG:" +
      JSON.stringify({
        label: payload.label ?? "unknown",
        sessionId: sid,
        diag: readChatScrollDiagnostics(scopeKey) ?? null,
        snapshot: readChatScrollSnapshot(scopeKey) ?? null,
      }),
  );
});

host.on("seedTeamLong", (data) => {
  const p = (data as {
    spaceId?: string;
    view?: "team" | "team-3win";
    preserveScrollStore?: boolean;
    mode?: "demo" | "real";
    userId?: string;
    username?: string;
  } | null) ?? {};
  seedTeamBase(p.spaceId ?? "space-b8", p.view ?? "team", {
    preserveScrollStore: p.preserveScrollStore,
    mode: p.mode,
    userId: p.userId,
    username: p.username,
  });
});

host.on("switchTeamChat", (data) => {
  const chatId = (data as { chatId: string }).chatId;
  activeChatId.set(chatId);
});

host.on("appendTeamReply", (data) => {
  const payload = data as { chatId?: string; id: string; content: string; createdAt?: string };
  const cid = payload.chatId ?? activeChatId();
  chatMessagesById.update((map) => ({
    ...map,
    [cid]: [
      ...(map[cid] ?? []),
      {
        id: payload.id,
        chat_id: cid,
        role: "assistant",
        author_name: "Amadeus 架构助手",
        content: payload.content,
        run_id: `run-${payload.id}`,
        created_at: payload.createdAt ?? "2026-12-18T02:35:00Z",
      },
    ],
  }));
});

host.on("growTeamReply", (data) => {
  const payload = data as { chatId?: string; messageId?: string; chunk: string };
  const cid = payload.chatId ?? activeChatId();
  chatMessagesById.update((map) => {
    const list = map[cid] ?? [];
    const targetId = payload.messageId ?? list[list.length - 1]?.id;
    return {
      ...map,
      [cid]: list.map((m) =>
        m.id === targetId ? { ...m, content: `${m.content}\n\n${payload.chunk}` } : m,
      ),
    };
  });
});

host.on("prependTeamOlder", (data) => {
  const cid = (data as { chatId?: string } | null)?.chatId ?? activeChatId();
  const older = buildTeamSyntheticData(activeSpaceId() || "space-b8").olderPageA.map((m) => ({
    ...m,
    chat_id: cid,
  }));
  chatMessagesById.update((map) => ({
    ...map,
    [cid]: [...older, ...(map[cid] ?? [])],
  }));
});

function Batch8ScrollHarness() {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID="batch8-harness-root"
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor: themeColor("content-area", tokens().surface),
      }}
    >
      <If when={harnessView() === "solo"}>
        <SoloWorkspace />
      </If>
      <If when={harnessView() === "team"}>
        <EmployeeChatView />
      </If>
      <If when={harnessView() === "team-3win"}>
        <View
          testID="team-3win-stage"
          style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row", position: "relative" }}
        >
          <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
            <EmployeeChatView />
          </View>
          <TeamDockedChatPanel chatId={() => activeChatId()} onClose={() => {}} />
          <TeamFloatingChatPanel forceOpen inlineLayout chatId={() => activeChatId()} onClose={() => {}} />
        </View>
      </If>
      <If when={harnessView() === "blank"}>
        <View testID="batch8-blank-stage" style={{ flex: 1 }} />
      </If>
      <ConfirmDialogHost />
      <AppToastHost />
    </View>
  );
}

mount(() => <Batch8ScrollHarness />);
