/**
 * [INPUT]:  Name, picture, texts, address and prefix of a Team space.
 * [OUTPUT]: The page "space info". A field is saved when it is left; a failed change goes back to what the server has.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `GeneralSettings.tsx`, `projects/OwnerPrivateProjects.tsx`.
 */
import { Text, View, linkedSignal, signal, untracked, type JSX, type Signal } from "nsh";
import { AppSelect, beatriceTooltip, requestConfirm, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { activeSpaceId, closeSettings, connectionMode, credentials, refreshCurrentCredentials, saveActiveSpaceGeneral, spaces, switchActiveSpace } from "../../../state/appStore";
import { manageSquadSkillTemplateSpaceP2Action } from "../../../state/teamP2Store";
import { spaceMembers } from "../../../state/teamSpaceSettingsStore";
import { FONT, FONT_CODE, SPACE, WEIGHT } from "../../../theme/scale";
import { deleteTeamSpace } from "../../../transport/team/spaceSettingsGuestApi";
import { fetchOwnerPrivateProjects, joinOwnerPrivateProject } from "../../../transport/teamP2/employeesProjectsApi";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Field, Hint, PillButton, Row, RowDivider, RoundIconButton, Section, TextField, paint } from "../../settings/SettingsKit";
import { TeamAvatarBadge } from "../TeamNavBits";
import { AUTO_ARCHIVE_DAYS } from "../spaceSettingsModel";
import { SpaceAvatarControl } from "./SpaceAvatarControl";
import { IconHeading, WideRow, canManage, currentSpace, isOwner, said, showSpaceError, spaceId } from "./parts";

type TextFieldKey = "name" | "description" | "context";

function PrefixDialog(props: { current: string; onClose: () => void }): JSX.Element {
  const value = signal(props.current);
  const busy = signal(false);
  const changed = () => value() !== "" && value() !== props.current;
  async function save(): Promise<void> {
    if (!changed() || busy()) return;
    busy.set(true);
    try {
      await saveActiveSpaceGeneral({ issue_prefix: value() });
      said("teamSpaces.general.saved");
      props.onClose();
    } catch (err) {
      showSpaceError("prefix", err);
      busy.set(false);
    }
  }
  const sample = (text: string, old: boolean): JSX.Element => (
    <Text
      style={{
        fontFamily: FONT_CODE,
        fontSize: FONT["13"],
        fontWeight: old ? WEIGHT.normal : WEIGHT.medium,
        color: old ? paint.secondary() : paint.primary(),
        ...(old ? { textDecorationLine: "line-through" as const } : {}),
      }}
    >
      {text}
    </Text>
  );
  return (
    <SettingsDialog
      testID="team-settings-prefix-dialog"
      width={440}
      title={tr("teamSpaces.general.prefixDialogTitle")}
      desc={tr("teamSpaces.general.prefixDialogDesc")}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void save()}
      actions={
        <DialogActions
          testID="team-settings-prefix"
          danger
          cancel={tr("teamSpaces.common.cancel")}
          submit={trVars("teamSpaces.general.prefixConfirm", { prefix: value() || props.current })}
          busy={busy()}
          disabled={!changed()}
          onCancel={props.onClose}
          onSubmit={() => void save()}
        />
      }
    >
      <Field label={tr("teamSpaces.general.prefixNew")} hint={tr("teamSpaces.create.prefixRule")}>
        <TextField
          testID="team-settings-prefix-input"
          autoFocus
          mono
          error={value() === ""}
          value={value()}
          onChange={(text) => value.set(text.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10))}
        />
      </Field>
      <Card padding={SPACE["3"]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          {sample(`${props.current}-123`, true)}
          <Hint text="→" />
          {sample(`${value() || props.current}-123`, false)}
        </View>
      </Card>
      <Hint text={trVars("teamSpaces.general.prefixWarning", { old: props.current })} color={paint.error()} />
    </SettingsDialog>
  );
}

