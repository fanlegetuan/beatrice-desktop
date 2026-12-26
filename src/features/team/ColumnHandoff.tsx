/**
 * [INPUT]:  A project, the workflow it uses and one of its steps.
 * [OUTPUT]: `ColumnHandoff`: who gets a task that enters a column of the board, at its head; pressed, it opens the form.
 *           `WorkflowFlowPanel`: all steps with the same form. A change to a workflow that other projects use too asks
 *           whether it is for all of them or for this project only.
 * [POS]:    `src/features/team/`. Upstream: `workflows/ColumnHandoff.tsx`, `workflows/WorkflowFlowPanel.tsx`.
 */
import { Scroll, Text, View, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr, trCount, trVars } from "../../i18n";
import { activeSpace, connectionMode, credentials } from "../../state/appStore";
import { saveStepHandoff } from "../../state/projectWorkflowStore";
import { spaceProjects } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamProjectDetail, TeamWorkflowItem } from "../../transport/types";
import { SettingsDialog } from "../settings/SettingsDialog";
import { Hint, PillButton, RoundIconButton, paint } from "../settings/SettingsKit";
import { TeamDialogShell } from "./TeamDialogShell";
import { TeamAvatarBadge } from "./TeamNavBits";
import { BriefDialog, HandoffFields, RadioDot, handlerName, joinNames, nameOf, statusOf, workflowErrorKey, workflowName } from "./WorkflowParts";
import { ColorDot, showSpaceError } from "./space-settings/parts";
import { canEditWorkflow, canManageSpace } from "./spaceSettingsModel";
import { NEVER_HANDS_OFF, NO_HANDOFF, handlerActor, handoffAt, missingHandlerId, sameHandoff, stepAfter, type Handoff } from "./workflowDraft";

const me = (): string | undefined => (connectionMode() === "demo" ? "usr-demo-1" : credentials()?.userId);

export const canEditFlow = (workflow: TeamWorkflowItem): boolean => canEditWorkflow(workflow, activeSpace()?.role, me());

/** Admins of the space and the lead of the project choose its workflow. */
export const canManageProjectFlow = (project: TeamProjectDetail): boolean =>
  canManageSpace(activeSpace()?.role) || (project.lead_type === "member" && Boolean(project.lead_id) && project.lead_id === me());

interface Flow {
  workflow: TeamWorkflowItem;
  project: TeamProjectDetail;
}

/** Who a step hands on to, with the lead of the project by name; empty when nobody. */
export function whoGets(flow: Flow, handoff: Handoff | null): { label: string; name: string; type: "member" | "employee" | "squad" } | null {
  if (!handoff || handoff.handler.type === "none") return null;
  const actor = handlerActor(handoff.handler, flow.project);
  if (!actor) return { label: tr("teamWorkflows.handler.projectLead"), name: "", type: "member" };
  const name = handlerName(actor) || flow.project.lead_name;
  return { label: handoff.handler.type === "project_lead" ? trVars("teamWorkflows.handler.projectLeadNamed", { name }) : name, name, type: actor.type };
}

/** The other projects that use the workflow, and three of them by name. */
function sharing(flow: Flow): { count: number; label: string } {
  const others = spaceProjects().filter((project) => project.id !== flow.project.id && (flow.workflow.project_ids ?? []).includes(project.id));
  const names = joinNames(others.slice(0, 3).map((project) => project.name));
  return { count: others.length, label: others.length > 3 ? trVars("teamWorkflows.handoff.scopeMore", { names, count: others.length }) : names };
}

function ScopeChoice(props: { value: "all" | "project"; title: string; hint: string; on: boolean; onPress: () => void }): JSX.Element {
  return (
    <Button
      testID={`team-handoff-scope-${props.value}`}
      role="radio"
      accessibilityState={{ checked: props.on }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2.5"], padding: SPACE["2"], borderRadius: RADIUS.md, backgroundColor: props.on ? paint.elevated() : "transparent" }}
    >
      <RadioDot on={props.on} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.title}</Text>
        <Hint text={props.hint} />
      </View>
    </Button>
  );
}

