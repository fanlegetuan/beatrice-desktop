/**
 * [INPUT]:  How comments, tasks and chats behave on this device, and the fields shown when a task is created.
 * [OUTPUT]: The page "preferences".
 * [POS]:    `src/features/team/space-settings/`. Upstream: `PreferencesSettings.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { tr } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { saveTeamDevicePrefsAction, teamDevicePrefs, type TeamDevicePreferences } from "../../../state/teamP1Store";
import { spaceEmployees } from "../../../state/teamStore";
import { FONT, SPACE, WEIGHT } from "../../../theme/scale";
import { QuotaRetrySection } from "../../settings/QuotaRetrySection";
import { Card, Checkbox, FullDivider, Hint, Row, Section, SelectBox, SwitchRow, paint } from "../../settings/SettingsKit";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import { usableChatEmployees } from "../employeesChatModel";
import {
  MANUAL_CREATE_FIELDS,
  QUICK_CREATE_FIELDS,
  getSpaceCreateFields,
  saveTeamSpaceUiPrefs,
  setSpaceCreateFieldVisible,
  teamSpaceUiPrefs,
} from "../spaceSettingsModel";
import { Anchored, showSpaceError, spaceId } from "./parts";

const FIELD_KEY: Record<string, string> = { due_date: "dueDate", start_date: "startDate" };
const fieldName = (field: string): string => tr(`teamIssues.field.${FIELD_KEY[field] ?? field}`);

function saveDevice(patch: Partial<TeamDevicePreferences>): void {
  void saveTeamDevicePrefsAction(connectionMode(), credentials(), patch, refreshCurrentCredentials).catch((err) => showSpaceError("preferences", err));
}

function CreateFields(): JSX.Element {
  const COLUMN = 112;
  const shown = (mode: "manual" | "quick", field: string) => (getSpaceCreateFields(spaceId())[mode] as readonly string[]).includes(field);
  const heading = (text: string, narrow: boolean) => (
    <Text style={{ ...(narrow ? { width: COLUMN, textAlign: "center" } : { flex: 1, minWidth: 0 }), fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.tertiary() }}>{text}</Text>
  );
  const box = (mode: "manual" | "quick", field: string) => (
    <View style={{ width: COLUMN, alignItems: "center" }}>
      <Checkbox
        testID={`team-pref-cf-${mode}-${field}`}
        label=""
        accessibilityLabel={`${fieldName(field)} · ${tr(`teamIssues.createFields.${mode}`)}`}
        checked={shown(mode, field)}
        onChange={(on) => setSpaceCreateFieldVisible(spaceId(), mode, field, on)}
      />
    </View>
  );
  return (
    <Section title={tr("teamIssues.createFields.title")}>
      <Card testID="team-pref-create-fields-matrix">
        <View style={{ flexDirection: "row", paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2"] }}>
          {heading(tr("teamIssues.createFields.field"), false)}
          {heading(tr("teamIssues.createFields.quick"), true)}
          {heading(tr("teamIssues.createFields.manual"), true)}
        </View>
        <Each of={MANUAL_CREATE_FIELDS} key={(field) => field}>
          {(field) => (
            <>
              <FullDivider />
              <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2.5"] }}>
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary() }}>{fieldName(field())}</Text>
                <If
                  when={(QUICK_CREATE_FIELDS as readonly string[]).includes(field())}
                  else={
                    <View accessibilityLabel={tr("teamIssues.createFields.unsupported")} style={{ width: COLUMN, alignItems: "center" }}>
                      <Hint size={FONT["13"]} text="—" color={paint.tertiary()} />
                    </View>
                  }
                >
                  {box("quick", field())}
                </If>
                {box("manual", field())}
              </View>
            </>
          )}
        </Each>
      </Card>
    </Section>
  );
}

export function PreferencesPage(): JSX.Element {
  const available = () => usableChatEmployees(spaceEmployees());
  const chosen = () => {
    const id = teamSpaceUiPrefs().floatingChatEmployeeBySpace[spaceId()] ?? "";
    return available().some((employee) => employee.id === id) ? id : "";
  };
  const floating = () => teamSpaceUiPrefs().floatingChatEnabled;
  return (
    <View testID="team-settings-preferences-tab" style={{ gap: SPACE["6"] }}>
      <Section title={tr("teamIssues.prefs.title")}>
        <Card>
          <Anchored id="sticky-comment-bar">
            <SwitchRow
              switchTestID="team-pref-sticky-switch"
              label={tr("teamIssues.prefs.sticky")}
              checked={teamSpaceUiPrefs().stickyCommentBar}
              onChange={(stickyCommentBar) => saveTeamSpaceUiPrefs((prev) => ({ ...prev, stickyCommentBar }))}
            />
          </Anchored>
          <FullDivider />
          <Anchored id="running-employee-reply">
            <Row label={tr("teamIssues.prefs.runningReply.title")}>
              <SelectBox
                testID="team-pref-reply-select"
                optionTestIDPrefix="team-pref-reply-"
                width={176}
                label={tr("teamIssues.prefs.runningReply.title")}
                value={teamDevicePrefs().runningReply}
                options={[
                  { value: "steer", label: tr("teamIssues.prefs.runningReply.steer") },
                  { value: "after_run", label: tr("teamIssues.prefs.runningReply.after_run") },
                ]}
                onChange={(runningReply) => saveDevice({ runningReply })}
              />
            </Row>
          </Anchored>
          <FullDivider />
          <Anchored id="comment-image-layout">
            <Row label={tr("teamIssues.prefs.imageLayout.title")}>
              <SelectBox
                testID="team-pref-image-select"
                optionTestIDPrefix="team-pref-image-"
                width={176}
                label={tr("teamIssues.prefs.imageLayout.title")}
                value={teamDevicePrefs().imageLayout}
                options={[
                  { value: "thumbnails", label: tr("teamIssues.prefs.imageLayout.thumbnails") },
                  { value: "full", label: tr("teamIssues.prefs.imageLayout.full") },
                ]}
                onChange={(imageLayout) => saveDevice({ imageLayout })}
              />
            </Row>
          </Anchored>
          <FullDivider />
          <Anchored id="floating-chat">
            <SwitchRow
              switchTestID="team-pref-floating-chat-switch"
              label={tr("teamChat.floating.setting")}
              checked={floating()}
              onChange={(floatingChatEnabled) => saveTeamSpaceUiPrefs((prev) => ({ ...prev, floatingChatEnabled }))}
            />
          </Anchored>
          <FullDivider />
          <Anchored id="quick-chat-employee">
            <Row label={tr("teamChat.floating.quickEmployee")}>
              <SelectBox
                testID="team-pref-quick-chat-emp-select"
                width={176}
                label={tr("teamChat.floating.quickEmployee")}
                disabled={!floating() || available().length === 0}
                value={chosen()}
                options={[
                  { value: "", label: tr("teamChat.floating.autoEmployee") },
                  ...available().map((employee) => ({ value: employee.id, label: employee.display_name })),
                ]}
                onChange={(id) =>
                  saveTeamSpaceUiPrefs((prev) => ({ ...prev, floatingChatEmployeeBySpace: { ...prev.floatingChatEmployeeBySpace, [spaceId()]: id } }))
                }
              />
            </Row>
          </Anchored>
        </Card>
      </Section>

      <Section title={tr("teamIssues.peek.openMode")}>
        <Card>
          <View style={{ flexDirection: "row", paddingHorizontal: SPACE["4"], paddingVertical: SPACE["4"] }}>
            <SettingsSegmentedControl
              testID="team-pref-open-mode"
              ariaLabel={tr("teamIssues.peek.openMode")}
              value={teamDevicePrefs().issueOpenMode}
              options={[
                { value: "page", label: tr("teamIssues.peek.page"), testID: "team-pref-open-page" },
                { value: "peek", label: tr("teamIssues.peek.peek"), testID: "team-pref-open-peek" },
              ]}
              onValueChange={(issueOpenMode) => saveDevice({ issueOpenMode })}
            />
          </View>
        </Card>
      </Section>

      <CreateFields />

      <Section title={tr("team.settings.run.title")}>
        <QuotaRetrySection mode="team" switchTestID="team-pref-quota-retry-switch" />
      </Section>
    </View>
  );
}
