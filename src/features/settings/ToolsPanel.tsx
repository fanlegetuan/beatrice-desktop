/**
 * [INPUT]:  The built-in tools of agent conversations and the user's own MCP servers.
 * [OUTPUT]: The "tools" page of the settings.
 * [POS]:    `src/features/settings/`. Upstream: `BuiltinToolsSection.tsx`, `SoloTeamToolRow.tsx`, `McpServersSection.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSwitch, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import {
  DEFAULT_BUILTIN_TOOLS_STATE,
  builtinToolsState,
  customMcpServers,
  hydrateSoloTeamToolsFromServer,
  removeCustomMcpServer,
  toggleCustomMcpServer,
  updateBuiltinToolsAction,
  type CustomMcpServerConfig,
} from "../../state/settingsP1Store";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { McpServerDialog } from "./McpServerDialog";
import { Card, Chip, FullDivider, Hint, IconTile, PageTitle, RoundIconButton, Section, SwitchRow, paint } from "./SettingsKit";
import { DefaultOverrideControls } from "./settingsRowStyles";

/** What the server asks of this computer is answered in `src/agent/desktop/`. */
const TOOLS: ReadonlyArray<{ id: "browser" | "ssh" | "host-exec" | "docs" | "collab"; key: "ssh" | "docs" | "hostExec" | "collab" | "browser" }> = [
  { id: "browser", key: "browser" },
  { id: "ssh", key: "ssh" },
  { id: "host-exec", key: "hostExec" },
  { id: "docs", key: "docs" },
  { id: "collab", key: "collab" },
];

function BuiltinTools(): JSX.Element {
  const account = () => ({ mode: connectionMode(), creds: credentials(), refreshToken: refreshCurrentCredentials });
  const creds = credentials();
  if (connectionMode() === "real" && creds) void hydrateSoloTeamToolsFromServer(creds, refreshCurrentCredentials);
  return (
    <Section title={tr("settings.builtinTools.title")} desc={tr("settings.builtinTools.descriptionAwb")}>
      <Card testID="settings-builtin-tools-p1" highlighted={highlightedSettingsSection() === "builtin-tools"}>
        <Each of={TOOLS} key={(tool) => tool.id}>
          {(tool, index) => {
            const { id, key } = tool();
            const name = () => tr(`settings.builtinTools.plugins.${id}.name`);
            const changed = () => builtinToolsState()[key] !== DEFAULT_BUILTIN_TOOLS_STATE[key];
            const source = () => (changed() ? "user" : "product");
            const set = (on: boolean) => void updateBuiltinToolsAction({ [key]: on }, account());
            return (
              <>
                <If when={index() > 0}>
                  <FullDivider />
                </If>
                <SwitchRow
                  large
                  switchTestID={`settings-tool-${id === "host-exec" ? "local-exec" : id}-switch`}
                  leading={<IconTile icon="puzzle" />}
                  label={name()}
                  beside={<Chip text={tr(`settings.builtinTools.source.${source()}`)} tip={tr(`settings.builtinTools.source.${source()}Tooltip`)} />}
                  hint={tr(`settings.builtinTools.plugins.${id}.description`)}
                  accessibilityLabel={trVars("settings.builtinTools.toggleAria", { name: name() })}
                  aside={
                    <DefaultOverrideControls
                      isCustomized={changed()}
                      onReset={() => {
                        set(DEFAULT_BUILTIN_TOOLS_STATE[key]);
                        showToast({ title: tr("settings.defaults.restored"), tone: "success" });
                      }}
                    />
                  }
                  checked={builtinToolsState()[key]}
                  onChange={(on) => {
                    set(on);
                    showToast({ title: trVars(`settings.builtinTools.toast.${on ? "enabled" : "disabled"}`, { name: name() }), tone: "success" });
                  }}
                />
              </>
            );
          }}
        </Each>
        <FullDivider />
        <SwitchRow
          large
          switchTestID="settings-tool-solo-team-switch"
          leading={<IconTile icon="users" />}
          label={tr("settings.soloTeamTools.name")}
          hint={tr("settings.soloTeamTools.hint")}
          accessibilityLabel={trVars("settings.builtinTools.toggleAria", { name: tr("settings.soloTeamTools.name") })}
          checked={builtinToolsState().soloTeamTools}
          onChange={(on) => {
            updateBuiltinToolsAction({ soloTeamTools: on }, account()).catch(() => showToast({ title: tr("settings.soloTeamTools.saveFailed"), tone: "error" }));
          }}
        />
      </Card>
      <Hint text={tr("settings.builtinTools.toggleHint")} color={paint.desc()} />
    </Section>
  );
}

