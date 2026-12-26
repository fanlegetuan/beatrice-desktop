/**
 * [INPUT]:  The saved views of the space, and how the page shows its issues now.
 * [OUTPUT]: `SaveViewDialog`: a name for the view as it is, for oneself or the team; `ManageViewsDialog`: names, sharing, pins, order (by
 *           their handles) and deleting; `savedViewsOf`, `canEditView`, `saveChangedView`, `savedViewError`.
 * [POS]:    `src/features/team/`, opened by the view menu of `IssueViewToolbar.tsx`. Upstream: `issue-views/SavedViews.tsx`.
 */
import { Scroll, View, linkedSignal, signal, untracked, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpace, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import type { MyIssuesScope } from "../../state/myIssuesScope";
import { createSavedViewAction, deleteSavedViewAction, savedIssueViews, updateSavedViewAction } from "../../state/teamP1Store";
import { pinnedTeamItems, togglePinTeamItem } from "../../state/teamStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import type { SavedIssueViewRecord } from "../../transport/teamP1Client";
import { messageOf } from "../../utils/errors";
import { DialogActions, SettingsDialog } from "../settings/SettingsDialog";
import { Checkbox, Hint, PillButton, TextField, paint } from "../settings/SettingsKit";
import { toWireSavedViewConfig, type IssueViewConfig } from "./issueViewsModel";
import { SortableRow } from "./space-settings/parts";
import { canManageSpace } from "./spaceSettingsModel";

/** As the server has it. */
const NAME_MAX = 80;

export interface ShownIssues {
  isMyIssues: boolean;
  myScope: MyIssuesScope;
  config: IssueViewConfig;
}

export const savedViewsOf = (isMyIssues: boolean): SavedIssueViewRecord[] => savedIssueViews().filter((view) => (view.config?.scope ?? "issues") === (isMyIssues ? "my" : "issues"));

export const canEditView = (view: SavedIssueViewRecord): boolean =>
  activeSpace()?.role !== "guest" && (!view.user_id || view.user_id === credentials()?.userId || (view.shared && canManageSpace(activeSpace()?.role)));

export function savedViewError(err: unknown): string {
  const text = messageOf(err);
  return (err as { status?: unknown } | null)?.status === 409 || /\b409\b|revision_conflict/i.test(text) ? tr("teamIssueViews.conflict") : text;
}

const wireOf = ({ isMyIssues, myScope, config }: ShownIssues): Record<string, unknown> =>
  toWireSavedViewConfig(config, { scope: isMyIssues ? "my" : "issues", my_scope: isMyIssues ? myScope : undefined });

/** The view as it is shown now takes the place of the one that was saved. */
export async function saveChangedView(view: SavedIssueViewRecord, shown: ShownIssues, onSaved: (view: SavedIssueViewRecord) => void): Promise<void> {
  // Which of the user's own issues it is about stays as it was.
  const myScope = (view.config?.my_scope as MyIssuesScope | undefined) ?? shown.myScope;
  try {
    const config = wireOf({ isMyIssues: shown.isMyIssues, myScope, config: shown.config });
    onSaved(await updateSavedViewAction(connectionMode(), credentials(), view, { config }, refreshCurrentCredentials));
  } catch (err) {
    showToast({ title: savedViewError(err), tone: "error" });
  }
}

export function SaveViewDialog(props: ShownIssues & { onClose: () => void; onSaved: (view: SavedIssueViewRecord) => void }): JSX.Element {
  const name = signal("");
  const shared = signal(false);
  const busy = signal(false);
  const error = signal("");
  async function submit(): Promise<void> {
    if (busy() || !name().trim()) return;
    busy.set(true);
    error.set("");
    try {
      const made = await createSavedViewAction(connectionMode(), credentials(), resolveActiveSpaceId(), name(), !props.isMyIssues && shared(), wireOf(props), refreshCurrentCredentials);
      if (made) props.onSaved(made);
      props.onClose();
    } catch (err) {
      error.set(savedViewError(err));
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-save-view-dialog"
      title={tr("teamIssueViews.saveTitle")}
      width={520}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      footer={<If when={error()}>{(text) => <Hint text={text()} color={paint.error()} />}</If>}
      actions={
        <DialogActions
          testID="team-saved-view-save"
          cancel={tr("teamIssueViews.cancel")}
          submit={tr("teamIssueViews.saveSubmit")}
          busy={busy()}
          disabled={!name().trim()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <TextField
        testID="team-saved-view-name-input"
        label={tr("teamIssueViews.name")}
        placeholder={tr("teamIssueViews.namePlaceholder")}
        autoFocus
        maxLength={NAME_MAX}
        value={name()}
        onChange={(value) => name.set(value)}
        onSubmit={() => void submit()}
      />
      <If when={!props.isMyIssues}>
        <Checkbox testID="team-saved-view-share-toggle" label={tr("teamIssueViews.shareWithTeam")} checked={shared()} onChange={(on) => shared.set(on)} />
      </If>
    </SettingsDialog>
  );
}

/** Before the one at `at`. */
function positionAt(views: readonly SavedIssueViewRecord[], at: number): number {
  const [before, after] = [views[at - 1], views[at]];
  if (before && after) return (before.position + after.position) / 2;
  if (after) return after.position - 1;
  return before ? before.position + 1 : 0;
}

export function ManageViewsDialog(props: { isMyIssues: boolean; onClose: () => void; onDeleted: (id: string) => void }): JSX.Element {
  const error = signal("");
  // Where it was dropped, until the server has said so (or refused).
  const views = linkedSignal(() => savedViewsOf(props.isMyIssues));
  // One change of a view after the other: each needs the revision the last one made.
  const queues = new Map<string, Promise<unknown>>();
  function change(id: string, patch: { name?: string; shared?: boolean; position?: number }): void {
    const send = async (): Promise<void> => {
      const view = untracked(savedIssueViews).find((other) => other.id === id);
      if (!view) return;
      try {
        await updateSavedViewAction(connectionMode(), credentials(), view, patch, refreshCurrentCredentials);
        error.set("");
      } catch (err) {
        error.set(savedViewError(err));
        views.set(savedViewsOf(props.isMyIssues));
      }
    };
    queues.set(id, (queues.get(id) ?? Promise.resolve()).then(send));
  }
  function move(from: number, to: number): void {
    const list = views();
    const moved = list[from];
    if (!moved) return;
    const rest = list.filter((view) => view.id !== moved.id);
    views.set([...rest.slice(0, to), moved, ...rest.slice(to)]);
    change(moved.id, { position: positionAt(rest, to) });
  }
  async function remove(view: SavedIssueViewRecord): Promise<void> {
    const sure = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamIssueViews.deleteTitle"),
      description: trVars(view.shared ? "teamIssueViews.deleteDescription" : "teamIssueViews.deletePersonalDescription", { name: view.name }),
      confirmLabel: tr("teamIssueViews.delete"),
      cancelLabel: tr("teamIssueViews.cancel"),
      destructive: true,
    });
    if (!sure) return;
    try {
      await deleteSavedViewAction(connectionMode(), credentials(), view.id, refreshCurrentCredentials);
      error.set("");
      props.onDeleted(view.id);
    } catch (err) {
      error.set(savedViewError(err));
    }
  }
  const pin = (view: SavedIssueViewRecord): void =>
    void togglePinTeamItem(
      { id: view.id, identifier: "VIEW", title: view.name, item_type: "view" },
      { mode: connectionMode(), creds: credentials(), spaceId: resolveActiveSpaceId(), refreshToken: refreshCurrentCredentials },
    );
  return (
    <SettingsDialog
      testID="team-manage-views-dialog"
      title={tr("teamIssueViews.manageTitle")}
      width={520}
      onClose={props.onClose}
      footer={<If when={error()}>{(text) => <Hint text={text()} color={paint.error()} />}</If>}
      actions={<PillButton testID="team-manage-views-close" size="lg" label={tr("teamIssueViews.close")} onPress={props.onClose} />}
    >
      <If when={views().length > 0} else={<Hint text={tr("teamIssueViews.empty")} size={FONT["13"]} />}>
        <Scroll style={{ maxHeight: 420 }} contentStyle={{ gap: SPACE["1"] }}>
          <Each of={views()} key={(view) => view.id}>
            {(view, index) => (
              <SortableRow
                testID={`team-saved-view-${view().id}`}
                list="saved-views"
                index={index()}
                sortable={canEditView(view()) && views().length > 1}
                onMove={move}
                style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md }}
              >
                {(handle) => (
                  <>
                    {handle}
                    <ViewName view={view()} onRename={(name) => change(view().id, { name })} />
                    <Checkbox
                      testID={`team-saved-view-shared-${view().id}`}
                      inline
                      label={tr("teamIssueViews.shared")}
                      accessibilityLabel={tr("teamIssueViews.shareWithTeam")}
                      checked={view().shared}
                      disabled={!canEditView(view())}
                      onChange={(shared) => change(view().id, { shared })}
                    />
                    <RowButton
                      testID={`team-saved-view-pin-${view().id}`}
                      icon={pinnedTeamItems().some((item) => item.id === view().id) ? "pin-off" : "pin"}
                      label={tr(pinnedTeamItems().some((item) => item.id === view().id) ? "teamIssueViews.unpin" : "teamIssueViews.pin")}
                      onPress={() => pin(view())}
                    />
                    <RowButton testID={`team-saved-view-del-${view().id}`} icon="trash-2" danger label={tr("teamIssueViews.delete")} disabled={!canEditView(view())} onPress={() => void remove(view())} />
                  </>
                )}
              </SortableRow>
            )}
          </Each>
        </Scroll>
      </If>
    </SettingsDialog>
  );
}

