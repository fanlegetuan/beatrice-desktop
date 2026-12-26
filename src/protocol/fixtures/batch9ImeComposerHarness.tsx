/**
 * INPUT:  Host commands switching between real Solo `BeatriceComposer` + `PendingQueueBar`,
 *         Team `IssueCommentComposer`, and `EmployeeChatView` with production `registerAppShortcuts`.
 * OUTPUT: Mountable NSH harness for Batch 9 §2 (Matrix Rows 7–11): simulated IME composition,
 *         editing/selection/paste/undo/right-click, Shift+Enter/Alt+Enter/Mod+Enter/palette/blur,
 *         Team comment IME & multiline submit, and Quote/@file/code/attachment-only/queue ownership.
 * POS:    Permanent Batch 9 IME & Composer E2E harness (`src/protocol/fixtures/`).
 */
import { cleanup, effect, host, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { BeatriceStore } from "beatrice-native";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { BeatriceComposer } from "../../features/solo/BeatriceComposer";
import { PendingQueueBar } from "../../features/solo/PendingQueueBar";
import { IssueCommentComposer } from "../../features/team/IssueCommentComposer";
import {
  appendComposerQuoteChip,
  insertComposerMentionChip,
} from "../../components/new-chat/composerEditorCommands";
import { registerAppShortcuts } from "../../app/shortcuts";
import { initI18n } from "../../i18n";
import { activeTheme, initThemeSystem, themeColor } from "../../theme/themeStore";
import {
  activeIssueId,
  activeSessionId,
  activeSpaceId,
  activeWorkspaceId,
  appMode,
  composerComposing,
  composerDraft,
  connectionMode,
  credentials,
  filesEntries,
  isStreaming,
  issuesById,
  messagesBySession,
  resetAccountScopedStores,
  selectSoloSession,
  sessions,
  teamCommentComposing,
  workspaces,
} from "../../state/appStore";
import { bumpAuthEpoch, setNativeStoreForTesting } from "../../state/app/coreSignals";
import {
  composerAttachments,
  composerMentionOpen,
  composerSendKey,
  composerSlashOpen,
  soloView,
} from "../../state/m3Store";
import { composerInputFocused } from "../../components/new-chat/composerEditorBus";
import { composerDocJson, composerHasAtomChips } from "../../state/composerDraftStore";
import {
  followUpBehavior,
  queuedMessagesBySession,
  resetSoloInteractionState,
} from "../../state/soloInteractionStore";
import { resetTeamDomainState, spaceEmployees } from "../../state/teamStore";
import type { ComposerAttachment, TeamIssueDetail } from "../../transport/types";

initI18n();
initThemeSystem();

const memStore = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(memStore);

type HarnessMode = "solo" | "team-comment";
const harnessMode = signal<HarnessMode>("solo");
const composerVariant = signal<"home" | "chat">("chat");
const activeIssue = signal<TeamIssueDetail>({
  id: "iss-b9-1",
  space_id: "space-b9-ime",
  identifier: "B9-1",
  title: "Batch 9 Team Comment IME Verification",
  description: "Verify IME composition, multiline input, and submit shortcuts.",
  status_name: "In Progress",
  priority: "medium",
  assignee_id: "emp-b9-1",
  assignee_type: "employee",
  assignee_name: "Amadeus",
  updated_at: "2026-12-18T00:00:00Z",
  comments: [],
});

function seedSolo(view: "home" | "chat" = "chat", sendKey: "enter" | "mod+enter" = "enter"): void {
  resetAccountScopedStores();
  resetSoloInteractionState();
  resetTeamDomainState();
  bumpAuthEpoch();

  harnessMode.set("solo");
  appMode.set("solo");
  soloView.set("chat");
  composerVariant.set(view);
  connectionMode.set("demo");
  composerSendKey.set(sendKey);
  followUpBehavior.set("queue");

  const wsId = "ws-b9-ime";
  workspaces.set([
    {
      id: wsId,
      name: "beatrice-b9",
      rootUri: "/workspace/beatrice-b9",
      kind: "awb",
      updatedAt: Date.now(),
    },
  ]);
  activeWorkspaceId.set(wsId);

  const sessA = {
    id: "sess-b9-a",
    workspaceId: wsId,
    title: "New Session",
    engine: "claude-code" as const,
    model: "claude-sonnet-4-6",
    permissionMode: "default" as const,
    ephemeralDraft: true,
    updatedAt: Date.now(),
  };
  const sessB = {
    id: "sess-b9-b",
    workspaceId: wsId,
    title: "Session B",
    engine: "claude-code" as const,
    model: "claude-sonnet-4-6",
    permissionMode: "default" as const,
    ephemeralDraft: false,
    updatedAt: Date.now() - 1000,
  };
  sessions.set([sessA, sessB]);
  messagesBySession.set({ "sess-b9-a": [], "sess-b9-b": [] });
  activeSessionId.set("sess-b9-a");
  filesEntries.set([
    { path: "src/app.ts", name: "app.ts", type: "file", size: 120 },
    { path: "README.md", name: "README.md", type: "file", size: 80 },
  ]);
  composerDraft.set("");
  composerDocJson.set(null);
  composerHasAtomChips.set(false);
  composerAttachments.set([]);
  composerComposing.set(false);
  isStreaming.set(false);
}

function seedTeamComment(sendKey: "enter" | "mod+enter" = "enter"): void {
  resetAccountScopedStores();
  resetTeamDomainState();
  bumpAuthEpoch();

  harnessMode.set("team-comment");
  appMode.set("team");
  connectionMode.set("demo");
  composerSendKey.set(sendKey);
  activeSpaceId.set("space-b9-ime");
  credentials.set({
    controlPlaneUrl: "https://cp.b9.test",
    nodeId: "node-b9",
    nodeUrl: "https://node.b9.test",
    nodeAccessToken: "tok-b9",
    nodeExpiresAt: Date.now() + 3600_000,
    userId: "u-b9",
    username: "tester",
    displayName: "Tester",
  });
  spaceEmployees.set([
    {
      id: "emp-b9-1",
      name: "amadeus",
      display_name: "Amadeus",
      role: "Engineer",
      engine: "claude-code",
      model: "claude-sonnet-4-6",
      status: "online",
      can_invoke: true,
      archived_at: null,
    },
  ]);
  const issue: TeamIssueDetail = {
    id: "iss-b9-1",
    space_id: "space-b9-ime",
    identifier: "B9-1",
    title: "Batch 9 Team Comment IME Verification",
    description: "Verify IME composition, multiline input, and submit shortcuts.",
    status_name: "In Progress",
    priority: "medium",
    assignee_id: "emp-b9-1",
    assignee_type: "employee",
    assignee_name: "Amadeus",
    updated_at: "2026-12-18T00:00:00Z",
    comments: [],
  };
  activeIssue.set(issue);
  issuesById.set({ [issue.id]: issue });
  activeIssueId.set(issue.id);
  teamCommentComposing.set(false);
}

seedSolo("chat", "enter");

host.on("seedSolo", (raw) => {
  const opts = (raw ?? {}) as { view?: "home" | "chat"; sendKey?: "enter" | "mod+enter" };
  seedSolo(opts.view ?? "chat", opts.sendKey ?? "enter");
});

host.on("seedTeamComment", (raw) => {
  const opts = (raw ?? {}) as { sendKey?: "enter" | "mod+enter" };
  seedTeamComment(opts.sendKey ?? "enter");
});

host.on("setSendKey", (raw) => {
  const key = (raw as { key: "enter" | "mod+enter" }).key;
  composerSendKey.set(key);
});

host.on("setStreaming", (raw) => {
  const val = Boolean((raw as { streaming: boolean }).streaming);
  isStreaming.set(val);
});

host.on("setFollowUpBehavior", (raw) => {
  followUpBehavior.set((raw as { mode: "queue" | "steer" }).mode);
});

host.on("addAttachment", (raw) => {
  const att = raw as unknown as ComposerAttachment;
  composerAttachments.update((list) => [...list, att]);
});

host.on("insertQuoteChip", (raw) => {
  const q = raw as { text: string; sourcePath?: string; startLine?: number; endLine?: number };
  appendComposerQuoteChip({
    text: q.text,
    ...(q.sourcePath ? { sourcePath: q.sourcePath } : {}),
    ...(typeof q.startLine === "number" ? { startLine: q.startLine } : {}),
    ...(typeof q.endLine === "number" ? { endLine: q.endLine } : {}),
  });
});

host.on("insertMentionChip", (raw) => {
  const m = raw as { label: string; path: string };
  insertComposerMentionChip({ kind: "file", label: m.label, path: m.path }, "@");
});

host.on("switchSession", (raw) => {
  const sid = (raw as { sessionId: string }).sessionId;
  selectSoloSession(sid);
});

function Batch9ImeComposerHarness() {
  const tokens = () => activeTheme().tokens;
  let unbindShortcuts: (() => void) | null = null;
  effect(() => {
    unbindShortcuts?.();
    unbindShortcuts = registerAppShortcuts();
  });
  cleanup(() => {
    unbindShortcuts?.();
    unbindShortcuts = null;
  });

  const probeJson = () => {
    const sid = activeSessionId();
    const msgs = messagesBySession()[sid] ?? [];
    const userMsgs = msgs.filter((m) => m.role === "user").map((m) => m.content);
    const issueComments = (issuesById()["iss-b9-1"]?.comments ?? []).map((c) => c.content);
    return JSON.stringify({
      b9ImeProbe: true,
      mode: harnessMode(),
      soloView: composerVariant(),
      sendKey: composerSendKey(),
      sessionId: sid,
      sessionTitle: sessions().find((s) => s.id === sid)?.title ?? "",
      draft: composerDraft(),
      hasAtomChips: composerHasAtomChips(),
      attachments: composerAttachments().map((a) => a.name),
      composing: composerComposing(),
      teamCommentComposing: teamCommentComposing(),
      focused: composerInputFocused(),
      mentionOpen: composerMentionOpen(),
      slashOpen: composerSlashOpen(),
      isStreaming: isStreaming(),
      userMessages: userMsgs,
      queued: (queuedMessagesBySession()[sid] ?? []).map((q) => ({
        text: q.text,
        attachments: (q.attachments ?? []).map((a) => a.name),
      })),
      issueComments,
    });
  };

  return (
    <View
      testID="batch9-ime-root"
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        padding: 20,
        gap: 12,
        backgroundColor: themeColor("content-area", tokens().surface),
      }}
    >
      <Button
        testID="b9-blur-sink-btn"
        onPress={() => {}}
        style={{ alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 4 }}
      >
        <Text style={{ fontSize: 12, color: themeColor("text-secondary", tokens().textSecondary) }}>
          Focus Sink
        </Text>
      </Button>

      <If when={harnessMode() === "solo"}>
        <View style={{ flex: 1, justifyContent: "flex-end", gap: 8 }}>
          <PendingQueueBar />
          <BeatriceComposer variant={composerVariant()} />
        </View>
      </If>

      <If when={harnessMode() === "team-comment"}>
        <View style={{ flex: 1, justifyContent: "flex-end" }}>
          <IssueCommentComposer
            issue={() => issuesById()["iss-b9-1"] ?? activeIssue()}
          />
        </View>
      </If>

      <Text testID="b9-ime-probe" style={{ position: "absolute", opacity: 0, width: 1, height: 1 }}>
        {probeJson()}
      </Text>
      <AppToastHost />
      <ConfirmDialogHost />
    </View>
  );
}

mount(() => <Batch9ImeComposerHarness />);
