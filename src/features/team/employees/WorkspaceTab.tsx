/**
 * [INPUT]:  A digital employee this user may change; perhaps one of its runs.
 * [OUTPUT]: The folders it works in, by project, SSH host, task and others; the files of one of them, to change as well,
 *           and a terminal there. Everything is done as the employee.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/EmployeeWorkspaceTab.tsx`.
 */
import { Scroll, Text, View, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../../components/Icon";
import { requestConfirm } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { requestedWorkspaceRun } from "../../../state/employeePageStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { Hint, PillButton, RoundIconButton, paint } from "../../settings/SettingsKit";
import { SettingsSegmentedControl } from "../../settings/settingsRowStyles";
import type { TabProps } from "./CapabilityTabs";
import { EmptyFrame } from "./TabParts";
import { WorkspaceFiles } from "./WorkspaceFiles";
import { WorkspaceTerminal } from "./WorkspaceTerminal";
import type { FolderFiles } from "./folderFiles";
import { EmployeeWorkspace, WORKSPACE_GROUPS, entryDetail, entryTitle, groupOf, hostKey, type WorkspaceEntry, type WorkspaceGroup, type WorkspaceSide } from "./employeeWorkspace";

interface Row {
  key: string;
  icon: IconName;
  title: string;
  detail: string;
  warn?: boolean;
  running: boolean;
}

const KIND_ICON: Record<WorkspaceEntry["kind"], IconName> = { issue: "list-todo", goal: "target", project: "folder-git-2", other: "folder" };

export function WorkspaceTab(props: TabProps & { onDirty: (dirty: boolean) => void; isGivenUp: () => boolean }): JSX.Element {
  const work = new EmployeeWorkspace(props.employee.id);
  const folded = signal<readonly WorkspaceGroup[]>([]);
  const terminalOpen = signal(false);
  const dirty = signal(false);
  let files: FolderFiles | null = null;

  untracked(() => {
    const run = requestedWorkspaceRun();
    requestedWorkspaceRun.set(null);
    void work.open(run);
  });

  const rows = (group: WorkspaceGroup): Row[] => {
    const access = work.access();
    if (!access) return [];
    if (group === "host") {
      return access.ssh_hosts.map((host) => ({ key: hostKey(host.id), icon: "server", title: host.id, detail: [host.user, host.host].filter(Boolean).join("@"), running: false }));
    }
    return access.workspaces
      .filter((entry) => groupOf(entry) === group)
      .map((entry) => {
        const { text, warn } = entryDetail(entry);
        return { key: entry.name, icon: entry.ssh ? "server" : KIND_ICON[entry.kind], title: entryTitle(entry), detail: text, warn, running: entry.running };
      });
  };
  const groups = () => WORKSPACE_GROUPS.filter((group) => rows(group).length > 0);
  const empty = () => work.access() !== null && groups().length === 0;

  /** Another folder closes the open file and the terminal of this one. */
  async function change(how: () => void): Promise<void> {
    if (dirty()) {
      const leave = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("teamEmployees.unsaved.title"),
        description: tr("teamEmployees.unsaved.body"),
        confirmLabel: tr("teamEmployees.unsaved.discard"),
        cancelLabel: tr("teamEmployees.unsaved.keep"),
        destructive: true,
      });
      if (!leave) return;
      files?.forget();
      dirty.set(false);
      props.onDirty(false);
    }
    terminalOpen.set(false);
    how();
  }

  const ListRow = (item: { row: Row }): JSX.Element => {
    const on = () => work.selected() === item.row.key;
    return (
      <Button
        testID={`team-emp-ws-switch-${item.row.key}`}
        role="option"
        accessibilityState={{ selected: on() }}
        onPress={() => {
          if (!on()) void change(() => work.select(item.row.key));
        }}
        hoverStyle={on() ? undefined : { backgroundColor: paint.hover() }}
        style={{
          minHeight: 44,
          marginHorizontal: SPACE["1"],
          paddingHorizontal: SPACE["2"],
          paddingVertical: SPACE["1"],
          borderRadius: RADIUS.md,
          backgroundColor: on() ? paint.chip() : "transparent",
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
        }}
      >
        <Icon name={item.row.icon} size={14} color={paint.secondary()} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{item.row.title}</Text>
          <Text style={{ fontSize: FONT["11"], color: item.row.warn ? paint.warning() : paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{item.row.detail}</Text>
        </View>
        <If when={item.row.running}>
          <View style={{ flexShrink: 0, paddingHorizontal: SPACE["1.5"], paddingVertical: 2, borderRadius: RADIUS.full, backgroundColor: paint.chip() }}>
            <Text style={{ fontSize: FONT["11"], color: paint.success() }}>{tr("teamEmployees.workspace.running")}</Text>
          </View>
        </If>
      </Button>
    );
  };

  const list = (): JSX.Element => (
    <View style={{ width: 220, flexShrink: 0, minHeight: 0, borderRightWidth: 1, borderColor: paint.border() }}>
      <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", paddingLeft: SPACE["3"], paddingRight: SPACE["2"], paddingVertical: SPACE["1.5"] }}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: paint.tertiary() }}>{tr("teamEmployees.workspace.listLabel")}</Text>
        <RoundIconButton testID="team-emp-workspace-open-btn" icon="refresh-cw" size={22} iconSize={13} label={tr("teamEmployees.workspace.refresh")} spinning={work.opening()} onPress={() => void work.open()} />
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingBottom: SPACE["2"] }}>
        <Each of={groups()} key={(group) => group}>
          {(group) => {
            const open = () => !folded().includes(group());
            return (
              <View>
                <Button
                  testID={`team-emp-ws-group-${group()}`}
                  accessibilityState={{ expanded: open() }}
                  onPress={() => folded.set(open() ? [...folded(), group()] : folded().filter((other) => other !== group()))}
                  hoverStyle={{ opacity: 0.8 }}
                  style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["3"], paddingTop: SPACE["2.5"], paddingBottom: SPACE["1"] }}
                >
                  <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} color={paint.tertiary()} />
                  <Text style={{ flex: 1, fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: paint.tertiary() }}>{tr(`teamEmployees.workspace.groups.${group()}`)}</Text>
                  <Text style={{ fontSize: FONT["11"], color: paint.tertiary() }}>{String(rows(group()).length)}</Text>
                </Button>
                <If when={open()}>
                  <Each of={rows(group())} key={(row) => row.key}>
                    {(row) => <ListRow row={row()} />}
                  </Each>
                </If>
              </View>
            );
          }}
        </Each>
      </Scroll>
    </View>
  );

  const body = (): JSX.Element => (
    <Each of={work.folder() ? [work.folder()!] : []} key={(folder) => folder.rootUri}>
      {(shown) => {
        const folder = untracked(shown);
        const place = untracked(work.place);
        if (place) work.record("dir", place);
        const toggleTerminal = (): void => {
          if (!terminalOpen() && place) work.record("terminal", place);
          terminalOpen.set(!terminalOpen());
        };
        return (
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <If when={work.entry()?.ssh && work.entry()?.scratch}>
              <View style={{ flexShrink: 0, flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: SPACE["3"], paddingVertical: SPACE["1.5"], borderBottomWidth: 1, borderColor: paint.border() }}>
                <SettingsSegmentedControl<WorkspaceSide>
                  testID="team-emp-ws-side"
                  ariaLabel={tr("teamEmployees.workspace.sideLabel")}
                  value={work.side()}
                  options={(["remote", "scratch"] as const).map((value) => ({ value, label: tr(`teamEmployees.workspace.${value}`), testID: `team-emp-ws-side-${value}` }))}
                  onValueChange={(next) => {
                    if (next !== work.side()) void change(() => work.side.set(next));
                  }}
                />
              </View>
            </If>
            <If when={work.entry()?.running}>
              <View style={{ flexShrink: 0, paddingHorizontal: SPACE["3"], paddingVertical: SPACE["1.5"], borderBottomWidth: 1, borderColor: paint.border() }}>
                <Hint text={tr("teamEmployees.workspace.runningWarning")} color={paint.warning()} />
              </View>
            </If>
            <WorkspaceFiles
              folder={folder}
              reveal={untracked(work.reveal)}
              onDirty={(now) => {
                dirty.set(now);
                props.onDirty(now);
              }}
              isGivenUp={() => props.isGivenUp()}
              hold={(shownFiles) => {
                files = shownFiles;
              }}
            />
            <View style={{ flexShrink: 0, borderTopWidth: 1, borderColor: paint.border() }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["1"] }}>
                <Icon name="square-terminal" size={13} color={paint.secondary()} />
                <View style={{ flex: 1 }}>
                  <Hint text={tr("teamEmployees.workspace.terminal")} />
                </View>
                <PillButton
                  testID="team-emp-ws-terminal-btn"
                  size="sm"
                  icon={terminalOpen() ? "x" : "square-terminal"}
                  label={tr(`teamEmployees.workspace.${terminalOpen() ? "closeTerminal" : "openTerminal"}`)}
                  onPress={toggleTerminal}
                />
              </View>
              <If when={terminalOpen()}>
                <WorkspaceTerminal folder={folder} />
              </If>
            </View>
          </View>
        );
      }}
    </Each>
  );

  return (
    <View testID="team-emp-workspace-section" style={{ flex: 1, minHeight: 0, gap: SPACE["3"] }}>
      <If when={work.problem()}>
        {(why) => (
          <View style={{ gap: SPACE["2"] }}>
            <EmptyFrame error text={`${tr("teamEmployees.workspace.loadFailed")}: ${why()}`} />
            <View style={{ flexDirection: "row" }}>
              <PillButton testID="team-emp-workspace-retry-btn" size="sm" icon="refresh-cw" label={tr("teamEmployees.workspace.refresh")} loading={work.opening()} onPress={() => void work.open()} />
            </View>
          </View>
        )}
      </If>
      <If when={!work.access() && !work.problem()}>
        <EmptyFrame text={tr("teamEmployees.workspace.loading")} />
      </If>
      <If when={empty()}>
        <EmptyFrame text={tr("teamEmployees.workspace.empty")} />
      </If>
      <If when={groups().length > 0}>
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row", overflow: "hidden", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border() }}>
          {list()}
          {body()}
          <If when={work.folder() ? null : work.host()}>
            {(host) => (
              <View testID="team-emp-ws-host-state" style={{ flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", padding: SPACE["6"] }}>
                <Hint
                  size={FONT["13"]}
                  color={work.hostProblem() ? paint.error() : paint.secondary()}
                  text={
                    work.hostProblem()
                      ? trVars("teamEmployees.workspace.hostFailed", { host: host().id, message: work.hostProblem() ?? "" })
                      : trVars("teamEmployees.workspace.hostLoading", { host: host().id })
                  }
                />
              </View>
            )}
          </If>
        </View>
      </If>
    </View>
  );
}
