/**
 * Display Settings Popover, Sparkline/Date helpers & Floating Batch Action Bar
 * for Team Digital Employees (`M6:team/EmployeesPage`).
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/features/team/employees/EmployeeListControls.tsx`
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { currentLocale, tr, trVars } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  EMP_COLUMN_KEYS,
  EMP_SORT_FIELDS,
  type EmployeeColumnKey,
  type EmployeeListViewPrefs,
  type EmployeeSortField,
} from "./employeesChatModel";

export function formatLastActiveLabel(days: number | null): string {
  if (days === null) return tr("team.emp.lastActive.none");
  if (days === 0) return tr("team.emp.lastActive.today");
  return trVars("team.emp.lastActive.daysAgo", { count: String(days) });
}

export function formatCreatedDate(raw?: string): string {
  if (!raw) return "—";
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return raw;
  try {
    return new Date(ts).toLocaleDateString(currentLocale());
  } catch {
    return raw.slice(0, 10);
  }
}

/** Real 7-day stacked bar sparkline (blue completed + red failed + neutral cancelled) matching Electron Sparkline (DIFF-016). */
export function EmployeeSparkline(props: {
  runCount: number;
  employeeId: string;
  buckets?: ReadonlyArray<{ total: number; completed: number; failed: number; cancelled: number }>;
  testID: string;
}) {
  const tokens = () => activeTheme().tokens;
  const week = () => {
    const raw = props.buckets && props.buckets.length > 0 ? props.buckets.slice(-7) : [];
    if (raw.length === 7) return raw;
    const padCount = Math.max(0, 7 - raw.length);
    return [
      ...Array.from({ length: padCount }, () => ({ total: 0, completed: 0, failed: 0, cancelled: 0 })),
      ...raw,
    ];
  };
  const maxDay = () => Math.max(1, ...week().map((b) => b.total));
  const hasRealBuckets = () => week().some((b) => b.total > 0);
  return (
    <View testID={props.testID} style={{ width: 56, height: 14, justifyContent: "flex-end" }}>
      <If
        when={hasRealBuckets()}
        else={
          <View
            style={{
              width: "100%",
              height: 1,
              backgroundColor: themeColor("border-default", tokens().borderDefault),
            }}
          />
        }
      >
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 14 }}>
          {week().map((bucket) => {
            if (bucket.total <= 0) {
              return (
                <View
                  style={{
                    width: 6,
                    height: 1,
                    backgroundColor: themeColor("border-default", tokens().borderDefault),
                  }}
                />
              );
            }
            const totalH = Math.max(3, Math.round((bucket.total / maxDay()) * 14));
            const failH = bucket.failed > 0 ? Math.max(2, Math.round((bucket.failed / bucket.total) * totalH)) : 0;
            const okH = Math.max(0, totalH - failH);
            return (
              <View style={{ width: 6, height: totalH, justifyContent: "flex-end", overflow: "hidden", borderRadius: 1 }}>
                <If when={failH > 0}>
                  <View style={{ width: 6, height: failH, backgroundColor: "#ef4444" }} />
                </If>
                <If when={okH > 0}>
                  <View style={{ width: 6, height: okH, backgroundColor: "#3b82f6" }} />
                </If>
              </View>
            );
          })}
        </View>
      </If>
    </View>
  );
}

export function EmployeeDisplayPanel(props: {
  view: () => EmployeeListViewPrefs;
  onToggleSort: (field: EmployeeSortField) => void;
  onToggleColumn: (col: EmployeeColumnKey) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID="team-emp-display-panel"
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
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {`${tr("team.emp.filter.sort")}:`}
        </Text>
        <Each of={[...EMP_SORT_FIELDS]} key={(f) => f}>
          {(field) => {
            const active = () => props.view().sortField === field();
            return (
              <Button
                testID={`team-emp-sort-${field()}`}
                onPress={() => props.onToggleSort(field())}
                style={{
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: SPACE["1"],
                  borderRadius: RADIUS.md,
                  backgroundColor: active()
                    ? themeColor("settings-menu-bg-selected", tokens().accentSoft)
                    : themeColor("surface-chip", tokens().surfaceCard),
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {`${tr(`team.emp.col.${field() === "name" ? "employee" : field()}`)}${active() ? (props.view().sortDirection === "asc" ? " ↑" : " ↓") : ""}`}
                </Text>
              </Button>
            );
          }}
        </Each>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {`${tr("team.emp.filter.columns")}:`}
        </Text>
        <Each of={[...EMP_COLUMN_KEYS]} key={(c) => c}>
          {(col) => {
            const on = () => !props.view().hidden.includes(col());
            return (
              <Button
                testID={`team-emp-col-toggle-${col()}`}
                onPress={() => props.onToggleColumn(col())}
                style={{
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: SPACE["1"],
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: on()
                    ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                    : themeColor("border-default", tokens().borderDefault),
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {`${on() ? "✓ " : ""}${tr(`team.emp.col.${col()}`)}`}
                </Text>
              </Button>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

export function EmployeeBatchBar(props: {
  selectedCount: () => number;
  restorableCount: () => number;
  archivableCount: () => number;
  manageable: () => boolean;
  busy: () => boolean;
  onRestore: () => void;
  onArchive: () => void;
  onClear: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID="team-emp-batch-bar"
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE["2"],
        paddingHorizontal: SPACE["3.5"],
        paddingVertical: SPACE["2"],
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
        boxShadow: themeShadow("menu"),
      }}
    >
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
        {trVars("team.emp.batch.selected", { count: String(props.selectedCount()) })}
      </Text>
      <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
        <If when={props.restorableCount() > 0}>
          <Button
            testID="team-emp-batch-restore"
            disabled={!props.manageable() || props.busy()}
            onPress={() => props.onRestore()}
            style={{
              paddingHorizontal: SPACE["2.5"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("card-status-done", tokens().success),
              opacity: !props.manageable() || props.busy() ? 0.5 : 1,
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("card-status-done", tokens().success) }}>
              {tr("team.emp.batch.restore")}
            </Text>
          </Button>
        </If>
        <If when={props.archivableCount() > 0}>
          <Button
            testID="team-emp-batch-archive"
            disabled={!props.manageable() || props.busy()}
            onPress={() => props.onArchive()}
            style={{
              paddingHorizontal: SPACE["2.5"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("error-fg", tokens().destructive),
              opacity: !props.manageable() || props.busy() ? 0.5 : 1,
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
              {tr("team.emp.batch.archive")}
            </Text>
          </Button>
        </If>
        <Button
          testID="team-emp-batch-clear"
          onPress={() => props.onClear()}
          style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"] }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.emp.batch.clear")}
          </Text>
        </Button>
      </View>
    </View>
  );
}
