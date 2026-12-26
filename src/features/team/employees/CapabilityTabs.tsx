/**
 * [INPUT]:  A digital employee and whether this user may change it.
 * [OUTPUT]: What it can: its instructions, its skills (given by the space or installed by itself) and its MCP servers (its own,
 *           those of the space, those it installed itself). Lists are saved at once, instructions with a button.
 * [POS]:    `src/features/team/employees/`. Upstream: `EmployeeTabs.tsx` (`InstructionsTab`), `skills/EmployeeSkillsTab.tsx`,
 *           `mcp/EmployeeMcpTab.tsx`.
 */
import { Scroll, View, cleanup, effect, signal, untracked, type JSX } from "nsh";
import { Icon } from "../../../components/Icon";
import { MarkdownRenderer } from "../../../components/chat/MarkdownRenderer";
import { AppMenu, AppMenuItem, AppMenuSeparator, AppSwitch, requestConfirm, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { activeSpaceId, activeTeamNav, connectionMode, credentials, patchEmployeeInSpace, refreshCurrentCredentials } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { employeeLocalMcpById, loadEmployeeLocalMcp, unsavedInstructions } from "../../../state/employeePageStore";
import {
  employeeBoundSkillsById,
  employeeLocalSkillsById,
  giveEmployeeSkillsAction,
  loadEmployeeSkillsAction,
  toggleEmployeeBoundSkillAction,
  toggleEmployeeLocalSkillAction,
  unbindSkillFromEmployeeAction,
} from "../../../state/teamP1Store";
import { employeeMcpById, loadEmployeePart, setEmployeeMcpEnabledAction, spaceMcpServers, toggleEmployeeMcpAssignmentAction } from "../../../state/teamSpaceSettingsStore";
import { selectedSkillId, spaceSkills } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE } from "../../../theme/scale";
import type { TeamEmployeeDetail } from "../../../transport/types";
import { matchesText } from "../../../utils/pinyin";
import { keepLineBreaks } from "../../../utils/text";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Checkbox, Hint, PillButton, RoundIconButton, SearchField, TextField, paint } from "../../settings/SettingsKit";
import { TeamCreateSkillDialog } from "../TeamCreateSkillDialog";
import { TeamMcpServerDialog } from "../TeamMcpServerDialog";
import { isEmployeeArchived } from "../employeesChatModel";
import { mcpNameProblem, ownMcpServers, withMcpServer, withoutMcpServer, type OwnMcpServer } from "../mcpServerForm";
import { InstructionsField } from "../RichTextField";
import { EmptyFrame, Entry, EntryList, Mark, TabHeader } from "./TabParts";
import { employeeError, failure, session, tell } from "./employeeActions";
import { nameOf } from "./employeeDraft";

export interface TabProps {
  employee: TeamEmployeeDetail;
  canManage: boolean;
}

// ---------------------------------------------------------------------------
// Instructions
// ---------------------------------------------------------------------------

