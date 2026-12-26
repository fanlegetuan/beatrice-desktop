/**
 * [INPUT]:  Active chat, employee metadata, rename/menu state & action callbacks from `EmployeeChatView.tsx`.
 * [OUTPUT]: Upstream-aligned 46px `EmployeeChatHeader` bar (collapse/back toggle, avatar, inline rename + AI title
 *           regeneration, employee subtitle, settings shortcut, and Pin/Rename/Archive/Delete header menu).
 * [POS]:    `src/features/team/`, extracted from `EmployeeChatView.tsx` for modularity.
 */
import { Text, View, computed, linkedSignal, platform } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  beatriceTooltip,
} from "../../components/ui";
import { tr } from "../../i18n";
import { activeTeamNav, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { openEmployee } from "../../state/employeePageStore";
import { activeChatId, teamChats } from "../../state/teamStore";
import { regenerateTeamChatTitleAction, togglePinTeamChatAction } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamChatSession, TeamEmployeeDetail } from "../../transport/types";
import { TeamAvatarBadge } from "./TeamNavBits";

export function EmployeeChatHeader(props: {
  activeChat: () => TeamChatSession | null;
  activeEmployee: () => TeamEmployeeDetail | null | undefined;
  activeEmpDisplayName: () => string;
  narrowMode: () => boolean;
  listCollapsed: () => boolean;
  onToggleListCollapsed: () => void;
  renaming: () => boolean;
  renameDraft: () => string;
  onStartRename: (initial: string) => void;
  onCancelRename: () => void;
  onRenameDraftChange: (val: string) => void;
  onCommitRename: () => void;
  onArchiveChat: (chat: TeamChatSession) => void;
  onDeleteChat: (chat: TeamChatSession) => void;
}) {
  const tokens = () => activeTheme().tokens;
  /** Only another chat closes the menu, not the same one read again. */
  const chatId = computed(() => props.activeChat()?.id);
  const headerMenuOpen = linkedSignal(() => {
    void chatId();
    return false;
  });

  return (
    <View
      desktop={WINDOW_DRAG_DESKTOP}
      style={{
        height: TITLE_BAR_HEIGHT,
        paddingLeft: SPACE["4"],
        paddingRight: platform.os === "macos" ? SPACE["4"] : 148,
        borderBottomWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        flexShrink: 0,
      }}
    >
      <Button
        testID="team-chat-back-btn"
        desktop={WINDOW_NO_DRAG_DESKTOP}
        accessibilityLabel={tr("team.chat.list.back")}
        onPress={() => {
          if (props.narrowMode()) {
            activeChatId.set("");
            if (props.listCollapsed()) props.onToggleListCollapsed();
          } else {
            props.onToggleListCollapsed();
          }
        }}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{
          width: 28,
          height: 28,
          borderRadius: RADIUS.md,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon
          name={props.listCollapsed() ? "arrow-left" : "panel-left"}
          size={15}
          color={themeColor("text-secondary", tokens().textSecondary)}
        />
      </Button>

      <TeamAvatarBadge
        name={props.activeEmpDisplayName() || "B"}
        avatar={props.activeEmployee()?.avatar}
        kind="employee"
        size="md"
      />

      <View style={{ flex: 1, minWidth: 0, justifyContent: "center" }}>
        <If
          when={props.renaming() && Boolean(props.activeChat())}
          else={
            <Button
              testID="team-chat-title-btn"
              onPress={() => {
                const c = props.activeChat();
                if (!c) return;
                props.onStartRename(c.title || "");
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ alignSelf: "flex-start", borderRadius: RADIUS.sm, paddingHorizontal: 2 }}
            >
              <Text
                style={{
                  fontSize: FONT.sm,
                  fontWeight: WEIGHT.medium,
                  color: themeColor("text-primary", tokens().textPrimary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {props.activeChat()?.title || tr("team.chat.window.newChat")}
              </Text>
            </Button>
          }
        >
          <View
            onKeyDown={(e) => {
              if (e.key === "Escape") props.onCancelRename();
            }}
            style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}
          >
            <View style={{ flex: 1, maxWidth: 300 }}>
              <Input
                autoCorrect={false}
                testID="team-chat-rename-input"
                value={props.renameDraft()}
                onChange={({ value }) => props.onRenameDraftChange(value)}
                onSubmit={() => props.onCommitRename()}
                style={{
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: SPACE["0.5"],
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: themeColor("chat-input-border-focus", tokens().chatInputBorderFocus),
                  backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
                  fontSize: FONT["13"],
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              />
            </View>
            <Button
              testID="team-chat-rename-ai-btn"
              accessibilityLabel={tr("team.chat.regenTitle")}
              onPress={async () => {
                const c = props.activeChat();
                if (!c) return;
                await regenerateTeamChatTitleAction({
                  mode: connectionMode(),
                  creds: credentials(),
                  chatId: c.id,
                  refreshToken: refreshCurrentCredentials,
                });
                const updated = teamChats().find((x) => x.id === c.id);
                if (updated?.title) props.onRenameDraftChange(updated.title);
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ width: 24, height: 24, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="sparkles" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
            <Button
              testID="team-chat-rename-save"
              onPress={() => props.onCommitRename()}
              style={{
                paddingHorizontal: SPACE["2"],
                paddingVertical: SPACE["0.5"],
                borderRadius: RADIUS.md,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.emp.detail.save")}
              </Text>
            </Button>
          </View>
        </If>

        <If when={Boolean(props.activeEmpDisplayName())}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], minWidth: 0 }}>
            <Button
              onPress={() => {
                const eid = props.activeChat()?.employee_id ?? props.activeEmployee()?.id;
                if (!eid) return;
                openEmployee(eid);
                activeTeamNav.set("employees");
              }}
              style={{ flexShrink: 0 }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {props.activeEmpDisplayName()}
              </Text>
            </Button>
            <If when={Boolean(props.activeEmployee()?.description)}>
              <Text
                style={{
                  fontSize: FONT.xs,
                  color: themeColor("text-tertiary", tokens().textTertiary),
                  flex: 1,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {`· ${props.activeEmployee()?.description ?? ""}`}
              </Text>
            </If>
          </View>
        </If>
      </View>

      {/* Upstream ChatWindow.tsx:948-979: ONLY borderless Settings2 + "···" ChatActionsMenu */}
      <If when={props.activeChat()}>
        {(chat) => (
          <View desktop={WINDOW_NO_DRAG_DESKTOP} style={{ flexDirection: "row", gap: SPACE["1"], alignItems: "center", flexShrink: 0 }}>
            <Button
              testID="team-chat-open-emp-btn"
              accessibilityLabel={tr("team.chat.window.employeeSettings")}
              tooltip={beatriceTooltip(tr("team.chat.window.employeeSettings"), undefined, "bottom")}
              onPress={() => {
                openEmployee(chat().employee_id, "general");
                activeTeamNav.set("employees");
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                width: 28,
                height: 28,
                borderRadius: RADIUS.md,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="sliders-horizontal" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
            <AppMenu
              testID="team-chat-header-menu"
              open={headerMenuOpen()}
              onOpenChange={({ open }) => headerMenuOpen.set(open)}
              trigger={
                <Button
                  testID="team-chat-more-menu-btn"
                  accessibilityLabel={tr("team.chat.menu.more")}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: RADIUS.md,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="more-horizontal" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
                </Button>
              }
            >
              <If when={chat().status !== "archived" && !chat().archived}>
                <AppMenuItem
                  testID="team-chat-pin-btn"
                  label={chat().pinned ? tr("team.chat.menu.unpin") : tr("team.chat.menu.pin")}
                  onSelect={() => {
                    headerMenuOpen.set(false);
                    void togglePinTeamChatAction({
                      mode: connectionMode(),
                      creds: credentials(),
                      chatId: chat().id,
                      refreshToken: refreshCurrentCredentials,
                    });
                  }}
                />
              </If>
              <AppMenuItem
                testID="team-chat-menu-rename-btn"
                label={tr("team.chat.menu.rename")}
                onSelect={() => {
                  headerMenuOpen.set(false);
                  props.onStartRename(chat().title || "");
                }}
              />
              <AppMenuSeparator />
              <AppMenuItem
                testID="team-chat-archive-btn"
                label={
                  chat().status === "archived" || chat().archived
                    ? tr("team.chat.menu.unarchive")
                    : tr("team.chat.menu.archive")
                }
                onSelect={() => {
                  headerMenuOpen.set(false);
                  props.onArchiveChat(chat());
                }}
              />
              <AppMenuItem
                testID="team-chat-delete-btn"
                label={tr("team.chat.menu.delete")}
                destructive
                onSelect={() => {
                  headerMenuOpen.set(false);
                  props.onDeleteChat(chat());
                }}
              />
            </AppMenu>
          </View>
        )}
      </If>
    </View>
  );
}
