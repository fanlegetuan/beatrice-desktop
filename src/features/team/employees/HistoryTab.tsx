/**
 * [INPUT]:  A digital employee.
 * [OUTPUT]: What was changed about it, by whom and when, the newest first; long texts line by line; who read its variables
 *           or was in its workspace; the way to the task and the record of a run that changed something itself.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/EmployeeRevisions.tsx`, `components/ActivityRow.tsx`.
 */
import { Scroll, Text, View, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../../components/Icon";
import { tr } from "../../../i18n";
import { activeSpaceId, activeTeamNav, connectionMode, credentials, openIssue, refreshCurrentCredentials } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { employeeRevisionsById, loadEmployeeRevisions } from "../../../state/employeePageStore";
import { inspectTeamRunAction } from "../../../state/teamP2Store";
import { resolveActorAvatar } from "../../../team/spaceCatalog";
import { resolvedCodeFontFamily } from "../../../theme/fontPreferences";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { Card, FullDivider, Hint, PillButton, paint } from "../../settings/SettingsKit";
import { TeamAvatarBadge } from "../TeamNavBits";
import { describeEmployeeRevision } from "../employeeRevisionFormat";
import { computeSkillLineDiff, type SkillDiffLine } from "../skillTreeModel";
import type { TabProps } from "./CapabilityTabs";
import { TabHeader } from "./TabParts";
import { failure, session, tell } from "./employeeActions";
import { shortTime } from "./runModel";

type Row = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
/** Somebody looked at what is secret, or worked as the employee. */
const WATCHED = ["env_read", "workspace_open", "workspace_dir", "workspace_terminal"];

export function HistoryTab(props: TabProps): JSX.Element {
  const { id } = props.employee;
  const problem = signal<string | null>(null);
  const loading = signal(false);
  const history = () => employeeRevisionsById()[id];
  const rows = () => history()?.rows ?? [];
  async function load(more: boolean): Promise<void> {
    if (loading()) return;
    loading.set(true);
    problem.set(null);
    try {
      await loadEmployeeRevisions(session(), id, more);
    } catch (err) {
      reportSilentError("team.employee.history", err);
      problem.set(failure(err));
    } finally {
      loading.set(false);
    }
  }
  untracked(() => void load(false));
  return (
    <View testID="team-emp-settings-history" style={{ gap: SPACE["3"] }}>
      <TabHeader title={tr("teamEmployees.tabs.history")} />
      <Card>
        <If when={problem() || rows().length === 0}>
          <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3.5"] }}>
            <Hint
              size={FONT["13"]}
              color={problem() ? paint.error() : paint.secondary()}
              text={problem() ?? tr(history() === undefined ? "teamEmployees.common.loading" : "teamEmployees.revisions.empty")}
            />
          </View>
        </If>
        <Each of={rows()} key={(row, index) => String(row.id ?? index)}>
          {(row, index) => (
            <>
              <If when={index() > 0 || problem()}>
                <FullDivider />
              </If>
              <Change row={row()} />
            </>
          )}
        </Each>
        <If when={history()?.next}>
          <FullDivider />
          <View style={{ flexDirection: "row", paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2.5"] }}>
            <PillButton testID="team-emp-history-more-btn" size="sm" label={tr("teamEmployees.revisions.loadMore")} loading={loading()} onPress={() => void load(true)} />
          </View>
        </If>
      </Card>
    </View>
  );
}

function Change(props: { row: Row }): JSX.Element {
  const line = () => describeEmployeeRevision(props.row);
  const comparing = signal(false);
  const byEmployee = () => props.row.actor_type === "employee";
  const watched = () => WATCHED.includes(text(props.row.action));
  const run = () => (props.row.run && typeof props.row.run === "object" ? (props.row.run as Row) : null);
  return (
    <View testID={`team-emp-history-${text(props.row.id)}`} style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2.5"] }}>
      <TeamAvatarBadge name={line().actor} avatar={resolveActorAvatar(activeSpaceId(), byEmployee() ? "employee" : "member", text(props.row.actor_id))} kind={byEmployee() ? "employee" : props.row.actor_type === "system" ? "system" : "member"} size="sm" />
      <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["1.5"], rowGap: 2 }}>
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{line().actor}</Text>
          <If when={byEmployee()}>
            <View style={{ paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, backgroundColor: paint.chip() }}>
              <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>{tr("teamEmployees.revisions.byEmployee")}</Text>
            </View>
          </If>
          <If when={props.row.action === "env_read"}>
            <Icon name="key-round" size={13} color={paint.warning()} />
          </If>
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <Hint size={FONT["13"]} text={line().action} color={watched() ? paint.warning() : paint.secondary()} />
          </View>
        </View>
        <If when={line().change}>{(change) => <Hint text={change()} color={paint.primary()} />}</If>
        <If when={line().texts}>
          {(texts) => (
            <>
              <View style={{ flexDirection: "row" }}>
                <Link
                  testID={`team-emp-history-diff-${text(props.row.id)}`}
                  icon={comparing() ? "chevron-down" : "chevron-right"}
                  label={tr(`teamEmployees.revisions.${comparing() ? "hideDiff" : "showDiff"}`)}
                  onPress={() => comparing.set(!comparing())}
                />
              </View>
              <If when={comparing()}>
                <TextDiff before={texts().before} after={texts().after} />
              </If>
            </>
          )}
        </If>
        <If when={run()}>
          {(of) => (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["3"] }}>
              <If when={text(of().issue_id)}>
                {(issue) => (
                  <Link
                    icon="arrow-up-right"
                    label={[text(of().issue_identifier), text(of().issue_title)].filter(Boolean).join(" ")}
                    onPress={() => {
                      void openIssue(issue());
                      activeTeamNav.set("issues");
                    }}
                  />
                )}
              </If>
              <Link
                icon="scroll-text"
                label={tr("teamEmployees.revisions.openRun")}
                onPress={() => void tell("runRecord", () => inspectTeamRunAction(connectionMode(), credentials(), { kind: "open", runId: text(of().id) }, refreshCurrentCredentials))}
              />
            </View>
          )}
        </If>
      </View>
      <View style={{ flexShrink: 0 }}>
        <Hint text={shortTime(text(props.row.created_at))} color={paint.tertiary()} />
      </View>
    </View>
  );
}