function HandoffForm(props: Flow & { statusKey: string; onSaved?: () => void }): JSX.Element {
  const { statusKey } = props;
  const flow = (): Flow => ({ workflow: props.workflow, project: props.project });
  const saved = () => handoffAt(props.workflow, statusKey) ?? NO_HANDOFF;
  const draft = signal<Handoff>(untracked(saved));
  const scope = signal<"all" | "project">("all");
  const busy = signal(false);
  const preview = signal<Handoff | null>(null);
  let before = JSON.stringify(untracked(saved));
  // What somebody else saved is what editing starts from again.
  effect(() => {
    const now = JSON.stringify(saved());
    if (now === before) return;
    before = now;
    draft.set(JSON.parse(now) as Handoff);
  });
  const canEdit = () => canEditFlow(props.workflow);
  const dirty = () => !sameHandoff(draft(), saved());
  const asks = () => canEdit() && canManageProjectFlow(props.project) && dirty() && !props.workflow.is_default && sharing(flow()).count > 0;
  const steps = () => props.workflow.steps.map((step) => ({ id: step.status_key, status_key: step.status_key }));
  const next = () => {
    const step = stepAfter(steps(), statusKey);
    return step && "status_key" in step ? nameOf(step.status_key) : "";
  };
  async function save(): Promise<void> {
    if (busy() || !dirty()) return;
    const copyFor = asks() && scope() === "project" ? props.project : undefined;
    busy.set(true);
    try {
      const changed = await saveStepHandoff(props.workflow, statusKey, draft(), copyFor);
      showToast({ title: copyFor ? trVars("teamWorkflows.handoff.savedCopy", { workflow: changed.name, project: copyFor.name }) : tr("teamWorkflows.handoff.saved"), tone: "success" });
      scope.set("all");
      props.onSaved?.();
    } catch (err) {
      showSpaceError("saveHandoff", err, workflowErrorKey);
    } finally {
      busy.set(false);
    }
  }
  return (
    <View testID={`team-handoff-form-${statusKey}`} style={{ gap: SPACE["4"] }}>
      <HandoffFields
        stepId={statusKey}
        handoff={draft()}
        targets={props.workflow.steps.map((step) => step.status_key)}
        next={next()}
        canEdit={canEdit() && !busy()}
        onPatch={(patch) => draft.set({ ...draft(), ...patch })}
        onPreview={() => preview.set(draft())}
      />
      <If when={asks()}>
        <View role="radiogroup" accessibilityLabel={tr("teamWorkflows.handoff.scopeQuestion")} style={{ gap: SPACE["1"], padding: SPACE["2"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.chip() }}>
          <Hint text={tr("teamWorkflows.handoff.scopeQuestion")} />
          <ScopeChoice
            value="all"
            title={trVars("teamWorkflows.handoff.scopeAll", { workflow: workflowName(props.workflow), count: sharing(flow()).count + 1 })}
            hint={trVars("teamWorkflows.handoff.scopeAllHint", { projects: joinNames([props.project.name, sharing(flow()).label]) })}
            on={scope() === "all"}
            onPress={() => scope.set("all")}
          />
          <ScopeChoice
            value="project"
            title={trVars("teamWorkflows.handoff.scopeProject", { project: props.project.name })}
            hint={trVars("teamWorkflows.handoff.scopeProjectHint", { copy: `${workflowName(props.workflow)} (${props.project.name})`, project: props.project.name })}
            on={scope() === "project"}
            onPress={() => scope.set("project")}
          />
        </View>
      </If>
      <If when={canEdit()} else={<Hint text={tr("teamWorkflows.handoff.readOnly")} />}>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
          <If when={dirty()}>
            <PillButton testID="team-handoff-cancel" size="sm" label={tr("teamWorkflows.common.cancel")} disabled={busy()} onPress={() => draft.set(saved())} />
          </If>
          <PillButton testID="team-handoff-save" size="sm" tone="primary" label={tr("teamWorkflows.common.save")} loading={busy()} disabled={!dirty() || missingHandlerId(draft().handler) || busy()} onPress={() => void save()} />
        </View>
      </If>
      <If when={preview()}>
        {(handoff) => <BriefDialog workflowId={props.workflow.id} projectId={props.project.id} statusKey={statusKey} handoff={handoff()} onClose={() => preview.set(null)} />}
      </If>
    </View>
  );
}

/** At the head of a column of the project's board; nothing where nobody gets the task and the user may not change it. */
export function ColumnHandoff(props: Flow & { statusKey: string; /** The pointer is on the column. */ hovered: boolean }): JSX.Element {
  const open = signal(false);
  const flow = (): Flow => ({ workflow: props.workflow, project: props.project });
  const step = () => (NEVER_HANDS_OFF.has(props.statusKey) ? null : handoffAt(props.workflow, props.statusKey));
  const who = () => whoGets(flow(), step());
  const belongs = () => {
    const { count, label } = sharing(flow());
    const workflow = workflowName(props.workflow);
    return count > 0 ? trVars("teamWorkflows.handoff.scopeLineShared", { workflow, projects: label }) : trVars("teamWorkflows.handoff.scopeLine", { workflow });
  };
  return (
    <If when={step() && (who() || canEditFlow(props.workflow))}>
      <Button
        testID={`team-column-handoff-${props.statusKey}`}
        accessibilityLabel={who() ? trVars("teamWorkflows.handsOffTo", { name: who()!.label }) : tr("teamWorkflows.handoff.add")}
        tooltip={who() ? beatriceTooltip(trVars("teamWorkflows.handsOffTo", { name: who()!.label })) : undefined}
        onPress={() => open.set(true)}
        hoverStyle={{ backgroundColor: paint.hover() }}
        focusVisibleStyle={{ opacity: 1 }}
        style={{
          flexShrink: 1,
          minWidth: 0,
          maxWidth: 104,
          height: 20,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1"],
          paddingLeft: who()?.name ? 2 : 6,
          paddingRight: SPACE["2"],
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: who() ? paint.border() : "transparent",
          opacity: who() || props.hovered || open() ? 1 : 0,
        }}
      >
        <If when={who()} else={<Icon name="plus" size={11} color={paint.tertiary()} />}>
          {(actor) => (
            <If when={actor().name}>
              <View style={{ transform: [{ scale: 0.7 }] }}>
                <TeamAvatarBadge size="sm" kind={actor().type} name={actor().name} />
              </View>
            </If>
          )}
        </If>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["11"], color: who() ? paint.secondary() : paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
          {who() ? who()!.name || who()!.label : tr("teamWorkflows.handoff.add")}
        </Text>
      </Button>
      <If when={open()}>
        <SettingsDialog
          testID="team-column-handoff-dialog"
          width={448}
          title={trVars("teamWorkflows.handoff.title", { status: nameOf(props.statusKey) })}
          desc={belongs()}
          onClose={() => open.set(false)}
          actions={<PillButton testID="team-column-handoff-close" size="sm" label={tr("teamWorkflows.common.close")} onPress={() => open.set(false)} />}
        >
          <HandoffForm workflow={props.workflow} project={props.project} statusKey={props.statusKey} onSaved={() => open.set(false)} />
        </SettingsDialog>
      </If>
    </If>
  );
}

/** The whole workflow of a project at the right edge: a line per step, which opens to its form. */
export function WorkflowFlowPanel(props: Flow & { onClose: () => void }): JSX.Element {
  const expanded = signal<string | null>(null);
  const users = () => (props.workflow.project_ids ?? []).length;
  return (
    <TeamDialogShell
      testID="team-workflow-flow"
      escapeId="team-workflow-flow"
      onClose={props.onClose}
      overlayStyle={() => ({ alignItems: "flex-end", justifyContent: "flex-start", padding: 0 })}
      cardStyle={() => ({ width: 440, maxWidth: "100%", height: "100%", borderRadius: 0, padding: SPACE["5"], gap: SPACE["4"] })}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"] }}>
        <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
          <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.medium, color: paint.primary() }}>{trVars("teamWorkflows.flow.title", { workflow: workflowName(props.workflow) })}</Text>
          <Hint size={FONT["13"]} text={users() > 1 ? trCount("teamWorkflows.flow.scopeShared", users()) : tr("teamWorkflows.flow.scopeOwn")} />
        </View>
        <RoundIconButton testID="team-workflow-flow-close" icon="x" size={28} iconSize={15} label={tr("teamWorkflows.common.close")} onPress={props.onClose} />
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 6 }}>
        <Each of={props.workflow.steps} key={(step) => step.status_key}>
          {(step) => {
            const key = step().status_key;
            const accepts = !NEVER_HANDS_OFF.has(key);
            const who = () => whoGets({ workflow: props.workflow, project: props.project }, handoffAt(props.workflow, key));
            const open = () => accepts && expanded() === key;
            return (
              <View style={{ borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border() }}>
                <Button
                  testID={`team-flow-step-${key}`}
                  disabled={!accepts}
                  accessibilityState={{ expanded: open() }}
                  onPress={() => expanded.set(open() ? null : key)}
                  style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}
                >
                  <ColorDot color={statusOf(key)?.color} />
                  <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(key)}</Text>
                  <Hint text={who()?.label ?? tr(accepts ? "teamWorkflows.handler.none" : "teamWorkflows.flow.noHandoffHere")} />
                  <If when={accepts}>
                    <Icon name={open() ? "chevron-down" : "chevron-right"} size={14} color={paint.secondary()} />
                  </If>
                </Button>
                <If when={open()}>
                  <View style={{ padding: SPACE["3"], borderTopWidth: 1, borderColor: paint.border() }}>
                    <HandoffForm workflow={props.workflow} project={props.project} statusKey={key} />
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </Scroll>
    </TeamDialogShell>
  );
}
