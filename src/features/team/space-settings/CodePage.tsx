/**
 * [INPUT]:  The GitLab servers a Team space is connected to and how merge requests and tasks work together.
 * [OUTPUT]: The page "code"; owners and admins change it, everyone else reads.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `CodeSettings.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials, saveActiveSpaceGeneral } from "../../../state/appStore";
import { addVcsConnectionAction, removeVcsConnectionAction, spaceVcsConnections, updateVcsNamespaceAction } from "../../../state/teamP1Store";
import { lastRotatedVcsSecret, manageSquadSkillTemplateSpaceP2Action } from "../../../state/teamP2Store";
import { spaceStatuses } from "../../../state/teamSpaceSettingsStore";
import { resolvedCodeFontFamily } from "../../../theme/fontPreferences";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import type { SpaceVcsConnection } from "../../../transport/teamP1Client";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Chip, Field, FullDivider, Hint, IconTile, PillButton, Row, Section, SelectBox, SwitchRow, TextField, paint } from "../../settings/SettingsKit";
import { classifyVcsConnectError, mergeStatusValue, type VcsConnectError } from "../spaceSettingsModel";
import { localizedStatusName } from "../statusNames";
import { RowMenu, canManage, currentSpace, said, showSpaceError, spaceId } from "./parts";
import { messageOf } from "../../../utils/errors";

const TARGETS = [
  { category: "started", builtIns: ["in_progress", "in_review"] },
  { category: "done", builtIns: ["done"] },
] as const;

async function copy(text: string): Promise<void> {
  if ((await copyTextToClipboard(text)).ok) said("teamVcs.code.copied");
  else showToast({ title: tr("teamVcs.code.copyFailed"), tone: "error" });
}

/** What the server said, folded. */
function ErrorDetail(props: { text: string }): JSX.Element {
  const open = signal(false);
  return (
    <View style={{ gap: SPACE["1"], alignItems: "flex-start" }}>
      <Button testID="team-vcs-error-detail" accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())}>
        <Hint text={tr("teamVcs.code.connectError.detail")} color={paint.tertiary()} />
      </Button>
      <If when={open()}>
        <View style={{ width: "100%", paddingHorizontal: SPACE["2"], paddingVertical: 6, borderRadius: RADIUS.md, backgroundColor: paint.chip() }}>
          <Hint mono text={props.text} color={paint.tertiary()} />
        </View>
      </If>
    </View>
  );
}

