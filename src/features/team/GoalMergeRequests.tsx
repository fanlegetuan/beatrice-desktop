/**
 * [INPUT]:  The merge requests digital employees made for a goal.
 * [OUTPUT]: `GoalMergeRequests`: how each stands, and whether the branches they go into are protected: only then nobody can pass by the
 *           review.
 * [POS]:    `src/features/team/`, for `TeamGoalsView.tsx`. Upstream: `goals/MergeRequests.tsx`.
 */
import { Text, View, computed, openUrl, type JSX } from "nsh";
import { Button } from "nsh/base";
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { fetchGoalMergeProtection, type GoalMergeRequest } from "../../transport/team/orgApi";

const t = () => activeTheme().tokens;
const first = () => themeColor("text-primary", t().textPrimary);
const second = () => themeColor("text-secondary", t().textSecondary);
const third = () => themeColor("text-tertiary", t().textTertiary);
const wrong = () => themeColor("error-fg", t().destructive);

function open(url: string): void {
  void openUrl(url).catch((err) => {
    reportSilentError("team.goal.openMergeRequest", err);
    showToast({ title: tr("chat.markdownRenderer.openLinkFailed"), tone: "error" });
  });
}

function Protection(props: { goalId: string }): JSX.Element {
  const found = computed(async () => {
    const { goalId } = props;
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) return { projects: [] };
    try {
      return { projects: await fetchGoalMergeProtection(creds, goalId, refreshCurrentCredentials) };
    } catch (err) {
      reportSilentError("team.goal.mergeProtection", err);
      return { projects: null };
    }
  });
  const line = (text: string, color: string): JSX.Element => <Text style={{ fontSize: FONT.xs, color }}>{text}</Text>;
  return (
    <View testID="team-goal-merge-protection" style={{ gap: 2 }}>
      <If when={found()} else={line(tr("teamGoals.protection.loading"), third())}>
        {(answer) => (
          <If when={answer().projects} else={line(tr("teamGoals.protection.failed"), third())}>
            {(projects) => (
              <Each of={projects()} key={(project) => project.project_id}>
                {(project) => {
                  const safe = () => project().state === "protected";
                  const state = () => (safe() ? tr("teamGoals.protection.protected") : trVars("teamGoals.protection.notEffective", { reason: project().detail || tr(`teamGoals.protection.${project().state}`) }));
                  return line(`${tr("teamGoals.protection.title")} · ${project().project_name} · ${state()}`, safe() ? second() : wrong());
                }}
              </Each>
            )}
          </If>
        )}
      </If>
    </View>
  );
}

export function GoalMergeRequests(props: { goalId: string; requests: readonly GoalMergeRequest[] }): JSX.Element {
  return (
    <If when={props.requests.length > 0}>
      <View testID="team-goal-merge-requests" style={{ gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: second() }}>{`${tr("teamGoals.merge.title")} (${props.requests.length})`}</Text>
        <Each of={props.requests} key={(request) => request.id}>
          {(request) => (
            <View testID={`team-goal-merge-request-${request().id}`} style={{ paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], gap: 2, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: themeColor("border-default", t().borderDefault) }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
                <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: first() }}>{request().title}</Text>
                <Text style={{ fontSize: FONT.xs, color: second() }}>{tr(`teamGoals.merge.state.${request().state}`)}</Text>
                <If when={request().mr_url}>
                  {(url) => (
                    <Button role="link" onPress={() => open(url())} hoverStyle={{ opacity: 0.8 }}>
                      <Text style={{ fontSize: FONT.xs, color: first(), textDecorationLine: "underline" }}>{tr("teamGoals.merge.openGitlab")}</Text>
                    </Button>
                  )}
                </If>
              </View>
              <Text style={{ fontSize: FONT.xs, color: second() }}>
                {[request().project_name, `${request().source_branch} → ${request().target_branch}`, request().issue_identifier, request().employee_name].filter(Boolean).join(" · ")}
              </Text>
              <If when={request().state === "rejected" && request().reason}>
                <Text style={{ fontSize: FONT.xs, color: second() }}>{trVars("teamGoals.merge.rejectedReason", { reason: request().reason })}</Text>
              </If>
              <If when={request().state === "failed" && request().error}>
                <Text style={{ fontSize: FONT.xs, color: wrong() }}>{request().error}</Text>
              </If>
            </View>
          )}
        </Each>
        <Protection goalId={props.goalId} />
      </View>
    </If>
  );
}
