/**
 * INPUT:  Compact Team chat props (`windowId="dock" | "floating"`), `teamStore`, `teamChatWindowStore`, `teamP2Store`
 * OUTPUT: `createCompactTeamChatController` owning reactive chat/draft/employee/project/attachment/send/run-stop state
 * POS:    Headless controller for `TeamChatWindowPanels.tsx`, `CompactTeamChatHeader.tsx`, and `CompactTeamChatWelcome.tsx`
 */
import { cleanup, computed, effect, linkedSignal, signal, untracked, type InputRef } from "nsh";
import type { SendPicture } from "../../components/chat/pictureFile";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import {
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  sendActiveTeamChatMessage,
  setTeamChatProjectInSpace,
} from "../../state/appStore";
import { authEpochVersion, getAuthEpoch, isAuthEpochCurrent } from "../../state/authEpoch";
import { reportSilentError } from "../../state/diagnosticsStore";
import {
  rememberVisitedFloatingChat,
  teamFloatingChatDraftMode,
  teamFloatingChatPickedEmployeeId,
} from "../../state/teamChatWindowStore";
import { chatPendingOf, loadChatP2StateAction, spacePendingChats } from "../../state/teamP2Store";
import {
  activeChatId,
  chatMessagesById,
  refreshActiveChatMessages,
  selectOrStartEmployeeChat,
  spaceEmployees,
  spaceProjects,
  teamChats,
} from "../../state/teamStore";
import { cancelIssueRun } from "../../transport/teamClient";
import type { TeamChatSession, TeamEmployeeDetail, TeamIssueDetail } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import type { LocalFile } from "../../utils/localFiles";
import { createChatInput } from "./chatInput";
import {
  FALLBACK_STARTERS,
  chatBlockedReason,
  defaultChatEmployee,
  groupTeamChats,
  pickChatStage,
  rememberChatEmployee,
  usableChatEmployees,
  withChatIssueRef,
} from "./employeesChatModel";
import { createFileDrop } from "./fileDrop";
import { teamSpaceUiPrefs } from "./spaceSettingsModel";
import { suggestedReply } from "./SuggestedReply";
import {
  attachToChat,
  uploadTeamFile,
  type UploadedTeamAttachment,
} from "./teamAttachmentUpload";

export interface CompactTeamChatSurfaceProps {
  windowInset?: boolean;
  windowId: "dock" | "floating";
  panelTestID: string;
  headerTitle: () => string;
  selectedChatId: () => string | null;
  onSelectChatId: (chatId: string | null) => void;
  onClose: () => void;
  onOpenInChatPage?: (chatId: string | null, employeeId: string | null) => void;
  /** True when the caller explicitly controls `chatId` (e.g. Batch 8/9 multi-window harnesses). */
  explicitChatBinding?: boolean;
  offerBeatrice?: boolean;
  minimizeIcon?: boolean;
  expanded?: () => boolean;
  onToggleExpand?: () => void;
  autoFocusOnOpen?: () => boolean;
  onInputFocusChange?: (focused: boolean) => void;
  /** The chat stands beside it: the digital employee is told of it with the first message. */
  issue?: () => TeamIssueDetail;
}

