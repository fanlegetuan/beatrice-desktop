/**
 * [INPUT]:  The statuses, members, digital employees and squads of the open Team space.
 * [OUTPUT]: What the pages about workflows share: names of statuses and handlers, the fields of a handoff, the text a
 *           digital employee gets, and where tasks go whose status a workflow does not have.
 * [POS]:    `src/features/team/`. Upstream: `workflows/WorkflowEditor.tsx`, `workflows/WorkflowMappingDialog.tsx`.
 */
import { Scroll, Text, View, effect, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSelect, type AppSelectOption } from "../../components/ui";
import { tr, trCount, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { spaceMembers, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceSquads } from "../../state/teamStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { previewWorkflowBrief } from "../../transport/teamP2/orgSpaceApi";
import type { TeamWorkflowItem } from "../../transport/types";
import { DialogActions, SettingsDialog } from "../settings/SettingsDialog";
import { Hint, PillButton, TextField, Waiting, paint } from "../settings/SettingsKit";
import { ColorDot, spaceErrorText } from "./space-settings/parts";
import { localizedStatusName } from "./statusNames";
import { isAgentHandler, type Handoff, type StepHandler } from "./workflowDraft";

export const workflowErrorKey = (code: string): string => `teamWorkflows.errors.${code}`;

export interface MappingPlan {
  required: Array<{ status_key: string; issue_count: number; suggested_status_key: string }>;
  unchanged?: Array<{ status_key: string; issue_count: number }>;
  total_issues?: number;
}

export const workflowName = (workflow: Pick<TeamWorkflowItem, "is_default" | "name">): string => (workflow.is_default ? tr("teamWorkflows.defaultName") : workflow.name);
export const joinNames = (names: readonly string[]): string => names.join(tr("teamWorkflows.listSeparator"));

const NOT_SET = "__not_set__";

export const statusOf = (key: string) => spaceStatuses().find((status) => status.key === key);
export const nameOf = (key: string): string => localizedStatusName(statusOf(key), key);
const statusOption = (key: string): AppSelectOption => ({ value: key, label: nameOf(key), dotColor: statusOf(key)?.color });

/** Who a step hands a task to; empty when nobody. */
export function handlerName(handler: StepHandler): string {
  const { type, id } = handler;
  if (type === "none") return "";
  if (type === "project_lead") return tr("teamWorkflows.handler.projectLead");
  if (type === "employee") return spaceEmployees().find((employee) => employee.id === id)?.display_name ?? id ?? "";
  if (type === "squad") return spaceSquads().find((squad) => squad.id === id)?.name ?? id ?? "";
  const member = spaceMembers().find((other) => other.user_id === id);
  return member?.display_name || member?.username || id || "";
}

export function BriefDialog(props: { workflowId: string; statusKey: string; handoff: Handoff; projectId?: string; onClose: () => void }): JSX.Element {
  const { workflowId, statusKey, handoff } = props;
  const brief = signal<string | null>(null);
  effect(() => {
    let live = true;
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) {
      brief.set(handoff.instructions || nameOf(statusKey));
      return;
    }
    previewWorkflowBrief(creds, workflowId, { status_key: statusKey, ...handoff, ...(props.projectId ? { project_id: props.projectId } : {}) }, refreshCurrentCredentials)
      .then((result) => live && brief.set(result.brief))
      .catch((err) => live && brief.set(spaceErrorText(err, workflowErrorKey)));
    return () => {
      live = false;
    };
  });
  return (
    <SettingsDialog
      testID="team-wf-brief"
      width={640}
      title={trVars("teamWorkflows.handoff.previewTitle", { status: nameOf(statusKey) })}
      onClose={props.onClose}
      actions={<PillButton testID="team-wf-brief-close" size="lg" label={tr("teamWorkflows.common.close")} onPress={props.onClose} />}
    >
      <Scroll style={{ maxHeight: 400, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.chip() }} contentStyle={{ padding: SPACE["4"] }}>
        <If when={brief() !== null} else={<Waiting text="" />}>
          <View selectable>
            <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, lineHeight: 20, color: paint.primary() }}>{brief() ?? ""}</Text>
          </View>
        </If>
      </Scroll>
    </SettingsDialog>
  );
}