function ConnectDialog(props: { onClose: () => void; onConnected: (made: SpaceVcsConnection) => void }): JSX.Element {
  const url = signal("");
  const token = signal("");
  /** Only a field that was left empty is called missing. */
  const left = signal({ url: false, token: false });
  const error = signal<VcsConnectError | null>(null);
  const busy = signal(false);
  const message = (field: "url" | "token"): string | undefined => {
    const found = error();
    if (found?.field === field) return trVars(`teamVcs.code.connectError.${found.kind}`, { url: url().trim(), code: found.httpCode ?? "" });
    if (field === "url") return left().url && !url().trim() ? tr("teamVcs.code.connectError.urlRequired") : undefined;
    return left().token && !token().trim() ? tr("teamVcs.code.connectError.tokenRequired") : undefined;
  };
  const detail = (field: "url" | "token") => (error()?.field === field ? error()?.detail : undefined);
  async function submit(): Promise<void> {
    if (!url().trim() || !token().trim() || busy()) return;
    busy.set(true);
    error.set(null);
    try {
      const made = await addVcsConnectionAction(connectionMode(), credentials(), spaceId(), url(), token(), refreshCurrentCredentials);
      if (made) props.onConnected(made);
    } catch (err) {
      error.set(classifyVcsConnectError(err));
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-vcs-connect-modal"
      width={520}
      title={tr("teamVcs.code.connectTitle")}
      desc={tr("teamVcs.code.connectDesc")}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      actions={
        <DialogActions
          testID="team-vcs-connect"
          cancel={tr("teamVcs.code.cancel")}
          submit={tr("teamVcs.code.connect")}
          busy={busy()}
          disabled={!url().trim() || !token().trim()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <Field label={tr("teamVcs.code.instanceUrl")} error={message("url")}>
        <TextField
          testID="team-vcs-url-input"
          autoFocus
          value={url()}
          placeholder="https://gitlab.example.com"
          error={Boolean(message("url"))}
          onChange={(value) => {
            url.set(value);
            error.set(null);
          }}
          onBlur={() => left.set({ ...left(), url: true })}
        />
      </Field>
      <If when={detail("url")}>{(text) => <ErrorDetail text={text()} />}</If>
      <Field label={tr("teamVcs.code.token")} hint={tr("teamVcs.code.tokenHint")} error={message("token")}>
        <TextField
          testID="team-vcs-token-input"
          secret
          mono
          value={token()}
          error={Boolean(message("token"))}
          onChange={(value) => {
            token.set(value);
            error.set(null);
          }}
          onBlur={() => left.set({ ...left(), token: true })}
          onSubmit={() => void submit()}
        />
      </Field>
      <If when={detail("token")}>{(text) => <ErrorDetail text={text()} />}</If>
    </SettingsDialog>
  );
}

/** Address and secret for GitLab, shown this one time. */
function WebhookDialog(props: { connection: SpaceVcsConnection; onClose: () => void }): JSX.Element {
  const line = (key: "webhookUrl" | "webhookSecret", value: string) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
      <View style={{ width: 112, flexShrink: 0 }}>
        <Hint text={tr(`teamVcs.code.${key}`)} />
      </View>
      <View testID={`vcs-${key}`} style={{ flex: 1, minWidth: 0, borderRadius: 4, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], backgroundColor: paint.chip() }}>
        <Text style={{ fontFamily: resolvedCodeFontFamily(), fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{value}</Text>
      </View>
      <PillButton testID={`vcs-${key}-copy`} size="sm" label={tr("teamVcs.code.copy")} onPress={() => void copy(value)} />
    </View>
  );
  return (
    <SettingsDialog
      testID="team-vcs-webhook-reveal"
      width={520}
      title={tr("teamVcs.code.setupTitle")}
      desc={tr("teamVcs.code.setupDesc")}
      onClose={props.onClose}
      actions={<PillButton testID="team-vcs-webhook-done" tone="cta" label={tr("teamVcs.code.webhookDone")} onPress={props.onClose} />}
    >
      {line("webhookUrl", props.connection.webhook_url ?? "")}
      {line("webhookSecret", props.connection.webhook_secret ?? "")}
      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.warning() }}>{tr("teamVcs.code.secretWarning")}</Text>
    </SettingsDialog>
  );
}

function RepoGroupDialog(props: { connection: SpaceVcsConnection; onClose: () => void }): JSX.Element {
  const { connection } = props;
  const value = signal(connection.repo_namespace ?? "");
  const error = signal("");
  const busy = signal(false);
  const same = () => value().trim() === (connection.repo_namespace ?? "");
  async function submit(): Promise<void> {
    if (busy() || same()) return;
    busy.set(true);
    error.set("");
    try {
      await updateVcsNamespaceAction(connectionMode(), credentials(), connection.id, value(), refreshCurrentCredentials);
      said("teamVcs.code.repoGroupSaved");
      props.onClose();
    } catch (err) {
      const missing = (err as { code?: string } | null)?.code === "team_gitlab_namespace_not_found";
      error.set(missing ? tr("teamVcs.code.repoGroupNotFound") : messageOf(err));
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-vcs-group-dialog"
      width={520}
      title={tr("teamVcs.code.repoGroup")}
      desc={`GitLab · ${connection.instance_url}`}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      actions={
        <DialogActions
          testID="team-vcs-group"
          cancel={tr("teamVcs.code.cancel")}
          submit={tr("teamVcs.code.repoGroupSave")}
          busy={busy()}
          disabled={same()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <Field label={tr("teamVcs.code.repoGroupPath")} hint={tr("teamVcs.code.repoGroupHint")} error={error() || undefined}>
        <TextField
          testID={`team-vcs-ns-input-${connection.id}`}
          autoFocus
          mono
          value={value()}
          placeholder="beatrice-projects"
          error={Boolean(error())}
          onChange={(text) => {
            value.set(text);
            error.set("");
          }}
          onSubmit={() => void submit()}
        />
      </Field>
    </SettingsDialog>
  );
}

export function CodePage(): JSX.Element {
  const connecting = signal(false);
  const revealed = signal<SpaceVcsConnection | null>(null);
  const groupOf = signal<SpaceVcsConnection | null>(null);
  const saving = signal(false);
  const settings = (): Record<string, unknown> => currentSpace()?.settings ?? {};
  const connections = () => spaceVcsConnections();

  async function save(patch: Record<string, unknown>): Promise<void> {
    saving.set(true);
    try {
      await saveActiveSpaceGeneral({ settings: patch });
    } catch (err) {
      showSpaceError("code", err);
    } finally {
      saving.set(false);
    }
  }
  async function rotate(connection: SpaceVcsConnection): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamVcs.code.rotateTitle"),
      description: tr("teamVcs.code.rotateDesc"),
      confirmLabel: tr("teamVcs.code.rotate"),
    });
    if (!ok) return;
    try {
      await manageSquadSkillTemplateSpaceP2Action(connectionMode(), credentials(), { kind: "vcs-rotate-webhook", connId: connection.id }, refreshCurrentCredentials);
      const made = lastRotatedVcsSecret();
      if (made?.connId === connection.id) revealed.set({ ...connection, webhook_secret: made.webhook_secret });
    } catch {
      showToast({ title: tr("teamVcs.code.rotateFailed"), tone: "error" });
    }
  }
  async function disconnect(connection: SpaceVcsConnection): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamVcs.code.disconnectTitle"),
      description: tr("teamVcs.code.disconnectDesc"),
      confirmLabel: tr("teamVcs.code.disconnect"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await removeVcsConnectionAction(connectionMode(), credentials(), connection.id, refreshCurrentCredentials);
      if (revealed()?.id === connection.id) revealed.set(null);
    } catch {
      showToast({ title: tr("teamVcs.code.disconnectFailed"), tone: "error" });
    }
  }

  // The server knows the built-in states even when the list of states could not be read.
  const targets = () =>
    TARGETS.flatMap(({ category, builtIns }) => {
      const listed = spaceStatuses().filter((status) => status.category === category && !status.archived_at && status.key && status.key !== "blocked");
      const missing = builtIns.filter((key) => !listed.some((status) => status.key === key));
      const group = tr(`teamVcs.code.category.${category}`);
      return [
        ...missing.map((key) => ({ value: key as string, label: localizedStatusName(undefined, key), group })),
        ...listed.map((status) => ({ value: status.key!, label: localizedStatusName(status, status.key!), group })),
      ];
    });
  const mergeStatus = () => {
    const stored = mergeStatusValue(settings());
    return spaceStatuses().length === 0 || targets().some((option) => option.value === stored) ? stored : "none";
  };
  const locked = () => !canManage() || saving();

  return (
    <View testID="team-settings-code-tab" style={{ gap: SPACE["6"] }}>
      <Section title={tr("teamVcs.code.hostingTitle")}>
        <Card>
          <Each of={connections()} key={(connection) => connection.id}>
            {(connection) => (
              <View testID={`team-vcs-row-${connection().id}`}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
                  <IconTile icon="git-branch" />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
                      <Text style={{ flexShrink: 1, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                        {`GitLab · ${connection().instance_url}`}
                      </Text>
                      <Chip text={tr("teamVcs.code.connected")} color={paint.success()} />
                    </View>
                    <If when={connection().account_login}>{(login) => <Hint text={trVars("teamVcs.code.connectedAs", { login: login() })} />}</If>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
                      <Hint text={tr("teamVcs.code.repoGroupLine")} />
                      <Hint
                        testID={`team-vcs-ns-${connection().id}`}
                        mono={Boolean(connection().repo_namespace)}
                        color={connection().repo_namespace ? paint.primary() : paint.warning()}
                        text={connection().repo_namespace || tr("teamVcs.code.repoGroupUnset")}
                      />
                      <If when={canManage()}>
                        <Button testID={`team-vcs-ns-edit-${connection().id}`} onPress={() => groupOf.set(connection())} style={{ marginLeft: SPACE["2"] }}>
                          <Text style={{ fontSize: FONT.xs, lineHeight: 17, fontWeight: WEIGHT.normal, textDecorationLine: "underline", color: paint.primary() }}>
                            {tr(`teamVcs.code.${connection().repo_namespace ? "repoGroupEdit" : "repoGroupSet"}`)}
                          </Text>
                        </Button>
                      </If>
                    </View>
                  </View>
                  <If when={canManage()}>
                    <RowMenu
                      testID={`team-vcs-menu-${connection().id}`}
                      label={trVars("teamVcs.code.actions", { url: connection().instance_url })}
                      actions={[
                        { testID: `team-vcs-group-${connection().id}`, icon: "folder-plus", label: tr("teamVcs.code.repoGroupMenu"), run: () => groupOf.set(connection()) },
                        { testID: `team-vcs-copy-${connection().id}`, icon: "copy", label: tr("teamVcs.code.copyUrl"), run: () => void copy(connection().webhook_url ?? "") },
                        { testID: `team-vcs-rotate-${connection().id}`, icon: "refresh-cw", label: tr("teamVcs.code.rotate"), run: () => void rotate(connection()) },
                        { testID: `team-vcs-disconnect-${connection().id}`, icon: "unplug", label: tr("teamVcs.code.disconnect"), danger: true, run: () => void disconnect(connection()) },
                      ]}
                    />
                  </If>
                </View>
                <If when={canManage() || connection().id !== connections()[connections().length - 1]?.id}>
                  <FullDivider />
                </If>
              </View>
            )}
          </Each>
          <If when={canManage() || connections().length === 0}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
              <IconTile icon="folder-git-2" />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamVcs.code.selfHosted")}</Text>
                  <If when={connections().length === 0}>
                    <Chip text={tr("teamVcs.code.notConnectedChip")} />
                  </If>
                </View>
                <If when={!canManage()}>
                  <Hint text={tr("teamVcs.code.contactAdmin")} />
                </If>
              </View>
              <If when={canManage()}>
                <PillButton
                  testID="team-vcs-open-connect-btn"
                  size="sm"
                  label={tr(`teamVcs.code.${connections().length > 0 ? "connectAnother" : "connect"}`)}
                  onPress={() => connecting.set(true)}
                />
              </If>
            </View>
          </If>
        </Card>
      </Section>

      <Section testID="team-vcs-linking-section" title={tr("teamVcs.code.linkingTitle")}>
        <Card>
          <SwitchRow
            switchTestID="team-vcs-setting-vcs_pr_sidebar"
            label={tr("teamVcs.code.prSidebar")}
            checked={settings().vcs_pr_sidebar !== false}
            disabled={locked()}
            onChange={(on) => void save({ vcs_pr_sidebar: on })}
          />
          <FullDivider />
          <SwitchRow
            switchTestID="team-vcs-setting-vcs_auto_link"
            label={tr("teamVcs.code.autoLink")}
            hint={trVars("teamVcs.code.autoLinkDesc", { example: `${currentSpace()?.issue_prefix ?? ""}-123` })}
            beside={
              <If when={connections().length === 0}>
                <Chip text={tr("teamVcs.code.notConnected")} />
              </If>
            }
            checked={settings().vcs_auto_link !== false}
            disabled={locked()}
            onChange={(on) => void save({ vcs_auto_link: on })}
          />
          <FullDivider />
          <SwitchRow
            switchTestID="team-vcs-setting-vcs_co_author"
            label={tr("teamVcs.code.coAuthor")}
            hint={tr("teamVcs.code.coAuthorDesc")}
            note={<Hint mono text={tr("teamVcs.code.coAuthorTrailer")} color={paint.primary()} />}
            checked={settings().vcs_co_author !== false}
            disabled={locked()}
            onChange={(on) => void save({ vcs_co_author: on })}
          />
          <FullDivider />
          <Row label={tr("teamVcs.code.mergeStatus")} hint={tr("teamVcs.code.mergeStatusDesc")}>
            <SelectBox
              testID="team-vcs-merge-status-select"
              optionTestIDPrefix="team-vcs-merge-status-"
              width={176}
              label={tr("teamVcs.code.mergeStatus")}
              value={mergeStatus()}
              disabled={locked()}
              options={[{ value: "none", label: tr("teamVcs.code.mergeNone") }, ...targets()]}
              onChange={(key) => void (key !== mergeStatus() && save({ pr_merge_status: key }))}
            />
          </Row>
        </Card>
      </Section>

      <If when={connecting()}>
        <ConnectDialog
          onClose={() => connecting.set(false)}
          onConnected={(made) => {
            connecting.set(false);
            if (made.webhook_secret) revealed.set(made);
          }}
        />
      </If>
      <If when={revealed()}>{(connection) => <WebhookDialog connection={connection()} onClose={() => revealed.set(null)} />}</If>
      <If when={groupOf()}>{(connection) => <RepoGroupDialog connection={connection()} onClose={() => groupOf.set(null)} />}</If>
    </View>
  );
}
