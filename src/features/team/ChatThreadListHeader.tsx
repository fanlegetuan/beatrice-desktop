/**
 * [INPUT]:  `ChatThreadListController` and optional `windowInset` getter.
 * [OUTPUT]: `ChatThreadListHeader` (46px header + new-chat employee picker popover / archived back button)
 *           and `ChatQuickEmployeeBar` (pinned employee avatars + pin-employee picker popover).
 * [POS]:    `src/features/team/`, header & quick-bar subcomponents for `ChatThreadListPane.tsx`.
 */
import { Text, View, platform } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppContextMenu, AppMenuItem, AppPopover, beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { showArchivedChats } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamEmployeeDetail } from "../../transport/types";
import type { ChatThreadListController } from "./chatThreadListController";
import { engineDisplayLabel } from "./employeesChatModel";
import { INBOX_LIST_HEADER_HEIGHT } from "./inboxModel";
import { TeamAvatarBadge } from "./TeamNavBits";

function EmployeePickerRow(props: {
  testID: string;
  emp: () => TeamEmployeeDetail;
  onPress: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{
        height: 36,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE["2"],
        paddingHorizontal: SPACE["2"],
        borderRadius: RADIUS.md,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1, minWidth: 0 }}>
        <TeamAvatarBadge
          name={props.emp().display_name || props.emp().name}
          avatar={props.emp().avatar}
          kind="employee"
          size="sm"
        />
        <Text
          style={{
            fontSize: FONT["13"],
            fontWeight: WEIGHT.medium,
            color: themeColor("text-primary", tokens().textPrimary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.emp().display_name || props.emp().name}
        </Text>
      </View>
      <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
        {engineDisplayLabel(props.emp().engine)}
      </Text>
    </Button>
  );
}

/** 46px Header (upstream ChatThreadList.tsx:582-600): "对话" + floating "+" popover, or "← 已归档 N". */
export function ChatThreadListHeader(props: {
  controller: ChatThreadListController;
  windowInset?: () => boolean;
}) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  const searchStyle = () => ({
    height: 32,
    paddingHorizontal: SPACE["2.5"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface", tokens().surface),
    fontSize: FONT["13"],
    color: themeColor("text-primary", tokens().textPrimary),
    placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
  });

  return (
    <View
      style={{
        height: INBOX_LIST_HEADER_HEIGHT,
        paddingLeft: SPACE["4"],
        paddingRight: props.windowInset?.() && platform.os !== "macos" ? 148 : SPACE["4"],
        borderBottomWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
      }}
    >
      <If
        when={showArchivedChats()}
        else={
          <>
            <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.chat.list.title")}
            </Text>
            <AppPopover
              open={ctrl.activePicker() === "new"}
              onOpenChange={({ open }) => {
                ctrl.activePicker.set(open ? "new" : null);
                if (!open) ctrl.newPickerQuery.set("");
              }}
              placement="bottom"
              align="start"
              popupStyle={{ width: 256, padding: SPACE["1.5"], gap: SPACE["1"] }}
              trigger={
                <Button
                  testID="team-chat-new-btn"
                  accessibilityLabel={tr("team.chat.list.new")}
                  tooltip={beatriceTooltip(tr("team.chat.list.new"), undefined, "bottom")}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: RADIUS.md,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon
                    name="plus"
                    size={15}
                    color={
                      ctrl.usable().length > 0
                        ? themeColor("text-secondary", tokens().textSecondary)
                        : themeColor("text-placeholder", tokens().textTertiary)
                    }
                  />
                </Button>
              }
            >
              <View testID="team-chat-new-picker" style={{ gap: SPACE["1"] }}>
                <If when={ctrl.usable().length > 0}>
                  <Input
                    autoCorrect={false}
                    testID="team-chat-new-search"
                    value={ctrl.newPickerQuery()}
                    placeholder={tr("team.chat.list.searchEmployee")}
                    onChange={({ value }) => ctrl.newPickerQuery.set(value)}
                    style={searchStyle()}
                  />
                </If>
                <If
                  when={ctrl.usable().length > 0}
                  else={
                    <View style={{ alignItems: "center", gap: SPACE["2"], padding: SPACE["2"] }}>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {tr("team.chat.list.noEmployees")}
                      </Text>
                      <Button
                        testID="team-chat-create-emp-cta"
                        onPress={() => ctrl.openCreateEmployee()}
                        style={{
                          paddingHorizontal: SPACE["2.5"],
                          paddingVertical: SPACE["1"],
                          borderRadius: RADIUS.md,
                          backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                        }}
                      >
                        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                          {tr("team.chat.list.createEmployee")}
                        </Text>
                      </Button>
                    </View>
                  }
                >
                  <If
                    when={ctrl.filteredNewEmployees().length > 0}
                    else={
                      <Text style={{ padding: SPACE["2"], fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.create.noMatches")}
                      </Text>
                    }
                  >
                    <Each of={ctrl.filteredNewEmployees()} key={(e) => e.id}>
                      {(emp) => (
                        <EmployeePickerRow
                          testID={`team-chat-new-pick-${emp().id}`}
                          emp={emp}
                          onPress={() => ctrl.startChatFromPicker(emp())}
                        />
                      )}
                    </Each>
                  </If>
                </If>
              </View>
            </AppPopover>
          </>
        }
      >
        <Button
          testID="team-chat-back-to-active-btn"
          onPress={() => showArchivedChats.set(false)}
          style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1, minWidth: 0 }}
        >
          <Icon name="arrow-left" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
          <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.chat.list.archived")}
          </Text>
          <Text style={{ fontSize: FONT.sm, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {String(ctrl.groups().archived.length)}
          </Text>
        </Button>
      </If>
    </View>
  );
}

/** QuickEmployeeBar (upstream ChatThreadList.tsx:225-307): borderless 34px avatars + floating "+" popover. */
export function ChatQuickEmployeeBar(props: { controller: ChatThreadListController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <If when={!showArchivedChats() && ctrl.usable().length > 0 && (ctrl.pinnedEmployees().length > 0 || ctrl.canAddPinned())}>
      <View
        testID="team-chat-quick-bar"
        style={{
          paddingHorizontal: SPACE["4"],
          paddingTop: SPACE["2.5"],
          paddingBottom: SPACE["1.5"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexWrap: "wrap" }}>
          <Each of={ctrl.pinnedEmployees()} key={(e) => e.id}>
            {(emp) => {
              const avatarBtn = (
                <Button
                  testID={`team-chat-quick-start-${emp().id}`}
                  accessibilityLabel={emp().display_name || emp().name}
                  tooltip={beatriceTooltip(emp().display_name || emp().name, undefined, "bottom")}
                  onPress={() => ctrl.startQuickChat(emp())}
                  hoverStyle={{ opacity: 0.85 }}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: RADIUS.lg,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <TeamAvatarBadge
                    name={emp().display_name || emp().name}
                    avatar={emp().avatar}
                    kind="employee"
                    size="lg"
                  />
                </Button>
              );
              return (
                <AppContextMenu testID={`team-chat-quick-ctx-${emp().id}`} row={avatarBtn}>
                  <AppMenuItem
                    testID={`team-chat-quick-unpin-${emp().id}`}
                    label={tr("team.chat.list.removePinned")}
                    onSelect={() => ctrl.togglePinEmployee(emp().id)}
                  />
                </AppContextMenu>
              );
            }}
          </Each>
          <If when={ctrl.canAddPinned()}>
            <AppPopover
              open={ctrl.activePicker() === "pin"}
              onOpenChange={({ open }) => {
                ctrl.activePicker.set(open ? "pin" : null);
                if (!open) ctrl.pinPickerQuery.set("");
              }}
              placement="bottom"
              align="start"
              popupStyle={{ width: 256, padding: SPACE["1.5"], gap: SPACE["1"] }}
              trigger={
                <Button
                  testID="team-chat-quick-add-btn"
                  accessibilityLabel={tr("team.chat.list.addPinned")}
                  tooltip={beatriceTooltip(tr("team.chat.list.addPinned"), undefined, "bottom")}
                  hoverStyle={{ backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    backgroundColor: themeColor("surface-hover", tokens().surfaceHover),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="plus" size={15} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              }
            >
              <View testID="team-chat-quick-add-picker" style={{ gap: SPACE["1"] }}>
                <Input
                  autoCorrect={false}
                  testID="team-chat-quick-add-search"
                  value={ctrl.pinPickerQuery()}
                  placeholder={tr("team.chat.list.searchEmployee")}
                  onChange={({ value }) => ctrl.pinPickerQuery.set(value)}
                  style={{
                    height: 32,
                    paddingHorizontal: SPACE["2.5"],
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    backgroundColor: themeColor("surface", tokens().surface),
                    fontSize: FONT["13"],
                    color: themeColor("text-primary", tokens().textPrimary),
                    placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                  }}
                />
                <View style={{ height: 1, backgroundColor: themeColor("border-default", tokens().borderSubtle), marginVertical: 2 }} />
                <If
                  when={ctrl.filteredPinEmployees().length > 0}
                  else={
                    <Text style={{ padding: SPACE["2"], fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {tr("team.create.noMatches")}
                    </Text>
                  }
                >
                  <Each of={ctrl.filteredPinEmployees()} key={(e) => e.id}>
                    {(emp) => (
                      <EmployeePickerRow
                        testID={`team-chat-quick-pin-${emp().id}`}
                        emp={emp}
                        onPress={() => ctrl.togglePinEmployee(emp().id, true)}
                      />
                    )}
                  </Each>
                </If>
              </View>
            </AppPopover>
          </If>
        </View>
      </View>
    </If>
  );
}
