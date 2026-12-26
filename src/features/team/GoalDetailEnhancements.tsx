/**
 * [INPUT]:  `goal`, `inputStyle`, `postGoalCommentAction`, `runGoalLifecycleAction`,
 *           `updateGoalTokenBudgetAction`, and `openIssue`.
 * [OUTPUT]: Modular B6 Team Goal Detail sections:
 *           - `GoalPauseHoldBanner`: orange paused/waiting/stalled banner with 11 localized reasons,
 *             escalated/blocker details, inline Quick Reply box (`POST /goals/{id}/comments`), and Resume control.
 *           - `GoalCriteriaEvidenceList`: per-criterion met/unmet checkmarks with expandable `evidence`.
 *           - `GoalTokenBudgetEditor`: usage display & inline editable Token budget (`PATCH /goals/{id}`).
 *           - `GoalRoundsList`: Round N iterations list with phase, passed/total, tokens, and submission.
 * [POS]:    Mounted inside `TeamGoalsView.tsx` detail panel (`src/features/team/GoalDetailEnhancements.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { DigitsInput, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeTeamNav,
  connectionMode,
  credentials,
  openIssue,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { inspectTeamRunAction } from "../../state/teamP2Store";
import {
  postGoalCommentAction,
  runGoalLifecycleAction,
  updateGoalTokenBudgetAction,
} from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamGoalItem, TeamGoalRun, TeamIssueSummary } from "../../transport/types";
import { parseGoalBudget } from "./goalBudget";
import { isIterationLive, roundRuns, type RoundRunRole } from "./goalWorkModel";
import { isGoalHalted } from "./orgPagesModel";
import { messageOf } from "../../utils/errors";

const KNOWN_PAUSE_REASONS = new Set([
  "budget",
  "deadline",
  "question",
  "escalated",
  "stop_condition",
  "evaluation_capped",
  "done_when_missing",
  "installed",
  "manual",
  "owner_unavailable",
  "runs_failed",
]);

function formatTokensCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function resolveGoalRoundNumber(goal: TeamGoalItem): number | null {
  if (typeof goal.iteration_count === "number" && goal.iteration_count > 0) return goal.iteration_count;
  if (goal.iterations && goal.iterations.length > 0) {
    return Math.max(...goal.iterations.map((it) => it.seq));
  }
  return null;
}

export function GoalPauseHoldBanner(props: {
  goal: () => TeamGoalItem;
  inputStyle: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const replyDraft = signal("");
  const busy = signal(false);

  const halted = () => {
    const g = props.goal();
    if (g.status === "achieved" || g.status === "cancelled") return false;
    return isGoalHalted(g);
  };

  const bannerTitle = () => {
    const g = props.goal();
    if (g.paused || g.status === "paused") return tr("team.goal.detail.pausedBanner");
    if (g.situation === "stalled") return tr("team.goal.detail.stalledBanner");
    return tr("team.goal.detail.waitingBanner");
  };

  const reasonText = () => {
    const g = props.goal();
    const r = g.pause_reason;
    if (r && KNOWN_PAUSE_REASONS.has(r)) return tr(`team.goal.detail.reason.${r}`);
    if (r) return r;
    if (g.situation === "stalled") return tr("team.goal.detail.stalledBanner");
    return tr("team.goal.detail.reason.manual");
  };

  const canResumeDirectly = () => {
    const g = props.goal();
    if (g.pause_reason === "budget") return false;
    return Boolean(g.paused || g.status === "paused");
  };

  const showQuickReply = () => {
    const g = props.goal();
    return (
      g.pause_reason === "question" ||
      g.pause_reason === "escalated" ||
      g.situation === "waiting" ||
      g.situation === "stalled" ||
      g.status === "waiting" ||
      g.paused ||
      g.status === "paused"
    );
  };

  async function handleQuickReply(): Promise<void> {
    const content = replyDraft().trim();
    if (!content || busy()) return;
    busy.set(true);
    try {
      await postGoalCommentAction({
        mode: connectionMode(),
        creds: credentials(),
        goalId: props.goal().id,
        content,
        refreshToken: refreshCurrentCredentials,
      });
      replyDraft.set("");
      showToast({ title: tr("team.goal.detail.quickReplySend"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleResume(): Promise<void> {
    if (busy()) return;
    busy.set(true);
    try {
      await runGoalLifecycleAction({
        mode: connectionMode(),
        creds: credentials(),
        goalId: props.goal().id,
        action: "resume",
        content: replyDraft().trim() || undefined,
        refreshToken: refreshCurrentCredentials,
      });
      replyDraft.set("");
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  return (
    <If when={halted()}>
      <View
        testID="team-goal-pause-banner"
        style={{
          padding: SPACE["3"],
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: themeColor("warning-accent", tokens().warning),
          backgroundColor: themeColor("warning-bg-soft", tokens().surfaceCard),
          gap: SPACE["2"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1 }}>
            <Icon name="triangle-alert" size={14} color={themeColor("warning-fg", tokens().warning)} />
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("warning-fg", tokens().warning) }}>
              {bannerTitle()}
            </Text>
          </View>
          <If when={canResumeDirectly()}>
            <Button
              testID="team-goal-banner-resume-btn"
              disabled={busy()}
              onPress={() => void handleResume()}
              style={{
                paddingHorizontal: SPACE["2.5"],
                paddingVertical: 4,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("warning-accent", tokens().warning),
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.goalResume")}
              </Text>
            </Button>
          </If>
        </View>

        <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
          {reasonText()}
        </Text>

        {/* Detailed pause context (question / escalated / error) */}
        <If when={Boolean(props.goal().pause_detail?.question || props.goal().pause_detail?.summary || props.goal().pause_detail?.error)}>
          <View style={{ gap: 4 }}>
            <If when={Boolean(props.goal().pause_detail?.question)}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {props.goal().pause_detail?.question ?? ""}
              </Text>
            </If>
            <If when={Boolean(props.goal().pause_detail?.summary)}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {props.goal().pause_detail?.summary ?? ""}
              </Text>
            </If>
            <If when={Boolean(props.goal().pause_detail?.recommendation)}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {props.goal().pause_detail?.recommendation ?? ""}
              </Text>
            </If>
            <If when={Boolean(props.goal().pause_detail?.error)}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                {props.goal().pause_detail?.error ?? ""}
              </Text>
            </If>
          </View>
        </If>

        {/* Blockers */}
        <If when={(props.goal().blockers?.length ?? 0) > 0}>
          <View style={{ gap: 4 }}>
            <Each of={props.goal().blockers ?? []} key={(b) => b.issue_id}>
              {(blocker) => (
                <Button
                  onPress={() => {
                    activeTeamNav.set("issues");
                    void openIssue(blocker().issue_id);
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                >
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                    {`${blocker().identifier} ${blocker().title}`}
                  </Text>
                  <If when={Boolean(blocker().ask)}>
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {blocker().ask ?? ""}
                    </Text>
                  </If>
                </Button>
              )}
            </Each>
          </View>
        </If>

        {/* Quick Reply Box (`POST /team/v1/goals/{id}/comments`) */}
        <If when={showQuickReply()}>
          <View style={{ flexDirection: "row", gap: SPACE["1.5"], alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <Input
                autoCorrect={false}
                testID="team-goal-quick-reply-input"
                value={replyDraft()}
                placeholder={tr("team.goal.detail.quickReplyPlaceholder")}
                onChange={({ value }) => replyDraft.set(value)}
                style={props.inputStyle()}
              />
            </View>
            <Button
              testID="team-goal-quick-reply-send"
              disabled={busy() || !replyDraft().trim()}
              onPress={() => void handleQuickReply()}
              style={{
                paddingHorizontal: SPACE["3"],
                paddingVertical: SPACE["1.5"],
                borderRadius: RADIUS.lg,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                opacity: replyDraft().trim() ? 1 : 0.45,
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.goal.detail.quickReplySend")}
              </Text>
            </Button>
          </View>
        </If>
      </View>
    </If>
  );
}

export function GoalCriteriaEvidenceList(props: { goal: () => TeamGoalItem }) {
  const tokens = () => activeTheme().tokens;
  const expandedIdx = signal<number | null>(null);
  const evalItems = () => props.goal().evaluation?.items ?? [];

  return (
    <If
      when={evalItems().length > 0}
      else={
        <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
          {props.goal().done_when || props.goal().summary}
        </Text>
      }
    >
      <View testID="team-goal-criteria-list" style={{ gap: SPACE["1.5"] }}>
        <Each of={evalItems()} key={(it, i) => `${i}-${it.condition}`}>
          {(it, idx) => {
            const open = () => expandedIdx() === idx();
            return (
              <View
                testID={`team-goal-criterion-${idx()}`}
                style={{
                  padding: SPACE["2"],
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderSubtle),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  gap: 4,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1 }}>
                    <Icon
                      name={it().met ? "check-circle-2" : "x"}
                      size={14}
                      color={
                        it().met
                          ? themeColor("card-status-done", tokens().success)
                          : themeColor("error-fg", tokens().destructive)
                      }
                    />
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {it().condition}
                    </Text>
                  </View>
                  <Button
                    testID={`team-goal-criterion-toggle-${idx()}`}
                    onPress={() => expandedIdx.set(open() ? null : idx())}
                    style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                  >
                    <Text style={{ fontSize: FONT["11"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                      {open() ? tr("team.goal.detail.hideEvidence") : tr("team.goal.detail.showEvidence")}
                    </Text>
                  </Button>
                </View>
                <If when={open()}>
                  <Text
                    testID={`team-goal-criterion-evidence-${idx()}`}
                    style={{
                      fontSize: FONT.xs,
                      lineHeight: 18,
                      color: themeColor("text-secondary", tokens().textSecondary),
                      paddingLeft: 20,
                    }}
                  >
                    {it().evidence.trim() || tr("team.goal.detail.noEvidence")}
                  </Text>
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}

export function GoalTokenBudgetEditor(props: {
  goal: () => TeamGoalItem;
  inputStyle: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const editing = signal(false);
  const draft = signal("");
  const saving = signal(false);

  const budgetValue = () => props.goal().token_budget ?? props.goal().usage?.budget_limit ?? null;
  const usedTokens = () => props.goal().usage?.used_tokens ?? props.goal().pause_detail?.used ?? 0;

  async function saveBudget(nextVal: number | null): Promise<void> {
    if (saving()) return;
    saving.set(true);
    try {
      await updateGoalTokenBudgetAction({
        mode: connectionMode(),
        creds: credentials(),
        goalId: props.goal().id,
        tokenBudget: nextVal,
        refreshToken: refreshCurrentCredentials,
      });
      editing.set(false);
      showToast({ title: tr("team.goal.detail.budgetSaved"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      saving.set(false);
    }
  }

  return (
    <View testID="team-goal-budget-editor" style={{ gap: SPACE["1.5"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
        <Text testID="team-goal-detail-budget" style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {`${tr("team.org.goals.budgetLabel")}: ${
            budgetValue() != null
              ? usedTokens() > 0
                ? trVars("team.goal.detail.budgetUsed", {
                    used: formatTokensCompact(usedTokens()),
                    limit: formatTokensCompact(budgetValue()!),
                  })
                : String(budgetValue())
              : tr("team.org.goals.budgetUnlimited")
          }`}
        </Text>
        <Button
          testID="team-goal-budget-edit-btn"
          onPress={() => {
            if (!editing()) {
              draft.set(budgetValue() != null ? String(budgetValue()) : "");
            }
            editing.set(!editing());
          }}
          style={{ paddingHorizontal: 6, paddingVertical: 2 }}
        >
          <Text style={{ fontSize: FONT["11"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
            {tr("team.goal.detail.editBudget")}
          </Text>
        </Button>
      </View>

      <If when={editing()}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
          <View style={{ flex: 1 }}>
            <DigitsInput
              testID="team-goal-budget-input"
              label={tr("team.org.goals.budgetLabel")}
              value={draft()}
              placeholder={tr("team.goal.detail.budgetPlaceholder")}
              onChange={(digits) => draft.set(digits)}
              style={props.inputStyle()}
            />
          </View>
          <Button
            testID="team-goal-budget-save-btn"
            disabled={saving()}
            onPress={() => {
              const budget = parseGoalBudget(draft());
              if (!budget.valid) {
                showToast({ title: tr("team.goal.detail.budgetPlaceholder"), tone: "error" });
                return;
              }
              void saveBudget(budget.value);
            }}
            style={{
              paddingHorizontal: SPACE["2.5"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.md,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
              {tr("team.ap.dialog.save")}
            </Text>
          </Button>
          <Button
            testID="team-goal-budget-unlimited-btn"
            disabled={saving()}
            onPress={() => void saveBudget(null)}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.goal.detail.budgetUnlimitedBtn")}
            </Text>
          </Button>
        </View>
      </If>
    </View>
  );
}

const KNOWN_ROUND_ROLES = new Set(["work", "restart", "escalate"]);
const KNOWN_VERDICTS = new Set(["met", "not_met", "stop"]);

export function GoalRoundsList(props: {
  goal: () => TeamGoalItem;
  runs?: () => readonly TeamGoalRun[];
  issues?: () => readonly TeamIssueSummary[];
}) {
  const tokens = () => activeTheme().tokens;
  const openRounds = signal<Record<string, boolean>>({});
  const openAudits = signal<Record<string, boolean>>({});
  const iterations = () => props.goal().iterations ?? [];
  const allRuns = () => props.runs?.() ?? [];
  const allIssues = () => props.issues?.() ?? [];

  const roleLabel = (role: string): string =>
    KNOWN_ROUND_ROLES.has(role) ? tr(`team.goal.round.role.${role}`) : role;
  const verdictLabel = (verdict: string): string =>
    KNOWN_VERDICTS.has(verdict) ? tr(`team.goal.round.verdict.${verdict}`) : verdict;

  return (
    <If when={iterations().length > 0}>
      <View testID="team-goal-rounds-list" style={{ gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {`${tr("team.goal.detail.roundsTitle")} (${iterations().length})`}
        </Text>
        <Each of={iterations()} key={(it) => it.id}>
          {(it) => {
            const live = () => isIterationLive(it(), props.goal().status);
            const entries = () => roundRuns(it(), allRuns());
            const auditText = () => (it().submission ?? "").trim();
            const verdictSummary = () => (live() ? "" : (it().verdict?.summary ?? "").trim());
            const hasLeader = () => entries().some((e) => e.role === "leader");
            const hasEvaluation = () => entries().some((e) => e.role === "evaluation");
            const expandable = () => entries().length > 0 || Boolean(auditText()) || Boolean(verdictSummary());
            const isExpanded = () => live() || Boolean(openRounds()[it().id]);
            const verdictText = () => {
              const v = it().verdict;
              if (!v) return "";
              const total = it().total ?? 0;
              return `${verdictLabel(v.verdict)}${total > 0 ? ` ${it().passed ?? 0}/${total}` : ""}`;
            };
            const headerSummary = () => {
              const parts: string[] = [roleLabel(it().role)];
              if (auditText()) parts.push(tr("team.goal.round.submitted"));
              if (live()) {
                parts.push(tr(it().phase === "evaluating" ? "team.goal.round.evaluating" : "team.goal.round.running"));
              } else if (verdictText()) {
                parts.push(trVars("team.goal.round.evaluated", { verdict: verdictText() }));
              }
              if (it().phase === "abandoned") parts.push(tr("team.goal.round.abandoned"));
              if (it().next?.action === "wait") parts.push(tr("team.goal.round.waited"));
              if ((it().tokens ?? 0) > 0) parts.push(`${formatTokensCompact(it().tokens!)} tok`);
              return parts.join(" · ");
            };
            const runRoleLabel = (role: RoundRunRole) =>
              role === "evaluation" ? tr("team.goal.round.evaluation") : roleLabel(it().role);
            const issueForRun = (issueId: string | undefined) =>
              issueId ? allIssues().find((i) => i.id === issueId) ?? null : null;

            return (
              <View
                testID={`team-goal-round-${it().seq}`}
                style={{
                  padding: SPACE["2"],
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderSubtle),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  gap: SPACE["1.5"],
                }}
              >
                <Button
                  testID={`team-goal-round-toggle-${it().seq}`}
                  disabled={live() || !expandable()}
                  onPress={() => {
                    if (live() || !expandable()) return;
                    openRounds.update((prev) => ({ ...prev, [it().id]: !prev[it().id] }));
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: SPACE["2"],
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                    <If when={!live() && expandable()}>
                      <Icon
                        name={isExpanded() ? "chevron-down" : "chevron-right"}
                        size={13}
                        color={themeColor("text-tertiary", tokens().textTertiary)}
                      />
                    </If>
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {trVars("team.goal.detail.roundN", { n: it().seq })}
                    </Text>
                    <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                      {headerSummary()}
                    </Text>
                  </View>
                  <If when={Boolean(it().started_at)}>
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {new Date(it().started_at!).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </Text>
                  </If>
                </Button>

                <If when={isExpanded() && expandable()}>
                  <View
                    testID={`team-goal-round-body-${it().seq}`}
                    style={{
                      marginLeft: 6,
                      paddingLeft: SPACE["3"],
                      borderLeftWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      gap: SPACE["1.5"],
                    }}
                  >
                    <Each of={entries()} key={(e) => `${e.role}-${e.run.id}`}>
                      {(entry) => {
                        const run = () => entry().run;
                        const role = () => entry().role;
                        const isLeaderAudit = () => role() === "leader" && Boolean(auditText());
                        const auditOpen = () => Boolean(openAudits()[it().id]);
                        const linkedIssue = () => (role() === "task" ? issueForRun(run().issue_id) : null);
                        const statusFailed = () => run().status === "failed";
                        return (
                          <View style={{ gap: 4 }}>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                              <Icon
                                name={statusFailed() ? "x" : run().status === "cancelled" ? "x" : role() === "evaluation" ? "list-checks" : "check-circle-2"}
                                size={13}
                                color={
                                  statusFailed()
                                    ? themeColor("error-fg", tokens().destructive)
                                    : themeColor("text-tertiary", tokens().textTertiary)
                                }
                              />
                              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                                {run().employee_name}
                              </Text>
                              <If
                                when={Boolean(linkedIssue())}
                                else={
                                  <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                    {[
                                      runRoleLabel(role()),
                                      role() === "evaluation" ? verdictText() : "",
                                      isLeaderAudit() ? tr("team.goal.round.auditDone") : "",
                                      statusFailed() ? tr("team.goal.round.failed") : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </Text>
                                }
                              >
                                <Button
                                  onPress={() => {
                                    const iss = linkedIssue();
                                    if (!iss) return;
                                    activeTeamNav.set("issues");
                                    void openIssue(iss.id);
                                  }}
                                  style={{ flex: 1, alignItems: "flex-start" }}
                                >
                                  <Text style={{ fontSize: FONT.xs, color: themeColor("accent-cta-bg-pure", tokens().accentBg), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                    {`${linkedIssue()!.identifier} ${linkedIssue()!.title}`}
                                  </Text>
                                </Button>
                              </If>
                              <If when={isLeaderAudit()}>
                                <Button
                                  testID={`team-goal-round-audit-${it().seq}`}
                                  onPress={() => openAudits.update((prev) => ({ ...prev, [it().id]: !prev[it().id] }))}
                                  style={{ paddingHorizontal: 5, paddingVertical: 2 }}
                                >
                                  <Icon
                                    name={auditOpen() ? "chevron-down" : "chevron-right"}
                                    size={12}
                                    color={themeColor("text-tertiary", tokens().textTertiary)}
                                  />
                                </Button>
                              </If>
                              <Button
                                testID={`team-goal-round-transcript-${run().id}`}
                                accessibilityLabel={tr("team.goal.round.transcript")}
                                onPress={() =>
                                  void inspectTeamRunAction(
                                    connectionMode(),
                                    credentials(),
                                    { kind: "open", runId: run().id },
                                    refreshCurrentCredentials,
                                  )
                                }
                                style={{
                                  paddingHorizontal: 6,
                                  paddingVertical: 2,
                                  borderRadius: RADIUS.sm,
                                  borderWidth: 1,
                                  borderColor: themeColor("border-default", tokens().borderSubtle),
                                }}
                              >
                                <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                                  {tr("team.goal.round.transcript")}
                                </Text>
                              </Button>
                            </View>
                            <If when={isLeaderAudit() && auditOpen()}>
                              <Text style={{ paddingLeft: 20, fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                                {auditText()}
                              </Text>
                            </If>
                            <If when={role() === "evaluation" && Boolean(verdictSummary())}>
                              <Text style={{ paddingLeft: 20, fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                                {verdictSummary()}
                              </Text>
                            </If>
                          </View>
                        );
                      }}
                    </Each>

                    {/* Fallback when runs have been pruned */}
                    <If when={!hasLeader() && Boolean(auditText())}>
                      <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {auditText()}
                      </Text>
                    </If>
                    <If when={!hasEvaluation() && Boolean(verdictSummary())}>
                      <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {verdictSummary()}
                      </Text>
                    </If>
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}
