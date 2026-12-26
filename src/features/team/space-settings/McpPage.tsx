/**
 * [INPUT]:  The MCP servers a Team space shares with its digital employees.
 * [OUTPUT]: The page "mcp". Configurations are written but never read back: they can only be replaced.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `McpSettings.tsx`, `mcp/EmployeeMcpTab.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { requestConfirm } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import { createSpaceMcpServerAction, deleteSpaceMcpServerAction, spaceMcpServers, updateSpaceMcpServerAction } from "../../../state/teamSpaceSettingsStore";
import { FONT, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamMcpServerItem } from "../../../transport/types";
import { Card, FullDivider, Hint, PillButton, RoundIconButton, TextField, paint } from "../../settings/SettingsKit";
import { TeamMcpServerDialog } from "../TeamMcpServerDialog";
import { mcpNameProblem } from "../mcpServerForm";
import { EmptyCard, canManage, forSpace, said, showSpaceError } from "./parts";

const errorKey = (code: string): string => `teamEmployees.errors.${code}`;
const kindName = (transport: string): string => (["stdio", "http", "sse"].includes(transport) ? tr(`teamEmployees.mcp.transport.${transport}`) : transport);

function RenameRow(props: { server: TeamMcpServerItem; onDone: () => void }): JSX.Element {
  const { server } = props;
  const draft = signal(server.name);
  const busy = signal(false);
  const problem = () => mcpNameProblem(draft().trim(), spaceMcpServers().map((other) => other.name), server.name);
  async function submit(): Promise<void> {
    if (problem() || busy()) return;
    if (draft().trim() === server.name) {
      props.onDone();
      return;
    }
    busy.set(true);
    try {
      const result = await updateSpaceMcpServerAction({ ...forSpace(), serverId: server.id, name: draft().trim() });
      if (!result.ok) throw new Error(result.error);
      said("teamEmployees.mcp.library.renamed");
      props.onDone();
    } catch (err) {
      showSpaceError("renameMcp", err, errorKey);
      busy.set(false);
    }
  }
  return (
    <View focusable captureKeys={["Escape"]} onKeyDown={(event) => event.key === "Escape" && props.onDone()} style={{ gap: SPACE["1"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <TextField
            testID={`team-mcp-rename-input-${server.id}`}
            size="sm"
            mono
            autoFocus
            label={tr("teamEmployees.mcp.rename")}
            value={draft()}
            disabled={busy()}
            error={Boolean(problem())}
            onChange={(value) => draft.set(value)}
            onSubmit={() => void submit()}
          />
        </View>
        <PillButton testID={`team-mcp-rename-save-${server.id}`} size="xs" tone="primary" label={tr("teamEmployees.mcp.renameSave")} disabled={Boolean(problem())} loading={busy()} onPress={() => void submit()} />
        <PillButton testID={`team-mcp-rename-cancel-${server.id}`} size="xs" label={tr("teamEmployees.common.cancel")} disabled={busy()} onPress={props.onDone} />
      </View>
      <If when={problem()}>{(key) => <Hint color={paint.error()} text={tr(`teamEmployees.mcp.dialog.${key()}`)} />}</If>
    </View>
  );
}

export function McpPage(): JSX.Element {
  const renaming = signal<string | null>(null);
  /** `"new"` for a server that is added; else the one that gets a new configuration. */
  const configuring = signal<TeamMcpServerItem | "new" | null>(null);

  async function save(name: string, config: Record<string, unknown>): Promise<void> {
    const target = configuring();
    const configJson = JSON.stringify(config);
    try {
      const result =
        target && target !== "new"
          ? await updateSpaceMcpServerAction({ ...forSpace(), serverId: target.id, configJson })
          : await createSpaceMcpServerAction({ ...forSpace(), name, configJson });
      if (!result.ok) throw new Error(result.error);
      said(`teamEmployees.mcp.library.${target === "new" ? "added" : "updated"}`);
    } catch (err) {
      showSpaceError("saveMcp", err, errorKey);
      throw err;
    }
  }
  async function remove(server: TeamMcpServerItem): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamEmployees.mcp.library.deleteTitle"),
      description: trVars("teamEmployees.mcp.library.deleteDesc", { name: server.name }),
      confirmLabel: tr("teamEmployees.mcp.remove"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteSpaceMcpServerAction({ ...forSpace(), serverId: server.id });
      said("teamEmployees.mcp.library.deleted");
    } catch (err) {
      showSpaceError("deleteMcp", err, errorKey);
    }
  }
  const assigned = (count: number) =>
    count > 0 ? trCount("teamEmployees.mcp.library.assignedCount", count) : tr("teamEmployees.mcp.library.unassigned");

  return (
    <View testID="team-settings-mcp" style={{ gap: SPACE["6"] }}>
      <If when={canManage()}>
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <PillButton
            testID="team-mcp-new-btn"
            size="sm"
            tone="cta"
            label={tr("teamEmployees.mcp.add")}
            onPress={() => {
              renaming.set(null);
              configuring.set("new");
            }}
          />
        </View>
      </If>
      <Card>
        <If when={spaceMcpServers().length > 0} else={<EmptyCard icon="server" title={tr("teamEmployees.mcp.library.empty")} />}>
          <Each of={spaceMcpServers()} key={(server) => server.id}>
            {(server, index) => {
              const named = () => renaming() === server().id;
              return (
                <>
                  <If when={index() > 0}>
                    <FullDivider />
                  </If>
                  <View testID={`team-mcp-row-${server().id}`} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2.5"] }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <If
                        when={named()}
                        else={
                          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{server().name}</Text>
                        }
                      >
                        <RenameRow server={server()} onDone={() => renaming.set(null)} />
                      </If>
                      <Hint text={kindName(server().transport)} />
                    </View>
                    <If when={!named()}>
                      <Hint text={assigned(server().employee_count ?? 0)} color={paint.tertiary()} />
                      <If when={canManage()}>
                        <View style={{ flexDirection: "row", gap: 2 }}>
                          <RoundIconButton testID={`team-mcp-rename-${server().id}`} icon="pencil" size={24} iconSize={13} label={tr("teamEmployees.mcp.rename")} onPress={() => renaming.set(server().id)} />
                          <RoundIconButton
                            testID={`team-mcp-replace-${server().id}`}
                            icon="settings-2"
                            size={24}
                            iconSize={13}
                            label={tr("teamEmployees.mcp.library.replace")}
                            onPress={() => {
                              renaming.set(null);
                              configuring.set(server());
                            }}
                          />
                          <RoundIconButton testID={`team-mcp-delete-${server().id}`} icon="trash-2" size={24} iconSize={13} label={tr("teamEmployees.mcp.remove")} onPress={() => void remove(server())} />
                        </View>
                      </If>
                    </If>
                  </View>
                </>
              );
            }}
          </Each>
        </If>
      </Card>
      <If when={configuring()}>
        {(target) => {
          const server = target() === "new" ? null : (target() as TeamMcpServerItem);
          return (
            <TeamMcpServerDialog
              server={server && { name: server.name, config: {}, transport: server.transport }}
              replaces={server !== null}
              taken={spaceMcpServers().map((other) => other.name)}
              onClose={() => configuring.set(null)}
              onSave={save}
            />
          );
        }}
      </If>
    </View>
  );
}