export function MappingDialog(props: { plan: MappingPlan; name: string; /** The project that gets another workflow; without one, a workflow is saved. */ project?: string; targets: readonly string[]; busy: boolean; onClose: () => void; onConfirm: (mapping: Record<string, string>) => void }): JSX.Element {
  const { plan, targets } = props;
  const mapping = signal<Record<string, string>>(
    Object.fromEntries(plan.required.map((row) => [row.status_key, targets.includes(row.suggested_status_key) ? row.suggested_status_key : (targets[0] ?? "")])),
  );
  const count = (rows: readonly { issue_count: number }[]) => rows.reduce((sum, row) => sum + row.issue_count, 0);
  const moving = count(plan.required);
  const unchanged = plan.unchanged ?? [];
  const staying = count(unchanged);
  const complete = () => plan.required.every((row) => mapping()[row.status_key]);
  return (
    <SettingsDialog
      testID="team-wf-mapping-dialog"
      width={560}
      title={
        props.project
          ? trVars("teamWorkflows.mapping.switchTitle", { project: props.project, workflow: props.name })
          : trVars("teamWorkflows.mapping.editTitle", { workflow: props.name })
      }
      desc={
        props.project
          ? trCount("teamWorkflows.mapping.switchDescription", plan.total_issues ?? moving + staying, { project: props.project, workflow: props.name })
          : tr("teamWorkflows.mapping.editDescription")
      }
      busy={props.busy}
      onClose={props.onClose}
      actions={
        <DialogActions
          testID="team-wf-mapping"
          cancel={tr("teamWorkflows.common.cancel")}
          submit={props.project ? (moving > 0 ? trCount("teamWorkflows.mapping.confirmCount", moving) : tr("teamWorkflows.mapping.confirmPlain")) : trCount("teamWorkflows.mapping.confirmSaveCount", moving)}
          busy={props.busy}
          disabled={!complete()}
          onCancel={props.onClose}
          onSubmit={() => props.onConfirm(mapping())}
        />
      }
    >
      <If when={plan.required.length > 0}>
        <View style={{ gap: SPACE["2"] }}>
        <Hint text={trCount("teamWorkflows.mapping.needsMapping", moving)} />
        {plan.required.map((row) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <View style={{ width: 176, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <ColorDot color={statusOf(row.status_key)?.color} />
              <Text style={{ flexShrink: 1, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(row.status_key)}</Text>
              <Hint text={trCount("teamWorkflows.mapping.issues", row.issue_count)} />
            </View>
            <Icon name="arrow-right" size={14} color={paint.secondary()} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <AppSelect
                testID={`team-wf-mapping-${row.status_key}`}
                accessibilityLabel={nameOf(row.status_key)}
                triggerStyle={{ width: "100%" }}
                value={mapping()[row.status_key] ?? ""}
                options={targets.map(statusOption)}
                onChange={(value) => mapping.set({ ...mapping(), [row.status_key]: value })}
              />
            </View>
          </View>
        ))}
        </View>
      </If>
      <If when={staying > 0 || plan.required.length === 0}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2.5"], borderRadius: RADIUS.lg, backgroundColor: paint.chip() }}>
          <Icon name="check" size={14} color={paint.primary()} />
          <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary() }}>
            {staying > 0
              ? trCount("teamWorkflows.mapping.unchanged", staying, { statuses: joinNames(unchanged.map((row) => nameOf(row.status_key))) })
              : tr("teamWorkflows.mapping.nothingMoves")}
          </Text>
        </View>
      </If>
      <Hint text={tr(props.project ? "teamWorkflows.mapping.switchNote" : "teamWorkflows.mapping.noHandoff")} />
    </SettingsDialog>
  );
}

export function RadioDot(props: { on: boolean }): JSX.Element {
  return (
    <View style={{ width: 16, height: 16, marginTop: 2, flexShrink: 0, borderRadius: 8, borderWidth: 1, borderColor: props.on ? paint.primary() : paint.border(), alignItems: "center", justifyContent: "center" }}>
      <If when={props.on}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: paint.primary() }} />
      </If>
    </View>
  );
}

type Mode = "none" | "employee" | "member";
const modeOf = (handler: StepHandler): Mode => (isAgentHandler(handler.type) ? "employee" : handler.type === "none" ? "none" : "member");

