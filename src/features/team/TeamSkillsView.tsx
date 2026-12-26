/**
 * [INPUT]:  `spaceSkills`, `selectedSkillId`, `spaceEmployees`, `orgPagesModel` view preferences,
 *           and Team Skill CRUD / import / batch actions.
 * [OUTPUT]: Team Skills List Page matching Electron 2.2.1 `SkillsPage.tsx` (68px header with count &
 *           dark pill `+ 新建 Skill`, pill search + `筛选` popover + `↓ 更新时间` display popover,
 *           rounded multi-column table card, floating batch bar, the menu of ways to a new skill) and
 *           full-page transition into `SkillDetailSection` when a skill is opened.
 * [POS]:    Team Skills route view (`src/features/team/TeamSkillsView.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import {
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  AppSubmenu,
  OptionsPicker,
  requestConfirm,
  showToast,
  type PickerOption,
} from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSpace,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { employeeBoundSkillsById, giveEmployeeSkillsAction } from "../../state/teamP1Store";
import {
  isAwaited,
  loadRealTeamDomain,
  refreshSpaceSkillsAction,
  selectedSkillId,
  spaceEmployees,
  spaceSkills,
  teamSkillsError,
} from "../../state/teamStore";
import { loadSkillFilesAndVersions, openSkillDetailAction } from "../../state/teamWaveCStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  deleteTeamSkill,
  refreshTeamSkillFromSource,
} from "../../transport/teamP2/orgSpaceApi";
import type { TeamEmployeeDetail, TeamSkillItem } from "../../transport/types";
import { resolveActorName } from "../../team/spaceCatalog";
import { PillButton, paint } from "../settings/SettingsKit";
import { ListDisplayButton, ListFilterButton, type FilterDimension } from "./ListTools";
import { SkillDetailSection } from "./SkillDetailSection";
import { SkillsTable } from "./SkillsTable";
import { nameOf } from "./employees/employeeDraft";
import { engineDisplayLabel } from "./employeesChatModel";
import { ActorFace } from "./squads/SquadFace";
import { SKILL_WAYS, TeamCreateSkillDialog, type SkillWay } from "./TeamCreateSkillDialog";
import { TeamEmptyState, TeamLoadErrorBanner, TeamNoMatches } from "./TeamNavBits";
import {
  SKILL_COLUMNS,
  SKILL_SORTS,
  SKILL_SORT_DEFAULT_DIR,
  countValues,
  filterAndSortSkills,
  getSkillListView,
  isSkillUpdatable,
  saveSkillListView,
  skillProperties,
  toggleFilter,
  type SkillColumnKey,
  type SkillSortField,
} from "./orgPagesModel";
import {
  formatSkillOriginLabel,
  skillOriginIconName,
} from "./skillTreeModel";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { SkeletonRows } from "./LoadStates";

export function TeamSkillsView(props: {
  cardStyle: () => Record<string, unknown>;
  inputStyle: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const currentSpaceId = resolveActiveSpaceId;
  const isGuest = () => activeSpace()?.role === "guest";

  const creating = signal<SkillWay | null>(null);
  const query = signal("");
  const selectedIds = signal<string[]>([]);
  const attachOpen = signal(false);
  const batchBusy = signal(false);

  const view = () => getSkillListView(currentSpaceId());
  const skillsOf = (employee: TeamEmployeeDetail) => employee.skills ?? employeeBoundSkillsById()[employee.id] ?? [];
  /** Who has which skill, from the skills the server lists with each employee. */
  const holders = () => {
    const map = new Map<string, TeamEmployeeDetail[]>();
    for (const employee of spaceEmployees()) {
      if (employee.archived_at) continue;
      for (const skill of skillsOf(employee)) map.set(skill.id, [...(map.get(skill.id) ?? []), employee]);
    }
    return map;
  };
  const rows = () => filterAndSortSkills(spaceSkills(), query(), view(), holders());
  const activeSkill = () => spaceSkills().find((s) => s.id === selectedSkillId()) ?? null;
  const pickedSkills = () => {
    const set = new Set(selectedIds());
    return rows().filter((s) => set.has(s.id));
  };
  const updatablePicked = () => pickedSkills().filter(isSkillUpdatable);
  const allDeletable = () => pickedSkills().length > 0 && pickedSkills().every((s) => s.can_manage !== false);
  const attachableEmployees = () => (isGuest() ? [] : spaceEmployees().filter((e) => e.can_manage !== false && !e.archived_at));

  const dimensions = (): FilterDimension[] => {
    const properties = skillProperties(holders());
    const options = (key: keyof typeof properties, look: (value: string) => { label: string; icon?: () => JSX.Element }) => [...countValues(spaceSkills(), properties[key])].map(([value, count]) => ({ value, count, ...look(value) }));
    const creatorName = (id: string) => spaceSkills().find((skill) => skill.created_by === id)?.created_by_name || id;
    const labels = new Map(spaceSkills().flatMap((skill) => skill.labels ?? []).map((label) => [label.id, label]));
    return [
      { key: "usage", label: tr("teamSkills.filter.usage"), options: options("usage", (value) => ({ label: tr(`teamSkills.filter.${value}`) })) },
      {
        key: "origin",
        label: tr("teamSkills.table.source"),
        options: options("origin", (value) => {
          const origin = { type: value as NonNullable<TeamSkillItem["origin"]>["type"] };
          return { label: formatSkillOriginLabel(origin), icon: () => <Icon name={skillOriginIconName(origin)} size={13} color={paint.secondary()} /> };
        }),
      },
      { key: "employee", label: tr("teamSkills.table.usedBy"), options: options("employee", (id) => ({ label: resolveActorName(currentSpaceId(), "employee", id, id), icon: () => <ActorFace type="employee" id={id} name="" size={18} /> })) },
      { key: "creator", label: tr("teamSkills.table.createdBy"), options: options("creator", (id) => ({ label: creatorName(id), icon: () => <ActorFace type="member" id={id} name={creatorName(id)} size={18} /> })) },
      { key: "label", label: tr("teamSkills.filter.labels"), options: options("label", (id) => ({ label: labels.get(id)?.name ?? id, icon: () => <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: labels.get(id)?.color || paint.tertiary() }} /> })) },
    ].filter((dimension) => dimension.options.length > 0);
  };
  const narrowed = () => Object.values(view().filters).some((values) => values.length > 0);

  function updateView(patch: Partial<ReturnType<typeof view>>): void {
    void saveSkillListView(currentSpaceId(), { ...view(), ...patch });
  }

  function toggleSort(field: SkillSortField): void {
    const cur = view();
    const nextDir = cur.sort === field ? (cur.dir === "asc" ? "desc" : "asc") : SKILL_SORT_DEFAULT_DIR[field];
    updateView({ sort: field, dir: nextDir });
  }

  function toggleColumn(col: SkillColumnKey): void {
    const cur = view().hidden;
    const next = cur.includes(col) ? cur.filter((c) => c !== col) : [...cur, col];
    updateView({ hidden: next });
  }

  function toggleSelect(id: string): void {
    selectedIds.update((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleSelectAll(): void {
    const allIds = rows().map((s) => s.id);
    if (allIds.length > 0 && allIds.every((id) => selectedIds().includes(id))) {
      selectedIds.set([]);
    } else {
      selectedIds.set(allIds);
    }
  }

  async function attach(employeeId: string, targets: readonly TeamSkillItem[]): Promise<void> {
    const employee = spaceEmployees().find((other) => other.id === employeeId);
    if (!employee || batchBusy()) return;
    const had = new Set(skillsOf(employee).map((skill) => skill.id));
    const missing = targets.filter((skill) => !had.has(skill.id));
    if (missing.length === 0) return;
    batchBusy.set(true);
    try {
      await giveEmployeeSkillsAction(connectionMode(), credentials(), employeeId, missing, refreshCurrentCredentials);
      const now = employeeBoundSkillsById()[employeeId] ?? [];
      const added = new Set(missing.map((skill) => skill.id));
      spaceEmployees.update((list) => list.map((other) => (other.id === employeeId ? { ...other, skills: now } : other)));
      spaceSkills.update((list) => list.map((skill) => (added.has(skill.id) ? { ...skill, employee_count: (skill.employee_count ?? 0) + 1 } : skill)));
      showToast({ title: trVars("teamSkills.batch.attached", { name: nameOf(employee) }), tone: "success" });
    } catch (err) {
      reportSilentError("team.skills.attach", err);
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      batchBusy.set(false);
    }
  }

  async function handleBatchUpdate(overrideTargets?: TeamSkillItem[]): Promise<void> {
    const targets = overrideTargets ?? updatablePicked();
    if (targets.length === 0) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("team.org.skills.batchUpdateConfirm", { count: targets.length }),
      description: targets.map((s) => s.name).join(", "),
    });
    if (!ok) return;
    batchBusy.set(true);
    try {
      const results = await Promise.allSettled(
        targets.map(async (sk) => {
          if (connectionMode() === "real" && credentials()) {
            await refreshTeamSkillFromSource(credentials()!, sk.id, refreshCurrentCredentials);
          }
          return sk.id;
        }),
      );
      const okCount = results.filter((r) => r.status === "fulfilled").length;
      const failed = results.filter((r) => r.status === "rejected");
      if (okCount > 0 && connectionMode() === "real" && credentials()) {
        await refreshSpaceSkillsAction(credentials()!, currentSpaceId(), refreshCurrentCredentials).catch((err) =>
          reportSilentError("team.skills.refreshAfterImport", err),
        );
        for (const r of results) {
          if (r.status === "fulfilled") {
            void loadSkillFilesAndVersions("real", credentials(), r.value, refreshCurrentCredentials).catch((err) =>
              reportSilentError("team.skills.loadImportedFiles", err),
            );
          }
        }
      }
      if (failed.length === 0) {
        showToast({ title: trVars("team.org.skills.updatedToast", { count: okCount }), tone: "success" });
        if (!overrideTargets) selectedIds.set([]);
      } else {
        const firstErr = (failed[0] as PromiseRejectedResult).reason;
        showToast({
          title: trVars("team.emp.batch.partialError", {
            ok: okCount,
            failed: failed.length,
            reason: messageOf(firstErr),
          }),
          tone: "error",
        });
      }
    } finally {
      batchBusy.set(false);
    }
  }

  async function handleBatchDelete(overrideTargets?: TeamSkillItem[]): Promise<void> {
    const targets = overrideTargets ?? pickedSkills();
    if (targets.length === 0 || !targets.every((s) => s.can_manage !== false)) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title:
        targets.length === 1
          ? trVars("team.skills.detail.deleteSkillTitle", { name: targets[0].name })
          : trVars("team.org.skills.batchDeleteConfirm", { count: targets.length }),
      description:
        targets.length === 1
          ? trVars("team.skills.detail.deleteSkillDesc", { count: String(targets[0].employee_count ?? 0) })
          : targets.map((s) => s.name).join(", "),
      confirmLabel: tr("team.org.skills.batchDelete"),
      destructive: true,
    });
    if (!ok) return;
    batchBusy.set(true);
    try {
      const results = await Promise.allSettled(
        targets.map(async (sk) => {
          if (connectionMode() === "real" && credentials()) {
            await deleteTeamSkill(credentials()!, sk.id, refreshCurrentCredentials);
          }
          return sk.id;
        }),
      );
      const deleted = new Set<string>();
      const failed: string[] = [];
      for (const r of results) {
        if (r.status === "fulfilled") deleted.add(r.value);
        else failed.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
      }
      if (deleted.size > 0) {
        spaceSkills.set(spaceSkills().filter((s) => !deleted.has(s.id)));
        selectedIds.set(selectedIds().filter((id) => !deleted.has(id)));
      }
      if (failed.length > 0) {
        showToast({
          title: trVars("team.emp.batch.partialError", { ok: deleted.size, failed: failed.length, reason: failed[0] }),
          tone: "error",
        });
      } else {
        showToast({ title: `${tr("team.org.skills.batchDelete")} (${deleted.size})`, tone: "info" });
      }
    } finally {
      batchBusy.set(false);
    }
  }

  const openSkill = (id: string): void => void openSkillDetailAction(connectionMode(), credentials(), id, refreshCurrentCredentials);
  const rowMenu = (skill: () => TeamSkillItem): JSX.Element => (
    <>
      <AppSubmenu testID={`team-skill-attach-${skill().id}`} icon="plus" label={tr("teamSkills.detail.attachTo")} disabled={attachableEmployees().length === 0}>
        <Each of={attachableEmployees()} key={(employee) => employee.id}>
          {(employee) => {
            const has = () => skillsOf(employee()).some((other) => other.id === skill().id);
            return (
              <AppMenuItem
                testID={`team-skill-attach-${skill().id}-${employee().id}`}
                picture={() => <ActorFace type="employee" id={employee().id} name={nameOf(employee())} size={20} />}
                label={nameOf(employee())}
                disabled={has()}
                note={has() ? tr("teamSkills.batch.attachedAll") : undefined}
                onSelect={() => void attach(employee().id, [skill()])}
              />
            );
          }}
        </Each>
      </AppSubmenu>
      <If when={!isGuest() && isSkillUpdatable(skill())}>
        <AppMenuItem testID={`team-skill-update-${skill().id}`} icon="refresh-cw" label={tr("teamSkills.batch.update")} onSelect={() => void handleBatchUpdate([skill()])} />
      </If>
      <If when={!isGuest() && skill().can_manage !== false}>
        <AppMenuSeparator />
        <AppMenuItem testID={`team-skill-delete-${skill().id}`} icon="trash-2" destructive label={tr("teamSkills.detail.delete")} onSelect={() => void handleBatchDelete([skill()])} />
      </If>
    </>
  );
  /** For all that are chosen. */
  const attachOptions = (): PickerOption[] =>
    attachableEmployees().map((employee) => {
      const had = new Set(skillsOf(employee).map((skill) => skill.id));
      const has = pickedSkills().filter((skill) => had.has(skill.id)).length;
      const all = has === pickedSkills().length;
      return {
        value: employee.id,
        label: nameOf(employee),
        disabled: all,
        note: all ? tr("teamSkills.batch.attachedAll") : has > 0 ? trVars("teamSkills.batch.attachedSome", { has, total: pickedSkills().length }) : engineDisplayLabel(employee.engine),
        icon: () => <ActorFace type="employee" id={employee.id} name={nameOf(employee)} size={20} />,
      };
    });

  const nothingYet = () => spaceSkills().length === 0 && !teamSkillsError();
  const newButton = (testID: string): JSX.Element => (
    <AppMenu
      testID={`${testID}-menu`}
      popupStyle={{ width: 288 }}
      trigger={
        <Button
          testID={testID}
          hoverStyle={{ opacity: 0.9 }}
          style={{ height: 32, paddingHorizontal: SPACE["3.5"], borderRadius: RADIUS.full, backgroundColor: themeColor("lightbox-cta-bg", tokens().accentBg), flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}
        >
          <Icon name="plus" size={14} color={themeColor("lightbox-cta-fg", tokens().accentFg)} />
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("lightbox-cta-fg", tokens().accentFg) }}>{tr("teamSkills.new")}</Text>
        </Button>
      }
    >
      {SKILL_WAYS.map(({ key, icon }) => (
        <AppMenuItem
          testID={`team-skill-new-${key}`}
          icon={icon}
          label={tr(`teamSkills.create.${key}.title`)}
          about={tr(`teamSkills.create.methodHelp.${key}`)}
          onSelect={() => creating.set(key)}
        />
      ))}
    </AppMenu>
  );

  return (
    <If
      when={activeSkill()}
      else={
        <View style={{ gap: SPACE["4"], width: "100%" }}>
          <If when={creating()}>
            {(way) => <TeamCreateSkillDialog spaceId={currentSpaceId()} way={way()} onClose={() => creating.set(null)} onCreated={openSkill} />}
          </If>
          {/* Upstream SkillsPage 68px List Header: `<BookOpen> Skills  1个` | `+ 新建 Skill` */}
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
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
              <Icon name="book-open-text" size={18} color={themeColor("settings-section-desc", tokens().textSecondary)} />
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"] }}>
                <Text
                  style={{
                    fontSize: FONT.lg,
                    fontWeight: WEIGHT.medium,
                    lineHeight: 20,
                    color: themeColor("msg-assistant-text", tokens().textPrimary),
                  }}
                >
                  {tr("team.nav.skills")}
                </Text>
                <Text
                  testID="team-skills-header-count"
                  style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}
                >
                  {isAwaited("skills") ? "" : trVars("team.skills.list.count", { count: String(rows().length) })}
                </Text>
              </View>
            </View>

            <If when={!isGuest() && !nothingYet()}>{newButton("team-skill-new-toggle")}</If>
          </View>

          {/* Toolbar: Pill Search (left 288pt) + `筛选` popover + `↓ 更新时间` Display/Sort popover (right) */}
          <If when={spaceSkills().length > 0}>
            <View style={{ gap: SPACE["2"] }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
                {/* Rounded pill search box */}
                <View
                  style={{
                    width: 288,
                    height: 34,
                    paddingHorizontal: SPACE["3.5"],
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
                      testID="team-skill-search"
                      value={query()}
                      placeholder={tr("team.org.skills.search")}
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

                <If when={rows().length !== spaceSkills().length}>
                  <Text testID="team-skill-filtered-count" style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {`${rows().length} / ${spaceSkills().length}`}
                  </Text>
                </If>
                <View style={{ flex: 1 }} />
                <ListFilterButton
                  testID="team-skill-filter"
                  dimensions={dimensions()}
                  chosen={view().filters}
                  onToggle={(key, value) => updateView({ filters: toggleFilter(view().filters, key, value) })}
                  onClear={() => updateView({ filters: {} })}
                />
                <ListDisplayButton
                  testID="team-skill-display"
                  sorts={SKILL_SORTS.map((value) => ({ value, label: tr(`teamSkills.table.${value}`) }))}
                  sort={view().sort}
                  dir={view().dir}
                  onSort={(sort) => updateView({ sort, dir: SKILL_SORT_DEFAULT_DIR[sort] })}
                  onDir={(dir) => updateView({ dir })}
                  columns={SKILL_COLUMNS.map((value) => ({ value, label: tr(`teamSkills.table.${value}`) }))}
                  hidden={view().hidden}
                  onToggleColumn={toggleColumn}
                />
              </View>
            </View>
          </If>

          {/* Load Error Banner */}
          <TeamLoadErrorBanner
            testID="team-skills-error"
            error={teamSkillsError()}
            onRetry={
              connectionMode() === "real" && credentials() && currentSpaceId()
                ? () => void loadRealTeamDomain(credentials()!, currentSpaceId(), refreshCurrentCredentials)
                : undefined
            }
          />

          {/* Rounded Multi-Column Table Card matching Electron SkillsPage.tsx */}
          <View
            testID="team-skills-panel"
            style={{ gap: SPACE["3"] }}
          >
            <If
              when={rows().length > 0}
              else={
                teamSkillsError() ? null : isAwaited("skills") ? (
                  <SkeletonRows testID="team-skills-loading" rows={6} />
                ) : spaceSkills().length === 0 ? (
                  <TeamEmptyState
                    icon="book-open-text"
                    title={tr("team.org.skills.empty")}
                    hint={tr("team.org.skills.emptyDesc")}
                    action={isGuest() ? undefined : newButton("team-skill-new-first")}
                    compact
                  />
                ) : (
                  <TeamNoMatches
                    title={tr("team.org.skills.noMatch")}
                    hasSearch={Boolean(query().trim())}
                    hasFilters={narrowed()}
                    onReset={() => {
                      query.set("");
                      updateView({ filters: {} });
                    }}
                  />
                )
              }
            >
              <SkillsTable
                rows={rows()}
                holders={holders()}
                hidden={view().hidden}
                sort={view().sort}
                dir={view().dir}
                chosen={selectedIds()}
                onSort={toggleSort}
                onChoose={toggleSelect}
                onChooseAll={toggleSelectAll}
                onOpen={(skill) => openSkill(skill.id)}
                menu={rowMenu}
              />
            </If>

            {/* Floating BatchBar */}
            <If when={selectedIds().length > 0}>
              <View
                testID="team-skill-batch-bar"
                style={{
                  padding: SPACE["3"],
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  gap: SPACE["2"],
                  boxShadow: themeShadow("menu"),
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE["2"] }}>
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {trVars("team.org.skills.selectedCount", { count: selectedIds().length })}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE["1.5"] }}>
                    <OptionsPicker
                      testID="team-skill-attach"
                      open={attachOpen()}
                      onOpenChange={(open) => attachOpen.set(open && attachableEmployees().length > 0)}
                      placement="top"
                      width={320}
                      options={attachOptions()}
                      selected=""
                      onSelect={(id) => void attach(id, pickedSkills())}
                      trigger={<PillButton testID="team-skill-batch-attach" size="sm" icon="plus" label={tr("teamSkills.detail.attachTo")} disabled={batchBusy() || attachableEmployees().length === 0} reason={tr("teamSkills.batch.attachNone")} />}
                    />
                    <Button
                      testID="team-skill-batch-update"
                      disabled={batchBusy() || updatablePicked().length === 0}
                      onPress={() => void handleBatchUpdate()}
                      style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: 5, borderRadius: RADIUS.md, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {`${tr("team.org.skills.batchUpdate")} (${updatablePicked().length})`}
                      </Text>
                    </Button>
                    <Button
                      testID="team-skill-batch-delete"
                      disabled={batchBusy() || !allDeletable()}
                      onPress={() => void handleBatchDelete()}
                      style={{
                        paddingHorizontal: SPACE["2.5"],
                        paddingVertical: 5,
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("error-border", tokens().destructive),
                        backgroundColor: themeColor("error-bg", tokens().surfaceElevated),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                        {tr("team.org.skills.batchDelete")}
                      </Text>
                    </Button>
                    <Button onPress={() => selectedIds.set([])} style={{ paddingHorizontal: SPACE["2"], paddingVertical: 5 }}>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {tr("team.emp.batch.clear")}
                      </Text>
                    </Button>
                  </View>
                </View>

              </View>
            </If>
          </View>
        </View>
      }
    >
      {(skill) => (
        <SkillDetailSection
          skill={skill}
          isGuest={isGuest}
          cardStyle={props.cardStyle}
          inputStyle={props.inputStyle}
        />
      )}
    </If>
  );
}
