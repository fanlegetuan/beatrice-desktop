/**
 * [INPUT]:  A reactive `TeamChatSession` getter and `ChatThreadListController`.
 * [OUTPUT]: `ChatThreadListRow` — one chat thread row with status dot/time, hover & context menus,
 *           inline rename input, and inline stop/delete confirmation bars.
 * [POS]:    `src/features/team/`, row component for `ChatThreadListPane.tsx`.
 */
import { Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppContextMenu, AppMenu, AppMenuItem, AppMenuSeparator } from "../../components/ui";
import { currentLocale, tr } from "../../i18n";
import { spaceEmployees } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamChatSession } from "../../transport/types";
import type { ChatThreadListController } from "./chatThreadListController";
import { formatChatListTime, toChatPreview } from "./employeesChatModel";
import { TeamAvatarBadge } from "./TeamNavBits";

function InlineConfirmRow(props: {
  testID: string;
  confirmTestID: string;
  title: string;
  cancelLabel: string;
  confirmLabel: string;
  disabled?: () => boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID={props.testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE["2"],
        paddingTop: SPACE["0.5"],
      }}
    >
      <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive), flex: 1 }}>
        {props.title}
      </Text>
      <Button disabled={props.disabled?.()} onPress={props.onCancel} style={{ paddingHorizontal: SPACE["1"] }}>
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {props.cancelLabel}
        </Text>
      </Button>
      <Button
        testID={props.confirmTestID}
        disabled={props.disabled?.()}
        onPress={props.onConfirm}
        style={{ paddingHorizontal: SPACE["1"] }}
      >
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("error-fg", tokens().destructive) }}>
          {props.confirmLabel}
        </Text>
      </Button>
    </View>
  );
}

