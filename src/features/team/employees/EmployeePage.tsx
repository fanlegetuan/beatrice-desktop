/**
 * [INPUT]:  The digital employee that is open (`selectedEmployeeId`).
 * [OUTPUT]: Its page over the whole width: the way back to the list, who it is and what can be done with it, its parts as tabs
 *           with a second row of names at the left, and the column of properties. Leaving something unsaved asks first.
 * [POS]:    `src/features/team/employees/`. Upstream: `pages/EmployeeDetailPage.tsx`, `components/TeamPage.tsx`.
 */
import { Scroll, Text, View, cleanup, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import { activeSpace, connectionMode, credentials, refreshCurrentCredentials, startChatWithEmployee } from "../../../state/appStore";
import { openCreateIssueDialog } from "../../../state/createIssueDialogStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import {
  closeEmployeePages,
  employeeRunsById,
  loadEmployee,
  loadEmployeeRuns,
  requestedEmployeeTab,
  unsavedInstructions,
} from "../../../state/employeePageStore";
import { loadTeamChannelsConfigAction, teamChannelsConfig } from "../../../state/teamChannelsStore";
import { teamDetailAsideOpen } from "../../../state/teamChatWindowStore";
import { saveTeamDevicePrefsAction, teamDevicePrefs } from "../../../state/teamP1Store";
import { spaceActiveRuns, spaceEmployees } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import type { TeamEmployeeDetail } from "../../../transport/types";
import { Card, FullDivider, Hint, PillButton, paint } from "../../settings/SettingsKit";
import { EmployeeChannelsSubtab } from "../EmployeeChannelsSubtab";
import { PageBar, pageStyle } from "../PageBar";
import {
  employeeSectionOf,
  employeeSectionViews,
  employeeVisibleSections,
  isEmployeeArchived,
  isEmployeeOwner,
  type EmployeeDetailSection,
  type EmployeeDetailTab,
} from "../employeesChatModel";
import { InstructionsTab, McpTab, SkillsTab } from "./CapabilityTabs";
import { CopyEmployeeDialog, LargeAvatar, TransferDialog } from "./EmployeeDialogs";
import { EmployeeMenu } from "./EmployeeMenu";
import { EmployeeProperties, loadColor } from "./EmployeeProperties";
import { RunCards, RunTable } from "./EmployeeRuns";
import { EmployeeUsageCard } from "./EmployeeUsageCard";
import { HistoryTab } from "./HistoryTab";
import { EnvTab, SshTab } from "./MachineTabs";
import { SettingsTab } from "./SettingsTab";
import { WorkTab } from "./WorkTab";
import { WorkspaceTab } from "./WorkspaceTab";
import { restore, session, workload } from "./employeeActions";
import { nameOf } from "./employeeDraft";
import { isActive, readRun, workloadText } from "./runModel";
import { resolveActiveSpaceId } from "../../../state/app/coreSignals";

/** Below this the properties lie over the page instead of beside it. */
const ASIDE_FITS = 760;
const ASIDE_WIDE = 1000;

export function EmployeePage(props: { employeeId: string }): JSX.Element {
  // Another employee is another page: nothing of the first one stays in its fields.
  return (
    <Each of={[props.employeeId].filter(Boolean)} key={(id) => id}>
      {(id) => <EmployeeLoader employeeId={id()} />}
    </Each>
  );
}

