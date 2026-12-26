/**
 * Team Goals List & Detail Drawer (`M6:team/GoalsPage`).
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/features/team/pages/GoalsPage.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/goals/model.ts`
 */
import { Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSpaceId,
  activeTeamNav,
  connectionMode,
  credentials,
  openIssue,
  refreshCurrentCredentials,
  toggleGoalInSpace,
} from "../../state/appStore";
import {
  loadRealTeamDomain,
  spaceGoals,
  spaceIssues,
  teamGoalsError,
  isAwaited,
} from "../../state/teamStore";
import {
  goalCommentsById,
  goalDetailMetaById,
  goalRunsById,
  openGoalDetailAction,
  postGoalCommentAction,
  runGoalLifecycleAction,
  selectedGoalDetailId,
} from "../../state/teamWaveCStore";
import { resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { BeatriceColorKey } from "../../theme/generated-themes";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamGoalItem, TeamIssueSummary } from "../../transport/types";
import { CreateGoalDialog } from "./CreateGoalDialog";
import {
  GoalCriteriaEvidenceList,
  GoalPauseHoldBanner,
  GoalRoundsList,
  GoalTokenBudgetEditor,
  resolveGoalRoundNumber,
} from "./GoalDetailEnhancements";
import { GoalMergeRequests } from "./GoalMergeRequests";
import { GoalUsageSection } from "./GoalUsageSection";
import { GoalWorkRecordSection } from "./GoalWorkRecordSection";
import { TeamAvatarBadge } from "./TeamNavBits";
import { formatTeamTimestamp, goalDaysUntil, groupGoals, isGoalHalted, type GoalGroupKey } from "./orgPagesModel";
import { messageOf } from "../../utils/errors";
import { SkeletonRows } from "./LoadStates";

function groupIcon(group: GoalGroupKey): {
  name: "circle-pause" | "circle-dot" | "check-circle-2" | "circle-stop";
  colorKey: BeatriceColorKey;
} {
  if (group === "paused") return { name: "circle-pause", colorKey: "card-status-awaiting" };
  if (group === "achieved") return { name: "check-circle-2", colorKey: "card-status-done" };
  if (group === "cancelled") return { name: "circle-stop", colorKey: "text-tertiary" };
  return { name: "circle-dot", colorKey: "accent-cta-bg-pure" };
}