function PrivateProjects(): JSX.Element {
  type Project = Awaited<ReturnType<typeof fetchOwnerPrivateProjects>>[number];
  const projects = signal<Project[] | null>(null);
  const failed = signal(false);
  const joining = signal<string | null>(null);
  async function load(): Promise<void> {
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) return projects.set([]);
    failed.set(false);
    try {
      projects.set(await fetchOwnerPrivateProjects(creds, spaceId(), refreshCurrentCredentials));
    } catch {
      failed.set(true);
    }
  }
  async function join(project: Project): Promise<void> {
    const creds = credentials();
    if (!creds) return;
    const ok = await requestConfirm({ title: trVars("teamProjects.access.joinTitle", { title: project.title }), description: tr("teamProjects.access.joinHint") });
    if (!ok) return;
    joining.set(project.id);
    try {
      await joinOwnerPrivateProject(creds, spaceId(), project.id, refreshCurrentCredentials);
      await load();
    } catch (err) {
      showSpaceError("joinProject", err);
    } finally {
      joining.set(null);
    }
  }
  void load();
  const person = (id: string) => spaceMembers().find((member) => member.user_id === id);
  return (
    <Section testID="team-settings-private-projects" title={tr("teamProjects.access.privateProjects")} gap={SPACE["3"]}>
      <View style={{ paddingHorizontal: SPACE["4"], gap: SPACE["2"] }}>
        <If when={failed()}>
          <View style={{ flexDirection: "row" }}>
            <PillButton size="xs" label={tr("teamProjects.access.retry")} onPress={() => void load()} />
          </View>
        </If>
        <If when={!failed() && !projects()?.length}>
          <Hint size={FONT.sm} text={tr(projects() ? "teamProjects.access.noPrivateProjects" : "teamProjects.access.loading")} />
        </If>
        <Each of={projects() ?? []} key={(project) => project.id}>
          {(project) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingVertical: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border() }}>
              <Text style={{ fontSize: FONT.base }}>{project().icon || "📁"}</Text>
              <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
                <Text style={{ fontSize: FONT.sm, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{project().title}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"] }}>
                  <Each of={project().member_ids} key={(id) => id}>
                    {(id) => (
                      <View tooltip={beatriceTooltip(person(id())?.display_name ?? id())}>
                        <TeamAvatarBadge size="sm" kind="member" name={person(id())?.display_name ?? id()} avatar={person(id())?.avatar} />
                      </View>
                    )}
                  </Each>
                  <If when={project().member_ids.length === 0}>
                    <Hint text={tr("teamProjects.access.noMembers")} />
                  </If>
                </View>
              </View>
              <PillButton
                size="xs"
                label={tr(project().is_member ? "teamProjects.access.joined" : "teamProjects.access.join")}
                loading={joining() === project().id}
                disabled={project().is_member || joining() !== null}
                onPress={() => void join(project())}
              />
            </View>
          )}
        </Each>
      </View>
    </Section>
  );
}

