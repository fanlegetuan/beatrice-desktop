/**
 * INPUT:  `SoloSessionItem`, active selection/rename/filter state, and task tags from `taskTagsStore`.
 * OUTPUT: Solo sidebar session row wrapped in `nsh/base` `<ContextMenu>` (`maxWidth: 260`, bottom-edge
 *         clamped, Escape focus return) sharing unified Pin/Rename/Tag(`<=7` dots + More)/Copy-link/Archive/Delete
 *         items with the `...` trigger button (`DIFF-020` / `D-56`).
 * POS:    Solo left-sidebar session list row (`src/features/solo/`).
 */
import { DraggedTaskLabel } from "./DraggedTaskLabel";
import { draggedTask, type DraggedTask } from "./taskDrag";
import { cleanup, Text, View, signal, type JSX, type Signal } from "nsh";
import { Button, ContextMenu, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { buildSessionDeepLink } from "../../components/chat/inlineChipsModel";
import { openSoloSessionInNewWindow } from "../../state/soloWindowStore";
import { AttentionDot } from "../../components/sidebar/AttentionDot";
import { computeLiveSessionLampSignals, sessionPreviewSnippet } from "../../state/sessionLampSignals";
import {
  movePinnedSession,
  reorderPinnedSessionStep,
  resolveSessionLamp,
} from "../../state/railPanelStore";
import { AppMenu, AppMenuItem, AppMenuSeparator, AppPopover, beatriceTooltip, showToast } from "../../components/ui";
import { currentLocale, tr } from "../../i18n";
import {
  activeSessionId,
  activeStreamingSessionIds,
  archiveSoloSession,
  renameSession,
  selectSoloSession,
  listedSessions,
  togglePinSession,
  type SidebarRowStyle,
  sessions,
} from "../../state/appStore";
import { soloAutomations, soloView } from "../../state/m3Store";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, withWallpaperGlass } from "../../theme/themeStore";
import type { SoloSessionItem } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { formatSidebarRelativeTime } from "./chatLayoutModel";
import { TaskTagDots, TaskTagEditorPanel, TaskTagMenuSection } from "./TaskTagComponents";
import { messageCount } from "../../state/messageStore";

export interface SoloSidebarSessionRowProps {
  sess: () => SoloSessionItem;
  indented: boolean;
  look: () => SidebarRowStyle;
  pinnedIdx?: () => number;
  visiblePinned: () => SoloSessionItem[];
  hoveredSessionId: () => string | null;
  setHoveredSessionId: (id: string | null) => void;
  onRequestDelete: (session: SoloSessionItem) => void;
  /** In place of its own buttons, which come with the pointer; they stay while `held` is set (a menu of theirs is open). */
  actions?: (held: Signal<boolean>) => JSX.Element;
}

