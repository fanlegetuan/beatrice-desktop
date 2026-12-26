/**
 * [INPUT]:  Active `TeamProjectDetail`, project progress (`TeamProjectProgress`), activities,
 *           browsable resources (`shared`/`git`/`ssh` only — zero SVN per ADR-0039), and callbacks.
 * [OUTPUT]: `ProjectDetailOverviewTab` rendering the 4 collapsible Overview sections matching
 *           Electron 2.2.1 (`#68`: `描述` + blur save, `资源` + `+ 添加资源`, `进度`, `最近动态`).
 * [POS]:    Overview tab subcomponent of `ProjectDetailPanel` (`src/features/team/ProjectDetailOverviewTab.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Image, Scroll, signal, Text, View, untracked, type JSX } from "nsh";
import { AutosavedText } from "./AutosavedText";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { canManageSshMachine, matchResourcePrepareFailure, resourceTitle } from "./orgPagesModel";
import { activeSpace, activeSpaceId, activeTeamNav, connectionMode, credentials, openIssue, refreshCurrentCredentials } from "../../state/appStore";
import { spaceLabels, spaceMembers, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { runsByIssue, spaceEmployees, spaceIssues, spaceProjects } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamProjectResource } from "../../transport/teamP1Client";
import { patchTeamProject } from "../../transport/teamP2/employeesProjectsApi";
import type { TeamProjectActivity, TeamProjectDetail, TeamProjectProgress } from "../../transport/types";
import { describeProjectActivity } from "./issueActivityFormat";
import { formatTeamTimestamp } from "./orgPagesModel";
import { buildProjectProgressChartSvgDataUri, computeProjectEtaSummary } from "./projectPreviewHelpers";

export function ProjectDetailOverviewTab(props: {
  proj: () => TeamProjectDetail;
  prog: () => TeamProjectProgress;
  resources: () => TeamProjectResource[];
  acts: () => TeamProjectActivity[];
  onOpenFiles: (resourceId?: string) => void;
  onOpenAddResource: () => void;
  onEditResource?: (res: TeamProjectResource) => void;
  onDeleteResource?: (res: TeamProjectResource) => void;
  onDrilldownDistribution?: (filter: { assigneeKey?: string; labelId?: string }) => void;
  onOpenAllActivity: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const descOpen = signal(true);
  const resourcesOpen = signal(true);
  const progressOpen = signal(true);
  const activityOpen = signal(true);
  const distTab = signal<"assignees" | "labels">("assignees");

  const resolveAssigneeLabel = (key: string): string => {
    if (key === "none") return tr("team.proj.progress.distUnassigned");
    if (key.startsWith("employee:")) {
      const id = key.slice("employee:".length);
      return spaceEmployees().find((e) => e.id === id)?.name || id;
    }
    if (key.startsWith("member:")) {
      const id = key.slice("member:".length);
      return spaceMembers().find((m) => m.user_id === id)?.display_name || id;
    }
    return key;
  };

  const resolveLabelName = (key: string): string => {
    if (key === "none") return tr("team.proj.progress.distNoLabel");
    return spaceLabels().find((l) => l.id === key)?.name || key;
  };

  const chartUri = () =>
    buildProjectProgressChartSvgDataUri(props.prog(), props.proj().due_date, {
      isDark: activeTheme().type === "dark",
    });

  const etaSummary = () => computeProjectEtaSummary(props.prog().completion_date, props.proj().due_date);

  const distItems = () =>
    distTab() === "assignees" ? (props.prog().assignees ?? []) : (props.prog().labels ?? []);

  const hasDist = () =>
    (props.prog().assignees?.length ?? 0) > 0 || (props.prog().labels?.length ?? 0) > 0;

  const todoCount = () => Math.max(0, props.prog().total - props.prog().completed - props.prog().in_progress);

  return (
    <Scroll
      style={{ flex: 1, minHeight: 0 }}
      contentStyle={{
        paddingHorizontal: SPACE["6"],
        paddingTop: SPACE["2"],
        paddingBottom: SPACE["12"],
        gap: SPACE["5"],
      }}
    >
      {/* Section 1: `描述 v` + `供数字员工参考` */}
      <View
        style={{
          gap: SPACE["2.5"],
          paddingBottom: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderSubtle),
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Button
            testID="team-proj-sec-desc-toggle"
            onPress={() => descOpen.set(!descOpen())}
            style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.proj.detail.secDesc")}
            </Text>
            <Icon
              name={descOpen() ? "chevron-down" : "chevron-right"}
              size={12}
              color={themeColor("text-tertiary", tokens().textTertiary)}
            />
          </Button>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.proj.detail.descHint")}
          </Text>
        </View>
        <If when={descOpen()}>
          <Each of={[props.proj().id]} key={(id) => id}>{(id) => <ProjectDescription projectId={id()} text={props.proj().summary ?? ""} />}</Each>
        </If>
      </View>

      {/* Section 2: `资源 v` + `+ 添加资源` (`#68`, `#97`) */}
      <View testID={`team-project-resources-${props.proj().id}`} style={{ gap: SPACE["2.5"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
          <Button
            testID="team-proj-sec-resources-toggle"
            onPress={() => resourcesOpen.set(!resourcesOpen())}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              flex: 1,
              height: 32,
              paddingHorizontal: SPACE["2"],
              marginLeft: -SPACE["2"],
              borderRadius: RADIUS.lg,
              backgroundColor: "transparent",
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1"],
              justifyContent: "flex-start",
            }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.proj.detail.secResources")}
            </Text>
            <Icon
              name={resourcesOpen() ? "chevron-down" : "chevron-right"}
              size={12}
              color={themeColor("text-tertiary", tokens().textTertiary)}
            />
          </Button>
          <Button
            testID="team-proj-open-add-resource-btn"
            onPress={props.onOpenAddResource}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 30,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderSubtle),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="plus" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.proj.detail.addResource")}
            </Text>
          </Button>
        </View>
        <If when={resourcesOpen()}>
          <View style={{ gap: SPACE["2"] }}>
            <Each of={props.resources()} key={(r) => r.id}>
              {(res) => {
                const branchName = (): string => {
                  const raw = res().ref?.ref;
                  if (typeof raw === "string" && raw.trim()) return raw.trim();
                  return res().ref?.source === "git" || res().ref?.source === "new"
                    ? tr("team.proj.res.defaultBranch")
                    : "";
                };
                const sshSubLine = (): string => {
                  if (res().kind !== "ssh") return "";
                  const user = typeof res().ref?.user === "string" ? String(res().ref.user) : "";
                  const host = typeof res().ref?.host === "string" ? String(res().ref.host) : "";
                  const dir = typeof res().ref?.dir === "string" ? String(res().ref.dir) : "";
                  const base = host ? (user ? `${user}@${host}` : host) : "";
                  return base && dir ? `${base}:${dir}` : base || dir;
                };
                const title = () => resourceTitle(res());
                const prepareFailure = () => {
                  if (!(res().kind === "awb" && res().ref?.source === "git")) return null;
                  const pid = props.proj().id;
                  const map = runsByIssue();
                  const projectRuns = spaceIssues()
                    .filter((iss) => iss.project_id === pid)
                    .flatMap((iss) => map[iss.id] ?? []);
                  return matchResourcePrepareFailure(res(), projectRuns);
                };
                const canModify = () =>
                  res().kind !== "ssh" ||
                  canManageSshMachine(activeSpace()?.role, props.proj(), credentials()?.userId);
                return (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: SPACE["2"],
                      marginLeft: -SPACE["2"],
                    }}
                  >
                    <Button
                      testID={`team-proj-res-row-${res().id}`}
                      onPress={() => props.onOpenFiles(res().id)}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        flex: 1,
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: SPACE["1.5"],
                        borderRadius: RADIUS.lg,
                        alignItems: "flex-start",
                        gap: 3,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                        <Icon
                          name={res().kind === "ssh" ? "terminal" : res().ref?.source === "git" || res().ref?.source === "new" ? "folder-git-2" : "folder"}
                          size={14}
                          color={themeColor("text-secondary", tokens().textSecondary)}
                        />
                        <Text style={{ fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary) }}>
                          {title()}
                        </Text>
                      </View>
                      <If when={Boolean(branchName() || sshSubLine())}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: 22 }}>
                          <Icon name={res().kind === "ssh" ? "server" : "git-branch"} size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                          <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                            {sshSubLine() || branchName()}
                          </Text>
                        </View>
                      </If>
                      <If when={Boolean(prepareFailure())}>
                        <View
                          testID={`team-proj-res-fail-${res().id}`}
                          style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingLeft: 22 }}
                        >
                          <Icon name="circle-alert" size={12} color={themeColor("error-fg", tokens().destructive)} />
                          <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
                            {tr("team.proj.res.prepareFailed")}
                          </Text>
                          <If when={Boolean(props.onEditResource) && canModify()}>
                            <Button
                              testID={`team-proj-res-fail-edit-${res().id}`}
                              onPress={() => props.onEditResource?.(res())}
                              style={{ paddingHorizontal: 4, paddingVertical: 1 }}
                            >
                              <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                                {tr("team.proj.res.editShort")}
                              </Text>
                            </Button>
                          </If>
                        </View>
                      </If>
                    </Button>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 }}>
                      <If when={Boolean(props.onEditResource) && canModify()}>
                        <Button
                          testID={`team-proj-res-edit-${res().id}`}
                          accessibilityLabel={`${tr("team.proj.res.editBtn")} ${title()}`}
                          onPress={() => props.onEditResource?.(res())}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{ width: 26, height: 26, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
                        >
                          <Icon name="pencil" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
                        </Button>
                      </If>
                      <If when={Boolean(props.onDeleteResource) && canModify()}>
                        <Button
                          testID={`team-proj-res-remove-${res().id}`}
                          accessibilityLabel={`${tr("team.org.projects.delete")} ${title()}`}
                          onPress={() => props.onDeleteResource?.(res())}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{ width: 26, height: 26, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
                        >
                          <Icon name="trash-2" size={12} color={themeColor("error-fg", tokens().destructive)} />
                        </Button>
                      </If>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      {/* Section 3: `进度 v` (`0%  0 个任务中已完成 0 个` + bar + 3 status dots) */}
      <View style={{ gap: SPACE["2.5"] }}>
        <Button
          testID="team-proj-sec-progress-toggle"
          onPress={() => progressOpen.set(!progressOpen())}
          style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], alignSelf: "flex-start" }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.proj.detail.secProgress")}
          </Text>
          <Icon
            name={progressOpen() ? "chevron-down" : "chevron-right"}
            size={12}
            color={themeColor("text-tertiary", tokens().textTertiary)}
          />
        </Button>
        <If when={progressOpen()}>
          <View style={{ gap: SPACE["2"] }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2.5"] }}>
              <Text style={{ fontSize: FONT["20"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                {`${props.prog().percent}%`}
              </Text>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {trVars("team.proj.detail.progressSummary", {
                  total: String(props.prog().total),
                  done: String(props.prog().completed),
                })}
              </Text>
            </View>
            <View
              style={{
                height: 6,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("border-default", "#C7C7C3"),
                overflow: "hidden",
              }}
            >
              <If when={props.prog().percent > 0}>
                <View
                  style={{
                    width: `${props.prog().percent}%`,
                    height: 6,
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  }}
                />
              </If>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3.5"] }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: themeColor("text-primary", tokens().textPrimary) }} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {trVars("team.proj.detail.progressDone", { count: String(props.prog().completed) })}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#F59E0B" }} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {trVars("team.proj.detail.progressInProgress", { count: String(props.prog().in_progress) })}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#B5B5B0" }} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {trVars("team.proj.detail.progressTodo", { count: String(todoCount()) })}
                </Text>
              </View>
            </View>

            {/* B9: ETA + Trend Chart + Distribution */}
            <If when={Boolean(etaSummary())}>
              {() => {
                const eta = etaSummary()!;
                const deltaLabel =
                  eta.status === "late" && eta.deltaDays
                    ? trVars("team.proj.progress.etaLate", { days: String(eta.deltaDays) })
                    : eta.status === "early" && eta.deltaDays
                      ? trVars("team.proj.progress.etaEarly", { days: String(Math.abs(eta.deltaDays)) })
                      : eta.status === "on_track"
                        ? tr("team.proj.progress.etaOnTrack")
                        : "";
                return (
                  <View
                    testID="team-proj-progress-eta"
                    style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingTop: SPACE["1"] }}
                  >
                    <Icon name="calendar" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {trVars("team.proj.progress.eta", { date: eta.completionDate })}
                    </Text>
                    <If when={Boolean(deltaLabel)}>
                      <Text
                        style={{
                          fontSize: FONT["11"],
                          fontWeight: WEIGHT.medium,
                          color:
                            eta.status === "late"
                              ? themeColor("error-fg", tokens().destructive)
                              : tokens().success,
                        }}
                      >
                        {deltaLabel}
                      </Text>
                    </If>
                  </View>
                );
              }}
            </If>

            <If when={Boolean(chartUri())}>
              <View
                testID="team-proj-progress-chart-wrap"
                style={{
                  marginTop: SPACE["1"],
                  padding: SPACE["2"],
                  borderRadius: RADIUS.lg,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderSubtle),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                }}
              >
                <Image
                  testID="team-proj-progress-chart"
                  src={chartUri()!}
                  style={{ width: "100%", height: 132, objectFit: "contain" }}
                />
              </View>
            </If>

            <If when={hasDist()}>
              <View testID="team-proj-progress-distribution" style={{ gap: SPACE["2"], paddingTop: SPACE["1.5"] }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                  {(["assignees", "labels"] as const).map((tabKey) => {
                    const active = () => distTab() === tabKey;
                    return (
                      <Button
                        testID={`team-proj-dist-tab-${tabKey}`}
                        onPress={() => distTab.set(tabKey)}
                        style={{
                          height: 24,
                          paddingHorizontal: SPACE["2.5"],
                          borderRadius: RADIUS.full,
                          backgroundColor: active()
                            ? themeColor("surface-chip", tokens().surfaceChip)
                            : "transparent",
                          justifyContent: "center",
                        }}
                      >
                        <Text
                          style={{
                            fontSize: FONT["11"],
                            fontWeight: active() ? WEIGHT.semibold : WEIGHT.normal,
                            color: active()
                              ? themeColor("text-primary", tokens().textPrimary)
                              : themeColor("text-secondary", tokens().textSecondary),
                          }}
                        >
                          {tabKey === "assignees"
                            ? tr("team.proj.progress.distAssignees")
                            : tr("team.proj.progress.distLabels")}
                        </Text>
                      </Button>
                    );
                  })}
                </View>
                <View style={{ gap: SPACE["1.5"] }}>
                  <Each of={distItems()} key={(item) => `${distTab()}:${item.key}`}>
                    {(item) => {
                      const pct = () =>
                        item().count > 0 ? Math.min(100, Math.round((item().completed / item().count) * 100)) : 0;
                      const label = () =>
                        distTab() === "assignees"
                          ? resolveAssigneeLabel(item().key)
                          : resolveLabelName(item().key);
                      return (
                        <Button
                          testID={`team-proj-dist-row-${distTab()}-${item().key}`}
                          onPress={() =>
                            props.onDrilldownDistribution?.(
                              distTab() === "assignees"
                                ? { assigneeKey: item().key }
                                : { labelId: item().key },
                            )
                          }
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{
                            paddingHorizontal: SPACE["2"],
                            paddingVertical: SPACE["1.5"],
                            marginLeft: -SPACE["2"],
                            borderRadius: RADIUS.md,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE["2.5"],
                          }}
                        >
                          <Text
                            style={{
                              width: 112,
                              fontSize: FONT.xs,
                              color: themeColor("text-primary", tokens().textPrimary),
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                          >
                            {label()}
                          </Text>
                          <View
                            style={{
                              flex: 1,
                              height: 6,
                              borderRadius: RADIUS.full,
                              backgroundColor: themeColor("border-default", tokens().borderSubtle),
                              overflow: "hidden",
                            }}
                          >
                            <If when={pct() > 0}>
                              <View
                                style={{
                                  width: `${pct()}%`,
                                  height: 6,
                                  borderRadius: RADIUS.full,
                                  backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                                }}
                              />
                            </If>
                          </View>
                          <Text style={{ width: 42, textAlign: "right", fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                            {`${item().completed}/${item().count}`}
                          </Text>
                        </Button>
                      );
                    }}
                  </Each>
                </View>
              </View>
            </If>
          </View>
        </If>
      </View>

      {/* Section 4: `最近动态 v` + `查看全部动态` */}
      <View style={{ gap: SPACE["2.5"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Button
            testID="team-proj-sec-activity-toggle"
            onPress={() => activityOpen.set(!activityOpen())}
            style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.proj.detail.secRecentActivity")}
            </Text>
            <Icon
              name={activityOpen() ? "chevron-down" : "chevron-right"}
              size={12}
              color={themeColor("text-tertiary", tokens().textTertiary)}
            />
          </Button>
          <Button onPress={props.onOpenAllActivity} hoverStyle={{ opacity: 0.78 }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.proj.detail.viewAllActivity")}
            </Text>
          </Button>
        </View>
        <If when={activityOpen()}>
          <If
            when={props.acts().length > 0}
            else={
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.proj.detail.noActivity")}
              </Text>
            }
          >
            <View style={{ gap: SPACE["1"] }}>
              <Each of={props.acts().slice(0, 5)} key={(a) => a.id}>
                {(act) => {
                  const issueId = () => act().issue?.id ?? "";
                  return (
                    <Button
                      testID={`team-proj-activity-row-${act().id}`}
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
                        gap: SPACE["2"],
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: SPACE["1.5"],
                        marginLeft: -SPACE["2"],
                        borderRadius: RADIUS.md,
                      }}
                    >
                      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], minWidth: 0 }}>
                        <If when={Boolean(act().issue?.identifier)}>
                          <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                            {act().issue?.identifier ?? ""}
                          </Text>
                        </If>
                        <Text
                          style={{
                            flex: 1,
                            fontSize: FONT.xs,
                            color: themeColor("text-secondary", tokens().textSecondary),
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
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                        {formatTeamTimestamp(act().created_at)}
                      </Text>
                    </Button>
                  );
                }}
              </Each>
            </View>
          </If>
        </If>
      </View>
    </Scroll>
  );
}

function ProjectDescription(props: { projectId: string; text: string }): JSX.Element {
  const id = untracked(() => props.projectId);
  return (
    <AutosavedText
      testID="team-proj-desc-editor"
      value={props.text}
      placeholder={tr("team.proj.detail.descPlaceholder")}
      minHeight={36}
      save={async (summary) => {
        const creds = credentials();
        if (connectionMode() === "real" && creds) await patchTeamProject(creds, id, { description: summary }, refreshCurrentCredentials);
        spaceProjects.update((all) => all.map((project) => (project.id === id ? { ...project, summary } : project)));
        return null;
      }}
    />
  );
}
