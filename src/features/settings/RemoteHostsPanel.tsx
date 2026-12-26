/**
 * [INPUT]:  The remote machines registered on the server, with their keys or passwords, which stay there.
 * [OUTPUT]: The "remote control" page of the settings: add, change, test and remove machines, open folders of them.
 * [POS]:    `src/features/settings/`. Upstream: `RemoteControlSection.tsx`, `AwbRemoteHostsSection.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { digitsField, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { parseSshProjectWorkingDir } from "../../protocol/awbProfile";
import {
  connectionMode,
  createSshHost,
  credentials,
  deleteSshHost,
  refreshCurrentCredentials,
  refreshSshHosts,
  sshHosts,
  updateSshHost,
  workspaces,
} from "../../state/appStore";
import { loadSshHostSecretAction } from "../../state/p2NodeStore";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { BeatriceColorKey } from "../../theme/generated-themes";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { testSshHost } from "../../transport/nodeClient";
import type { SshHostItem } from "../../transport/types";
import { Card, Field, FieldTitle, FullDivider, Hint, IconTile, PageTitle, PillButton, RoundIconButton, TextField, Waiting, paint } from "./SettingsKit";
import { openAwbSshBrowseDialog } from "./awbSshBrowseModel";
import { messageOf } from "../../utils/errors";

type Auth = SshHostItem["auth"];
type Probe = { status: "connecting" | "ready" } | { status: "failed"; message: string; hostKeyChanged: boolean };

interface Draft {
  id: string;
  host: string;
  port: string;
  user: string;
  auth: Auth;
  secret: string;
}

const EMPTY: Draft = { id: "", host: "", port: "22", user: "", auth: "key", secret: "" };

const LAMP: Record<Probe["status"] | "idle", { color: BeatriceColorKey; label: string }> = {
  ready: { color: "remote-status-ready", label: "ready" },
  connecting: { color: "remote-status-progress", label: "testing" },
  failed: { color: "remote-status-failed", label: "failed" },
  idle: { color: "remote-status-disconnected", label: "idle" },
};

/** A machine that is changed may keep its key or password by leaving the field empty. */
export function isSshHostDraftValid(draft: Omit<Draft, "port" | "auth">, editing: boolean): boolean {
  return Boolean(draft.id.trim() && !/\s|[*?!]/.test(draft.id) && draft.host.trim() && draft.user.trim() && (editing || draft.secret.trim()));
}


function toFailure(err: unknown): Probe {
  const code = String((err as { code?: unknown } | null)?.code ?? "");
  return { status: "failed", message: messageOf(err).trim().split(/\r?\n/, 1)[0] ?? "", hostKeyChanged: code.toLowerCase().endsWith("host_key_unverified") };
}

function AuthChoice(props: { value: Auth; onChange: (auth: Auth) => void }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", gap: SPACE["4"] }}>
      <Each of={["key", "password"] as const} key={(auth) => auth}>
        {(auth) => {
          const chosen = () => props.value === auth();
          return (
            <Button
              testID={`ssh-add-auth-${auth()}`}
              role="radio"
              accessibilityState={{ checked: chosen() }}
              onPress={() => props.onChange(auth())}
              style={{
                flex: 1,
                padding: SPACE["3"],
                alignItems: "flex-start",
                borderRadius: RADIUS.lg,
                borderWidth: 1,
                borderColor: chosen() ? paint.title() : paint.cardBorder(),
                backgroundColor: chosen() ? paint.chip() : "transparent",
              }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.title() }}>
                {tr(`settings.remoteControl.awbHosts.auth.${auth()}`)}
              </Text>
            </Button>
          );
        }}
      </Each>
    </View>
  );
}

