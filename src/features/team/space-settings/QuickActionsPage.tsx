/**
 * [INPUT]:  The quick actions of a Team space, archived ones too.
 * [OUTPUT]: The page "quick-actions". Owners and admins keep those of the team, everyone their own.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `QuickActionsSettings.tsx`, `quick-actions/QuickActionDialog.tsx`.
 */
import { View, signal, type JSX } from "nsh";
import { Icon } from "../../../components/Icon";
import { AppSelect, requestConfirm } from "../../../components/ui";
import { currentLocale, tr, trCount, trVars } from "../../../i18n";
import { connectionMode, credentials } from "../../../state/appStore";
import { createSpaceQuickActionItem, deleteSpaceQuickActionItem, spaceQuickActions, updateSpaceQuickActionItem } from "../../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceSquads } from "../../../state/teamStore";
import { FONT, SPACE } from "../../../theme/scale";
import type { QuickActionVisibility, TeamQuickActionItem } from "../../../transport/types";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Chip, Field, Hint, PillButton, SearchField, Table, TableText, TextField, paint } from "../../settings/SettingsKit";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import { EmptyCard, RowMenu, canManage, forSpace, said, showSpaceError, spaceErrorText } from "./parts";
import { matchesText } from "../../../utils/pinyin";

const MAX_NAME = 32;
const MAX_DESCRIPTION = 200;
const MAX_PROMPT = 4000;
const errorKey = (code: string): string => `teamQuickActions.errors.${code}`;

type Executor = "employee" | "squad" | "none";

