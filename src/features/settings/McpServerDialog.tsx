/**
 * [INPUT]:  An MCP server of the user to change, or none to add one.
 * [OUTPUT]: The dialog for its address or command, its token, headers and environment.
 * [POS]:    `src/features/settings/`. Upstream: `McpServerDialog.tsx`.
 */
import { View, signal, type JSX, type Signal } from "nsh";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { saveCustomMcpServer, type CustomMcpServerConfig } from "../../state/settingsP1Store";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { DialogActions, SettingsDialog } from "./SettingsDialog";
import { Chip, Field, FieldTitle, Hint, PillButton, RoundIconButton, TextField, paint } from "./SettingsKit";
import { emptyPair, pairsOf, type Pair } from "./pairs";
import { SettingsSegmentedControl } from "./settingsRowStyles";

const MAX_ARGS = 64;
const MAX_ARG_LENGTH = 4000;

const toPairs = (record: Record<string, string> | undefined): Pair[] => {
  const pairs = pairsOf(record);
  return pairs.length > 0 ? pairs : [emptyPair()];
};
const toRecord = (pairs: readonly Pair[]): Record<string, string> =>
  Object.fromEntries(pairs.flatMap(({ name, value }) => (name.trim() ? [[name.trim(), value.trim()]] : [])));

const isHttpUrl = (text: string): boolean => {
  try {
    return /^https?:$/.test(new URL(text).protocol);
  } catch {
    // Malformed URL string fails HTTP URL validation.
    return false;
  }
};

/** Names with their values; rows are added and removed. */
export function PairList(props: { testID: string; title: string; name: string; value: string; add: string; remove?: string; mono?: boolean; pairs: Signal<Pair[]> }): JSX.Element {
  const change = (key: number, patch: Partial<Pair>) => props.pairs.set(props.pairs().map((pair) => (pair.key === key ? { ...pair, ...patch } : pair)));
  return (
    <View style={{ gap: SPACE["2"] }}>
      <FieldTitle text={props.title} />
      <Each of={props.pairs()} key={(pair) => String(pair.key)}>
        {(pair, index) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField testID={`${props.testID}-key-${index()}`} mono={props.mono} label={props.name} placeholder={props.name} value={pair().name} onChange={(name) => change(pair().key, { name })} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField testID={`${props.testID}-val-${index()}`} mono={props.mono} label={props.value} placeholder={props.value} value={pair().value} onChange={(value) => change(pair().key, { value })} />
            </View>
            <RoundIconButton
              testID={`${props.testID}-del-${index()}`}
              icon="trash-2"
              size={36}
              iconSize={16}
              label={props.remove ?? tr("settings.mcp.fields.removeRow")}
              onPress={() => props.pairs.set(props.pairs().filter((other) => other.key !== pair().key))}
            />
          </View>
        )}
      </Each>
      <View style={{ flexDirection: "row" }}>
        <PillButton testID={`${props.testID}-add`} icon="plus" label={props.add} onPress={() => props.pairs.set([...props.pairs(), emptyPair()])} />
      </View>
    </View>
  );
}