export function createCompactTeamChatController(props: CompactTeamChatSurfaceProps) {
  const sending = signal(false);
  const attaching = signal(false);
  const pendingAttachments = signal<UploadedTeamAttachment[]>([]);
  const composing = signal(false);
  const localDraftMode = signal(false);
  const localPickedEmpId = signal<string | null>(null);
  let inputRef: InputRef | null = null;
  let openFocusTimer: ReturnType<typeof setTimeout> | null = null;
  let localDraftVersion = 0;
  let lastScopeKey = "";
  let lastLoadedChatId = "";

  const spaceId = resolveActiveSpaceId;
  const isDraftMode = () =>
    props.windowId === "floating" ? teamFloatingChatDraftMode() || localDraftMode() : localDraftMode();
  const pickedEmployeeId = () =>
    props.windowId === "floating"
      ? (teamFloatingChatPickedEmployeeId() ?? localPickedEmpId())
      : localPickedEmpId();

  const setDraftMode = (val: boolean) => {
    localDraftMode.set(val);
    if (props.windowId === "floating") teamFloatingChatDraftMode.set(val);
  };
  const setPickedEmployeeId = (id: string | null) => {
    localPickedEmpId.set(id);
    if (props.windowId === "floating") teamFloatingChatPickedEmployeeId.set(id);
  };

  const activeChat = (): TeamChatSession | null => {
    if (props.explicitChatBinding) {
      const explicit = props.selectedChatId();
      const list = teamChats();
      if (explicit) {
        const found = list.find((c) => c.id === explicit);
        if (found) return found;
      }
      const pageId = activeChatId();
      if (pageId) {
        const found = list.find((c) => c.id === pageId);
        if (found) return found;
      }
      return list[0] ?? null;
    }
    if (isDraftMode()) return null;
    const explicit = props.selectedChatId();
    if (!explicit) return null;
    return teamChats().find((c) => c.id === explicit && !c.archived && c.status !== "archived") ?? null;
  };

  const scopeKey = computed(
    () => `${authEpochVersion()}:${spaceId()}:${activeChat()?.id ?? (isDraftMode() ? "new" : "")}`,
  );
  const draft = linkedSignal(() => {
    void scopeKey();
    return "";
  });
  const draftProjectId = linkedSignal<string | null>(() => {
    void scopeKey();
    return null;
  });
  const historyOpen = linkedSignal(() => {
    void scopeKey();
    return false;
  });

  const issueId = computed(() => props.issue?.().id);
  /** Taken off by the user; stays off until another issue is shown. */
  const withoutIssue = linkedSignal(() => {
    void issueId();
    return false;
  });

  const messages = () => {
    const chat = activeChat();
    return chat ? (chatMessagesById()[chat.id] ?? []) : [];
  };

  /** What the first message will name. */
  const issueRef = (): TeamIssueDetail | null =>
    !withoutIssue() && messages().length === 0 ? (props.issue?.() ?? null) : null;

  /** Each issue goes on with its latest chat, or begins one with whoever does the work. */
  effect(() => {
    const id = issueId();
    if (!id) return;
    untracked(() => {
      const latest = teamChats()
        .filter((chat) => chat.issue_id === id && !chat.archived && chat.status !== "archived")
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
      const { assignee_type: type, assignee_id: by } = props.issue!();
      setDraftMode(!latest);
      props.onSelectChatId(latest?.id ?? null);
      localPickedEmpId.set(type === "employee" && by ? by : null);
    });
  });

  const usableEmployees = () => usableChatEmployees(spaceEmployees());
  const activeEmployee = (): TeamEmployeeDetail | undefined => {
    const chat = activeChat();
    if (chat) {
      return spaceEmployees().find((e) => e.id === chat.employee_id);
    }
    const picked = pickedEmployeeId();
    if (picked) {
      const hit = usableEmployees().find((e) => e.id === picked);
      if (hit) return hit;
    }
    const pref = teamSpaceUiPrefs().floatingChatEmployeeBySpace[spaceId()];
    if (pref) {
      const hit = usableEmployees().find((e) => e.id === pref);
      if (hit) return hit;
    }
    const defId = defaultChatEmployee(spaceId(), spaceEmployees());
    return defId ? usableEmployees().find((e) => e.id === defId) : usableEmployees()[0];
  };

  const blocked = () => chatBlockedReason(activeChat(), activeEmployee());
  const currentStage = () => {
    const chat = activeChat();
    if (chat) {
      const match = spacePendingChats().find((p) => p.chat_id === chat.id);
      if (match?.run_id) return pickChatStage(match.status, null);
    }
    const pending = chatPendingOf(chat?.id);
    return pending?.run_id ? pickChatStage(pending.status, null) : null;
  };

  const focused = signal(false);
  const suggestion = () =>
    blocked() || draft() || !activeChat() ? "" : suggestedReply(messages(), currentStage() !== null || sending());

  const showNewChatWelcome = () => !props.explicitChatBinding && !activeChat();
  const showOfferBanner = () =>
    Boolean(props.offerBeatrice) &&
    !props.explicitChatBinding &&
    !spaceEmployees().some((e) => e.system_key === "beatrice");

  const historyGroups = () => groupTeamChats(teamChats());
  const activeHistoryChats = () => [...historyGroups().pinned, ...historyGroups().recent];

  const shownStarters = () => {
    const emp = activeEmployee();
    const custom = (emp?.starters ?? []).filter((s) => s.label.trim() && s.prompt.trim());
    if (custom.length > 0) return custom;
    return FALLBACK_STARTERS.map((k) => ({
      label: tr(`team.chat.starters.${k}.label`),
      prompt: tr(`team.chat.starters.${k}.prompt`),
    }));
  };

  // Bump non-reactive draft version strictly on auth/space/chat scope changes (preserving Batch 9 draft isolation).
  effect(() => {
    const scope = scopeKey();
    if (scope === lastScopeKey) return;
    lastScopeKey = scope;
    localDraftVersion += 1;
  });

  // Load real messages and P2 conversation events/anchors when resuming an existing chat inside the floating/docked panel.
  effect(() => {
    const chat = activeChat();
    const cid = chat?.id ?? "";
    if (!cid || cid === lastLoadedChatId) return;
    lastLoadedChatId = cid;
    const creds = credentials();
    const mode = connectionMode();
    const sp = spaceId();
    if (mode === "real" && creds) {
      let alive = true;
      queueMicrotask(() => {
        if (!alive) return;
        if (!untracked(chatMessagesById)[cid]) {
          void refreshActiveChatMessages(creds, cid, refreshCurrentCredentials, {
            expectedSpaceId: sp,
          });
        }
        void loadChatP2StateAction(mode, creds, sp, cid, refreshCurrentCredentials);
      });
      return () => {
        alive = false;
      };
    }
  });

  // Auto-focus composer input on open (matching DIFF-003 immediate keyboard typing).
  effect(() => {
    const shouldFocus = Boolean(props.autoFocusOnOpen?.());
    if (openFocusTimer !== null) {
      clearTimeout(openFocusTimer);
      openFocusTimer = null;
    }
    if (!shouldFocus) {
      props.onInputFocusChange?.(false);
      return;
    }
    // Re-trigger focus when switching between New Chat welcome and active chat composer too.
    showNewChatWelcome();
    openFocusTimer = setTimeout(() => {
      openFocusTimer = null;
      if (!props.autoFocusOnOpen?.()) return;
      try {
        inputRef?.focus();
      } catch {
        // Headless / unmounted
      }
    }, 0);
  });

  cleanup(() => {
    if (openFocusTimer !== null) {
      clearTimeout(openFocusTimer);
      openFocusTimer = null;
    }
    props.onInputFocusChange?.(false);
    inputRef = null;
  });

  function updateLocalDraft(val: string): void {
    localDraftVersion += 1;
    draft.set(val);
  }

  function handleStartNewChat(employeeId?: string | null): void {
    historyOpen.set(false);
    props.onSelectChatId(null);
    setDraftMode(true);
    draftProjectId.set(null);
    if (employeeId !== undefined) setPickedEmployeeId(employeeId);
    updateLocalDraft("");
  }

  function handleSelectHistoryChat(chat: TeamChatSession): void {
    historyOpen.set(false);
    setDraftMode(false);
    props.onSelectChatId(chat.id);
    if (props.windowId === "floating") rememberVisitedFloatingChat(chat.id);
  }

  const effectiveProjectId = () => activeChat()?.project_id ?? draftProjectId();
  const effectiveProject = () => {
    const pid = effectiveProjectId();
    if (!pid) return null;
    return spaceProjects().find((p) => p.id === pid) ?? { id: pid, name: pid };
  };

  async function handleSelectProject(pid: string | null): Promise<void> {
    const chat = activeChat();
    if (chat) {
      const ok = await setTeamChatProjectInSpace(chat.id, pid);
      if (!ok) {
        showToast({ title: tr("team.settings.saveFailed"), tone: "error" });
      }
      return;
    }
    draftProjectId.set(pid);
  }

  const activeHeadRunId = (): string | null => {
    const chat = activeChat();
    if (chat) {
      const match = spacePendingChats().find((p) => p.chat_id === chat.id);
      if (match?.run_id) return match.run_id;
    }
    const pending = chatPendingOf(chat?.id);
    return pending?.run_id ?? null;
  };

  async function handleStopCurrentRun(): Promise<void> {
    const runId = activeHeadRunId();
    const chat = activeChat();
    if (!runId || !chat) return;
    if (connectionMode() === "real" && credentials()) {
      await cancelIssueRun(credentials()!, runId, refreshCurrentCredentials).catch((err) =>
        showToast({ title: messageOf(err), tone: "error" }),
      );
    }
    void loadChatP2StateAction(connectionMode(), credentials(), spaceId(), chat.id, refreshCurrentCredentials);
  }

  const sendPicture: SendPicture = async (picture) => {
    const chat = activeChat()?.id;
    const file = await uploadTeamFile(
      {
        mode: connectionMode(),
        creds: credentials(),
        spaceId: spaceId(),
        refreshToken: refreshCurrentCredentials,
      },
      picture,
    );
    if (activeChat()?.id !== chat) throw new Error("Another chat is open");
    pendingAttachments.update((list) => [...list, file]);
  };

  /** Those given, or else the user chooses some. */
  const handleAttachChatFiles = (files?: readonly LocalFile[]): Promise<boolean> =>
    attachToChat({
      mode: connectionMode(),
      creds: credentials(),
      spaceId: spaceId(),
      refreshToken: refreshCurrentCredentials,
      busy: attaching,
      pending: pendingAttachments,
      files,
    });

  const chatInput = createChatInput({
    send: () => void handleSend(),
    composing: () => composing(),
    files: (files) => handleAttachChatFiles(files),
  });
  const fileDrop = createFileDrop((files) => void handleAttachChatFiles(files), () => !blocked());

  async function handleSend(): Promise<void> {
    const text = draft().trim();
    const atts = pendingAttachments();
    if ((!text && atts.length === 0) || sending() || blocked()) return;
    let chat = activeChat();
    const emp = activeEmployee();
    if (!chat && !emp) return;
    const about = issueRef();

    const sendEpoch = getAuthEpoch();
    const sendSpaceId = spaceId();
    const ownedVersion = ++localDraftVersion;
    sending.set(true);
    draft.set("");
    pendingAttachments.set([]);
    try {
      if (!chat && emp) {
        const chosenProjectId = draftProjectId();
        chat = await selectOrStartEmployeeChat({
          creds: credentials(),
          mode: connectionMode(),
          spaceId: sendSpaceId,
          employee: emp,
          refreshToken: refreshCurrentCredentials,
          forceNew: true,
          projectId: chosenProjectId,
        });
        if (!isAuthEpochCurrent(sendEpoch) || spaceId() !== sendSpaceId) return;
        draftProjectId.set(null);
        setDraftMode(false);
        props.onSelectChatId(chat.id);
        if (props.windowId === "floating") rememberVisitedFloatingChat(chat.id);
        void rememberChatEmployee(sendSpaceId, emp.id);
      }
      if (!chat) return;
      await sendActiveTeamChatMessage(chat.id, about ? withChatIssueRef(about, text) : text, {
        steer: true,
        windowId: props.windowId,
        attachmentIds: atts.length > 0 ? atts.map((a) => a.id) : undefined,
      });
    } catch (err) {
      if (isAuthEpochCurrent(sendEpoch)) {
        if (
          spaceId() === sendSpaceId &&
          (activeChat()?.id ?? null) === (chat?.id ?? null) &&
          localDraftVersion === ownedVersion
        ) {
          draft.set(text);
          pendingAttachments.set(atts);
        }
        showToast({ title: messageOf(err), tone: "error" });
      }
    } finally {
      sending.set(false);
    }
  }

  const empDisplayName = () =>
    activeEmployee()?.display_name ||
    activeEmployee()?.name ||
    activeChat()?.employee_name ||
    tr("app.title");

  const bindInputRef = (el: InputRef | null) => {
    inputRef = el;
    chatInput.ref(el);
  };

  const focusInput = () => {
    try {
      inputRef?.focus();
    } catch (err) {
      reportSilentError("teamChat.focusInput", err);
    }
  };

  return {
    spaceId,
    sending,
    attaching,
    pendingAttachments,
    composing,
    focused,
    draft,
    historyOpen,
    withoutIssue,
    activeChat,
    usableEmployees,
    activeEmployee,
    empDisplayName,
    messages,
    issueRef,
    blocked,
    currentStage,
    suggestion,
    showNewChatWelcome,
    showOfferBanner,
    activeHistoryChats,
    shownStarters,
    effectiveProjectId,
    effectiveProject,
    chatInput,
    fileDrop,
    sendPicture,
    setDraftMode,
    setPickedEmployeeId,
    bindInputRef,
    focusInput,
    updateLocalDraft,
    handleStartNewChat,
    handleSelectHistoryChat,
    handleSelectProject,
    handleStopCurrentRun,
    handleAttachChatFiles,
    handleSend,
  };
}

export type CompactTeamChatController = ReturnType<typeof createCompactTeamChatController>;
