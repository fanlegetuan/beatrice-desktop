/**
 * [INPUT]:  The workflows of a Team space and the projects that use them.
 * [OUTPUT]: The page "workflows": the list with the way a task takes, the library of statuses, and in their place the editor.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `WorkflowsSettings.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { AppPopover, beatriceTooltip } from "../../../components/ui";
import { tr, trCount } from "../../../i18n";
import { spaceStatuses, spaceWorkflows } from "../../../state/teamSpaceSettingsStore";
import { spaceProjects } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import type { TeamWorkflowItem } from "../../../transport/types";
import { Card, FullDivider, Hint, Section, paint } from "../../settings/SettingsKit";
import { WORKFLOW_TEMPLATES, visibleWorkflowChain } from "../spaceSettingsModel";
import { localizedStatusName } from "../statusNames";
import { StatusLibrary } from "./StatusLibrary";
import { handlerName } from "../WorkflowParts";
import { WorkflowEditor, type WorkflowTarget } from "./WorkflowEditor";
import { ColorDot } from "./parts";

/** The way a task takes; "blocked" and closed statuses lie beside it. */
function StepChain(props: { workflow: TeamWorkflowItem }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["1"], rowGap: 6 }}>
      <Each of={visibleWorkflowChain(props.workflow, spaceStatuses())} key={(step) => step.status_key}>
        {(step, index) => {
          const who = () => handlerName({ type: step().handler_type as "none", id: step().handler_id });
          return (
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <If when={index() > 0}>
                <Icon name="chevron-right" size={12} color={paint.secondary()} />
              </If>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border() }}>
                <ColorDot color={step().status?.color} />
                <Hint text={localizedStatusName(step().status, step().status_key)} color={paint.primary()} />
                <If when={who()}>{(name) => <Hint text={`· ${name()}`} />}</If>
              </View>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

function NewWorkflowMenu(props: { onPick: (target: WorkflowTarget) => void }): JSX.Element {
  const open = signal(false);
  const pick = (target: WorkflowTarget) => {
    open.set(false);
    props.onPick(target);
  };
  const ctaText = () => themeColor("accent-pure-cta-fg", activeTheme().tokens.accentFg);
  const item = (testID: string, icon: "plus" | "layout-template", title: string, summary: string | null, target: WorkflowTarget) => (
    <Button
      testID={testID}
      onPress={() => pick(target)}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"], paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["2"], borderRadius: RADIUS.lg }}
    >
      <View style={{ marginTop: 2 }}>
        <Icon name={icon} size={14} color={paint.secondary()} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: summary ? WEIGHT.medium : WEIGHT.normal, color: paint.primary() }}>{title}</Text>
        <If when={summary}>{(text) => <Hint text={text()} />}</If>
      </View>
    </Button>
  );
  return (
    <AppPopover
      testID="team-wf-new-popover"
      open={open()}
      onOpenChange={({ open: next }) => open.set(next)}
      placement="bottom"
      align="end"
      offset={6}
      popupStyle={{ width: 288, padding: SPACE["1.5"], borderRadius: RADIUS.xl }}
      trigger={
        <Button
          testID="team-wf-new-menu-trigger"
          style={{ height: 28, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: SPACE["3"], borderRadius: RADIUS.full, backgroundColor: themeColor("accent-cta-bg-pure", activeTheme().tokens.accentBg) }}
        >
          <Icon name="plus" size={14} color={ctaText()} />
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: ctaText() }}>{tr("teamWorkflows.settings.new")}</Text>
          <Icon name="chevron-down" size={12} color={ctaText()} />
        </Button>
      }
    >
      <View>
        {item("team-wf-new-blank", "plus", tr("teamWorkflows.settings.newBlank"), null, { kind: "new" })}
        <View style={{ height: 1, marginVertical: SPACE["1"], backgroundColor: paint.border() }} />
        <View style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"] }}>
          <Hint text={tr("teamWorkflows.settings.fromTemplate")} color={paint.tertiary()} />
        </View>
        {WORKFLOW_TEMPLATES.map((template) =>
          item(
            `team-wf-template-${template.id}`,
            "layout-template",
            tr(`teamWorkflows.templates.${template.id}.name`),
            tr(`teamWorkflows.templates.${template.id}.summary`),
            { kind: "new", template: template.id },
          ),
        )}
      </View>
    </AppPopover>
  );
}

export function WorkflowsPage(): JSX.Element {
  const target = signal<WorkflowTarget | null>(null);
  const rows = () => [...spaceWorkflows()].sort((a, b) => Number(Boolean(b.is_default)) - Number(Boolean(a.is_default)));
  function usage(workflow: TeamWorkflowItem): string {
    const used = spaceProjects().filter((project) => (workflow.project_ids ?? []).includes(project.id));
    if (used.length === 0) return tr(`teamWorkflows.settings.${workflow.is_default ? "usedByDefaultNone" : "noProjects"}`);
    const names = used.map((project) => project.name).join(tr("teamWorkflows.listSeparator"));
    return trCount(workflow.is_default ? "teamWorkflows.settings.usedByDefault" : "teamWorkflows.settings.usedBy", used.length, { names });
  }
  return (
    <View testID="team-settings-workflows">
      <If
        when={target()}
        else={
          <View style={{ gap: SPACE["6"] }}>
            <Section title={tr("teamWorkflows.settings.title")} aside={<NewWorkflowMenu onPick={(next) => target.set(next)} />}>
              <Card>
                <Each of={rows()} key={(workflow) => workflow.id}>
                  {(workflow, index) => (
                    <>
                      <If when={index() > 0}>
                        <FullDivider />
                      </If>
                      <Button
                        testID={`team-wf-open-${workflow().id}`}
                        onPress={() => target.set({ kind: "edit", workflowId: workflow().id })}
                        hoverStyle={{ backgroundColor: paint.hover() }}
                        style={{ flexDirection: "row", alignItems: "center", gap: SPACE["4"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3.5"] }}
                      >
                        <View testID={`team-wf-row-${workflow().id}`} style={{ flex: 1, minWidth: 0, gap: SPACE["2"] }}>
                          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
                            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>
                              {workflow().is_default ? tr("teamWorkflows.defaultName") : workflow().name}
                            </Text>
                            <If when={workflow().description}>{(text) => <Hint text={text()} />}</If>
                          </View>
                          <StepChain workflow={workflow()} />
                          <View tooltip={beatriceTooltip(usage(workflow()))}>
                            <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{usage(workflow())}</Text>
                          </View>
                        </View>
                        <Icon name="chevron-right" size={16} color={paint.secondary()} />
                      </Button>
                    </>
                  )}
                </Each>
              </Card>
            </Section>
            <StatusLibrary />
          </View>
        }
      >
        {(open) => (
          <Each of={[open()]} key={(at) => JSON.stringify(at)}>
            {(at) => <WorkflowEditor target={at()} onBack={() => target.set(null)} onOpen={(next) => target.set(next)} />}
          </Each>
        )}
      </If>
    </View>
  );
}
