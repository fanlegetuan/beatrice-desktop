/**
 * [INPUT]:  `activeChatId` getter, `onSelectChat` callback, and reactive team chat/employee/space stores.
 * [OUTPUT]: `createChatThreadListController` (reactive state, derived thread/employee lists, and row/picker actions)
 *           plus pure `filterChatPickerEmployees` helper for independent unit testing.
 * [POS]:    `src/features/team/`, controller for `ChatThreadListPane.tsx`.
 */
import { computed, signal, type Signal } from "nsh";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { activeTeamNav, connectionMode, credentials } from "../../state/app/coreShellSignals";
import { refreshCurrentCredentials, resolveActiveSpaceId } from "../../state/app/coreSignals";
import { renameTeamChatInSpace, startFreshChatWithEmployee } from "../../state/app/teamOrgShellActions";
import { openNewEmployee } from "../../state/employeePageStore";
import {
  loadChatP2StateAction,
  pinnedChatEmployeeIds,
  spacePendingChats,
  togglePinChatEmployeeAction,
} from "../../state/teamP2Store";
import {
  activeChatId as globalActiveChatId,
  loadArchivedTeamChatsAction,
  spaceEmployees,
  teamChats,
} from "../../state/teamStore";
import {
  deleteTeamChatAction,
  markTeamChatReadAction,
  showArchivedChats,
  toggleArchiveTeamChatAction,
  togglePinTeamChatAction,
} from "../../state/teamWaveCStore";
import { cancelIssueRun } from "../../transport/teamClient";
import type { TeamChatSession, TeamEmployeeDetail } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { matchesText } from "../../utils/pinyin";
import {
  MAX_PINNED_EMPLOYEES,
  clearTeamChatDraft,
  engineDisplayLabel,
  groupTeamChats,
  headChatRuns,
  nextChatAfterArchive,
  teamChatDraftKey,
  usableChatEmployees,
} from "./employeesChatModel";

export type GroupedTeamChats = ReturnType<typeof groupTeamChats>;

/** Filter employees for the new-chat and quick-pin popovers by display name, handle, or engine label. */
export function filterChatPickerEmployees(
  employees: readonly TeamEmployeeDetail[],
  rawQuery: string,
): TeamEmployeeDetail[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [...employees];
  return employees.filter(
    (e) =>
      matchesText(e.display_name || e.name, q) ||
      matchesText(e.name, q) ||
      engineDisplayLabel(e.engine).toLowerCase().includes(q),
  );
}

export interface ChatThreadListController {
  activeChatId: () => string;
  activePicker: Signal<"new" | "pin" | null>;
  newPickerQuery: Signal<string>;
  pinPickerQuery: Signal<string>;
  renamingChatId: Signal<string | null>;
  renameDraft: Signal<string>;
  confirmStopChatId: Signal<string | null>;
  confirmDeleteChatId: Signal<string | null>;
  deleting: Signal<boolean>;
  archivedLoading: Signal<boolean>;
  archivedError: Signal<string | null>;
  usable: () => TeamEmployeeDetail[];
  filteredNewEmployees: () => TeamEmployeeDetail[];
  groups: () => GroupedTeamChats;
  runningMap: () => Map<string, string>;
  awaitingSet: () => Set<string>;
  pinnedEmployees: () => TeamEmployeeDetail[];
  filteredPinEmployees: () => TeamEmployeeDetail[];
  canAddPinned: () => boolean;
  selectChat: (chat: TeamChatSession) => void;
  togglePinChat: (chatId: string) => void;
  beginRename: (chat: TeamChatSession) => void;
  cancelRename: () => void;
  commitRowRename: (chatId: string) => Promise<void>;
  requestStop: (chatId: string) => void;
  cancelStop: () => void;
  handleStopRun: (chatId: string) => Promise<void>;
  handleArchiveFromRow: (chat: TeamChatSession) => Promise<void>;
  requestDelete: (chatId: string) => void;
  cancelDelete: () => void;
  handleInlineDelete: (chatId: string) => Promise<void>;
  startChatFromPicker: (emp: TeamEmployeeDetail) => void;
  startQuickChat: (emp: TeamEmployeeDetail) => void;
  openCreateEmployee: () => void;
  togglePinEmployee: (empId: string, closePicker?: boolean) => void;
  openArchivedList: () => void;
  fetchArchivedList: () => Promise<void>;
}

