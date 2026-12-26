/**
 * [INPUT]:  A project of the open Team space.
 * [OUTPUT]: The workflow it uses, with a menu: see all its steps, choose another one, manage them. Before another one is
 *           used, it is shown which tasks need a new status.
 * [POS]:    `src/features/team/`, a row of `ProjectPropertiesDrawer`. Upstream: `workflows/ProjectWorkflowRow.tsx`.
 */
import { Scroll, Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, beatriceTooltip, showToast } from "../../components/ui";
import { tr, trCount } from "../../i18n";
import { activeSpace, activeSpaceId, openTeamSpaceSettings } from "../../state/appStore";
import { planProjectWorkflow, switchProjectWorkflow } from "../../state/projectWorkflowStore";
import { spaceStatuses, spaceWorkflows } from "../../state/teamSpaceSettingsStore";
import { spaceProjects } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamProjectDetail, TeamWorkflowItem } from "../../transport/types";
import { Chip, FullDivider, Hint, paint } from "../settings/SettingsKit";
import { WorkflowFlowPanel, canManageProjectFlow } from "./ColumnHandoff";
import { MappingDialog, joinNames, workflowErrorKey, workflowName, type MappingPlan } from "./WorkflowParts";
import { showSpaceError } from "./space-settings/parts";
import { canManageSpace } from "./spaceSettingsModel";
import { handoffCount, projectWorkflow } from "./workflowDraft";

export function ProjectWorkflowRow(props: { project: TeamProjectDetail }): JSX.Element {
  const menuOpen = signal(false);
  const flowOpen = signal(false);
  const busy = signal(false);
  const pending = signal<{ workflow: TeamWorkflowItem; plan: MappingPlan } | null>(null);
  const current = () => projectWorkflow(spaceWorkflows(), props.project);
  const name = () => (current() ? workflowName(current()!) : tr("teamWorkflows.defaultName"));
  const summary = (workflow: TeamWorkflowItem) =>
    [trCount("teamWorkflows.settings.statuses", workflow.steps.length), handoffCount(workflow) > 0 ? trCount("teamWorkflows.settings.handoffs", handoffCount(workflow)) : ""].filter(Boolean).join(" · ");
  const users = (workflow: TeamWorkflowItem) => {
    const names = spaceProjects().filter((project) => (workflow.project_ids ?? []).includes(project.id)).map((project) => project.name);
    return names.length > 0 ? tr("teamWorkflows.project.usedByShort").replace("{names}", joinNames(names)) : tr("teamWorkflows.project.usedByNobody");
  };
  const idOf = (workflow: TeamWorkflowItem) => (workflow.is_default ? null : workflow.id);

  async function choose(workflow: TeamWorkflowItem): Promise<void> {
    menuOpen.set(false);
    if (busy() || workflow.id === current()?.id) return;
    busy.set(true);
    try {
      pending.set({ workflow, plan: await planProjectWorkflow(props.project.id, idOf(workflow)) });
    } catch (err) {
      showSpaceError("planWorkflow", err, workflowErrorKey);
    } finally {
      busy.set(false);
    }
  }
  async function apply(mapping: Record<string, string>): Promise<void> {
    const wanted = pending();
    if (!wanted || busy()) return;
    busy.set(true);
    try {
      const moved = await switchProjectWorkflow(props.project.id, idOf(wanted.workflow), wanted.plan.required.length > 0 ? mapping : undefined);
      showToast({ title: trCount("teamWorkflows.mapping.switched", moved, { project: props.project.name, workflow: workflowName(wanted.workflow) }), tone: "success" });
      pending.set(null);
    } catch (err) {
      showSpaceError("switchWorkflow", err, workflowErrorKey);
    } finally {
      busy.set(false);
    }
  }
  const targets = (workflow: TeamWorkflowItem) =>
    workflow.is_default ? spaceStatuses().flatMap((status) => (status.key && !status.archived_at ? [status.key] : [])) : workflow.steps.map((step) => step.status_key);
  const item = (testID: string, label: string, onPress: () => void) => (
    <Button testID={testID} onPress={onPress} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 32, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}>
      <Text style={{ fontSize: FONT["13"], color: paint.primary() }}>{label}</Text>
    </Button>
  );

  return (
    <View style={{ flex: 1, minWidth: 0, flexDirection: "row" }}>
      <AppPopover
        testID="team-proj-workflow-popover"
        open={menuOpen()}
        onOpenChange={({ open }) => menuOpen.set(open)}
        placement="bottom"
        align="end"
        popupStyle={{ width: 320, padding: SPACE["1"], gap: 2 }}
        trigger={
          <Button
            testID="team-proj-prop-workflow"
            accessibilityLabel={`${tr("teamWorkflows.project.label")}: ${name()}`}
            tooltip={current() && handoffCount(current()!) > 0 ? beatriceTooltip(`${name()} · ${trCount("teamWorkflows.settings.handoffs", handoffCount(current()!))}`) : undefined}
            disabled={busy()}
            onPress={() => menuOpen.set(!menuOpen())}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ flexShrink: 1, minWidth: 0, height: 26, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border() }}
          >
            <Icon name="workflow" size={13} color={paint.secondary()} />
            <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
            <Icon name="chevron-down" size={12} color={paint.tertiary()} />
          </Button>
        }
      >
        <If when={current()}>
          {item("team-proj-workflow-view", tr("teamWorkflows.menu.viewFlow"), () => {
            menuOpen.set(false);
            flowOpen.set(true);
          })}
        </If>
        <If when={canManageProjectFlow(props.project)}>
          <FullDivider />
          <View style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"] }}>
            <Hint text={tr("teamWorkflows.project.pickerTitle")} />
          </View>
          <Scroll style={{ maxHeight: 300 }}>
            <Each of={spaceWorkflows()} key={(workflow) => workflow.id}>
              {(workflow) => (
                <Button
                  testID={`team-proj-prop-workflow-opt-${workflow().id}`}
                  accessibilityState={{ selected: workflow().id === current()?.id }}
                  onPress={() => void choose(workflow())}
                  hoverStyle={{ backgroundColor: paint.hover() }}
                  style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["2"], borderRadius: RADIUS.md }}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                      <Text style={{ flexShrink: 1, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{workflowName(workflow())}</Text>
                      <If when={workflow().is_default}>
                        <Chip text={tr("teamWorkflows.project.defaultBadge")} />
                      </If>
                    </View>
                    <Hint text={summary(workflow())} />
                    <Hint text={users(workflow())} />
                  </View>
                  <If when={workflow().id === current()?.id}>
                    <Icon name="check" size={14} color={paint.primary()} />
                  </If>
                </Button>
              )}
            </Each>
          </Scroll>
        </If>
        <If when={canManageSpace(activeSpace()?.role)}>
          <FullDivider />
          {item("team-proj-workflow-manage", tr("teamWorkflows.project.manage"), () => {
            menuOpen.set(false);
            openTeamSpaceSettings(activeSpaceId(), "workflows");
          })}
        </If>
      </AppPopover>
      <If when={flowOpen() ? current() : null}>{(workflow) => <WorkflowFlowPanel workflow={workflow()} project={props.project} onClose={() => flowOpen.set(false)} />}</If>
      <If when={pending()}>
        {(wanted) => (
          <MappingDialog
            plan={wanted().plan}
            name={workflowName(wanted().workflow)}
            project={props.project.name}
            targets={targets(wanted().workflow)}
            busy={busy()}
            onClose={() => pending.set(null)}
            onConfirm={(mapping) => void apply(mapping)}
          />
        )}
      </If>
    </View>
  );
}
