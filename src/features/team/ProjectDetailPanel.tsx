/**
 * [INPUT]:  Active `TeamProjectDetail`, project progress/activity/members/resources/issues stores,
 *           and project mutation actions (`patchTeamProject`, `archiveTeamProject`, `deleteTeamProject`).
 * [OUTPUT]: Independent full-page `ProjectDetailPanel` shell matching Electron 2.2.1 (`#68`, `#91–#97`),
 *           delegating tabs & overlays to `ProjectDetailOverviewTab`, `ProjectDetailKanbanTab`,
 *           `ProjectDetailActivityTab`, `ProjectPropertiesDrawer`, `ProjectFilesPage`, and
 *           `ProjectResourceDialog` (strictly zero SVN per ADR-0039).
 * [POS]:    Team Project Detail full-page shell (`src/features/team/ProjectDetailPanel.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, effect, platform, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { AppPopover, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { reportSilentError } from "../../utils/diagnostics";
import {
  connectionMode,
  credentials,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { projectResourcesByProject, removeProjectResourceAction } from "../../state/teamP1Store";
import { manageGoalAndProjectP2Action, projectSubscribedById } from "../../state/teamP2Store";
import { teamDetailAsideOpen } from "../../state/teamChatWindowStore";
import {
  pinnedTeamItems,
  spaceIssues,
  spaceProjects,
  togglePinTeamItem,
} from "../../state/teamStore";
import {
  openProjectDetailAction,
  projectActivityById,
  projectMembersById,
  projectProgressById,
  selectedProjectDetailId,
} from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import { fetchSpaceProjects } from "../../transport/teamClient";
import type { TeamProjectResource } from "../../transport/teamP1Client";
import {
  archiveTeamProject,
  deleteTeamProject,
  patchTeamProject,
} from "../../transport/teamP2/employeesProjectsApi";
import type { TeamProjectDetail } from "../../transport/types";
import { isBrowsableProjectResource } from "./orgPagesModel";
import { ProjectDetailActivityTab } from "./ProjectDetailActivityTab";
import { ProjectDetailKanbanTab } from "./ProjectDetailKanbanTab";
import { ProjectDetailOverviewTab } from "./ProjectDetailOverviewTab";
import { ProjectFilesPage, projectFilesPageOpen, requestedProjectFileResourceId } from "./ProjectFilesPage";

export const requestedFixProjectRepoId = signal<string | null>(null);
import { ProjectIconPicker } from "./ProjectIcon";
import { ProjectPropertiesDrawer } from "./ProjectPropertiesDrawer";
import { ProjectResourceDialog } from "./ProjectResourceDialog";
import { matchesText } from "../../utils/pinyin";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";

type ProjectDetailSubTab = "overview" | "issues" | "activity";

export function ProjectDetailPanel(props: {
  proj: () => TeamProjectDetail;
  cardStyle: () => Record<string, unknown>;
  inputStyle: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const currentSpaceId = resolveActiveSpaceId;

  const subTab = signal<ProjectDetailSubTab>("overview");
  const propsDrawerOpen = signal(false);
  let lastAsideToggle = teamDetailAsideOpen();
  effect(() => {
    const cur = teamDetailAsideOpen();
    if (cur === lastAsideToggle) return;
    lastAsideToggle = cur;
    propsDrawerOpen.set(!propsDrawerOpen());
  });
  const moreMenuOpen = signal(false);
  const resourceDialogOpen = signal(false);
  const editingResource = signal<TeamProjectResource | null>(null);
  effect(() => {
    const fixProjId = requestedFixProjectRepoId();
    const cur = props.proj();
    if (!fixProjId || fixProjId !== cur.id) return;
    const resources = projectResourcesByProject()[cur.id] ?? [];
    const gitRes = resources.find((r) => r.kind === "awb" && r.ref?.source === "git");
    if (!gitRes) return;
    requestedFixProjectRepoId.set(null);
    subTab.set("overview");
    editingResource.set(gitRes);
    resourceDialogOpen.set(true);
  });
  const switcherOpen = signal(false);
  const switcherSearch = signal("");
  const archivedProjectsList = signal<TeamProjectDetail[]>([]);
  const archivedLoadedForSpace = signal("");
  const kanbanDrilldown = signal<{ assigneeKey?: string; labelId?: string } | null>(null);
  const subPending = signal(false);
  const renamingTitle = signal(false);
  const renameTitleDraft = signal(props.proj().name);

  const activeSwitcherProjects = () => {
    const q = switcherSearch().trim().toLowerCase();
    return spaceProjects().filter((p) => !p.archived_at && (!q || matchesText(p.name, q)));
  };
  const archivedSwitcherProjects = () => {
    const q = switcherSearch().trim().toLowerCase();
    const activeIds = new Set(spaceProjects().filter((p) => !p.archived_at).map((p) => p.id));
    const merged = [
      ...spaceProjects().filter((p) => Boolean(p.archived_at)),
      ...archivedProjectsList().filter((p) => !activeIds.has(p.id)),
    ];
    const seen = new Set<string>();
    return merged.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return !q || matchesText(p.name, q);
    });
  };

  function handleOpenSwitcher(open: boolean): void {
    switcherOpen.set(open);
    if (!open) {
      switcherSearch.set("");
      return;
    }
    const sp = currentSpaceId();
    if (connectionMode() === "real" && credentials() && sp && archivedLoadedForSpace() !== sp) {
      archivedLoadedForSpace.set(sp);
      void fetchSpaceProjects(credentials()!, sp, refreshCurrentCredentials, true)
        .then((list) => {
          if (currentSpaceId() === sp) archivedProjectsList.set(list);
        })
        .catch((err) => reportSilentError("team.project.loadArchived", err));
    }
  }

  function handleSwitchProject(target: TeamProjectDetail): void {
    switcherOpen.set(false);
    switcherSearch.set("");
    kanbanDrilldown.set(null);
    if (target.id === props.proj().id) return;
    if (!spaceProjects().some((p) => p.id === target.id)) {
      spaceProjects.update((cur) => [...cur, target]);
    }
    void openProjectDetailAction(
      connectionMode(),
      credentials(),
      target.id,
      refreshCurrentCredentials,
      { forceOpen: true },
    );
  }

  async function handleDeleteResource(res: TeamProjectResource): Promise<void> {
    const isShared = res.kind === "awb" && res.ref?.source === "shared";
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("team.proj.res.deleteConfirmTitle", { name: res.label || res.id }),
      description: isShared
        ? tr("team.proj.res.deleteSharedWarn")
        : tr("team.proj.res.deleteConfirmDesc"),
      confirmLabel: tr("team.org.projects.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await removeProjectResourceAction(
        connectionMode(),
        credentials(),
        props.proj().id,
        res.id,
        refreshCurrentCredentials,
      );
      showToast({ title: tr("team.org.projects.delete"), tone: "info" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  let lastLoadedSubProjId = "";
  effect(() => {
    const pid = props.proj().id;
    if (!pid || pid === lastLoadedSubProjId) return;
    lastLoadedSubProjId = pid;
    if (projectSubscribedById()[pid] !== undefined) return;
    void manageGoalAndProjectP2Action(
      connectionMode(),
      credentials(),
      { kind: "project-subscription-get", projectId: pid },
      refreshCurrentCredentials,
    ).catch((err) => reportSilentError("team.project.loadSubscription", err));
  });

  const isSubscribed = () => projectSubscribedById()[props.proj().id] ?? false;

  async function handleToggleProjectSubscription(): Promise<void> {
    if (subPending()) return;
    const pid = props.proj().id;
    const prev = isSubscribed();
    const next = !prev;
    projectSubscribedById.set({ ...projectSubscribedById(), [pid]: next });
    subPending.set(true);
    try {
      await manageGoalAndProjectP2Action(
        connectionMode(),
        credentials(),
        { kind: "project-subscription-set", projectId: pid, subscribed: next },
        refreshCurrentCredentials,
      );
    } catch (err) {
      projectSubscribedById.set({ ...projectSubscribedById(), [pid]: prev });
      showToast({
        title: err instanceof Error ? err.message : tr("team.detail.subscribeFailed"),
        tone: "error",
      });
    } finally {
      subPending.set(false);
    }
  }

  const prog = () => {
    const stored = projectProgressById()[props.proj().id];
    if (stored) return stored;
    const list = spaceIssues().filter((it) => it.project_id === props.proj().id);
    const done = list.filter((it) => it.status_category === "done" || it.status_key === "done").length;
    const inProg = list.filter(
      (it) => it.status_category === "started" || it.status_key === "in_progress" || it.status_key === "in_review",
    ).length;
    const total = list.length;
    return {
      total,
      completed: done,
      in_progress: inProg,
      percent: total > 0 ? Math.round((done / total) * 100) : 0,
    };
  };
  const acts = () => projectActivityById()[props.proj().id] ?? [];
  const members = () => projectMembersById()[props.proj().id] ?? [];
  const resources = () =>
    (projectResourcesByProject()[props.proj().id] ?? []).filter((r) => isBrowsableProjectResource(r));
  const projectIssues = () => spaceIssues().filter((it) => it.project_id === props.proj().id);
  const isPinned = () => pinnedTeamItems().some((p) => p.id === props.proj().id);

  async function commitRename(): Promise<void> {
    const p = props.proj();
    const next = renameTitleDraft().trim();
    renamingTitle.set(false);
    if (!next || next === p.name) return;
    spaceProjects.update((cur) => cur.map((x) => (x.id === p.id ? { ...x, name: next } : x)));
    if (connectionMode() === "real" && credentials()) {
      try {
        await patchTeamProject(credentials()!, p.id, { title: next }, refreshCurrentCredentials);
      } catch (err) {
        showToast({ title: messageOf(err), tone: "error" });
      }
    }
  }

  async function chooseIcon(icon: string): Promise<void> {
    const { id, icon: before } = props.proj();
    const show = (sign?: string) => spaceProjects.update((all) => all.map((project) => (project.id === id ? { ...project, icon: sign } : project)));
    show(icon);
    if (connectionMode() !== "real" || !credentials()) return;
    try {
      await patchTeamProject(credentials()!, id, { icon }, refreshCurrentCredentials);
    } catch (err) {
      show(before);
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handlePinToggle(): Promise<void> {
    const p = props.proj();
    moreMenuOpen.set(false);
    await togglePinTeamItem(
      { id: p.id, identifier: p.name, title: p.name, item_type: "project" },
      {
        mode: connectionMode(),
        creds: credentials(),
        spaceId: currentSpaceId(),
        refreshToken: refreshCurrentCredentials,
      },
    );
  }

  async function handleArchive(): Promise<void> {
    const p = props.proj();
    moreMenuOpen.set(false);
    const archived = !p.archived_at;
    spaceProjects.update((cur) =>
      cur.map((x) => (x.id === p.id ? { ...x, archived_at: archived ? new Date().toISOString() : null } : x)),
    );
    if (connectionMode() === "real" && credentials()) {
      try {
        await archiveTeamProject(credentials()!, p.id, archived, refreshCurrentCredentials);
      } catch (err) {
        showToast({ title: messageOf(err), tone: "error" });
      }
    }
  }

  async function handleDelete(): Promise<void> {
    const p = props.proj();
    moreMenuOpen.set(false);
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("team.org.projects.delete"),
      description: tr("team.org.projects.deleteConfirm"),
      confirmLabel: tr("team.org.projects.delete"),
      destructive: true,
    });
    if (!ok) return;
    spaceProjects.update((cur) => cur.filter((x) => x.id !== p.id));
    selectedProjectDetailId.set(null);
    projectFilesPageOpen.set(false);
    if (connectionMode() === "real" && credentials()) {
      try {
        await deleteTeamProject(credentials()!, p.id, refreshCurrentCredentials);
      } catch (err) {
        showToast({ title: messageOf(err), tone: "error" });
      }
    }
  }

  return (
    <If
      when={projectFilesPageOpen()}
      else={
        <View
          testID="team-project-detail-panel"
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            backgroundColor:
              wallpaperMode() !== "off"
                ? "transparent"
                : themeColor("content-area", tokens().surface),
          }}
        >
          {/* Top 46px Breadcrumb + Action Bar (`项目 > 示例监控平台` | `文件` `pin` `bell-off` `⋮` `属性`, `#68/#91/#92/#93/#96`) */}
          <View
            desktop={WINDOW_DRAG_DESKTOP}
            style={{
              height: TITLE_BAR_HEIGHT,
              paddingLeft: SPACE["5"],
              paddingRight: platform.os === "macos" ? SPACE["4"] : 124,
              borderBottomWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["2"],
              flexShrink: 0,
              zIndex: 40,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1, minWidth: 0 }}>
              <Button
                testID="team-project-detail-close"
                desktop={WINDOW_NO_DRAG_DESKTOP}
                onPress={() => {
                  projectFilesPageOpen.set(false);
                  selectedProjectDetailId.set(null);
                }}
                hoverStyle={{ opacity: 0.78 }}
                style={{ paddingVertical: 2 }}
              >
                <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.nav.projects")}
                </Text>
              </Button>
              <Icon name="chevron-right" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
              <Text
                style={{
                  fontSize: FONT.sm,
                  fontWeight: WEIGHT.semibold,
                  color: themeColor("text-primary", tokens().textPrimary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {props.proj().name}
              </Text>
            </View>

            <View
              desktop={WINDOW_NO_DRAG_DESKTOP}
              style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flexShrink: 0 }}
            >
              <Button
                testID="team-proj-files-btn"
                onPress={() => projectFilesPageOpen.set(true)}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 30,
                  paddingHorizontal: SPACE["3"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Icon name="folder" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.proj.detail.filesBtn")}
                </Text>
              </Button>

              <Button
                testID="team-proj-pin-btn"
                accessibilityLabel={isPinned() ? tr("team.proj.detail.menuUnpin") : tr("team.proj.detail.menuPin")}
                onPress={() => void handlePinToggle()}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{ width: 30, height: 30, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
              >
                <Icon
                  name="pin"
                  size={14}
                  color={
                    isPinned()
                      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                      : themeColor("text-secondary", tokens().textSecondary)
                  }
                />
              </Button>

              <Button
                testID="team-proj-mute-btn"
                disabled={subPending()}
                accessibilityLabel={isSubscribed() ? tr("team.proj.unsubscribe") : tr("team.proj.subscribe")}
                onPress={() => void handleToggleProjectSubscription()}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{ width: 30, height: 30, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
              >
                <Icon
                  name={isSubscribed() ? "bell" : "bell-off"}
                  size={14}
                  color={
                    isSubscribed()
                      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                      : themeColor("text-secondary", tokens().textSecondary)
                  }
                />
              </Button>

              <AppPopover
                open={moreMenuOpen()}
                onOpenChange={({ open }) => moreMenuOpen.set(open)}
                placement="bottom"
                align="end"
                popupStyle={{ width: 164, padding: SPACE["1.5"] }}
                trigger={
                  <Button
                    testID="team-proj-more-btn"
                    accessibilityLabel={tr("team.detail.more")}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: RADIUS.md,
                      backgroundColor: moreMenuOpen() ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon name="more-vertical" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                  </Button>
                }
              >
                <View testID="team-proj-more-menu" style={{ gap: 2 }}>
                  <Button
                    testID="team-proj-menu-rename"
                    onPress={() => {
                      moreMenuOpen.set(false);
                      renameTitleDraft.set(props.proj().name);
                      renamingTitle.set(true);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 32, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.proj.detail.menuRename")}
                    </Text>
                  </Button>
                  <Button
                    testID="team-proj-menu-pin"
                    onPress={() => void handlePinToggle()}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 32, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {isPinned() ? tr("team.proj.detail.menuUnpin") : tr("team.proj.detail.menuPin")}
                    </Text>
                  </Button>
                  <Button
                    testID="team-proj-menu-archive"
                    onPress={() => void handleArchive()}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 32, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.proj.detail.menuArchive")}
                    </Text>
                  </Button>
                  <View style={{ height: 1, marginVertical: 2, backgroundColor: themeColor("border-default", tokens().borderSubtle) }} />
                  <Button
                    testID="team-proj-menu-delete"
                    onPress={() => void handleDelete()}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 32, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.proj.detail.menuDelete")}
                    </Text>
                  </Button>
                </View>
              </AppPopover>

              <Button
                testID="team-proj-properties-btn"
                onPress={() => propsDrawerOpen.set(!propsDrawerOpen())}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 30,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.md,
                  borderWidth: propsDrawerOpen() ? 1 : 0,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: propsDrawerOpen()
                    ? themeColor("surface-hover", tokens().surfaceHover)
                    : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Icon name="panel-right" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.proj.detail.propsBtn")}
                </Text>
              </Button>
            </View>
          </View>

          {/* Content Container BELOW Header (so `#93` Right Drawer Scrim ONLY dims main body) */}
          <View style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative" }}>
            <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
              {/* Project Title + Inline Sub-Tabs Row (`[folder] 示例监控平台 v   概览   任务 0   活动`) */}
              <View
                style={{
                  paddingHorizontal: SPACE["6"],
                  paddingTop: SPACE["5"],
                  paddingBottom: subTab() === "overview" ? SPACE["3"] : SPACE["2"],
                  gap: SPACE["3"],
                  flexShrink: 0,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["5"] }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], maxWidth: 200 }}>
                    <ProjectIconPicker testID="team-proj-icon" value={props.proj().icon} size={20} onChange={(sign) => void chooseIcon(sign)} />
                    <If
                      when={renamingTitle()}
                      else={
                        <AppPopover
                          open={switcherOpen()}
                          onOpenChange={({ open }) => handleOpenSwitcher(open)}
                          placement="bottom"
                          align="start"
                          popupStyle={{ width: 264, padding: SPACE["2"] }}
                          trigger={
                            <Button
                              testID="team-proj-switcher-trigger"
                              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: SPACE["1.5"],
                                paddingHorizontal: SPACE["1.5"],
                                paddingVertical: 2,
                                borderRadius: RADIUS.md,
                                maxWidth: 200,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: FONT["20"],
                                  fontWeight: WEIGHT.semibold,
                                  color: themeColor("text-primary", tokens().textPrimary),
                                  numberOfLines: 1,
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {props.proj().name}
                              </Text>
                              <Icon name="chevron-down" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                            </Button>
                          }
                        >
                          <View testID="team-proj-switcher-popover" style={{ gap: SPACE["2"] }}>
                            <Input
                              autoCorrect={false}
                              testID="team-proj-switcher-search"
                              value={switcherSearch()}
                              placeholder={tr("team.proj.switcher.search")}
                              onChange={({ value }) => switcherSearch.set(value)}
                              style={{
                                height: 30,
                                paddingHorizontal: SPACE["2.5"],
                                borderRadius: RADIUS.md,
                                borderWidth: 1,
                                borderColor: themeColor("border-default", tokens().borderDefault),
                                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                                fontSize: FONT.xs,
                                color: themeColor("text-primary", tokens().textPrimary),
                              }}
                            />
                            <Scroll style={{ maxHeight: 280 }} contentStyle={{ gap: 2 }}>
                              <If when={activeSwitcherProjects().length > 0}>
                                <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-tertiary", tokens().textTertiary), paddingHorizontal: SPACE["2"], paddingVertical: 2 }}>
                                  {tr("team.proj.switcher.active")}
                                </Text>
                                <Each of={activeSwitcherProjects()} key={(p) => p.id}>
                                  {(p) => (
                                    <Button
                                      testID={`team-proj-switch-item-${p().id}`}
                                      onPress={() => handleSwitchProject(p())}
                                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                                      style={{
                                        height: 30,
                                        paddingHorizontal: SPACE["2"],
                                        borderRadius: RADIUS.md,
                                        flexDirection: "row",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: SPACE["2"],
                                      }}
                                    >
                                      <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                        {p().name}
                                      </Text>
                                      <If when={p().id === props.proj().id}>
                                        <Icon name="check" size={13} color={themeColor("accent-cta-bg-pure", tokens().accentBg)} />
                                      </If>
                                    </Button>
                                  )}
                                </Each>
                              </If>
                              <If when={archivedSwitcherProjects().length > 0}>
                                <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-tertiary", tokens().textTertiary), paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2 }}>
                                  {tr("team.proj.switcher.archived")}
                                </Text>
                                <Each of={archivedSwitcherProjects()} key={(p) => `arch-${p.id}`}>
                                  {(p) => (
                                    <Button
                                      testID={`team-proj-switch-item-${p().id}`}
                                      onPress={() => handleSwitchProject(p())}
                                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                                      style={{
                                        height: 30,
                                        paddingHorizontal: SPACE["2"],
                                        borderRadius: RADIUS.md,
                                        flexDirection: "row",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: SPACE["2"],
                                      }}
                                    >
                                      <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                        {p().name}
                                      </Text>
                                      <If when={p().id === props.proj().id}>
                                        <Icon name="check" size={13} color={themeColor("accent-cta-bg-pure", tokens().accentBg)} />
                                      </If>
                                    </Button>
                                  )}
                                </Each>
                              </If>
                              <If when={activeSwitcherProjects().length === 0 && archivedSwitcherProjects().length === 0}>
                                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), padding: SPACE["2"], textAlign: "center" }}>
                                  {tr("team.proj.switcher.empty")}
                                </Text>
                              </If>
                            </Scroll>
                          </View>
                        </AppPopover>
                      }
                    >
                      <Input
                        autoCorrect={false}
                        testID="team-proj-detail-rename-input"
                        value={renameTitleDraft()}
                        onChange={({ value }) => renameTitleDraft.set(value)}
                        onSubmit={() => void commitRename()}
                        onBlur={() => void commitRename()}
                        style={{
                          width: 140,
                          height: 30,
                          paddingHorizontal: SPACE["2"],
                          borderRadius: RADIUS.md,
                          borderWidth: 1,
                          borderColor: themeColor("border-default", tokens().borderDefault),
                          fontSize: FONT.base,
                          color: themeColor("text-primary", tokens().textPrimary),
                        }}
                      />
                    </If>
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["4"] }}>
                    {(["overview", "issues", "activity"] as const).map((tabKey) => {
                      const active = () => subTab() === tabKey;
                      const label = () =>
                        tabKey === "issues"
                          ? `${tr("team.project.tab.issues")} ${projectIssues().length}`
                          : tr(`team.project.tab.${tabKey}`);
                      return (
                        <Button
                          testID={`team-project-detail-tab-${tabKey}`}
                          onPress={() => subTab.set(tabKey)}
                          hoverStyle={{ opacity: 0.85 }}
                          style={{
                            paddingVertical: SPACE["1.5"],
                            paddingHorizontal: SPACE["1"],
                            borderBottomWidth: 2,
                            borderColor: active()
                              ? themeColor("text-primary", tokens().textPrimary)
                              : "transparent",
                          }}
                        >
                          <Text
                            style={{
                              fontSize: FONT["13"],
                              fontWeight: active() ? WEIGHT.semibold : WEIGHT.normal,
                              color: active()
                                ? themeColor("text-primary", tokens().textPrimary)
                                : themeColor("text-secondary", tokens().textSecondary),
                            }}
                          >
                            {label()}
                          </Text>
                        </Button>
                      );
                    })}
                  </View>
                </View>

                <If when={subTab() !== "overview"}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
                    <View
                      style={{
                        width: 164,
                        height: 6,
                        borderRadius: RADIUS.full,
                        backgroundColor: themeColor("border-default", "#C7C7C3"),
                        overflow: "hidden",
                      }}
                    >
                      <If when={prog().percent > 0}>
                        <View
                          style={{
                            width: `${prog().percent}%`,
                            height: 6,
                            borderRadius: RADIUS.full,
                            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                          }}
                        />
                      </If>
                    </View>
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {`${prog().completed}/${prog().total}`}
                    </Text>
                  </View>
                </If>
              </View>

              <If when={subTab() === "overview"}>
                <ProjectDetailOverviewTab
                  proj={props.proj}
                  prog={prog}
                  resources={resources}
                  acts={acts}
                  onOpenFiles={(resId) => {
                    if (resId) requestedProjectFileResourceId.set(resId);
                    projectFilesPageOpen.set(true);
                  }}
                  onOpenAddResource={() => {
                    editingResource.set(null);
                    resourceDialogOpen.set(true);
                  }}
                  onEditResource={(res) => {
                    editingResource.set(res);
                    resourceDialogOpen.set(true);
                  }}
                  onDeleteResource={(res) => void handleDeleteResource(res)}
                  onDrilldownDistribution={(filter) => {
                    kanbanDrilldown.set(filter);
                    subTab.set("issues");
                  }}
                  onOpenAllActivity={() => subTab.set("activity")}
                />
              </If>

              <If when={subTab() === "issues"}>
                <ProjectDetailKanbanTab
                  projectId={() => props.proj().id}
                  drilldownFilter={() => kanbanDrilldown()}
                  onClearDrilldown={() => kanbanDrilldown.set(null)}
                />
              </If>

              <If when={subTab() === "activity"}>
                <ProjectDetailActivityTab projectId={() => props.proj().id} acts={acts} />
              </If>
            </View>

            <If when={propsDrawerOpen()}>
              <ProjectPropertiesDrawer
                proj={props.proj}
                members={members}
                inputStyle={props.inputStyle}
                onClose={() => propsDrawerOpen.set(false)}
              />
            </If>
          </View>

          <ProjectResourceDialog
            open={() => resourceDialogOpen()}
            projectId={() => props.proj().id}
            editing={() => editingResource()}
            onOpenChange={(open) => {
              resourceDialogOpen.set(open);
              if (!open) editingResource.set(null);
            }}
          />
        </View>
      }
    >
      <ProjectFilesPage
        proj={props.proj}
        onBackToProjects={() => {
          projectFilesPageOpen.set(false);
          selectedProjectDetailId.set(null);
        }}
        onBackToDetail={() => projectFilesPageOpen.set(false)}
      />
    </If>
  );
}