function Link(props: { testID?: string; icon: IconName; label: string; onPress: () => void }): JSX.Element {
  return (
    <Button testID={props.testID} onPress={props.onPress} hoverStyle={{ opacity: 0.7 }} style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
      <Icon name={props.icon} size={12} color={paint.secondary()} />
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.label}</Text>
    </Button>
  );
}

/** Without the end of the last line, which is no change of its own. */
const close = (value: string): string => value.replace(/\r?\n$/, "");

function TextDiff(props: { before: string; after: string }): JSX.Element {
  // Neither text changes any more.
  const lines = untracked(() => computeSkillLineDiff(close(props.before), close(props.after)));
  const color = (kind: SkillDiffLine["kind"]) =>
    kind === "add" ? themeColor("diff-add-fg", activeTheme().tokens.success) : kind === "del" ? paint.error() : paint.secondary();
  const back = (kind: SkillDiffLine["kind"]) => (kind === "add" ? themeColor("diff-add-bg", "transparent") : kind === "del" ? themeColor("error-bg", "transparent") : "transparent");
  return (
    <Scroll
      testID="team-emp-history-diff"
      style={{ maxHeight: 420, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.chip() }}
      contentStyle={{ paddingVertical: SPACE["1.5"] }}
    >
      <Each of={lines} key="index">
        {(line) => (
          <View style={{ paddingHorizontal: SPACE["3"], backgroundColor: back(line().kind) }}>
            <Text style={{ fontFamily: resolvedCodeFontFamily(), fontSize: FONT.xs, lineHeight: 19, color: color(line().kind) }}>{`${line().kind === "add" ? "+" : line().kind === "del" ? "-" : " "} ${line().text}`}</Text>
          </View>
        )}
      </Each>
    </Scroll>
  );
}
