/**
 * [INPUT]:  `open`, the automation being changed or a template to begin with; the stores of the open space.
 * [OUTPUT]: `AutopilotDialog`: a new automation, blank or from a template, or one being changed. At the left its name and runbook, at the
 *           right `AutopilotDialogConfigSidebar`. Closing it with something changed asks first. Re-exports `TEAM_AUTOPILOT_TEMPLATES`.
 * [POS]:    `src/features/team/AutopilotDialog.tsx`, opened by `TeamAutopilotsView.tsx`. Upstream: `autopilots/AutopilotDialog.tsx`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, signal, Text, untracked, View, type JSX, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpace, connectionMode, createAutopilotInSpace, credentials, refreshCurrentCredentials, updateAutopilotInSpace } from "../../state/appStore";
import { addAutopilotTriggerAction, updateAutopilotTriggerAction } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamAutopilotItem, TeamAutopilotTrigger } from "../../transport/types";
import { codeOf, messageOf } from "../../utils/errors";
import { PillButton, paint } from "../settings/SettingsKit";
import { AutopilotDialogConfigSidebar, executorEmployees, executorSquads, subscriberMembers, type AutopilotForm } from "./AutopilotDialogConfigSidebar";
import { GroupLabel, Segments, type OpenList } from "./AutopilotFormParts";
import { RichTextField } from "./RichTextField";
import { TeamDialogShell } from "./TeamDialogShell";
import { describeSchedule, newScheduleTimezone } from "./autopilotScheduleModel";
import { TEAM_AUTOPILOT_TEMPLATES, type TeamAutopilotTemplateDef } from "./autopilotTemplates";
import { nameOf } from "./employees/employeeDraft";

export { TEAM_AUTOPILOT_TEMPLATES, type TeamAutopilotTemplateDef } from "./autopilotTemplates";

const NEW_CRON = "0 9 * * *";

const blankForm = (): AutopilotForm => ({
  title: "",
  runbook: "",
  executor: null,
  projectId: "",
  mode: "create_issue",
  titleTemplate: "",
  subscribers: [],
  kind: "schedule",
  schedule: { cron: NEW_CRON, timezone: newScheduleTimezone() },
});

/** What it says takes the place of what is written; whoever is the only one that can do it is chosen. */
function withTemplate(form: AutopilotForm, template: TeamAutopilotTemplateDef): AutopilotForm {
  const employees = executorEmployees();
  const only = employees.length === 1 && executorSquads().length === 0 ? employees[0] : undefined;
  return {
    ...form,
    title: tr(template.titleKey),
    runbook: tr(template.promptKey),
    schedule: { ...form.schedule, cron: template.cron },
    executor: form.executor ?? (only ? { type: "employee", id: only.id, name: nameOf(only) } : null),
  };
}

const schedulesOf = (autopilot: TeamAutopilotItem | null): TeamAutopilotTrigger[] => (autopilot?.triggers ?? []).filter((trigger) => trigger.kind === "schedule");

function formOf(autopilot: TeamAutopilotItem): AutopilotForm {
  const schedules = schedulesOf(autopilot);
  const only = schedules.length === 1 ? schedules[0] : undefined;
  return {
    ...blankForm(),
    title: autopilot.name,
    runbook: autopilot.description ?? "",
    executor: autopilot.assignee_id
      ? { type: autopilot.assignee_type === "squad" ? "squad" : "employee", id: autopilot.assignee_id, name: autopilot.employee_name || autopilot.assignee_id }
      : null,
    projectId: autopilot.project_id ?? "",
    mode: autopilot.execution_mode ?? "create_issue",
    titleTemplate: autopilot.issue_title_template ?? "",
    subscribers: autopilot.subscribers?.map((subscriber) => subscriber.id) ?? [],
    ...(only?.cron_expression ? { schedule: { cron: only.cron_expression, timezone: only.timezone || newScheduleTimezone() } } : {}),
  };
}

const failureText = (err: unknown): string => tr(`teamAutopilots.errors.${codeOf(err) || "none"}`, messageOf(err));

export function AutopilotDialog(props: {
  open: () => boolean;
  editing?: () => TeamAutopilotItem | null;
  /** Begins with this list open. */
  focus?: () => "project" | null;
  initialTemplate?: () => TeamAutopilotTemplateDef | null;
  onOpenChange: (open: boolean) => void;
  onCreated?: (item: TeamAutopilotItem) => void;
  onUpdated?: (item: TeamAutopilotItem) => void;
}): JSX.Element {
  return (
    <If when={props.open()}>
      <AutopilotDialogInner
        // As it was when the dialog opened: the list may be read again meanwhile.
        editing={untracked(() => props.editing?.() ?? null)}
        focus={untracked(() => props.focus?.() ?? null)}
        initialTemplate={untracked(() => props.initialTemplate?.() ?? null)}
        onOpenChange={props.onOpenChange}
        onCreated={props.onCreated}
        onUpdated={props.onUpdated}
      />
    </If>
  );
}

