/**
 * [INPUT]:  An MCP server to add, or the one whose configuration is changed or replaced.
 * [OUTPUT]: The dialog with fields or JSON. It stays open when saving fails.
 * [POS]:    `src/features/team/`. Upstream: `mcp/McpServerDialog.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { PairList } from "../settings/McpServerDialog";
import { DialogActions, SettingsDialog } from "../settings/SettingsDialog";
import { Field, FieldTitle, PillButton, RoundIconButton, TextField, paint } from "../settings/SettingsKit";
import type { Pair } from "../settings/pairs";
import { emptyMcpForm, mcpConfigOf, mcpFormOf, mcpFormShows, mcpNameProblem, parseMcpJson, type McpForm } from "./mcpServerForm";
import { LineTabs } from "./space-settings/parts";

export function TeamMcpServerDialog(props: {
  server: { name: string; config: Record<string, unknown>; transport: string } | null;
  taken: readonly string[];
  /** The old configuration cannot be read: a whole new one is given, and the name stays. */
  replaces?: boolean;
  onClose: () => void;
  onSave: (name: string, config: Record<string, unknown>) => Promise<void>;
}): JSX.Element {
  const { server } = props;
  const config = props.replaces ? {} : (server?.config ?? {});
  const known = Object.keys(config).length > 0;
  const fieldsWork = !known || mcpFormShows(config);
  const first: McpForm = known ? mcpFormOf(config) : emptyMcpForm(server && server.transport !== "stdio" ? "http" : "stdio");

  const name = signal(server?.name ?? "");
  const mode = signal<"form" | "json">(fieldsWork ? "form" : "json");
  const transport = signal(first.transport);
  const command = signal(first.command);
  const args = signal(first.args);
  const env = signal<Pair[]>(first.env);
  const url = signal(first.url);
  const headers = signal<Pair[]>(first.headers);
  const extras = signal(first.extras);
  const json = signal(JSON.stringify(config, null, 2));
  const tried = signal(false);
  const busy = signal(false);

  const form = (): McpForm => ({ transport: transport(), command: command(), args: args(), env: env(), url: url(), headers: headers(), extras: extras() });
  const parsed = () => parseMcpJson(json());
  const finalName = () => (name() === server?.name ? name() : name().trim());
  const nameProblem = () => (props.replaces ? null : mcpNameProblem(finalName(), props.taken, server?.name));
  const formProblem = () => (transport() === "stdio" ? (command().trim() ? null : "commandRequired") : url().trim() ? null : "urlRequired");
  const jsonProblem = () => {
    const result = parsed();
    return "error" in result ? `json_${result.error}` : null;
  };
  const shown = (problem: string | null) => (tried() && problem ? tr(`teamEmployees.mcp.dialog.${problem}`) : undefined);

  function show(next: "form" | "json"): void {
    if (next === "json") json.set(JSON.stringify(mcpConfigOf(form()), null, 2));
    else {
      const result = parsed();
      if ("value" in result) {
        const read = mcpFormOf(result.value);
        transport.set(read.transport);
        command.set(read.command);
        args.set(read.args);
        env.set(read.env);
        url.set(read.url);
        headers.set(read.headers);
        extras.set(read.extras);
      }
    }
    tried.set(false);
    mode.set(next);
  }

  async function submit(): Promise<void> {
    tried.set(true);
    const result = parsed();
    if (busy() || nameProblem() || (mode() === "form" ? formProblem() : "error" in result)) return;
    busy.set(true);
    try {
      await props.onSave(finalName(), mode() === "form" || "error" in result ? mcpConfigOf(form()) : result.value);
      props.onClose();
    } catch {
      // Said by the caller; the dialog stays so that the entry can be corrected.
      busy.set(false);
    }
  }

  return (
    <SettingsDialog
      testID="team-mcp-dialog"
      width={600}
      title={
        props.replaces
          ? trVars("teamEmployees.mcp.dialog.replaceTitle", { name: server?.name ?? "" })
          : server
            ? trVars("teamEmployees.mcp.dialog.editTitle", { name: server.name })
            : tr("teamEmployees.mcp.dialog.addTitle")
      }
      desc={props.replaces ? tr("teamEmployees.mcp.dialog.replaceHint") : undefined}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      actions={
        <DialogActions
          testID="team-mcp"
          cancel={tr("teamEmployees.common.cancel")}
          submit={tr(`teamEmployees.mcp.dialog.${props.replaces ? "replace" : server ? "save" : "add"}`)}
          busy={busy()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <If when={!props.replaces}>
        <Field label={tr("teamEmployees.mcp.dialog.name")} hint={tr("teamEmployees.mcp.dialog.nameHint")} error={shown(nameProblem())}>
          <TextField testID="team-mcp-name-input" autoFocus mono value={name()} error={Boolean(shown(nameProblem()))} onChange={(value) => name.set(value)} />
        </Field>
      </If>
      <LineTabs
        label={tr("teamEmployees.mcp.dialog.mode")}
        active={mode()}
        tabs={(["form", "json"] as const).map((id) => ({
          id,
          testID: `team-mcp-mode-${id}`,
          label: tr(`teamEmployees.mcp.dialog.${id}Tab`),
          disabled: id === "form" && !fieldsWork,
        }))}
        onChange={show}
      />
      <If
        when={mode() === "form"}
        else={
          <Field
            label={tr("teamEmployees.mcp.dialog.json")}
            hint={fieldsWork ? undefined : tr("teamEmployees.mcp.dialog.jsonOnly")}
            error={shown(jsonProblem())}
          >
            <TextField testID="team-mcp-json-input" mono lines={12} value={json()} error={Boolean(shown(jsonProblem()))} onChange={(value) => json.set(value)} />
          </Field>
        }
      >
        <View style={{ gap: SPACE["4"] }}>
          <View style={{ gap: SPACE["2"] }}>
            <FieldTitle text={tr("teamEmployees.mcp.dialog.transport")} />
            <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
              {(["stdio", "http"] as const).map((kind) => (
                <Button
                  testID={`team-mcp-transport-${kind}`}
                  accessibilityState={{ selected: transport() === kind }}
                  onPress={() => transport.set(kind)}
                  style={{
                    flex: 1,
                    paddingHorizontal: SPACE["3"],
                    paddingVertical: SPACE["2"],
                    borderRadius: RADIUS.lg,
                    borderWidth: 1,
                    borderColor: transport() === kind ? paint.primary() : paint.border(),
                    backgroundColor: transport() === kind ? paint.hover() : "transparent",
                    alignItems: "flex-start",
                  }}
                >
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamEmployees.mcp.transport.${kind}`)}</Text>
                </Button>
              ))}
            </View>
          </View>
          <If
            when={transport() === "stdio"}
            else={
              <>
                <Field label={tr("teamEmployees.mcp.dialog.url")} error={shown(formProblem())}>
                  <TextField testID="team-mcp-url-input" mono value={url()} placeholder="https://" error={Boolean(shown(formProblem()))} onChange={(value) => url.set(value)} />
                </Field>
                <PairList
                  testID="team-mcp-header"
                  mono
                  title={tr("teamEmployees.mcp.dialog.headers")}
                  name={tr("teamEmployees.mcp.dialog.headerKey")}
                  value={tr("teamEmployees.mcp.dialog.value")}
                  add={tr("teamEmployees.mcp.dialog.addHeader")}
                  remove={tr("teamEmployees.mcp.dialog.removeHeader")}
                  pairs={headers}
                />
              </>
            }
          >
            <Field label={tr("teamEmployees.mcp.dialog.command")} hint={tr("teamEmployees.mcp.dialog.commandHint")} error={shown(formProblem())}>
              <TextField testID="team-mcp-command-input" mono value={command()} placeholder="npx" error={Boolean(shown(formProblem()))} onChange={(value) => command.set(value)} />
            </Field>
            <View style={{ gap: SPACE["2"] }}>
              <FieldTitle text={tr("teamEmployees.mcp.dialog.args")} />
              <Each of={args()} key="index">
                {(arg, index) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <TextField
                        testID={`team-mcp-arg-${index()}`}
                        mono
                        label={tr("teamEmployees.mcp.dialog.args")}
                        value={arg()}
                        onChange={(value) => args.set(args().map((other, at) => (at === index() ? value : other)))}
                      />
                    </View>
                    <RoundIconButton
                      testID={`team-mcp-arg-del-${index()}`}
                      icon="trash-2"
                      size={36}
                      iconSize={16}
                      label={tr("teamEmployees.mcp.dialog.removeArg")}
                      onPress={() => args.set(args().filter((_, at) => at !== index()))}
                    />
                  </View>
                )}
              </Each>
              <View style={{ flexDirection: "row" }}>
                <PillButton testID="team-mcp-arg-add" icon="plus" label={tr("teamEmployees.mcp.dialog.addArg")} onPress={() => args.set([...args(), ""])} />
              </View>
            </View>
            <PairList
              testID="team-mcp-env"
              mono
              title={tr("teamEmployees.mcp.dialog.env")}
              name={tr("teamEmployees.mcp.dialog.envKey")}
              value={tr("teamEmployees.mcp.dialog.value")}
              add={tr("teamEmployees.mcp.dialog.addEnv")}
              remove={tr("teamEmployees.mcp.dialog.removeEnv")}
              pairs={env}
            />
          </If>
        </View>
      </If>
    </SettingsDialog>
  );
}
