/**
 * [INPUT]:  The statuses of a Team space by category, and the workflows that use them.
 * [OUTPUT]: The library under the workflows. Owners and admins add, change, order and archive; built-in ones stay as they are.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `workflows/StatusLibrary.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import {
  createSpaceStatusAction,
  deleteSpaceStatusAction,
  moveSpaceStatusAction,
  spaceStatuses,
  spaceWorkflows,
  updateSpaceStatusAction,
} from "../../../state/teamSpaceSettingsStore";
import { FONT, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamStatusEntry } from "../../../transport/types";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Chip, Field, FullDivider, Hint, PillButton, Section, TextField, paint } from "../../settings/SettingsKit";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import {
  STATUS_CATEGORIES,
  STATUS_DEFAULT_COLORS,
  STATUS_DESCRIPTION_MAX,
  STATUS_NAME_MAX,
  statusUsageInWorkflows,
  type StatusCategory,
} from "../spaceSettingsModel";
import { localizedStatusDescription, localizedStatusName } from "../statusNames";
import { workflowErrorKey } from "../WorkflowParts";
import { ColorDot, ColorField, RowMenu, SortableRow, canManage, forSpace, said, showSpaceError, spaceErrorText, type RowAction } from "./parts";

function StatusDialog(props: { status: TeamStatusEntry | null; onClose: () => void }): JSX.Element {
  const { status } = props;
  const name = signal(status?.name ?? "");
  const category = signal<StatusCategory>((status?.category as StatusCategory | undefined) ?? "started");
  const color = signal(status?.color ?? STATUS_DEFAULT_COLORS.started);
  const description = signal(status?.description ?? "");
  const busy = signal(false);
  const error = signal("");
  // Too long is said, not cut off.
  const nameTooLong = () => [...name().trim()].length > STATUS_NAME_MAX;
  const descriptionTooLong = () => [...description()].length > STATUS_DESCRIPTION_MAX;
  const ready = () => name().trim() !== "" && !nameTooLong() && !descriptionTooLong();
  async function submit(): Promise<void> {
    if (!ready() || busy()) return;
    busy.set(true);
    error.set("");
    const values = { name: name(), color: color(), description: description() };
    try {
      if (status) await updateSpaceStatusAction({ ...forSpace(), statusId: status.id, ...values });
      else {
        const made = await createSpaceStatusAction({ ...forSpace(), category: category(), ...values });
        showToast({ title: trVars("teamWorkflows.statuses.created", { key: made?.key ?? "" }), tone: "success" });
      }
      props.onClose();
    } catch (err) {
      error.set(spaceErrorText(err, workflowErrorKey));
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-status-editor-modal"
      title={tr(`teamWorkflows.statuses.${status ? "editTitle" : "createTitle"}`)}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      actions={
        <DialogActions testID="team-settings-status" cancel={tr("teamWorkflows.common.cancel")} submit={tr("teamWorkflows.common.save")} busy={busy()} disabled={!ready()} onCancel={props.onClose} onSubmit={() => void submit()} />
      }
    >
      <Field label={tr("teamWorkflows.statuses.name")} error={nameTooLong() ? trVars("teamWorkflows.statuses.nameTooLong", { max: STATUS_NAME_MAX }) : undefined}>
        <TextField testID="team-settings-status-name" autoFocus value={name()} error={nameTooLong()} placeholder={tr("teamWorkflows.statuses.namePlaceholder")} onChange={(value) => name.set(value)} />
      </Field>
      <Field label={tr("teamWorkflows.statuses.category")} hint={status ? tr("teamWorkflows.statuses.categoryLocked") : undefined}>
        <View style={{ flexDirection: "row" }}>
          <If when={status === null} else={<Chip text={tr(`teamWorkflows.categories.${category()}`)} />}>
            <SettingsSegmentedControl
              ariaLabel={tr("teamWorkflows.statuses.category")}
              value={category()}
              options={STATUS_CATEGORIES.map((value) => ({ value, label: tr(`teamWorkflows.categories.${value}`), testID: `team-settings-status-cat-opt-${value}` }))}
              onValueChange={(next) => {
                if (color() === STATUS_DEFAULT_COLORS[category()]) color.set(STATUS_DEFAULT_COLORS[next]);
                category.set(next);
              }}
            />
          </If>
        </View>
      </Field>
      <Field label={tr("teamWorkflows.statuses.color")}>
        <ColorField value={color()} onChange={(value) => color.set(value)} />
      </Field>
      <Field label={tr("teamWorkflows.statuses.description")} error={descriptionTooLong() ? trVars("teamWorkflows.statuses.descriptionTooLong", { max: STATUS_DESCRIPTION_MAX }) : undefined}>
        <TextField testID="team-settings-status-desc" lines={2} value={description()} error={descriptionTooLong()} placeholder={tr("teamWorkflows.statuses.descriptionPlaceholder")} onChange={(value) => description.set(value)} />
      </Field>
      <If when={error()}>{(text) => <Hint testID="team-settings-status-error" size={FONT["13"]} color={paint.error()} text={text()} />}</If>
    </SettingsDialog>
  );
}

export function StatusLibrary(): JSX.Element {
  /** `"new"` for a status that is added. */
  const editing = signal<TeamStatusEntry | "new" | null>(null);
  let moving = false;
  async function move(status: TeamStatusEntry, to: number): Promise<void> {
    if (moving) return;
    moving = true;
    try {
      await moveSpaceStatusAction({ ...forSpace(), statusId: status.id, to });
    } catch (err) {
      showSpaceError("moveStatus", err, workflowErrorKey);
    } finally {
      moving = false;
    }
  }
  async function archive(status: TeamStatusEntry): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("teamWorkflows.statuses.archiveTitle", { name: status.name }),
      description: trVars("teamWorkflows.statuses.archiveDesc", { name: status.name }),
      confirmLabel: tr("teamWorkflows.statuses.archive"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteSpaceStatusAction({ ...forSpace(), statusId: status.id });
      said("teamWorkflows.statuses.archived");
    } catch (err) {
      showSpaceError("archiveStatus", err, workflowErrorKey);
    }
  }
  const usage = (status: TeamStatusEntry) => {
    const count = statusUsageInWorkflows(status.key ?? "", spaceWorkflows());
    return count > 0 ? trCount("teamWorkflows.statuses.usedBy", count) : tr("teamWorkflows.statuses.unused");
  };
  const actionsOf = (status: TeamStatusEntry, index: number, count: number): RowAction[] => [
    ...(status.is_system ? [] : [{ testID: `team-status-edit-${status.id}`, icon: "pencil" as const, label: tr("teamWorkflows.statuses.edit"), run: () => editing.set(status) }]),
    ...(count > 1
      ? [
          { testID: `team-status-up-${status.id}`, icon: "arrow-up" as const, label: tr("teamWorkflows.statuses.moveUp"), disabled: index === 0, run: () => void move(status, index - 1) },
          { testID: `team-status-down-${status.id}`, icon: "arrow-down" as const, label: tr("teamWorkflows.statuses.moveDown"), disabled: index === count - 1, run: () => void move(status, index + 1) },
        ]
      : []),
    ...(status.is_system ? [] : [{ testID: `team-status-delete-${status.id}`, icon: "archive" as const, label: tr("teamWorkflows.statuses.archive"), danger: true, run: () => void archive(status) }]),
  ];
  return (
    <Section
      testID="team-status-library"
      title={tr("teamWorkflows.statuses.title")}
      aside={
        <If when={canManage()}>
          <PillButton testID="team-status-open-create-btn" size="sm" tone="cta" icon="plus" label={tr("teamWorkflows.statuses.add")} onPress={() => editing.set("new")} />
        </If>
      }
    >
      <Each of={STATUS_CATEGORIES} key={(category) => category}>
        {(category) => {
          const rows = () => spaceStatuses().filter((status) => (status.category ?? "started") === category());
          return (
            <If when={rows().length > 0}>
              <Card testID={`team-status-category-${category()}`}>
                <View style={{ paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}>
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamWorkflows.categories.${category()}`)}</Text>
                  <Hint text={tr(`teamWorkflows.categoryHints.${category()}`)} />
                </View>
                <Each of={rows()} key={(status) => status.id}>
                  {(status, index) => {
                    const actions = () => (canManage() ? actionsOf(status(), index(), rows().length) : []);
                    return (
                      <>
                        <FullDivider />
                        <SortableRow
                          testID={`team-status-row-${status().id}`}
                          list={`status-${category()}`}
                          index={index()}
                          sortable={canManage() && rows().length > 1}
                          onMove={(from, to) => {
                            const row = rows()[from];
                            if (row) void move(row, to);
                          }}
                          style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}
                        >
                          {(handle) => (
                            <>
                              <If when={canManage()}>{handle}</If>
                              <ColorDot color={status().color} />
                              <View style={{ flex: 1, minWidth: 0 }}>
                                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                                  <Text style={{ flexShrink: 1, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                    {localizedStatusName(status(), status().key ?? status().name)}
                                  </Text>
                                  <If when={status().is_system}>
                                    <Chip text={tr("teamWorkflows.statuses.builtin")} />
                                  </If>
                                </View>
                                <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                  {[localizedStatusDescription(status()), status().is_system ? "" : usage(status())].filter(Boolean).join(" ").replace(/^· /, "")}
                                </Text>
                              </View>
                              <If when={actions().length > 0}>
                                <RowMenu testID={`team-status-menu-${status().id}`} label={trVars("teamWorkflows.statuses.actions", { name: status().name })} actions={actions()} />
                              </If>
                            </>
                          )}
                        </SortableRow>
                      </>
                    );
                  }}
                </Each>
              </Card>
            </If>
          );
        }}
      </Each>
      <If when={canManage()}>
        <Hint text={tr("teamWorkflows.statuses.builtinLocked")} />
      </If>
      <If when={editing()}>
        {(target) => <StatusDialog status={target() === "new" ? null : (target() as TeamStatusEntry)} onClose={() => editing.set(null)} />}
      </If>
    </Section>
  );
}