export function ChatThreadListRow(props: {
  chat: () => TeamChatSession;
  controller: ChatThreadListController;
}) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  const chat = props.chat;

  const archived = () => chat().status === "archived" || Boolean(chat().archived);
  const active = () => ctrl.activeChatId() === chat().id;
  const unread = () => !archived() && (Boolean(chat().has_unread) || chat().unread_count > 0) && !active();
  const typing = () => ctrl.runningMap().has(chat().id);
  const waiting = () => ctrl.awaitingSet().has(chat().id);
  const failed = () => Boolean(chat().last_message?.failure_reason);
  const stopping = () => typing() && ctrl.confirmStopChatId() === chat().id;
  const deleteAsk = () => ctrl.confirmDeleteChatId() === chat().id;
  const rowMenuOpen = signal(false);
  const hovered = signal(false);

  const previewText = () => {
    const last = chat().last_message;
    if (!last) return tr("team.chat.list.noMessages");
    const prefix = last.role === "user" ? tr("team.chat.list.you") : "";
    return `${prefix}${toChatPreview(last.content) || tr("team.chat.list.noMessages")}`;
  };

  const emp = () => spaceEmployees().find((e) => e.id === chat().employee_id);
  const empName = () => emp()?.display_name || emp()?.name || chat().employee_name || "E";
  const rowTimeIso = () => chat().last_message?.created_at || chat().updated_at;

  function renderChatMenuItems(prefix: string, close: () => void) {
    return (
      <>
        <If when={!archived()}>
          <AppMenuItem
            testID={`${prefix}-pin-${chat().id}`}
            label={chat().pinned ? tr("team.chat.menu.unpin") : tr("team.chat.menu.pin")}
            onSelect={() => {
              close();
              ctrl.togglePinChat(chat().id);
            }}
          />
        </If>
        <AppMenuItem
          testID={`${prefix}-rename-${chat().id}`}
          label={tr("team.chat.menu.rename")}
          onSelect={() => {
            close();
            ctrl.beginRename(chat());
          }}
        />
        <AppMenuSeparator />
        <AppMenuItem
          testID={`${prefix}-archive-${chat().id}`}
          label={archived() ? tr("team.chat.menu.unarchive") : tr("team.chat.menu.archive")}
          onSelect={() => {
            close();
            void ctrl.handleArchiveFromRow(chat());
          }}
        />
        <AppMenuItem
          testID={`${prefix}-del-${chat().id}`}
          label={tr("team.chat.menu.delete")}
          destructive
          onSelect={() => {
            close();
            ctrl.requestDelete(chat().id);
          }}
        />
      </>
    );
  }

  const rowEl = (
    <View
      testID={`team-chat-row-wrap-${chat().id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      style={{
        position: "relative",
        minHeight: 56,
        borderRadius: RADIUS.md,
        borderWidth: 1,
        borderColor: active() ? themeColor("border-default", tokens().borderDefault) : "transparent",
        backgroundColor: active()
          ? themeColor("surface-chip", tokens().surfaceChip)
          : hovered() || rowMenuOpen()
            ? themeColor("surface-hover", tokens().surfaceHover)
            : "transparent",
        paddingHorizontal: SPACE["2"],
        paddingVertical: SPACE["2"],
        justifyContent: "center",
        gap: SPACE["1"],
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
        <Button
          testID={`team-chat-thread-${chat().id}`}
          onPress={() => ctrl.selectChat(chat())}
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}
        >
          <View style={{ opacity: archived() ? 0.55 : 1, flexShrink: 0 }}>
            <TeamAvatarBadge name={empName()} avatar={emp()?.avatar} kind="employee" size="lg" />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["1"] }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], flex: 1, minWidth: 0 }}>
                <If when={Boolean(chat().pinned) && !archived()}>
                  <Icon name="pin" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </If>
                <If when={Boolean(chat().issue_id)}>
                  <Icon name="list-todo" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </If>
                <Text
                  style={{
                    flexShrink: 1,
                    minWidth: 0,
                    fontSize: FONT.sm,
                    fontWeight: unread() || active() ? WEIGHT.semibold : WEIGHT.medium,
                    color: themeColor("text-primary", tokens().textPrimary),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {chat().title || tr("team.chat.untitled")}
                </Text>
              </View>

              {/* Right indicator: hidden while hover menu is shown */}
              <If when={!hovered() && !rowMenuOpen()}>
                <If
                  when={waiting() || failed() || unread()}
                  else={
                    <Text
                      testID={`team-chat-list-time-${chat().id}`}
                      style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}
                    >
                      {formatChatListTime(rowTimeIso(), currentLocale())}
                    </Text>
                  }
                >
                  <View
                    testID={`team-chat-dot-${chat().id}`}
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: RADIUS.full,
                      flexShrink: 0,
                      backgroundColor: waiting()
                        ? themeColor("card-status-awaiting", tokens().warning)
                        : failed()
                          ? themeColor("card-status-error", tokens().destructive)
                          : themeColor("card-status-done", tokens().success),
                    }}
                  />
                </If>
              </If>
            </View>

            {/* Second line: inline ConfirmRow OR Replying… OR last message preview */}
            <If when={!stopping() && !deleteAsk()}>
              <Text
                testID={`team-chat-list-preview-${chat().id}`}
                style={{
                  fontSize: FONT.xs,
                  color: unread()
                    ? themeColor("text-primary", tokens().textPrimary)
                    : themeColor("text-secondary", tokens().textSecondary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {typing() && !waiting() ? tr("team.chat.list.typing") : previewText()}
              </Text>
            </If>
          </View>
        </Button>

        {/* Upstream ChatThreadList.tsx:532-559: hover shows Stop (when running) + "···" ChatActionsMenu */}
        <If when={!stopping() && !deleteAsk() && (hovered() || rowMenuOpen())}>
          <View
            style={{
              position: "absolute",
              right: 4,
              top: 6,
              flexDirection: "row",
              gap: SPACE["0.5"],
              alignItems: "center",
            }}
          >
            <If when={typing()}>
              <Button
                testID={`team-chat-row-stop-${chat().id}`}
                accessibilityLabel={tr("team.chat.input.stop")}
                onPress={() => ctrl.requestStop(chat().id)}
                hoverStyle={{ backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                style={{ width: 24, height: 24, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="square" size={11} color={themeColor("text-secondary", tokens().textSecondary)} />
              </Button>
            </If>
            <AppMenu
              testID={`team-chat-row-menu-${chat().id}`}
              open={rowMenuOpen()}
              onOpenChange={({ open }) => rowMenuOpen.set(open)}
              trigger={
                <Button
                  testID={`team-chat-row-menu-btn-${chat().id}`}
                  accessibilityLabel={tr("team.chat.menu.more")}
                  hoverStyle={{ backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                  style={{ width: 24, height: 24, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}
                >
                  <Icon name="more-horizontal" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                </Button>
              }
            >
              {renderChatMenuItems("team-chat-row", () => rowMenuOpen.set(false))}
            </AppMenu>
          </View>
        </If>
      </View>

      {/* Inline Rename Row */}
      <If when={ctrl.renamingChatId() === chat().id}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingTop: SPACE["1"] }}>
          <View style={{ flex: 1 }}>
            <Input
              autoCorrect={false}
              testID={`team-chat-row-rename-input-${chat().id}`}
              value={ctrl.renameDraft()}
              onChange={({ value }) => ctrl.renameDraft.set(value)}
              onSubmit={() => void ctrl.commitRowRename(chat().id)}
              style={{
                height: 28,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            />
          </View>
          <Button
            testID={`team-chat-row-rename-save-${chat().id}`}
            onPress={() => void ctrl.commitRowRename(chat().id)}
            style={{
              paddingHorizontal: SPACE["2"],
              height: 26,
              borderRadius: RADIUS.md,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
              {tr("team.settings.save")}
            </Text>
          </Button>
          <Button onPress={() => ctrl.cancelRename()} style={{ paddingHorizontal: SPACE["1.5"], height: 26, justifyContent: "center" }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("dialog.cancel")}
            </Text>
          </Button>
        </View>
      </If>

      {/* Inline ConfirmRow for Stop (upstream ChatThreadList.tsx:73-116) */}
      <If when={stopping()}>
        <InlineConfirmRow
          testID={`team-chat-inline-stop-${chat().id}`}
          confirmTestID={`team-chat-inline-stop-confirm-${chat().id}`}
          title={tr("team.chat.list.stopTitle")}
          cancelLabel={tr("team.chat.list.stopKeep")}
          confirmLabel={tr("team.chat.list.stopConfirm")}
          onCancel={() => ctrl.cancelStop()}
          onConfirm={() => void ctrl.handleStopRun(chat().id)}
        />
      </If>

      {/* Inline ConfirmRow for Delete (upstream ChatThreadList.tsx:73-116) */}
      <If when={deleteAsk()}>
        <InlineConfirmRow
          testID={`team-chat-inline-delete-${chat().id}`}
          confirmTestID={`team-chat-inline-delete-confirm-${chat().id}`}
          title={tr("team.chat.list.deleteInline")}
          cancelLabel={tr("dialog.cancel")}
          confirmLabel={tr("team.chat.list.deleteConfirm")}
          disabled={() => ctrl.deleting()}
          onCancel={() => ctrl.cancelDelete()}
          onConfirm={() => void ctrl.handleInlineDelete(chat().id)}
        />
      </If>
    </View>
  );

  return (
    <AppContextMenu
      testID={`team-chat-row-ctx-${chat().id}`}
      disabled={ctrl.renamingChatId() === chat().id || stopping() || deleteAsk()}
      row={rowEl}
    >
      {renderChatMenuItems("team-chat-ctx", () => {})}
    </AppContextMenu>
  );
}
