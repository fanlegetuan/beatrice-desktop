/**
 * INPUT:  `CompactTeamChatController` and panel callbacks from `TeamChatWindowPanels.tsx`
 * OUTPUT: `CompactTeamChatIssueChip` (shared across welcome & active composers) and `CompactTeamChatWelcome` (empty/new-chat state)
 * POS:    Compact Team chat new-chat welcome surface (`src/features/team/`)
 */
import { Scroll, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeTeamNav } from "../../state/appStore";
import { openNewEmployee } from "../../state/employeePageStore";
import { selectedEmployeeId } from "../../state/teamSpaceSettingsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { CompactTeamChatController } from "./compactTeamChatController";
import { EmployeePill } from "./EmployeePill";
import { rememberChatEmployee } from "./employeesChatModel";
import { IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { ChatAttachmentStrip } from "./teamAttachmentUpload";
import { TeamChatAddMenu, TeamChatProjectChip } from "./TeamChatAddMenu";
import { TeamAvatarBadge } from "./TeamNavBits";

export function CompactTeamChatIssueChip(props: {
  panelTestID: string;
  ctrl: CompactTeamChatController;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <If when={props.ctrl.issueRef()}>
      {(issue) => (
        <View
          testID={`${props.panelTestID}-issue-ref`}
          style={{
            flexShrink: 0,
            height: 24,
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingLeft: SPACE["2"],
            paddingRight: 4,
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("chat-input-chip-border", tokens().borderDefault),
            backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
          }}
        >
          <IssueStatusSvgIcon
            statusKey={issue().status_key}
            statusCategory={issue().status_category}
            size={12}
          />
          <Text style={{ fontSize: FONT.xs, color: themeColor("chat-input-chip-text", tokens().textPrimary) }}>
            {issue().identifier}
          </Text>
          <Button
            testID={`${props.panelTestID}-issue-ref-remove`}
            accessibilityLabel={tr("teamChat.input.removeIssueRef")}
            tooltip={beatriceTooltip(tr("teamChat.input.removeIssueRef"))}
            onPress={() => props.ctrl.withoutIssue.set(true)}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 16,
              height: 16,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="x" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
          </Button>
        </View>
      )}
    </If>
  );
}

export function CompactTeamChatWelcome(props: {
  panelTestID: string;
  onClose: () => void;
  onInputFocusChange?: (focused: boolean) => void;
  ctrl: CompactTeamChatController;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <If
      when={Boolean(props.ctrl.activeEmployee())}
      else={
        <View
          testID={`${props.panelTestID}-no-employees`}
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            padding: SPACE["6"],
            gap: SPACE["3"],
          }}
        >
          <Icon name="bot" size={28} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text
            style={{
              fontSize: FONT["13"],
              color: themeColor("text-secondary", tokens().textSecondary),
              textAlign: "center",
            }}
          >
            {tr("team.chat.list.noEmployees")}
          </Text>
          <Button
            testID={`${props.panelTestID}-create-emp-btn`}
            onPress={() => {
              props.onClose();
              activeTeamNav.set("employees");
              openNewEmployee();
            }}
            style={{
              height: 30,
              paddingHorizontal: SPACE["3.5"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: FONT.xs,
                fontWeight: WEIGHT.medium,
                color: themeColor("accent-pure-cta-fg", tokens().accentFg),
              }}
            >
              {tr("team.chat.list.createEmployee")}
            </Text>
          </Button>
        </View>
      }
    >
      <Scroll
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{
          paddingHorizontal: SPACE["5"],
          paddingTop: SPACE["6"],
          paddingBottom: SPACE["5"],
          gap: SPACE["4"],
        }}
      >
        {/* Employee Identity Header: Avatar + Name */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
          <TeamAvatarBadge
            name={props.ctrl.empDisplayName()}
            avatar={props.ctrl.activeEmployee()?.avatar}
            kind="employee"
            size="lg"
          />
          <Text
            style={{
              fontSize: FONT.lg,
              fontWeight: WEIGHT.semibold,
              color: themeColor("text-primary", tokens().textPrimary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.ctrl.empDisplayName()}
          </Text>
        </View>

        {/* Rounded Multi-line Composer Card */}
        <View
          {...props.ctrl.fileDrop.listen}
          style={{
            position: "relative",
            borderRadius: RADIUS["2xl"],
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
            paddingHorizontal: SPACE["3"],
            paddingTop: SPACE["2.5"],
            paddingBottom: SPACE["2"],
            gap: SPACE["2"],
          }}
        >
          {props.ctrl.fileDrop.frame()}
          <ChatAttachmentStrip
            testIDPrefix={props.panelTestID}
            items={props.ctrl.pendingAttachments}
            onRemove={(id) =>
              props.ctrl.pendingAttachments.set(props.ctrl.pendingAttachments().filter((a) => a.id !== id))
            }
          />
          <Input
            autoCorrect={false}
            ref={props.ctrl.bindInputRef}
            testID={`${props.panelTestID}-input`}
            multiline
            submitBehavior={props.ctrl.chatInput.submitBehavior()}
            pasteBehavior={props.ctrl.chatInput.pasteBehavior}
            onPaste={props.ctrl.chatInput.onPaste}
            value={props.ctrl.draft()}
            placeholder={trVars("team.chat.input.placeholder", { name: props.ctrl.empDisplayName() })}
            disabled={Boolean(props.ctrl.blocked())}
            onFocusIn={() => props.onInputFocusChange?.(true)}
            onFocusOut={() => props.onInputFocusChange?.(false)}
            onFocus={() => props.ctrl.chatInput.focus(true)}
            onBlur={() => {
              props.ctrl.composing.set(false);
              props.ctrl.chatInput.focus(false);
            }}
            onCompositionChange={({ composing: c }) => props.ctrl.composing.set(c)}
            onChange={({ value }) => props.ctrl.updateLocalDraft(value)}
            onSubmit={() => {
              if (props.ctrl.composing()) return;
              void props.ctrl.handleSend();
            }}
            style={{
              minHeight: 58,
              maxHeight: 140,
              paddingHorizontal: SPACE["1"],
              paddingVertical: SPACE["0.5"],
              borderWidth: 0,
              backgroundColor: "transparent",
              fontSize: FONT["13"],
              color: themeColor("text-primary", tokens().textPrimary),
              placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
            }}
          />

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["2"],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1, minWidth: 0 }}>
              <TeamChatAddMenu
                triggerTestID={`${props.panelTestID}-attach-btn`}
                selectedProjectId={props.ctrl.effectiveProjectId}
                disabled={() => Boolean(props.ctrl.blocked())}
                attaching={() => props.ctrl.attaching()}
                placement="bottom"
                triggerSize={28}
                onBeforeOpen={() => {
                  props.ctrl.historyOpen.set(false);
                }}
                onAttachFiles={() => void props.ctrl.handleAttachChatFiles()}
                onSelectProject={(pid) => void props.ctrl.handleSelectProject(pid)}
              />

              <EmployeePill
                triggerTestID={`${props.panelTestID}-emp-trigger`}
                testID={`${props.panelTestID}-emp`}
                name={props.ctrl.empDisplayName()}
                employee={props.ctrl.activeEmployee()}
                employees={props.ctrl.usableEmployees()}
                placement="top"
                onOpen={() => props.ctrl.historyOpen.set(false)}
                onPick={(employee) => {
                  props.ctrl.setPickedEmployeeId(employee.id);
                  void rememberChatEmployee(props.ctrl.spaceId(), employee.id);
                }}
              />

              <CompactTeamChatIssueChip panelTestID={props.panelTestID} ctrl={props.ctrl} />
              <If when={Boolean(props.ctrl.effectiveProject())}>
                <TeamChatProjectChip
                  testID={`${props.panelTestID}-project-chip`}
                  projectName={props.ctrl.effectiveProject()?.name ?? ""}
                  removable={!props.ctrl.blocked()}
                  onRemove={() => void props.ctrl.handleSelectProject(null)}
                />
              </If>
            </View>

            <Button
              testID={`${props.panelTestID}-send-btn`}
              disabled={
                (!props.ctrl.draft().trim() && props.ctrl.pendingAttachments().length === 0) ||
                Boolean(props.ctrl.blocked()) ||
                props.ctrl.sending()
              }
              onPress={() => void props.ctrl.handleSend()}
              style={{
                width: 28,
                height: 28,
                borderRadius: RADIUS.full,
                backgroundColor:
                  (props.ctrl.draft().trim() || props.ctrl.pendingAttachments().length > 0) &&
                  !props.ctrl.blocked() &&
                  !props.ctrl.sending()
                    ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                    : themeColor("text-tertiary", "#9A9A98"),
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Icon name="send" size={12} color="#ffffff" />
            </Button>
          </View>
        </View>

        {/* Starter Prompts */}
        <View style={{ gap: SPACE["1"] }}>
          <Each of={props.ctrl.shownStarters()} key={(s) => s.label}>
            {(starter) => (
              <Button
                testID={`${props.panelTestID}-starter-${starter().label}`}
                onPress={() => {
                  props.ctrl.updateLocalDraft(starter().prompt);
                  props.ctrl.focusInput();
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 34,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.lg,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2"],
                }}
              >
                <Icon
                  name="message-square-text"
                  size={14}
                  color={themeColor("text-tertiary", tokens().textTertiary)}
                />
                <Text
                  style={{
                    fontSize: FONT["13"],
                    color: themeColor("text-secondary", tokens().textSecondary),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {starter().label}
                </Text>
              </Button>
            )}
          </Each>

          <If when={props.ctrl.activeEmployee()?.can_manage !== false}>
            <Button
              testID={`${props.panelTestID}-customize-starters-btn`}
              onPress={() => {
                const eid = props.ctrl.activeEmployee()?.id;
                if (!eid) return;
                props.onClose();
                selectedEmployeeId.set(eid);
                activeTeamNav.set("employees");
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 30,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.lg,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
                alignSelf: "flex-start",
                marginTop: SPACE["1"],
              }}
            >
              <Icon
                name="sliders-horizontal"
                size={12}
                color={themeColor("text-tertiary", tokens().textTertiary)}
              />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.chat.starters.customize")}
              </Text>
            </Button>
          </If>
        </View>
      </Scroll>
    </If>
  );
}