/** Written as soon as the field is left. */
function ViewName(props: { view: SavedIssueViewRecord; onRename: (name: string) => void }): JSX.Element {
  const draft = signal(props.view.name);
  const settle = (): void => {
    const name = draft().trim();
    if (!name) draft.set(props.view.name);
    else if (name !== props.view.name) props.onRename(name);
  };
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Input
        autoCorrect={false}
        testID={`team-saved-view-rename-input-${props.view.id}`}
        accessibilityLabel={tr("teamIssueViews.name")}
        disabled={!canEditView(props.view)}
        maxLength={NAME_MAX}
        value={draft()}
        onChange={({ value }) => draft.set(value)}
        onBlur={settle}
        hoverStyle={{ borderColor: paint.border() }}
        focusStyle={{ borderColor: paint.focus() }}
        style={{ height: 28, paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: "transparent", backgroundColor: "transparent", fontSize: FONT.sm, color: paint.primary() }}
      />
    </View>
  );
}

function RowButton(props: { testID: string; icon: IconName; label: string; danger?: boolean; disabled?: boolean; onPress: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={beatriceTooltip(props.label)}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: paint.chip() }}
      style={{ width: 28, height: 28, flexShrink: 0, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", opacity: props.disabled ? 0.4 : 1 }}
    >
      <Icon name={props.icon} size={14} color={props.danger ? paint.error() : paint.secondary()} />
    </Button>
  );
}
