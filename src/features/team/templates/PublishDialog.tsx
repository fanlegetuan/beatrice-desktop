/**
 * [INPUT]:  What a Team space has, and for a new version the template it was published as.
 * [OUTPUT]: The dialog that publishes chosen parts as a template. It says what they need and what never leaves the space.
 * [POS]:    `src/features/team/templates/`. Upstream: `templates/PublishDialog.tsx`.
 */
import { Scroll, Text, View, computed, effect, signal, untracked, type JSX } from "nsh";
import { Icon } from "../../../components/Icon";
import { showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { reportSilentError } from "../../../utils/diagnostics";
import { publishTemplate, readPublishLists, readSquadMembers, readTemplate } from "../../../state/teamTemplatesStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamTemplateItem } from "../../../transport/types";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Checkbox, Field, Hint, Notice, PillButton, TextField, paint } from "../../settings/SettingsKit";
import { forSpace, spaceErrorText } from "../space-settings/parts";
import {
  PUBLISH_KINDS,
  emptySelection,
  missingDependencies,
  publishBody,
  publishCatalog,
  refusedDependencies,
  squadsToRead,
  withMissing,
  type PublishKind,
  type Row,
} from "../teamTemplatesModel";

export const templateErrorKey = (code: string): string => `teamTemplates.errors.${code}`;

export function PublishDialog(props: { template: TeamTemplateItem | null; onClose: () => void }): JSX.Element {
  const { template } = props;
  const name = signal(template?.name ?? "");
  const description = signal(template?.description ?? "");
  const lists = signal<Record<PublishKind, Row[]> | "failed" | null>(null);
  const members = signal<Record<string, Row[]>>({});
  const selection = signal(emptySelection());
  const busy = signal(false);
  const error = signal("");
  const attempt = signal(0);

  const known = () => {
    const state = lists();
    return state && state !== "failed" ? state : null;
  };
  const catalog = computed(() => {
    const all = known();
    return all ? publishCatalog(all, members()) : null;
  });

  effect(() => {
    attempt();
    let live = true;
    lists.set(null);
    Promise.all([readPublishLists(forSpace()), template ? readTemplate(forSpace(), template) : null])
      .then(([all, detail]) => {
        if (!live) return;
        lists.set(all);
        if (!detail) return;
        // What was chosen the last time and is still there.
        const next = emptySelection();
        for (const kind of PUBLISH_KINDS) next[kind] = (detail.sourceIds[`${kind}_ids`] ?? []).filter((id) => all[kind].some((row) => row.id === id));
        selection.set(next);
        name.set(detail.name);
        description.set(detail.description);
      })
      .catch(() => live && lists.set("failed"));
    return () => {
      live = false;
    };
  });

  /** The list of squads shows some of their members only: the rest is read once a squad is chosen or needed. */
  const unread = computed(() => {
    const all = known();
    const found = catalog();
    return all && found ? squadsToRead(all, found.dependencies, selection()).filter((id) => !members()[id]) : [];
  });
  effect(() => {
    const ids = unread();
    if (ids.length === 0) return;
    untracked(() => {
      for (const id of ids) {
        readSquadMembers(forSpace(), id)
          .catch((err) => {
            reportSilentError("team.publishTemplate.loadSquadMembers", err);
            return [];
          })
          .then((rows) => members.set({ ...members(), [id]: rows }));
      }
    });
  });

  const options = (kind: PublishKind) => catalog()?.options[kind] ?? [];
  const missing = () => missingDependencies(catalog()?.dependencies ?? [], selection());
  const picked = () => PUBLISH_KINDS.reduce((sum, kind) => sum + selection()[kind].length, 0);
  const total = () => PUBLISH_KINDS.reduce((sum, kind) => sum + options(kind).length, 0);
  const blocked = () => (!name().trim() ? tr("teamTemplates.publish.needName") : picked() === 0 ? tr("teamTemplates.publish.needItems") : "");
  const chooseAll = (kinds: readonly PublishKind[], on: boolean) => {
    const next = { ...selection() };
    for (const kind of kinds) next[kind] = on ? options(kind).map((option) => option.id) : [];
    selection.set(next);
  };
  const toggle = (kind: PublishKind, id: string, on: boolean) =>
    selection.set({ ...selection(), [kind]: on ? [...selection()[kind], id] : selection()[kind].filter((other) => other !== id) });

  async function publish(): Promise<void> {
    if (busy() || blocked() || unread().length > 0) return;
    busy.set(true);
    error.set("");
    try {
      const version = await publishTemplate(forSpace(), publishBody(name(), description(), selection()), template ?? undefined);
      showToast({
        title: template
          ? trVars("teamTemplates.publish.versionDone", { name: name().trim(), version: version ?? "" })
          : trVars("teamTemplates.publish.done", { name: name().trim() }),
        tone: "success",
      });
      props.onClose();
    } catch (err) {
      const failed = err as { code?: string; data?: { names?: unknown } } | null;
      const refused = failed?.code === "template_incomplete" ? refusedDependencies(failed.data) : [];
      if (refused.length > 0) {
        // The server knows of more: it is chosen now, and the user publishes again.
        selection.set(withMissing(selection(), [...(catalog()?.dependencies ?? []), ...refused]));
        error.set(trVars("teamTemplates.errors.template_incomplete", { names: refused.flatMap((dependency) => dependency.needs.map((need) => need.name)).join("、") }));
      } else {
        const names = Array.isArray(failed?.data?.names) ? failed.data.names.join("、") : "";
        error.set(spaceErrorText(err, templateErrorKey).replace("{names}", names));
      }
      busy.set(false);
    }
  }

  return (
    <SettingsDialog
      testID="team-template-publish-dialog"
      width={640}
      title={template ? trVars("teamTemplates.publish.versionTitle", { name: template.name }) : tr("teamTemplates.publish.title")}
      desc={template ? tr("teamTemplates.publish.versionHint") : undefined}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void publish()}
      footer={
        <Hint testID="team-template-publish-note" size={error() ? FONT["13"] : FONT.xs} color={error() ? paint.error() : paint.secondary()} text={error() || blocked()} />
      }
      actions={
        <DialogActions
          testID="team-template-publish"
          cancel={tr("teamTemplates.cancel")}
          submit={tr(template ? "teamTemplates.publish.versionSubmit" : "teamTemplates.publish.submit")}
          busy={busy()}
          disabled={Boolean(blocked()) || unread().length > 0}
          onCancel={props.onClose}
          onSubmit={() => void publish()}
        />
      }
    >
      <Field label={tr("teamTemplates.publish.name")}>
        <TextField testID="team-template-name" autoFocus maxLength={128} value={name()} placeholder={tr("teamTemplates.publish.namePlaceholder")} onChange={(value) => name.set(value)} />
      </Field>
      <Field label={tr("teamTemplates.publish.description")}>
        <TextField testID="team-template-desc" lines={2} maxLength={2000} value={description()} placeholder={tr("teamTemplates.publish.descriptionPlaceholder")} onChange={(value) => description.set(value)} />
      </Field>
      <If when={lists() === null}>
        <Hint size={FONT["13"]} text={tr("teamTemplates.loading")} />
      </If>
      <If when={lists() === "failed"}>
        <Notice text={tr("teamTemplates.errors.generic")} retry={tr("team.settings.retry")} onRetry={() => attempt.set(attempt() + 1)} />
      </If>
      <If when={known() && total() === 0}>
        <Hint size={FONT["13"]} text={tr("teamTemplates.publish.nothing")} />
      </If>
      <If when={total() > 0}>
        <View style={{ gap: SPACE["3"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"], paddingBottom: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border() }}>
            <Checkbox testID="team-template-all" label={tr("teamTemplates.selectAll")} checked={picked() === total()} mixed={picked() > 0} onChange={() => chooseAll(PUBLISH_KINDS, picked() !== total())} />
            <Hint text={trVars("teamTemplates.selectionCount", { picked: picked(), total: total() })} />
          </View>
          <Each of={PUBLISH_KINDS.filter((kind) => options(kind).length > 0)} key={(kind) => kind}>
            {(kind) => {
              const chosen = () => selection()[kind()];
              const all = () => chosen().length === options(kind()).length;
              return (
                <View style={{ gap: SPACE["1"] }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Checkbox
                      testID={`team-template-kind-${kind()}`}
                      label={tr(`teamTemplates.kinds.${kind()}`)}
                      accessibilityLabel={trVars("teamTemplates.selectGroup", { group: tr(`teamTemplates.kinds.${kind()}`) })}
                      checked={all()}
                      mixed={chosen().length > 0}
                      onChange={() => chooseAll([kind()], !all())}
                    />
                    <Hint text={`${chosen().length}/${options(kind()).length}`} color={paint.tertiary()} />
                  </View>
                  <Scroll style={{ maxHeight: 160, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.cardBorder() }} contentStyle={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"] }}>
                    <Each of={options(kind())} key={(option) => option.id}>
                      {(option) => (
                        <Checkbox testID={`team-template-item-${option().id}`} label={option().name} checked={chosen().includes(option().id)} onChange={(on) => toggle(kind(), option().id, on)} />
                      )}
                    </Each>
                  </Scroll>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
      <If when={missing().length > 0}>
        <View testID="template-missing-deps" style={{ alignItems: "flex-start", gap: 6, paddingHorizontal: SPACE["3.5"], paddingVertical: SPACE["3"], borderRadius: RADIUS.lg, backgroundColor: paint.chip() }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="triangle-alert" size={14} color={paint.warning()} />
            <Text style={{ flexShrink: 1, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.warning() }}>{tr("teamTemplates.publish.depsTitle")}</Text>
          </View>
          <Each of={missing()} key={(dependency) => `${dependency.kind}:${dependency.id}`}>
            {(dependency) => (
              <Hint
                size={FONT["13"]}
                color={paint.primary()}
                text={trVars(`teamTemplates.publish.deps.${dependency().kind}`, { name: dependency().name, needs: dependency().needs.map((need) => need.name).join("、") })}
              />
            )}
          </Each>
          <PillButton testID="team-template-add-deps" size="sm" label={tr("teamTemplates.publish.addDeps")} disabled={unread().length > 0} onPress={() => selection.set(withMissing(selection(), catalog()?.dependencies ?? []))} />
        </View>
      </If>
      <View style={{ flexDirection: "row", gap: SPACE["2"], paddingHorizontal: SPACE["3.5"], paddingVertical: SPACE["3"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.cardBorder() }}>
        <Icon name="lock" size={14} color={paint.secondary()} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Hint size={FONT["13"]} text={tr("teamTemplates.publish.excluded")} />
        </View>
      </View>
    </SettingsDialog>
  );
}
