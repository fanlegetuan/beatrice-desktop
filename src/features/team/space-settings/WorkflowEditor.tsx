/**
 * [INPUT]:  A workflow to change, one to copy, a template, or none for a new one.
 * [OUTPUT]: Its name and description, the steps in their order, and who gets a task that enters the chosen step.
 *           When saving takes away a status that tasks still have, it is asked where they go.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `workflows/WorkflowEditor.tsx`, `WorkflowMappingDialog.tsx`.
 */
import { Scroll, Text, View, computed, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { AppMenu, AppMenuItem, AppMenuSeparator, AppSwitch } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import { connectionMode, credentials } from "../../../state/appStore";
import { createSpaceWorkflowAction, deleteSpaceWorkflowAction, spaceStatuses, spaceWorkflows, updateSpaceWorkflowAction } from "../../../state/teamSpaceSettingsStore";
import { spaceProjects } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";


import { Chip, FieldTitle, Hint, PillButton, RoundIconButton, TextField, paint } from "../../settings/SettingsKit";
import { WORKFLOW_TEMPLATES, canEditWorkflow, type WorkflowTemplateId } from "../spaceSettingsModel";
import { localizedStatusName } from "../statusNames";
import {
  NEVER_HANDS_OFF,
  NO_HANDOFF,
  columnsOf,
  draftOf,
  draftOfTemplate,
  emptyDraft,
  isAgentHandler,
  isFixedStep,
  keysOf,
  missingHandlerId,
  moved,
  stepAfter,
  stepsBody,
  type Column,
  type Handoff,
  type WorkflowDraft,
} from "../workflowDraft";
import { BriefDialog, HandoffFields, MappingDialog, handlerName, nameOf, statusOf, workflowErrorKey, type MappingPlan } from "../WorkflowParts";
import { ColorDot, SortableRow, canManage, currentSpace, forSpace, said, showSpaceError } from "./parts";

export type WorkflowTarget = { kind: "edit"; workflowId: string } | { kind: "new"; template?: WorkflowTemplateId; copyOf?: string };

export function WorkflowEditor(props: { target: WorkflowTarget; onBack: () => void; onOpen: (target: WorkflowTarget) => void }): JSX.Element {
  const { target } = props;
  const workflowId = target.kind === "edit" ? target.workflowId : null;
  const saved = () => (workflowId ? (spaceWorkflows().find((workflow) => workflow.id === workflowId) ?? null) : null);
  const isDefault = () => Boolean(saved()?.is_default);
  const me = () => (connectionMode() === "demo" ? "usr-demo-1" : credentials()?.userId);
  const canEdit = () => {
    const workflow = saved();
    return target.kind === "new" || Boolean(workflow && canEditWorkflow(workflow, currentSpace()?.role, me()));
  };

  function starting(): WorkflowDraft {
    const workflow = saved();
    if (workflow) return draftOf(workflow);
    if (target.kind === "edit") return emptyDraft();
    const source = target.copyOf ? spaceWorkflows().find((other) => other.id === target.copyOf) : undefined;
    if (source) return { ...draftOf(source), name: trVars("teamWorkflows.editor.copyName", { name: source.is_default ? tr("teamWorkflows.defaultName") : source.name }) };
    const template = WORKFLOW_TEMPLATES.find((other) => other.id === target.template);
    if (!template) return emptyDraft();
    return draftOfTemplate(
      template,
      {
        name: tr(`teamWorkflows.templates.${template.id}.name`),
        description: tr(`teamWorkflows.templates.${template.id}.summary`),
        nameOf: (id) => tr(`teamWorkflows.templates.${template.id}.statuses.${id}`),
      },
      spaceStatuses(),
    );
  }

  // What was saved, here or by somebody else, is what editing starts from again.
  const baseline = computed(() => JSON.stringify(starting()));
  const draft = signal<WorkflowDraft>(JSON.parse(untracked(baseline)) as WorkflowDraft);
  const selected = signal("todo");
  /** A status that was new when saving began gets its key then: it is found again by its name. */
  let selectAgain: string | null = null;
  effect(() => {
    const next = JSON.parse(baseline()) as WorkflowDraft;
    untracked(() => draft.set(next));
  });
  effect(() => {
    // The workflow and its new status arrive one after the other.
    const names = new Map(spaceStatuses().map((status) => [status.key, status.name.toLowerCase()]));
    const hit = draft().middle.find((column) => "status_key" in column && selectAgain !== null && names.get(column.status_key) === selectAgain.toLowerCase());
    if (!hit) return;
    selectAgain = null;
    untracked(() => selected.set(hit.id));
  });
  const change = (patch: Partial<WorkflowDraft>) => draft.set({ ...draft(), ...patch });

  const newName = signal<string | null>(null);
  const adding = signal(false);
  const busy = signal(false);
  const plan = signal<MappingPlan | null>(null);
  const preview = signal<{ statusKey: string; handoff: Handoff } | null>(null);

  const dirty = () => !workflowId || JSON.stringify(draft()) !== baseline();
  const targets = () => keysOf(columnsOf(draft()));
  const addable = () => spaceStatuses().filter((status) => status.key && !status.archived_at && !isFixedStep(status.key) && !keysOf(draft().middle).includes(status.key));
  const usedBy = () => spaceProjects().filter((project) => (saved()?.project_ids ?? []).includes(project.id));
  const joined = (names: readonly string[]) => names.join(tr("teamWorkflows.listSeparator"));
  /** Members cannot add statuses, so a template that brings some cannot be saved by them. */
  const lacking = () => (canManage() ? [] : draft().middle.flatMap((column) => ("new_name" in column ? [column.new_name] : [])));
  const incomplete = () => columnsOf(draft()).some((column) => missingHandlerId((draft().handoffs[column.id] ?? NO_HANDOFF).handler));
  const ready = () => dirty() && !busy() && (isDefault() || draft().name.trim() !== "") && lacking().length === 0 && !incomplete();

  const listed = (): Column[] => {
    const known = (key: string): Column => ({ id: key, status_key: key });
    return [known("backlog"), known("todo"), ...draft().middle, known("blocked"), known("done"), known("cancelled")];
  };
  const current = () => listed().find((column) => column.id === selected()) ?? listed()[1]!;
  const isOff = (column: Column) => (column.id === "backlog" && !draft().backlog) || (column.id === "blocked" && !draft().blocked);
  const isMiddle = (column: Column) => draft().middle.some((other) => other.id === column.id);
  const labelOf = (column: Column) => ("status_key" in column ? nameOf(column.status_key) : column.new_name);
  const nextOf = (id: string) => {
    const next = stepAfter(columnsOf(draft()), id);
    return next ? labelOf(next) : "";
  };
  const patchHandoff = (id: string, patch: Partial<Handoff>) => change({ handoffs: { ...draft().handoffs, [id]: { ...(draft().handoffs[id] ?? NO_HANDOFF), ...patch } } });

  function addNew(): void {
    const name = newName()?.trim();
    if (!name) return;
    const id = `new:${name}:${Date.now()}`;
    change({ middle: [...draft().middle, { id, new_name: name }] });
    newName.set(null);
    selected.set(id);
  }

  async function save(mapping?: Record<string, string>): Promise<void> {
    const picked = draft().middle.find((column) => column.id === selected());
    selectAgain = picked && "new_name" in picked ? picked.new_name : null;
    const body = { name: draft().name.trim(), description: draft().description.trim(), steps: stepsBody(draft()) };
    busy.set(true);
    try {
      if (workflowId) {
        const { name, ...rest } = body;
        await updateSpaceWorkflowAction({ ...forSpace(), workflowId, ...(isDefault() ? {} : { name }), ...rest, status_mapping: mapping });
        said("teamWorkflows.editor.saved");
      } else {
        const made = await createSpaceWorkflowAction({ ...forSpace(), ...body });
        said("teamWorkflows.editor.created");
        if (made) props.onOpen({ kind: "edit", workflowId: made.id });
      }
      plan.set(null);
    } catch (err) {
      const failed = err as { code?: string; data?: { plan?: MappingPlan; data?: { plan?: MappingPlan } } } | null;
      const needed = failed?.code === "workflow_status_mapping_required" ? (failed.data?.plan ?? failed.data?.data?.plan) : undefined;
      if (needed?.required) plan.set(needed);
      else showSpaceError("saveWorkflow", err, workflowErrorKey);
    } finally {
      busy.set(false);
    }
  }

  async function remove(): Promise<void> {
    if (!workflowId || busy()) return;
    busy.set(true);
    try {
      await deleteSpaceWorkflowAction({ ...forSpace(), workflowId });
      said("teamWorkflows.settings.deleted");
      props.onBack();
    } catch (err) {
      showSpaceError("deleteWorkflow", err, workflowErrorKey);
      busy.set(false);
    }
  }

  function StepCard(own: { column: Column; index: number }): JSX.Element {
    const key = () => ("status_key" in own.column ? own.column.status_key : null);
    const off = () => isOff(own.column);
    const on = () => current().id === own.column.id;
    const handoff = () => (off() ? undefined : draft().handoffs[own.column.id]);
    const who = () => handlerName(handoff()?.handler ?? { type: "none" });
    const then = () => {
      const step = handoff();
      if (!step || !isAgentHandler(step.handler.type)) return "";
      return step.next_status_key ? nameOf(step.next_status_key) : nextOf(own.column.id);
    };
    const first = () => draft().middle.findIndex((column) => column.id === own.column.id);
    return (
      <SortableRow
        testID={`team-wf-step-${own.column.id}`}
        list="workflow-steps"
        index={first()}
        sortable={canEdit() && isMiddle(own.column)}
        onMove={(from, to) => change({ middle: moved(draft().middle, from, to) })}
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: SPACE["1"],
          paddingHorizontal: SPACE["2"],
          paddingVertical: SPACE["2.5"],
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderStyle: off() && !on() ? "dashed" : "solid",
          borderColor: on() ? paint.secondary() : paint.border(),
          backgroundColor: on() ? paint.hover() : paint.card(),
        }}
      >
        {(handle) => (
          <>
            {handle}
            <Button
              testID={`team-wf-select-${own.column.id}`}
              accessibilityState={{ selected: on() }}
              onPress={() => selected.set(own.column.id)}
              style={{ flex: 1, minWidth: 0, gap: SPACE["1"], opacity: off() ? 0.6 : 1 }}
            >
              <View style={{ height: 20, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <If when={key()} else={<Icon name="plus" size={14} color={paint.secondary()} />}>
                  {(status) => <ColorDot color={statusOf(status())?.color} />}
                </If>
                <Text style={{ flexShrink: 1, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{labelOf(own.column)}</Text>
                <If when={key() === "todo"}>
                  <Chip text={tr("teamWorkflows.editor.start")} />
                </If>
                <If when={!key()}>
                  <Chip text={tr("teamWorkflows.editor.newBadge")} />
                </If>
              </View>
              <If when={!off()} else={<Hint text={tr("teamWorkflows.editor.stepOffShort")} />}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                  <Icon name={who() ? "corner-down-right" : "circle-user"} size={12} color={paint.secondary()} />
                  <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, lineHeight: 17, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                    {who()
                      ? `${tr("teamWorkflows.editor.cardHandTo")} ${who()}${then() ? ` · ${trVars("teamWorkflows.editor.cardThen", { status: then() })}` : ""}`
                      : tr("teamWorkflows.handler.none")}
                  </Text>
                </View>
              </If>
            </Button>
            <If when={own.column.id === "backlog" || own.column.id === "blocked"}>
              <AppSwitch
                testID={`team-wf-include-${own.column.id}`}
                checked={!off()}
                disabled={!canEdit()}
                accessibilityLabel={trVars("teamWorkflows.editor.includeStatus", { status: labelOf(own.column) })}
                onChange={(next) => change(own.column.id === "backlog" ? { backlog: next } : { blocked: next })}
              />
            </If>
          </>
        )}
      </SortableRow>
    );
  }

  function StepDetail(): JSX.Element {
    const key = () => {
      const column = current();
      return "status_key" in column ? column.status_key : null;
    };
    /** Only a step the server knows can be previewed. */
    const previewed = () => {
      const status = key();
      return status && saved()?.steps.some((step) => step.status_key === status) ? status : null;
    };
    return (
      <View testID="team-wf-step-detail" style={{ flexGrow: 1, flexShrink: 1, flexBasis: 380, minWidth: 0, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border() }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["5"], paddingVertical: SPACE["3.5"], borderBottomWidth: 1, borderColor: paint.border() }}>
          <If when={key()} else={<Icon name="plus" size={14} color={paint.secondary()} />}>
            {(status) => <ColorDot color={statusOf(status())?.color} />}
          </If>
          <Text style={{ flexShrink: 1, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{labelOf(current())}</Text>
          <If when={!key()}>
            <Chip text={tr("teamWorkflows.editor.newBadge")} />
          </If>
          <If when={canEdit() && isMiddle(current())}>
            <View style={{ marginLeft: "auto" }}>
              <RoundIconButton
                testID="team-wf-step-remove"
                icon="trash-2"
                size={24}
                label={tr("teamWorkflows.editor.remove")}
                onPress={() => {
                  const { id } = current();
                  change({ middle: draft().middle.filter((column) => column.id !== id) });
                  selected.set("todo");
                }}
              />
            </View>
          </If>
        </View>
        <View style={{ gap: SPACE["2"], padding: SPACE["5"] }}>
          <FieldTitle text={tr("teamWorkflows.editor.onEnter")} />
          <If when={!isOff(current())} else={<Hint text={tr("teamWorkflows.editor.stepOff")} />}>
            <If when={!NEVER_HANDS_OFF.has(key() ?? "")} else={<Hint text={tr("teamWorkflows.editor.noHandoffStep")} />}>
              <HandoffFields
                stepId={current().id}
                handoff={draft().handoffs[current().id] ?? NO_HANDOFF}
                targets={targets()}
                next={nextOf(current().id)}
                canEdit={canEdit()}
                onPatch={(patch) => patchHandoff(current().id, patch)}
                onPreview={previewed() ? () => preview.set({ statusKey: previewed()!, handoff: draft().handoffs[current().id] ?? NO_HANDOFF }) : undefined}
              />
            </If>
          </If>
        </View>
      </View>
    );
  }

  return (
    <View testID="team-wf-editor-page" style={{ gap: SPACE["6"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Button testID="team-wf-editor-back" onPress={props.onBack}>
          <Hint text={tr("teamWorkflows.settings.title")} />
        </Button>
        <Icon name="chevron-right" size={12} color={paint.secondary()} />
        <Hint text={isDefault() ? tr("teamWorkflows.defaultName") : draft().name.trim() || tr("teamWorkflows.editor.createTitle")} color={paint.primary()} />
      </View>
      <If when={target.kind === "new" || saved()} else={<Hint size={FONT["13"]} text={tr("teamWorkflows.editor.notFound")} />}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: SPACE["3"] }}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 260, minWidth: 0, gap: SPACE["2"] }}>
            <TextField
              testID="team-settings-wf-name"
              label={tr("teamWorkflows.editor.name")}
              maxLength={64}
              disabled={!canEdit() || isDefault()}
              value={isDefault() ? tr("teamWorkflows.defaultName") : draft().name}
              placeholder={tr("teamWorkflows.editor.namePlaceholder")}
              onChange={(name) => change({ name })}
            />
            <TextField
              testID="team-settings-wf-desc"
              label={tr("teamWorkflows.editor.description")}
              maxLength={256}
              disabled={!canEdit()}
              value={draft().description}
              placeholder={canEdit() ? tr("teamWorkflows.editor.descriptionPlaceholder") : ""}
              onChange={(description) => change({ description })}
            />
            <If when={!isDefault()}>
              <Hint
                text={
                  usedBy().length > 0
                    ? trCount("teamWorkflows.editor.usedByNote", usedBy().length, { names: joined(usedBy().map((project) => project.name)) })
                    : tr("teamWorkflows.editor.unusedNote")
                }
              />
            </If>
            <If when={canEdit() && lacking().length > 0}>
              <Hint testID="team-wf-lacking" color={paint.error()} text={trVars("teamWorkflows.editor.statusNeedsAdmin", { names: joined(lacking()) })} />
            </If>
          </View>
          <If when={canEdit()}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
              <If when={dirty() && workflowId}>
                <Hint text={tr("teamWorkflows.editor.unsaved")} />
              </If>
              <If when={workflowId}>
                {(id) => <PillButton testID="team-wf-duplicate" size="sm" icon="copy" label={tr("teamWorkflows.editor.duplicate")} onPress={() => props.onOpen({ kind: "new", copyOf: id() })} />}
              </If>
              <If when={workflowId && !isDefault()}>
                <PillButton
                  testID="team-wf-delete"
                  size="sm"
                  tone="danger"
                  icon="trash-2"
                  label={tr("teamWorkflows.settings.delete")}
                  disabled={usedBy().length > 0 || busy()}
                  reason={usedBy().length > 0 ? tr("teamWorkflows.settings.deleteInUse") : undefined}
                  onPress={() => void remove()}
                />
              </If>
              <PillButton testID="team-wf-save" size="sm" tone="primary" label={tr(workflowId ? "teamWorkflows.common.save" : "teamWorkflows.editor.create")} loading={busy()} disabled={!ready()} onPress={() => void save()} />
            </View>
          </If>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: SPACE["5"] }}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 280, maxWidth: 320, minWidth: 0, gap: SPACE["3"] }}>
            <View style={{ gap: SPACE["2"] }}>
              <Each of={listed()} key={(column) => column.id}>
                {(column, index) => <StepCard column={column()} index={index()} />}
              </Each>
            </View>
            <If when={canEdit()}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
                <AppMenu
                  open={adding()}
                  onOpenChange={({ open }) => adding.set(open)}
                  placement="bottom"
                  align="start"
                  trigger={<PillButton testID="team-wf-add-step" size="sm" icon="plus" label={tr("teamWorkflows.editor.addStep")} />}
                >
                  <Scroll style={{ maxHeight: 280 }}>
                    <Each of={addable()} key={(status) => status.id}>
                      {(status) => (
                        <AppMenuItem
                          testID={`team-wf-add-${status().key}`}
                          label={localizedStatusName(status(), status().key!)}
                          onSelect={() => {
                            adding.set(false);
                            const key = status().key!;
                            change({ middle: [...draft().middle, { id: key, status_key: key }] });
                            selected.set(key);
                          }}
                        />
                      )}
                    </Each>
                  </Scroll>
                  <If when={canManage()}>
                    <If when={addable().length > 0}>
                      <AppMenuSeparator />
                    </If>
                    <AppMenuItem
                      testID="team-wf-add-new-status"
                      icon="plus"
                      label={tr("teamWorkflows.editor.newStatus")}
                      onSelect={() => {
                        adding.set(false);
                        newName.set("");
                      }}
                    />
                  </If>
                </AppMenu>
                <If when={canManage() && newName() !== null}>
                  <View focusable captureKeys={["Escape"]} onKeyDown={(event) => event.key === "Escape" && newName.set(null)} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <View style={{ width: 176 }}>
                      <TextField testID="team-wf-new-status-name" size="sm" autoFocus maxLength={64} label={tr("teamWorkflows.editor.newStatusPlaceholder")} placeholder={tr("teamWorkflows.editor.newStatusPlaceholder")} value={newName() ?? ""} onChange={(value) => newName.set(value)} onSubmit={addNew} />
                    </View>
                    <PillButton testID="team-wf-new-status-add" size="sm" label={tr("teamWorkflows.editor.add")} disabled={!newName()?.trim()} onPress={addNew} />
                  </View>
                </If>
              </View>
            </If>
          </View>
          <StepDetail />
        </View>
      </If>

      <If when={preview()}>
        {(shown) => <BriefDialog workflowId={workflowId ?? ""} statusKey={shown().statusKey} handoff={shown().handoff} onClose={() => preview.set(null)} />}
      </If>
      <If when={plan()}>
        {(shown) => <MappingDialog plan={shown()} name={draft().name.trim()} targets={targets()} busy={busy()} onClose={() => plan.set(null)} onConfirm={(mapping) => void save(mapping)} />}
      </If>
    </View>
  );
}