function EmployeeLoader(props: { employeeId: string }): JSX.Element {
  const { employeeId } = props;
  const state = signal<"loading" | "ok" | "missing" | "forbidden" | { error: string }>("loading");
  let last: TeamEmployeeDetail | null = null;
  const employee = () => {
    last = spaceEmployees().find((other) => other.id === employeeId) ?? last;
    return last;
  };
  const load = () => {
    state.set("loading");
    void loadEmployee(session(), employeeId).then((answer) => state.set(answer));
  };
  untracked(load);
  /** Someone whose rights were taken away sees nothing old; when the server is away what is known stays. */
  const refused = () => {
    const now = state();
    return now === "missing" || now === "forbidden" ? now : null;
  };
  const failed = () => {
    const now = state();
    return typeof now === "object" && !employee() ? now.error : null;
  };
  const back = () => <PillButton size="sm" tone="quiet" label={tr("teamEmployees.detail.backToList")} onPress={closeEmployeePages} />;
  return (
    <If
      when={employee() && !refused() ? employee() : null}
      else={
        <View testID="team-emp-detail-missing" style={pageStyle()}>
          <PageBar back={tr("teamEmployees.title")} onBack={closeEmployeePages} title="" />
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE["3"], padding: SPACE["6"] }}>
            <If when={refused() || failed()} else={<Hint size={FONT["13"]} text={tr("teamEmployees.common.loading")} />}>
              <Icon name="circle-alert" size={24} color={paint.tertiary()} />
              <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>
                {tr(`teamEmployees.detail.${refused() === "forbidden" ? "noAccessTitle" : refused() ? "notFoundTitle" : "loadFailedTitle"}`)}
              </Text>
              <Hint size={FONT["13"]} text={refused() ? tr(`teamEmployees.detail.${refused() === "forbidden" ? "noAccess" : "notFound"}`) : failed() || tr("teamEmployees.detail.loadFailedDefault")} />
              <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                <If when={failed()}>
                  <PillButton size="sm" label={tr("team.state.retry")} onPress={load} />
                </If>
                {back()}
              </View>
            </If>
          </View>
        </View>
      }
    >
      {(found) => <EmployeeDetail employee={found()} />}
    </If>
  );
}

