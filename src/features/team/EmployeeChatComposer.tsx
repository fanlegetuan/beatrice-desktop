/**
 * [INPUT]:  Draft/attachment/mention/skill/employee/project state and send/stop/unarchive callbacks from `EmployeeChatView.tsx`.
 * [OUTPUT]: Rounded 12px `EmployeeChatComposer` card with mention & slash palettes, attachment strip, suggested reply,
 *           add menu, employee switcher pill, project chip, and Send/Stop/Unarchive button.
 * [POS]:    `src/features/team/`, extracted from `EmployeeChatView.tsx` for modularity.
 */
import { Scroll, Text, View, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { SendButton } from "../../components/new-chat/SendButton";
import { tr, trVars } from "../../i18n";
import { startFreshChatWithEmployee } from "../../state/appStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type {
  TeamChatMessage,
  TeamChatSession,
  TeamEmployeeDetail,
  TeamSkillItem,
} from "../../transport/types";
import type { createChatInput } from "./chatInput";
import type { createFileDrop } from "./fileDrop";
import { EmployeePill } from "./EmployeePill";
import { SuggestedReply } from "./SuggestedReply";
import { ChatAttachmentStrip, type UploadedTeamAttachment } from "./teamAttachmentUpload";
import { TeamChatAddMenu, TeamChatProjectChip } from "./TeamChatAddMenu";
import { TeamMentionPalette, extractTrailingMentionQuery, type TeamMentionCandidate } from "./TeamMentionPalette";

