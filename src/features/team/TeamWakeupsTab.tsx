/**
 * [INPUT]:  Active space wakeups (`fetchSpaceWakeups`), `spaceWakeupEnabled`, `spaceEmployees`,
 *           `WakeupCreatePopover`, and `wakeupCreateModel`.
 * [OUTPUT]: Workspace Wakeups Inventory Tab matching Electron 2.2.1 (`#84` space default rule banner +
 *           3 scope tabs + 3 filter dropdowns + search + `+ 新建唤醒` + empty card; delegates `#85–#90`
 *           2-step creation to `WakeupCreatePopover` and re-exports `buildTeamWakeupPayload`).
 * [POS]:    Team Autopilots → Wakeups tab (`src/features/team/TeamWakeupsTab.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { effect, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSpace,
  activeSpaceId,
  activeTeamNav,
  connectionMode,
  credentials,
  openIssue,
  refreshCurrentCredentials,
  openTeamSpaceSettings,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { spaceWakeupEnabled } from "../../state/teamP1Store";
import { spaceEmployees, wakeupsRefreshRev, bumpWakeupsRefreshRev } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  disableIssueWakeup,
  enableIssueWakeup,
  fetchIssueWakeups,
  fetchSpaceWakeups,
  patchIssueWakeupInstruction,
  type TeamSpaceWakeupRow,
  type TeamWakeupScope,
} from "../../transport/teamClient";
import { updateIssueChildDoneWakeup } from "../../transport/teamP2/issuesInboxApi";
import type { WakeupCondition, WakeupPreview } from "../../transport/team/wakeupCuesApi";
import { describeTrigger } from "./wakeupText";
import { resolveActorName } from "../../team/spaceCatalog";
import { TeamWakeupRowCard, TeamWakeupsPagination } from "./TeamWakeupRowCard";
import { WakeupCreatePopover } from "./WakeupCreatePopover";
import { matchesText } from "../../utils/pinyin";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
export { buildTeamWakeupPayload } from "./wakeupCreateModel";

const PAGE_SIZE = 50;

const WAKEUP_SCOPES: readonly TeamWakeupScope[] = ["active", "paused", "ended"];

const DEMO_WAKEUPS: TeamSpaceWakeupRow[] = [
  {
    id: "wk-demo-1",
    issue_id: "iss-101",
    issue_identifier: "BEA-101",
    issue_title: "Migrate Solo P1 interactive components",
    employee_id: "emp-amadeus",
    employee_name: "Amadeus (数字员工)",
    kind: "cron",
    source: "member",
    group: "active",
    enabled: true,
    next_fire_at: "2026-12-14T02:00:00Z",
    instruction: "Run daily parity regression scan",
  },
];

/** Optional demo override (used by Batch 8 visual capture to show clean empty state `#84–#90`). */
export const spaceWakeupsDemoOverride = signal<TeamSpaceWakeupRow[] | null>(null);

