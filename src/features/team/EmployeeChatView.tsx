/**
 * Team 1:1 Employee Chat Workspace (`M6:team/ChatPage` + `M6:team/ChatWindow`).
 * Aligned 1:1 with upstream:
 *   - `client/apps/desktop/src/renderer/features/team/pages/ChatPage.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/chat/ChatWindow.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/chat/ChatComposer.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/chat/ChatMenu.tsx`
 */
import { View, cleanup, computed, effect, linkedSignal, signal, untracked } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  renameTeamChatInSpace,
  sendActiveTeamChatMessage,
  setTeamChatProjectInSpace,
  startFreshChatWithEmployee,
} from "../../state/appStore";
import {
  chatPendingOf,
  loadChatP2StateAction,
} from "../../state/teamP2Store";
import {
  activeChatId,
  chatHistoryCursorById,
  chatLoadingOlderById,
  chatMessagesById,
  loadOlderTeamChatMessagesAction,
  refreshActiveChatMessages,
  spaceEmployees,
  spaceProjects,
  spaceSkills,
  teamChats,
} from "../../state/teamStore";
import {
  deleteTeamChatAction,
  showArchivedChats,
  toggleArchiveTeamChatAction,
} from "../../state/teamWaveCStore";
import { authEpochVersion, getAuthEpoch, isAuthEpochCurrent } from "../../state/authEpoch";
import { SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { cancelIssueRun } from "../../transport/teamClient";
import type { TeamChatMessage, TeamChatSession } from "../../transport/types";
import { ChatMessageStream, ChatShareBar, isSharingChat, withPassage } from "./ChatMessageStream";
import { ChatThreadListPane } from "./ChatThreadListPane";
import { EmployeeChatComposer } from "./EmployeeChatComposer";
import { EmployeeChatHeader } from "./EmployeeChatHeader";
import { EmployeeChatP2Controls } from "./EmployeeChatP2Controls";
import {
  EmployeeChatNoEmployeesState,
  EmployeeChatOnboardingWelcome,
  EmployeeChatRestoreBanner,
  replaceTrailingMentionStructured,
} from "./EmployeeChatWelcomeAndBanners";
import {
  executeTeamChatEditResend,
  executeTeamChatFork,
  executeTeamChatRollback,
} from "./teamChatCommands";
import {
  type UploadedTeamAttachment,
  attachToChat,
  uploadTeamFile,
} from "./teamAttachmentUpload";
import type { LocalFile } from "../../utils/localFiles";
import { createChatInput } from "./chatInput";
import { createFileDrop } from "./fileDrop";
import type { SendPicture } from "../../components/chat/pictureFile";
import {
  INBOX_LIST_MAX_WIDTH,
  INBOX_LIST_MIN_WIDTH,
  inboxListWidth,
  setInboxListWidthPref,
} from "./inboxModel";
import { mentionMarkdown, slashQueryAt } from "./issueDetailModel";
import { suggestedReply } from "./SuggestedReply";
import {
  FALLBACK_STARTERS,
  bumpTeamChatDraftVersion,
  chatBlockedReason,
  clearChatRequestId,
  clearTeamChatDraft,
  defaultChatEmployee,
  getOrCreateChatRequestId,
  getTeamChatDraft,
  getTeamChatDraftVersion,
  isTeamChatDraftStillOwned,
  nextChatAfterArchive,
  pickChatStage,
  saveTeamChatDraft,
  teamChatDraftKey,
  usableChatEmployees,
  type TeamChatDraftOwnership,
} from "./employeesChatModel";
import { matchesText } from "../../utils/pinyin";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";

const DRAFT_SAVE_DEBOUNCE_MS = 250;

export function EmployeeChatView() {
  const tokens = () => activeTheme().tokens;
  const sending = signal(false);
  const renameDraft = signal("");
  const composerFocused = signal(false);
  const chatComposing = signal(false);
  const attaching = signal(false);
  const listCollapsed = signal(false);
  const narrowMode = signal(false);
  let lastAutoNarrow = false;

  const spaceId = resolveActiveSpaceId;
  const usable = () => usableChatEmployees(spaceEmployees());

  const visibleChats = () =>
    teamChats().filter((c) => {
      const archived = c.status === "archived" || Boolean(c.archived);
      return showArchivedChats() ? archived : !archived;
    });

  const activeChat = (): TeamChatSession | null => {
    const id = activeChatId();
    if (id) {
      const exact = teamChats().find((c) => c.id === id);
      if (exact) return exact;
    }
    if (narrowMode()) return null;
    return visibleChats()[0] ?? null;
  };
  const activeChatKey = computed(() => activeChat()?.id ?? "");
  const renaming = linkedSignal(() => {
    void activeChatKey();
    return false;
  });
  const draftProjectId = linkedSignal<string | null>(() => {
    void activeChatKey();
    return null;
  });
  const pendingAttachments = linkedSignal<UploadedTeamAttachment[]>(() => {
    void activeChatKey();
    return [];
  });
  const currentDraftKey = computed(() => teamChatDraftKey(spaceId(), activeChat()?.id ?? null));
  // The saved draft is only read when the chat or account changes: it is behind what is being typed.
  const draft = linkedSignal<string>(() => {
    void authEpochVersion();
    const key = currentDraftKey();
    return untracked(() => getTeamChatDraft(key)?.content ?? "");
  });
  const showNarrowListOnly = () => narrowMode() && !activeChat();

  const activeEmployee = () => {
    const chat = activeChat();
    if (chat) return spaceEmployees().find((e) => e.id === chat.employee_id);
    const defId = defaultChatEmployee(spaceId(), spaceEmployees());
    return defId ? spaceEmployees().find((e) => e.id === defId) : undefined;
  };

  const activeEmpDisplayName = () =>
    activeEmployee()?.display_name ||
    activeEmployee()?.name ||
    activeChat()?.employee_name ||
    "";

  const messages = () => {
    const chat = activeChat();
    return chat ? (chatMessagesById()[chat.id] ?? []) : [];
  };

  const blocked = () => chatBlockedReason(activeChat(), activeEmployee());
  const headRunId = () => chatPendingOf(activeChat()?.id)?.run_id ?? null;
  const currentStage = () =>
    headRunId() ? pickChatStage(chatPendingOf(activeChat()?.id)?.status, null) : null;

  const suggestion = () => (blocked() || draft() ? "" : suggestedReply(messages(), Boolean(headRunId()) || sending()));

  interface InFlightNewChatCreation {
    epoch: number;
    spaceId: string;
    originNewKey: string;
    originVersionAtClick: number;
    originChatIds: ReadonlySet<string>;
    editedDuringCreate: boolean;
    latestDraftDuringCreate: string;
    latestEditVersion: number;
    leftOriginBeforeResolve: boolean;
  }
  let inFlightNewChat: InFlightNewChatCreation | null = null;
  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingDirtyKey: string | null = null;
  let pendingDirtyVersion = 0;
  let pendingDirtyEpoch = 0;
  let prevDraftKey = "";
  let lastTypedDraft = "";
  let prevAuthEpoch = getAuthEpoch();

  function cancelPendingDraftTimer(): void {
    if (draftTimer) {
      clearTimeout(draftTimer);
      draftTimer = undefined;
    }
    pendingDirtyKey = null;
  }

  function flushDraft(key: string, text: string): void {
    // Only flush when an actual debounced user edit is pending for `key`, so switching away
    // right after sending never overwrites `key` or advances its version.
    if (draftTimer !== undefined && pendingDirtyKey === key) {
      const ver = pendingDirtyVersion;
      const epoch = pendingDirtyEpoch;
      cancelPendingDraftTimer();
      queueMicrotask(() => {
        void saveTeamChatDraft(key, text, undefined, {
          expectedVersion: ver,
          expectedAuthEpoch: epoch,
        });
      });
    }
  }

  effect(() => {
    void authEpochVersion();
    const curEpoch = getAuthEpoch();
    const key = currentDraftKey();
    const epochChanged = curEpoch !== prevAuthEpoch;
    if (!epochChanged && key === prevDraftKey) return;
    if (epochChanged) {
      cancelPendingDraftTimer();
      inFlightNewChat = null;
      prevAuthEpoch = curEpoch;
    } else if (prevDraftKey) {
      if (
        inFlightNewChat &&
        prevDraftKey === inFlightNewChat.originNewKey &&
        curEpoch === inFlightNewChat.epoch
      ) {
        const nextChatId = activeChat()?.id ?? "";
        if (nextChatId && inFlightNewChat.originChatIds.has(nextChatId)) {
          // User explicitly switched to another existing chat while new chat creation was in flight.
          inFlightNewChat.leftOriginBeforeResolve = true;
          flushDraft(prevDraftKey, lastTypedDraft);
        }
        // Otherwise we are transitioning from `space:new` into the newly created chat;
        // `handleSend` performs atomic handoff / cleanup right after `startFreshChatWithEmployee` resolves.
      } else {
        flushDraft(prevDraftKey, lastTypedDraft);
      }
    }
    prevDraftKey = key;
    lastTypedDraft = getTeamChatDraft(key)?.content ?? "";
  });

  cleanup(() => {
    inFlightNewChat = null;
    if (prevDraftKey && isAuthEpochCurrent(prevAuthEpoch)) {
      flushDraft(prevDraftKey, lastTypedDraft);
    } else {
      cancelPendingDraftTimer();
    }
  });

  function updateDraft(val: string): void {
    lastTypedDraft = val;
    const key = currentDraftKey();
    const editEpoch = getAuthEpoch();
    // Bump edit version immediately on every keystroke, clear, or retype (closing the 250ms debounce gap).
    const editVersion = bumpTeamChatDraftVersion(key);
    if (
      inFlightNewChat &&
      key === inFlightNewChat.originNewKey &&
      editEpoch === inFlightNewChat.epoch &&
      !inFlightNewChat.leftOriginBeforeResolve
    ) {
      inFlightNewChat.editedDuringCreate = true;
      inFlightNewChat.latestDraftDuringCreate = val;
      inFlightNewChat.latestEditVersion = editVersion;
    }
    draft.set(val);
    if (draftTimer) clearTimeout(draftTimer);
    pendingDirtyKey = key;
    pendingDirtyVersion = editVersion;
    pendingDirtyEpoch = editEpoch;
    draftTimer = setTimeout(() => {
      draftTimer = undefined;
      pendingDirtyKey = null;
      void saveTeamChatDraft(key, val, undefined, {
        expectedVersion: editVersion,
        expectedAuthEpoch: editEpoch,
      });
    }, DRAFT_SAVE_DEBOUNCE_MS);
  }

  const slashMatch = () => slashQueryAt(draft(), draft().length);
  const matchingSkills = () => {
    const sm = slashMatch();
    if (!sm) return [];
    const q = sm.query.toLowerCase();
    return spaceSkills()
      .filter((s) => !q || matchesText(s.name, q) || s.description.toLowerCase().includes(q))
      .slice(0, 6);
  };

  function applySlashSkill(skillId: string, skillName: string): void {
    const sm = slashMatch();
    const cur = draft();
    const token = `${mentionMarkdown("skill", skillId, skillName)} `;
    if (sm) updateDraft(`${cur.slice(0, sm.from)}${token}`);
    else updateDraft(`${cur}${cur && !/\s$/.test(cur) ? " " : ""}${token}`);
  }

  const sendPicture: SendPicture = async (picture) => {
    const chat = activeChat()?.id;
    const file = await uploadTeamFile(
      { mode: connectionMode(), creds: credentials(), spaceId: spaceId(), refreshToken: refreshCurrentCredentials },
      picture,
    );
    if (activeChat()?.id !== chat) throw new Error("Another chat is open");
    pendingAttachments.update((list) => [...list, file]);
  };
  /** Those given, or else the user chooses some. */
  const handleAttachPageChatFiles = (files?: readonly LocalFile[]): Promise<boolean> =>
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
    composing: () => chatComposing(),
    files: (files) => handleAttachPageChatFiles(files),
  });
  const fileDrop = createFileDrop((files) => void handleAttachPageChatFiles(files), () => !blocked());

  async function handleSelectPageProject(pid: string | null): Promise<void> {
    const c = activeChat();
    if (c) {
      const ok = await setTeamChatProjectInSpace(c.id, pid);
      if (!ok) showToast({ title: tr("team.settings.saveFailed"), tone: "error" });
      return;
    }
    draftProjectId.set(pid);
  }

  async function handleSend(): Promise<void> {
    if (sending() || blocked()) return;
    const text = draft().trim();
    const atts = pendingAttachments();
    if (!text && atts.length === 0) return;
    // Capture account, space, chat, window, and edit version synchronously BEFORE any `await`
    // so user edits during request-id persistence or new-chat creation are never clobbered or orphaned.
    const sendEpoch = getAuthEpoch();
    const sendSpaceId = spaceId();
    const initialChat = activeChat();
    const originKey = teamChatDraftKey(sendSpaceId, initialChat?.id ?? null);
    const originVersionAtClick = getTeamChatDraftVersion(originKey);
    sending.set(true);
    let chat = initialChat;
    let key = "";
    let sig = "";
    let reqId = "";
    let ownership: TeamChatDraftOwnership | null = null;
    let clearedDraft = false;
    let thisCreation: InFlightNewChatCreation | null = null;
    try {
      let thisSendStillOwnsDraft = true;
      let versionBeforeClaim = originVersionAtClick;

      if (!chat) {
        const emp = activeEmployee();
        if (!emp) return;
        thisCreation = {
          epoch: sendEpoch,
          spaceId: sendSpaceId,
          originNewKey: originKey,
          originVersionAtClick,
          originChatIds: new Set(teamChats().map((c) => c.id)),
          editedDuringCreate: false,
          latestDraftDuringCreate: "",
          latestEditVersion: originVersionAtClick,
          leftOriginBeforeResolve: false,
        };
        inFlightNewChat = thisCreation;
        const chosenProjectId = draftProjectId();
        const newId = await startFreshChatWithEmployee(emp);
        if (inFlightNewChat === thisCreation) inFlightNewChat = null;
        if (!isAuthEpochCurrent(sendEpoch)) return;
        chat = teamChats().find((c) => c.id === newId) ?? null;
        if (!chat) return;
        if (chosenProjectId) {
          draftProjectId.set(null);
          void setTeamChatProjectInSpace(chat.id, chosenProjectId);
        }

        key = teamChatDraftKey(sendSpaceId, chat.id);
        const curOriginVer = getTeamChatDraftVersion(originKey);
        const expectedOriginVer = thisCreation.editedDuringCreate
          ? thisCreation.latestEditVersion
          : originVersionAtClick;
        const originStillBelongsToCreation = curOriginVer === expectedOriginVer;
        const originEdited = thisCreation.editedDuringCreate || curOriginVer !== originVersionAtClick;

        // Clear temporary `space:new` key when it still belongs to this creation so neither
        // sent text nor handed-off follow-up text leaks into a future new chat.
        if (originStillBelongsToCreation) {
          if (pendingDirtyKey === originKey && pendingDirtyVersion === curOriginVer) {
            cancelPendingDraftTimer();
          }
          const clearedOriginVer = bumpTeamChatDraftVersion(originKey);
          await clearTeamChatDraft(originKey, undefined, {
            expectedVersion: clearedOriginVer,
            expectedAuthEpoch: sendEpoch,
          });
          if (!isAuthEpochCurrent(sendEpoch)) return;
        }

        const targetAlreadyHasNewerDraft =
          getTeamChatDraftVersion(key) > 0 || Boolean(getTeamChatDraft(key)?.content.trim());

        if (originEdited) {
          // Hand off subsequent edits typed during creation onto the newly created chat key
          // (unless another window/edit already holds a newer version on that key).
          if (thisCreation.editedDuringCreate && originStillBelongsToCreation && !targetAlreadyHasNewerDraft) {
            const migratedVer = bumpTeamChatDraftVersion(key);
            const handoffText = thisCreation.latestDraftDuringCreate;
            if (handoffText.trim()) {
              await saveTeamChatDraft(key, handoffText, undefined, {
                expectedVersion: migratedVer,
                expectedAuthEpoch: sendEpoch,
              });
            } else {
              await clearTeamChatDraft(key, undefined, {
                expectedVersion: migratedVer,
                expectedAuthEpoch: sendEpoch,
              });
            }
            if (!isAuthEpochCurrent(sendEpoch)) return;
            if (
              !thisCreation.leftOriginBeforeResolve &&
              activeChat()?.id === chat.id &&
              spaceId() === sendSpaceId &&
              getTeamChatDraftVersion(key) === migratedVer
            ) {
              draft.set(handoffText);
            }
          }
          thisSendStillOwnsDraft = false;
        } else {
          thisSendStillOwnsDraft = !targetAlreadyHasNewerDraft;
        }
        versionBeforeClaim = getTeamChatDraftVersion(key);
      } else {
        key = originKey;
        versionBeforeClaim = originVersionAtClick;
      }

      sig = `${chat.id}:${text}`;
      reqId = await getOrCreateChatRequestId(key, sig, undefined, {
        expectedVersion: thisSendStillOwnsDraft ? versionBeforeClaim : undefined,
        expectedAuthEpoch: sendEpoch,
        skipDraftMirror: !thisSendStillOwnsDraft,
      });
      if (!isAuthEpochCurrent(sendEpoch)) return;

      // Re-verify after async requestId persistence: if user typed/cleared/retyped during the wait,
      // do NOT cancel their debounce timer, do NOT clear their new input, and do NOT claim ownership.
      if (thisSendStillOwnsDraft && getTeamChatDraftVersion(key) !== versionBeforeClaim) {
        thisSendStillOwnsDraft = false;
      }

      if (thisSendStillOwnsDraft) {
        if (pendingDirtyKey === key && pendingDirtyVersion === versionBeforeClaim) {
          cancelPendingDraftTimer();
        }
        const ownedVersion = bumpTeamChatDraftVersion(key);
        ownership = {
          authEpoch: sendEpoch,
          spaceId: sendSpaceId,
          chatId: chat.id,
          draftKey: key,
          ownedVersion,
          windowId: "page",
        };
        if (activeChat()?.id === chat.id && spaceId() === sendSpaceId) {
          draft.set("");
        }
        clearedDraft = true;
        // Clear sent draft content immediately while retaining retry requestId separately.
        void clearTeamChatDraft(key, undefined, {
          expectedVersion: ownedVersion,
          expectedAuthEpoch: sendEpoch,
        });
      }

      pendingAttachments.set([]);
      await sendActiveTeamChatMessage(chat.id, text, {
        requestId: reqId,
        steer: true,
        windowId: "page",
        attachmentIds: atts.length > 0 ? atts.map((a) => a.id) : undefined,
      });
      if (isAuthEpochCurrent(sendEpoch)) {
        clearChatRequestId(key, sig);
        if (ownership && isTeamChatDraftStillOwned(ownership)) {
          await clearTeamChatDraft(key, undefined, {
            expectedVersion: ownership.ownedVersion,
            expectedAuthEpoch: sendEpoch,
          });
        }
      }
    } catch (err) {
      if (isAuthEpochCurrent(sendEpoch)) {
        if (clearedDraft && ownership && isTeamChatDraftStillOwned(ownership)) {
          await saveTeamChatDraft(key, text, undefined, {
            expectedVersion: ownership.ownedVersion,
            expectedAuthEpoch: sendEpoch,
            attachPending: reqId ? { requestId: reqId, signature: sig } : undefined,
          });
          if (
            chat &&
            activeChat()?.id === chat.id &&
            spaceId() === sendSpaceId &&
            isTeamChatDraftStillOwned(ownership)
          ) {
            draft.set(text);
          }
        }
        showToast({ title: messageOf(err), tone: "error" });
      }
    } finally {
      if (thisCreation && inFlightNewChat === thisCreation) {
        inFlightNewChat = null;
      }
      sending.set(false);
    }
  }

  async function handleStopCurrentRun(): Promise<void> {
    const runId = headRunId();
    const chat = activeChat();
    if (!runId || !chat) return;
    if (connectionMode() === "real" && credentials()) {
      await cancelIssueRun(credentials()!, runId, refreshCurrentCredentials).catch((err) =>
        showToast({ title: messageOf(err), tone: "error" }),
      );
    }
    void loadChatP2StateAction(connectionMode(), credentials(), spaceId(), chat.id, refreshCurrentCredentials);
  }

  async function handleArchiveChat(chat: TeamChatSession): Promise<void> {
    try {
      const wasArchived = chat.status === "archived" || Boolean(chat.archived);
      const neighbor = !wasArchived ? nextChatAfterArchive(teamChats(), chat.id) : null;
      await toggleArchiveTeamChatAction({
        mode: connectionMode(),
        creds: credentials(),
        chatId: chat.id,
        refreshToken: refreshCurrentCredentials,
      });
      if (!wasArchived) activeChatId.set(neighbor?.id ?? "");
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleDeleteChat(chat: TeamChatSession): Promise<void> {
    try {
      const targetSpaceId = spaceId();
      const ok = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("team.chat.deleteTitle"),
        description: tr("team.chat.deleteDesc"),
        destructive: true,
      });
      if (!ok || spaceId() !== targetSpaceId) return;
      await deleteTeamChatAction({
        mode: connectionMode(),
        creds: credentials(),
        chatId: chat.id,
        refreshToken: refreshCurrentCredentials,
      });
      await clearTeamChatDraft(teamChatDraftKey(targetSpaceId, chat.id));
      showToast({ title: tr("team.chat.deleted"), tone: "info" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleCommitRename(): Promise<void> {
    const chat = activeChat();
    const nextTitle = renameDraft().trim();
    renaming.set(false);
    if (!chat || !nextTitle || nextTitle === chat.title) return;
    try {
      await renameTeamChatInSpace(chat.id, nextTitle);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleForkMessage(msg: TeamChatMessage): Promise<void> {
    const chat = activeChat();
    if (!chat) return;
    await executeTeamChatFork({
      chatId: chat.id,
      msg,
      spaceId: spaceId(),
      onSwitchChat: (targetId) => activeChatId.set(targetId),
    });
  }

  async function handleEditResendMessage(msg: TeamChatMessage, nextText: string): Promise<boolean> {
    const chat = activeChat();
    if (!chat) return false;
    return executeTeamChatEditResend({
      chatId: chat.id,
      msg,
      nextText,
      spaceId: spaceId(),
    });
  }

  async function handleRewindMessage(msg: TeamChatMessage): Promise<boolean> {
    const chat = activeChat();
    if (!chat) return false;
    return executeTeamChatRollback({
      chatId: chat.id,
      msg,
      spaceId: spaceId(),
    });
  }

  const activeProjectId = () => activeChat()?.project_id ?? draftProjectId();
  const activeProject = () => {
    const pid = activeProjectId();
    if (!pid) return null;
    return spaceProjects().find((p) => p.id === pid) ?? { id: pid, name: pid };
  };

  const blockedMessage = () => {
    const reason = blocked();
    if (!reason) return "";
    const name = activeEmpDisplayName();
    return trVars(`team.chat.blocked.${reason}`, { name });
  };

  const stopMode = () => Boolean(headRunId()) && !draft().trim() && pendingAttachments().length === 0;
  const isEmptyChat = () =>
    messages().length === 0 && !currentStage() && !isSharingChat("page", activeChat()?.id);
  const shownStarters = () => {
    const emp = activeEmployee();
    const complete = (emp?.starters ?? []).filter((s) => s.label.trim() && s.prompt.trim()).slice(0, 3);
    if (complete.length > 0) return complete;
    return FALLBACK_STARTERS.map((k) => ({
      label: tr(`team.chat.starters.${k}.label`),
      prompt: tr(`team.chat.starters.${k}.prompt`),
    }));
  };

  function selectThreadChat(chat: TeamChatSession, collapseList: boolean): void {
    activeChatId.set(chat.id);
    if (collapseList) listCollapsed.set(true);
    const sp = spaceId();
    const cur = credentials();
    if (connectionMode() === "real" && cur) {
      void refreshActiveChatMessages(cur, chat.id, refreshCurrentCredentials, {
        expectedSpaceId: sp || undefined,
      });
    }
    if (sp) {
      void loadChatP2StateAction(connectionMode(), cur, sp, chat.id, refreshCurrentCredentials);
    }
  }

  function renderComposer(centered: boolean) {
    return (
      <EmployeeChatComposer
        centered={centered}
        draft={draft}
        onUpdateDraft={updateDraft}
        onSelectMention={(cand) => updateDraft(replaceTrailingMentionStructured(draft(), cand))}
        matchingSkills={matchingSkills}
        onApplySlashSkill={applySlashSkill}
        blocked={blocked}
        blockedMessage={blockedMessage}
        composerFocused={composerFocused}
        chatComposing={chatComposing}
        pendingAttachments={pendingAttachments}
        attaching={attaching}
        sending={sending}
        stopMode={stopMode}
        suggestion={suggestion}
        messages={messages}
        activeChat={activeChat}
        activeEmployee={activeEmployee}
        activeEmpDisplayName={activeEmpDisplayName}
        usableEmployees={usable}
        activeProjectId={activeProjectId}
        activeProject={activeProject}
        chatInput={chatInput}
        fileDrop={fileDrop}
        onAttachFiles={() => void handleAttachPageChatFiles()}
        onSelectProject={(pid) => void handleSelectPageProject(pid)}
        onSend={() => void handleSend()}
        onStopCurrentRun={() => void handleStopCurrentRun()}
        onUnarchiveChat={(c) => void handleArchiveChat(c)}
      />
    );
  }

  return (
    <View
      testID="team-chat-view"
      onLayout={({ bounds }) => {
        const narrow = bounds.size.width > 0 && bounds.size.width <= 860;
        if (narrow !== narrowMode()) narrowMode.set(narrow);
        if (narrow !== lastAutoNarrow) {
          lastAutoNarrow = narrow;
          if (narrow && Boolean(activeChatId())) {
            listCollapsed.set(true);
          } else if (!narrow && listCollapsed()) {
            listCollapsed.set(false);
          }
        }
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0 }}
    >
      <If
        when={showNarrowListOnly()}
        else={
          <ResizablePanelGroup
            testID="team-chat-split"
            axis="horizontal"
            handleAccessibilityLabel="Resize chat list"
            handleStyle={{ width: 1, backgroundColor: themeColor("border-default", tokens().borderDefault) }}
            handleThumbStyle={{ width: 3, height: 28, borderRadius: 2, backgroundColor: themeColor("text-tertiary", tokens().textTertiary) }}
            style={{ flex: 1, minHeight: 0, minWidth: 0 }}
          >
            <If when={!listCollapsed()}>
              <ResizablePanel
                testID="team-chat-list-panel"
                fixed
                size={inboxListWidth()}
                minSize={INBOX_LIST_MIN_WIDTH}
                maxSize={INBOX_LIST_MAX_WIDTH}
                onResize={({ size }) => void setInboxListWidthPref(size, undefined, { debounce: true })}
                style={{ minHeight: 0, minWidth: 0 }}
              >
                <ChatThreadListPane
                  activeChatId={() => activeChat()?.id ?? ""}
                  onSelectChat={(chat) => selectThreadChat(chat, narrowMode())}
                />
              </ResizablePanel>
            </If>

            <ResizablePanel minSize={320} style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
              <If when={Boolean(activeChat() || usable().length > 0)} else={<EmployeeChatNoEmployeesState />}>
                <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
                  <EmployeeChatHeader
                    activeChat={activeChat}
                    activeEmployee={activeEmployee}
                    activeEmpDisplayName={activeEmpDisplayName}
                    narrowMode={narrowMode}
                    listCollapsed={listCollapsed}
                    onToggleListCollapsed={() => listCollapsed.set(!listCollapsed())}
                    renaming={renaming}
                    renameDraft={renameDraft}
                    onStartRename={(initial) => {
                      renameDraft.set(initial);
                      renaming.set(true);
                    }}
                    onCancelRename={() => renaming.set(false)}
                    onRenameDraftChange={(val) => renameDraft.set(val)}
                    onCommitRename={() => void handleCommitRename()}
                    onArchiveChat={(chat) => void handleArchiveChat(chat)}
                    onDeleteChat={(chat) => void handleDeleteChat(chat)}
                  />

                  {/* Empty New Chat centered layout (upstream ChatWindow.tsx:990-1019) OR Messages Stream */}
                  <If
                    when={isEmptyChat()}
                    else={
                      <>
                        <ChatMessageStream
                          windowId="page"
                          spaceId={spaceId}
                          activeChat={activeChat}
                          activeEmployee={activeEmployee}
                          messages={messages}
                          blocked={blocked}
                          currentStage={currentStage}
                          hasMoreOlder={() => {
                            const cid = activeChat()?.id;
                            return Boolean(cid && chatHistoryCursorById()[cid]);
                          }}
                          loadingOlder={() => {
                            const cid = activeChat()?.id;
                            return Boolean(cid && chatLoadingOlderById()[cid]);
                          }}
                          onLoadOlder={() => {
                            const cid = activeChat()?.id;
                            if (!cid) return;
                            return loadOlderTeamChatMessagesAction({
                              creds: credentials(),
                              mode: connectionMode(),
                              chatId: cid,
                              refreshToken: refreshCurrentCredentials,
                            });
                          }}
                          onFillPrompt={updateDraft}
                          onInsert={(text) => updateDraft(withPassage(draft(), text))}
                          onSendPicture={sendPicture}
                          onStopRun={() => void handleStopCurrentRun()}
                          onForkMessage={(msg) => handleForkMessage(msg)}
                          onEditResendMessage={(msg, nextText) => handleEditResendMessage(msg, nextText)}
                          onRewindMessage={(msg) => handleRewindMessage(msg)}
                        />

                        {/* Upstream ChatWakeupsPanel + Queued Turns strip (renders NOTHING when 0) */}
                        <If when={activeChat()}>
                          {(chat) => (
                            <EmployeeChatP2Controls
                              chatId={chat().id}
                              employeeId={chat().employee_id}
                              archived={chat().status === "archived" || Boolean(chat().archived)}
                            />
                          )}
                        </If>

                        <EmployeeChatRestoreBanner
                          activeChat={activeChat}
                          draft={draft}
                          onUpdateDraft={updateDraft}
                        />

                        <If when={isSharingChat("page", activeChat()?.id)}>
                          <View style={{ paddingHorizontal: SPACE["4"], paddingBottom: SPACE["2"] }}>
                            <ChatShareBar maxWidth={900} />
                          </View>
                        </If>
                        <If when={!isSharingChat("page", activeChat()?.id)}>{renderComposer(false)}</If>
                      </>
                    }
                  >
                    <EmployeeChatOnboardingWelcome
                      activeEmployee={activeEmployee}
                      activeEmpDisplayName={activeEmpDisplayName}
                      blocked={blocked}
                      shownStarters={shownStarters}
                      onSelectStarter={updateDraft}
                      composer={() => renderComposer(true)}
                    />
                  </If>
                </View>
              </If>
            </ResizablePanel>
          </ResizablePanelGroup>
        }
      >
        <View testID="team-chat-list-panel" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          <ChatThreadListPane
            activeChatId={() => activeChat()?.id ?? ""}
            windowInset={() => true}
            onSelectChat={(chat) => selectThreadChat(chat, true)}
          />
        </View>
      </If>
    </View>
  );
}