export function GeneralPage(): JSX.Element {
  const space = () => currentSpace();
  const busy = signal<"leave" | "delete" | null>(null);
  const changingPrefix = signal(false);
  const soleOwner = () => isOwner() && spaceMembers().filter((member) => member.role === "owner").length <= 1;
  const stored = (): Record<TextFieldKey, string> => ({ name: space()?.name ?? "", description: space()?.description ?? "", context: space()?.context ?? "" });

  // What the server has replaces a field, unless the user is changing it.
  let before = untracked(stored);
  let draftsInit = false;
  const drafts: Signal<Record<TextFieldKey, string>> = linkedSignal<Record<TextFieldKey, string>>(() => {
    const next = stored();
    if (!draftsInit) {
      draftsInit = true;
      before = next;
      return next;
    }
    const typed = untracked(drafts);
    const merged: Record<TextFieldKey, string> = {
      name: typed.name === before.name ? next.name : typed.name,
      description: typed.description === before.description ? next.description : typed.description,
      context: typed.context === before.context ? next.context : typed.context,
    };
    before = next;
    return merged;
  });

  async function save(patch: Parameters<typeof saveActiveSpaceGeneral>[0]): Promise<boolean> {
    try {
      await saveActiveSpaceGeneral(patch);
      said("teamSpaces.general.saved");
      return true;
    } catch (err) {
      showSpaceError("general", err);
      return false;
    }
  }
  const saving = new Set<string>();
  async function leaveField(field: TextFieldKey): Promise<void> {
    if (!canManage()) return;
    const value = field === "name" ? drafts()[field].trim() : drafts()[field];
    const old = stored()[field];
    if (value === old || (field === "name" && !value)) return drafts.set({ ...drafts(), [field]: old });
    const key = `${field}:${value}`;
    if (saving.has(key)) return;
    saving.add(key);
    if (!(await save({ [field]: value }))) drafts.set({ ...drafts(), [field]: old });
    saving.delete(key);
  }
  const textField = (field: TextFieldKey, lines?: number, placeholder?: string): JSX.Element => (
    <TextField
      testID={`team-settings-${field === "description" ? "desc" : field}-input`}
      label={tr(`teamSpaces.general.${field}`)}
      lines={lines}
      maxLength={field === "name" ? 128 : undefined}
      disabled={!canManage()}
      value={drafts()[field]}
      placeholder={placeholder}
      onChange={(value) => drafts.set({ ...drafts(), [field]: value })}
      onBlur={() => void leaveField(field)}
      onSubmit={field === "name" ? () => void leaveField(field) : undefined}
    />
  );

  async function goAway(gone: string): Promise<void> {
    const left = spaces().filter((item) => item.id !== gone);
    closeSettings();
    spaces.set(left);
    if (left[0]) await switchActiveSpace(left[0].id);
    else activeSpaceId.set("");
  }
  async function leave(): Promise<void> {
    const target = space();
    if (!target || soleOwner()) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamSpaces.general.leaveConfirmTitle"),
      description: trVars("teamSpaces.general.leaveConfirmDesc", { name: target.name }),
      confirmLabel: tr("teamSpaces.general.leaveButton"),
      destructive: true,
    });
    if (!ok) return;
    busy.set("leave");
    try {
      await manageSquadSkillTemplateSpaceP2Action(connectionMode(), credentials(), { kind: "space-leave", spaceId: target.id }, refreshCurrentCredentials);
      await goAway(target.id);
    } catch (err) {
      showSpaceError("leave", err);
    } finally {
      busy.set(null);
    }
  }
  async function remove(): Promise<void> {
    const target = space();
    if (!target || !isOwner()) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamSpaces.general.deleteConfirmTitle"),
      description: trVars("teamSpaces.general.deleteConfirmDesc", { name: target.name }),
      confirmLabel: tr("teamSpaces.general.deleteButton"),
      destructive: true,
      typed: { expected: target.name, label: trVars("teamSpaces.general.deleteTypeLabel", { name: target.name }) },
    });
    if (!ok) return;
    busy.set("delete");
    try {
      const creds = credentials();
      if (connectionMode() === "real" && creds) await deleteTeamSpace(creds, target.id, refreshCurrentCredentials);
      await goAway(target.id);
    } catch (err) {
      showSpaceError("delete", err);
    } finally {
      busy.set(null);
    }
  }
  async function copyAddress(): Promise<void> {
    const copied = await copyTextToClipboard(space()?.slug ?? "");
    showToast({ title: tr(`teamSpaces.general.${copied.ok ? "slugCopied" : "copyFailed"}`), tone: copied.ok ? "success" : "error" });
  }
  const archiveDays = () => {
    const days = space()?.settings?.auto_archive_days;
    return typeof days === "number" ? String(days) : "off";
  };

  return (
    <View testID="team-settings-general" style={{ gap: SPACE["6"] }}>
      <Section title={tr("teamSpaces.general.details")} gap={SPACE["3"]}>
        <Card>
          <WideRow end anchor="icon" label={tr("teamSpaces.general.icon")}>
            <SpaceAvatarControl name={drafts().name || (space()?.name ?? "")} value={space()?.icon ?? ""} disabled={!canManage()} onChange={(icon) => void save({ icon })} />
          </WideRow>
          <RowDivider />
          <WideRow anchor="name" label={tr("teamSpaces.general.name")}>
            {textField("name")}
          </WideRow>
          <RowDivider />
          <WideRow anchor="description" label={tr("teamSpaces.general.description")}>
            {textField("description", 2, tr("teamSpaces.general.descriptionPlaceholder"))}
          </WideRow>
          <RowDivider />
          <WideRow anchor="context" label={tr("teamSpaces.general.context")} hint={tr("teamSpaces.general.contextHint")}>
            {textField("context", 3, tr("teamSpaces.general.contextPlaceholder"))}
          </WideRow>
          <RowDivider />
          <WideRow anchor="slug" label={tr("teamSpaces.general.slug")}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <TextField mono disabled label={tr("teamSpaces.general.slug")} value={space()?.slug ?? ""} onChange={() => undefined} />
              </View>
              <RoundIconButton testID="team-settings-copy-slug-btn" icon="copy" size={32} label={tr("teamSpaces.general.copySlug")} onPress={() => void copyAddress()} />
            </View>
          </WideRow>
          <RowDivider />
          <WideRow end anchor="prefix" label={tr("teamSpaces.general.prefix")}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], minHeight: 36 }}>
              <Hint mono size={FONT["13"]} text={space()?.issue_prefix ?? ""} color={paint.primary()} />
              <If when={canManage()}>
                <PillButton testID="team-settings-prefix-change" size="sm" label={tr("teamSpaces.general.prefixChange")} disabled={busy() !== null} onPress={() => changingPrefix.set(true)} />
              </If>
            </View>
          </WideRow>
          <RowDivider />
          <WideRow end anchor="auto-archive" label={tr("teamSpaces.general.autoArchive")} hint={tr("teamSpaces.general.autoArchiveHint")}>
            <AppSelect
              testID="team-settings-auto-archive-select"
              optionTestIDPrefix="team-settings-auto-archive-"
              accessibilityLabel={tr("teamSpaces.general.autoArchive")}
              align="end"
              minWidth={144}
              value={archiveDays()}
              disabled={!canManage()}
              options={[
                { value: "off", label: tr("teamSpaces.general.autoArchiveOff") },
                ...AUTO_ARCHIVE_DAYS.map((days) => ({ value: String(days), label: trVars("teamSpaces.general.autoArchiveDays", { count: days }) })),
              ]}
              onChange={(days) => void save({ settings: { auto_archive_days: days === "off" ? null : Number(days) } })}
            />
          </WideRow>
        </Card>
      </Section>

      <If when={isOwner()}>
        <PrivateProjects />
      </If>

      <View style={{ gap: SPACE["3"] }}>
        <IconHeading icon="log-out" title={tr("teamSpaces.general.dangerZone")} />
        <Card>
          <Row label={tr("teamSpaces.general.leaveTitle")} hint={soleOwner() ? tr("teamSpaces.general.leaveSoleOwner") : undefined}>
            <PillButton
              testID="team-settings-leave-btn"
              label={tr("teamSpaces.general.leaveButton")}
              reason={tr("teamSpaces.general.leaveSoleOwner")}
              loading={busy() === "leave"}
              disabled={soleOwner() || busy() !== null}
              onPress={() => void leave()}
            />
          </Row>
          <If when={isOwner()}>
            <RowDivider />
            <Row label={tr("teamSpaces.general.deleteTitle")}>
              <PillButton
                testID="team-settings-delete-open-btn"
                tone="danger-solid"
                label={tr("teamSpaces.general.deleteButton")}
                loading={busy() === "delete"}
                disabled={busy() !== null}
                onPress={() => void remove()}
              />
            </Row>
          </If>
        </Card>
      </View>
      <If when={changingPrefix()}>
        <PrefixDialog current={space()?.issue_prefix ?? ""} onClose={() => changingPrefix.set(false)} />
      </If>
    </View>
  );
}
