/**
 * [INPUT]:  A digital employee this user may change.
 * [OUTPUT]: The variables it runs with and the SSH hosts it may use.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/EmployeeTabs.tsx` (`EnvTab`, `SshTab`).
 */
import { View, signal, untracked, type JSX } from "nsh";
import { AppMenu, AppMenuItem, AppMenuSeparator, requestConfirm } from "../../../components/ui";
import { tr } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials, sshHosts } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import {
  addEmployeeSshHostAction,
  copySoloSshHostToEmployeeAction,
  employeeEnvById,
  employeeSshById,
  removeEmployeeSshHostAction,
  saveEmployeeEnvAction,
  loadEmployeePart,
  testEmployeeSshHostAction,
} from "../../../state/teamSpaceSettingsStore";
import { FONT, SPACE } from "../../../theme/scale";
import type { SshHostItem } from "../../../transport/types";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Field, FullDivider, Hint, PillButton, RoundIconButton, TextField, paint } from "../../settings/SettingsKit";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import type { TabProps } from "./CapabilityTabs";
import { FormInput } from "./FormField";
import { EmptyFrame, Entry, EntryList, TabHeader } from "./TabParts";
import { failure, tell, session } from "./employeeActions";

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

interface Line {
  key: string;
  value: string;
  shown: boolean;
}

const mapOf = (lines: readonly Line[]): Record<string, string> => Object.fromEntries(lines.filter((line) => line.key.trim()).map((line) => [line.key.trim(), line.value]));