function HostForm(props: { editing: SshHostItem | null; onClose: () => void; onSaved: (id: string) => void }): JSX.Element {
  const draft = signal<Draft>(
    props.editing ? { ...props.editing, port: String(props.editing.port || 22), secret: "" } : EMPTY,
  );
  const saving = signal(false);
  const change = (patch: Partial<Draft>) => draft.set({ ...draft(), ...patch });
  const valid = () => isSshHostDraftValid(draft(), props.editing !== null);

  if (props.editing) {
    const { id } = props.editing;
    loadSshHostSecretAction(connectionMode(), credentials(), id, refreshCurrentCredentials)
      .then((stored) => {
        const auth = stored.auth === "password" || stored.auth === "key" ? stored.auth : draft().auth;
        // What was typed meanwhile wins.
        if (!draft().secret) change({ auth, secret: stored.secret ?? "" });
      })
      .catch((err) => showToast({ title: messageOf(err), tone: "error" }));
  }

  async function save(): Promise<void> {
    if (!valid() || saving()) return;
    const { id, host, port, user, auth, secret } = draft();
    const next = { id: id.trim(), host: host.trim(), port: Number(port) || 22, user: user.trim(), auth };
    saving.set(true);
    try {
      if (props.editing) await updateSshHost(props.editing.id, { ...next, ...(secret.trim() ? { secret } : {}) });
      else await createSshHost({ ...next, secret });
      showToast({ title: tr("settings.remoteControl.awbHosts.saved"), tone: "success" });
      props.onSaved(next.id);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      saving.set(false);
    }
  }

  const port = digitsField(() => draft().port, (digits) => change({ port: digits }));
  const field = (key: "id" | "host" | "user" | "port", label: string, placeholder: string): JSX.Element => (
    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0 }}>
      <Field label={tr(label)}>
        <TextField
          testID={`ssh-add-${key}`}
          label={tr(label)}
          value={key === "port" ? port.shown() : draft()[key]}
          placeholder={placeholder}
          maxLength={key === "id" ? 64 : undefined}
          onChange={(value) => (key === "port" ? port.onType(value) : change({ [key]: value }))}
        />
      </Field>
    </View>
  );
  const kept = () => (props.editing ? tr("settings.remoteControl.awbHosts.secretSaved") : undefined);

  return (
    <View testID="ssh-add-form-card" style={{ paddingHorizontal: SPACE["5"], paddingVertical: SPACE["4"], gap: SPACE["3"] }}>
      <FieldTitle text={props.editing ? trVars("settings.remote.edit.title", { id: props.editing.id }) : tr("settings.remote.add.title")} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["3"] }}>
        {field("id", "settings.remote.add.alias", "web-1")}
        {field("host", "settings.remote.add.hostname", "example.com or 1.2.3.4")}
        {field("user", "settings.remote.add.user", "ubuntu")}
        {field("port", "settings.remote.add.port", "22")}
      </View>
      <Hint text={tr("settings.remote.add.authMethod")} color={paint.label()} />
      <AuthChoice value={draft().auth} onChange={(auth) => change({ auth, secret: "" })} />
      <If
        when={draft().auth === "key"}
        else={
          <Field label={tr("settings.remoteControl.awbHosts.password")}>
            <TextField testID="ssh-add-secret" secret value={draft().secret} placeholder={kept()} onChange={(secret) => change({ secret })} />
          </Field>
        }
      >
        <Field label={tr("settings.remoteControl.awbHosts.privateKey")}>
          <TextField
            testID="ssh-add-secret"
            lines={4}
            mono
            value={draft().secret}
            placeholder={kept() ?? "-----BEGIN OPENSSH PRIVATE KEY-----"}
            onChange={(secret) => change({ secret })}
          />
        </Field>
      </If>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"], paddingTop: SPACE["2"] }}>
        <PillButton testID="ssh-add-cancel-btn" label={tr("settings.remote.add.cancel")} disabled={saving()} onPress={props.onClose} />
        <PillButton
          testID="ssh-add-submit"
          label={tr(saving() ? "settings.remoteControl.awbHosts.testing" : props.editing ? "settings.remote.edit.submit" : "settings.remote.add.submit")}
          disabled={!valid()}
          loading={saving()}
          onPress={() => void save()}
        />
      </View>
    </View>
  );
}