export function InstructionsTab(props: TabProps & { onDirty: (dirty: boolean) => void }): JSX.Element {
  const { id } = props.employee;
  const kept = () => props.employee.instructions ?? "";
  const text = signal(unsavedInstructions.get(id) ?? kept());
  const saving = signal(false);
  const saved = signal(false);
  const problem = signal<string | null>(null);
  const dirty = () => props.canManage && text() !== kept();
  let known = kept();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Changed elsewhere: taken over unless something was typed here.
  effect(() => {
    const next = kept();
    if (next === known) return;
    untracked(() => text() === known && text.set(next));
    known = next;
  });
  effect(() => {
    if (dirty()) unsavedInstructions.set(id, text());
    else unsavedInstructions.delete(id);
    props.onDirty(dirty());
  });
  cleanup(() => {
    clearTimeout(timer);
    props.onDirty(false);
  });

  async function save(): Promise<void> {
    if (saving() || !dirty()) return;
    const sent = text();
    saving.set(true);
    problem.set(null);
    const result = await patchEmployeeInSpace(id, { instructions: sent });
    saving.set(false);
    if (!result.ok) {
      problem.set(employeeError(result.code));
      return;
    }
    // The server cuts blanks at the ends.
    known = result.employee.instructions ?? "";
    if (text() === sent) text.set(known);
    saved.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => saved.set(false), 2000);
  }

  return (
    <View testID="team-emp-view-instructions" style={{ gap: SPACE["3"] }}>
      <TabHeader title={tr("teamEmployees.form.instructions")} />
      <Card>
        <View style={{ gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3.5"] }}>
          <If
            when={props.canManage}
            else={
              <If when={kept()} else={<Hint size={FONT["13"]} text={tr("teamEmployees.detail.noInstructions")} />}>
                <MarkdownRenderer content={keepLineBreaks(kept())} />
              </If>
            }
          >
            <InstructionsField
              testID="team-emp-instructions-editor"
              height={320}
              placeholder={tr("teamEmployees.form.instructionsPlaceholder")}
              value={text()}
              onChange={(value) => text.set(value)}
            />
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <If when={problem()}>{(why) => <Hint size={FONT["13"]} text={why()} color={paint.error()} />}</If>
              </View>
              <If when={saved() && !dirty()}>
                <View testID="team-emp-instructions-saved" style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                  <Icon name="check" size={13} color={paint.secondary()} />
                  <Hint text={tr("teamEmployees.common.saved")} />
                </View>
              </If>
              <PillButton
                testID="team-emp-instructions-save"
                tone="cta"
                label={tr("teamEmployees.common.save")}
                disabled={!dirty()}
                loading={saving()}
                onPress={() => void save()}
              />
            </View>
          </If>
        </View>
      </Card>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

export function SkillsTab(props: TabProps): JSX.Element {
  const { id } = props.employee;
  const failed = signal(false);
  const loading = signal(true);
  const adding = signal(false);
  const creating = signal(false);
  async function giveNew(made: string): Promise<void> {
    const skill = spaceSkills().find((other) => other.id === made);
    const chosen = [{ id: made, name: skill?.name ?? "", description: skill?.description ?? "" }];
    if (await tell("skillAdd", () => giveEmployeeSkillsAction(connectionMode(), credentials(), id, chosen, refreshCurrentCredentials)))
      showToast({ title: trVars("teamSkills.employeeTab.createdAttached", { name: nameOf(props.employee) }), tone: "success" });
  }
  const given = () => employeeBoundSkillsById()[id] ?? [];
  const own = () => employeeLocalSkillsById()[id] ?? [];
  const count = () => given().length + own().length;
  untracked(() => {
    void loadEmployeeSkillsAction(connectionMode(), credentials(), id, refreshCurrentCredentials)
      .catch((err) => {
        reportSilentError("team.employee.skills", err);
        failed.set(true);
      })
      .finally(() => loading.set(false));
  });
  const run = (scope: string, action: () => Promise<unknown>) => void tell(scope, action);
  const origin = (from: unknown) => {
    const kind =
      typeof from === "string"
        ? from
        : from && typeof from === "object" && typeof (from as { type?: unknown }).type === "string"
          ? (from as { type: string }).type
          : "manual";
    return tr(`teamSkills.origin.${kind}`, tr("teamSkills.origin.manual"));
  };

  return (
    <View testID="team-emp-skills-section" style={{ gap: SPACE["3"] }}>
      <TabHeader title={tr("teamSkills.employeeTab.title")}>
        <If when={props.canManage}>
          <PillButton testID="team-emp-skill-add" size="sm" icon="plus" label={tr("teamSkills.employeeTab.add")} onPress={() => adding.set(true)} />
        </If>
      </TabHeader>
      <If when={failed()}>
        <EmptyFrame error text={tr("team.state.loadFailed")} />
      </If>
      <If when={count() === 0 && !failed()}>
        <EmptyFrame text={tr(loading() ? "teamEmployees.common.loading" : "teamSkills.employeeTab.empty")} />
      </If>
      <If when={count() > 0}>
        <EntryList>
          <Each of={given()} key={(skill) => skill.id}>
            {(skill, index) => (
              <Entry
                testID={`team-emp-bound-skill-${skill().id}`}
                first={index() === 0}
                name={skill().name}
                about={skill().description || origin(skill().origin)}
                onPress={() => {
                  selectedSkillId.set(skill().id);
                  activeTeamNav.set("skills");
                }}
              >
                <Mark text={tr("teamSkills.employeeTab.fromSpace")} />
                <AppSwitch
                  checked={skill().enabled}
                  disabled={!props.canManage}
                  accessibilityLabel={trVars("teamSkills.employeeTab.enabled", { name: skill().name })}
                  onChange={(on) => run("skillSwitch", () => toggleEmployeeBoundSkillAction(connectionMode(), credentials(), id, skill().id, on, refreshCurrentCredentials))}
                />
                <View style={{ width: 24 }}>
                  <If when={props.canManage}>
                    <RoundIconButton
                      testID={`team-emp-unbind-skill-${skill().id}`}
                      icon="x"
                      size={24}
                      label={trVars("teamSkills.employeeTab.remove", { name: skill().name })}
                      onPress={() => run("skillRemove", () => unbindSkillFromEmployeeAction(connectionMode(), credentials(), id, skill().id, refreshCurrentCredentials))}
                    />
                  </If>
                </View>
              </Entry>
            )}
          </Each>
          <Each of={own()} key={(skill) => skill.path ?? skill.name}>
            {(skill, index) => (
              <Entry first={given().length === 0 && index() === 0} name={skill().name} about={skill().description || skill().path || ""}>
                <Mark text={tr("teamSkills.employeeTab.selfInstalled")} />
                <AppSwitch
                  checked={!skill().disabled}
                  disabled={!props.canManage}
                  accessibilityLabel={trVars("teamSkills.employeeTab.localEnabled", { name: skill().name })}
                  onChange={(on) => run("ownSkillSwitch", () => toggleEmployeeLocalSkillAction(connectionMode(), credentials(), id, skill().name, on, refreshCurrentCredentials))}
                />
                <View style={{ width: 24 }} />
              </Entry>
            )}
          </Each>
        </EntryList>
      </If>
      <If when={adding()}>
        <AddSkillsDialog
          employee={props.employee}
          given={given().map((skill) => skill.id)}
          onClose={() => adding.set(false)}
          onCreate={() => {
            adding.set(false);
            creating.set(true);
          }}
        />
      </If>
      <If when={creating()}>
        <TeamCreateSkillDialog
          spaceId={activeSpaceId()}
          way={null}
          // Cancelled, or several were copied: they can be chosen from the list now.
          onClose={(made) => {
            creating.set(false);
            adding.set(!made);
          }}
          onCreated={(made) => void giveNew(made)}
        />
      </If>
    </View>
  );
}

function AddSkillsDialog(props: { employee: TeamEmployeeDetail; given: readonly string[]; onClose: () => void; onCreate: () => void }): JSX.Element {
  const query = signal("");
  const picked = signal<string[]>([]);
  const busy = signal(false);
  const { given } = props;
  const others = () => spaceSkills().filter((skill) => !given.includes(skill.id));
  const found = () => others().filter((skill) => !query().trim() || matchesText(skill.name, query().trim()) || matchesText(skill.description, query().trim()));
  async function submit(): Promise<void> {
    if (busy() || picked().length === 0) return;
    busy.set(true);
    const skills = others().filter((skill) => picked().includes(skill.id)).map(({ id, name, description }) => ({ id, name, description }));
    if (await tell("skillAdd", () => giveEmployeeSkillsAction(connectionMode(), credentials(), props.employee.id, skills, refreshCurrentCredentials))) props.onClose();
    else busy.set(false);
  }
  return (
    <SettingsDialog
      testID="team-emp-skill-dialog"
      title={trVars("teamSkills.employeeTab.addTitle", { name: nameOf(props.employee) })}
      width={440}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      footer={
        <View style={{ flexDirection: "row" }}>
          <PillButton testID="team-emp-skill-new" tone="quiet" icon="plus" label={tr("teamSkills.new")} disabled={busy()} onPress={props.onCreate} />
        </View>
      }
      actions={
        <DialogActions
          testID="team-emp-skill-dialog"
          cancel={tr("teamEmployees.common.cancel")}
          submit={trVars("teamSkills.employeeTab.addSubmit", { count: picked().length })}
          busy={busy()}
          disabled={picked().length === 0}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <If when={others().length > 0} else={<EmptyFrame text={tr("teamSkills.employeeTab.noneLeft")} />}>
        <View style={{ gap: SPACE["2"] }}>
          <SearchField value={query()} placeholder={tr("teamSkills.employeeTab.search")} onChange={(value) => query.set(value)} />
          <Scroll style={{ maxHeight: 288, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border() }} contentStyle={{ padding: SPACE["1"] }}>
            <Each of={found()} key={(skill) => skill.id}>
              {(skill) => (
                <Checkbox
                  testID={`team-emp-skill-pick-${skill().id}`}
                  label={skill().name}
                  hint={skill().description || undefined}
                  checked={picked().includes(skill().id)}
                  onChange={(on) => picked.set(on ? [...picked(), skill().id] : picked().filter((other) => other !== skill().id))}
                />
              )}
            </Each>
            <If when={found().length === 0}>
              <View style={{ alignItems: "center", paddingVertical: SPACE["4"] }}>
                <Hint size={FONT["13"]} text={tr("teamSkills.employeeTab.noMatch")} />
              </View>
            </If>
          </Scroll>
        </View>
      </If>
    </SettingsDialog>
  );
}

// ---------------------------------------------------------------------------
// MCP servers
// ---------------------------------------------------------------------------

const kindName = (transport: string): string => (["stdio", "http", "sse", "unknown"].includes(transport) ? tr(`teamEmployees.mcp.transport.${transport}`) : transport);

function RenameField(props: { server: OwnMcpServer; taken: readonly string[]; onSave: (name: string) => Promise<boolean>; onDone: () => void }): JSX.Element {
  const draft = signal(props.server.name);
  const busy = signal(false);
  const problem = () => mcpNameProblem(draft().trim(), props.taken, props.server.name);
  async function submit(): Promise<void> {
    if (problem() || busy()) return;
    if (draft().trim() !== props.server.name) {
      busy.set(true);
      const done = await props.onSave(draft().trim());
      busy.set(false);
      if (!done) return;
    }
    props.onDone();
  }
  return (
    <View focusable captureKeys={["Escape"]} onKeyDown={(event) => event.key === "Escape" && props.onDone()} style={{ gap: SPACE["1"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <TextField size="sm" mono autoFocus label={tr("teamEmployees.mcp.rename")} value={draft()} disabled={busy()} error={Boolean(problem())} onChange={(value) => draft.set(value)} onSubmit={() => void submit()} />
        </View>
        <PillButton size="xs" tone="primary" label={tr("teamEmployees.mcp.renameSave")} disabled={Boolean(problem())} loading={busy()} onPress={() => void submit()} />
        <PillButton size="xs" label={tr("teamEmployees.common.cancel")} disabled={busy()} onPress={props.onDone} />
      </View>
      <If when={problem()}>{(key) => <Hint color={paint.error()} text={tr(`teamEmployees.mcp.dialog.${key()}`)} />}</If>
    </View>
  );
}

export function McpTab(props: TabProps): JSX.Element {
  const { id } = props.employee;
  const menu = signal(false);
  const renaming = signal<string | null>(null);
  const editing = signal<OwnMcpServer | "new" | null>(null);
  const problem = signal<string | null>(null);
  const editable = () => props.canManage && !isEmployeeArchived(props.employee);
  /** Not shown to this user; there may be some all the same. */
  const hidden = () => props.employee.mcp_config === null;
  const own = () => ownMcpServers(props.employee.mcp_config);
  const ownNames = () => own().map((server) => server.name);
  const given = () => employeeMcpById()[id] ?? [];
  const installed = () => {
    const rows = employeeLocalMcpById()[id];
    return Array.isArray(rows) ? rows : [];
  };
  const others = () => spaceMcpServers().filter((server) => !given().some((mine) => mine.id === server.id));
  /** What it gets when it runs covers what it installed itself under the same name. */
  const covered = (name: string) => ownNames().includes(name) || given().some((server) => server.enabled !== false && server.name === name);
  const note = () => hidden() && props.employee.mcp_config_redacted === true;
  const empty = () => own().length + given().length + installed().length === 0 && !note();
  untracked(() => {
    void loadEmployeeLocalMcp(session(), id).catch((err) => reportSilentError("team.employee.localMcp", err));
    void loadEmployeePart("mcp", connectionMode(), credentials(), id, refreshCurrentCredentials).catch((err) => {
      reportSilentError("team.employee.mcp", err);
      problem.set(failure(err));
    });
  });

  const save = async (config: Record<string, unknown>, done: string): Promise<boolean> => {
    const result = await patchEmployeeInSpace(id, { mcp_config: config });
    showToast(result.ok ? { title: tr(done), tone: "success" } : { title: employeeError(result.code), tone: "error" });
    return result.ok;
  };
  async function removeOwn(server: OwnMcpServer): Promise<void> {
    const yes = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("teamEmployees.mcp.own.deleteTitle", { name: server.name }),
      description: tr("teamEmployees.mcp.own.deleteDesc"),
      confirmLabel: tr("teamEmployees.mcp.remove"),
      destructive: true,
    });
    if (yes) await save(withoutMcpServer(props.employee.mcp_config, server), "teamEmployees.mcp.own.deleted");
  }
  const toggle = (serverId: string, done: string) =>
    void tell("mcpAssign", () => toggleEmployeeMcpAssignmentAction({ ...session(), employeeId: id, serverId }), tr(done));

  return (
    <View testID="team-emp-view-mcp" style={{ gap: SPACE["3"] }}>
      <TabHeader title={tr("teamEmployees.tabs.mcp")}>
        <If when={editable()}>
          <AppMenu
            open={menu()}
            onOpenChange={({ open }) => menu.set(open)}
            popupStyle={{ minWidth: 200, maxWidth: 320 }}
            trigger={<PillButton testID="team-emp-mcp-add" size="sm" icon="plus" label={tr("teamEmployees.mcp.addMenu")} />}
          >
            <If when={!hidden()}>
              <AppMenuItem
                testID="team-emp-mcp-new"
                label={tr("teamEmployees.mcp.addNew")}
                onSelect={() => {
                  menu.set(false);
                  renaming.set(null);
                  editing.set("new");
                }}
              />
              <AppMenuSeparator />
            </If>
            <View style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"] }}>
              <Hint size={FONT["11"]} text={tr("teamEmployees.mcp.space.add")} color={paint.tertiary()} />
            </View>
            <Each of={others()} key={(server) => server.id}>
              {(server) => (
                <AppMenuItem
                  testID={`team-emp-mcp-toggle-${server().id}`}
                  label={`${server().name} · ${kindName(server().transport)}`}
                  onSelect={() => {
                    menu.set(false);
                    toggle(server().id, "teamEmployees.mcp.space.added");
                  }}
                />
              )}
            </Each>
            <If when={others().length === 0}>
              <View style={{ paddingHorizontal: SPACE["2.5"], paddingBottom: SPACE["2"] }}>
                <Hint text={tr(given().length > 0 ? "teamEmployees.mcp.space.noneLeft" : "teamEmployees.mcp.space.libraryEmpty")} />
              </View>
            </If>
          </AppMenu>
        </If>
      </TabHeader>
      <If when={employeeLocalMcpById()[id] === "failed"}>
        <EmptyFrame error text={tr("teamEmployees.mcp.localFailed")} />
      </If>
      <If when={problem()}>{(why) => <EmptyFrame error text={why()} />}</If>
      <If
        when={!empty()}
        else={
          <If when={!problem()}>
            <EmptyFrame text={tr("teamEmployees.mcp.empty")} />
          </If>
        }
      >
        <EntryList>
          <If when={note()}>
            <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
              <Hint size={FONT["13"]} text={tr("teamEmployees.settings.mcpRedacted")} />
            </View>
          </If>
          <Each of={own()} key={(server) => server.name}>
            {(server, index) => (
              <Entry
                testID={`team-emp-mcp-own-${server().name}`}
                first={index() === 0 && !note()}
                name={server().name}
                renaming={renaming() === server().name}
                nameField={() => (
                  <RenameField
                    server={server()}
                    taken={ownNames()}
                    onSave={(name) => save(withMcpServer(props.employee.mcp_config, server(), name, server().config), "teamEmployees.mcp.own.renamed")}
                    onDone={() => renaming.set(null)}
                  />
                )}
                about={kindName(server().transport)}
              >
                <If when={!server().enabled}>
                  <Mark text={tr("teamEmployees.mcp.disabled")} />
                </If>
                <If when={editable() && renaming() !== server().name}>
                  <View style={{ flexDirection: "row", gap: 2 }}>
                    <RoundIconButton icon="pencil" size={24} iconSize={13} label={tr("teamEmployees.mcp.rename")} onPress={() => renaming.set(server().name)} />
                    <RoundIconButton
                      icon="settings-2"
                      size={24}
                      iconSize={13}
                      label={tr("teamEmployees.mcp.editConfig")}
                      onPress={() => {
                        renaming.set(null);
                        editing.set(server());
                      }}
                    />
                    <RoundIconButton icon="trash-2" size={24} iconSize={13} label={tr("teamEmployees.mcp.remove")} onPress={() => void removeOwn(server())} />
                  </View>
                </If>
              </Entry>
            )}
          </Each>
          <Each of={given()} key={(server) => server.id}>
            {(server, index) => (
              <Entry testID={`team-emp-mcp-space-${server().id}`} first={index() === 0 && !note() && own().length === 0} name={server().name} about={kindName(server().transport)}>
                <Mark text={tr(ownNames().includes(server().name) ? "teamEmployees.mcp.overridden" : "teamEmployees.mcp.fromSpace")} />
                <If
                  when={editable()}
                  else={
                    <If when={server().enabled === false}>
                      <Mark text={tr("teamEmployees.mcp.disabled")} />
                    </If>
                  }
                >
                  <AppSwitch
                    checked={server().enabled !== false}
                    accessibilityLabel={trVars("teamEmployees.mcp.space.toggle", { name: server().name })}
                    onChange={(enabled) => void tell("mcpSwitch", () => setEmployeeMcpEnabledAction({ ...session(), employeeId: id, serverId: server().id, enabled }))}
                  />
                  <RoundIconButton
                    icon="x"
                    size={24}
                    label={trVars("teamEmployees.mcp.space.remove", { name: server().name })}
                    onPress={() => toggle(server().id, "teamEmployees.mcp.space.removed")}
                  />
                </If>
              </Entry>
            )}
          </Each>
          <Each of={installed()} key={(server) => server.name}>
            {(server, index) => (
              <Entry first={index() === 0 && !note() && own().length + given().length === 0} faded={covered(server().name)} name={server().name} about={kindName(server().transport)}>
                <Mark text={tr(covered(server().name) ? "teamEmployees.mcp.overridden" : "teamEmployees.mcp.selfInstalled")} />
                <If when={!covered(server().name) && !server().enabled}>
                  <Mark text={tr("teamEmployees.mcp.localDisabled")} />
                </If>
              </Entry>
            )}
          </Each>
        </EntryList>
      </If>
      <If when={editing()}>
        {(which) => {
          const chosen = which();
          const server = chosen === "new" ? null : chosen;
          return (
            <TeamMcpServerDialog
              server={server}
              taken={ownNames()}
              onClose={() => editing.set(null)}
              onSave={async (name, config) => {
                const done = await save(withMcpServer(props.employee.mcp_config, server, name, config), server ? "teamEmployees.mcp.own.updated" : "teamEmployees.mcp.own.added");
                if (!done) throw new Error("not saved");
              }}
            />
          );
        }}
      </If>
    </View>
  );
}
