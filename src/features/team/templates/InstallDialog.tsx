/**
 * [INPUT]:  A template, or none to choose one first, and the Team space it goes into.
 * [OUTPUT]: The dialog that asks for every part whether it is made new, taken from the space or left out, how digital
 *           employees run, and shows at the end what was made.
 * [POS]:    `src/features/team/templates/`. Upstream: `templates/InstallDialog.tsx`, `InstallFromTemplate.tsx`.
 */
import { Text, View, effect, linkedSignal, signal, type JSX } from "nsh";
import { Icon } from "../../../components/Icon";
import { AppSelect } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import { activeIssueId, activeSpaceId, activeTeamNav, appMode, closeSettings, connectionMode, credentials, openTeamSpaceSettings, refreshCurrentCredentials } from "../../../state/appStore";
import { requestedSavedViewId } from "../../../state/teamP1Store";
import { selectedEmployeeId, selectedSquadId } from "../../../state/teamSpaceSettingsStore";
import { selectedSkillId } from "../../../state/teamStore";
import { installTemplateAction, loadTeamTemplatesAction, previewTemplate, teamTemplates, templatesState, type InstallPreview } from "../../../state/teamTemplatesStore";
import { selectedAutopilotDetailId, selectedGoalDetailId, selectedProjectDetailId } from "../../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamTemplateItem, TeamTemplatePreviewBinding } from "../../../transport/types";
import { SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Checkbox, Chip, FullDivider, Hint, Notice, PillButton, Section, TextField, paint } from "../../settings/SettingsKit";
import { canManage, forSpace, spaceErrorText } from "../space-settings/parts";
import {
  INSTALL_KINDS,
  NAME_LIMITS,
  applyChoice,
  bindingsReady,
  commonEngine,
  createdItems,
  defaultChoice,
  engineOf,
  installBody,
  nameProblems,
  newChoice,
  templateCounts,
  type CreatedItem,
  type InstallChoice,
  type NameProblem,
  type PreviewItem,
  type Runtime,
} from "../teamTemplatesModel";
import { templateErrorKey } from "./PublishDialog";
import { RuntimeFields } from "./RuntimeFields";
import { installCount } from "./TemplateDetail";

const NONE = "__none";
type Created = Extract<InstallChoice, { action: "create" }>;

function openCreated(item: CreatedItem): void {
  if (item.kind === "workflow" || item.kind === "quick_action" || item.kind === "label" || item.kind === "skill_label") {
    openTeamSpaceSettings(activeSpaceId(), item.kind === "workflow" ? "workflows" : item.kind === "quick_action" ? "quick-actions" : "labels");
    return;
  }
  closeSettings();
  appMode.set("team");
  if (item.kind === "view") {
    activeIssueId.set("");
    requestedSavedViewId.set(item.id);
    activeTeamNav.set("issues");
    return;
  }
  const page = {
    employee: ["employees", selectedEmployeeId],
    skill: ["skills", selectedSkillId],
    squad: ["squads", selectedSquadId],
    project: ["projects", selectedProjectDetailId],
    goal: ["goals", selectedGoalDetailId],
    autopilot: ["autopilots", selectedAutopilotDetailId],
  } as const;
  const [nav, chosen] = page[item.kind];
  chosen.set(item.id);
  activeTeamNav.set(nav);
}

function BindingField(props: {
  slot: TeamTemplatePreviewBinding;
  name: string;
  value: string | null | undefined;
  options: ReadonlyArray<{ id: string; name: string }>;
  disabled: boolean;
  onChange: (value: string | null) => void;
}): JSX.Element {
  const { slot } = props;
  const label = trVars(`teamTemplates.install.binding.${slot.kind.startsWith("property_") ? "property" : slot.kind}`, { name: props.name });
  return (
    <View style={{ gap: SPACE["1"], paddingLeft: SPACE["3"] }}>
      <Hint text={label} />
      <AppSelect
        testID={`team-install-binding-${slot.key}`}
        accessibilityLabel={label}
        triggerStyle={{ width: "100%", height: 32 }}
        disabled={props.disabled}
        placeholder={tr("teamTemplates.install.selectBinding")}
        value={props.value === null ? NONE : (props.value ?? "")}
        options={[
          ...(slot.required ? [] : [{ value: NONE, label: tr(`teamTemplates.install.${slot.workflow_key ? "workflowStatus" : "leaveEmpty"}`) }]),
          ...props.options.map((option) => ({ value: option.id, label: option.name })),
        ]}
        onChange={(value) => props.onChange(value === NONE ? null : value)}
      />
      <If when={slot.required && props.options.length === 0}>
        <Hint color={paint.warning()} text={tr("teamTemplates.install.noTargets")} />
      </If>
    </View>
  );
}

