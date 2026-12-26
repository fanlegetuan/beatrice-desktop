/**
 * Team Projects List, Board & Detail View (`M6:team/ProjectsPage`).
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/features/team/pages/ProjectsPage.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/projects/model.ts`
 *
 * AWB Hide List / ADR-0039 red line: strictly zero SVN repository fields or actions.
 */
import { Scroll, Text, View, effect, signal, untracked } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSpaceId,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { changeProjectListView, loadProjectPreferences } from "../../state/projectPreferences";
import { loadProjectResourcesAction } from "../../state/teamP1Store";
import {
  isAwaited,
  loadRealTeamDomain,
  pinnedTeamItems,
  runsByIssue,
  spaceActiveRuns,
  spaceIssues,
  spaceProjects,
  teamProjectsError,
  togglePinTeamItem,
} from "../../state/teamStore";
import {
  openProjectDetailAction,
  selectedProjectDetailId,
  requestedNewProject,
} from "../../state/teamWaveCStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { fetchSpaceProjects } from "../../transport/teamClient";
import {
  archiveTeamProject,
  deleteTeamProject,
  patchTeamProject,
} from "../../transport/teamP2/employeesProjectsApi";
import type { TeamProjectDetail } from "../../transport/types";
import { CreateProjectDialog } from "./CreateProjectDialog";
import { ListDisplayButton, ListFilterButton, type FilterDimension } from "./ListTools";
import { ProjectDetailPanel } from "./ProjectDetailPanel";
import { ProjectTableCard } from "./ProjectTableCard";
import { TeamEmptyState, TeamLoadErrorBanner, TeamNoMatches } from "./TeamNavBits";
import {
  PROJECT_COLUMNS,
  PROJECT_GROUPS,
  PROJECT_PRIORITIES,
  PROJECT_PROPERTIES,
  PROJECT_SORTS,
  PROJECT_SORT_DEFAULT_DIR,
  PROJECT_STATUSES,
  countValues,
  filterAndSortProjects,
  getProjectListView,
  groupProjects,
  projectLeadName,
  toggleFilter,
  type ProjectColumnKey,
  type ProjectGroupKey,
  type ProjectSortField,
} from "./orgPagesModel";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { SkeletonBars, SkeletonCards } from "./LoadStates";