export function TeamGoalsView(props: {
  cardStyle: () => Record<string, unknown>;
  inputStyle: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const createOpen = signal(false);
  const contractExpanded = signal(false);
  const hoveredGoalId = signal<string | null>(null);
  const goalCommentDraft = signal("");
  const activeGoal = () => spaceGoals().find((g) => g.id === selectedGoalDetailId()) ?? null;
  const groups = () => groupGoals(spaceGoals());

  function buildGoalTaskTree(goalId: string): Array<{ issue: TeamIssueSummary; depth: number }> {
    const serverIssues = goalDetailMetaById()[goalId]?.issues ?? [];
    const liveIssues = spaceIssues().filter((it) => it.goal_id === goalId);
    const mergedById = new Map<string, TeamIssueSummary>();
    for (const it of serverIssues) mergedById.set(it.id, it);
    for (const it of liveIssues) mergedById.set(it.id, it);
    const list = [...mergedById.values()];
    const byId = new Map(list.map((it) => [it.id, it]));
    const childrenByParent = new Map<string, TeamIssueSummary[]>();
    const roots: TeamIssueSummary[] = [];
    for (const it of list) {
      if (it.parent_issue_id && byId.has(it.parent_issue_id)) {
        const arr = childrenByParent.get(it.parent_issue_id) ?? [];
        arr.push(it);
        childrenByParent.set(it.parent_issue_id, arr);
      } else {
        roots.push(it);
      }
    }
    const out: Array<{ issue: TeamIssueSummary; depth: number }> = [];
    const walk = (node: TeamIssueSummary, depth: number) => {
      out.push({ issue: node, depth });
      for (const ch of childrenByParent.get(node.id) ?? []) {
        walk(ch, depth + 1);
      }
    };
    for (const r of roots) walk(r, 0);
    return out;
  }

  async function handleGoalCreated(created: TeamGoalItem): Promise<void> {
    contractExpanded.set(false);
    await openGoalDetailAction(
      connectionMode(),
      credentials(),
      created.id,
      refreshCurrentCredentials,
      { forceOpen: true },
    );
  }

  return (
    <View style={{ gap: SPACE["5"], width: "100%" }}>
      {/* Upstream GoalsPage.tsx / TeamPage headerVariant="list": single 68px header; hide top-right CTA when empty (`#62`) */}
      <View
        style={{
          minHeight: 68,
          // Its line reaches both edges of the page.
          marginHorizontal: -SPACE["6"],
          paddingHorizontal: SPACE["6"],
          paddingVertical: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["3"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Icon name="target" size={18} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.nav.goals")}
          </Text>
          <Text
            testID="team-goals-header-count"
            style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}
          >
            {isAwaited("goals")
              ? ""
              : spaceGoals().length === 1
              ? tr("team.org.goals.countOne")
              : trVars("team.org.goals.count", { count: String(spaceGoals().length) })}
          </Text>
        </View>

        <If when={spaceGoals().length > 0}>
          <Button
            testID="team-new-goal-trigger"
            onPress={() => createOpen.set(true)}
            hoverStyle={{ opacity: 0.9 }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="plus" size={14} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
              {tr("team.newGoal")}
            </Text>
          </Button>
        </If>
      </View>

      {/* Centered 640px Create Goal Modal (`#63` collapsed / `#64` expanded boundaries) */}
      <CreateGoalDialog
        open={createOpen}
        onOpenChange={(v) => createOpen.set(v)}
        onCreated={(created) => void handleGoalCreated(created)}
      />

      {/* Error banner */}
      <If when={Boolean(teamGoalsError())}>
        <View
          testID="team-goals-error"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["2"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("error-border", tokens().destructive),
            backgroundColor: themeColor("error-bg", tokens().surfaceElevated),
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive), flex: 1 }}>
            {teamGoalsError() ?? ""}
          </Text>
          <If when={connectionMode() === "real" && Boolean(credentials()) && Boolean(activeSpaceId())}>
            <Button
              onPress={() => {
                const c = credentials();
                const sp = activeSpaceId();
                if (c && sp) void loadRealTeamDomain(c, sp, refreshCurrentCredentials);
              }}
              style={{
                paddingHorizontal: SPACE["2"],
                paddingVertical: SPACE["1"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.inbox.list.retry")}
              </Text>
            </Button>
          </If>
        </View>
      </If>

      {/* Loading / Empty / Grouped Goal Sections (paused first -> running -> achieved -> cancelled) */}
      <If when={isAwaited("goals") && spaceGoals().length === 0}>
        <SkeletonRows testID="team-goals-loading" rows={6} bare />
      </If>

      <If
        when={spaceGoals().length > 0}
        else={
          <If when={!isAwaited("goals") && !teamGoalsError()}>
            <View
              testID="team-goals-empty"
              style={{
                minHeight: 500,
                alignItems: "center",
                justifyContent: "center",
                gap: SPACE["3.5"],
                paddingVertical: SPACE["8"],
              }}
            >
              <View
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="target" size={26} color={themeColor("text-secondary", tokens().textSecondary)} />
              </View>
              <View style={{ alignItems: "center", gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.goals.empty.title")}
                </Text>
                <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary), textAlign: "center" }}>
                  {tr("team.goals.empty.hint")}
                </Text>
              </View>
              <Button
                testID="team-new-goal-trigger"
                onPress={() => createOpen.set(true)}
                hoverStyle={{ opacity: 0.92 }}
                style={{
                  height: 34,
                  paddingHorizontal: SPACE["4"],
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                  marginTop: SPACE["1"],
                }}
              >
                <Icon name="plus" size={14} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                  {tr("team.newGoal")}
                </Text>
              </Button>
            </View>
          </If>
        }
      >
        <View testID="team-goals-list" style={{ gap: SPACE["4"] }}>
          <Each of={groups()} key={(grp) => grp.group}>
            {(grp) => {
              const meta = () => groupIcon(grp().group);
              return (
                <View testID={`team-goals-group-${grp().group}`} style={{ gap: SPACE["1.5"] }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["1"] }}>
                    <Icon name={meta().name} size={14} color={themeColor(meta().colorKey, tokens().textSecondary)} />
                    <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr(`team.org.goals.group.${grp().group}`)}
                    </Text>
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {String(grp().goals.length)}
                    </Text>
                  </View>

                  <View
                    style={{
                      overflow: "hidden",
                      borderRadius: RADIUS.xl,
                      borderWidth: 1,
                      borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
                      backgroundColor: themeColor("settings-theme-card-bg", tokens().surfaceElevated),
                    }}
                  >
                    <Each of={grp().goals} key={(g) => g.id}>
                      {(g, rowIdx) => {
                        const goal = (): TeamGoalItem => g();
                        const halted = () => isGoalHalted(goal());
                        const isLast = () => rowIdx() === grp().goals.length - 1;
                        const isHovered = () => hoveredGoalId() === goal().id;
                        const evalInfo = () => goal().evaluated ?? null;
                        const pct = () =>
                          evalInfo() && evalInfo()!.total > 0
                            ? Math.round((evalInfo()!.met / evalInfo()!.total) * 100)
                            : Math.max(0, Math.min(100, goal().progress));
                        const dueDays = () => (goal().due_date ? goalDaysUntil(goal().due_date!) : null);
                        return (
                          <View
                            testID={`team-goal-${goal().id}`}
                            onMouseEnter={() => hoveredGoalId.set(goal().id)}
                            onMouseLeave={() => {
                              if (hoveredGoalId() === goal().id) hoveredGoalId.set(null);
                            }}
                            style={{
                              position: "relative",
                              paddingHorizontal: SPACE["4"],
                              paddingVertical: SPACE["2"],
                              borderBottomWidth: isLast() ? 0 : 1,
                              borderColor: themeColor("border-default", tokens().borderDefault),
                              backgroundColor:
                                selectedGoalDetailId() === goal().id || isHovered()
                                  ? themeColor("surface-hover", tokens().surfaceHover)
                                  : "transparent",
                              gap: SPACE["1"],
                            }}
                          >
                            {/* Upstream GoalsPage.tsx:59-92: single-line horizontal table row */}
                            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
                              <Button
                                testID={`team-goal-detail-btn-${goal().id}`}
                                onPress={() =>
                                  void openGoalDetailAction(
                                    connectionMode(),
                                    credentials(),
                                    goal().id,
                                    refreshCurrentCredentials,
                                  )
                                }
                                style={{ flex: 1, minWidth: 96, alignItems: "flex-start" }}
                              >
                                <Text
                                  style={{
                                    fontSize: FONT.sm,
                                    fontWeight: WEIGHT.normal,
                                    color: themeColor("text-primary", tokens().textPrimary),
                                    numberOfLines: 1,
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {goal().title}
                                </Text>
                              </Button>

                              {/* Upstream GoalsPage.tsx:78-81: w-36 (144pt) owner avatar + truncated name */}
                              <View
                                style={{
                                  width: 144,
                                  flexShrink: 1,
                                  minWidth: 64,
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: SPACE["1.5"],
                                }}
                                tooltip={goal().owner_name ? beatriceTooltip(goal().owner_name) : undefined}
                              >
                                <TeamAvatarBadge
                                  name={goal().owner_name}
                                  kind={goal().owner_type === "member" ? "member" : "employee"}
                                  size="sm"
                                />
                                <Text
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    fontSize: FONT.sm,
                                    color: themeColor("text-secondary", tokens().textSecondary),
                                    numberOfLines: 1,
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {goal().owner_name}
                                </Text>
                              </View>

                              {/* Upstream GoalsPage.tsx:82-84: w-28 (112pt) ProgressBar when evaluated, muted "—" otherwise */}
                              <View
                                testID={`team-goal-progress-${goal().id}`}
                                style={{ width: 112, flexShrink: 1, minWidth: 64, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                              >
                                <If
                                  when={evalInfo() !== null}
                                  else={
                                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                                      —
                                    </Text>
                                  }
                                >
                                  <View
                                    style={{
                                      width: 64,
                                      height: 6,
                                      borderRadius: RADIUS.full,
                                      overflow: "hidden",
                                      backgroundColor: themeColor("surface-chip", tokens().borderSubtle),
                                      flexDirection: "row",
                                    }}
                                  >
                                    <If when={pct() > 0}>
                                      <View
                                        style={{
                                          flexGrow: pct(),
                                          height: 6,
                                          borderRadius: RADIUS.full,
                                          backgroundColor:
                                            dueDays() !== null && dueDays()! < 0
                                              ? themeColor("error-fg", tokens().destructive)
                                              : themeColor("accent-cta-bg-pure", tokens().accentBg),
                                        }}
                                      />
                                    </If>
                                    <View style={{ flexGrow: Math.max(0, 100 - pct()), height: 6 }} />
                                  </View>
                                  <Text
                                    style={{
                                      fontSize: FONT.xs,
                                      fontVariant: ["tabular-nums"],
                                      color: themeColor("text-secondary", tokens().textSecondary),
                                    }}
                                  >
                                    {`${evalInfo()!.met}/${evalInfo()!.total}`}
                                  </Text>
                                </If>
                              </View>

                              {/* Upstream GoalsPage.tsx:85-87: w-24 (96pt) right-aligned due_date ?? "—" */}
                              <Text
                                style={{
                                  width: 96,
                                  flexShrink: 0,
                                  textAlign: "right",
                                  fontSize: FONT.xs,
                                  fontVariant: ["tabular-nums"],
                                  color: themeColor("text-secondary", tokens().textSecondary),
                                }}
                              >
                                {goal().due_date ?? "—"}
                              </Text>
                            </View>

                            {/* Hover/focus overlay quick toggle button: zero horizontal layout shift at rest */}
                            <View
                              style={{
                                position: "absolute",
                                right: SPACE["2"],
                                top: SPACE["1.5"],
                                opacity: isHovered() ? 1 : 0,
                              }}
                            >
                              <Button
                                testID={`team-goal-toggle-${goal().id}`}
                                onPress={() =>
                                  void toggleGoalInSpace(goal().id, halted() ? "resume" : "pause").catch((err) =>
                                    showToast({ title: messageOf(err), tone: "error" }),
                                  )
                                }
                                hoverStyle={{ backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                                focusStyle={{ opacity: 1 }}
                                style={{
                                  height: 24,
                                  paddingHorizontal: SPACE["2"],
                                  borderRadius: RADIUS.md,
                                  borderWidth: 1,
                                  borderColor: themeColor("border-default", tokens().borderDefault),
                                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                                  {halted() ? tr("team.goalResume") : tr("team.goalPause")}
                                </Text>
                              </Button>
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      {/* Active Goal Detail Drawer */}
      <If when={activeGoal()}>
        {(goal) => {
          const comments = () => goalCommentsById()[goal().id] ?? [];
          const statusGroup = () =>
            isGoalHalted(goal())
              ? "paused"
              : goal().status === "achieved" || goal().status === "cancelled"
                ? goal().status
                : "running";
          const isTerminal = () => goal().status === "achieved" || goal().status === "cancelled";
          return (
            <View testID="team-goal-detail-panel" style={{ ...props.cardStyle(), gap: SPACE["2.5"] }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: SPACE["2"], flexWrap: "wrap" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1, minWidth: 160, flexWrap: "wrap" }}>
                  <Text
                    testID="team-goal-detail-header"
                    style={{ fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}
                  >
                    {`${goal().title} (${tr(`team.org.goals.group.${statusGroup()}`)})`}
                  </Text>
                  <If when={resolveGoalRoundNumber(goal()) !== null}>
                    <View
                      testID="team-goal-detail-round-badge"
                      style={{
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: 2,
                        borderRadius: RADIUS.full,
                        backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                      }}
                    >
                      <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {trVars("team.goal.detail.roundN", { n: resolveGoalRoundNumber(goal()) ?? 1 })}
                      </Text>
                    </View>
                  </If>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                  <If when={!isTerminal()}>
                    <Button
                      testID="team-goal-detail-pause-resume-btn"
                      onPress={() =>
                        void runGoalLifecycleAction({
                          mode: connectionMode(),
                          creds: credentials(),
                          goalId: goal().id,
                          action: isGoalHalted(goal()) ? "resume" : "pause",
                          refreshToken: refreshCurrentCredentials,
                        }).catch((err) =>
                          showToast({ title: messageOf(err), tone: "error" }),
                        )
                      }
                      style={{
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: SPACE["1"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {isGoalHalted(goal()) ? tr("team.goalResume") : tr("team.goalPause")}
                      </Text>
                    </Button>
                  </If>
                  <If when={goal().status === "achieved"}>
                    <Button
                      testID="team-goal-reopen-btn"
                      onPress={() =>
                        void runGoalLifecycleAction({
                          mode: connectionMode(),
                          creds: credentials(),
                          goalId: goal().id,
                          action: "reopen",
                          refreshToken: refreshCurrentCredentials,
                        }).catch((err) =>
                          showToast({ title: messageOf(err), tone: "error" }),
                        )
                      }
                      style={{
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: SPACE["1"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.goalReopen")}
                      </Text>
                    </Button>
                  </If>
                  <If when={!isTerminal()}>
                    <Button
                      testID="team-goal-cancel-btn"
                      onPress={async () => {
                        const targetGoalId = goal().id;
                        const ok = await requestConfirm({
                          testID: "confirm-dialog",
                          title: tr("team.goalCancelConfirmTitle"),
                          description: tr("team.goalCancelConfirmDesc"),
                          destructive: true,
                        });
                        if (!ok) return;
                        void runGoalLifecycleAction({
                          mode: connectionMode(),
                          creds: credentials(),
                          goalId: targetGoalId,
                          action: "cancel",
                          refreshToken: refreshCurrentCredentials,
                        }).catch((err) =>
                          showToast({ title: messageOf(err), tone: "error" }),
                        );
                      }}
                      style={{
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: SPACE["1"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("error-fg", tokens().destructive),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                        {tr("team.goalCancel")}
                      </Text>
                    </Button>
                  </If>
                  <Button
                    testID="team-goal-detail-close-btn"
                    accessibilityLabel={tr("common.cancel")}
                    onPress={() => selectedGoalDetailId.set(null)}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: RADIUS.md,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon name="x" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </Button>
                </View>
              </View>

              {/* Orange Paused / Waiting Banner + Quick Reply Box */}
              <GoalPauseHoldBanner goal={goal} inputStyle={props.inputStyle} />

              {/* D-440 Goal Detail Sections: 达成条件 / 折叠目标约定 / 现在在干什么 / 任务树 */}
              <If when={Boolean(goal().description)}>
                <Text testID="team-goal-detail-desc" style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {goal().description ?? ""}
                </Text>
              </If>

              <View
                testID="team-goal-detail-done-when"
                style={{
                  padding: SPACE["2.5"],
                  borderRadius: RADIUS.lg,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  gap: SPACE["1.5"],
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.org.goals.doneWhenTitle")}
                  </Text>
                  <Text testID="team-goal-detail-eval-badge" style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {goal().evaluated
                      ? `${goal().evaluated!.met}/${goal().evaluated!.total}`
                      : tr("team.org.goals.notEvaluated")}
                  </Text>
                </View>
                <GoalCriteriaEvidenceList goal={goal} />
                <If when={!goal().evaluated && !(goal().evaluation?.items?.length)}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {tr("team.org.goals.notEvaluatedHint")}
                  </Text>
                </If>
              </View>

              <View style={{ gap: SPACE["1.5"] }}>
                <Button
                  testID="team-goal-detail-contract-toggle"
                  onPress={() => contractExpanded.set(!contractExpanded())}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    alignSelf: "flex-start",
                    paddingHorizontal: SPACE["2"],
                    paddingVertical: SPACE["1"],
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("team.org.goals.contractTitle")}
                  </Text>
                </Button>
                <If when={contractExpanded()}>
                  <View
                    testID="team-goal-detail-contract-body"
                    style={{
                      padding: SPACE["2.5"],
                      borderRadius: RADIUS.lg,
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      gap: SPACE["1.5"],
                    }}
                  >
                    <Text testID="team-goal-detail-scope" style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {`${tr("team.org.goals.scopeLabel")}: ${goal().scope?.trim() || tr("team.org.goals.notWritten")}`}
                    </Text>
                    <Text testID="team-goal-detail-constraints" style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {`${tr("team.org.goals.constraintsLabel")}: ${goal().constraints?.trim() || tr("team.org.goals.notWritten")}`}
                    </Text>
                    <Text testID="team-goal-detail-stop-if" style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {`${tr("team.org.goals.stopIfLabel")}: ${goal().stop_if?.trim() || tr("team.org.goals.notWritten")}`}
                    </Text>
                    <GoalTokenBudgetEditor goal={goal} inputStyle={props.inputStyle} />
                  </View>
                </If>
              </View>

              <GoalRoundsList
                goal={goal}
                runs={() => goalRunsById()[goal().id] ?? []}
                issues={() => buildGoalTaskTree(goal().id).map((n) => n.issue)}
              />

              <GoalWorkRecordSection goal={goal} />

              <View
                testID="team-goal-detail-wait"
                style={{
                  padding: SPACE["2.5"],
                  borderRadius: RADIUS.lg,
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  gap: SPACE["1"],
                }}
              >
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.org.goals.nowDoingTitle")}
                </Text>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {goalDetailMetaById()[goal().id]?.waitSummary || tr("team.org.goals.waitingNextRound")}
                </Text>
              </View>

              <View testID="team-goal-detail-issues" style={{ gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {`${tr("team.nav.issues")} (${buildGoalTaskTree(goal().id).length})`}
                </Text>
                <Each of={buildGoalTaskTree(goal().id)} key={(n) => n.issue.id}>
                  {(node) => {
                    const creatorTag = () => {
                      const it = node().issue;
                      const uid = credentials()?.userId;
                      if (it.creator_type === "member" && (!uid || it.creator_id === uid)) {
                        return tr("team.org.goals.createdByMe");
                      }
                      const name = resolveActorName(
                        it.space_id || activeSpaceId(),
                        it.creator_type ?? "member",
                        it.creator_id,
                        it.assignee_name,
                      );
                      return trVars("team.org.goals.createdByActor", { name });
                    };
                    return (
                      <Button
                        testID={`team-goal-issue-row-${node().issue.id}`}
                        onPress={() => {
                          activeTeamNav.set("issues");
                          void openIssue(node().issue.id);
                        }}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{
                          paddingLeft: SPACE["2"] + node().depth * 20,
                          paddingRight: SPACE["2"],
                          paddingVertical: SPACE["1"],
                          borderRadius: RADIUS.md,
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: SPACE["2"],
                        }}
                      >
                        <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), flex: 1 }}>
                          {`${node().issue.identifier} ${node().issue.title}`}
                        </Text>
                        <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {creatorTag()}
                        </Text>
                      </Button>
                    );
                  }}
                </Each>
              </View>
              <GoalMergeRequests goalId={goal().id} requests={goalDetailMetaById()[goal().id]?.mergeRequests ?? []} />

              <GoalUsageSection goal={goal()} />

              <View style={{ gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {`${tr("team.comments")} (${comments().length})`}
                </Text>
                <Each of={comments()} key={(c) => c.id}>
                  {(c) => (
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {`${c().author_name}: ${c().content}${c().created_at ? ` (${formatTeamTimestamp(c().created_at)})` : ""}`}
                    </Text>
                  )}
                </Each>
                <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
                  <View style={{ flex: 1 }}>
                    <Input
                      autoCorrect={false}
                      testID="team-goal-comment-input"
                      value={goalCommentDraft()}
                      placeholder={tr("team.goalCommentPlaceholder")}
                      onChange={({ value }) => goalCommentDraft.set(value)}
                      style={props.inputStyle()}
                    />
                  </View>
                  <Button
                    testID="team-goal-comment-submit"
                    onPress={() => {
                      void postGoalCommentAction({
                        mode: connectionMode(),
                        creds: credentials(),
                        goalId: goal().id,
                        content: goalCommentDraft(),
                        refreshToken: refreshCurrentCredentials,
                      });
                      goalCommentDraft.set("");
                    }}
                    style={{
                      paddingHorizontal: SPACE["3"],
                      paddingVertical: SPACE["1.5"],
                      borderRadius: RADIUS.lg,
                      backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                      {tr("team.submitComment")}
                    </Text>
                  </Button>
                </View>
              </View>
            </View>
          );
        }}
      </If>
    </View>
  );
}