/** Single Solo sidebar session row aligned 1:1 with upstream `SessionItem.tsx`. */
export function SoloSidebarSessionRow(props: SoloSidebarSessionRowProps) {
  const tokens = () => activeTheme().tokens;
  const sess = props.sess;
  const isSelected = () => soloView() === "chat" && activeSessionId() === sess().id;
  const menuOpen = signal(false);
  const ctxMenuOpen = signal(false);
  const tagEditorOpen = signal(false);
  const renaming = signal(false);
  const renameDraft = signal("");
  const archivePending = signal(false);
  const held = signal(false);
  let archiveResetTimer: ReturnType<typeof setTimeout> | null = null;
  let rowFocusRef: { focus?: () => void } | null = null;
  let openingEditorFromMenu = false;
  let openingRenameFromMenu = false;
  const isHovered = () =>
    props.hoveredSessionId() === sess().id ||
    menuOpen() ||
    ctxMenuOpen() ||
    tagEditorOpen() ||
    held() ||
    archivePending();
  const lamp = () => resolveSessionLamp(sess().id, computeLiveSessionLampSignals());
  const isBoundByAutomation = () =>
    soloAutomations().some((a) => a.enabled && a.boundSessionId === sess().id);

  function clearArchivePending(): void {
    archivePending.set(false);
    if (archiveResetTimer !== null) {
      clearTimeout(archiveResetTimer);
      archiveResetTimer = null;
    }
  }

  cleanup(() => {
    if (archiveResetTimer !== null) {
      clearTimeout(archiveResetTimer);
      archiveResetTimer = null;
    }
  });

  function triggerArchiveRowAction(): void {
    const nextArchived = !sess().archived;
    if (!nextArchived) {
      clearArchivePending();
      archiveSoloSession(sess().id, false);
      showToast({
        title: tr("toast.sessionRestored"),
        description: sess().title,
        tone: "info",
      });
      return;
    }
    if (!archivePending()) {
      archivePending.set(true);
      if (archiveResetTimer !== null) clearTimeout(archiveResetTimer);
      archiveResetTimer = setTimeout(() => {
        archiveResetTimer = null;
        archivePending.set(false);
      }, 4000);
      return;
    }
    clearArchivePending();
    archiveSoloSession(sess().id, true);
    showToast({
      title: tr("toast.sessionArchived"),
      description: sess().title,
      tone: "info",
    });
  }

  function restoreRowFocus(): void {
    setTimeout(() => {
      rowFocusRef?.focus?.();
    }, 0);
  }

  function closeAllMenus(): void {
    menuOpen.set(false);
    ctxMenuOpen.set(false);
  }

  function handleCopySessionLink(): void {
    const link = buildSessionDeepLink(sess().id);
    void copyTextToClipboard(link).then((res) => {
      showToast({
        title: res.ok ? tr("chat.messageActionBar.linkCopied") : tr("chat.messageActionBar.copyLinkFailed"),
        tone: res.ok ? "success" : "warning",
      });
    });
  }

  function renderSessionMenuItems() {
    const isDraft =
      Boolean(sess().ephemeralDraft) && messageCount(sess().id) === 0;
    const isArchived = Boolean(sess().archived);
    return (
      <View
        testID={`solo-session-menu-panel-${sess().id}`}
        style={{ width: "100%", maxWidth: 252, gap: 2 }}
      >
        <If when={!isArchived && !isDraft}>
          <AppMenuItem
            testID={`solo-row-menu-pin-${sess().id}`}
            icon="pin"
            label={sess().pinned ? tr("solo.menu.unpin") : tr("solo.menu.pin")}
            onSelect={() => {
              closeAllMenus();
              togglePinSession(sess().id);
            }}
          />
        </If>
        <AppMenuItem
          testID={`solo-row-menu-rename-${sess().id}`}
          icon="pencil"
          label={tr("solo.menu.rename")}
          onSelect={() => {
            openingRenameFromMenu = true;
            closeAllMenus();
            renameDraft.set(sess().title);
            renaming.set(true);
            openingRenameFromMenu = false;
          }}
        />
        <If when={!isDraft}>
          <AppMenuSeparator />
          <TaskTagMenuSection
            sessionId={sess().id}
            onOpenEditor={() => {
              openingEditorFromMenu = true;
              closeAllMenus();
              tagEditorOpen.set(true);
              openingEditorFromMenu = false;
            }}
          />
          <AppMenuSeparator />
        </If>
        <AppMenuItem
          testID={`solo-row-menu-copy-link-${sess().id}`}
          icon="link"
          label={tr("solo.menu.copyLink")}
          onSelect={() => {
            closeAllMenus();
            handleCopySessionLink();
          }}
        />
        <If when={!isDraft}>
          <AppMenuItem
            testID={`solo-row-menu-open-window-${sess().id}`}
            icon="external-link"
            label={tr("solo.menu.openInNewWindow")}
            onSelect={() => {
              closeAllMenus();
              if (!openSoloSessionInNewWindow(sess().id)) {
                void copyTextToClipboard(buildSessionDeepLink(sess().id)).then(() => {
                  showToast({ title: tr("solo.menu.openInNewWindowCopied"), tone: "info" });
                });
              }
            }}
          />
        </If>
        <If when={!isDraft}>
          <AppMenuSeparator />
          <AppMenuItem
            testID={`solo-row-menu-archive-${sess().id}`}
            icon={isArchived ? "refresh-cw" : "archive"}
            label={isArchived ? tr("solo.menu.restore") : tr("solo.menu.archive")}
            disabled={!isArchived && Boolean(activeStreamingSessionIds()[sess().id])}
            onSelect={() => {
              closeAllMenus();
              const nextArchived = !sess().archived;
              if (!archiveSoloSession(sess().id, nextArchived)) return;
              showToast({
                title: nextArchived ? tr("toast.sessionArchived") : tr("toast.sessionRestored"),
                description: sess().title,
                tone: "info",
              });
            }}
          />
        </If>
        <AppMenuItem
          testID={`solo-row-menu-delete-${sess().id}`}
          icon="trash-2"
          label={tr("solo.menu.delete")}
          destructive
          onSelect={() => {
            closeAllMenus();
            props.onRequestDelete(sess());
          }}
        />
      </View>
    );
  }

  function commitInlineRename(): void {
    const clean = renameDraft().trim();
    renaming.set(false);
    if (clean && clean !== sess().title) {
      renameSession(sess().id, clean);
    }
  }
  const pinnedCount = () => props.visiblePinned().length;
  const oneLine = () => props.look() === "text";
  const card = () => props.look() === "card";
  const waits = () => lamp().dotTone === "awaiting";
  const preview = () => (waits() ? tr("ccAgent.sidebar.card.awaitingQuestion") : ((card() && sess().summary) || sessionPreviewSnippet(sess().id) || ""));

  const itemHover = () => themeColor("sidebar-item-hover", tokens().sidebarItemHover);
  const activeBg = () => withWallpaperGlass(themeColor("sidebar-item-active", tokens().sidebarItemActive));
  const activeBorder = () => themeColor("sidebar-item-active-border", tokens().borderDefault);
  const activeFg = () => themeColor("sidebar-item-active-foreground", tokens().sidebarItemActiveFg);
  const listMuted = () => themeColor("sidebar-list-muted", tokens().textTertiary);
  const relTime = () => {
    const ts = sess().updatedAt;
    if (!ts) return "";
    const iso = typeof ts === "number" ? new Date(ts).toISOString() : String(ts);
    return formatSidebarRelativeTime(iso, Date.now(), currentLocale() === "en-US" ? "en" : "zh-CN");
  };

  const statusIcon = () => (
    <View
      style={{
        width: 15,
        height: 15,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
      }}
    >
      <Icon
        name={sess().archived ? "archive" : sess().engine === "codex" ? "codex-mark" : "claude-mark"}
        size={12}
        color={isSelected() ? activeFg() : listMuted()}
      />
      <If when={lamp().dotTone !== null}>
        <View style={{ position: "absolute", top: -1, right: -1 }}>
          <AttentionDot size={5} tone={lamp().dotTone ?? "done"} breathing />
        </View>
      </If>
    </View>
  );

  /** Where a pinned task would come, let go now. */
  const dropAt = signal<"above" | "below" | null>(null);
  const isOtherPinned = (value: unknown): boolean => props.pinnedIdx !== undefined && Boolean(draggedTask(value)?.pinned) && draggedTask(value)?.task !== sess().id;

  const rowNode = (
    <View
      testID={`solo-session-row-wrap-${sess().id}`}
      dragValue={renaming() ? null : ({ task: sess().id, title: sess().title, pinned: props.pinnedIdx !== undefined } satisfies DraggedTask)}
      dragPreview={<DraggedTaskLabel title={sess().title} />}
      canDrop={isOtherPinned}
      onDragOver={({ y, height }) => dropAt.set(y < height / 2 ? "above" : "below")}
      onDragLeave={() => dropAt.set(null)}
      onDrop={({ value, y, height }) => {
        dropAt.set(null);
        const dragged = draggedTask(value);
        if (dragged) movePinnedSession(dragged.task, sess().id, y >= height / 2, sessions().filter((session) => session.pinned && !session.archived));
      }}
      onMouseEnter={() => props.setHoveredSessionId(sess().id)}
      onMouseLeave={() => {
        if (props.hoveredSessionId() === sess().id) props.setHoveredSessionId(null);
        clearArchivePending();
      }}
      style={{
        position: "relative",
        flexDirection: "row",
        alignItems: "center",
        ...(oneLine() ? { height: 32 } : { paddingVertical: SPACE["2"] }),
        borderRadius: oneLine() ? RADIUS.full : card() ? RADIUS.xl : RADIUS.lg,
        paddingLeft: !oneLine() ? SPACE["2.5"] : props.indented ? SPACE["5"] : SPACE["3"],
        paddingRight: oneLine() ? SPACE["2"] : SPACE["2.5"],
        gap: SPACE["1.5"],
        backgroundColor: isSelected()
          ? activeBg()
          : isHovered()
            ? itemHover()
            : card()
              ? themeColor("surface-elevated", tokens().surfaceElevated)
              : "transparent",
        borderWidth: isSelected() || !oneLine() ? 1 : 0,
        borderColor: isSelected() ? activeBorder() : card() ? themeColor("sidebar-border", tokens().borderSubtle) : "transparent",
      }}
    >
      <If when={dropAt()}>
        {(at) => <View style={{ position: "absolute", left: 6, right: 6, height: 2, borderRadius: 1, ...(at() === "above" ? { top: -1 } : { bottom: -1 }), backgroundColor: themeColor("focus-ring", tokens().accentBg) }} />}
      </If>
      <Button
        ref={(el) => {
          rowFocusRef = el as { focus?: () => void } | null;
        }}
        testID={props.pinnedIdx ? `solo-pinned-${sess().id}` : `solo-session-${sess().id}`}
        accessibilityLabel={sess().title}
        onPress={() => {
          props.setHoveredSessionId(null);
          selectSoloSession(sess().id);
        }}
        style={{
          flex: 1,
          minWidth: 0,
          ...(oneLine() ? { height: 30 } : {}),
          alignItems: "stretch",
          justifyContent: "center",
        }}
      >
        <View
          style={{
            minWidth: 0,
            height: oneLine() ? 30 : card() ? 16 : 22,
            paddingRight: isHovered()
              ? archivePending()
                ? 88
                : !props.indented && pinnedCount() > 1 && props.pinnedIdx !== undefined
                  ? 76
                  : 48
              : 0,
            flexDirection: "row",
            alignItems: "center",
            gap: oneLine() ? SPACE["2.5"] : SPACE["1.5"],
          }}
        >
        {/* Upstream SessionItem.tsx:32: 15px fixed vendor icon slot with gap-2.5 (10px) */}
        <If when={!card()}>{statusIcon()}</If>
        <If when={Boolean(sess().worktreeBranch)}>
          <Icon name="git-branch" size={12} color={themeColor("perm-auto-selected-text", tokens().info)} />
        </If>
        <If
          when={renaming()}
          else={
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: oneLine() ? FONT.sm : card() ? FONT.xs : FONT["13"],
                fontWeight: isSelected() || !oneLine() ? WEIGHT.semibold : WEIGHT.normal,
                color: isSelected() ? activeFg() : themeColor("foreground", tokens().textPrimary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {sess().archived ? `[${tr("solo.archivedTag")}] ${sess().title}` : sess().title}
            </Text>
          }
        >
          <View
            style={{ flex: 1, minWidth: 0 }}
            onKeyDown={(ev) => {
              if (ev.key === "Escape") renaming.set(false);
            }}
          >
            <Input
              autoCorrect={false}
              testID={`solo-session-rename-input-${sess().id}`}
              value={renameDraft()}
              autoFocus
              onChange={({ value }) => renameDraft.set(value)}
              onSubmit={commitInlineRename}
              onBlur={commitInlineRename}
              style={{
                height: 24,
                paddingHorizontal: SPACE["1.5"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("chat-input-border-focus", tokens().accentBg),
                backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            />
          </View>
        </If>
        <TaskTagDots sessionId={sess().id} />
        <If when={isBoundByAutomation()}>
          <View
            testID={`solo-session-auto-badge-${sess().id}`}
            tooltip={beatriceTooltip(tr("auto.boundBadgeTip"))}
            style={{ flexShrink: 0, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="timer" size={11} color={isSelected() ? activeFg() : listMuted()} />
          </View>
        </If>
        <If when={!isHovered() && Boolean(activeStreamingSessionIds()[sess().id])}>
          <View testID={`solo-session-running-${sess().id}`} style={{ flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
            <Icon
              name="loader-circle"
              size={13}
              strokeWidth={2}
              color={isSelected() ? activeFg() : listMuted()}
            />
          </View>
        </If>
        <If when={!card() && !isHovered() && !activeStreamingSessionIds()[sess().id] && Boolean(relTime())}>
          <Text
            style={{
              flexShrink: 0,
              fontSize: FONT["11"],
              fontWeight: WEIGHT.normal,
              color: isSelected() ? activeFg() : listMuted(),
              opacity: isSelected() ? 0.72 : 1,
            }}
          >
            {relTime()}
          </Text>
        </If>
        </View>
        <If when={!oneLine()}>
          <Text
            testID={`solo-session-preview-${sess().id}`}
            style={{
              marginTop: SPACE["1"],
              height: card() ? 32 : 16,
              fontSize: FONT["11"],
              lineHeight: 16,
              fontWeight: waits() ? WEIGHT.medium : WEIGHT.normal,
              color: isSelected()
                ? activeFg()
                : waits()
                  ? themeColor("card-status-awaiting", tokens().info)
                  : themeColor("text-secondary", tokens().textSecondary),
              numberOfLines: card() ? 2 : 1,
              textOverflow: "ellipsis",
            }}
          >
            {preview()}
          </Text>
        </If>
        <If when={card()}>
          <View style={{ marginTop: 6, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            {statusIcon()}
            <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: isSelected() ? activeFg() : listMuted() }}>{relTime()}</Text>
          </View>
        </If>
      </Button>

      {/* Hover-only secondary row actions overlaid at right edge so resting labels use 100% width */}
      <View
        style={{
          position: "absolute",
          right: SPACE["1.5"],
          ...(oneLine() ? { top: 2, bottom: 2 } : { top: 6, height: 24 }),
          paddingLeft: SPACE["2"],
          borderRadius: RADIUS.full,
          backgroundColor: "transparent",
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
          opacity: isHovered() ? 1 : 0,
          pointerEvents: isHovered() ? "auto" : "none",
        }}
      >
        <If when={!props.indented && pinnedCount() > 1 && props.pinnedIdx !== undefined}>
          <If when={(props.pinnedIdx?.() ?? 0) > 0}>
            <Button
              testID={`solo-pinned-up-${sess().id}`}
              tooltip={beatriceTooltip(tr("sidebar.rail.moveUp"))}
              accessibilityLabel={tr("sidebar.rail.moveUp")}
              onPress={() =>
                reorderPinnedSessionStep(
                  props.visiblePinned(),
                  sess().id,
                  "up",
                  listedSessions().filter((s) => s.pinned && !s.archived),
                )
              }
              hoverStyle={{ backgroundColor: itemHover() }}
              style={{
                width: 18,
                height: 18,
                borderRadius: RADIUS.full,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="arrow-up" size={11} color={listMuted()} />
            </Button>
          </If>
          <If when={(props.pinnedIdx?.() ?? 0) < pinnedCount() - 1}>
            <Button
              testID={`solo-pinned-down-${sess().id}`}
              tooltip={beatriceTooltip(tr("sidebar.rail.moveDown"))}
              accessibilityLabel={tr("sidebar.rail.moveDown")}
              onPress={() =>
                reorderPinnedSessionStep(
                  props.visiblePinned(),
                  sess().id,
                  "down",
                  listedSessions().filter((s) => s.pinned && !s.archived),
                )
              }
              hoverStyle={{ backgroundColor: itemHover() }}
              style={{
                width: 18,
                height: 18,
                borderRadius: RADIUS.full,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="arrow-down" size={11} color={listMuted()} />
            </Button>
          </If>
        </If>

        <If when={!props.actions} else={props.actions?.(held)}>
        {/* Upstream SessionItem.tsx:795-837 (#43/#47): hover reveals ⋮ + Archive (with 2-step confirm); Pin lives in the ⋮ / right-click menu. */}
        <AppMenu
          testID={`solo-session-row-menu-${sess().id}`}
          open={menuOpen()}
          onOpenChange={({ open }) => {
            menuOpen.set(open);
            if (open) {
              ctxMenuOpen.set(false);
              tagEditorOpen.set(false);
              clearArchivePending();
            }
          }}
          placement="bottom"
          align="end"
          popupStyle={{ minWidth: 184, maxWidth: 260 }}
          trigger={
            <Button
              testID={`solo-session-more-${sess().id}`}
              accessibilityLabel={tr("tooltip.sessionActions")}
              tooltip={beatriceTooltip(tr("tooltip.sessionActions"))}
              hoverStyle={{ backgroundColor: itemHover() }}
              style={{
                width: 20,
                height: 20,
                borderRadius: RADIUS.full,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="more-vertical" size={13} color={listMuted()} />
            </Button>
          }
        >
          {renderSessionMenuItems()}
        </AppMenu>

        <If when={!(Boolean(sess().ephemeralDraft) && messageCount(sess().id) === 0)}>
          <If
            when={archivePending()}
            else={
              <Button
                testID={`solo-archive-${sess().id}`}
                tooltip={beatriceTooltip(tr("tooltip.archiveSession"))}
                onPress={triggerArchiveRowAction}
                hoverStyle={{ backgroundColor: itemHover() }}
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: RADIUS.full,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name={sess().archived ? "refresh-cw" : "archive"} size={13} color={listMuted()} />
              </Button>
            }
          >
            <Button
              testID={`solo-archive-confirm-${sess().id}`}
              onPress={triggerArchiveRowAction}
              hoverStyle={{ opacity: 0.9 }}
              style={{
                height: 20,
                paddingHorizontal: 6,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("error-fg", tokens().destructive),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: FONT["10"],
                  fontWeight: WEIGHT.medium,
                  color: "#ffffff",
                }}
              >
                {tr("solo.archiveConfirm")}
              </Text>
            </Button>
          </If>
        </If>

        <If when={Boolean(sess().archived)}>
          <Button
            testID={`solo-delete-${sess().id}`}
            tooltip={beatriceTooltip(tr("tooltip.deleteSession"))}
            onPress={() => props.onRequestDelete(sess())}
            hoverStyle={{ backgroundColor: itemHover() }}
            style={{
              width: 20,
              height: 20,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="trash-2" size={12} color={themeColor("error-fg", tokens().destructive)} />
          </Button>
        </If>
        </If>

        <AppPopover
          testID={`solo-session-tag-editor-${sess().id}`}
          open={tagEditorOpen()}
          onOpenChange={({ open }) => {
            const wasOpen = tagEditorOpen();
            tagEditorOpen.set(open);
            if (wasOpen && !open) {
              restoreRowFocus();
            }
          }}
          placement="right"
          align="start"
          offset={6}
          popupStyle={{ width: 260, maxWidth: 260, padding: 8 }}
          trigger={
            <View
              style={{ width: 0, height: 0, pointerEvents: "none" }}
            />
          }
        >
          <TaskTagEditorPanel
            sessionId={sess().id}
            onDone={() => {
              tagEditorOpen.set(false);
              restoreRowFocus();
            }}
          />
        </AppPopover>
      </View>
    </View>
  );

  return (
    <ContextMenu
      testID={`solo-session-ctx-menu-${sess().id}`}
      open={ctxMenuOpen()}
      onOpenChange={({ open }) => {
        const wasOpen = ctxMenuOpen();
        ctxMenuOpen.set(open);
        if (open) {
          menuOpen.set(false);
          tagEditorOpen.set(false);
        } else if (wasOpen && !openingEditorFromMenu && !openingRenameFromMenu) {
          restoreRowFocus();
        }
      }}
      offset={2}
      margin={8}
      popupStyle={{
        minWidth: 184,
        maxWidth: 260,
        padding: 4,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: tokens().borderDefault,
        backgroundColor: tokens().surfaceElevated,
        gap: 2,
        boxShadow: themeShadow("menu"),
      }}
      trigger={rowNode}
    >
      {renderSessionMenuItems()}
    </ContextMenu>
  );
}