export function McpServerDialog(props: { server: CustomMcpServerConfig | null; onClose: () => void }): JSX.Element {
  const { server } = props;
  const name = signal(server?.name ?? "");
  const transport = signal<CustomMcpServerConfig["transport"]>(server?.transport ?? "http");
  const url = signal(server?.url ?? "");
  const token = signal(server?.bearerToken ?? "");
  const headers = signal(toPairs(server?.headers));
  const command = signal(server?.command ?? "");
  const args = signal((server?.args ?? []).join("\n"));
  const env = signal(toPairs(server?.env));
  const errors = signal<{ name?: string; url?: string; command?: string }>({});
  const argList = () =>
    args()
      .split("\n")
      .map((arg) => arg.trim())
      .filter(Boolean);
  const tooManyArgs = () => argList().length > MAX_ARGS || argList().some((arg) => arg.length > MAX_ARG_LENGTH);

  function save(): void {
    if (transport() === "stdio" && tooManyArgs()) return;
    const problems = {
      ...(name().trim() ? {} : { name: tr("settings.mcp.errors.nameRequired") }),
      ...(transport() !== "stdio" && !isHttpUrl(url().trim()) ? { url: tr("settings.mcp.errors.urlInvalid") } : {}),
      ...(transport() === "stdio" && !command().trim() ? { command: tr("settings.mcp.errors.commandRequired") } : {}),
    };
    errors.set(problems);
    if (Object.keys(problems).length > 0) return;
    const saved = saveCustomMcpServer(
      transport() === "stdio"
        ? { name: name(), transport: "stdio", command: command(), args: argList(), env: toRecord(env()) }
        : { name: name(), transport: transport(), url: url(), bearerToken: token(), headers: toRecord(headers()) },
      server?.id,
    );
    if (!saved.ok) {
      showToast({ title: saved.error, tone: "error" });
      return;
    }
    showToast({ title: tr(`settings.mcp.toast.${server ? "updated" : "created"}`), tone: "success" });
    props.onClose();
  }

  const group = (children: JSX.Element): JSX.Element => (
    <View style={{ gap: SPACE["4"], padding: SPACE["4"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder() }}>{children}</View>
  );

  return (
    <SettingsDialog
      testID="settings-mcp-dialog"
      icon="sparkles"
      width={600}
      title={tr(server ? "settings.mcp.dialog.editTitle" : "settings.mcp.dialog.createTitle")}
      desc={tr("settings.mcp.dialog.desc")}
      onClose={props.onClose}
      onSubmit={save}
      actions={
        <DialogActions
          testID="settings-mcp"
          cancel={tr("settings.mcp.cancel")}
          submit={tr("settings.mcp.save")}
          disabled={transport() === "stdio" && tooManyArgs()}
          onCancel={props.onClose}
          onSubmit={save}
        />
      }
    >
      <Field label={tr("settings.mcp.fields.name")} required error={errors().name}>
        <TextField
          testID="settings-mcp-name-input"
          label={tr("settings.mcp.fields.name")}
          autoFocus
          error={Boolean(errors().name)}
          value={name()}
          placeholder={tr("settings.mcp.fields.namePlaceholder")}
          onChange={(value) => {
            name.set(value);
            errors.set({ ...errors(), name: undefined });
          }}
        />
      </Field>
      <View style={{ gap: SPACE["2"], alignItems: "flex-start" }}>
        <FieldTitle text={tr("settings.mcp.fields.transport")} />
        <SettingsSegmentedControl
          ariaLabel={tr("settings.mcp.fields.transport")}
          value={transport()}
          onValueChange={(value) => transport.set(value)}
          options={(["http", "sse", "stdio"] as const).map((value) => ({ value, label: value.toUpperCase(), testID: `settings-mcp-transport-${value}` }))}
        />
      </View>
      <If when={transport() === "sse"}>
        <Hint size={FONT["13"]} text={tr("settings.mcp.sseClaudeOnly")} />
      </If>
      <If
        when={transport() === "stdio"}
        else={group(
          <>
            <Field label={tr("settings.mcp.fields.url")} required error={errors().url}>
              <TextField
                testID="settings-mcp-url-input"
                label={tr("settings.mcp.fields.url")}
                error={Boolean(errors().url)}
                value={url()}
                placeholder={tr("settings.mcp.fields.urlPlaceholder")}
                onChange={(value) => {
                  url.set(value);
                  errors.set({ ...errors(), url: undefined });
                }}
              />
            </Field>
            <Field
              label={tr("settings.mcp.fields.token")}
              hint={tr("settings.mcp.fields.tokenHelp")}
              aside={server?.bearerToken ? <Chip text={tr("settings.mcp.fields.tokenSaved")} /> : undefined}
            >
              <TextField
                testID="settings-mcp-token-input"
                label={tr("settings.mcp.fields.token")}
                secret
                value={token()}
                placeholder={tr(server?.bearerToken ? "settings.mcp.fields.tokenEditPlaceholder" : "settings.mcp.fields.tokenPlaceholder")}
                onChange={(value) => token.set(value)}
              />
            </Field>
            <PairList
              testID="settings-mcp-header"
              title={tr("settings.mcp.fields.headers")}
              name={tr("settings.mcp.fields.headerNamePlaceholder")}
              value={tr("settings.mcp.fields.headerValuePlaceholder")}
              add={tr("settings.mcp.fields.addHeader")}
              pairs={headers}
            />
          </>,
        )}
      >
        {group(
          <>
            <Field label={tr("settings.mcp.fields.command")} required error={errors().command} hint={tr("settings.mcp.fields.commandOnServer")}>
              <TextField
                testID="settings-mcp-cmd-input"
                label={tr("settings.mcp.fields.command")}
                error={Boolean(errors().command)}
                maxLength={500}
                value={command()}
                placeholder={tr("settings.mcp.fields.commandPlaceholder")}
                onChange={(value) => {
                  command.set(value);
                  errors.set({ ...errors(), command: undefined });
                }}
              />
            </Field>
            <Field
              label={tr("settings.mcp.fields.args")}
              hint={tr("settings.mcp.fields.argsHelp")}
              error={tooManyArgs() ? tr("settings.mcp.errors.argsTooLong") : undefined}
            >
              <TextField
                testID="settings-mcp-args-input"
                label={tr("settings.mcp.fields.args")}
                lines={4}
                error={tooManyArgs()}
                value={args()}
                placeholder={tr("settings.mcp.fields.argsPlaceholder")}
                onChange={(value) => args.set(value)}
              />
            </Field>
            <PairList
              testID="settings-mcp-env"
              title={tr("settings.mcp.fields.env")}
              name={tr("settings.mcp.fields.envNamePlaceholder")}
              value={tr("settings.mcp.fields.envValuePlaceholder")}
              add={tr("settings.mcp.fields.addEnv")}
              pairs={env}
            />
          </>,
        )}
      </If>
    </SettingsDialog>
  );
}
