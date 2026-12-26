/**
 * [INPUT]:  The form of an automation and the automation being changed, if any.
 * [OUTPUT]: `AutopilotDialogConfigSidebar`: the right column of `AutopilotDialog`: who does it, the project, what comes out, the title of the
 *           issue and who follows it, how it starts. Of an automation that is changed only its one schedule is here; several schedules
 *           and webhooks are changed on its page.
 * [POS]:    `src/features/team/AutopilotDialogConfigSidebar.tsx`. Upstream: the `aside` of `autopilots/AutopilotDialog.tsx`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View, windowSize, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { OptionsPicker, type PickerOption } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { spaceMembers } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceProjects, spaceSquads } from "../../state/teamStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamAutopilotItem, TeamEmployeeDetail, TeamSpaceMember } from "../../transport/types";
import { PillButton, paint } from "../settings/SettingsKit";
import { FieldButton, GroupLabel, Segments, type OpenList } from "./AutopilotFormParts";
import { AutopilotScheduleEditor, type ScheduleValue } from "./AutopilotScheduleEditor";
import type { AutopilotExecutorValue } from "./autopilotTemplates";
import { TeamAvatarBadge } from "./TeamNavBits";
import { usableChatEmployees } from "./employeesChatModel";
import { nameOf } from "./employees/employeeDraft";

export interface AutopilotForm {
  title: string;
  runbook: string;
  executor: AutopilotExecutorValue | null;
  projectId: string;
  mode: "create_issue" | "run_only";
  titleTemplate: string;
  subscribers: string[];
  kind: "schedule" | "webhook";
  schedule: ScheduleValue;
}

/** Those who can be asked. */
export const executorEmployees = (): TeamEmployeeDetail[] => usableChatEmployees(spaceEmployees());
export const executorSquads = () => spaceSquads().filter((squad) => !squad.archived_at);
/** Digital employees do not follow anything. */
export const subscriberMembers = (): TeamSpaceMember[] => spaceMembers().filter((member) => member.kind !== "ai");
const memberName = (member: TeamSpaceMember): string => member.display_name || member.username;

/** Wide windows have a wider column. */
const WIDE_WINDOW = 1024;
const PADDING = SPACE["5"];