function QuickActionDialog(props: { action: TeamQuickActionItem | null; onClose: () => void }): JSX.Element {
  const { action } = props;
  const admin = canManage();
  const name = signal(action?.name ?? "");
  const description = signal(action?.description ?? "");
  const visibility = signal<QuickActionVisibility>(action?.visibility ?? (admin ? "public" : "private"));
  const executor = signal<Executor>(action ? action.target_type || "none" : "employee");
  const target = signal(action?.target_id ?? "");
  const prompt = signal(action?.prompt ?? "");
  const busy = signal(false);
  const error = signal("");

  // What a team action calls must be open to everyone; for one's own it is enough that the user may call it.
  const live = () => spaceEmployees().filter((employee) => !employee.archived_at);
  const usable = (id: string | undefined) => {
    const employee = live().find((other) => other.id === id);
    return Boolean(employee) && (visibility() === "public" ? employee!.access === "space" : employee!.can_invoke !== false);
  };
  const targets = () =>
    executor() === "employee"
      ? live().filter((employee) => usable(employee.id)).map((employee) => ({ value: employee.id, label: employee.display_name }))
      : executor() === "squad"
        ? spaceSquads().filter((squad) => !squad.archived_at && usable(squad.leader_id)).map((squad) => ({ value: squad.id, label: squad.name }))
        : [];
  // The server takes no templates.
  const template = () => /\{\{[^}]*\}\}/.exec(prompt())?.[0];
  const ready = () => name().trim() !== "" && prompt().trim() !== "" && !template() && (executor() === "none" || target() !== "");

  async function submit(): Promise<void> {
    if (busy() || !ready()) return;
    busy.set(true);
    error.set("");
    const chosen = executor();
    const values = {
      name: name().trim(),
      description: description().trim(),
      visibility: visibility(),
      target_type: chosen === "none" ? ("" as const) : chosen,
      target_id: chosen === "none" ? "" : target(),
      prompt: prompt().trim(),
    };
    try {
      if (action) await updateSpaceQuickActionItem({ ...forSpace(), quickActionId: action.id, patch: values });
      else await createSpaceQuickActionItem({ ...forSpace(), ...values });
      said(`teamQuickActions.toast.${action ? "saved" : "created"}`);
      props.onClose();
    } catch (err) {
      error.set(spaceErrorText(err, errorKey));
      busy.set(false);
    }
  }

  return (
    <SettingsDialog
      testID="team-qa-dialog"
      width={520}
      title={tr(`teamQuickActions.dialog.${action ? "editTitle" : "createTitle"}`)}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      actions={
        <DialogActions
          testID="team-qa"
          cancel={tr("teamQuickActions.common.cancel")}
          submit={tr(action ? "teamQuickActions.common.save" : "teamQuickActions.dialog.create")}
          busy={busy()}
          disabled={!ready()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <Field label={tr("teamQuickActions.dialog.name")}>
        <TextField testID="team-qa-name-input" autoFocus maxLength={MAX_NAME} value={name()} placeholder={tr("teamQuickActions.dialog.namePlaceholder")} onChange={(value) => name.set(value)} />
      </Field>
      <Field label={tr("teamQuickActions.dialog.descriptionLabel")}>
        <TextField testID="team-qa-desc-input" maxLength={MAX_DESCRIPTION} value={description()} placeholder={tr("teamQuickActions.dialog.descriptionPlaceholder")} onChange={(value) => description.set(value)} />
      </Field>
      <Field label={tr("teamQuickActions.dialog.visibility")} hint={admin ? undefined : tr("teamQuickActions.dialog.visibilityMemberHint")}>
        <View style={{ flexDirection: "row" }}>
          <SettingsSegmentedControl
            testID="team-qa-visibility"
            ariaLabel={tr("teamQuickActions.dialog.visibility")}
            value={visibility()}
            options={(admin ? (["private", "public"] as const) : (["private"] as const)).map((value) => ({ value, label: tr(`teamQuickActions.visibility.${value}`), testID: `team-qa-vis-${value}` }))}
            onValueChange={(value) => {
              visibility.set(value);
              target.set("");
            }}
          />
        </View>
      </Field>
      <Field label={tr("teamQuickActions.dialog.executor")} hint={visibility() === "public" ? tr("teamQuickActions.dialog.executorPublicHint") : undefined}>
        <View style={{ gap: SPACE["2"], alignItems: "flex-start" }}>
          <SettingsSegmentedControl
            testID="team-qa-executor"
            ariaLabel={tr("teamQuickActions.dialog.executor")}
            value={executor()}
            options={(["employee", "squad", "none"] as const).map((value) => ({ value, label: tr(`teamQuickActions.executor.${value}`), testID: `team-qa-target-${value}` }))}
            onValueChange={(value) => {
              executor.set(value);
              target.set("");
            }}
          />
          <If when={executor() !== "none"}>
            <AppSelect
              testID="team-qa-target-select"
              optionTestIDPrefix="team-qa-actor-"
              accessibilityLabel={tr("teamQuickActions.dialog.target")}
              triggerStyle={{ width: "100%" }}
              value={target()}
              placeholder={tr(`teamQuickActions.dialog.${targets().length > 0 ? "targetPlaceholder" : "noTargets"}`)}
              disabled={targets().length === 0}
              options={targets()}
              onChange={(value) => target.set(value)}
            />
          </If>
        </View>
      </Field>
      <Field label={tr("teamQuickActions.dialog.prompt")} hint={tr("teamQuickActions.dialog.promptHint")}>
        <TextField testID="team-qa-prompt-input" lines={6} maxLength={MAX_PROMPT} value={prompt()} placeholder={tr("teamQuickActions.dialog.promptPlaceholder")} onChange={(value) => prompt.set(value)} />
      </Field>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: SPACE["3"] }}>
        <Hint color={paint.error()} text={template() ? trVars("teamQuickActions.dialog.templateToken", { token: template()! }) : ""} />
        <Hint text={`${prompt().length}/${MAX_PROMPT}`} />
      </View>
      <If when={error()}>{(text) => <Hint testID="team-qa-error" size={FONT["13"]} color={paint.error()} text={text()} />}</If>
    </SettingsDialog>
  );
}

function Target(props: { action: TeamQuickActionItem }): JSX.Element {
  // A team action whose target became private stays, but calling it is refused.
  const closed = () => props.action.visibility === "public" && !props.action.target_public;
  return (
    <If when={props.action.target_type} else={<TableText quiet text={tr("teamQuickActions.executor.none")} />}>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
        <If when={props.action.target_missing || closed()}>
          <Icon name="triangle-alert" size={12} color={props.action.target_missing ? paint.error() : paint.warning()} />
        </If>
        <Hint
          color={props.action.target_missing ? paint.error() : closed() ? paint.warning() : undefined}
          text={
            props.action.target_missing
              ? tr("teamQuickActions.table.targetMissing")
              : `${props.action.target_name ?? ""}${props.action.target_public ? "" : ` · ${tr("teamQuickActions.table.targetPrivate")}`}`
          }
        />
      </View>
    </If>
  );
}

