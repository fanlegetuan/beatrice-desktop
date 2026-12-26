/**
 * [INPUT]:  `goal: () => TeamGoalItem` containing `ledger` (`milestones`, `attempts`, `facts`).
 * [OUTPUT]: Collapsible Goal "Work record" section rendering milestone tree, expandable attempts, and facts.
 * [POS]:    `src/features/team/GoalWorkRecordSection.tsx`, mounted inside `TeamGoalsView.tsx`.
 *           Upstream: `WorkRecord` in `pages/GoalDetailPage.tsx`.
 */
import { Text, View, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamGoalItem, TeamGoalLedgerEntry } from "../../transport/types";
import { buildMilestoneTree, type MilestoneTreeNode } from "./goalWorkModel";

const KNOWN_MILESTONE_STATUSES = new Set(["pending", "in_progress", "done", "blocked"]);
const KNOWN_ATTEMPT_STATUSES = new Set(["worked", "failed", "inconclusive"]);

function flattenMilestones(nodes: readonly MilestoneTreeNode[], depth = 0): Array<{ entry: TeamGoalLedgerEntry; depth: number }> {
  const out: Array<{ entry: TeamGoalLedgerEntry; depth: number }> = [];
  for (const node of nodes) {
    out.push({ entry: node.entry, depth });
    if (node.children.length > 0) {
      out.push(...flattenMilestones(node.children, depth + 1));
    }
  }
  return out;
}