export function HandoffFields(props: {
  stepId: string;
  handoff: Handoff;
  targets: readonly string[];
  /** The step that follows when none is chosen. */
  next: string;
  canEdit: boolean;
  onPatch: (patch: Partial<Handoff>) => void;
  onPreview?: () => void;
}): JSX.Element {
  const mode = () => modeOf(props.handoff.handler);
  const people = (): AppSelectOption[] =>
    mode() === "employee"
      ? [
          ...spaceEmployees().filter((employee) => !employee.archived_at).map((employee) => ({ value: `employee:${employee.id}`, label: employee.display_name, group: tr("teamIssues.assignee.employees") })),
          ...spaceSquads().filter((squad) => !squad.archived_at).map((squad) => ({ value: `squad:${squad.id}`, label: squad.name, group: tr("teamIssues.assignee.squads") })),
        ]
      : [
          { value: "project_lead:", label: tr("teamWorkflows.handler.projectLead") },
          ...spaceMembers().map((member) => ({ value: `member:${member.user_id}`, label: member.display_name || member.username || member.user_id })),
        ];
  const chosen = () => {
    const { type, id } = props.handoff.handler;
    return type === "project_lead" ? "project_lead:" : id ? `${type}:${id}` : "";
  };
  const way = (kind: "next" | "back") => {
    const field = kind === "next" ? "next_status_key" : "back_status_key";
    const unset = () => (kind === "next" && props.next ? trVars("teamWorkflows.handoff.nextDefault", { status: props.next }) : tr("teamWorkflows.handoff.notSet"));
    return (
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0, gap: 6 }}>
        <Hint text={tr(`teamWorkflows.handoff.${kind}`)} color={paint.primary()} />
        <AppSelect
          testID={`team-wf-handoff-${kind}`}
          optionTestIDPrefix={`team-wf-handoff-${kind}-`}
          accessibilityLabel={tr(`teamWorkflows.handoff.${kind}`)}
          triggerStyle={{ width: "100%" }}
          disabled={!props.canEdit}
          value={props.handoff[field] ?? NOT_SET}
          options={[{ value: NOT_SET, label: unset() }, ...props.targets.filter((key) => key !== props.stepId).map(statusOption)]}
          onChange={(value) => props.onPatch({ [field]: value === NOT_SET ? undefined : value })}
        />
      </View>
    );
  };
  return (
    <View style={{ gap: SPACE["4"] }}>
      <View role="radiogroup" accessibilityLabel={tr("teamWorkflows.handoff.to")} style={{ gap: 6 }}>
        <Each of={["none", "employee", "member"] as const} key={(value) => value}>
          {(value) => {
            const on = () => mode() === value();
            return (
              <View style={{ borderRadius: RADIUS.lg, borderWidth: 1, borderColor: on() ? paint.secondary() : paint.border() }}>
                <Button
                  testID={`team-wf-handoff-mode-${value()}`}
                  role="radio"
                  accessibilityState={{ checked: on() }}
                  disabled={!props.canEdit}
                  onPress={() => !on() && props.onPatch({ handler: { type: value() } })}
                  style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2.5"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2.5"] }}
                >
                  <RadioDot on={on()} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamWorkflows.handoff.mode.${value()}`)}</Text>
                    <Hint text={tr(`teamWorkflows.handoff.modeHint.${value()}`)} />
                  </View>
                </Button>
                <If when={on() && value() !== "none"}>
                  <View style={{ paddingLeft: 36, paddingRight: SPACE["3"], paddingBottom: SPACE["3"] }}>
                    <AppSelect
                      testID="team-wf-handler-select"
                      optionTestIDPrefix="team-wf-handler-"
                      accessibilityLabel={tr(`teamWorkflows.handoff.${mode() === "employee" ? "pickEmployee" : "pickMember"}`)}
                      placeholder={tr(`teamWorkflows.handoff.${mode() === "employee" ? "pickEmployee" : "pickMember"}`)}
                      triggerStyle={{ width: "100%" }}
                      disabled={!props.canEdit}
                      value={chosen()}
                      options={people()}
                      onChange={(next) => {
                        const at = next.indexOf(":");
                        const id = next.slice(at + 1);
                        props.onPatch({ handler: { type: next.slice(0, at) as StepHandler["type"], ...(id ? { id } : {}) } });
                      }}
                    />
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>
      <If when={mode() === "employee"}>
        <View style={{ gap: 6 }}>
          <Hint text={tr("teamWorkflows.handoff.instructions")} color={paint.primary()} />
          <TextField
            testID="team-wf-handoff-instructions"
            label={tr("teamWorkflows.handoff.instructions")}
            lines={4}
            maxLength={8000}
            disabled={!props.canEdit}
            value={props.handoff.instructions}
            placeholder={tr("teamWorkflows.handoff.instructionsPlaceholder")}
            onChange={(instructions) => props.onPatch({ instructions })}
          />
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["3"] }}>
          {way("next")}
          {way("back")}
        </View>
        <If when={props.onPreview}>
          {(preview) => (
            <View style={{ flexDirection: "row" }}>
              <Button testID="team-wf-handoff-preview" onPress={() => preview()()}>
                <Hint text={tr("teamWorkflows.handoff.previewBrief")} />
              </Button>
            </View>
          )}
        </If>
      </If>
    </View>
  );
}