export function RemoteHostsPanel(): JSX.Element {
  /** `""` is the form for a new machine. */
  const formFor = signal<string | null>(null);
  const probes = signal<Record<string, Probe>>({});
  const removing = signal<string | null>(null);
  const loading = signal(true);
  const setProbe = (id: string, probe: Probe | null) => {
    const { [id]: _old, ...rest } = probes();
    probes.set(probe ? { ...rest, [id]: probe } : rest);
  };

  async function test(id: string, quiet = false): Promise<void> {
    if (probes()[id]?.status === "connecting") return;
    const creds = credentials();
    setProbe(id, { status: "connecting" });
    try {
      if (connectionMode() === "real" && creds) await testSshHost(creds, id, refreshCurrentCredentials);
      setProbe(id, { status: "ready" });
      if (!quiet) showToast({ title: tr("settings.remoteControl.awbHosts.testOk"), tone: "success" });
    } catch (err) {
      setProbe(id, toFailure(err));
    }
  }

  async function remove(id: string): Promise<void> {
    removing.set(id);
    try {
      await deleteSshHost(id);
      setProbe(id, null);
      if (formFor() === id) formFor.set(null);
      showToast({ title: tr("settings.remoteControl.awbHosts.removed"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      removing.set(null);
    }
  }

  refreshSshHosts()
    .catch((err) => showToast({ title: messageOf(err), tone: "error" }))
    .finally(() => {
      loading.set(false);
      for (const host of sshHosts()) void test(host.id, true);
    });

  const editing = () => sshHosts().find((host) => host.id === formFor()) ?? null;
  const browse = (host: SshHostItem) => {
    const projects = workspaces().flatMap((workspace) => {
      const target = parseSshProjectWorkingDir(workspace.rootUri);
      return target?.host === host.id ? [{ dir: target.dir }] : [];
    });
    openAwbSshBrowseDialog({ host: { id: host.id, host: host.host, port: host.port, user: host.user, projects } });
  };

  return (
    <View testID="settings-ssh-panel" style={{ gap: SPACE["6"] }}>
      <View style={{ gap: SPACE["1"] }}>
        <PageTitle title={tr("settings.remoteControl.title")} />
        <Hint size={FONT["13"]} text={tr("settings.remoteControl.description")} color={paint.desc()} />
      </View>
      <View style={{ gap: SPACE["3"] }}>
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <PillButton
            testID="ssh-add-toggle-btn"
            icon="plus"
            label={tr("settings.remote.button.add")}
            onPress={() => formFor.set(formFor() === "" ? null : "")}
          />
        </View>
        <Card highlighted={highlightedSettingsSection() === "ssh-hosts"}>
          <If when={loading() && sshHosts().length === 0}>
            <Waiting text={tr("settings.remoteControl.awbHosts.loading")} />
          </If>
          <If when={!loading() && sshHosts().length === 0 && formFor() === null}>
            <View testID="settings-ssh-empty-card" style={{ paddingHorizontal: SPACE["5"], paddingVertical: SPACE["6"], alignItems: "center" }}>
              <Hint size={FONT["13"]} text={tr("settings.remoteControl.awbHosts.empty")} color={paint.desc()} />
            </View>
          </If>
          <Each of={sshHosts()} key={(host) => host.id}>
            {(host, index) => {
              const probe = () => probes()[host().id];
              const busy = () => probe()?.status === "connecting" || removing() === host().id;
              const lamp = () => LAMP[probe()?.status ?? "idle"];
              const open = () => formFor() === host().id;
              const failure = () => {
                const state = probe();
                if (state?.status !== "failed") return null;
                return state.hostKeyChanged
                  ? tr("settings.remoteControl.awbHosts.hostKeyChanged")
                  : state.message || tr("settings.remoteControl.awbHosts.status.failed");
              };
              return (
                <View testID={`ssh-host-${host().id}`}>
                  <If when={index() > 0}>
                    <FullDivider />
                  </If>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["5"], paddingVertical: SPACE["4"] }}>
                    <RoundIconButton
                      testID={`ssh-edit-${host().id}`}
                      icon={open() ? "chevron-down" : "chevron-right"}
                      size={20}
                      label={tr(open() ? "settings.remote.button.collapse" : "settings.remote.button.expand")}
                      onPress={() => formFor.set(open() ? null : host().id)}
                    />
                    <IconTile icon="server" />
                    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 200, minWidth: 0, gap: 2 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.title(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                          {host().id}
                        </Text>
                        <View style={{ width: 6, height: 6, flexShrink: 0, borderRadius: 3, backgroundColor: themeColor(lamp().color, activeTheme().tokens.textTertiary) }} />
                        <Hint testID={`ssh-status-${host().id}`} text={tr(`settings.remoteControl.awbHosts.status.${lamp().label}`)} color={paint.desc()} />
                      </View>
                      <Hint
                        size={FONT["13"]}
                        color={paint.desc()}
                        text={`${host().user}@${host().host}:${host().port} · ${trVars("settings.remote.viaAuth", {
                          label: tr(`settings.remoteControl.awbHosts.auth.${host().auth}`),
                        })}`}
                      />
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                      <PillButton
                        testID={`ssh-browse-${host().id}`}
                        icon="folder-search"
                        label={tr("settings.remoteControl.awbHosts.browse")}
                        disabled={busy()}
                        onPress={() => browse(host())}
                      />
                      <PillButton
                        testID={`ssh-test-${host().id}`}
                        label={tr(
                          `settings.remoteControl.awbHosts.${probe()?.status === "connecting" ? "testing" : probe()?.status === "failed" ? "retest" : "test"}`,
                        )}
                        disabled={busy()}
                        onPress={() => void test(host().id)}
                      />
                      <RoundIconButton
                        testID={`ssh-remove-${host().id}`}
                        icon={removing() === host().id ? "loader-circle" : "trash-2"}
                        spinning={removing() === host().id}
                        size={32}
                        iconSize={16}
                        label={tr("settings.remote.button.remove")}
                        disabled={busy()}
                        onPress={() => void remove(host().id)}
                      />
                    </View>
                  </View>
                  <If when={failure()}>
                    {(text) => (
                      <View style={{ paddingHorizontal: SPACE["5"], paddingBottom: SPACE["4"] }}>
                        <Hint testID={`ssh-failure-${host().id}`} text={text()} color={paint.error()} />
                      </View>
                    )}
                  </If>
                </View>
              );
            }}
          </Each>
          <Each of={formFor() === null ? [] : [formFor()!]} key={(id) => `form-${id}`}>
            {(id) => (
              <View>
                <If when={sshHosts().length > 0}>
                  <FullDivider />
                </If>
                <HostForm
                  editing={id() === "" ? null : editing()}
                  onClose={() => formFor.set(null)}
                  onSaved={(saved) => {
                    // Saving only succeeds once the server could connect.
                    const old = formFor();
                    if (old && old !== saved) setProbe(old, null);
                    setProbe(saved, { status: "ready" });
                    formFor.set(null);
                  }}
                />
              </View>
            )}
          </Each>
        </Card>
      </View>
    </View>
  );
}