export function QuickActionsPage(): JSX.Element {
  const query = signal("");
  const editing = signal<TeamQuickActionItem | "new" | null>(null);
  const me = () => (connectionMode() === "demo" ? "usr-demo-1" : credentials()?.userId);
  const live = (action: TeamQuickActionItem) => action.status !== "archived";
  const mayChange = (action: TeamQuickActionItem) => (action.visibility === "public" ? canManage() : action.created_by === me());
  const rows = () => {
    const words = query().trim().toLowerCase();
    return spaceQuickActions()
      .filter((action) => !words || matchesText(action.name, words) || (action.target_name ?? "").toLowerCase().includes(words))
      .sort((a, b) => Number(live(b)) - Number(live(a)));
  };
  async function setArchived(action: TeamQuickActionItem): Promise<void> {
    try {
      await updateSpaceQuickActionItem({ ...forSpace(), quickActionId: action.id, patch: { status: live(action) ? "archived" : "active" } });
    } catch (err) {
      showSpaceError("archiveQuickAction", err, errorKey);
    }
  }
  async function remove(action: TeamQuickActionItem): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("teamQuickActions.delete.title", { name: action.name }),
      description: tr("teamQuickActions.delete.description"),
      confirmLabel: tr("teamQuickActions.delete.confirm"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteSpaceQuickActionItem({ ...forSpace(), quickActionId: action.id });
      said("teamQuickActions.toast.deleted");
    } catch (err) {
      showSpaceError("deleteQuickAction", err, errorKey);
    }
  }
  return (
    <View testID="team-settings-quick-actions" style={{ gap: SPACE["6"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 200, maxWidth: 384 }}>
          <SearchField testID="team-qa-search" value={query()} placeholder={tr("teamQuickActions.page.search")} onChange={(value) => query.set(value)} />
        </View>
        <PillButton testID="team-qa-new-btn" size="sm" tone="cta" icon="plus" label={tr("teamQuickActions.page.new")} onPress={() => editing.set("new")} />
      </View>
      <Card>
        <If when={rows().length > 0} else={<EmptyCard icon="zap" title={tr(`teamQuickActions.page.${query() ? "noResults" : "emptyTitle"}`)} />}>
          <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2"] }}>
            <Table
              lastOpen
              columns={[
                { title: tr("teamQuickActions.table.name") },
                { title: tr("teamQuickActions.table.target"), width: 200, align: "left" },
                { title: tr("teamQuickActions.table.visibility"), width: 88, align: "left" },
                { title: tr("teamQuickActions.table.usage"), width: 88, align: "left" },
                { title: tr("teamQuickActions.table.updated"), width: 96, align: "left" },
                { title: "", width: 32 },
              ]}
              rows={rows()}
              rowKey={(action) => action.id}
              cells={(action) => [
                <View style={{ flex: 1, minWidth: 0, opacity: live(action()) ? 1 : 0.6 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                    <Icon name="zap" size={14} color={paint.secondary()} />
                    <TableText strong text={action().name} />
                    <If when={!live(action())}>
                      <Chip text={tr("teamQuickActions.table.archived")} color={paint.tertiary()} />
                    </If>
                  </View>
                  <If when={action().description}>
                    {(text) => (
                      <View style={{ paddingLeft: 22 }}>
                        <Hint text={text()} />
                      </View>
                    )}
                  </If>
                </View>,
                <Target action={action()} />,
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                  <Icon name={action().visibility === "public" ? "globe" : "lock"} size={12} color={paint.secondary()} />
                  <Hint text={tr(`teamQuickActions.visibility.${action().visibility}`)} />
                </View>,
                <TableText
                  quiet
                  text={
                    action().use_count
                      ? trCount("teamQuickActions.table.usedCount", action().use_count!)
                      : tr("teamQuickActions.table.neverUsed")
                  }
                />,
                <TableText quiet text={action().updated_at ? new Date(action().updated_at!).toLocaleDateString(currentLocale()) : ""} />,
                <If when={mayChange(action())}>
                  <RowMenu
                    testID={`team-qa-menu-${action().id}`}
                    label={trVars("teamQuickActions.table.actions", { name: action().name })}
                    actions={[
                      { testID: `team-qa-edit-${action().id}`, icon: "pencil", label: tr("teamQuickActions.table.edit"), run: () => editing.set(action()) },
                      {
                        testID: `team-qa-archive-${action().id}`,
                        icon: live(action()) ? "archive" : "archive-restore",
                        label: tr(`teamQuickActions.table.${live(action()) ? "archive" : "restore"}`),
                        run: () => void setArchived(action()),
                      },
                      { testID: `team-qa-delete-${action().id}`, icon: "trash-2", label: tr("teamQuickActions.table.delete"), danger: true, run: () => void remove(action()) },
                    ]}
                  />
                </If>,
              ]}
            />
          </View>
        </If>
      </Card>
      <If when={editing()}>
        {(target) => <QuickActionDialog action={target() === "new" ? null : (target() as TeamQuickActionItem)} onClose={() => editing.set(null)} />}
      </If>
    </View>
  );
}
