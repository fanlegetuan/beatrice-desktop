/**
 * OS Native Notifications & App Badge controller (`M7 Batch 2`).
 *
 * Upstream sources of truth:
 *   - `client/apps/desktop/src/main/notificationService.ts`
 *   - `client/apps/desktop/src/main/sessionNotificationCopy.ts`
 *   - `.nsh/types/nsh/index.d.ts` (`Notifications`)
 *
 * AWB policy:
 *   - Dispatches OS native notifications for Solo session events (`done`, `error`, `needs-reply`)
 *     and newly arrived Team Inbox items, strictly gated by `chibiNotifyMode` (`always` | `unfocused` | `off`),
 *     active-item viewing suppression, per-session mute, and 1,000-entry FIFO deduplication.
 *   - Clears all OS notifications and resets badge on sign-out / account switch.
 *   - Strictly omits Feishu / WeCom / Slack IM bot and mobile device-link push channels (AWB red lines).
 */
import { MAIN_WINDOW, frontWindow } from "./frontWindow";
import { hostOf, panesOf, stateWindow } from "./windowState";
import { isTaskOpen } from "./openTask";
import { markSessionUnreadDone } from "./railPanelStore";
import { issueWindows } from "./issueWindowStore";
import {
  Notifications,
  signal,
  type NotificationPermission,
  type NotificationPress,
  type ShowNotificationOptions,
} from "nsh";
import { Window, isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import {
  dismissChibiCompletionToast,
  showChibiCompletionToast,
  type ChibiToastSource,
} from "./chibiToastStore";
import {
  chibiNotifyMode,
  type ChibiNotifyMode,
} from "./settingsGeneralModel";
import { tr } from "../i18n";
import {
  activeIssueId,
  activeSessionId,
  activeSpaceId,
  activeTeamNav,
  appMode,
  registerAccountResetHook,
  rightSidebarOpen,
  rightSidebarTab,
  sessions,
  workspaces,
} from "./app/coreSignals";
import { formatInboxDetailLabel } from "./inboxModel";
import { reportSilentError } from "./diagnosticsStore";
import { spaceNotificationPrefs } from "./teamP1Store";
import type { AgentEvent } from "../agent/types";
import type { TeamInboxEntry } from "../transport/types";
import { restoreMainWindowFromTray } from "./trayBridge";

export type SessionNotifyEventKind = "done" | "error" | "needs-reply";

/** Upstream `notificationService.ts:157, 219`: bounded 1,000-entry FIFO dedupe caches. */
export const SHOWN_SESSION_EVENTS_MAX = 1_000;
export const SHOWN_TEAM_ITEMS_MAX = 1_000;

export interface NotificationsHostBridge {
  permission(): Promise<NotificationPermission>;
  requestPermission(): Promise<NotificationPermission>;
  show(options: ShowNotificationOptions): Promise<boolean>;
  close(id: string): Promise<void>;
  closeAll(): Promise<void>;
  setBadge(count: number): Promise<void>;
  onPress(listener: (press: NotificationPress) => void): () => void;
  isAppFocused(): boolean;
}

function createNativeNotificationsBridge(): NotificationsHostBridge {
  return {
    permission: () => Notifications.permission(),
    requestPermission: () => Notifications.requestPermission(),
    show: (opts) => Notifications.show(opts),
    close: (id) => Notifications.close(id),
    closeAll: () => Notifications.closeAll(),
    setBadge: (count) => Notifications.setBadge(count),
    onPress: (listener) => Notifications.on("press", listener),
    isAppFocused: () => {
      if (!isDesktopWindowAvailable) return true;
      try {
        // A task or an issue in a window of its own is the app too.
        return [MAIN_WINDOW, frontWindow()].some((id) => {
          const st = Window.get(id)?.state();
          return Boolean(st?.visible && !st.minimized && st.focused);
        });
      } catch {
        // Headless or web targets have no native Window.state() API; assume unfocused.
        return false;
      }
    },
  };
}

let hostBridge: NotificationsHostBridge = createNativeNotificationsBridge();
let activeNotificationNavigator: ((target: NotificationDeepLinkTarget) => void) | null = null;
let notifyGeneration = 0;
let lastBadgeCount: number | null = null;
const shownSessionEvents = new Set<string>();
const shownTeamItems = new Set<string>();
const seededInboxSpaces = new Set<string>();

export const notificationPermissionState = signal<NotificationPermission>("default");
export const pendingNotificationDeepLink = signal<NotificationDeepLinkTarget | null>(null);

export function setNotificationsHostBridgeForTesting(bridge: NotificationsHostBridge | null): void {
  hostBridge = bridge ?? createNativeNotificationsBridge();
}

export function resetNotificationsControllerForTesting(): void {
  notifyGeneration += 1;
  lastBadgeCount = null;
  shownSessionEvents.clear();
  shownTeamItems.clear();
  seededInboxSpaces.clear();
  activeNotificationNavigator = null;
  dismissChibiCompletionToast();
  notificationPermissionState.set("default");
  pendingNotificationDeepLink.set(null);
}

function recordBounded(cache: Set<string>, key: string, max: number): boolean {
  if (cache.has(key)) return false;
  cache.add(key);
  if (cache.size > max) {
    const oldest = cache.values().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return true;
}

/**
 * Records initial or space-switch inbox items as already seen so cold-start loads,
 * space switches, and SSE reconnects never burst old unread items as new OS toasts.
 */
export function seedSeenTeamInboxItems(spaceId: string, items: readonly TeamInboxEntry[]): void {
  if (!spaceId) return;
  seededInboxSpaces.add(`${notifyGeneration}:${spaceId}`);
  for (const item of items) {
    recordBounded(shownTeamItems, `${notifyGeneration}:${item.id}`, SHOWN_TEAM_ITEMS_MAX);
  }
}

export type NotificationDeepLinkTarget =
  | { kind: "solo"; sessionId: string; eventKind: SessionNotifyEventKind }
  | { kind: "team-inbox"; spaceId: string; issueId: string; itemId: string }
  | { kind: "team-chat"; spaceId: string; chatId: string }
  | { kind: "test" };

export function encodeNotificationTarget(target: NotificationDeepLinkTarget): string {
  if (target.kind === "solo") {
    return `solo:${encodeURIComponent(target.sessionId)}:${target.eventKind}`;
  }
  if (target.kind === "team-inbox") {
    return `team-inbox:${encodeURIComponent(target.spaceId)}:${encodeURIComponent(target.issueId)}:${encodeURIComponent(target.itemId)}`;
  }
  if (target.kind === "team-chat") {
    return `team-chat:${encodeURIComponent(target.spaceId)}:${encodeURIComponent(target.chatId)}`;
  }
  return "test:settings";
}

export function decodeNotificationTarget(rawId: string): NotificationDeepLinkTarget | null {
  if (!rawId) return null;
  if (rawId === "test:settings") return { kind: "test" };
  const parts = rawId.split(":");
  try {
    if (parts[0] === "solo" && parts.length === 3) {
      const sessionId = decodeURIComponent(parts[1]).trim();
      const eventKind = parts[2] as SessionNotifyEventKind;
      if (!sessionId) return null;
      if (eventKind !== "done" && eventKind !== "error" && eventKind !== "needs-reply") return null;
      return { kind: "solo", sessionId, eventKind };
    }
    if (parts[0] === "team-inbox" && parts.length === 4) {
      const spaceId = decodeURIComponent(parts[1]).trim();
      const issueId = decodeURIComponent(parts[2]).trim();
      const itemId = decodeURIComponent(parts[3]).trim();
      if (!spaceId || !itemId) return null;
      return {
        kind: "team-inbox",
        spaceId,
        issueId,
        itemId,
      };
    }
    if (parts[0] === "team-chat" && parts.length === 3) {
      const spaceId = decodeURIComponent(parts[1]).trim();
      const chatId = decodeURIComponent(parts[2]).trim();
      if (!spaceId || !chatId) return null;
      return {
        kind: "team-chat",
        spaceId,
        chatId,
      };
    }
  } catch {
    // Ignore malformed or foreign OS notification payload.
    return null;
  }
  return null;
}

/**
 * Upstream `notificationService.ts:180-181, 242-243` + `chibiHints.always`:
 * - `"off"` never dispatches.
 * - While focused and looking at the exact same target, suppress so active reading isn't interrupted.
 * - `"unfocused"` only dispatches when the app is NOT in the foreground.
 */
export function shouldDispatchOsNotification(
  mode: ChibiNotifyMode,
  appFocused: boolean,
  viewingSameTarget: boolean,
): boolean {
  if (mode === "off") return false;
  if (appFocused && viewingSameTarget) return false;
  if (mode === "unfocused" && appFocused) return false;
  return true;
}

/**
 * Upstream `notificationService.ts:180-181, 242-243` + `useSessionRunningStatus.ts:85`:
 * - Solo turn-completion corner Chibi toast shows in `"always"` even while viewing that session,
 *   and suppresses in `"unfocused"` while focused or `"off"`.
 * - Team Inbox passes `suppressViewingSame: true` so the currently open issue never re-pops.
 */
export function shouldShowChibiToast(
  mode: ChibiNotifyMode,
  appFocused: boolean,
  opts?: { suppressViewingSame?: boolean; viewingSameTarget?: boolean },
): boolean {
  if (mode === "off") return false;
  if (mode === "unfocused" && appFocused) return false;
  if (opts?.suppressViewingSame && appFocused && opts.viewingSameTarget) return false;
  return true;
}

/** Upstream `notificationService.ts:200-204`: folder icon for named projects, `[个] 个人` for personal/default chat. */
export function resolveSoloNotificationSource(projectName: string | null | undefined): ChibiToastSource {
  const clean = projectName?.trim() ?? "";
  if (clean && clean.toLowerCase() !== "default") {
    return { label: clean, icon: { kind: "folder" } };
  }
  const soloLabel = tr("settings.notifications.sessionEvent.soloSource");
  return { label: soloLabel, icon: { kind: "text", text: Array.from(soloLabel)[0] ?? "" } };
}

export function getSoloSessionNotificationBody(kind: SessionNotifyEventKind): string {
  if (kind === "done") return tr("settings.notifications.sessionEvent.done");
  if (kind === "error") return tr("settings.notifications.sessionEvent.error");
  return tr("settings.notifications.sessionEvent.needsReply");
}

export async function refreshNotificationPermission(): Promise<NotificationPermission> {
  try {
    const perm = await hostBridge.permission();
    notificationPermissionState.set(perm);
    return perm;
  } catch {
    notificationPermissionState.set("unavailable");
    return "unavailable";
  }
}

export async function requestNotificationPermissionAction(): Promise<NotificationPermission> {
  try {
    const current = await hostBridge.permission();
    if (current === "granted" || current === "denied" || current === "unavailable") {
      notificationPermissionState.set(current);
      return current;
    }
    const granted = await hostBridge.requestPermission();
    notificationPermissionState.set(granted);
    return granted;
  } catch {
    notificationPermissionState.set("unavailable");
    return "unavailable";
  }
}

export async function sendTestNotificationAction(): Promise<boolean> {
  if (chibiNotifyMode() !== "off") {
    showChibiCompletionToast({
      source: resolveSoloNotificationSource(null),
      title: tr("app.title"),
      body: tr("settings.notifications.permission.testBody"),
      kind: "done",
    });
  }
  const perm = await requestNotificationPermissionAction();
  if (perm !== "granted") return false;
  try {
    return await hostBridge.show({
      id: encodeNotificationTarget({ kind: "test" }),
      title: tr("app.title"),
      body: tr("settings.notifications.permission.testBody"),
    });
  } catch (err) {
    reportSilentError("notifications.test", err);
    return false;
  }
}

/** A side chat is read beside its task. (`sideChatStore` cannot be imported here: it would close a circle.) */
function isSideChatInView(sessionId: string): boolean {
  const host = sessions().find((s) => s.id === sessionId)?.sideChat?.hostSessionId;
  const tab = rightSidebarTab();
  return Boolean(host) && host === activeSessionId() && rightSidebarOpen() && (tab === "sidechat" || tab === `sidechat:${sessionId}`);
}

/** Also beside the task in use, or as a side chat. */
function isTaskInView(sessionId: string): boolean {
  const window = frontWindow();
  if (hostOf(stateWindow()) !== window || appMode() !== "solo") return false;
  return activeSessionId() === sessionId || panesOf(window).some((pane) => activeSessionId.of(pane)() === sessionId) || isSideChatInView(sessionId);
}

export async function notifySoloSessionEvent(input: {
  sessionId: string;
  title?: string | null;
  kind: SessionNotifyEventKind;
  projectName?: string | null;
  eventId?: string;
  muted?: boolean;
  /** Optional override for tests. */
  viewingSameTarget?: boolean;
}): Promise<boolean> {
  if (input.muted) return false;
  const focused = hostBridge.isAppFocused();
  const viewingSame =
    input.viewingSameTarget !== undefined
      ? input.viewingSameTarget
      : // In the window that is in front, unless that is one of an issue.
        isTaskInView(input.sessionId);
  const mode = chibiNotifyMode();
  const canShowChibi = shouldShowChibiToast(mode, focused);
  const canShowOs = shouldDispatchOsNotification(mode, focused, viewingSame);
  if (!canShowChibi && !canShowOs) {
    return false;
  }
  if (input.eventId) {
    const dedupeKey = JSON.stringify([notifyGeneration, input.sessionId, input.kind, input.eventId]);
    if (!recordBounded(shownSessionEvents, dedupeKey, SHOWN_SESSION_EVENTS_MAX)) {
      return false;
    }
  }

  const source = resolveSoloNotificationSource(input.projectName);
  const safeTitle =
    input.title?.trim() || input.sessionId.slice(0, 8) || tr("settings.notifications.sessionEvent.untitled");
  const body = getSoloSessionNotificationBody(input.kind);
  const target: NotificationDeepLinkTarget = {
    kind: "solo",
    sessionId: input.sessionId,
    eventKind: input.kind,
  };
  const id = encodeNotificationTarget(target);

  if (canShowChibi) {
    showChibiCompletionToast({
      source,
      title: safeTitle,
      body,
      kind: input.kind,
      onActivate: () => {
        restoreMainWindowFromTray();
        activeNotificationNavigator?.(target);
      },
    });
  }

  if (!canShowOs) {
    return canShowChibi;
  }

  try {
    const osShown = await hostBridge.show({
      id,
      title: `${source.label} · ${safeTitle}`,
      body,
    });
    return osShown || canShowChibi;
  } catch (err) {
    reportSilentError("notifications.soloShow", err);
    return canShowChibi;
  }
}

/** Single-call dispatcher invoked from `soloTurnActions.ts` on terminal/approval events. */
export function dispatchSoloTurnNotification(sessionId: string, ev: AgentEvent): void {
  let kind: SessionNotifyEventKind | null = null;
  let eventId: string | undefined;
  if (ev.type === "approval_request") {
    kind = "needs-reply";
    eventId = ev.requestId;
  } else if (ev.type === "turn_complete") {
    kind = "done";
  } else if (ev.type === "error" || ev.type === "quota_exceeded") {
    kind = "error";
  }
  if (!kind) return;

  // Its lamp in the sidebar, until it is opened.
  if (kind === "done" && !(appMode() === "solo" && isTaskOpen(sessionId))) markSessionUnreadDone(sessionId);

  const sess = sessions().find((s) => s.id === sessionId);
  const ws = sess ? workspaces().find((w) => w.id === sess.workspaceId) : null;
  void notifySoloSessionEvent({
    sessionId,
    title: sess?.title,
    kind,
    projectName: ws?.name ?? null,
    eventId,
    muted: Boolean(sess?.notificationsMuted),
  });
}

/**
 * Diffs newly arrived unread Team Inbox items and dispatches OS notifications with:
 * - baseline seeding guard (first observation of a space seeds seen IDs without bursting old unreads)
 * - active space `system_notifications === "muted"` suppression
 * - viewing-same-issue suppression across `inbox`, `issues`, and `my-issues`
 * - 1,000-entry FIFO deduplication across SSE reconnect replays.
 */
export async function notifyTeamInboxItems(params: {
  spaceId: string;
  spaceName: string;
  prevItems: readonly TeamInboxEntry[];
  nextItems: readonly TeamInboxEntry[];
  spaceMuted?: boolean;
}): Promise<number> {
  const gen = notifyGeneration;
  const spaceSeedKey = `${gen}:${params.spaceId}`;
  if (!seededInboxSpaces.has(spaceSeedKey)) {
    seedSeenTeamInboxItems(params.spaceId, params.nextItems);
    return 0;
  }

  const effectiveMuted =
    params.spaceMuted !== undefined
      ? params.spaceMuted
      : spaceNotificationPrefs().system_notifications === "muted";

  const prevIds = new Set(params.prevItems.map((it) => it.id));
  const focused = hostBridge.isAppFocused();
  let shownCount = 0;

  for (const item of params.nextItems) {
    if (gen !== notifyGeneration) break;
    if (!item.unread || prevIds.has(item.id)) continue;
    const dedupeKey = `${gen}:${item.id}`;
    if (!recordBounded(shownTeamItems, dedupeKey, SHOWN_TEAM_ITEMS_MAX)) continue;
    if (effectiveMuted) continue;

    const nav = activeTeamNav();
    const viewingIssuePane = nav === "inbox" || nav === "issues" || nav === "my-issues";
    const viewingSame =
      activeSpaceId() === params.spaceId &&
      Boolean(item.issue_id) &&
      (frontWindow() === MAIN_WINDOW ? appMode() === "team" && viewingIssuePane && activeIssueId() === item.issue_id : issueWindows().some((window) => window.id === frontWindow() && window.issueId === item.issue_id));
    const mode = chibiNotifyMode();
    const canShowChibi = shouldShowChibiToast(mode, focused, {
      suppressViewingSame: true,
      viewingSameTarget: viewingSame,
    });
    const canShowOs = shouldDispatchOsNotification(mode, focused, viewingSame);
    if (!canShowChibi && !canShowOs) continue;

    if (item.type === "status_changed" && String(item.details?.to ?? "").trim() === "in_progress") {
      continue;
    }

    const target: NotificationDeepLinkTarget = {
      kind: "team-inbox",
      spaceId: params.spaceId,
      issueId: item.issue_id ?? "",
      itemId: item.id,
    };
    const id = encodeNotificationTarget(target);
    const sourcePrefix = params.spaceName.trim() || tr("app.title");
    const detail = formatInboxDetailLabel(item).trim();
    const body = detail || item.summary?.trim() || getSoloSessionNotificationBody("needs-reply");
    const toastKind: SessionNotifyEventKind = item.failed || item.type === "task_failed" || item.type === "quick_create_failed"
      ? "error"
      : item.type === "task_completed" || item.type === "agent_completed" || item.type === "goal_achieved"
        ? "done"
        : "needs-reply";

    if (canShowChibi) {
      showChibiCompletionToast({
        source: {
          label: sourcePrefix,
          icon: { kind: "text", text: Array.from(sourcePrefix)[0] ?? "" },
        },
        title: item.title,
        body,
        kind: toastKind,
        onActivate: () => {
          restoreMainWindowFromTray();
          activeNotificationNavigator?.(target);
        },
      });
    }

    if (!canShowOs) {
      shownCount += 1;
      continue;
    }

    try {
      const ok = await hostBridge.show({
        id,
        title: `${sourcePrefix} · ${item.title}`,
        body,
      });
      if (gen !== notifyGeneration) break;
      if (ok || canShowChibi) shownCount += 1;
    } catch (err) {
      reportSilentError("notifications.teamShow", err);
      if (canShowChibi) shownCount += 1;
    }
  }
  return shownCount;
}

export async function syncAppNotificationBadge(unreadCount: number): Promise<void> {
  const clamped = Math.max(0, Math.floor(Number.isFinite(unreadCount) ? unreadCount : 0));
  if (lastBadgeCount === clamped) return;
  lastBadgeCount = clamped;
  try {
    await hostBridge.setBadge(clamped);
  } catch {
    // Badge unsupported on current platform or permission not yet granted.
  }
}

/**
 * Per `.nsh/types/nsh/index.d.ts:418`: clear all OS notifications and badge on sign-out /
 * account switch so previous account notifications do not linger on the device.
 */
export function clearNotificationsOnSignOut(): void {
  notifyGeneration += 1;
  shownSessionEvents.clear();
  shownTeamItems.clear();
  seededInboxSpaces.clear();
  dismissChibiCompletionToast();
  pendingNotificationDeepLink.set(null);
  lastBadgeCount = 0;
  void (async () => {
    try {
      await hostBridge.setBadge(0);
    } catch {
      // Platform may not support badge counts.
    }
    try {
      await hostBridge.closeAll();
    } catch {
      // Platform may not support notifications.
    }
  })();
}

registerAccountResetHook(clearNotificationsOnSignOut);

/**
 * Registers the OS notification `press` listener so clicking a notification brings the app
 * to the foreground (including restoring from the system tray) and navigates to the target.
 */
export function attachNotificationPressListener(
  onNavigate: (target: NotificationDeepLinkTarget) => void,
): () => void {
  activeNotificationNavigator = onNavigate;
  void refreshNotificationPermission();
  let unsubHost = () => {};
  try {
    unsubHost = hostBridge.onPress(({ id }) => {
      restoreMainWindowFromTray();
      const target = decodeNotificationTarget(id);
      if (target && target.kind !== "test") {
        onNavigate(target);
      }
    });
  } catch {
    // Host notification bridge unavailable
  }
  return () => {
    if (activeNotificationNavigator === onNavigate) {
      activeNotificationNavigator = null;
    }
    unsubHost();
  };
}
