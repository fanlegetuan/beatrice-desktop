/**
 * Team Digital Employees List & Creation View (`M6:team/EmployeesPage`).
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/features/team/pages/EmployeesPage.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/employees/EmployeeListControls.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/employees/activity.ts`
 *   - `client/apps/desktop/src/renderer/features/team/employees/types.ts`
 */
import { Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  archiveEmployeeInSpace,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  restoreEmployeeInSpace,
} from "../../state/appStore";
import { employeeActivityRows, employeeRunCounts } from "../../state/settingsWaveDStore";
import { employeeCreatePageOpen, employeeListScope, employeePageOpen, openEmployee, openNewEmployee } from "../../state/employeePageStore";
import { selectedEmployeeId } from "../../state/teamSpaceSettingsStore";
import {
  loadRealTeamDomain,
  spaceEmployees,
  spaceUsageOverview,
  teamEmployeesError,
  isAwaited,
} from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine } from "../../transport/types";
import {
  EmployeeBatchBar,
  EmployeeDisplayPanel,
} from "./EmployeeListControls";
import { EmployeeTableCard } from "./EmployeeTableCard";
import { TeamEmptyState } from "./TeamNavBits";
import { CreateEmployeePage } from "./employees/CreateEmployeePage";
import { EmployeePage } from "./employees/EmployeePage";
import { activeRuns, workload } from "./employees/employeeActions";
import { InstallFromTemplateButton } from "./templates/InstallDialog";
import {
  EMP_EMPTY_FILTERS,
  EMP_SORT_DEFAULT,
  buildEmployeeActivityMap,
  employeeScopeCounts,
  engineDisplayLabel,
  filterEmployeeRows,
  getEmployeeListView,
  isEmployeeArchived,
  lastActiveDays,
  saveEmployeeListView,
  sortEmployeeRows,
  type EmployeeColumnKey,
  type EmployeeListFilters,
  type EmployeeListRow,
  type EmployeeListScope,
  type EmployeeSortField,
} from "./employeesChatModel";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { SkeletonRows } from "./LoadStates";