function AutopilotDialogInner(props: {
  editing: TeamAutopilotItem | null;
  focus: "project" | null;
  initialTemplate: TeamAutopilotTemplateDef | null;
  onOpenChange: (open: boolean) => void;
  onCreated?: (item: TeamAutopilotItem) => void;
  onUpdated?: (item: TeamAutopilotItem) => void;
}): JSX.Element {
  const editing = untracked(() => props.editing);
  const begin = untracked(() => (editing ? formOf(editing) : props.initialTemplate ? withTemplate(blankForm(), props.initialTemplate) : blankForm()));
  const form = signal<AutopilotForm>(begin);
  const change = (patch: Partial<AutopilotForm>): void => form.set({ ...form(), ...patch });
  const view = signal<"blank" | "templates">("blank");
  const lists: OpenList = signal<string | null>(null);
  const busy = signal(false);
  const error = signal("");
  const showErrors = signal(false);
  const runbookFocused = signal(false);
  const runbookHeight = signal(180);
  const nameInput = signal<ViewRef | null>(null);
  const focus = editing ? untracked(() => props.focus) : null;
  // Its list can only stand beside a field that is there already.
  setTimeout(() => (focus ? lists.set(focus) : nameInput()?.focus()), focus ? 50 : 0);

  const schedules = schedulesOf(editing);
  const existing = schedules.length === 1 ? schedules[0]! : null;
  /** There was none, and one is wanted. */
  const scheduleAdded = signal(false);
  const hasSchedule = () => !editing || existing !== null || scheduleAdded();
  /** Written already, though the rest failed: a second try must not write it again (or add another one). */
  let written = "";

  const initial = JSON.stringify(begin);
  const dirty = () => scheduleAdded() || JSON.stringify(form()) !== initial;
  let asking = false;
  async function close(): Promise<void> {
    if (busy() || asking) return;
    if (dirty()) {
      asking = true;
      const leave = await requestConfirm({
        testID: "confirm-dialog",
        title: tr(editing ? "teamAutopilots.dialog.discardTitle" : "teamAutopilots.dialog.discardCreateTitle"),
        description: tr("teamAutopilots.dialog.discardDescription"),
        confirmLabel: tr("teamAutopilots.dialog.discardConfirm"),
        cancelLabel: tr("teamAutopilots.dialog.keepEditing"),
        destructive: true,
      });
      asking = false;
      if (!leave) return;
    }
    props.onOpenChange(false);
  }

  const titleMissing = () => form().title.trim() === "";
  const scheduleMissing = () => hasSchedule() && schedules.length < 2 && form().kind === "schedule" && !form().schedule.cron.trim();

  async function saveSchedule(autopilotId: string, cron: string, timezone: string): Promise<void> {
    const changed = existing ? cron !== (existing.cron_expression ?? "") || timezone !== (existing.timezone ?? "") : scheduleAdded();
    const key = JSON.stringify([cron, timezone]);
    if (!changed || written === key) return;
    const common = { mode: connectionMode(), creds: credentials(), autopilotId, refreshToken: refreshCurrentCredentials };
    if (existing) await updateAutopilotTriggerAction({ ...common, triggerId: existing.id, patch: { cron_expression: cron, timezone } });
    else await addAutopilotTriggerAction({ ...common, input: { kind: "schedule", cron_expression: cron, timezone } });
    written = key;
  }

  async function submit(): Promise<void> {
    if (busy() || view() !== "blank") return;
    const { title, runbook, executor, projectId, mode, titleTemplate, subscribers, kind, schedule } = form();
    if (titleMissing() || !executor || scheduleMissing()) {
      showErrors.set(true);
      return;
    }
    const [cron, timezone] = [schedule.cron.trim(), schedule.timezone.trim()];
    // The server refuses those who left the space. As long as nobody is known, they are sent as they are.
    const members = new Set(subscriberMembers().map((member) => member.user_id));
    const subscriberIds = members.size > 0 ? subscribers.filter((id) => members.has(id)) : subscribers;
    busy.set(true);
    error.set("");
    try {
      if (editing) {
        // First, so that nothing is saved when the expression or the zone is wrong.
        await saveSchedule(editing.id, cron, timezone);
        const updated = await updateAutopilotInSpace(
          editing.id,
          {
            title: title.trim(),
            description: runbook,
            assignee_type: executor.type,
            assignee_id: executor.id,
            project_id: projectId || null,
            execution_mode: mode,
            issue_title_template: titleTemplate,
            subscriber_ids: subscriberIds,
          },
          executor.name,
        );
        props.onOpenChange(false);
        showToast({ title: tr("teamAutopilots.dialog.updated"), tone: "success" });
        if (updated) props.onUpdated?.(updated);
      } else {
        const created = await createAutopilotInSpace(title.trim(), kind === "schedule" ? cron : "", {
          prompt: runbook,
          timezone,
          assignee_type: executor.type,
          assignee_id: executor.id,
          assignee_name: executor.name,
          project_id: projectId || null,
          execution_mode: mode,
          issue_title_template: titleTemplate || undefined,
          triggers: [kind === "schedule" ? { kind, cron_expression: cron, timezone } : { kind }],
          subscriber_ids: subscriberIds.length > 0 ? subscriberIds : undefined,
        });
        props.onOpenChange(false);
        showToast({ title: tr("teamAutopilots.dialog.created"), tone: "success" });
        if (created) props.onCreated?.(created);
      }
    } catch (err) {
      const text = failureText(err);
      error.set(written ? trVars("teamAutopilots.dialog.scheduleSavedOnly", { error: text }) : text);
    } finally {
      busy.set(false);
    }
  }

  const templateCard = (template: TeamAutopilotTemplateDef): JSX.Element => (
    <Button
      testID={`team-ap-dialog-tpl-${template.id}`}
      onPress={() => {
        form.set(withTemplate(form(), template));
        view.set("blank");
      }}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{
        flex: 1,
        minHeight: 132,
        flexDirection: "row",
        alignItems: "stretch",
        justifyContent: "flex-start",
        gap: SPACE["3"],
        padding: SPACE["4"],
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: paint.cardBorder(),
        backgroundColor: themeColor("settings-theme-card-bg", activeTheme().tokens.surfaceCard),
      }}
    >
      <View style={{ width: 32, height: 32, flexShrink: 0, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", backgroundColor: paint.chip() }}>
        <Icon name={template.icon} size={16} color={paint.primary()} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(template.titleKey)}</Text>
        <Text style={{ marginTop: 2, fontSize: FONT["13"], lineHeight: 19, color: paint.secondary(), numberOfLines: 3 }}>{tr(template.descKey)}</Text>
        <View style={{ marginTop: "auto", paddingTop: SPACE["3"], flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
          <Icon name="clock" size={12} color={paint.tertiary()} />
          <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{describeSchedule(template.cron) ?? template.cron}</Text>
        </View>
      </View>
    </Button>
  );

  return (
    <TeamDialogShell
      testID="team-create-autopilot-dialog"
      escapeId="team-create-autopilot-dialog"
      onClose={() => void close()}
      canDismiss={() => !busy()}
      onEscape={() => {
        if (lists() === null) return false;
        lists.set(null);
        return true;
      }}
      onSubmitShortcut={() => void submit()}
      cardStyle={() => ({
        width: 1070,
        maxWidth: "100%",
        height: 750,
        maxHeight: "97%",
        overflow: "hidden",
        borderRadius: RADIUS.xl,
        backgroundColor: themeColor("confirm-bg", activeTheme().tokens.surfaceElevated),
      })}
    >
      <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingVertical: SPACE["2.5"], paddingLeft: SPACE["5"], paddingRight: SPACE["3"], borderBottomWidth: 1, borderColor: paint.border() }}>
        <View style={{ width: 24, height: 24, flexShrink: 0, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", backgroundColor: paint.chip() }}>
          <Icon name="zap" size={13} color={paint.primary()} />
        </View>
        <Text style={{ flexShrink: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>
          {tr(editing ? "teamAutopilots.dialog.editTitle" : "teamAutopilots.dialog.createTitle")}
        </Text>
        <If when={activeSpace()?.name}>
          {(name) => (
            <>
              <Icon name="chevron-right" size={13} color={paint.tertiary()} />
              <Text style={{ minWidth: 0, flexShrink: 1, fontSize: FONT["13"], color: themeColor("cmd-palette-item-meta", activeTheme().tokens.textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
            </>
          )}
        </If>
        <View style={{ flex: 1 }} />
        <If when={!editing}>
          <Segments
            name={tr("teamAutopilots.dialog.start")}
            value={view()}
            options={[
              { value: "blank", label: tr("teamAutopilots.dialog.blank"), testID: "team-ap-dialog-mode-blank" },
              { value: "templates", label: tr("teamAutopilots.dialog.fromTemplate"), testID: "team-ap-dialog-mode-template" },
            ]}
            onChange={(next) => {
              lists.set(null);
              view.set(next);
            }}
          />
        </If>
        <Button
          testID="team-ap-dialog-close"
          accessibilityLabel={tr("teamAutopilots.dialog.close")}
          onPress={() => void close()}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ width: 28, height: 28, flexShrink: 0, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="x" size={16} color={paint.secondary()} />
        </Button>
      </View>

      <If
        when={view() === "blank"}
        else={
          <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingHorizontal: SPACE["6"], paddingVertical: SPACE["5"], gap: SPACE["3"] }}>
            {[0, 2, 4].map((from) => (
              <View style={{ flexDirection: "row", gap: SPACE["3"] }}>{TEAM_AUTOPILOT_TEMPLATES.slice(from, from + 2).map(templateCard)}</View>
            ))}
          </Scroll>
        }
      >
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <View style={{ flexShrink: 0, paddingHorizontal: SPACE["6"], paddingTop: SPACE["5"], paddingBottom: SPACE["3"] }}>
              <Input
                autoCorrect={false}
                ref={(node) => nameInput.set(node)}
                testID="team-new-autopilot-name"
                accessibilityLabel={tr("teamAutopilots.dialog.name")}
                maxLength={256}
                value={form().title}
                placeholder={tr("teamAutopilots.dialog.namePlaceholder")}
                onChange={({ value }) => change({ title: value })}
                style={{
                  padding: 0,
                  borderWidth: 0,
                  backgroundColor: "transparent",
                  fontSize: 22,
                  fontWeight: WEIGHT.semibold,
                  color: paint.primary(),
                  placeholderColor: themeColor("text-placeholder", activeTheme().tokens.textTertiary),
                }}
              />
              <If when={showErrors() && titleMissing()}>
                <Text testID="team-ap-title-missing" style={{ marginTop: SPACE["1.5"], fontSize: FONT.xs, color: paint.error() }}>{tr("teamAutopilots.dialog.titleRequired")}</Text>
              </If>
            </View>
            <View style={{ flexShrink: 0, paddingHorizontal: SPACE["6"] }}>
              <GroupLabel text={tr("teamAutopilots.dialog.runbook")} />
            </View>
            <View style={{ flex: 1, minHeight: 0, paddingHorizontal: SPACE["6"], paddingBottom: SPACE["6"] }}>
              <View
                // As high as its frame, so that a press anywhere in it begins to write.
                onLayout={({ bounds }) => runbookHeight.set(Math.max(180, Math.floor(bounds.size.height) - 2 * SPACE["3"] - 2))}
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflow: "hidden",
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: runbookFocused() ? themeColor("settings-source-meta", activeTheme().tokens.textTertiary) : paint.inputBorder(),
                  backgroundColor: themeColor("settings-input-bg", activeTheme().tokens.surfaceElevated),
                }}
              >
                <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
                  <RichTextField
                    testID="team-new-autopilot-runbook"
                    value={form().runbook}
                    placeholder={tr("teamAutopilots.dialog.runbookPlaceholder")}
                    minHeight={runbookHeight()}
                    onChange={(runbook) => change({ runbook })}
                    onFocus={() => runbookFocused.set(true)}
                    onBlur={() => runbookFocused.set(false)}
                  />
                </Scroll>
              </View>
            </View>
          </View>

          <AutopilotDialogConfigSidebar
            form={form()}
            onChange={change}
            editing={editing}
            schedules={schedules.length}
            hasSchedule={hasSchedule()}
            onAddSchedule={() => scheduleAdded.set(true)}
            showErrors={showErrors()}
            lists={lists}
          />
        </View>
      </If>

      <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["2"], paddingHorizontal: SPACE["5"], paddingVertical: SPACE["3"], borderTopWidth: 1, borderColor: paint.border() }}>
        <If when={error()}>
          {(text) => <Text testID="team-ap-dialog-error" style={{ flex: 1, minWidth: 0, textAlign: "right", fontSize: FONT.xs, color: paint.error(), numberOfLines: 2, textOverflow: "ellipsis" }}>{text()}</Text>}
        </If>
        <PillButton testID="team-ap-dialog-cancel" label={tr("teamAutopilots.common.cancel")} onPress={() => void close()} />
        <PillButton
          testID="team-new-autopilot-submit"
          tone="cta"
          loading={busy()}
          disabled={view() === "templates"}
          label={tr(editing ? "teamAutopilots.common.save" : "teamAutopilots.dialog.create")}
          onPress={() => void submit()}
        />
      </View>
    </TeamDialogShell>
  );
}