export function TeamWakeupsTab(props: {
  cardStyle: () => Record<string, unknown>;
  inputStyle: () => Record<string, unknown>;
  onTotalChange?: (total: number) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const currentSpaceId = resolveActiveSpaceId;

  const wakeupScope = signal<TeamWakeupScope>("active");
  const wakeupSearch = signal("");
  const sourceFilter = signal<"all" | "member" | "employee" | "system">("all");
  const triggerFilter = signal<"all" | "event" | "at" | "recurring">("all");
  const empFilter = signal<string>("");
  const serverEmployees = signal<Array<{ id: string; name: string }>>([]);
  const offset = signal(0);
  const totalCount = signal(0);
  const selectedIds = signal<string[]>([]);
  const filterMenu = signal<"source" | "trigger" | "emp" | null>(null);
  const editingRowId = signal<string | null>(null);
  const editingDraft = signal("");
  const editingRev = signal<number | undefined>(undefined);
  const editingBusy = signal(false);

  async function openRowInstructionEditor(w: TeamSpaceWakeupRow): Promise<void> {
    editingRowId.set(w.id);
    editingDraft.set(w.instruction ?? "");
    editingRev.set(w.revision);
    if (connectionMode() === "real" && credentials() && w.issue_id) {
      try {
        const list = await fetchIssueWakeups(credentials()!, w.issue_id, refreshCurrentCredentials);
        const fresh = list.find((item) => item.id === w.id);
        if (fresh && editingRowId() === w.id) {
          editingDraft.set(fresh.instruction ?? w.instruction ?? "");
          editingRev.set(fresh.revision);
        }
      } catch (err) {
        reportSilentError("team.wakeups.loadFreshForEdit", err);
      }
    }
  }

  async function saveRowInstruction(w: TeamSpaceWakeupRow): Promise<void> {
    const next = editingDraft().trim();
    if (!next || editingBusy()) return;
    editingBusy.set(true);
    try {
      if (connectionMode() === "real" && credentials()) {
        await patchIssueWakeupInstruction(
          credentials()!,
          w.issue_id,
          w.id,
          { instruction: next, ...(editingRev() !== undefined ? { revision: editingRev() } : {}) },
          refreshCurrentCredentials,
        );
      } else {
        spaceWakeupsDemoOverride.set(
          demoList().map((row) => (row.id === w.id ? { ...row, instruction: next } : row)),
        );
      }
      editingRowId.set(null);
      bumpWakeupsRefreshRev();
      showToast({ title: tr("team.wakeups.instructionSaved"), tone: "success" });
      await loadWakeups();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      editingBusy.set(false);
    }
  }

  async function rearmEndedRule(w: TeamSpaceWakeupRow): Promise<void> {
    if (connectionMode() !== "real" || !credentials()) {
      spaceWakeupsDemoOverride.set(
        demoList().map((row) => (row.id === w.id ? { ...row, enabled: true, group: "active" } : row)),
      );
      return;
    }
    try {
      await enableIssueWakeup(
        credentials()!,
        w.issue_id,
        w.id,
        { rearm: true, revision: w.revision },
        refreshCurrentCredentials,
      );
      bumpWakeupsRefreshRev();
      showToast({ title: tr("team.wakeups.rearmed"), tone: "success" });
      await loadWakeups();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  const canManageSpace = () => {
    const role = activeSpace()?.role;
    return role === "owner" || role === "admin" || connectionMode() === "demo";
  };

  const demoList = () => spaceWakeupsDemoOverride() ?? DEMO_WAKEUPS;
  const wakeupRows = signal<TeamSpaceWakeupRow[]>(connectionMode() === "demo" ? demoList() : []);
  const wakeupCounts = signal<Record<TeamWakeupScope, number>>(
    connectionMode() === "demo"
      ? {
          active: demoList().filter((w) => w.group === "active").length,
          paused: demoList().filter((w) => w.group === "paused").length,
          ended: demoList().filter((w) => w.group === "ended").length,
        }
      : { active: 0, paused: 0, ended: 0 },
  );
  const wakeupError = signal<string | null>(null);

  let wakeupsSeq = 0;
  let wakeupDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSearchText = "";

  function matchesWakeupFilters(w: TeamSpaceWakeupRow): boolean {
    if (sourceFilter() !== "all") {
      const src = w.system_rule ? "system" : (w.source ?? "member");
      if (src !== sourceFilter()) return false;
    }
    if (triggerFilter() === "at" && w.kind !== "at") return false;
    if (triggerFilter() === "recurring" && w.kind !== "cron" && w.kind !== "every") return false;
    if (triggerFilter() === "event" && w.kind !== "event") return false;
    if (empFilter() && w.employee_id !== empFilter()) return false;
    return true;
  }

  function clearFilters(): void {
    sourceFilter.set("all");
    triggerFilter.set("all");
    empFilter.set("");
    wakeupSearch.set("");
    offset.set(0);
  }

  const hasAnyFilter = () =>
    sourceFilter() !== "all" || triggerFilter() !== "all" || Boolean(empFilter()) || Boolean(wakeupSearch().trim());

  async function toggleRowRule(w: TeamSpaceWakeupRow, enable: boolean): Promise<void> {
    if (connectionMode() === "demo" || !credentials()) {
      spaceWakeupsDemoOverride.set(
        demoList().map((row) =>
          row.id === w.id ? { ...row, enabled: enable, group: enable ? "active" : "paused" } : row,
        ),
      );
      return;
    }
    try {
      if (w.system_rule === "child_done") {
        await updateIssueChildDoneWakeup(credentials()!, w.issue_id, { enabled: enable }, refreshCurrentCredentials);
      } else if (enable) {
        await enableIssueWakeup(credentials()!, w.issue_id, w.id, { revision: w.revision }, refreshCurrentCredentials);
      } else {
        await disableIssueWakeup(credentials()!, w.issue_id, w.id, refreshCurrentCredentials);
      }
      bumpWakeupsRefreshRev();
      await loadWakeups();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  function handleBatchDisable(): void {
    const ids = selectedIds();
    if (ids.length === 0) return;
    void requestConfirm({
      title: trVars("team.wakeups.batchDisableConfirm", { count: ids.length }),
      confirmLabel: tr("team.wakeups.disable"),
      destructive: true,
    }).then((ok) => {
      if (!ok) return;
      void (async () => {
        const rows = wakeupRows().filter((r) => ids.includes(r.id));
        const remaining: string[] = [];
        for (const row of rows) {
          try {
            if (connectionMode() === "real" && credentials()) {
              if (row.system_rule === "child_done") {
                await updateIssueChildDoneWakeup(credentials()!, row.issue_id, { enabled: false }, refreshCurrentCredentials);
              } else {
                await disableIssueWakeup(credentials()!, row.issue_id, row.id, refreshCurrentCredentials);
              }
            }
          } catch (err) {
            remaining.push(row.id);
            reportSilentError("team.wakeups.batchDisable", err);
          }
        }
        selectedIds.set(remaining);
        bumpWakeupsRefreshRev();
        await loadWakeups();
      })();
    });
  }

  function rowRuleText(w: TeamSpaceWakeupRow): string {
    if (w.system_rule === "child_done") return tr("team.wakeups.childDoneTitle");
    const preview: WakeupPreview = {
      id: w.id,
      kind: (w.kind === "at" || w.kind === "cron" || w.kind === "every" ? w.kind : "event") as WakeupPreview["kind"],
      employee_name: w.employee_name ?? "",
      cron_expression: w.cron_expression ?? null,
      timezone: w.timezone ?? undefined,
      interval_seconds: w.interval_seconds ?? null,
      next_fire_at: w.next_fire_at ?? null,
      event_types: w.event_types,
      condition: (w.condition as WakeupCondition | null | undefined) ?? null,
      filter_actor_type: w.filter_actor_type ?? null,
      filter_actor_id: w.filter_actor_id ?? null,
      filter_employee_name: w.filter_employee_id
        ? resolveActorName(currentSpaceId(), "employee", w.filter_employee_id, w.filter_employee_id)
        : undefined,
    };
    return describeTrigger(preview, {
      actor: (t, id) => resolveActorName(currentSpaceId(), t as "member", id, id),
      status: (k) => k,
      label: (id) => id,
      property: (id, v) => ({ name: id, value: String(v) }),
    });
  }

  async function loadWakeups(): Promise<void> {
    const sp = currentSpaceId();
    if (!sp) return;
    const seq = ++wakeupsSeq;
    if (connectionMode() === "demo" || !credentials()) {
      const base = demoList();
      const q = wakeupSearch().trim().toLowerCase();
      const sc = wakeupScope();
      const filtered = base.filter((w) => {
        if (w.group !== sc) return false;
        if (!matchesWakeupFilters(w)) return false;
        if (
          q &&
          !(w.issue_title ?? "").toLowerCase().includes(q) &&
          !(w.issue_identifier ?? "").toLowerCase().includes(q) &&
          !matchesText(w.employee_name, q) &&
          !(w.instruction ?? "").toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
      wakeupRows.set(filtered.slice(offset(), offset() + PAGE_SIZE));
      totalCount.set(filtered.length);
      wakeupCounts.set({
        active: base.filter((w) => w.group === "active").length,
        paused: base.filter((w) => w.group === "paused").length,
        ended: base.filter((w) => w.group === "ended").length,
      });
      props.onTotalChange?.(filtered.length);
      wakeupError.set(null);
      return;
    }
    try {
      const res = await fetchSpaceWakeups(
        credentials()!,
        sp,
        {
          scope: wakeupScope(),
          offset: offset(),
          limit: PAGE_SIZE,
          search: wakeupSearch().trim() || undefined,
          kind: triggerFilter() !== "all" ? triggerFilter() : undefined,
          source: sourceFilter() !== "all" ? sourceFilter() : undefined,
          employee_id: empFilter() || undefined,
        },
        refreshCurrentCredentials,
      );
      if (seq !== wakeupsSeq || currentSpaceId() !== sp) return;
      wakeupRows.set(res.items);
      totalCount.set(res.total);
      wakeupCounts.set(res.counts);
      if (res.employees.length > 0) serverEmployees.set(res.employees);
      props.onTotalChange?.(res.total);
      wakeupError.set(null);
    } catch (err) {
      if (seq !== wakeupsSeq || currentSpaceId() !== sp) return;
      reportSilentError("features.team.TeamWakeupsTab.loadWakeups", err);
      wakeupRows.set([]);
      wakeupError.set(messageOf(err));
    }
  }

  effect(() => {
    void currentSpaceId();
    void wakeupScope();
    void sourceFilter();
    void triggerFilter();
    void empFilter();
    void wakeupsRefreshRev();
    void spaceWakeupsDemoOverride();
    void offset();
    const q = wakeupSearch();
    const searchChanged = q !== lastSearchText;
    lastSearchText = q;
    if (wakeupDebounceTimer) {
      clearTimeout(wakeupDebounceTimer);
      wakeupDebounceTimer = null;
    }
    if (searchChanged && connectionMode() === "real") {
      wakeupDebounceTimer = setTimeout(() => {
        wakeupDebounceTimer = null;
        void loadWakeups();
      }, 250);
    } else {
      let alive = true;
      queueMicrotask(() => {
        if (alive) void loadWakeups();
      });
      return () => {
        alive = false;
      };
    }
  });

  const empOptions = (): Array<{ id: string; name: string }> => {
    const map = new Map<string, string>();
    for (const e of serverEmployees()) map.set(e.id, e.name);
    for (const e of spaceEmployees()) {
      if (!e.archived_at && e.status !== "archived") {
        map.set(e.id, e.display_name || e.name);
      } else if (!map.has(e.id)) {
        map.set(e.id, e.display_name || e.name);
      }
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  };

  const filterPillStyle = (active: boolean) => ({
    height: 30,
    paddingHorizontal: SPACE["3"],
    borderRadius: RADIUS.lg,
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
    <View testID="team-wakeups-tab" style={{ gap: SPACE["3"] }}>
      {/* Space Default Rule Card (`子任务结束时 / 空间默认开启` | `打开唤醒设置`, `#84`) */}
      <View
        testID="team-wakeups-default-card"
        style={{
          paddingHorizontal: SPACE["4"],
          paddingVertical: SPACE["3"],
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("settings-theme-card-border", tokens().borderSubtle),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["3"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2.5"] }}>
          <View style={{ paddingTop: 2 }}>
            <Icon name="list-checks" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
          </View>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.wakeups.defaultRuleTitle")}
            </Text>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {spaceWakeupEnabled()
                ? tr("team.wakeups.defaultRuleEnabled")
                : tr("team.wakeups.defaultRuleDisabled")}
            </Text>
          </View>
        </View>
        <If when={canManageSpace()}>
          <Button
            testID="team-wakeups-open-settings"
            onPress={() => {
              openTeamSpaceSettings(activeSpaceId(), "wakeups");
            }}
            hoverStyle={{ opacity: 0.78 }}
            style={{ paddingVertical: SPACE["1"], paddingHorizontal: SPACE["2"] }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.wakeups.openSettings")}
            </Text>
          </Button>
        </If>
      </View>

      {/* Row 1: Scope Tabs (left) + 3 Filter Dropdowns (right) (`#84`) */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE["2"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
          {WAKEUP_SCOPES.map((sc) => {
            const active = () => wakeupScope() === sc;
            const key =
              sc === "active"
                ? "team.wakeups.scopeActive"
                : sc === "paused"
                  ? "team.org.ap.wakeupsPaused"
                  : "team.org.ap.wakeupsEnded";
            return (
              <Button
                testID={`team-wakeups-scope-${sc}`}
                onPress={() => wakeupScope.set(sc)}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 28,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.lg,
                  backgroundColor: active()
                    ? themeColor("surface-chip", tokens().surfaceChip)
                    : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: active() ? WEIGHT.medium : WEIGHT.normal,
                    color: active()
                      ? themeColor("text-primary", tokens().textPrimary)
                      : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {tr(key)}
                </Text>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {String(wakeupCounts()[sc])}
                </Text>
              </Button>
            );
          })}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <AppPopover
            open={filterMenu() === "source"}
            onOpenChange={({ open }) => filterMenu.set(open ? "source" : null)}
            placement="bottom"
            align="end"
            popupStyle={{ width: 152, padding: SPACE["1.5"] }}
            trigger={
              <Button testID="team-wakeups-filter-source" style={filterPillStyle(sourceFilter() !== "all")}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {sourceFilter() === "member"
                    ? tr("team.wakeups.sourceMember")
                    : sourceFilter() === "employee"
                      ? tr("team.wakeups.sourceEmployee")
                      : sourceFilter() === "system"
                        ? tr("team.wakeups.sourceSystem")
                        : tr("team.wakeups.sourceAll")}
                </Text>
                <Icon name="chevron-down" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
              </Button>
            }
          >
            <View style={{ gap: 2 }}>
              {(["all", "member", "employee", "system"] as const).map((s) => (
                <Button
                  onPress={() => {
                    sourceFilter.set(s);
                    offset.set(0);
                    filterMenu.set(null);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {s === "all"
                      ? tr("team.wakeups.sourceAll")
                      : s === "member"
                        ? tr("team.wakeups.sourceMember")
                        : s === "employee"
                          ? tr("team.wakeups.sourceEmployee")
                          : tr("team.wakeups.sourceSystem")}
                  </Text>
                </Button>
              ))}
            </View>
          </AppPopover>

          <AppPopover
            open={filterMenu() === "trigger"}
            onOpenChange={({ open }) => filterMenu.set(open ? "trigger" : null)}
            placement="bottom"
            align="end"
            popupStyle={{ width: 144, padding: SPACE["1.5"] }}
            trigger={
              <Button testID="team-wakeups-filter-trigger" style={filterPillStyle(triggerFilter() !== "all")}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {triggerFilter() === "event"
                    ? tr("team.wakeups.triggerEvent")
                    : triggerFilter() === "at"
                      ? tr("team.wakeups.triggerAt")
                      : triggerFilter() === "recurring"
                        ? tr("team.wakeups.triggerRecurring")
                        : tr("team.wakeups.triggerAll")}
                </Text>
                <Icon name="chevron-down" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
              </Button>
            }
          >
            <View style={{ gap: 2 }}>
              {(["all", "event", "at", "recurring"] as const).map((t) => (
                <Button
                  onPress={() => {
                    triggerFilter.set(t);
                    offset.set(0);
                    filterMenu.set(null);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {t === "all"
                      ? tr("team.wakeups.triggerAll")
                      : t === "event"
                        ? tr("team.wakeups.triggerEvent")
                        : t === "at"
                          ? tr("team.wakeups.triggerAt")
                          : tr("team.wakeups.triggerRecurring")}
                  </Text>
                </Button>
              ))}
            </View>
          </AppPopover>

          <AppPopover
            open={filterMenu() === "emp"}
            onOpenChange={({ open }) => filterMenu.set(open ? "emp" : null)}
            placement="bottom"
            align="end"
            popupStyle={{ width: 176, padding: SPACE["1.5"] }}
            trigger={
              <Button testID="team-wakeups-filter-emp" style={filterPillStyle(Boolean(empFilter()))}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {empFilter()
                    ? (empOptions().find((e) => e.id === empFilter())?.name ?? tr("team.wakeups.empAll"))
                    : tr("team.wakeups.empAll")}
                </Text>
                <Icon name="chevron-down" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
              </Button>
            }
          >
            <View style={{ gap: 2 }}>
              <Button
                onPress={() => {
                  empFilter.set("");
                  offset.set(0);
                  filterMenu.set(null);
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.wakeups.empAll")}
                </Text>
              </Button>
              <Each of={empOptions()} key={(e) => e.id}>
                {(emp) => (
                  <Button
                    onPress={() => {
                      empFilter.set(emp().id);
                      offset.set(0);
                      filterMenu.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center", alignItems: "flex-start" }}
                  >
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {emp().name}
                    </Text>
                  </Button>
                )}
              </Each>
            </View>
          </AppPopover>
        </View>
      </View>

      {/* Row 2: Search Input + `+ 新建唤醒` 2-Step Popover (`#84–#90`) */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
        <View
          style={{
            width: 196,
            height: 32,
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1.5"],
          }}
        >
          <Icon name="search" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Input
              autoCorrect={false}
              testID="team-wakeups-search"
              value={wakeupSearch()}
              placeholder={tr("team.wakeups.searchPlaceholder")}
              onChange={({ value }) => wakeupSearch.set(value)}
              style={{
                borderWidth: 0,
                paddingHorizontal: 0,
                paddingVertical: 0,
                backgroundColor: "transparent",
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
                placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
              }}
            />
          </View>
        </View>

        <WakeupCreatePopover
          onDemoCreated={(row) => spaceWakeupsDemoOverride.set([row, ...demoList()])}
          onRefresh={() => void loadWakeups()}
        />
        <If when={selectedIds().length > 0}>
          <Button
            testID="team-wakeups-batch-disable"
            onPress={handleBatchDisable}
            style={{
              height: 30,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.lg,
              borderWidth: 1,
              borderColor: themeColor("error-border", tokens().destructive),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("error-fg", tokens().destructive) }}>
              {trVars("team.wakeups.batchDisable", { count: selectedIds().length })}
            </Text>
          </Button>
        </If>
      </View>

      <If when={Boolean(wakeupError())}>
        <View
          testID="team-wakeups-error"
          style={{
            ...props.cardStyle(),
            borderColor: themeColor("error-border", tokens().destructive),
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text style={{ fontSize: FONT["13"], color: themeColor("error-fg", tokens().destructive) }}>
            {wakeupError() ?? ""}
          </Text>
          <Button
            onPress={() => void loadWakeups()}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: 4,
              borderRadius: RADIUS.sm,
              backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.org.usage.retry")}
            </Text>
          </Button>
        </View>
      </If>

      <If
        when={wakeupRows().length > 0}
        else={
          <If when={!wakeupError()}>
            <View
              testID="team-wakeups-empty-card"
              style={{
                minHeight: 74,
                borderRadius: RADIUS.xl,
                borderWidth: 1,
                borderColor: themeColor("settings-theme-card-border", tokens().borderSubtle),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.wakeups.emptyCard")}
              </Text>
              <If when={hasAnyFilter()}>
                <Button
                  testID="team-wakeups-clear-filters"
                  onPress={clearFilters}
                  style={{
                    marginTop: SPACE["2"],
                    paddingHorizontal: SPACE["3"],
                    paddingVertical: 4,
                    borderRadius: RADIUS.md,
                    backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.wakeups.clearFilters")}
                  </Text>
                </Button>
              </If>
            </View>
          </If>
        }
      >
        <View style={{ gap: SPACE["2"] }}>
          <Each of={wakeupRows()} key={(w) => w.id}>
            {(w) => (
              <TeamWakeupRowCard
                row={w}
                scope={wakeupScope}
                checked={() => selectedIds().includes(w().id)}
                cardStyle={props.cardStyle}
                ruleText={() => rowRuleText(w())}
                editingRowId={editingRowId}
                editingDraft={editingDraft}
                editingBusy={editingBusy}
                onToggleCheck={() =>
                  selectedIds.update((prev) =>
                    prev.includes(w().id) ? prev.filter((id) => id !== w().id) : [...prev, w().id],
                  )
                }
                onOpenIssue={(issueId) => {
                  activeTeamNav.set("issues");
                  void openIssue(issueId);
                }}
                onOpenEditor={openRowInstructionEditor}
                onSaveInstruction={saveRowInstruction}
                onRearmEndedRule={rearmEndedRule}
                onToggleRule={toggleRowRule}
              />
            )}
          </Each>
          <TeamWakeupsPagination offset={offset} pageSize={PAGE_SIZE} totalCount={totalCount} />
        </View>
      </If>
    </View>
  );
}
