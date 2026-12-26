/**
 * [INPUT]:  Active Team employee/chat state, starters, and draft-restore items for `EmployeeChatView`.
 * [OUTPUT]: `replaceTrailingMentionStructured`, `EmployeeChatNoEmployeesState`, `EmployeeChatRestoreBanner`, and `EmployeeChatOnboardingWelcome`.
 * [POS]:    `src/features/team/` (deferred `TeamWorkspace` chunk).
 */
import { Scroll, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { activeTeamNav, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { openEmployee, openNewEmployee } from "../../state/employeePageStore";
import { chatDraftRestoresOf, dismissChatDraftRestoreAction } from "../../state/teamP2Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamChatSession, TeamEmployeeDetail } from "../../transport/types";
import { mentionMarkdown } from "./issueDetailModel";
import { TeamAvatarBadge, TeamEmptyState } from "./TeamNavBits";

export function replaceTrailingMentionStructured(
  text: string,
  candidate: { kind: "all" | "employee" | "member" | "squad"; id: string; label: string; handle?: string },
): string {
  const label = candidate.kind === "all" ? (candidate.handle || "all") : candidate.label;
  const token = `${mentionMarkdown(candidate.kind, candidate.id, label)} `;
  if (/(?:^|\s)@[^\s@]*$/.test(text)) {
    return text.replace(/@[^\s@]*$/, token);
  }
  const sep = text && !/\s$/.test(text) ? " " : "";
  return `${text}${sep}${token}`;
}

export function EmployeeChatNoEmployeesState() {
  const tokens = () => activeTheme().tokens;
  return (
    <TeamEmptyState
      testID="team-chat-no-employees"
      icon="bot"
      title={tr("team.chat.window.noEmployees")}
      action={
        <Button
          onPress={() => {
            activeTeamNav.set("employees");
            openNewEmployee();
          }}
          style={{
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["1.5"],
            borderRadius: RADIUS.lg,
            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
          }}
        >
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
            {tr("team.chat.list.createEmployee")}
          </Text>
        </Button>
      }
    />
  );
}

export function EmployeeChatRestoreBanner(props: {
  activeChat: () => TeamChatSession | null;
  draft: () => string;
  onUpdateDraft: (val: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <If when={chatDraftRestoresOf(props.activeChat()?.id).length > 0 && Boolean(props.activeChat())}>
      <View
        testID="team-chat-restore-banner"
        style={{
          maxWidth: 900,
          width: "100%",
          alignSelf: "center",
          paddingHorizontal: SPACE["4"],
          paddingBottom: SPACE["1.5"],
        }}
      >
        <View
          style={{
            paddingHorizontal: SPACE["2.5"],
            paddingVertical: SPACE["1.5"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["2"],
          }}
        >
          <Text
            style={{
              fontSize: FONT.xs,
              color: themeColor("text-secondary", tokens().textSecondary),
              flex: 1,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {`${tr("team.p2.restoredDraft")}: ${chatDraftRestoresOf(props.activeChat()?.id)[0]?.content ?? ""}`}
          </Text>
          <Button
            testID="team-chat-restore-apply-btn"
            onPress={() => {
              const item = chatDraftRestoresOf(props.activeChat()?.id)[0];
              const c = props.activeChat();
              if (!item || !c) return;
              props.onUpdateDraft(props.draft().trim() ? `${item.content}\n\n${props.draft()}` : item.content);
              void dismissChatDraftRestoreAction(
                connectionMode(),
                credentials(),
                c.id,
                item.id,
                refreshCurrentCredentials,
              );
            }}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.md,
              backgroundColor: tokens().accentSoft,
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
              {tr("team.chat.restore.apply")}
            </Text>
          </Button>
        </View>
      </View>
    </If>
  );
}

export function EmployeeChatOnboardingWelcome(props: {
  activeEmployee: () => TeamEmployeeDetail | undefined;
  activeEmpDisplayName: () => string;
  blocked: () => string | null;
  shownStarters: () => Array<{ label: string; prompt: string }>;
  onSelectStarter: (prompt: string) => void;
  composer: () => JSX.Element;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <Scroll
      style={{ flex: 1, minHeight: 0 }}
      contentStyle={{
        flexGrow: 1,
        justifyContent: "center",
        paddingHorizontal: SPACE["4"],
        paddingVertical: SPACE["8"],
      }}
    >
      <View
        testID="team-chat-onboarding"
        style={{
          width: "100%",
          maxWidth: 880,
          alignSelf: "center",
        }}
      >
        <View
          style={{
            marginBottom: SPACE["4"],
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["3"],
          }}
        >
          <TeamAvatarBadge
            name={props.activeEmpDisplayName() || "E"}
            avatar={props.activeEmployee()?.avatar}
            kind="employee"
            size={40}
          />
          <Text
            style={{
              fontSize: FONT["20"],
              fontWeight: WEIGHT.semibold,
              color: themeColor("text-primary", tokens().textPrimary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.activeEmpDisplayName() || tr("team.chat.window.newChat")}
          </Text>
        </View>

        {props.composer()}

        <If when={!props.blocked()}>
          <View style={{ marginTop: SPACE["4"], alignItems: "flex-start", gap: 2 }}>
            <Each of={props.shownStarters()} key={(st, idx) => `${idx}-${st.label}`}>
              {(st, idx) => (
                <Button
                  testID={`team-chat-starter-${idx()}`}
                  tooltip={beatriceTooltip(st().prompt)}
                  onPress={() => props.onSelectStarter(st().prompt)}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 38,
                    maxWidth: "100%",
                    paddingHorizontal: SPACE["3"],
                    borderRadius: RADIUS.full,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["2.5"],
                  }}
                >
                  <Icon name="message-square-text" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text
                    style={{
                      fontSize: FONT.sm,
                      color: themeColor("text-secondary", tokens().textSecondary),
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {st().label}
                  </Text>
                </Button>
              )}
            </Each>
            <If when={props.activeEmployee()?.can_manage !== false && Boolean(props.activeEmployee()?.id)}>
              <Button
                testID="team-chat-customize-starters-btn"
                onPress={() => {
                  const eid = props.activeEmployee()?.id;
                  if (!eid) return;
                  openEmployee(eid, "general");
                  activeTeamNav.set("employees");
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 30,
                  marginTop: SPACE["1"],
                  paddingHorizontal: SPACE["3"],
                  borderRadius: RADIUS.full,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Icon name="sliders-horizontal" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.chat.starters.customize")}
                </Text>
              </Button>
            </If>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