export function createChatThreadListController(options: {
  activeChatId: () => string;
  onSelectChat: (chat: TeamChatSession) => void;
}): ChatThreadListController {
  const activePicker = signal<"new" | "pin" | null>(null);
  const newPickerQuery = signal("");
  const pinPickerQuery = signal("");
  const renamingChatId = signal<string | null>(null);
  const renameDraft = signal("");
  const confirmStopChatId = signal<string | null>(null);
  const confirmDeleteChatId = signal<string | null>(null);
  const deleting = signal(false);
  const archivedLoading = signal(false);
  const archivedError = signal<string | null>(null);

  const spaceId = resolveActiveSpaceId;
  const usable = computed(() => usableChatEmployees(spaceEmployees()));
  const filteredNewEmployees = computed(() => filterChatPickerEmployees(usable(), newPickerQuery()));
  const groups = computed(() => groupTeamChats(teamChats()));
  const runningMap = computed(() => headChatRuns(spacePendingChats()));
  const awaitingSet = computed(
    () => new Set(spacePendingChats().filter((r) => r.awaiting).map((r) => r.chat_id)),
  );

  const pinnedEmployees = computed(() => {
    const byId = new Map(usable().map((e) => [e.id, e]));
    return pinnedChatEmployeeIds()
      .map((id) => byId.get(id))
      .filter((e): e is NonNullable<typeof e> => Boolean(e))
      .slice(0, MAX_PINNED_EMPLOYEES);
  });
  const addableToPin = computed(() => {
    const pinnedSet = new Set(pinnedChatEmployeeIds());
    return usable().filter((e) => !pinnedSet.has(e.id));
  });
  const filteredPinEmployees = computed(() => filterChatPickerEmployees(addableToPin(), pinPickerQuery()));
  const canAddPinned = computed(
    () => addableToPin().length > 0 && pinnedEmployees().length < MAX_PINNED_EMPLOYEES,
  );

  function selectChat(chat: TeamChatSession): void {
    options.onSelectChat(chat);
    if (chat.unread_count > 0 || chat.has_unread) {
      void markTeamChatReadAction({
        mode: connectionMode(),
        creds: credentials(),
        chatId: chat.id,
        refreshToken: refreshCurrentCredentials,
      });
    }
  }

  function togglePinChat(chatId: string): void {
    void togglePinTeamChatAction({
      mode: connectionMode(),
      creds: credentials(),
      chatId,
      refreshToken: refreshCurrentCredentials,
    });
  }

  function beginRename(chat: TeamChatSession): void {
    renameDraft.set(chat.title || "");
    renamingChatId.set(chat.id);
  }

  function cancelRename(): void {
    renamingChatId.set(null);
  }

  async function commitRowRename(chatId: string): Promise<void> {
    const next = renameDraft().trim();
    renamingChatId.set(null);
    if (!next) return;
    await renameTeamChatInSpace(chatId, next);
  }

  function requestStop(chatId: string): void {
    confirmDeleteChatId.set(null);
    confirmStopChatId.set(chatId);
  }

  function cancelStop(): void {
    confirmStopChatId.set(null);
  }

  async function handleStopRun(chatId: string): Promise<void> {
    const runId = runningMap().get(chatId);
    confirmStopChatId.set(null);
    if (!runId) return;
    if (connectionMode() === "real" && credentials()) {
      try {
        await cancelIssueRun(credentials()!, runId, refreshCurrentCredentials);
      } catch (err) {
        showToast({ title: messageOf(err), tone: "error" });
      }
    }
    const sp = spaceId();
    if (sp) {
      void loadChatP2StateAction(connectionMode(), credentials(), sp, chatId, refreshCurrentCredentials);
    }
  }

  async function handleArchiveFromRow(chat: TeamChatSession): Promise<void> {
    const wasArchived = chat.status === "archived" || Boolean(chat.archived);
    const neighbor = !wasArchived ? nextChatAfterArchive(teamChats(), chat.id) : null;
    await toggleArchiveTeamChatAction({
      mode: connectionMode(),
      creds: credentials(),
      chatId: chat.id,
      refreshToken: refreshCurrentCredentials,
    });
    if (!wasArchived && options.activeChatId() === chat.id) {
      globalActiveChatId.set(neighbor?.id ?? "");
    }
  }

  function requestDelete(chatId: string): void {
    confirmStopChatId.set(null);
    confirmDeleteChatId.set(chatId);
  }

  function cancelDelete(): void {
    confirmDeleteChatId.set(null);
  }

  async function handleInlineDelete(chatId: string): Promise<void> {
    deleting.set(true);
    try {
      await deleteTeamChatAction({
        mode: connectionMode(),
        creds: credentials(),
        chatId,
        refreshToken: refreshCurrentCredentials,
      });
      await clearTeamChatDraft(teamChatDraftKey(spaceId(), chatId));
      showToast({ title: tr("team.chat.deleted"), tone: "info" });
    } finally {
      deleting.set(false);
      confirmDeleteChatId.set(null);
    }
  }

  function startChatFromPicker(emp: TeamEmployeeDetail): void {
    activePicker.set(null);
    newPickerQuery.set("");
    void startFreshChatWithEmployee(emp);
  }

  function startQuickChat(emp: TeamEmployeeDetail): void {
    void startFreshChatWithEmployee(emp);
  }

  function openCreateEmployee(): void {
    activePicker.set(null);
    activeTeamNav.set("employees");
    openNewEmployee();
  }

  function togglePinEmployee(empId: string, closePicker = false): void {
    if (closePicker) {
      activePicker.set(null);
      pinPickerQuery.set("");
    }
    const sp = spaceId();
    if (!sp) return;
    void togglePinChatEmployeeAction(
      connectionMode(),
      credentials(),
      sp,
      empId,
      refreshCurrentCredentials,
    );
  }

  async function fetchArchivedList(): Promise<void> {
    if (connectionMode() !== "real") return;
    archivedLoading.set(true);
    archivedError.set(null);
    try {
      await loadArchivedTeamChatsAction(credentials(), connectionMode(), spaceId(), refreshCurrentCredentials);
    } catch (err) {
      archivedError.set(err instanceof Error ? err.message : tr("team.chat.list.loadFailed"));
    } finally {
      archivedLoading.set(false);
    }
  }

  function openArchivedList(): void {
    showArchivedChats.set(true);
    void fetchArchivedList();
  }

  return {
    activeChatId: options.activeChatId,
    activePicker,
    newPickerQuery,
    pinPickerQuery,
    renamingChatId,
    renameDraft,
    confirmStopChatId,
    confirmDeleteChatId,
    deleting,
    archivedLoading,
    archivedError,
    usable,
    filteredNewEmployees,
    groups,
    runningMap,
    awaitingSet,
    pinnedEmployees,
    filteredPinEmployees,
    canAddPinned,
    selectChat,
    togglePinChat,
    beginRename,
    cancelRename,
    commitRowRename,
    requestStop,
    cancelStop,
    handleStopRun,
    handleArchiveFromRow,
    requestDelete,
    cancelDelete,
    handleInlineDelete,
    startChatFromPicker,
    startQuickChat,
    openCreateEmployee,
    togglePinEmployee,
    openArchivedList,
    fetchArchivedList,
  };
}