export function TeamProjectsView(props: {
  cardStyle: () => Record<string, unknown>;
  inputStyle: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const currentSpaceId = resolveActiveSpaceId;
  const createOpen = signal(false);
  effect(() => {
    if (!requestedNewProject()) return;
    requestedNewProject.set(false);
    createOpen.set(true);
  });
  effect(() => {
    const spaceId = currentSpaceId();
    untracked(() => void loadProjectPreferences(spaceId));
  });
  const query = signal("");
  const showArchived = signal(false);
  const selectedIds = signal<string[]>([]);
  const renamingId = signal<string | null>(null);
  const renameDraft = signal("");
  const archivedLoading = signal(false);

  const view = () => getProjectListView(currentSpaceId());
  const activeProject = () => spaceProjects().find((p) => p.id === selectedProjectDetailId()) ?? null;
  const pinnedProjectIds = () => new Set(pinnedTeamItems().map((p) => p.id));

  const rows = () => filterAndSortProjects(spaceProjects(), query(), view(), showArchived());
  const effectiveGrouping = (): ProjectGroupKey =>
    view().mode === "board" && view().group === "none" ? "status" : view().group;
  const grouped = () => groupProjects(rows(), effectiveGrouping());

  const projectRunSignals = () => {
    const issueProj = new Map<string, string>();
    for (const iss of spaceIssues()) {
      if (iss.project_id) issueProj.set(iss.id, iss.project_id);
    }
    const map = new Map<string, { working: number; failed: number }>();
    const bump = (pid: string, kind: "working" | "failed") => {
      const cur = map.get(pid) ?? { working: 0, failed: 0 };
      cur[kind] += 1;
      map.set(pid, cur);
    };
    for (const [issId, runs] of Object.entries(runsByIssue())) {
      const pid = issueProj.get(issId);
      if (!pid) continue;
      for (const r of runs) {
        if (r.status === "running" || r.status === "dispatched") bump(pid, "working");
        else if (r.status === "failed") bump(pid, "failed");
      }
    }
    if (spaceActiveRuns().length > 0 && map.size === 0 && spaceProjects().length === 1) {
      bump(spaceProjects()[0].id, "working");
    }
    return map;
  };

  async function handleToggleArchived(): Promise<void> {
    const next = !showArchived();
    showArchived.set(next);
    selectedIds.set([]);
    const targetSpaceId = currentSpaceId();
    if (next && connectionMode() === "real" && credentials() && targetSpaceId) {
      archivedLoading.set(true);
      try {
        const archived = await fetchSpaceProjects(credentials()!, targetSpaceId, refreshCurrentCredentials, true);
        if (currentSpaceId() !== targetSpaceId) return;
        spaceProjects.update((cur) => {
          const byId = new Map(cur.map((p) => [p.id, p]));
          for (const p of archived) byId.set(p.id, { ...p, archived_at: p.archived_at ?? new Date().toISOString() });
          return [...byId.values()];
        });
      } catch (err) {
        if (currentSpaceId() === targetSpaceId) {
          showToast({ title: messageOf(err), tone: "error" });
        }
      } finally {
        archivedLoading.set(false);
      }
    }
  }

  function updateView(patch: Partial<ReturnType<typeof getProjectListView>>): void {
    changeProjectListView(currentSpaceId(), patch);
  }

  function toggleSort(field: ProjectSortField): void {
    const v = view();
    updateView(
      v.sort === field
        ? { dir: v.dir === "asc" ? "desc" : "asc" }
        : { sort: field, dir: PROJECT_SORT_DEFAULT_DIR[field] },
    );
  }

  function toggleColumn(col: ProjectColumnKey): void {
    const v = view();
    const hidden = v.hidden.includes(col) ? v.hidden.filter((x) => x !== col) : [...v.hidden, col];
    updateView({ hidden });
  }

  async function handlePatchProject(p: TeamProjectDetail, patch: { title?: string; status?: string; priority?: TeamProjectDetail["priority"] }): Promise<void> {
    const prev = spaceProjects();
    spaceProjects.set(
      prev.map((x) =>
        x.id === p.id
          ? {
              ...x,
              ...(patch.title ? { name: patch.title } : {}),
              ...(patch.status ? { status: patch.status } : {}),
              ...(patch.priority ? { priority: patch.priority } : {}),
            }
          : x,
      ),
    );
    if (connectionMode() === "real" && credentials()) {
      try {
        await patchTeamProject(credentials()!, p.id, patch, refreshCurrentCredentials);
      } catch (err) {
        spaceProjects.set(prev);
        showToast({ title: messageOf(err), tone: "error" });
      }
    }
  }

  async function handleArchiveToggle(targets: TeamProjectDetail[], archive: boolean): Promise<void> {
    const targetSpaceId = currentSpaceId();
    const prevById = new Map(spaceProjects().map((p) => [p.id, p]));
    const ids = new Set(targets.map((t) => t.id));
    spaceProjects.update((cur) =>
      cur.map((p) => (ids.has(p.id) ? { ...p, archived_at: archive ? new Date().toISOString() : null } : p)),
    );
    if (connectionMode() === "real" && credentials()) {
      const res = await Promise.allSettled(
        targets.map((t) => archiveTeamProject(credentials()!, t.id, archive, refreshCurrentCredentials)),
      );
      const failedIds = new Set<string>();
      res.forEach((r, idx) => {
        if (r.status === "rejected") failedIds.add(targets[idx].id);
      });
      if (failedIds.size > 0) {
        if (currentSpaceId() === targetSpaceId) {
          spaceProjects.update((cur) =>
            cur.map((p) => (failedIds.has(p.id) ? (prevById.get(p.id) ?? p) : p)),
          );
        }
        showToast({ title: tr("team.detail.saveFailed"), tone: "error" });
      }
    }
    selectedIds.set([]);
  }

  async function handleDeleteProjects(targets: TeamProjectDetail[]): Promise<void> {
    if (!targets.length) return;
    const targetSpaceId = currentSpaceId();
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("team.org.projects.delete"),
      description: tr("team.org.projects.deleteConfirm"),
      confirmLabel: tr("team.org.projects.delete"),
      destructive: true,
    });
    if (!ok || currentSpaceId() !== targetSpaceId) return;
    const prevById = new Map(spaceProjects().map((p) => [p.id, p]));
    const ids = new Set(targets.map((t) => t.id));
    spaceProjects.update((cur) => cur.filter((p) => !ids.has(p.id)));
    if (selectedProjectDetailId() && ids.has(selectedProjectDetailId()!)) selectedProjectDetailId.set(null);
    if (connectionMode() === "real" && credentials()) {
      const res = await Promise.allSettled(
        targets.map((t) => deleteTeamProject(credentials()!, t.id, refreshCurrentCredentials)),
      );
      const failedProjects: TeamProjectDetail[] = [];
      res.forEach((r, idx) => {
        if (r.status === "rejected") {
          const orig = prevById.get(targets[idx].id);
          if (orig) failedProjects.push(orig);
        }
      });
      if (failedProjects.length > 0) {
        if (currentSpaceId() === targetSpaceId) {
          spaceProjects.update((cur) => {
            const existingIds = new Set(cur.map((p) => p.id));
            return [...failedProjects.filter((p) => !existingIds.has(p.id)), ...cur];
          });
        }
        showToast({ title: tr("team.detail.saveFailed"), tone: "error" });
      }
    }
    selectedIds.set([]);
  }

  async function handlePinPicked(): Promise<void> {
    const pinned = pinnedProjectIds();
    for (const p of rows().filter((x) => selectedIds().includes(x.id))) {
      if (!pinned.has(p.id)) {
        await togglePinTeamItem(
          { id: p.id, identifier: p.name, title: p.name, item_type: "project" },
          { mode: connectionMode(), creds: credentials(), spaceId: currentSpaceId(), refreshToken: refreshCurrentCredentials },
        );
      }
    }
    selectedIds.set([]);
  }

  function openProject(p: TeamProjectDetail): void {
    void openProjectDetailAction(connectionMode(), credentials(), p.id, refreshCurrentCredentials);
    void loadProjectResourcesAction(connectionMode(), credentials(), p.id, refreshCurrentCredentials);
  }

  const pickedProjects = () => rows().filter((p) => selectedIds().includes(p.id));
  const hasFilters = () => Object.values(view().filters).some((chosen) => chosen.length > 0);
  const listed = () => spaceProjects().filter((p) => Boolean(p.archived_at) === showArchived());
  const dimensions = (): FilterDimension[] => {
    const counts = { status: countValues(listed(), PROJECT_PROPERTIES.status), priority: countValues(listed(), PROJECT_PROPERTIES.priority), lead: countValues(listed(), PROJECT_PROPERTIES.lead) };
    const named = (key: "status" | "priority", values: readonly string[]) => ({ key, label: tr(`team.org.projects.col.${key}`), options: values.map((value) => ({ value, label: tr(`team.org.projects.${key}.${value}`, value), count: counts[key].get(value) ?? 0 })) });
    const leadName = (value: string) => {
      const led = listed().find((p) => PROJECT_PROPERTIES.lead(p) === value);
      return (led && projectLeadName(led, activeSpaceId())) || value;
    };
    return [
      named("status", PROJECT_STATUSES),
      named("priority", PROJECT_PRIORITIES),
      { key: "lead", label: tr("team.org.projects.col.lead"), options: [...counts.lead].map(([value, count]) => ({ value, count, label: leadName(value) })) },
    ];
  };
  const leadGroupTitle = (key: string): string => {
    const lead = grouped().find((grp) => grp.key === key)?.rows[0];
    return (lead && projectLeadName(lead, activeSpaceId())) || tr("team.proj.props.noLead");
  };
  const groupTitle = (g: ProjectGroupKey, key: string) =>
    g === "status"
      ? tr(`team.org.projects.status.${key}`)
      : g === "priority"
        ? tr(`team.org.projects.priority.${key}`, key)
        : g === "lead"
          ? leadGroupTitle(key)
          : key;
  const countLabel = () =>
    isAwaited("projects")
      ? ""
      : rows().length === 1
      ? tr("team.org.projects.countOne")
      : trVars("team.org.projects.count", { count: String(rows().length) });

  return (
    <If
      when={activeProject()}
      else={
    <View style={{ gap: SPACE["3"] }}>
      {/* Upstream TeamPage list header (68px tall, border-b, icon + 18px title + `N 个项目` + right actions) */}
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
          justifyContent: "space-between",
          alignItems: "center",
          gap: SPACE["3"],
          flexWrap: "wrap",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
          <Icon name="folder-kanban" size={18} color={themeColor("settings-section-desc", tokens().textSecondary)} />
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2.5"] }}>
            <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, lineHeight: 20, color: themeColor("msg-assistant-text", tokens().textPrimary) }}>
              {showArchived() ? tr("team.org.projects.archived") : tr("team.nav.projects")}
            </Text>
            <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}>
              {countLabel()}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Button
            testID="team-proj-archived-toggle"
            onPress={() => void handleToggleArchived()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {showArchived() ? tr("team.org.projects.active") : tr("team.org.projects.archived")}
            </Text>
          </Button>
          <If when={!showArchived()}>
            <Button
              testID="team-new-project-trigger"
              onPress={() => createOpen.set(!createOpen())}
              hoverStyle={{ opacity: 0.9 }}
              style={{
                height: 32,
                paddingHorizontal: SPACE["3.5"],
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("lightbox-cta-bg", tokens().accentBg),
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
              }}
            >
              <Icon name="plus" size={14} color={themeColor("lightbox-cta-fg", tokens().accentFg)} />
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("lightbox-cta-fg", tokens().accentFg) }}>
                {tr("team.newProject")}
              </Text>
            </Button>
          </If>
        </View>
      </View>

      {/* Centered 760px CreateProjectDialog (`#67`, strictly zero SVN) */}
      <CreateProjectDialog
        open={() => !showArchived() && createOpen()}
        onOpenChange={(open) => createOpen.set(open)}
      />

      {/* Toolbar: Search (left 288pt) + Filters / Display / Group / Table-Board (right) */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
        <View
          style={{
            width: 288,
            height: 34,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Input
              autoCorrect={false}
              testID="team-proj-search"
              value={query()}
              placeholder={tr("team.org.projects.search")}
              onChange={({ value }) => query.set(value)}
              style={{
                backgroundColor: "transparent",
                borderWidth: 0,
                paddingVertical: 2,
                fontSize: FONT["13"],
                color: themeColor("text-primary", tokens().textPrimary),
                placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
              }}
            />
          </View>
          <Icon name="search" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
        </View>

        <View style={{ marginLeft: "auto", flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"] }}>
          <ListFilterButton
            testID="team-proj-filter"
            dimensions={dimensions()}
            chosen={view().filters}
            onToggle={(key, value) => updateView({ filters: toggleFilter(view().filters, key, value) })}
            onClear={() => updateView({ filters: {} })}
          />
          <ListDisplayButton
            testID="team-proj-display"
            sorts={PROJECT_SORTS.map((value) => ({ value, label: tr(`team.org.projects.col.${value}`) }))}
            sort={view().sort}
            dir={view().dir}
            onSort={(sort) => sort !== view().sort && toggleSort(sort)}
            onDir={(dir) => updateView({ dir })}
            columns={PROJECT_COLUMNS.map((value) => ({ value, label: tr(`team.org.projects.col.${value}`) }))}
            hidden={view().hidden}
            onToggleColumn={toggleColumn}
          />
          <Button
            testID="team-proj-group-btn"
            onPress={() => {
              const next = PROJECT_GROUPS[(PROJECT_GROUPS.indexOf(view().group) + 1) % PROJECT_GROUPS.length];
              updateView({ group: next });
            }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {view().group === "none" ? tr("team.org.projects.groupBy") : `${tr("team.org.projects.groupBy")}: ${tr(`team.org.projects.group.${view().group}`, view().group)}`}
            </Text>
          </Button>
          <View style={{ flexDirection: "row", borderRadius: RADIUS.full, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault), backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated), padding: 1 }}>
            {(["table", "board"] as const).map((m) => (
              <Button
                testID={`team-proj-mode-${m}`}
                onPress={() => updateView({ mode: m })}
                style={{
                  height: 26,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  backgroundColor: view().mode === m ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {m === "table" ? tr("team.org.projects.viewTable") : tr("team.org.projects.viewBoard")}
                </Text>
              </Button>
            ))}
          </View>
        </View>
      </View>

      <TeamLoadErrorBanner
        testID="team-projects-error"
        error={teamProjectsError()}
        onRetry={
          connectionMode() === "real" && credentials() && currentSpaceId()
            ? () => void loadRealTeamDomain(credentials()!, currentSpaceId(), refreshCurrentCredentials)
            : undefined
        }
      />
      <If when={archivedLoading()}>
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {tr("team.inbox.list.loadingMore")}
        </Text>
      </If>

      <If
        when={rows().length > 0}
        else={
          teamProjectsError() ? null : isAwaited("projects") ? (
            view().mode === "board" ? <SkeletonCards testID="team-projects-loading" cards={8} /> : <SkeletonBars testID="team-projects-loading" rows={6} />
          ) : hasFilters() || Boolean(query().trim()) ? (
            <TeamNoMatches
              testID="team-proj-no-matches"
              title={tr("team.org.projects.noMatch")}
              hasFilters={hasFilters()}
              hasSearch={Boolean(query().trim())}
              onReset={() => {
                query.set("");
                updateView({ filters: {} });
              }}
            />
          ) : (
            <TeamEmptyState
              testID="team-proj-empty"
              icon="folder-kanban"
              title={showArchived() ? tr("team.org.projects.archivedEmpty") : tr("team.org.projects.empty")}
            />
          )
        }
      >
        <If
          when={view().mode === "board"}
          else={
            <ProjectTableCard
              groups={grouped}
              effectiveGrouping={effectiveGrouping}
              groupTitle={groupTitle}
              view={view}
              selectedIds={selectedIds}
              selectedProjectDetailId={selectedProjectDetailId}
              pinnedProjectIds={pinnedProjectIds}
              projectRunSignals={projectRunSignals}
              renamingId={renamingId}
              renameDraft={renameDraft}
              inputStyle={props.inputStyle}
              onToggleSort={toggleSort}
              onToggleSelect={(id) =>
                selectedIds.set(
                  selectedIds().includes(id)
                    ? selectedIds().filter((x) => x !== id)
                    : [...selectedIds(), id],
                )
              }
              onStartRename={(proj) => {
                renamingId.set(proj.id);
                renameDraft.set(proj.name);
              }}
              onRenameDraftChange={(v) => renameDraft.set(v)}
              onCancelRename={() => renamingId.set(null)}
              onCommitRename={(proj) => {
                const next = renameDraft().trim();
                renamingId.set(null);
                if (next && next !== proj.name) void handlePatchProject(proj, { title: next });
              }}
              onCycleStatus={(proj, next) => void handlePatchProject(proj, { status: next })}
              onOpenProject={openProject}
              onTogglePin={(proj) =>
                void togglePinTeamItem(
                  { id: proj.id, identifier: proj.name, title: proj.name, item_type: "project" },
                  { mode: connectionMode(), creds: credentials(), spaceId: currentSpaceId(), refreshToken: refreshCurrentCredentials },
                )
              }
              onToggleArchive={(proj) => void handleArchiveToggle([proj], !proj.archived_at)}
              onDeleteProject={(proj) => void handleDeleteProjects([proj])}
            />
          }
        >
          {/* Board View */}
          <Scroll horizontal testID="team-projects-board">
            <View style={{ flexDirection: "row", gap: SPACE["3"], paddingBottom: SPACE["2"] }}>
              <Each of={grouped()} key={(g) => g.key || "all"}>
                {(grp) => (
                  <View
                    style={{
                      width: 260,
                      padding: SPACE["2.5"],
                      borderRadius: RADIUS.xl,
                      borderWidth: 1,
                      borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      gap: SPACE["2"],
                    }}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {groupTitle(effectiveGrouping(), grp().key)}
                      </Text>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {String(grp().rows.length)}
                      </Text>
                    </View>
                    <Each of={grp().rows} key={(p) => p.id}>
                      {(p) => (
                        <Button
                          testID={`team-project-card-${p().id}`}
                          onPress={() => openProject(p())}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{
                            ...props.cardStyle(),
                            alignItems: "flex-start",
                            gap: SPACE["1"],
                          }}
                        >
                          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                            {p().name}
                          </Text>
                          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                            {`${projectLeadName(p(), activeSpaceId()) || tr("team.proj.props.noLead")} · ${p().done_count ?? 0}/${p().issue_count ?? p().open_issues}`}
                          </Text>
                        </Button>
                      )}
                    </Each>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </If>
      </If>

      {/* Floating Batch Bar */}
      <If when={pickedProjects().length > 0}>
        <View
          testID="team-proj-batch-bar"
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["2"],
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            boxShadow: themeShadow("menu"),
          }}
        >
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {trVars("team.emp.batch.selected", { count: String(pickedProjects().length) })}
          </Text>
          <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
            <Button
              testID="team-proj-batch-pin"
              onPress={() => void handlePinPicked()}
              style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault) }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>{tr("team.org.projects.pin")}</Text>
            </Button>
            <Button
              testID="team-proj-batch-archive"
              onPress={() => void handleArchiveToggle(pickedProjects(), !showArchived())}
              style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault) }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {showArchived() ? tr("team.org.projects.restore") : tr("team.org.projects.archive")}
              </Text>
            </Button>
            <Button
              testID="team-proj-batch-delete"
              onPress={() => void handleDeleteProjects(pickedProjects())}
              style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("error-fg", tokens().destructive) }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>{tr("team.org.projects.delete")}</Text>
            </Button>
            <Button onPress={() => selectedIds.set([])} style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"] }}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>{tr("team.emp.batch.clear")}</Text>
            </Button>
          </View>
        </View>
      </If>

    </View>
      }
    >
      {(proj) => (
        <ProjectDetailPanel
          proj={proj}
          cardStyle={props.cardStyle}
          inputStyle={props.inputStyle}
        />
      )}
    </If>
  );
}
