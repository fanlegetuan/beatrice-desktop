/**
 * [INPUT]:  Project activity entries (`TeamProjectActivity[]`).
 * [OUTPUT]: `ProjectDetailActivityTab` matching Electron 2.2.1 (`#92`: centered 64px circle empty
 *           state `暂无活动` or chronological activity feed).
 * [POS]:    Activity tab subcomponent of `ProjectDetailPanel` (`src/features/team/ProjectDetailActivityTab.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { activeSpaceId, activeTeamNav, connectionMode, credentials, openIssue, refreshCurrentCredentials } from "../../state/appStore";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { spaceProjects } from "../../state/teamStore";
import { loadMoreProjectActivityAction, projectActivityCursorById } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamProjectActivity } from "../../transport/types";
import { describeProjectActivity } from "./issueActivityFormat";
import { formatTeamTimestamp } from "./orgPagesModel";

export function ProjectDetailActivityTab(props: {
  projectId?: () => string;
  acts: () => TeamProjectActivity[];
}) {
  const tokens = () => activeTheme().tokens;
  const loadingMore = signal(false);
  const hasMore = () => {
    const pid = props.projectId?.() ?? "";
    return Boolean(pid && projectActivityCursorById()[pid]);
  };

  async function handleLoadMore(): Promise<void> {
    const pid = props.projectId?.() ?? "";
    if (!pid || loadingMore()) return;
    loadingMore.set(true);
    try {
      await loadMoreProjectActivityAction(connectionMode(), credentials(), pid, refreshCurrentCredentials);
    } finally {
      loadingMore.set(false);
    }
  }

  return (
    <View testID="team-project-detail-activity" style={{ flex: 1, minHeight: 0 }}>
      <If
        when={props.acts().length > 0}
        else={
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE["3"], paddingBottom: SPACE["12"] }}>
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
              <Icon name="list-todo" size={24} color={themeColor("text-secondary", tokens().textSecondary)} />
            </View>
            <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.proj.detail.noActivity")}
            </Text>
          </View>
        }
      >
        <Scroll
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{ paddingHorizontal: SPACE["6"], paddingVertical: SPACE["4"], gap: SPACE["1.5"] }}
        >
          <Each of={props.acts()} key={(a) => a.id}>
            {(act) => {
              const issueId = () => act().issue?.id ?? "";
              return (
                <Button
                  testID={`team-proj-activity-tab-row-${act().id}`}
                  disabled={!issueId()}
                  onPress={() => {
                    const targetId = issueId();
                    if (!targetId) return;
                    activeTeamNav.set("issues");
                    void openIssue(targetId);
                  }}
                  hoverStyle={issueId() ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) } : undefined}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: SPACE["3"],
                    paddingHorizontal: SPACE["2"],
                    paddingVertical: SPACE["2"],
                    borderRadius: RADIUS.md,
                    borderBottomWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderSubtle),
                  }}
                >
                  <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["2"], minWidth: 0 }}>
                    <If when={Boolean(act().issue?.identifier)}>
                      <View
                        style={{
                          paddingHorizontal: SPACE["1.5"],
                          paddingVertical: 1,
                          borderRadius: RADIUS.sm,
                          backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                        }}
                      >
                        <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                          {act().issue?.identifier ?? ""}
                        </Text>
                      </View>
                    </If>
                    <Text
                      style={{
                        flex: 1,
                        fontSize: FONT["13"],
                        color: themeColor("text-primary", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {describeProjectActivity(act(), {
                        spaceId: activeSpaceId(),
                        statuses: spaceStatuses(),
                        projects: spaceProjects(),
                        currentUserId: credentials()?.userId,
                        currentDisplayName: credentials()?.displayName,
                      })}
                    </Text>
                  </View>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                    {formatTeamTimestamp(act().created_at)}
                  </Text>
                </Button>
              );
            }}
          </Each>
          <If when={hasMore()}>
            <View style={{ alignItems: "center", paddingTop: SPACE["2"] }}>
              <Button
                testID="team-proj-activity-load-more"
                disabled={loadingMore()}
                onPress={() => void handleLoadMore()}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 30,
                  paddingHorizontal: SPACE["3.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.proj.activity.loadMore")}
                </Text>
              </Button>
            </View>
          </If>
        </Scroll>
      </If>
    </View>
  );
}