function ChoiceRow(props: {
  item: PreviewItem;
  choice: InstallChoice;
  preview: InstallPreview;
  /** Names of what it needs, and of those that are left out. */
  needs: string;
  lacks: string;
  problem?: NameProblem;
  custom: boolean;
  disabled: boolean;
  onChoose: (next: InstallChoice) => void;
  onCustom: (on: boolean) => void;
}): JSX.Element {
  const { item } = props;
  const existing = item.kind === "autopilot" || item.kind === "goal" ? [] : (props.preview.existing[item.kind] ?? []);
  const made = () => (props.choice.action === "create" ? props.choice : null);
  const patch = (next: Partial<Created>) => {
    const current = made();
    if (current) props.onChoose({ ...current, ...next });
  };
  const chosen = () => (props.choice.action === "use" ? `use:${props.choice.id}` : props.choice.action);
  // A field for the name keeps its place while something else is typed over the old name.
  const renamed = () => Boolean(made()) && (Boolean(item.conflict) || made()!.name !== item.name);
  return (
    <View testID={`template-preview-row-${item.key}`} style={{ gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
        <View style={{ width: 80, flexShrink: 0 }}>
          <Hint text={tr(`teamTemplates.kinds.${item.kind}`)} color={paint.tertiary()} />
        </View>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: FONT["13"],
            color: props.choice.action === "skip" ? paint.tertiary() : paint.primary(),
            textDecorationLine: props.choice.action === "skip" ? "line-through" : "none",
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {item.name}
        </Text>
        <If when={item.conflict && made()}>
          <Hint text={tr("teamTemplates.install.conflict")} color={paint.warning()} />
        </If>
        <AppSelect
          testID={`team-install-action-${item.key}`}
          optionTestIDPrefix={`team-install-action-${item.key}-`}
          accessibilityLabel={trVars("teamTemplates.install.actionLabel", { name: item.name })}
          align="end"
          triggerStyle={{ width: 176, height: 32 }}
          disabled={props.disabled}
          value={chosen()}
          options={[
            { value: "create", label: tr("teamTemplates.install.action.create") },
            { value: "skip", label: tr("teamTemplates.install.action.skip") },
            ...existing.map((other) => ({ value: `use:${other.id}`, label: trVars("teamTemplates.install.action.use", { name: other.name }), group: tr("teamTemplates.install.action.useGroup") })),
          ]}
          onChange={(value) => props.onChoose(value === "skip" ? { action: "skip" } : value === "create" ? newChoice(item) : { action: "use", id: value.slice(4) })}
        />
      </View>
      <If when={made() && props.needs}>
        <Hint text={trVars("teamTemplates.install.needs", { names: props.needs })} color={paint.tertiary()} />
      </If>
      <If when={made()}>
        {(create) =>
          (item.bindings ?? []).map((slot) => (
            <BindingField
              slot={slot}
              name={item.kind === "autopilot" && slot.kind === "project" ? item.name : slot.name}
              value={create().bindings?.[slot.key]}
              options={props.preview.existing[slot.kind] ?? []}
              disabled={props.disabled}
              onChange={(id) => patch({ bindings: { ...create().bindings, [slot.key]: id } })}
            />
          ))
        }
      </If>
      <View style={{ paddingLeft: 92, gap: SPACE["2"] }}>
        <If when={props.choice.action === "skip" && props.lacks}>
          <Hint text={trVars("teamTemplates.install.skippedBecause", { names: props.lacks })} color={paint.tertiary()} />
        </If>
        <If when={renamed()}>
          <TextField
            testID={`team-install-name-${item.key}`}
            label={trVars("teamTemplates.install.renameLabel", { name: item.name })}
            maxLength={NAME_LIMITS[item.kind] ?? 128}
            disabled={props.disabled}
            value={made()?.name ?? ""}
            error={Boolean(props.problem)}
            onChange={(name) => patch({ name })}
          />
          <If when={props.problem}>{(problem) => <Hint text={tr(`teamTemplates.install.problem.${problem()}`)} color={paint.error()} />}</If>
        </If>
        <If when={item.kind === "employee" && made()}>
          <Each of={item.env_keys ?? []} key={(key) => key}>
            {(key) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <View style={{ width: 160, flexShrink: 0 }}>
                  <Hint mono text={key()} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <TextField
                    testID={`team-install-env-${key()}`}
                    size="sm"
                    label={trVars("teamTemplates.install.envLabel", { name: item.name, key: key() })}
                    value={made()?.env?.[key()] ?? ""}
                    placeholder={tr("teamTemplates.install.envPlaceholder")}
                    disabled={props.disabled}
                    onChange={(value) => patch({ env: { ...made()?.env, [key()]: value } })}
                  />
                </View>
              </View>
            )}
          </Each>
          <Checkbox testID={`team-install-custom-${item.key}`} label={tr("teamTemplates.install.customRuntime")} checked={props.custom} disabled={props.disabled} onChange={props.onCustom} />
          <If when={props.custom ? made()?.runtime : null}>
            {(runtime) => (
              <Card>
                <RuntimeFields testID={`team-install-runtime-${item.key}`} value={runtime()} disabled={props.disabled} onChange={(next) => patch({ runtime: next })} />
              </Card>
            )}
          </If>
        </If>
      </View>
    </View>
  );
}

function PickStep(props: { onPick: (template: TeamTemplateItem) => void }): JSX.Element {
  const load = () => void loadTeamTemplatesAction(connectionMode(), credentials(), refreshCurrentCredentials);
  effect(load);
  const failed = () => (typeof templatesState() === "object" ? tr("teamTemplates.errors.generic") : null);
  return (
    <View style={{ gap: SPACE["2"] }}>
      <If when={failed()}>{(text) => <Notice text={text()} retry={tr("team.settings.retry")} onRetry={load} />}</If>
      <If when={!failed() && teamTemplates().length === 0}>
        <Hint size={FONT["13"]} text={tr(templatesState() === "loading" ? "teamTemplates.loading" : "teamTemplates.library.empty")} />
      </If>
      <Each of={teamTemplates()} key={(template) => template.id}>
        {(template) => (
          <View testID={`template-card-${template().id}`}>
            <Card>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["4"], padding: SPACE["4"] }}>
                <View style={{ flex: 1, minWidth: 0, gap: SPACE["2"] }}>
                  <View>
                    <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.medium, color: paint.primary() }}>{template().name}</Text>
                    <If when={template().description}>{(text) => <Hint size={FONT["13"]} text={text()} />}</If>
                  </View>
                  <Hint
                    color={paint.tertiary()}
                    text={[
                      template().published_by_name && trVars("teamTemplates.card.by", { name: template().published_by_name! }),
                      template().source_space_name && trVars("teamTemplates.card.from", { name: template().source_space_name! }),
                      installCount(template()),
                    ]
                      .filter(Boolean)
                      .join("   ")}
                  />
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <Each of={templateCounts(template())} key={(entry) => entry.kind}>
                      {(entry) => <Chip text={trCount(`teamTemplates.count.${entry().kind}`, entry().count)} />}
                    </Each>
                  </View>
                </View>
                <PillButton testID={`team-install-pick-${template().id}`} size="sm" label={tr("teamTemplates.install.pick")} onPress={() => props.onPick(template())} />
              </View>
            </Card>
          </View>
        )}
      </Each>
    </View>
  );
}