export function EmployeeChatComposer(props: {
  centered: boolean;
  draft: () => string;
  onUpdateDraft: (val: string) => void;
  onSelectMention: (cand: TeamMentionCandidate) => void;
  matchingSkills: () => readonly TeamSkillItem[];
  onApplySlashSkill: (skillId: string, skillName: string) => void;
  blocked: () => string | null;
  blockedMessage: () => string;
  composerFocused: Signal<boolean>;
  chatComposing: Signal<boolean>;
  pendingAttachments: Signal<UploadedTeamAttachment[]>;
  attaching: () => boolean;
  sending: () => boolean;
  stopMode: () => boolean;
  suggestion: () => string | null;
  messages: () => readonly TeamChatMessage[];
  activeChat: () => TeamChatSession | null;
  activeEmployee: () => TeamEmployeeDetail | null | undefined;
  activeEmpDisplayName: () => string;
  usableEmployees: () => readonly TeamEmployeeDetail[];
  activeProjectId: () => string | null;
  activeProject: () => { name: string } | null | undefined;
  chatInput: ReturnType<typeof createChatInput>;
  fileDrop: ReturnType<typeof createFileDrop>;
  onAttachFiles: () => void;
  onSelectProject: (pid: string | null) => void;
  onSend: () => void;
  onStopCurrentRun: () => void;
  onUnarchiveChat: (chat: TeamChatSession) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const { centered, chatInput, fileDrop } = props;

  return (
    <View
      style={{
        maxWidth: centered ? 880 : 900,
        width: "100%",
        alignSelf: "center",
        paddingHorizontal: centered ? 0 : SPACE["4"],
        paddingBottom: centered ? 0 : SPACE["3"],
        gap: SPACE["1.5"],
      }}
    >
      <If when={!props.blocked() && extractTrailingMentionQuery(props.draft()) !== null}>
        <Scroll style={{ maxHeight: 150 }}>
          <TeamMentionPalette
            open
            query={extractTrailingMentionQuery(props.draft()) ?? ""}
            testIDPrefix="team-chat-mention"
            onSelect={() => {}}
            onSelectCandidate={props.onSelectMention}
          />
        </Scroll>
      </If>

      <If when={!props.blocked() && props.matchingSkills().length > 0}>
        <View
          testID="team-chat-slash-palette"
          style={{
            padding: SPACE["2"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            gap: SPACE["1"],
            boxShadow: themeShadow("menu"),
          }}
        >
          <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.chat.input.slashLabel")}
          </Text>
          <Each of={props.matchingSkills()} key={(sk) => sk.id}>
            {(sk) => (
              <Button
                testID={`team-chat-slash-skill-${sk().id}`}
                onPress={() => props.onApplySlashSkill(sk().id, sk().name)}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: SPACE["1"],
                  borderRadius: RADIUS.md,
                }}
              >
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {`/${sk().name}`}
                </Text>
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                  {sk().description}
                </Text>
              </Button>
            )}
          </Each>
        </View>
      </If>

      {/* Rounded 12px composer card matching Solo ChatInput */}
      <View
        testID="team-chat-composer-card"
        {...fileDrop.listen}
        style={{
          position: "relative",
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: props.composerFocused()
            ? themeColor("chat-input-border-focus", tokens().chatInputBorderFocus)
            : themeColor("chat-input-border", tokens().chatInputBorder),
          backgroundColor: withBackdropAlpha(
            themeColor("chat-input-bg", tokens().chatInputBg),
            wallpaperMode(),
            "f2",
          ),
          paddingHorizontal: 11,
          paddingTop: 11,
          paddingBottom: 6,
          minHeight: centered ? 140 : 86,
          gap: SPACE["1.5"],
        }}
      >
        {fileDrop.frame()}
        <ChatAttachmentStrip
          testIDPrefix="team-chat-page"
          items={props.pendingAttachments}
          onRemove={(id) => props.pendingAttachments.set(props.pendingAttachments().filter((a) => a.id !== id))}
        />
        <View style={{ position: "relative", flexGrow: 1 }}>
          <Input
            autoCorrect={false}
            ref={chatInput.ref}
            testID="team-chat-input"
            multiline
            submitBehavior={chatInput.submitBehavior()}
            pasteBehavior={chatInput.pasteBehavior}
            onPaste={chatInput.onPaste}
            disabled={Boolean(props.blocked())}
            value={props.draft()}
            placeholder={
              props.blocked()
                ? props.blockedMessage()
                : props.suggestion()
                  ? ""
                  : trVars("team.chat.input.placeholder", { name: props.activeEmpDisplayName() })
            }
            onFocus={() => {
              props.composerFocused.set(true);
              chatInput.focus(true);
            }}
            onBlur={() => {
              props.composerFocused.set(false);
              chatInput.focus(false);
              props.chatComposing.set(false);
            }}
            onCompositionChange={({ composing }) => props.chatComposing.set(composing)}
            onChange={({ value }) => props.onUpdateDraft(value)}
            onSubmit={() => {
              if (props.chatComposing()) return;
              props.onSend();
            }}
            style={{
              minHeight: 24,
              maxHeight: 240,
              borderWidth: 0,
              backgroundColor: "transparent",
              paddingHorizontal: SPACE["1"],
              paddingVertical: SPACE["0.5"],
              fontSize: FONT.sm,
              color: themeColor("text-primary", tokens().textPrimary),
              placeholderColor: themeColor("chat-placeholder-text", tokens().textTertiary),
              caretColor: themeColor("caret-accent", tokens().accentBg),
            }}
          />

          <If when={props.suggestion()}>
            {(text) => (
              <SuggestedReply
                testID="team-chat-suggestion"
                text={text()}
                last={props.messages().at(-1)}
                focused={props.composerFocused() && !props.chatComposing()}
                size={FONT.sm}
                onAccept={props.onUpdateDraft}
              />
            )}
          </If>
        </View>

        {/* Bottom toolbar: [+] + [Avatar Name ▾] + [Project chip?] ... [Circular SendButton / Unarchive] */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], minWidth: 0 }}>
          <TeamChatAddMenu
            triggerTestID="team-chat-project-btn"
            pickerTestID="team-chat-project-picker"
            projectOptTestIDPrefix="team-chat-project-opt"
            selectedProjectId={props.activeProjectId}
            disabled={() => Boolean(props.blocked())}
            attaching={props.attaching}
            placement={centered ? "bottom" : "top"}
            triggerSize={30}
            onAttachFiles={props.onAttachFiles}
            onSelectProject={props.onSelectProject}
          />

          {/* Upstream EmployeePill (borderless Avatar + Name + ChevronDown) */}
          <If when={Boolean(props.activeEmpDisplayName())}>
            <EmployeePill
              triggerTestID="team-chat-switch-emp-btn"
              testID="team-chat-employee-picker"
              name={props.activeEmpDisplayName()}
              employee={props.activeEmployee()}
              employees={props.usableEmployees()}
              placement={centered ? "bottom" : "top"}
              onPick={(employee) => void startFreshChatWithEmployee(employee)}
            />
          </If>

          {/* Active project chip (upstream ChatComposer.tsx:466-487) */}
          <If when={Boolean(props.activeProject())}>
            <TeamChatProjectChip
              testID="team-chat-active-project-chip"
              projectName={props.activeProject()?.name ?? ""}
              removable={!props.blocked()}
              onRemove={() => props.onSelectProject(null)}
            />
          </If>

          <View style={{ flex: 1 }} />

          {/* Archived unarchive CTA OR circular SendButton (upstream ChatComposer.tsx:491-513) */}
          <If
            when={props.blocked() === "archived" && Boolean(props.activeChat())}
            else={
              <SendButton
                testID="team-chat-send-btn"
                isStreaming={props.stopMode()}
                disabled={
                  props.stopMode()
                    ? false
                    : (!props.draft().trim() && props.pendingAttachments().length === 0) ||
                      props.sending() ||
                      Boolean(props.blocked())
                }
                onPress={() => {
                  if (props.stopMode()) {
                    props.onStopCurrentRun();
                    return;
                  }
                  props.onSend();
                }}
              />
            }
          >
            <Button
              testID="team-chat-unarchive-btn"
              onPress={() => {
                const c = props.activeChat();
                if (c) props.onUnarchiveChat(c);
              }}
              style={{
                height: 28,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.md,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.chat.menu.unarchive")}
              </Text>
            </Button>
          </If>
        </View>
      </View>
    </View>
  );
}