export function GoalWorkRecordSection(props: { goal: () => TeamGoalItem }) {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);
  const expandedAttemptIds = signal<Record<string, boolean>>({});

  const ledger = () => props.goal().ledger ?? { milestones: [], attempts: [], facts: [] };
  const milestones = () => ledger().milestones;
  const attempts = () => ledger().attempts;
  const facts = () => ledger().facts;
  const totalCount = () => milestones().length + attempts().length + facts().length;
  const milestoneRows = () => flattenMilestones(buildMilestoneTree(milestones()));

  const summaryText = () =>
    [
      milestones().length > 0 ? `${tr("team.goal.work.milestones")} ${milestones().length}` : "",
      attempts().length > 0 ? `${tr("team.goal.work.attempts")} ${attempts().length}` : "",
      facts().length > 0 ? `${tr("team.goal.work.facts")} ${facts().length}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

  const milestoneStatusLabel = (status: string): string =>
    KNOWN_MILESTONE_STATUSES.has(status) ? tr(`team.goal.milestone.${status}`) : status;
  const attemptStatusLabel = (status: string): string =>
    KNOWN_ATTEMPT_STATUSES.has(status) ? tr(`team.goal.attempt.${status}`) : status;

  return (
    <If when={totalCount() > 0}>
      <View testID="team-goal-work-record" style={{ gap: SPACE["2"] }}>
        <Button
          testID="team-goal-work-record-toggle"
          onPress={() => open.set(!open())}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
            paddingVertical: 4,
            alignSelf: "flex-start",
          }}
        >
          <Icon
            name={open() ? "chevron-down" : "chevron-right"}
            size={14}
            color={themeColor("text-tertiary", tokens().textTertiary)}
          />
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.goal.work.title")}
          </Text>
          <View
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: 1,
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            }}
          >
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {String(totalCount())}
            </Text>
          </View>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {summaryText()}
          </Text>
        </Button>

        <If when={open()}>
          <View style={{ paddingLeft: SPACE["5"], gap: SPACE["3"] }}>
            {/* Milestones tree */}
            <If when={milestoneRows().length > 0}>
              <View style={{ gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.goal.work.milestones")}
                </Text>
                <View
                  style={{
                    borderRadius: RADIUS.lg,
                    borderWidth: 1,
                    borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
                    backgroundColor: themeColor("settings-theme-card-bg", tokens().surfaceElevated),
                    overflow: "hidden",
                  }}
                >
                  <Each of={milestoneRows()} key={(row) => row.entry.id}>
                    {(row, idx) => (
                      <View
                        testID={`team-goal-milestone-${row().entry.id}`}
                        style={{
                          paddingLeft: SPACE["3"] + row().depth * 18,
                          paddingRight: SPACE["3"],
                          paddingVertical: SPACE["1.5"],
                          borderBottomWidth: idx() === milestoneRows().length - 1 ? 0 : 1,
                          borderColor: themeColor("border-default", tokens().borderSubtle),
                          gap: 3,
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 1,
                              borderRadius: RADIUS.full,
                              backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                            }}
                          >
                            <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {milestoneStatusLabel(row().entry.status)}
                            </Text>
                          </View>
                          <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                            {row().entry.title}
                          </Text>
                        </View>
                        <If when={Boolean(row().entry.detail.trim())}>
                          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), paddingLeft: 6 }}>
                            {row().entry.detail}
                          </Text>
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            </If>

            {/* Attempts */}
            <If when={attempts().length > 0}>
              <View style={{ gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.goal.work.attempts")}
                </Text>
                <View
                  style={{
                    borderRadius: RADIUS.lg,
                    borderWidth: 1,
                    borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
                    backgroundColor: themeColor("settings-theme-card-bg", tokens().surfaceElevated),
                    overflow: "hidden",
                  }}
                >
                  <Each of={attempts()} key={(entry) => entry.id}>
                    {(entry, idx) => {
                      const hasDetail = () => Boolean(entry().detail.trim());
                      const isOpen = () => Boolean(expandedAttemptIds()[entry().id]);
                      return (
                        <View
                          testID={`team-goal-attempt-${entry().id}`}
                          style={{
                            borderBottomWidth: idx() === attempts().length - 1 ? 0 : 1,
                            borderColor: themeColor("border-default", tokens().borderSubtle),
                          }}
                        >
                          <Button
                            testID={`team-goal-attempt-toggle-${entry().id}`}
                            disabled={!hasDetail()}
                            onPress={() => {
                              if (!hasDetail()) return;
                              expandedAttemptIds.update((prev) => ({ ...prev, [entry().id]: !prev[entry().id] }));
                            }}
                            hoverStyle={hasDetail() ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) } : undefined}
                            style={{
                              paddingHorizontal: SPACE["3"],
                              paddingVertical: SPACE["2"],
                              flexDirection: "row",
                              alignItems: "center",
                              gap: SPACE["2"],
                            }}
                          >
                            <View
                              style={{
                                paddingHorizontal: 6,
                                paddingVertical: 1,
                                borderRadius: RADIUS.full,
                                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                              }}
                            >
                              <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                                {attemptStatusLabel(entry().status)}
                              </Text>
                            </View>
                            <Text style={{ flex: 1, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                              {entry().title}
                            </Text>
                            <If when={hasDetail()}>
                              <Icon
                                name={isOpen() ? "chevron-down" : "chevron-right"}
                                size={13}
                                color={themeColor("text-tertiary", tokens().textTertiary)}
                              />
                            </If>
                          </Button>
                          <If when={isOpen() && hasDetail()}>
                            <Text
                              style={{
                                fontSize: FONT.xs,
                                lineHeight: 18,
                                color: themeColor("text-secondary", tokens().textSecondary),
                                paddingHorizontal: SPACE["3"],
                                paddingBottom: SPACE["2"],
                              }}
                            >
                              {entry().detail}
                            </Text>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </View>
            </If>

            {/* Facts */}
            <If when={facts().length > 0}>
              <View style={{ gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.goal.work.facts")}
                </Text>
                <View
                  style={{
                    borderRadius: RADIUS.lg,
                    borderWidth: 1,
                    borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
                    backgroundColor: themeColor("settings-theme-card-bg", tokens().surfaceElevated),
                    overflow: "hidden",
                  }}
                >
                  <Each of={facts()} key={(entry) => entry.id}>
                    {(entry, idx) => (
                      <View
                        testID={`team-goal-fact-${entry().id}`}
                        style={{
                          paddingHorizontal: SPACE["3"],
                          paddingVertical: SPACE["2"],
                          borderBottomWidth: idx() === facts().length - 1 ? 0 : 1,
                          borderColor: themeColor("border-default", tokens().borderSubtle),
                          gap: 3,
                        }}
                      >
                        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                          {entry().title}
                        </Text>
                        <If when={Boolean(entry().detail.trim())}>
                          <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                            {entry().detail}
                          </Text>
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            </If>
          </View>
        </If>
      </View>
    </If>
  );
}