export function AutopilotDialogConfigSidebar(props: {
  form: AutopilotForm;
  onChange: (patch: Partial<AutopilotForm>) => void;
  editing: TeamAutopilotItem | null;
  /** The schedules of the automation that is changed. */
  schedules: number;
  /** There is one here to be changed. */
  hasSchedule: boolean;
  onAddSchedule: () => void;
  showErrors: boolean;
  lists: OpenList;
}): JSX.Element {
  const width = () => (windowSize().width >= WIDE_WINDOW ? 380 : 340);
  const listWidth = () => width() - 2 * PADDING - 1;
  const openOf = (id: string) => ({ open: props.lists() === id, onOpenChange: (open: boolean) => props.lists.set(open ? id : null) });

  const face = (kind: "employee" | "squad" | "member", name: string, avatar?: string | null) => (): JSX.Element => <TeamAvatarBadge kind={kind} size={20} name={name} avatar={avatar} />;
  const executors = (): PickerOption[] => [
    ...executorEmployees().map((employee) => ({
      value: `employee:${employee.id}`,
      label: nameOf(employee),
      alias: employee.name,
      group: tr("teamAutopilots.dialog.employees"),
      icon: face("employee", nameOf(employee), employee.avatar),
    })),
    ...executorSquads().map((squad) => ({ value: `squad:${squad.id}`, label: squad.name, group: tr("teamAutopilots.dialog.squads"), icon: face("squad", squad.name, squad.avatar) })),
  ];
  const chosen = () => props.form.executor;
  const chosenAvatar = () => {
    const executor = chosen();
    return executor?.type === "squad" ? spaceSquads().find((squad) => squad.id === executor.id)?.avatar : spaceEmployees().find((employee) => employee.id === executor?.id)?.avatar;
  };

  const projects = () => spaceProjects().filter((project) => !project.archived_at);
  const project = () => spaceProjects().find((other) => other.id === props.form.projectId);
  const followers = () => subscriberMembers().filter((member) => props.form.subscribers.includes(member.user_id));
  const toggleFollower = (id: string): void =>
    props.onChange({ subscribers: props.form.subscribers.includes(id) ? props.form.subscribers.filter((other) => other !== id) : [...props.form.subscribers, id] });

  const schedule = (): JSX.Element => (
    <AutopilotScheduleEditor testID="team-ap-schedule" lists={props.lists} value={props.form.schedule} onChange={(value) => props.onChange({ schedule: value })} />
  );
  const note = (children: JSX.Element): JSX.Element => (
    <View style={{ alignItems: "flex-start", gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2.5"], borderRadius: RADIUS.xl, backgroundColor: paint.elevated() }}>{children}</View>
  );
  const noteText = (text: string): JSX.Element => <Text style={{ fontSize: FONT["13"], lineHeight: 19, color: paint.secondary() }}>{text}</Text>;

  return (
    <View
      style={{
        width: width(),
        flexShrink: 0,
        minHeight: 0,
        borderLeftWidth: 1,
        borderColor: paint.border(),
        backgroundColor: themeColor("surface-hover-soft", activeTheme().tokens.surfaceCard),
      }}
    >
      {/* Room below the end; above, it belongs to the first group, so that the names of the groups stay right at the top. */}
      <Scroll testID="team-ap-config" style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: SPACE["5"], paddingHorizontal: PADDING, paddingBottom: SPACE["16"] }}>
        <View style={{ paddingTop: SPACE["5"] }}>
          <GroupLabel sticky text={tr("teamAutopilots.dialog.assignee")} />
          <OptionsPicker
            testID="team-ap-executor"
            {...openOf("executor")}
            style={{ width: "100%" }}
            width={listWidth()}
            options={executors()}
            selected={chosen() ? `${chosen()!.type}:${chosen()!.id}` : ""}
            onSelect={(value) => {
              const type = value.startsWith("squad:") ? "squad" : "employee";
              props.onChange({ executor: { type, id: value.slice(type.length + 1), name: executors().find((option) => option.value === value)?.label ?? "" } });
            }}
            trigger={
              <FieldButton
                testID="team-ap-executor-trigger"
                name={tr("teamAutopilots.dialog.assignee")}
                empty={!chosen()}
                icon={chosen() ? () => <TeamAvatarBadge kind={chosen()?.type === "squad" ? "squad" : "employee"} size={20} name={chosen()?.name ?? ""} avatar={chosenAvatar()} /> : undefined}
                label={chosen()?.name || tr("teamAutopilots.dialog.assigneePlaceholder")}
              />
            }
          />
          <If when={props.showErrors && !chosen()}>
            <Text testID="team-ap-executor-missing" style={{ marginTop: SPACE["1.5"], fontSize: FONT.xs, color: paint.error() }}>{tr("teamAutopilots.dialog.assigneeRequired")}</Text>
          </If>
        </View>

        <View>
          <GroupLabel sticky text={tr("teamAutopilots.dialog.project")} />
          <OptionsPicker
            testID="team-ap-project"
            {...openOf("project")}
            style={{ width: "100%" }}
            width={listWidth()}
            options={[{ value: "", label: tr("teamAutopilots.dialog.noProject") }, ...projects().map((other) => ({ value: other.id, label: other.name }))]}
            selected={props.form.projectId}
            onSelect={(projectId) => props.onChange({ projectId })}
            trigger={
              <FieldButton
                testID="team-ap-project-trigger"
                name={tr("teamAutopilots.dialog.project")}
                empty={!project()}
                icon={() => <Icon name="folder-kanban" size={14} color={paint.secondary()} />}
                label={project()?.name ?? tr("teamAutopilots.dialog.noProject")}
              />
            }
          />
        </View>

        <View>
          <GroupLabel sticky text={tr("teamAutopilots.dialog.outputMode")} />
          <Segments
            fullWidth
            name={tr("teamAutopilots.dialog.outputMode")}
            value={props.form.mode}
            options={[
              { value: "create_issue", label: tr("teamAutopilots.mode.create_issue"), testID: "team-ap-dialog-output-create_issue" },
              { value: "run_only", label: tr("teamAutopilots.mode.run_only"), testID: "team-ap-dialog-output-run_only" },
            ]}
            onChange={(mode) => props.onChange({ mode })}
          />
        </View>

        <If when={props.form.mode === "create_issue"}>
          <View>
            {/* Not taken from upstream's texts: `{{date}}` is meant as it stands. */}
            <GroupLabel sticky text={tr("teamAutopilots.dialog.titleTemplate")} hint={tr("team.ap.dialog.titleTemplateHint")} />
            <Input
              autoCorrect={false}
              testID="team-ap-title-template"
              accessibilityLabel={tr("teamAutopilots.dialog.titleTemplate")}
              maxLength={256}
              value={props.form.titleTemplate}
              placeholder={tr("team.ap.dialog.titleTemplatePlaceholder")}
              onChange={({ value }) => props.onChange({ titleTemplate: value })}
              style={{
                height: 36,
                paddingHorizontal: SPACE["4"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: paint.border(),
                backgroundColor: paint.elevated(),
                fontSize: FONT.sm,
                color: paint.primary(),
                placeholderColor: themeColor("text-placeholder", activeTheme().tokens.textTertiary),
              }}
            />
          </View>
          <View>
            <GroupLabel sticky text={tr("teamAutopilots.dialog.subscribers")} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"] }}>
              <Each of={followers()} key={(member) => member.user_id}>
                {(member) => (
                  <View
                    style={{
                      height: 28,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1.5"],
                      paddingLeft: SPACE["1.5"],
                      paddingRight: SPACE["1"],
                      borderRadius: RADIUS.full,
                      backgroundColor: themeColor("chat-input-chip-bg", activeTheme().tokens.surfaceChip),
                    }}
                  >
                    <TeamAvatarBadge kind="member" size={18} name={memberName(member())} avatar={member().avatar} />
                    <Text style={{ fontSize: FONT.xs, color: paint.primary() }}>{memberName(member())}</Text>
                    <Button
                      accessibilityLabel={trVars("teamAutopilots.dialog.removeSubscriber", { name: memberName(member()) })}
                      onPress={() => toggleFollower(member().user_id)}
                      hoverStyle={{ backgroundColor: paint.hover() }}
                      style={{ width: 18, height: 18, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
                    >
                      <Icon name="x" size={12} color={paint.tertiary()} />
                    </Button>
                  </View>
                )}
              </Each>
              <OptionsPicker
                testID="team-ap-subscriber"
                {...openOf("subscriber")}
                width={256}
                options={subscriberMembers().map((member) => ({ value: member.user_id, label: memberName(member), alias: member.username, icon: face("member", memberName(member), member.avatar) }))}
                selected={props.form.subscribers}
                onSelect={toggleFollower}
                trigger={
                  <Button
                    testID="team-ap-add-subscriber-btn"
                    hoverStyle={{ backgroundColor: paint.hover() }}
                    style={{
                      height: 28,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1"],
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderStyle: "dashed",
                      borderColor: themeColor("cmd-palette-border", activeTheme().tokens.borderDefault),
                    }}
                  >
                    <Icon name="plus" size={12} color={themeColor("cmd-palette-item-meta", activeTheme().tokens.textSecondary)} />
                    <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", activeTheme().tokens.textSecondary) }}>{tr("teamAutopilots.dialog.addSubscriber")}</Text>
                  </Button>
                }
              />
            </View>
          </View>
        </If>

        <If when={!props.editing}>
          <View>
            <GroupLabel sticky text={tr("teamAutopilots.dialog.trigger")} />
            <Segments
              fullWidth
              name={tr("teamAutopilots.dialog.trigger")}
              value={props.form.kind}
              options={[
                { value: "schedule", label: tr("teamAutopilots.triggerKind.schedule"), icon: "clock", testID: "team-ap-dialog-trigger-schedule" },
                { value: "webhook", label: tr("teamAutopilots.triggerKind.webhook"), icon: "webhook", testID: "team-ap-dialog-trigger-webhook" },
              ]}
              onChange={(kind) => props.onChange({ kind })}
            />
          </View>
          <If when={props.form.kind === "schedule"}>
            <View>
              <GroupLabel sticky text={tr("teamAutopilots.triggerKind.schedule")} />
              {schedule()}
            </View>
          </If>
        </If>

        <If when={props.editing}>
          <View>
            <GroupLabel sticky text={tr("teamAutopilots.triggerKind.schedule")} />
            <If when={props.schedules >= 2}>{note(noteText(trVars("teamAutopilots.dialog.scheduleMultiple", { count: props.schedules })))}</If>
            <If when={props.schedules < 2 && props.hasSchedule}>{schedule()}</If>
            <If when={props.schedules < 2 && !props.hasSchedule}>
              <If
                when={(props.editing?.triggers?.length ?? 0) > 0}
                else={note(
                  <>
                    {noteText(tr("teamAutopilots.dialog.scheduleEmpty"))}
                    <PillButton testID="team-ap-dialog-add-schedule" size="sm" icon="plus" label={tr("teamAutopilots.dialog.scheduleAdd")} onPress={() => props.onAddSchedule()} />
                  </>,
                )}
              >
                {note(noteText(tr("teamAutopilots.dialog.webhookEditHint")))}
              </If>
            </If>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