export function EnvTab(props: TabProps): JSX.Element {
  const { id } = props.employee;
  const stored = () => employeeEnvById()[id];
  const lines = signal<Line[] | null>(null);
  const saving = signal(false);
  const saved = signal(false);
  const problem = signal<string | null>(null);
  /** The server may have been away; nothing can be saved over what was not read. */
  const failed = signal(false);
  untracked(() => {
    void loadEmployeePart("env", connectionMode(), credentials(), id, refreshCurrentCredentials).then(
      () => lines() === null && put(stored() ?? {}),
      (err) => {
        reportSilentError("team.employee.env", err);
        problem.set(failure(err));
        failed.set(true);
      },
    );
  });
  const put = (env: Record<string, string>) => lines.set(Object.entries(env).map(([key, value]) => ({ key, value, shown: false })));
  const change = (at: number, patch: Partial<Line>) => {
    saved.set(false);
    lines.set((lines() ?? []).map((line, index) => (index === at ? { ...line, ...patch } : line)));
  };
  const dirty = () => lines() !== null && JSON.stringify(mapOf(lines()!)) !== JSON.stringify(stored() ?? {});

  async function save(): Promise<void> {
    if (saving() || !dirty()) return;
    saving.set(true);
    problem.set(null);
    try {
      const env = mapOf(lines() ?? []);
      await saveEmployeeEnvAction({ ...session(), employeeId: id, env });
      put(env);
      saved.set(true);
    } catch (err) {
      reportSilentError("team.employee.env", err);
      problem.set(failure(err));
    } finally {
      saving.set(false);
    }
  }

  return (
    <View testID="team-emp-view-env" style={{ gap: SPACE["3"] }}>
      <TabHeader title={tr("teamEmployees.tabs.env")} hint={tr("teamEmployees.env.hint")}>
        <If when={lines() !== null}>
          <PillButton
            testID="team-emp-env-add-btn"
            size="sm"
            icon="plus"
            label={tr("teamEmployees.env.add")}
            onPress={() => lines.set([...(lines() ?? []), { key: "", value: "", shown: true }])}
          />
        </If>
      </TabHeader>
      <Card>
        <If
          when={(lines() ?? []).length > 0}
          else={
            <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3.5"] }}>
              <Hint size={FONT["13"]} text={failed() ? (problem() ?? "") : tr(lines() === null ? "teamEmployees.common.loading" : "teamEmployees.env.empty")} />
            </View>
          }
        >
          <View style={{ gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
            <Each of={lines() ?? []} key="index">
              {(line, index) => (
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                  <View style={{ width: 200, flexShrink: 1, minWidth: 80 }}>
                    <FormInput
                      testID={`team-emp-env-key-${index()}`}
                      small
                      mono
                      autoFocus={line().shown && !line().key}
                      label={tr("teamEmployees.env.key")}
                      placeholder="GITLAB_TOKEN"
                      value={line().key}
                      onChange={(key) => change(index(), { key })}
                    />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <FormInput
                      testID={`team-emp-env-val-${index()}`}
                      small
                      mono
                      secret={!line().shown}
                      label={tr("teamEmployees.env.value")}
                      value={line().value}
                      onChange={(value) => change(index(), { value })}
                    />
                  </View>
                  <RoundIconButton
                    testID={`team-emp-env-reveal-${index()}`}
                    icon={line().shown ? "eye-off" : "eye"}
                    iconSize={13}
                    label={tr(line().shown ? "teamEmployees.env.hide" : "teamEmployees.env.show")}
                    onPress={() => change(index(), { shown: !line().shown })}
                  />
                  <RoundIconButton
                    testID={`team-emp-env-remove-${index()}`}
                    icon="trash-2"
                    iconSize={13}
                    label={tr("teamEmployees.env.remove")}
                    onPress={() => lines.set((lines() ?? []).filter((_, at) => at !== index()))}
                  />
                </View>
              )}
            </Each>
          </View>
        </If>
        <If when={lines() !== null}>
          <FullDivider />
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <If when={problem()}>{(why) => <Hint size={FONT["13"]} text={why()} color={paint.error()} />}</If>
            </View>
            <If when={saved() && !dirty()}>
              <Hint text={tr("teamEmployees.common.saved")} />
            </If>
            <PillButton testID="team-emp-env-save" tone="cta" label={tr("teamEmployees.common.save")} disabled={!dirty()} loading={saving()} onPress={() => void save()} />
          </View>
        </If>
      </Card>
    </View>
  );
}

// ---------------------------------------------------------------------------
// SSH hosts
// ---------------------------------------------------------------------------

/** What went wrong with copying a host, by the code or, from the node, by its words. Upstream: `sshCopyErrorKey`. */
function copyProblem(err: unknown): string {
  const code = String((err as { code?: unknown } | null)?.code ?? "");
  const words = err instanceof Error ? err.message : "";
  if (code === "team_solo_ssh_host_not_found") return "missing";
  if (code === "ssh_duplicate_id" || /host id already exists/i.test(words)) return "copyDuplicate";
  if (code === "host_key_unverified" || /host key (?:verification failed|(?:for .+ )?changed|unverified)/i.test(words)) return "copyHostKey";
  if (code === "ssh_auth_failed" || /all configured authentication methods failed/i.test(words)) return "copyAuthFailed";
  if (/timed out while waiting for handshake/i.test(words)) return "copyHandshakeTimeout";
  if (code === "ssh_connect_failed" || /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND/i.test(words)) return "copyConnectionFailed";
  return "copyFailed";
}

export function SshTab(props: TabProps): JSX.Element {
  const { id } = props.employee;
  const menu = signal(false);
  const adding = signal(false);
  const busy = signal<string | null>(null);
  const tested = signal<Record<string, "ok" | "failed">>({});
  const hosts = () => employeeSshById()[id];
  const problem = signal<string | null>(null);
  untracked(() => {
    void loadEmployeePart("ssh", connectionMode(), credentials(), id, refreshCurrentCredentials).catch((err) => {
      reportSilentError("team.employee.ssh", err);
      problem.set(failure(err));
    });
  });
  const solo = () => sshHosts().filter((host) => !(hosts() ?? []).some((mine) => mine.id === host.id));

  async function copy(host: SshHostItem): Promise<void> {
    if (busy()) return;
    busy.set(host.id);
    await tell("sshCopy", async () => {
      try {
        await copySoloSshHostToEmployeeAction({ ...session(), employeeId: id, sourceHost: host });
      } catch (err) {
        throw new Error(tr(`teamSoloSsh.${copyProblem(err)}`));
      }
    }, tr("settings.remoteControl.awbHosts.saved"));
    busy.set(null);
  }
  async function test(host: SshHostItem): Promise<void> {
    busy.set(host.id);
    const done = await tell("sshTest", () => testEmployeeSshHostAction({ ...session(), employeeId: id, hostId: host.id }), `${host.id}: ${tr("settings.remoteControl.awbHosts.testOk")}`);
    tested.set({ ...tested(), [host.id]: done ? "ok" : "failed" });
    busy.set(null);
  }
  async function remove(host: SshHostItem): Promise<void> {
    const yes = await requestConfirm({
      testID: "confirm-dialog",
      title: `${tr("settings.remote.button.remove")} ${host.id}?`,
      confirmLabel: tr("settings.remote.button.remove"),
      destructive: true,
    });
    if (yes) await tell("sshRemove", () => removeEmployeeSshHostAction({ ...session(), employeeId: id, hostId: host.id }), tr("settings.remoteControl.awbHosts.removed"));
  }
  const state = (host: SshHostItem) =>
    busy() === host.id
      ? tr("settings.remoteControl.awbHosts.testing")
      : tested()[host.id]
        ? tr(tested()[host.id] === "ok" ? "settings.remoteControl.awbHosts.testOk" : "settings.remoteControl.awbHosts.status.failed")
        : "";

  return (
    <View testID="team-emp-view-ssh" style={{ gap: SPACE["3"] }}>
      <TabHeader title={tr("teamEmployees.tabs.ssh")}>
        <AppMenu
          open={menu()}
          onOpenChange={({ open }) => menu.set(open)}
          popupStyle={{ minWidth: 220, maxWidth: 300 }}
          trigger={<PillButton testID="team-emp-ssh-add-menu" size="sm" icon="plus" label={tr("settings.remoteControl.awbHosts.add")} loading={Boolean(busy())} />}
        >
          <AppMenuItem
            testID="team-emp-ssh-manual"
            icon="plus"
            label={tr("teamSoloSsh.manualAdd")}
            onSelect={() => {
              menu.set(false);
              adding.set(true);
            }}
          />
          <AppMenuSeparator />
          <View style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"] }}>
            <Hint size={FONT["11"]} text={tr("teamSoloSsh.fromSolo")} color={paint.tertiary()} />
          </View>
          <Each of={solo()} key={(host) => host.id}>
            {(host) => (
              <AppMenuItem
                testID={`team-emp-ssh-copy-${host().id}`}
                icon="server"
                label={`${host().id} · ${host().user}@${host().host}`}
                onSelect={() => {
                  menu.set(false);
                  void copy(host());
                }}
              />
            )}
          </Each>
          <If when={solo().length === 0}>
            <View style={{ paddingHorizontal: SPACE["2.5"], paddingBottom: SPACE["2"] }}>
              <Hint text={tr(sshHosts().length > 0 ? "teamSoloSsh.allAdded" : "teamSoloSsh.empty")} />
            </View>
          </If>
        </AppMenu>
      </TabHeader>
      <If
        when={(hosts() ?? []).length > 0}
        else={<EmptyFrame error={Boolean(problem())} text={problem() ?? tr(hosts() === undefined ? "settings.remoteControl.awbHosts.loading" : "settings.remoteControl.awbHosts.empty")} />}
      >
        <EntryList>
          <Each of={hosts() ?? []} key={(host) => host.id}>
            {(host, index) => (
              <Entry testID={`team-emp-ssh-row-${host().id}`} first={index() === 0} name={host().id} about={`${host().user}@${host().host}:${host().port}`}>
                <Hint text={state(host())} color={tested()[host().id] === "failed" ? paint.error() : paint.secondary()} />
                <PillButton
                  testID={`team-emp-ssh-test-${host().id}`}
                  size="xs"
                  label={tr(tested()[host().id] ? "settings.remoteControl.awbHosts.retest" : "settings.remoteControl.awbHosts.test")}
                  disabled={Boolean(busy())}
                  onPress={() => void test(host())}
                />
                <RoundIconButton icon="trash-2" iconSize={13} label={tr("settings.remote.button.remove")} disabled={Boolean(busy())} onPress={() => void remove(host())} />
              </Entry>
            )}
          </Each>
        </EntryList>
      </If>
      <If when={adding()}>
        <AddHostDialog employeeId={id} onClose={() => adding.set(false)} />
      </If>
    </View>
  );
}

function AddHostDialog(props: { employeeId: string; onClose: () => void }): JSX.Element {
  const id = signal("");
  const host = signal("");
  const user = signal("");
  const port = signal("22");
  const auth = signal<"key" | "password">("key");
  const secret = signal("");
  const busy = signal(false);
  const problem = signal<string | null>(null);
  const portNumber = () => Number(port().trim());
  const ready = () => Boolean(id().trim() && host().trim() && user().trim() && secret().trim()) && Number.isInteger(portNumber()) && portNumber() > 0 && portNumber() <= 65_535;
  async function submit(): Promise<void> {
    if (busy() || !ready()) return;
    busy.set(true);
    problem.set(null);
    try {
      await addEmployeeSshHostAction({
        ...session(),
        employeeId: props.employeeId,
        host: { id: id().trim(), host: host().trim(), user: user().trim(), port: portNumber(), auth: auth(), secret: secret() },
      });
      props.onClose();
    } catch (err) {
      reportSilentError("team.employee.sshAdd", err);
      problem.set(failure(err));
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-emp-ssh-dialog"
      title={tr("settings.remote.add.title")}
      width={460}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      actions={
        <DialogActions
          testID="team-emp-ssh-dialog"
          cancel={tr("teamEmployees.common.cancel")}
          submit={tr("settings.remoteControl.awbHosts.save")}
          busy={busy()}
          disabled={!ready()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <Field label={tr("settings.remote.add.alias")} required>
        <TextField testID="team-emp-ssh-id" size="sm" onPanel autoFocus value={id()} placeholder="build-01" onChange={(value) => id.set(value)} />
      </Field>
      <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Field label={tr("settings.remote.add.hostname")} required>
            <TextField testID="team-emp-ssh-host" size="sm" onPanel value={host()} placeholder="10.0.0.5" onChange={(value) => host.set(value)} />
          </Field>
        </View>
        <View style={{ width: 88 }}>
          <Field label={tr("settings.remote.add.port")}>
            <TextField testID="team-emp-ssh-port" size="sm" onPanel value={port()} onChange={(value) => port.set(value)} />
          </Field>
        </View>
      </View>
      <Field label={tr("settings.remote.add.user")} required>
        <TextField testID="team-emp-ssh-user" size="sm" onPanel value={user()} placeholder="root" onChange={(value) => user.set(value)} />
      </Field>
      <View style={{ flexDirection: "row" }}>
        <SettingsSegmentedControl
          value={auth()}
          options={[
            { value: "key", label: tr("settings.remoteControl.awbHosts.auth.key"), testID: "team-emp-ssh-auth-key" },
            { value: "password", label: tr("settings.remoteControl.awbHosts.auth.password"), testID: "team-emp-ssh-auth-password" },
          ]}
          onValueChange={(next) => {
            auth.set(next);
            secret.set("");
          }}
        />
      </View>
      <If
        when={auth() === "key"}
        else={
          <Field label={tr("settings.remoteControl.awbHosts.password")} required hint={tr("settings.remoteControl.awbHosts.auth.passwordHint")}>
            <TextField testID="team-emp-ssh-secret" size="sm" onPanel secret value={secret()} onChange={(value) => secret.set(value)} />
          </Field>
        }
      >
        <Field label={tr("settings.remoteControl.awbHosts.privateKey")} required hint={tr("settings.remoteControl.awbHosts.auth.keyHint")}>
          <TextField testID="team-emp-ssh-key-secret" size="sm" mono onPanel lines={5} value={secret()} onChange={(value) => secret.set(value)} />
        </Field>
      </If>
      <If when={problem()}>{(why) => <Hint testID="team-emp-ssh-error" text={why()} color={paint.error()} />}</If>
    </SettingsDialog>
  );
}