function EmployeeDetail(props: { employee: TeamEmployeeDetail }): JSX.Element {
  const { id } = props.employee;
  const employee = () => props.employee;
  const name = () => nameOf(employee());
  const archived = () => isEmployeeArchived(employee());
  const canManage = () => {
    const said = employee().can_manage;
    if (typeof said === "boolean") return said;
    const role = activeSpace()?.role;
    return connectionMode() === "demo" || isEmployeeOwner(employee(), credentials()?.userId) || role === "owner" || role === "admin";
  };
  const isOwner = () => isEmployeeOwner(employee(), credentials()?.userId) || (connectionMode() === "demo" && employee().is_owner === undefined);
  const mayAsk = () => employee().can_invoke !== false && !archived();

  const tab = signal<EmployeeDetailTab>(untracked(requestedEmployeeTab) ?? "overview");
  const allRuns = signal(false);
  let dirty = false;
  const dialog = signal<"transfer" | "copy" | null>(null);
  const channels = () => teamChannelsConfig().enabled;
  const views = (section: EmployeeDetailSection) => employeeSectionViews(section, canManage(), channels());
  const shown = (): EmployeeDetailTab => (employeeVisibleSections(canManage()).some((section) => views(section).includes(tab())) ? tab() : "overview");
  const section = () => employeeSectionOf(shown());

  // "Edit" in its menu while it is open.
  effect(() => {
    const asked = requestedEmployeeTab();
    if (!asked) return;
    untracked(() => {
      requestedEmployeeTab.set(null);
      void go(asked);
    });
  });

  const loaded = () => employeeRunsById()[id] !== undefined;
  const runs = () => (employeeRunsById()[id] ?? []).map(readRun);
  /** Changes when a run ended. */
  const ended = () => runs().filter((run) => !isActive(run)).slice(0, 5).map((run) => run.id).join();
  let waiting: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    // The list of what runs is read anew whenever the server tells of a change.
    void spaceActiveRuns();
    untracked(() => {
      clearTimeout(waiting);
      waiting = setTimeout(
        () => void loadEmployeeRuns(session(), resolveActiveSpaceId(), id).catch((err) => reportSilentError("team.employee.runs", err)),
        loaded() ? 300 : 0,
      );
    });
  });
  untracked(() => {
    if (connectionMode() === "real" && credentials()) void loadTeamChannelsConfigAction("real", credentials(), refreshCurrentCredentials);
  });
  cleanup(() => clearTimeout(waiting));

  /** What was not saved is meant to be lost. */
  let givenUp = false;
  async function mayLeave(): Promise<boolean> {
    if (!dirty) return true;
    const leave = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamEmployees.unsaved.title"),
      description: tr("teamEmployees.unsaved.body"),
      confirmLabel: tr("teamEmployees.unsaved.discard"),
      cancelLabel: tr("teamEmployees.unsaved.keep"),
      destructive: true,
    });
    if (leave) {
      givenUp = true;
      unsavedInstructions.delete(id);
      dirty = false;
    }
    return leave;
  }
  async function go(next: EmployeeDetailTab): Promise<void> {
    allRuns.set(false);
    if (next === tab() || !(await mayLeave())) return;
    tab.set(next);
    givenUp = false;
  }
  const leave = async (): Promise<void> => {
    if (await mayLeave()) closeEmployeePages();
  };

  const width = signal(0);
  const fits = () => width() === 0 || width() >= ASIDE_FITS;
  const floating = signal(false);
  const asideShown = () => (fits() ? !teamDevicePrefs().employeeAsideHidden : floating());
  const toggleAside = (): void => {
    if (fits()) void saveTeamDevicePrefsAction(connectionMode(), credentials(), { employeeAsideHidden: !teamDevicePrefs().employeeAsideHidden });
    else floating.set(!floating());
  };
  let asked = untracked(teamDetailAsideOpen);
  effect(() => {
    const now = teamDetailAsideOpen();
    if (now === asked) return;
    asked = now;
    untracked(toggleAside);
  });
  const load = () => workload(id);

  return (
    <View
      testID="team-emp-detail-panel"
      onLayout={({ bounds }) => bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1 && width.set(bounds.size.width)}
      style={pageStyle()}
    >
      <PageBar back={tr("teamEmployees.title")} onBack={() => void leave()} title={name()}>
        <Button
          testID="team-emp-props-toggle"
          accessibilityState={{ expanded: asideShown() }}
          onPress={toggleAside}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ height: 30, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, backgroundColor: asideShown() ? paint.chip() : "transparent" }}
        >
          <Icon name="panel-right" size={14} color={paint.secondary()} />
          <Hint text={tr("teamEmployees.detail.properties")} />
        </Button>
      </PageBar>

      <View style={{ position: "relative", flex: 1, minHeight: 0, flexDirection: "row" }}>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          {/* Who it is, and what can be done with it */}
          <View style={{ flexShrink: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", columnGap: SPACE["6"], rowGap: SPACE["3"], paddingHorizontal: SPACE["6"], paddingTop: SPACE["6"] }}>
            <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 320, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: SPACE["4"] }}>
              <LargeAvatar name={name()} avatar={employee().avatar} faded={archived()} />
              <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["3"], rowGap: SPACE["1"] }}>
                  <Text testID="team-emp-detail-name" style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["20"], lineHeight: 28, fontWeight: WEIGHT.semibold, color: paint.title(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                    {name()}
                  </Text>
                  <If
                    when={archived()}
                    else={
                      <View testID="team-emp-detail-workload" style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: loadColor(load()) }} />
                        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: loadColor(load()) }}>{workloadText(load(), employee().max_concurrent ?? 6)}</Text>
                      </View>
                    }
                  >
                    <View style={{ paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, backgroundColor: paint.chip() }}>
                      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>{tr("teamEmployees.archived")}</Text>
                    </View>
                  </If>
                </View>
                <Hint size={FONT["13"]} text={employee().description || tr("teamEmployees.detail.noDescription")} color={employee().description ? paint.primary() : paint.secondary()} />
              </View>
            </View>
            <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <If when={!archived()}>
                <View style={{ opacity: mayAsk() ? 1 : 0.6 }}>
                  <PillButton
                    testID="team-emp-detail-chat-btn"
                    icon="message-square"
                    label={tr("teamEmployees.actions.chat")}
                    onPress={() => (mayAsk() ? void startChatWithEmployee(employee()) : showToast({ title: tr("teamEmployees.detail.noInvokeToast"), tone: "error" }))}
                  />
                </View>
              </If>
              <If when={mayAsk()}>
                <PillButton
                  testID="team-emp-assign-issue-btn"
                  tone="cta"
                  icon="plus"
                  label={tr("teamEmployees.actions.assign")}
                  onPress={() => openCreateIssueDialog({ assigneeType: "employee", assigneeId: id, assigneeName: name() })}
                />
              </If>
              <EmployeeMenu
                testID={`team-emp-detail-menu-${id}`}
                employee={employee()}
                canManage={canManage()}
                onEdit={() => void go("general")}
                onTransfer={() => dialog.set("transfer")}
                onCopyToSpace={() => dialog.set("copy")}
              />
            </View>
          </View>

          <If when={archived()}>
            <View
              testID="team-emp-archived-banner"
              style={{
                flexShrink: 0,
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                gap: SPACE["3"],
                marginHorizontal: SPACE["6"],
                marginTop: SPACE["4"],
                paddingHorizontal: SPACE["4"],
                paddingVertical: SPACE["2.5"],
                borderRadius: RADIUS.xl,
                borderWidth: 1,
                borderColor: paint.cardBorder(),
                backgroundColor: paint.chip(),
              }}
            >
              <Icon name="archive" size={14} color={paint.secondary()} />
              <View style={{ flex: 1, minWidth: 160 }}>
                <Hint size={FONT["13"]} text={tr("teamEmployees.detail.archivedBanner")} color={paint.primary()} />
              </View>
              <If when={canManage()}>
                <PillButton testID="team-emp-banner-restore-btn" size="sm" label={tr("teamEmployees.actions.restore")} onPress={() => void restore(employee())} />
              </If>
            </View>
          </If>

          <View testID="team-emp-section-tabs" role="tablist" style={{ flexShrink: 0, flexDirection: "row", gap: SPACE["1"], marginTop: SPACE["4"], paddingHorizontal: SPACE["6"], borderBottomWidth: 1, borderColor: paint.border() }}>
            <Each of={employeeVisibleSections(canManage())} key={(part) => part}>
              {(part) => {
                const on = () => section() === part();
                return (
                  <Button
                    testID={`team-emp-sec-${part()}`}
                    role="tab"
                    accessibilityState={{ selected: on() }}
                    onPress={() => void go(views(part())[0]!)}
                    hoverStyle={{ opacity: 0.8 }}
                    style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["2"], borderBottomWidth: 2, borderColor: on() ? paint.primary() : "transparent" }}
                  >
                    <Text style={{ fontSize: FONT.sm, fontWeight: on() ? WEIGHT.medium : WEIGHT.normal, color: on() ? paint.primary() : paint.secondary() }}>{tr(`teamEmployees.tabs.${part()}`)}</Text>
                  </Button>
                );
              }}
            </Each>
          </View>

          <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
            <If when={views(section()).length > 1}>
              <View testID="team-emp-sub-tabs" role="tablist" style={{ width: 160 + 24, flexShrink: 0, gap: SPACE["1"], paddingLeft: SPACE["6"], paddingTop: SPACE["5"] }}>
                <Each of={views(section())} key={(view) => view}>
                  {(view) => {
                    const on = () => shown() === view();
                    return (
                      <Button
                        testID={`team-emp-sub-${view()}`}
                        role="tab"
                        accessibilityState={{ selected: on() }}
                        onPress={() => void go(view())}
                        hoverStyle={on() ? undefined : { backgroundColor: themeColor("settings-menu-bg-hover", activeTheme().tokens.surfaceHover) }}
                        style={{
                          height: 32,
                          justifyContent: "center",
                          alignItems: "flex-start",
                          paddingHorizontal: SPACE["2.5"],
                          borderRadius: RADIUS.md,
                          backgroundColor: on() ? themeColor("settings-menu-bg-selected", activeTheme().tokens.surfaceChip) : "transparent",
                        }}
                      >
                        <Text style={{ fontSize: FONT["13"], fontWeight: on() ? WEIGHT.medium : WEIGHT.normal, color: on() ? paint.primary() : paint.secondary() }}>{tr(`teamEmployees.tabs.${view()}`)}</Text>
                      </Button>
                    );
                  }}
                </Each>
              </View>
            </If>
            {/* Each part starts at its top. */}
            <Each of={[shown()]} key={(part) => part}>
              {(current) => {
                const part = untracked(current);
                const content = (): JSX.Element => {
                  const own = { onDirty: (now: boolean) => { dirty = now; } };
                  if (part === "work") return <WorkTab employee={employee()} canManage={canManage()} />;
                  if (part === "instructions") return <InstructionsTab employee={employee()} canManage={canManage()} {...own} />;
                  if (part === "skills") return <SkillsTab employee={employee()} canManage={canManage()} />;
                  if (part === "mcp") return <McpTab employee={employee()} canManage={canManage()} />;
                  if (part === "integrations") return <EmployeeChannelsSubtab employee={employee} canManage={canManage} />;
                  if (part === "workspace") return <WorkspaceTab employee={employee()} canManage={canManage()} isGivenUp={() => givenUp} {...own} />;
                  if (part === "env") return <EnvTab employee={employee()} canManage={canManage()} />;
                  if (part === "ssh") return <SshTab employee={employee()} canManage={canManage()} />;
                  if (part === "history") return <HistoryTab employee={employee()} canManage={canManage()} />;
                  if (part === "general" || part === "access" || part === "tools") {
                    return <SettingsTab part={part} employee={employee()} canManage={canManage()} isOwner={isOwner()} isGivenUp={() => givenUp} {...own} />;
                  }
                  return (
                    <View testID="team-emp-view-overview" style={{ gap: SPACE["3"] }}>
                      <If
                        when={allRuns()}
                        else={
                          <>
                            <RunCards runs={runs()} loaded={loaded()} onShowAll={() => allRuns.set(true)} />
                            <Starters employee={employee()} />
                            <EmployeeUsageCard employeeId={id} ended={ended()} />
                          </>
                        }
                      >
                        <RunTable runs={runs()} loaded={loaded()} onBack={() => allRuns.set(false)} />
                      </If>
                    </View>
                  );
                };
                // These two fill what the window leaves and scroll inside.
                if (part === "work" || part === "workspace") {
                  return <View style={{ flex: 1, minWidth: 0, minHeight: 0, paddingHorizontal: SPACE["6"], paddingTop: SPACE["5"], paddingBottom: SPACE["5"] }}>{content()}</View>;
                }
                return (
                  <Scroll style={{ flex: 1, minWidth: 0, minHeight: 0 }} contentStyle={{ paddingHorizontal: SPACE["6"], paddingTop: SPACE["5"], paddingBottom: 88 }}>
                    {content()}
                  </Scroll>
                );
              }}
            </Each>
          </View>
        </View>

        <If when={asideShown() && !fits()}>
          <Button accessibilityLabel={tr("common.close")} onPress={() => floating.set(false)} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "#00000033" }} />
        </If>
        <If when={asideShown()}>
          <View
            style={{
              ...(fits() ? { flexShrink: 0, width: width() >= ASIDE_WIDE ? 320 : 240 } : { position: "absolute", top: 0, right: 0, bottom: 0, width: 300, backgroundColor: paint.elevated() }),
              minHeight: 0,
              borderLeftWidth: 1,
              borderColor: paint.border(),
            }}
          >
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <EmployeeProperties
                employee={employee()}
                onOpen={(next) => {
                  floating.set(false);
                  void go(next);
                }}
              />
            </Scroll>
          </View>
        </If>
      </View>

      <If when={dialog() === "transfer"}>
        <TransferDialog employee={employee()} onClose={() => dialog.set(null)} />
      </If>
      <If when={dialog() === "copy"}>
        <CopyEmployeeDialog employee={employee()} onClose={() => dialog.set(null)} />
      </If>
    </View>
  );
}

function Starters(props: { employee: TeamEmployeeDetail }): JSX.Element {
  return (
    <If when={(props.employee.starters ?? []).length > 0}>
      <Card testID="team-emp-overview-starters">
        <View style={{ paddingHorizontal: SPACE["4"], paddingTop: SPACE["3.5"], paddingBottom: SPACE["2"] }}>
          <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.title() }}>{tr("teamEmployees.form.starters")}</Text>
        </View>
        <Each of={props.employee.starters ?? []} key="index">
          {(starter) => (
            <>
              <FullDivider />
              <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2.5"] }}>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{starter().label}</Text>
                <Hint text={starter().prompt} />
              </View>
            </>
          )}
        </Each>
      </Card>
    </If>
  );
}
