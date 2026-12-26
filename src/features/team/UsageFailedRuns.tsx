/**
 * [INPUT]:  The failed runs of one reason or one digital employee, and how many of them cannot be listed.
 * [OUTPUT]: `UsageFailedRuns`: these runs in a card; a press goes to the issue or the chat, a button opens the record of the run.
 * [POS]:    `src/features/team/`, under the tables of `TeamUsageErrorsView.tsx`. Upstream: `pages/UsagePage.tsx` (`FailedRuns`).
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeTeamNav, connectionMode, credentials, openIssue, refreshCurrentCredentials } from "../../state/appStore";
import { inspectTeamRunAction } from "../../state/teamP2/issuesInboxP2Store";
import { activeChatId } from "../../state/teamStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { SpaceUsageOverviewPayload } from "../../transport/teamP1Client";
import { paint, PillButton } from "../settings/SettingsKit";
import { formatShortDateTime } from "./issueActivityFormat";
import { formatTeamFailureReason } from "./orgPagesModel";
import { TeamAvatarBadge } from "./TeamNavBits";
import type { hiddenOf } from "./usageErrors";

type FailedRun = SpaceUsageOverviewPayload["failed_runs"]["runs"][number];

function titleOf(run: FailedRun): string {
  if (run.issue_title) return run.issue_title;
  if (run.issue_deleted) return tr("teamUsage.errors.issueDeleted");
  if (run.chat_id) return trVars("teamUsage.errors.chat", { title: run.chat_title || tr("teamUsage.errors.untitledChat") });
  return tr("teamUsage.errors.noIssue");
}

const hasIssue = (run: FailedRun): boolean => Boolean(run.issue_id && !run.issue_deleted);

function openWhereItRan(run: FailedRun): void {
  if (hasIssue(run)) {
    activeTeamNav.set("issues");
    void openIssue(run.issue_id!);
  } else if (run.chat_id) {
    activeChatId.set(run.chat_id);
    activeTeamNav.set("chat");
  }
}

function RunRow(props: { run: FailedRun; last: boolean }): JSX.Element {
  const leads = () => hasIssue(props.run) || Boolean(props.run.chat_id);
  const pointed = signal(false);
  const line = () => (pointed() && leads() ? "underline" : "none");
  const small = { fontSize: FONT.xs, numberOfLines: 1, textOverflow: "ellipsis" } as const;
  return (
    <View
      testID={`team-failed-run-${props.run.id}`}
      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingVertical: SPACE["2"], borderBottomWidth: props.last ? 0 : 1, borderColor: paint.border() }}
    >
      <Button
        testID={`team-failed-run-open-${props.run.id}`}
        disabled={!leads()}
        tooltip={leads() ? beatriceTooltip(tr(hasIssue(props.run) ? "teamUsage.errors.openRun" : "teamUsage.errors.openChat")) : undefined}
        onPress={() => openWhereItRan(props.run)}
        onMouseEnter={() => pointed.set(true)}
        onMouseLeave={() => pointed.set(false)}
        style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"], borderRadius: RADIUS.md }}
      >
        <If when={props.run.issue_identifier}>
          <Text style={{ flexShrink: 0, fontFamily: FONT_CODE, fontSize: FONT.xs, color: paint.secondary(), textDecorationLine: line() }}>{props.run.issue_identifier}</Text>
        </If>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["13"], color: props.run.issue_title ? paint.primary() : paint.secondary(), textDecorationLine: line(), numberOfLines: 1, textOverflow: "ellipsis" }}>{titleOf(props.run)}</Text>
      </Button>
      <View style={{ maxWidth: 160, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
        <TeamAvatarBadge kind="employee" id={props.run.employee_id} name={props.run.employee_name ?? ""} size={16} />
        <Text style={{ ...small, flexShrink: 1, minWidth: 0, color: paint.secondary() }}>{props.run.employee_name ?? ""}</Text>
      </View>
      <View tooltip={beatriceTooltip(props.run.error ?? props.run.reason)} style={{ maxWidth: 180, flexShrink: 0 }}>
        <Text style={{ ...small, color: paint.error() }}>{formatTeamFailureReason(props.run.reason, tr)}</Text>
      </View>
      <Text style={{ width: 92, flexShrink: 0, textAlign: "right", fontVariant: ["tabular-nums"], fontSize: FONT.xs, color: paint.tertiary(), numberOfLines: 1 }}>{formatShortDateTime(props.run.completed_at ?? props.run.created_at)}</Text>
      <PillButton
        testID={`team-failed-run-transcript-${props.run.id}`}
        size="xs"
        tone="quiet"
        icon="scroll-text"
        label={tr("teamUsage.errors.transcript")}
        onPress={() => void inspectTeamRunAction(connectionMode(), credentials(), { kind: "open", runId: props.run.id }, refreshCurrentCredentials)}
      />
    </View>
  );
}

export function UsageFailedRuns(props: { title: string; runs: readonly FailedRun[]; hidden: ReturnType<typeof hiddenOf>; onClose: () => void }): JSX.Element {
  const parts = () => props.hidden.map(({ cause, count }) => trVars(`teamUsage.errors.hidden.${cause}`, { count })).join(tr("teamUsage.errors.hiddenJoin"));
  return (
    <View testID="team-errors-runs" style={{ padding: SPACE["4"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], marginBottom: SPACE["3"] }}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, lineHeight: 21, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.title}</Text>
        <Button
          testID="team-errors-drill-clear"
          accessibilityLabel={tr("teamUsage.errors.closeRuns")}
          tooltip={beatriceTooltip(tr("teamUsage.errors.closeRuns"))}
          onPress={props.onClose}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ width: 24, height: 24, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="x" size={14} color={paint.secondary()} />
        </Button>
      </View>
      <If
        when={props.runs.length > 0}
        else={
          <Text testID="team-errors-empty-note" style={{ fontSize: FONT.xs, color: paint.tertiary() }}>
            {parts() ? trVars("teamUsage.errors.runsEmpty", { parts: parts() }) : tr("teamUsage.errors.none")}
          </Text>
        }
      >
        <Each of={props.runs} key={(run) => run.id}>
          {(run, index) => <RunRow run={run()} last={index() === props.runs.length - 1} />}
        </Each>
        <If when={parts()}>
          <Text testID="team-errors-hidden-note" style={{ marginTop: SPACE["2"], fontSize: FONT.xs, color: paint.tertiary() }}>{trVars("teamUsage.errors.runsHidden", { parts: parts() })}</Text>
        </If>
      </If>
    </View>
  );
}