export function InstallDialog(props: { template: TeamTemplateItem | null; onClose: () => void }): JSX.Element {
  const template = signal(props.template);
  const preview = linkedSignal<InstallPreview | null>(() => {
    void template();
    return null;
  });
  const choices = signal<Record<string, InstallChoice>>({});
  /** Digital employees with an engine and model of their own; the others share one. */
  const custom = signal<ReadonlySet<string>>(new Set());
  const shared = signal<Runtime>({ engine: "claude", model: "", effort: "" });
  const created = signal<CreatedItem[] | null>(null);
  const busy = signal(false);
  const error = linkedSignal(() => {
    void template();
    return "";
  });

  effect(() => {
    const chosen = template();
    if (!chosen) return;
    let live = true;
    previewTemplate(forSpace(), chosen.id)
      .then((found) => {
        if (!live) return;
        const engine = commonEngine(found.items);
        choices.set(Object.fromEntries(found.items.map((item) => [item.key, defaultChoice(item)])));
        shared.set({ engine, model: "", effort: "" });
        custom.set(new Set(found.items.filter((item) => item.kind === "employee" && engineOf(item) !== engine).map((item) => item.key)));
        preview.set(found);
      })
      .catch((err) => {
        if (!live) return;
        preview.set({ items: [], existing: {} });
        error.set(spaceErrorText(err, templateErrorKey));
      });
    return () => {
      live = false;
    };
  });

  const items = () => preview()?.items ?? [];
  const ordered = () => INSTALL_KINDS.flatMap((kind) => items().filter((item) => item.kind === kind));
  const nameOf = (key: string) => items().find((item) => item.key === key)?.name ?? key;
  const making = () => items().filter((item) => choices()[item.key]?.action === "create");
  const problems = () => nameProblems(items(), choices());
  const badNames = () => Object.keys(problems()).length > 0;
  const sharing = () => making().some((item) => item.kind === "employee" && !custom().has(item.key));
  const runtimeOf = (key: string) => {
    const choice = choices()[key];
    return choice?.action === "create" ? choice.runtime : undefined;
  };
  const modelsReady = () => (!sharing() || Boolean(shared().model)) && making().every((item) => item.kind !== "employee" || !custom().has(item.key) || Boolean(runtimeOf(item.key)?.model));
  const ready = () => making().length > 0 && !badNames() && modelsReady() && making().every((item) => bindingsReady(item, choices()[item.key]));
  const note = () => error() || (badNames() ? tr("teamTemplates.install.fixNames") : items().length > 0 && making().length === 0 ? tr("teamTemplates.install.nothing") : "");

  async function install(): Promise<void> {
    const chosen = template();
    if (!chosen || busy() || !ready()) return;
    busy.set(true);
    error.set("");
    const final = Object.fromEntries(
      Object.entries(choices()).map(([key, choice]) => [key, choice.action === "create" && choice.runtime && !custom().has(key) ? { ...choice, runtime: shared() } : choice]),
    );
    const names = Object.fromEntries(Object.entries(final).flatMap(([key, choice]) => (choice.action === "create" ? [[key, choice.name.trim()]] : [])));
    const made = making();
    try {
      const answer = await installTemplateAction({ ...forSpace(), template: chosen, items: installBody(final) });
      const list = createdItems(answer, items(), names);
      // Without a list from the server at least the names are shown.
      created.set(list.length > 0 ? list : made.map((item) => ({ kind: item.kind, id: "", name: names[item.key] ?? item.name })));
    } catch (err) {
      error.set(spaceErrorText(err, templateErrorKey));
    } finally {
      busy.set(false);
    }
  }

  const title = () => (created() ? tr("teamTemplates.install.doneTitle") : template() ? trVars("teamTemplates.install.title", { name: template()!.name }) : tr("teamTemplates.install.pickTitle"));
  const has = (kind: string) => (created() ?? []).some((item) => item.kind === kind);
  const advice = (text: string) => (
    <View style={{ flexDirection: "row", gap: 6 }}>
      <Icon name="info" size={14} color={paint.warning()} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Hint size={FONT["13"]} color={paint.primary()} text={text} />
      </View>
    </View>
  );

  return (
    <SettingsDialog
      testID="team-template-install-dialog"
      width={680}
      title={title()}
      busy={busy()}
      onClose={props.onClose}
      footer={
        <If when={!created() && template() && note()}>
          <Hint testID="team-install-note" color={error() || badNames() ? paint.error() : paint.secondary()} text={note()} />
        </If>
      }
      actions={
        <If
          when={!created()}
          else={<PillButton testID="team-install-finish" size="lg" tone="cta" label={tr("teamTemplates.install.finish")} onPress={props.onClose} />}
        >
          <If when={template() && !props.template}>
            <PillButton testID="team-install-back" size="lg" label={tr("teamTemplates.install.back")} disabled={busy()} onPress={() => template.set(null)} />
          </If>
          <PillButton testID="team-install-cancel" size="lg" label={tr("teamTemplates.cancel")} disabled={busy()} onPress={props.onClose} />
          <If when={template()}>
            <PillButton
              testID="team-install-submit"
              size="lg"
              tone="cta"
              label={making().length > 0 ? trCount("teamTemplates.install.submitCount", making().length) : tr("teamTemplates.install.submit")}
              loading={busy()}
              disabled={!ready()}
              onPress={() => void install()}
            />
          </If>
        </If>
      }
    >
      <If when={!created() && !template()}>
        <PickStep onPick={(next) => template.set(next)} />
      </If>
      <If when={!created() && template()}>
        <If when={preview()} else={<Hint size={FONT["13"]} text={tr("teamTemplates.loading")} />}>
          {(found) => (
            <View style={{ gap: SPACE["4"] }}>
              <View style={{ gap: SPACE["2"] }}>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamTemplates.install.previewTitle")}</Text>
                <View style={{ borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.cardBorder() }}>
                  <Each of={ordered()} key={(item) => item.key}>
                    {(item, index) => (
                      <>
                        <If when={index() > 0}>
                          <FullDivider />
                        </If>
                        <ChoiceRow
                          item={item()}
                          choice={choices()[item().key] ?? { action: "skip" }}
                          preview={found()}
                          needs={(item().needs ?? []).map(nameOf).join("、")}
                          lacks={(item().needs ?? []).filter((key) => choices()[key]?.action === "skip").map(nameOf).join("、")}
                          problem={problems()[item().key]}
                          custom={custom().has(item().key)}
                          disabled={busy()}
                          onChoose={(next) => {
                            const { key } = item();
                            const same = next.action === choices()[key]?.action;
                            choices.set(same ? { ...choices(), [key]: next } : applyChoice(choices(), items(), key, next));
                          }}
                          onCustom={(on) => {
                            const next = new Set(custom());
                            if (on) next.add(item().key);
                            else next.delete(item().key);
                            custom.set(next);
                          }}
                        />
                      </>
                    )}
                  </Each>
                </View>
              </View>
              <If when={sharing()}>
                <Section title={tr("teamTemplates.install.runtimeTitle")}>
                  <Card>
                    <RuntimeFields testID="team-install-runtime" value={shared()} disabled={busy()} onChange={(next) => shared.set(next)} />
                  </Card>
                </Section>
              </If>
            </View>
          )}
        </If>
      </If>
      <If when={created()}>
        {(list) => (
          <View style={{ gap: SPACE["4"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="circle-check" size={15} color={paint.secondary()} />
              <Hint size={FONT["13"]} color={paint.primary()} text={trCount("teamTemplates.install.doneHint", list().length)} />
            </View>
            <View style={{ borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.cardBorder() }}>
              <Each of={list()} key="index">
                {(item, index) => (
                  <>
                    <If when={index() > 0}>
                      <FullDivider />
                    </If>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}>
                      <View style={{ width: 80, flexShrink: 0 }}>
                        <Hint text={tr(`teamTemplates.kinds.${item().kind}`)} color={paint.tertiary()} />
                      </View>
                      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{item().name}</Text>
                      <If when={item().id}>
                        <PillButton
                          testID={`team-install-open-${item().id}`}
                          size="sm"
                          tone="quiet"
                          icon="arrow-right"
                          label={tr("teamTemplates.install.open")}
                          accessibilityLabel={trVars("teamTemplates.install.openItem", { name: item().name })}
                          onPress={() => {
                            const target = item();
                            props.onClose();
                            openCreated(target);
                          }}
                        />
                      </If>
                    </View>
                  </>
                )}
              </Each>
            </View>
            <If when={has("autopilot") || has("employee")}>
              <View style={{ gap: SPACE["1"], paddingHorizontal: SPACE["3.5"], paddingVertical: SPACE["3"], borderRadius: RADIUS.lg, backgroundColor: paint.chip() }}>
                <If when={has("autopilot")}>{advice(tr("teamTemplates.install.autopilotsPaused"))}</If>
                <If when={has("employee")}>{advice(tr("teamTemplates.install.undoHint"))}</If>
              </View>
            </If>
          </View>
        )}
      </If>
    </SettingsDialog>
  );
}

/** At the top of the pages of digital employees and of autopilots; owners and admins only. */
export function InstallFromTemplateButton(props: { testID: string }): JSX.Element {
  const open = signal(false);
  return (
    <If when={canManage()}>
      <PillButton testID={props.testID} icon="layout-template" label={tr("teamTemplates.install.fromTemplate")} onPress={() => open.set(true)} />
      <If when={open()}>
        <InstallDialog template={null} onClose={() => open.set(false)} />
      </If>
    </If>
  );
}
