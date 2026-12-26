import { Text, View, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { spaceMembers } from "../../state/teamSpaceSettingsStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamEmployeeDetail } from "../../transport/types";
import {
  EmployeeSparkline,
  formatCreatedDate,
  formatLastActiveLabel,
} from "./EmployeeListControls";
import { SelectMark, TableCard, rowWidth } from "./ListTools";
import { TeamAvatarBadge, TeamNoMatches } from "./TeamNavBits";
import { EmployeeContextMenu, EmployeeMenu } from "./employees/EmployeeMenu";
import {
  EMP_COLUMN_KEYS,
  EMP_ROW_HEIGHT,
  engineDisplayLabel,
  isEmployeeArchived,
  workloadOf,
  type EmployeeColumnKey,
  type EmployeeListRow,
  type EmployeeListViewPrefs,
  type EmployeeSortField,
} from "./employeesChatModel";

function accessIconName(access?: string): IconName {
  if (access === "private") return "lock";
  if (access === "members") return "users";
  return "globe";
}

/** Upstream `COLUMN_PX`; the name and the engine share what is left. */
const COLUMN_WIDTH: Record<EmployeeColumnKey, number> = { workload: 104, owner: 120, engine: 140, access: 100, lastActive: 88, runs: 64, activity: 72, created: 96 };
const [SELECT_WIDTH, NAME_WIDTH, MENU_WIDTH] = [16, 200, 32];

/**
 * Upstream `EmployeesPage.tsx:354-479` full multi-column table card:
 *   `[ ] | 数字员工 | 工作负载 | 所有者 | 引擎 / 模型 | 谁能用 | 最近活跃 | 运行次数 | 活动（7 天） | 创建时间 | [⋯]`
 * Column widths match upstream `COLUMN_PX`:
 *   workload=104, owner=120, engine=minmax(140,1fr), access=100, lastActive=88, runs=64, activity=72, created=96, menu=32.
 * Where they do not fit, the rows scroll sideways in the card.
 */
export function EmployeeTableCard(props: {
  rows: () => EmployeeListRow[];
  listView: () => EmployeeListViewPrefs;
  selectedIds: () => string[];
  allActiveRuns: () => Array<{ employee_id?: string; status: string }>;
  noMatchText: () => string;
  hasFilters: () => boolean;
  hasSearch: () => boolean;
  onResetFilters: () => void;
  onToggleSort: (field: EmployeeSortField) => void;
  onToggleSelect: (id: string) => void;
  onManage: (id: string) => void;
  /** All rows shown, or none. */
  onToggleAll: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const headerPointed = signal(false);
  const allChosen = () => props.rows().length > 0 && props.rows().every((row) => props.selectedIds().includes(row.employee.id));
  const ownerAvatar = (ownerId?: string) => spaceMembers().find((member) => member.user_id === ownerId)?.avatar;
  const tableWidth = signal(0);
  // Upstream EmployeesPage.tsx:56 (`WIDE_TABLE = 760`): narrow windows keep Name + Workload + Engine/Model (`#69`).
  const isNarrowTable = () => tableWidth() > 0 && tableWidth() < 760;
  const showCheckboxCol = () => !isNarrowTable() || props.selectedIds().length > 0;
  const isColVisible = (k: EmployeeColumnKey) =>
    (!isNarrowTable() || k === "workload" || k === "engine") && !props.listView().hidden.includes(k);

  const minWidth = () =>
    rowWidth([...(showCheckboxCol() ? [SELECT_WIDTH] : []), NAME_WIDTH, ...EMP_COLUMN_KEYS.filter(isColVisible).map((column) => COLUMN_WIDTH[column]), MENU_WIDTH]);

  const sortArrow = (field: EmployeeSortField) =>
    props.listView().sortField === field
      ? props.listView().sortDirection === "asc"
        ? " ↑"
        : " ↓"
      : "";

  return (
    <TableCard testID="team-employees-list" width={tableWidth} minWidth={minWidth()}>
      {/* Full upstream column header row */}
      <View
        testID="team-employees-table-header"
        onMouseEnter={() => headerPointed.set(true)}
        onMouseLeave={() => headerPointed.set(false)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["3"],
          paddingHorizontal: SPACE["4"],
          paddingVertical: SPACE["2"],
          borderBottomWidth: 1,
          borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
        }}
      >
        <If when={showCheckboxCol()}>
          <SelectMark testID="team-emp-select-all" label={tr("teamEmployees.batch.selectAll")} on={allChosen()} shown={headerPointed() || props.selectedIds().length > 0} onPress={props.onToggleAll} />
        </If>
        <Button
          testID="team-emp-header-sort-name"
          onPress={() => props.onToggleSort("name")}
          style={{ flex: 2, minWidth: NAME_WIDTH, alignItems: "flex-start" }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.normal, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {`${tr("team.emp.col.employee")}${sortArrow("name")}`}
          </Text>
        </Button>
        <If when={isColVisible("workload")}>
          <Text style={{ width: COLUMN_WIDTH.workload, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {tr("team.emp.col.workload")}
          </Text>
        </If>
        <If when={isColVisible("owner")}>
          <Text style={{ width: COLUMN_WIDTH.owner, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {tr("team.emp.col.owner")}
          </Text>
        </If>
        <If when={isColVisible("engine")}>
          <Text style={{ flex: 1, minWidth: COLUMN_WIDTH.engine, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {tr("team.emp.col.engine")}
          </Text>
        </If>
        <If when={isColVisible("access")}>
          <Text style={{ width: COLUMN_WIDTH.access, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {tr("team.emp.col.access")}
          </Text>
        </If>
        <If when={isColVisible("lastActive")}>
          <Button onPress={() => props.onToggleSort("lastActive")} style={{ width: COLUMN_WIDTH.lastActive, flexShrink: 0, alignItems: "flex-start" }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
              {`${tr("team.emp.col.lastActive")}${sortArrow("lastActive")}`}
            </Text>
          </Button>
        </If>
        <If when={isColVisible("runs")}>
          <Button onPress={() => props.onToggleSort("runs")} style={{ width: COLUMN_WIDTH.runs, flexShrink: 0, alignItems: "flex-end" }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
              {`${tr("team.emp.col.runs")}${sortArrow("runs")}`}
            </Text>
          </Button>
        </If>
        <If when={isColVisible("activity")}>
          <Text style={{ width: COLUMN_WIDTH.activity, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {tr("team.emp.col.activity")}
          </Text>
        </If>
        <If when={isColVisible("created")}>
          <Button onPress={() => props.onToggleSort("created")} style={{ width: COLUMN_WIDTH.created, flexShrink: 0, alignItems: "flex-start" }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
              {`${tr("team.emp.col.created")}${sortArrow("created")}`}
            </Text>
          </Button>
        </If>
        <View style={{ width: MENU_WIDTH, flexShrink: 0 }} />
      </View>

      <If
        when={props.rows().length > 0}
        else={
          <TeamNoMatches
            testID="team-emp-no-matches"
            title={tr("team.emp.noMatchTitle")}
            hint={props.noMatchText()}
            hasFilters={props.hasFilters()}
            hasSearch={props.hasSearch()}
            onReset={props.onResetFilters}
          />
        }
      >
        <Each of={props.rows()} key={(r) => r.employee.id}>
          {(row, idx) => {
            const emp = (): TeamEmployeeDetail => row().employee;
            const archived = () => isEmployeeArchived(emp());
            const wl = () => workloadOf(props.allActiveRuns(), emp().id);
            const checked = () => props.selectedIds().includes(emp().id);
            const pointed = signal(false);
            const canManage = () => emp().can_manage !== false;
            const isLastRow = () => idx() >= props.rows().length - 1;
            const workloadDotColor = () =>
              wl().state === "working"
                ? tokens().warning
                : wl().state === "queued"
                  ? themeColor("text-tertiary", tokens().textTertiary)
                  : themeColor("remote-status-disconnected", tokens().textTertiary);

            const line = (
              <View
                testID={`team-employee-${emp().id}`}
                onMouseEnter={() => pointed.set(true)}
                onMouseLeave={() => pointed.set(false)}
                accessibilityLabel={`emp-row:${emp().display_name || emp().name}`}
                style={{
                  height: EMP_ROW_HEIGHT,
                  paddingHorizontal: SPACE["4"],
                  borderBottomWidth: isLastRow() ? 0 : 1,
                  borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
                  backgroundColor:
                    pointed() || checked()
                      ? themeColor("surface-hover", tokens().surfaceHover)
                      : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["3"],
                }}
              >
                <If when={showCheckboxCol()}>
                  <SelectMark
                    testID={`team-emp-select-${emp().id}`}
                    label={trVars("teamEmployees.batch.select", { name: emp().display_name || emp().name })}
                    on={checked()}
                    shown={pointed() || checked()}
                    onPress={() => props.onToggleSelect(emp().id)}
                  />
                </If>

                {/* Full row body clickable (excluding checkbox & overflow menu) so clicking any column or empty row area opens Employee Detail */}
                <Button
                  testID={`team-emp-manage-${emp().id}`}
                  accessibilityLabel={`${tr("team.emp.manage")} ${emp().display_name || emp().name}`}
                  onPress={() => props.onManage(emp().id)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    alignSelf: "stretch",
                    gap: SPACE["3"],
                    flex: 1,
                    minWidth: 0,
                    backgroundColor: "transparent",
                    justifyContent: "flex-start",
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2.5"],
                      flex: 2,
                      minWidth: NAME_WIDTH,
                    }}
                  >
                    <View
                      testID={`team-emp-avatar-${emp().id}`}
                      style={{ position: "relative", opacity: archived() ? 0.5 : 1, flexShrink: 0 }}
                    >
                      <TeamAvatarBadge
                        name={emp().display_name || emp().name}
                        avatar={emp().avatar}
                        kind="employee"
                        size="lg"
                      />
                      <If when={!archived()}>
                        <View
                          style={{
                            position: "absolute",
                            right: -1,
                            bottom: -1,
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            borderWidth: 1,
                            borderColor: themeColor("surface-elevated", tokens().surfaceElevated),
                            backgroundColor: workloadDotColor(),
                          }}
                        />
                      </If>
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2, alignItems: "flex-start" }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                        <Text
                          testID={`team-emp-name-${emp().id}`}
                          style={{
                            fontSize: FONT.sm,
                            fontWeight: WEIGHT.normal,
                            color: archived()
                              ? themeColor("text-secondary", tokens().textSecondary)
                              : themeColor("text-primary", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {emp().display_name || emp().name}
                        </Text>
                        <If when={archived()}>
                          <View style={{ paddingHorizontal: SPACE["1"], borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-chip", tokens().surfaceCard) }}>
                            <Text style={{ fontSize: FONT["10"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {tr("team.emp.archived")}
                            </Text>
                          </View>
                        </If>
                      </View>
                      <If when={Boolean(emp().description?.trim())}>
                        <Text
                          style={{
                            fontSize: FONT.xs,
                            color: themeColor("text-secondary", tokens().textSecondary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {emp().description || ""}
                        </Text>
                      </If>
                    </View>
                  </View>

                <If when={isColVisible("workload")}>
                  <View style={{ width: COLUMN_WIDTH.workload, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <If when={!archived()}>
                      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: workloadDotColor(), flexShrink: 0 }} />
                    </If>
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                      {archived()
                        ? "—"
                        : wl().state === "working"
                          ? trVars("team.emp.workload.working", { n: String(wl().running) })
                          : wl().state === "queued"
                            ? trVars("team.emp.workload.queued", { n: String(wl().queued) })
                            : tr("team.emp.workload.idle")}
                    </Text>
                  </View>
                </If>

                <If when={isColVisible("owner")}>
                  <View testID={`team-emp-col-${emp().id}-owner`} style={{ width: COLUMN_WIDTH.owner, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <If when={Boolean(emp().owner_name)} else={<Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>—</Text>}>
                      <TeamAvatarBadge name={emp().owner_name ?? ""} avatar={ownerAvatar(emp().owner_id)} kind="member" size="sm" />
                      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                        {emp().owner_name ?? ""}
                      </Text>
                    </If>
                  </View>
                </If>

                <If when={isColVisible("engine")}>
                  <Text
                    style={{
                      flex: 1,
                      minWidth: COLUMN_WIDTH.engine,
                      fontSize: FONT.xs,
                      color: themeColor("text-secondary", tokens().textSecondary),
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {`${engineDisplayLabel(emp().engine)}${emp().model ? ` · ${emp().model}` : ""}`}
                  </Text>
                </If>

                <If when={isColVisible("access")}>
                  <View
                    testID={`team-emp-col-${emp().id}-access`}
                    style={{ width: COLUMN_WIDTH.access, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 4 }}
                  >
                    <Icon
                      name={accessIconName(emp().access)}
                      size={12}
                      strokeWidth={1.8}
                      color={themeColor("text-secondary", tokens().textSecondary)}
                    />
                    <Text
                      style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}
                    >
                      {tr(`team.emp.access.${emp().access ?? "space"}`)}
                    </Text>
                  </View>
                </If>

                <If when={isColVisible("lastActive")}>
                  <Text
                    testID={`team-emp-col-${emp().id}-lastActive`}
                    style={{ width: COLUMN_WIDTH.lastActive, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}
                  >
                    {formatLastActiveLabel(row().lastActive)}
                  </Text>
                </If>

                <If when={isColVisible("runs")}>
                  <Text
                    style={{
                      width: COLUMN_WIDTH.runs,
                      flexShrink: 0,
                      fontFamily: FONT_CODE,
                      fontSize: FONT.xs,
                      color: themeColor("text-secondary", tokens().textSecondary),
                      textAlign: "right",
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {String(row().runCount)}
                  </Text>
                </If>

                <If when={isColVisible("activity")}>
                  <View style={{ width: COLUMN_WIDTH.activity, flexShrink: 0 }}>
                    <EmployeeSparkline
                      testID={`team-emp-col-${emp().id}-activity`}
                      runCount={row().runCount}
                      employeeId={emp().id}
                      buckets={row().activity?.buckets}
                    />
                  </View>
                </If>

                <If when={isColVisible("created")}>
                  <Text
                    testID={`team-emp-col-${emp().id}-created`}
                    style={{ width: COLUMN_WIDTH.created, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}
                  >
                    {formatCreatedDate(emp().created_at)}
                  </Text>
                </If>
                </Button>

                <View style={{ width: MENU_WIDTH, flexShrink: 0, alignItems: "flex-end", justifyContent: "center" }}>
                  <EmployeeMenu testID={`team-emp-menu-${emp().id}`} employee={emp()} canManage={canManage()} />
                </View>
              </View>
            );
            return <EmployeeContextMenu testID={`team-emp-context-${emp().id}`} employee={emp()} canManage={canManage()} row={line} />;
          }}
        </Each>
      </If>
    </TableCard>
  );
}
