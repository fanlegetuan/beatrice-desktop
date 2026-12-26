/**
 * [INPUT]:  The labels of issues and those of skills in a Team space.
 * [OUTPUT]: The page "labels"; every member may change them.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `LabelsSettings.tsx`.
 */
import { View, signal, type JSX } from "nsh";
import { requestConfirm, showToast } from "../../../components/ui";
import { currentLocale, tr, trCount, trVars } from "../../../i18n";
import { createSpaceLabelAction, deleteSpaceLabelAction, spaceLabels, updateSpaceLabelAction } from "../../../state/teamSpaceSettingsStore";
import { SPACE } from "../../../theme/scale";
import type { TeamLabelEntry } from "../../../transport/types";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Field, PillButton, SearchField, Table, TableText, TextField } from "../../settings/SettingsKit";
import { LABEL_COLOR_PALETTE } from "../spaceSettingsModel";
import { ColorDot, ColorField, EmptyCard, LineTabs, RowMenu, forSpace, said, showSpaceError } from "./parts";
import { matchesText } from "../../../utils/pinyin";

type Scope = "issue" | "skill";

function LabelDialog(props: { label: TeamLabelEntry | null; scope: Scope; onClose: () => void }): JSX.Element {
  const { label } = props;
  const name = signal(label?.name ?? "");
  const description = signal(label?.description ?? "");
  const color = signal(label?.color ?? LABEL_COLOR_PALETTE[3]!);
  const busy = signal(false);
  async function save(): Promise<void> {
    if (!name().trim() || busy()) return;
    busy.set(true);
    const values = { name: name().trim(), description: description().trim(), color: color() };
    try {
      if (label) {
        await updateSpaceLabelAction({ ...forSpace(), labelId: label.id, ...values });
        said("teamSpaces.labels.saved");
      } else {
        await createSpaceLabelAction({ ...forSpace(), ...values, resource_type: props.scope });
        showToast({ title: trVars("teamSpaces.labels.created", { name: values.name }), tone: "success" });
      }
      props.onClose();
    } catch (err) {
      showSpaceError("label", err);
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-label-dialog"
      title={tr(`teamSpaces.labels.${label ? "editTitle" : "createTitle"}`)}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void save()}
      actions={
        <DialogActions
          testID="team-label"
          cancel={tr("teamSpaces.common.cancel")}
          submit={tr(`teamSpaces.labels.${label ? "save" : "create"}`)}
          busy={busy()}
          disabled={!name().trim()}
          onCancel={props.onClose}
          onSubmit={() => void save()}
        />
      }
    >
      <Field label={tr("teamSpaces.labels.name")}>
        <TextField testID="team-label-name-input" autoFocus maxLength={64} value={name()} placeholder={tr("teamSpaces.labels.namePlaceholder")} onChange={(value) => name.set(value)} />
      </Field>
      <Field label={tr("teamSpaces.labels.description")}>
        <TextField testID="team-label-desc-input" lines={2} maxLength={256} value={description()} placeholder={tr("teamSpaces.labels.descriptionPlaceholder")} onChange={(value) => description.set(value)} />
      </Field>
      <Field label={tr("teamSpaces.labels.color")}>
        <ColorField value={color()} onChange={(value) => color.set(value)} />
      </Field>
    </SettingsDialog>
  );
}

export function LabelsPage(): JSX.Element {
  const scope = signal<Scope>("issue");
  const query = signal("");
  /** `"new"` for a label that is added. */
  const editing = signal<TeamLabelEntry | "new" | null>(null);
  const of = (kind: Scope) => spaceLabels().filter((label) => (label.resource_type ?? "issue") === kind);
  const rows = () => {
    const words = query().trim().toLowerCase();
    return words ? of(scope()).filter((label) => matchesText(label.name, words) || (label.description ?? "").toLowerCase().includes(words)) : of(scope());
  };
  const usage = (count: number) => trCount(scope() === "issue" ? "teamSpaces.labels.usageIssue" : "teamSpaces.labels.usageSkill", count);
  async function remove(label: TeamLabelEntry): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("teamSpaces.labels.deleteConfirmTitle", { name: label.name }),
      description: trVars(`teamSpaces.labels.deleteConfirmDesc.${scope()}`, { count: label.usage_count ?? 0 }),
      confirmLabel: tr("teamSpaces.labels.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteSpaceLabelAction({ ...forSpace(), labelId: label.id });
      said("teamSpaces.labels.deleted");
    } catch (err) {
      showSpaceError("deleteLabel", err);
    }
  }
  return (
    <View testID="team-settings-labels" style={{ gap: SPACE["6"] }}>
      <LineTabs
        label={tr("teamSpaces.labels.scope")}
        active={scope()}
        tabs={(["issue", "skill"] as const).map((kind) => ({
          id: kind,
          testID: `team-labels-scope-${kind}`,
          label: `${tr(`teamSpaces.labels.scopes.${kind}`)} ${of(kind).length}`,
        }))}
        onChange={(kind) => {
          scope.set(kind);
          query.set("");
        }}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 200, maxWidth: 384 }}>
          <SearchField testID="team-labels-search" value={query()} placeholder={tr("teamSpaces.labels.search")} onChange={(value) => query.set(value)} />
        </View>
        <PillButton testID="team-label-new-btn" size="sm" tone="cta" icon="plus" label={tr("teamSpaces.labels.new")} onPress={() => editing.set("new")} />
      </View>
      <Card>
        <If when={rows().length > 0} else={<EmptyCard icon="tag" title={query() ? tr("teamSpaces.labels.noResults") : tr(`teamSpaces.labels.empty.${scope()}`)} />}>
          <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2"] }}>
            <Table
              lastOpen
              columns={[
                { title: tr("teamSpaces.labels.colName") },
                { title: tr("teamSpaces.labels.colDescription"), width: 240, align: "left" },
                { title: tr("teamSpaces.labels.colUsage"), width: 96, align: "left" },
                { title: tr("teamSpaces.labels.colUpdated"), width: 100, align: "left" },
                { title: "", width: 32 },
              ]}
              rows={rows()}
              rowKey={(label) => label.id}
              cells={(label) => [
                <>
                  <ColorDot color={label().color} />
                  <TableText strong text={label().name} />
                </>,
                <TableText quiet text={label().description || "—"} />,
                <TableText quiet text={usage(label().usage_count ?? 0)} />,
                <TableText quiet text={label().updated_at ? new Date(label().updated_at!).toLocaleDateString(currentLocale()) : ""} />,
                <RowMenu
                  testID={`team-label-menu-${label().id}`}
                  label={trVars("teamSpaces.labels.actions", { name: label().name })}
                  actions={[
                    { testID: `team-label-edit-${label().id}`, icon: "pencil", label: tr("teamSpaces.labels.edit"), run: () => editing.set(label()) },
                    { testID: `team-label-delete-${label().id}`, icon: "trash-2", label: tr("teamSpaces.labels.delete"), danger: true, run: () => void remove(label()) },
                  ]}
                />,
              ]}
            />
          </View>
        </If>
      </Card>
      <If when={editing()}>
        {(target) => <LabelDialog scope={scope()} label={target() === "new" ? null : (target() as TeamLabelEntry)} onClose={() => editing.set(null)} />}
      </If>
    </View>
  );
}