function ServerRow(props: { server: CustomMcpServerConfig; onEdit: () => void }): JSX.Element {
  async function remove(): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("settings.mcp.deleteConfirm.title", { name: props.server.name }),
      description: tr("settings.mcp.deleteConfirm.message"),
      confirmLabel: tr("settings.mcp.deleteConfirm.confirm"),
      cancelLabel: tr("settings.mcp.cancel"),
      destructive: true,
    });
    if (!ok) return;
    removeCustomMcpServer(props.server.id);
    showToast({ title: tr("settings.mcp.toast.deleted"), tone: "success" });
  }
  const address = () => props.server.url ?? [props.server.command, ...(props.server.args ?? [])].filter(Boolean).join(" ");
  return (
    <View testID={`settings-mcp-row-${props.server.id}`} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["5"], paddingVertical: SPACE["4"] }}>
      <View style={{ width: 36, height: 36, flexShrink: 0, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: paint.desc() }}>{props.server.transport.toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.title(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.server.name}</Text>
        <Text style={{ fontSize: FONT["13"], color: paint.desc(), numberOfLines: 1, textOverflow: "ellipsis" }}>{address()}</Text>
      </View>
      {/* Servers are always on now; one that was switched off earlier can be switched on again. */}
      <If when={!props.server.enabled}>
        <AppSwitch checked={false} accessibilityLabel={props.server.name} onChange={() => toggleCustomMcpServer(props.server.id, true)} />
      </If>
      <View style={{ flexDirection: "row", gap: SPACE["1"] }}>
        <RoundIconButton testID={`settings-mcp-edit-${props.server.id}`} icon="pencil" size={32} iconSize={16} label={tr("settings.mcp.editAria")} onPress={props.onEdit} />
        <RoundIconButton testID={`settings-mcp-del-${props.server.id}`} icon="trash-2" size={32} iconSize={16} label={tr("settings.mcp.deleteAria")} onPress={() => void remove()} />
      </View>
    </View>
  );
}

function ExternalTools(): JSX.Element {
  /** `"new"` for a server that is added. */
  const editing = signal<CustomMcpServerConfig | "new" | null>(null);
  return (
    <Section testID="settings-custom-mcp-panel" title={tr("settings.mcp.title")} desc={tr("settings.mcp.subtitle")}>
      <Card highlighted={highlightedSettingsSection() === "custom-mcp"}>
        <Each of={customMcpServers()} key={(server) => server.id}>
          {(server) => (
            <>
              <ServerRow server={server()} onEdit={() => editing.set(server())} />
              <FullDivider />
            </>
          )}
        </Each>
        <Button
          testID="settings-mcp-open-dialog-btn"
          onPress={() => editing.set("new")}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["5"], paddingVertical: SPACE["4"], borderRadius: RADIUS.xl }}
        >
          <IconTile icon="plus" />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.title() }}>{tr("settings.mcp.addCustom.title")}</Text>
            <Hint size={FONT["13"]} text={tr("settings.mcp.addCustom.subtitle")} color={paint.desc()} />
          </View>
          <Icon name="chevron-right" size={18} color={paint.tertiary()} />
        </Button>
      </Card>
      <If when={editing()}>
        {(target) => <McpServerDialog server={target() === "new" ? null : (target() as CustomMcpServerConfig)} onClose={() => editing.set(null)} />}
      </If>
    </Section>
  );
}

export function ToolsPanel(): JSX.Element {
  return (
    <View testID="settings-builtin-tools-panel" style={{ gap: SPACE["9"] }}>
      <View style={{ gap: SPACE["5"] }}>
        <PageTitle title={tr("settings.tabs.builtinTools")} />
        <BuiltinTools />
      </View>
      <ExternalTools />
    </View>
  );
}