export function TeamEmployeesView(props: {
  cardStyle: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const currentSpaceId = resolveActiveSpaceId;
  const currentUserId = () => credentials()?.userId ?? "usr-demo-1";

  // Upstream `EmployeesPage.tsx:96`: default scope is `mine` (NOT `all`).
  const scope = employeeListScope;
  const search = signal("");
  const filters = signal<EmployeeListFilters>(EMP_EMPTY_FILTERS);
  const activeMenu = signal<"engine" | "access" | "owner" | "model" | "display" | null>(null);
  const selectedIds = signal<string[]>([]);
  const batchBusy = signal(false);

  const scopedEmployees = () =>
    spaceEmployees().filter((e) => {
      const archived = isEmployeeArchived(e);
      if (scope() === "archived") return archived;
      if (archived) return false;
      if (scope() === "mine") {
        return e.is_owner === true || (Boolean(currentUserId()) && e.owner_id === currentUserId());
      }
      return true;
    });

  const ownerOptions = () => {
    const m = new Map<string, { id: string; label: string; count: number }>();
    for (const e of scopedEmployees()) {
      if (!e.owner_id) continue;
      const prev = m.get(e.owner_id);
      if (prev) prev.count += 1;
      else m.set(e.owner_id, { id: e.owner_id, label: e.owner_name || e.owner_id, count: 1 });
    }
    return [...m.values()];
  };

  const modelOptions = () => {
    const m = new Map<string, { value: string; count: number }>();
    for (const e of scopedEmployees()) {
      const mod = (e.model ?? "").trim();
      if (!mod) continue;
      const prev = m.get(mod);
      if (prev) prev.count += 1;
      else m.set(mod, { value: mod, count: 1 });
    }
    return [...m.values()];
  };

  const listView = () => getEmployeeListView(currentSpaceId());
  const counts = () => employeeScopeCounts(spaceEmployees(), currentUserId());
  const runCountMap = () => {
    const m = new Map<string, number>();
    for (const r of employeeRunCounts()) m.set(r.employee_id, r.run_count);
    for (const a of spaceUsageOverview()?.employeeActivity ?? []) {
      if (!m.has(a.employeeId)) m.set(a.employeeId, a.runs);
    }
    return m;
  };

  const activityMap = () => buildEmployeeActivityMap(employeeActivityRows(), 30);

  const rows = (): EmployeeListRow[] => {
    const kept = filterEmployeeRows(spaceEmployees(), scope(), filters(), search(), currentUserId());
    const rc = runCountMap();
    const actMap = activityMap();
    const list: EmployeeListRow[] = kept.map((employee) => {
      const activity = actMap.get(employee.id);
      const runCount = rc.get(employee.id) ?? 0;
      return {
        employee,
        activity,
        runCount,
        lastActive: lastActiveDays(activity) ?? (workload(employee.id).state === "idle" ? null : 0),
      };
    });
    const v = listView();
    return sortEmployeeRows(list, v.sortField, v.sortDirection);
  };

  const pickedEmployees = () => {
    const ids = new Set(selectedIds());
    return spaceEmployees().filter((e) => ids.has(e.id));
  };
  const archivablePicked = () =>
    pickedEmployees().filter((e) => !isEmployeeArchived(e) && !e.system_key);
  const restorablePicked = () =>
    pickedEmployees().filter((e) => isEmployeeArchived(e));
  const pickedManageable = () =>
    pickedEmployees().every((e) => e.can_manage !== false);

  const hasFilters = () =>
    Boolean(
      filters().engine ||
        filters().access ||
        filters().owners.length ||
        filters().models.length,
    );

  // Upstream `EmployeesPage.tsx:115-123`: selecting `mine` clears filters; adding filter on `mine` switches to `all`.
  function handleScopeChange(next: EmployeeListScope): void {
    scope.set(next);
    selectedIds.set([]);
    if (next === "mine") filters.set(EMP_EMPTY_FILTERS);
  }

  function patchFilters(patch: Partial<EmployeeListFilters>): void {
    filters.set({ ...filters(), ...patch });
    if (scope() === "mine") scope.set("all");
  }

  function toggleSort(field: EmployeeSortField): void {
    const v = listView();
    const next =
      v.sortField === field
        ? { ...v, sortDirection: (v.sortDirection === "asc" ? "desc" : "asc") as "asc" | "desc" }
        : { ...v, sortField: field, sortDirection: EMP_SORT_DEFAULT[field] };
    void saveEmployeeListView(currentSpaceId(), next);
  }

  function toggleColumn(col: EmployeeColumnKey): void {
    const v = listView();
    const hidden = v.hidden.includes(col)
      ? v.hidden.filter((c) => c !== col)
      : [...v.hidden, col];
    void saveEmployeeListView(currentSpaceId(), { ...v, hidden });
  }

  function toggleSelect(id: string): void {
    const cur = selectedIds();
    selectedIds.set(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }

  async function handleBatchAction(mode: "archive" | "restore"): Promise<void> {
    if (batchBusy() || !pickedManageable()) return;
    const targets = mode === "archive" ? archivablePicked() : restorablePicked();
    if (targets.length === 0) {
      selectedIds.set([]);
      return;
    }
    if (mode === "archive") {
      const ok = await requestConfirm({
        testID: "confirm-dialog",
        title: trVars("team.emp.batch.archiveConfirmTitle", { count: String(targets.length) }),
        description: tr("team.emp.batch.archiveConfirmBody"),
        confirmLabel: tr("team.emp.archive"),
        destructive: true,
      });
      if (!ok) return;
    }
    batchBusy.set(true);
    const settled = await Promise.allSettled(
      targets.map((e) => (mode === "archive" ? archiveEmployeeInSpace(e.id) : restoreEmployeeInSpace(e.id))),
    );
    batchBusy.set(false);
    const failed = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected");
    if (failed.length > 0) {
      const reason = failed[0].reason instanceof Error ? failed[0].reason.message : String(failed[0].reason);
      showToast({
        title: trVars("team.emp.batch.partialError", {
          ok: String(settled.length - failed.length),
          failed: String(failed.length),
          reason,
        }),
        tone: "error",
      });
    }
    selectedIds.set([]);
  }

  const noMatchText = () => {
    const q = search().trim();
    if (scope() === "archived") {
      return q ? trVars("team.emp.noMatch.archivedQuery", { query: q }) : tr("team.emp.noMatch.archivedNone");
    }
    if (q) {
      return trVars(hasFilters() ? "team.emp.noMatch.queryFiltered" : "team.emp.noMatch.query", { query: q });
    }
    return tr("team.emp.noMatch.filtered");
  };

  const failedEmpty = () => Boolean(teamEmployeesError()) && spaceEmployees().length === 0;
  const loadingEmpty = () => isAwaited("employees") && spaceEmployees().length === 0 && !failedEmpty();

  const filterPillStyle = (active: boolean) => ({
    height: 28,
    paddingHorizontal: SPACE["3"],
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: active
      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
      : themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: SPACE["1.5"],
  });

  return (
    <If
      when={employeePageOpen()}
      else={
    <View style={{ gap: 0 }}>
      {/* Upstream TeamPage.tsx:241 list header (68px tall, border-b, icon + 18px title + Install from template + New Employee CTA) */}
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
          <Icon name="bot" size={18} color={themeColor("settings-section-desc", tokens().textSecondary)} />
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2.5"] }}>
            <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, lineHeight: 20, color: themeColor("msg-assistant-text", tokens().textPrimary) }}>
              {tr("team.nav.employees")}
            </Text>
            <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}>
              {isAwaited("employees") ? "" : `${counts()[scope()]} ${tr("team.emp.countSuffix")}`}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <InstallFromTemplateButton testID="team-emp-install-template-btn" />
          <Button
            testID="team-new-emp-toggle"
            onPress={() => openNewEmployee()}
            hoverStyle={{ opacity: 0.92 }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["3.5"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="plus" size={14} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
              {tr("team.emp.new")}
            </Text>
          </Button>
        </View>
      </View>

      {/* Error banner with retry */}
      <If when={Boolean(teamEmployeesError())}>
        <View
          testID="team-emp-error-banner"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["2"],
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["2"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("error-border", tokens().destructive),
            backgroundColor: themeColor("error-bg", tokens().surfaceElevated),
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive), flex: 1 }}>
            {teamEmployeesError() ?? ""}
          </Text>
          <If when={connectionMode() === "real" && Boolean(credentials()) && Boolean(currentSpaceId())}>
            <Button
              testID="team-emp-retry-btn"
              onPress={() => {
                const c = credentials();
                const sp = currentSpaceId();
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

      {/* Loading skeleton when empty */}
      <If when={loadingEmpty()}>
        <SkeletonRows testID="team-emp-loading" rows={5} />
      </If>

      {/* Toolbar + Table + Batch Bar */}
      <If
        when={!loadingEmpty() && !failedEmpty() && spaceEmployees().length > 0}
        else={
          <If when={!loadingEmpty() && !failedEmpty()}>
            <TeamEmptyState
              testID="team-emp-empty-state"
              icon="bot"
              title={tr("team.emp.emptyTitle")}
              action={
                <Button
                  onPress={() => openNewEmployee()}
                  style={{
                    paddingHorizontal: SPACE["3"],
                    paddingVertical: SPACE["1.5"],
                    borderRadius: RADIUS.lg,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  }}
                >
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {tr("team.emp.new")}
                  </Text>
                </Button>
              }
            />
          </If>
        }
      >
        <View style={{ paddingTop: SPACE["4"], gap: SPACE["3"] }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
            {/* Scope tabs: Mine / All / Archived (upstream SegmentedControl h-8 pill track) */}
            <View
              testID="team-emp-scope-bar"
              style={{
                flexDirection: "row",
                alignItems: "center",
                height: 32,
                padding: 3,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("segmented-track", tokens().surfaceChip),
                gap: 2,
              }}
            >
              {(["mine", "all", "archived"] as const).map((sc) => (
                <Button
                  testID={`team-emp-scope-${sc}`}
                  accessibilityState={{ selected: scope() === sc }}
                  onPress={() => handleScopeChange(sc)}
                  style={{
                    height: 26,
                    paddingHorizontal: SPACE["3"],
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor:
                      scope() === sc
                        ? themeColor("segmented-selected-border", tokens().borderDefault)
                        : "transparent",
                    backgroundColor:
                      scope() === sc
                        ? themeColor("segmented-selected-bg", tokens().surfaceElevated)
                        : "transparent",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.xs,
                      fontWeight: WEIGHT.medium,
                      color:
                        scope() === sc
                          ? themeColor("text-primary", tokens().textPrimary)
                          : themeColor("segmented-option-fg", tokens().textSecondary),
                    }}
                  >
                    {`${tr(`team.emp.scope.${sc}`)} ${counts()[sc]}`}
                  </Text>
                </Button>
              ))}
            </View>

            {/* Engine filter floating popover */}
            <AppPopover
              open={activeMenu() === "engine"}
              onOpenChange={({ open }) => activeMenu.set(open ? "engine" : null)}
              placement="bottom"
              align="start"
              popupStyle={{ width: 176, padding: SPACE["1"], gap: 2 }}
              trigger={
                <Button
                  testID="team-emp-filter-engine"
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={filterPillStyle(Boolean(filters().engine))}
                >
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {filters().engine ? engineDisplayLabel(filters().engine as AgentEngine) : tr("team.emp.filter.anyEngine")}
                  </Text>
                  <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              }
            >
              <View testID="team-emp-filter-engine-menu" style={{ gap: 2 }}>
                {(["", "claude-code", "codex"] as const).map((eng) => (
                  <Button
                    testID={`team-emp-filter-engine-${eng || "all"}`}
                    onPress={() => {
                      patchFilters({ engine: eng });
                      activeMenu.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {eng ? engineDisplayLabel(eng) : tr("team.emp.filter.anyEngine")}
                    </Text>
                    <If when={filters().engine === eng}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                ))}
              </View>
            </AppPopover>

            {/* Access filter floating popover */}
            <AppPopover
              open={activeMenu() === "access"}
              onOpenChange={({ open }) => activeMenu.set(open ? "access" : null)}
              placement="bottom"
              align="start"
              popupStyle={{ width: 176, padding: SPACE["1"], gap: 2 }}
              trigger={
                <Button
                  testID="team-emp-filter-access"
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={filterPillStyle(Boolean(filters().access))}
                >
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {filters().access ? tr(`team.emp.access.${filters().access}`) : tr("team.emp.filter.anyAccess")}
                  </Text>
                  <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              }
            >
              <View testID="team-emp-filter-access-menu" style={{ gap: 2 }}>
                {(["", "private", "members", "space"] as const).map((acc) => (
                  <Button
                    testID={`team-emp-filter-access-${acc || "all"}`}
                    onPress={() => {
                      patchFilters({ access: acc });
                      activeMenu.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {acc ? tr(`team.emp.access.${acc}`) : tr("team.emp.filter.anyAccess")}
                    </Text>
                    <If when={filters().access === acc}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                ))}
              </View>
            </AppPopover>

            {/* Owner filter floating popover */}
            <AppPopover
              open={activeMenu() === "owner"}
              onOpenChange={({ open }) => activeMenu.set(open ? "owner" : null)}
              placement="bottom"
              align="start"
              popupStyle={{ width: 196, padding: SPACE["1"], gap: 2 }}
              trigger={
                <Button
                  testID="team-emp-filter-owner"
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={filterPillStyle(filters().owners.length > 0)}
                >
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.emp.filter.owner")}
                  </Text>
                  <If when={filters().owners.length > 0}>
                    <View style={{ paddingHorizontal: SPACE["1"], borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}>
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {String(filters().owners.length)}
                      </Text>
                    </View>
                  </If>
                  <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              }
            >
              <View testID="team-emp-filter-owner-menu" style={{ gap: 2 }}>
                <Button
                  onPress={() => {
                    patchFilters({ owners: [] });
                    activeMenu.set(null);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
                >
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.emp.filter.allOwners")}
                  </Text>
                  <If when={filters().owners.length === 0}>
                    <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                  </If>
                </Button>
                <Each of={ownerOptions()} key={(o) => o.id}>
                  {(o) => {
                    const checked = () => filters().owners.includes(o().id);
                    return (
                      <Button
                        testID={`team-emp-filter-owner-${o().id}`}
                        onPress={() => {
                          const next = checked()
                            ? filters().owners.filter((id) => id !== o().id)
                            : [...filters().owners, o().id];
                          patchFilters({ owners: next });
                        }}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}
                      >
                        <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                          {o().label}
                        </Text>
                        <If when={checked()}>
                          <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                        </If>
                      </Button>
                    );
                  }}
                </Each>
              </View>
            </AppPopover>

            {/* Model filter floating popover (`模型 v`, shown when scoped employees have models, `#69`) */}
            <If when={modelOptions().length > 0}>
              <AppPopover
                open={activeMenu() === "model"}
                onOpenChange={({ open }) => activeMenu.set(open ? "model" : null)}
                placement="bottom"
                align="start"
                popupStyle={{ width: 220, padding: SPACE["1"], gap: 2 }}
                trigger={
                  <Button
                    testID="team-emp-filter-model"
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={filterPillStyle(filters().models.length > 0)}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.emp.filter.model")}
                    </Text>
                    <If when={filters().models.length > 0}>
                      <View style={{ paddingHorizontal: SPACE["1"], borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}>
                        <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                          {String(filters().models.length)}
                        </Text>
                      </View>
                    </If>
                    <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </Button>
                }
              >
                <View testID="team-emp-filter-model-menu" style={{ gap: 2 }}>
                  <Button
                    onPress={() => {
                      patchFilters({ models: [] });
                      activeMenu.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.emp.filter.allModels")}
                    </Text>
                    <If when={filters().models.length === 0}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                  <Each of={modelOptions()} key={(m) => m.value}>
                    {(m) => {
                      const checked = () => filters().models.includes(m().value);
                      return (
                        <Button
                          testID={`team-emp-filter-model-${m().value}`}
                          onPress={() => {
                            const next = checked()
                              ? filters().models.filter((v) => v !== m().value)
                              : [...filters().models, m().value];
                            patchFilters({ models: next });
                          }}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}
                        >
                          <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                            {m().value}
                          </Text>
                          <If when={checked()}>
                            <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                          </If>
                        </Button>
                      );
                    }}
                  </Each>
                </View>
              </AppPopover>
            </If>

            {/* Right-aligned Display floating popover + Search group (`#69` wraps to row 2 on narrow) */}
            <View style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <AppPopover
                open={activeMenu() === "display"}
                onOpenChange={({ open }) => activeMenu.set(open ? "display" : null)}
                placement="bottom"
                align="end"
                popupStyle={{ width: 320, padding: 0, overflow: "hidden" }}
                trigger={
                  <Button
                    testID="team-emp-display-btn"
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 28,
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
                    <Icon name="sliders-horizontal" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.emp.filter.display")}
                    </Text>
                  </Button>
                }
              >
                <EmployeeDisplayPanel
                  view={listView}
                  onToggleSort={toggleSort}
                  onToggleColumn={toggleColumn}
                />
              </AppPopover>

              <View
                style={{
                  width: 256,
                  height: 32,
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  flexDirection: "row",
                  alignItems: "center",
                  paddingLeft: SPACE["3"],
                  paddingRight: SPACE["2.5"],
                  gap: SPACE["1.5"],
                }}
              >
                <Input
                  autoCorrect={false}
                  testID="team-emp-search-input"
                  value={search()}
                  placeholder={tr("team.emp.search")}
                  onChange={({ value }) => search.set(value)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 30,
                    fontSize: FONT["13"],
                    color: themeColor("text-primary", tokens().textPrimary),
                    backgroundColor: "transparent",
                    borderWidth: 0,
                    paddingHorizontal: 0,
                    paddingVertical: 0,
                  }}
                />
                <Icon name="search" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
              </View>
            </View>
          </View>

          {/* Employee Table Card (full 8-column layout matching Electron EmployeesPage) */}
          <EmployeeTableCard
            rows={rows}
            listView={listView}
            selectedIds={selectedIds}
            allActiveRuns={activeRuns}
            noMatchText={noMatchText}
            hasFilters={hasFilters}
            hasSearch={() => Boolean(search().trim())}
            onResetFilters={() => {
              search.set("");
              filters.set(EMP_EMPTY_FILTERS);
            }}
            onToggleSort={toggleSort}
            onToggleSelect={toggleSelect}
            onToggleAll={() => {
              const shown = rows().map((row) => row.employee.id);
              selectedIds.set(shown.every((id) => selectedIds().includes(id)) ? [] : shown);
            }}
            onManage={(id) => openEmployee(id)}
          />

          <If when={selectedIds().length > 0}>
            <EmployeeBatchBar
              selectedCount={() => selectedIds().length}
              restorableCount={() => restorablePicked().length}
              archivableCount={() => archivablePicked().length}
              manageable={pickedManageable}
              busy={() => batchBusy()}
              onRestore={() => void handleBatchAction("restore")}
              onArchive={() => void handleBatchAction("archive")}
              onClear={() => selectedIds.set([])}
            />
          </If>
        </View>
      </If>
    </View>
      }
    >
      <If when={!employeeCreatePageOpen()} else={<CreateEmployeePage />}>
        <If when={selectedEmployeeId()}>{(id) => <EmployeePage employeeId={id()} />}</If>
      </If>
    </If>
  );
}
