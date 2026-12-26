import { Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppMenu, AppMenuItem, AppMenuSeparator } from "../../components/ui";
import { isChinese, tr } from "../../i18n";
import { activeSpaceId } from "../../state/appStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamProjectDetail } from "../../transport/types";
import { formatTeamPriorityLabel, IssuePrioritySvgIcon, formatIssueCardRelativeTime } from "./issueBoardStyleHelpers";
import { TableCard, rowWidth } from "./ListTools";
import { ProjectIcon } from "./ProjectIcon";
import { TeamAvatarBadge } from "./TeamNavBits";
import {
  PROJECT_STATUSES,
  normalizeProjectStatus,
  projectLeadName,
  type ProjectColumnKey,
  type ProjectGroupKey,
  type ProjectListViewPrefs,
  type ProjectSortField,
} from "./orgPagesModel";

function statusPillBg(status: string, isDark: boolean): string {
  switch (status) {
    case "in_progress":
      return isDark ? "rgba(245, 158, 11, 0.16)" : "rgba(245, 158, 11, 0.14)";
    case "completed":
      return isDark ? "rgba(16, 185, 129, 0.16)" : "rgba(16, 185, 129, 0.14)";
    case "paused":
      return isDark ? "rgba(148, 163, 184, 0.16)" : "rgba(148, 163, 184, 0.16)";
    case "cancelled":
      return isDark ? "rgba(239, 68, 68, 0.14)" : "rgba(239, 68, 68, 0.12)";
    default:
      return isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.06)";
  }
}

const COLUMN_WIDTH = { select: 16, name: 180, priority: 88, status: 84, progress: 70, lead: 156, leadShort: 92, issues: 52, created_at: 84, menu: 52, menuShort: 28 };
/** From these widths of the card on there is room for all of it, for the numbers, for the lead. */
const [ALL_FIT, NUMBERS_FIT, LEAD_FITS] = [912, 824, 664];

/**
 * Upstream `ProjectsPage.tsx:653-757` multi-column table card:
 *   `[ ] | 名称 | 优先级 | 状态 | 进度 | 负责人 | 任务数 | 创建时间 | [actions]`
 */
export function ProjectTableCard(props: {
  groups: () => Array<{ key: string; rows: TeamProjectDetail[] }>;
  effectiveGrouping: () => ProjectGroupKey;
  groupTitle: (g: ProjectGroupKey, key: string) => string;
  view: () => ProjectListViewPrefs;
  selectedIds: () => string[];
  selectedProjectDetailId: () => string | null;
  pinnedProjectIds: () => Set<string>;
  projectRunSignals: () => Map<string, { working: number; failed: number }>;
  renamingId: () => string | null;
  renameDraft: () => string;
  inputStyle: () => Record<string, unknown>;
  onToggleSort: (field: ProjectSortField) => void;
  onToggleSelect: (id: string) => void;
  onStartRename: (proj: TeamProjectDetail) => void;
  onRenameDraftChange: (v: string) => void;
  onCancelRename: () => void;
  onCommitRename: (proj: TeamProjectDetail) => void;
  onCycleStatus: (proj: TeamProjectDetail, nextStatus: string) => void;
  onOpenProject: (proj: TeamProjectDetail) => void;
  onTogglePin?: (proj: TeamProjectDetail) => void;
  onToggleArchive?: (proj: TeamProjectDetail) => void;
  onDeleteProject?: (proj: TeamProjectDetail) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const isDark = () => activeTheme().type === "dark";
  const tableWidth = signal(0);
  /** Narrow windows leave out the numbers first, then who leads it. */
  const narrower = (than: number) => tableWidth() > 0 && tableWidth() < than;
  const compactTable = () => narrower(ALL_FIT);
  const isColVisible = (c: ProjectColumnKey) => {
    if (narrower(NUMBERS_FIT) && (c === "issues" || c === "created_at")) return false;
    if (narrower(LEAD_FITS) && c === "lead") return false;
    return !props.view().hidden.includes(c);
  };
  const leadWidth = () => (compactTable() ? COLUMN_WIDTH.leadShort : COLUMN_WIDTH.lead);
  const menuWidth = () => (compactTable() ? COLUMN_WIDTH.menuShort : COLUMN_WIDTH.menu);
  const minWidth = () =>
    rowWidth([
      COLUMN_WIDTH.select,
      COLUMN_WIDTH.name,
      COLUMN_WIDTH.status,
      ...(["priority", "progress", "issues", "created_at"] as const).filter(isColVisible).map((column) => COLUMN_WIDTH[column]),
      ...(isColVisible("lead") ? [leadWidth()] : []),
      menuWidth(),
    ]);

  const sortArrow = (field: ProjectSortField) =>
    props.view().sort === field ? (props.view().dir === "asc" ? " ↑" : " ↓") : "";

  const formatCreated = (iso?: string | null) => {
    if (!iso) return "—";
    return formatIssueCardRelativeTime(iso, isChinese());
  };

  return (
    <TableCard testID="team-projects-list" width={tableWidth} minWidth={minWidth()}>
      {/* Multi-column header row matching Electron ProjectsPage thead */}
      <View
        testID="team-projects-table-header"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["3"],
          paddingHorizontal: SPACE["4"],
          paddingVertical: SPACE["2"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
        }}
      >
        <View style={{ width: 16, flexShrink: 0 }} />
        <Button
          testID="team-proj-th-name"
          onPress={() => props.onToggleSort("name")}
          style={{ flex: 1, minWidth: COLUMN_WIDTH.name, alignItems: "flex-start" }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {`${tr("team.org.projects.col.name")}${sortArrow("name")}`}
          </Text>
        </Button>
        <If when={isColVisible("priority")}>
          <Button onPress={() => props.onToggleSort("priority")} style={{ width: COLUMN_WIDTH.priority, flexShrink: 0, alignItems: "flex-start" }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
              {`${tr("team.org.projects.col.priority")}${sortArrow("priority")}`}
            </Text>
          </Button>
        </If>
        <Button onPress={() => props.onToggleSort("status")} style={{ width: 84, flexShrink: 0, alignItems: "flex-start" }}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {`${tr("team.org.projects.col.status")}${sortArrow("status")}`}
          </Text>
        </Button>
        <If when={isColVisible("progress")}>
          <Button onPress={() => props.onToggleSort("progress")} style={{ width: COLUMN_WIDTH.progress, flexShrink: 0, alignItems: "flex-start" }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
              {`${tr("team.org.projects.col.progress")}${sortArrow("progress")}`}
            </Text>
          </Button>
        </If>
        <If when={isColVisible("lead")}>
          <Text style={{ width: leadWidth(), flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {tr("team.org.projects.col.lead")}
          </Text>
        </If>
        <If when={isColVisible("issues")}>
          <Text style={{ width: 52, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {tr("team.org.projects.col.issues")}
          </Text>
        </If>
        <If when={isColVisible("created_at")}>
          <Button onPress={() => props.onToggleSort("created_at")} style={{ width: 84, flexShrink: 0, alignItems: "flex-start" }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
              {`${tr("team.org.projects.col.created_at")}${sortArrow("created_at")}`}
            </Text>
          </Button>
        </If>
        <View style={{ width: menuWidth(), flexShrink: 0 }} />
      </View>

      <Each of={props.groups().filter((g) => g.rows.length > 0)} key={(g) => g.key || "all"}>
        {(grp) => (
          <View>
            <If when={props.effectiveGrouping() !== "none"}>
              <View
                style={{
                  paddingHorizontal: SPACE["4"],
                  paddingVertical: SPACE["1.5"],
                  borderBottomWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-chip", tokens().surfaceCard),
                }}
              >
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {`${props.groupTitle(props.effectiveGrouping(), grp().key)} · ${grp().rows.length}`}
                </Text>
              </View>
            </If>

            <Each of={grp().rows} key={(p) => p.id}>
              {(p) => {
                const proj = () => p();
                const checked = () => props.selectedIds().includes(proj().id);
                const sig = () => props.projectRunSignals().get(proj().id);
                const leadName = () => projectLeadName(proj(), activeSpaceId());
                const normStatus = () => normalizeProjectStatus(proj().status);
                const doneCount = () => proj().done_count ?? 0;
                const totalCount = () => Math.max(0, (proj().issue_count ?? proj().open_issues ?? 0) - (proj().cancelled_count ?? 0));

                return (
                  <View
                    testID={`team-project-${proj().id}`}
                    style={{
                      minHeight: 44,
                      paddingHorizontal: SPACE["4"],
                      paddingVertical: SPACE["2"],
                      borderBottomWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor:
                        props.selectedProjectDetailId() === proj().id || checked()
                          ? themeColor("surface-hover", tokens().surfaceHover)
                          : "transparent",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["3"],
                    }}
                  >
                    <Button
                      testID={`team-proj-select-${proj().id}`}
                      accessibilityLabel={proj().name}
                      onPress={() => props.onToggleSelect(proj().id)}
                      hoverStyle={{ borderColor: themeColor("border-default", tokens().borderDefault) }}
                      style={{
                        width: 16,
                        height: 16,
                        flexShrink: 0,
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: checked()
                          ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                          : "transparent",
                        backgroundColor: checked()
                          ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                          : "transparent",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <If when={checked()}>
                        <Icon name="check" size={10} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
                      </If>
                    </Button>

                    {/* Name cell */}
                    <View style={{ flex: 1, minWidth: COLUMN_WIDTH.name }}>
                      <If
                        when={props.renamingId() === proj().id}
                        else={
                          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                            <ProjectIcon value={proj().icon} size={14} />
                            <Button
                              testID={`team-project-detail-btn-${proj().id}`}
                              onPress={() => props.onOpenProject(proj())}
                              style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}
                            >
                              <Text
                                style={{
                                  fontSize: FONT.sm,
                                  fontWeight: WEIGHT.normal,
                                  color: themeColor("text-primary", tokens().textPrimary),
                                  numberOfLines: 1,
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {proj().name}
                              </Text>
                            </Button>
                            <If when={proj().visibility === "private"}>
                              <Icon name="lock" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                            </If>
                            <If when={props.pinnedProjectIds().has(proj().id)}>
                              <Icon name="pin" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                            </If>
                          </View>
                        }
                      >
                        <View
                          onKeyDown={(e) => {
                            if (e.key === "Escape") props.onCancelRename();
                          }}
                          style={{ flexDirection: "row", gap: SPACE["1"], alignItems: "center" }}
                        >
                          <View style={{ flex: 1 }}>
                            <Input
                              autoCorrect={false}
                              testID={`team-proj-rename-input-${proj().id}`}
                              value={props.renameDraft()}
                              onChange={({ value }) => props.onRenameDraftChange(value)}
                              onSubmit={() => props.onCommitRename(proj())}
                              style={props.inputStyle()}
                            />
                          </View>
                          <Button
                            testID={`team-proj-rename-save-${proj().id}`}
                            onPress={() => props.onCommitRename(proj())}
                            style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg) }}
                          >
                            <Text style={{ fontSize: FONT.xs, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                              {tr("team.emp.detail.save")}
                            </Text>
                          </Button>
                        </View>
                      </If>
                    </View>

                    {/* Priority column */}
                    <If when={isColVisible("priority")}>
                      <View style={{ width: COLUMN_WIDTH.priority, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <IssuePrioritySvgIcon priority={proj().priority ?? "none"} size={13} />
                        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                          {formatTeamPriorityLabel(proj().priority)}
                        </Text>
                      </View>
                    </If>

                    {/* Status column */}
                    <View style={{ width: 84, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 4 }}>
                      <Button
                        testID={`team-proj-status-cycle-${proj().id}`}
                        onPress={() => {
                          const idx = PROJECT_STATUSES.indexOf(normStatus() as (typeof PROJECT_STATUSES)[number]);
                          const next = PROJECT_STATUSES[(idx + 1) % PROJECT_STATUSES.length];
                          props.onCycleStatus(proj(), next);
                        }}
                        style={{
                          height: 20,
                          paddingHorizontal: 6,
                          borderRadius: 4,
                          backgroundColor: statusPillBg(normStatus(), isDark()),
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                          {tr(`team.org.projects.status.${normStatus()}`)}
                        </Text>
                      </Button>
                      <If when={(sig()?.failed ?? 0) > 0}>
                        <View testID={`team-proj-failed-signal-${proj().id}`} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tokens().destructive }} />
                      </If>
                      <If when={(sig()?.working ?? 0) > 0}>
                        <View testID={`team-proj-working-signal-${proj().id}`} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tokens().warning }} />
                      </If>
                    </View>

                    {/* Progress column */}
                    <If when={isColVisible("progress")}>
                      <View testID={`team-proj-progress-${proj().id}`} style={{ width: COLUMN_WIDTH.progress, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <If when={totalCount() > 0}>
                          <Icon
                            name={doneCount() >= totalCount() ? "circle-check" : "circle"}
                            size={13}
                            color={doneCount() >= totalCount() ? tokens().success : themeColor("text-tertiary", tokens().textTertiary)}
                          />
                        </If>
                        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), fontVariant: ["tabular-nums"] }}>
                          {totalCount() > 0 ? `${doneCount()}/${totalCount()}` : "—"}
                        </Text>
                      </View>
                    </If>

                    {/* Lead column */}
                    <If when={isColVisible("lead")}>
                      <View style={{ width: leadWidth(), flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <If when={Boolean(leadName())} else={<Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>—</Text>}>
                          <TeamAvatarBadge name={leadName()} kind={proj().lead_type === "employee" ? "employee" : "member"} size="sm" />
                          <Text
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontSize: FONT.xs,
                              color: themeColor("text-primary", tokens().textPrimary),
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                          >
                            {leadName()}
                          </Text>
                        </If>
                      </View>
                    </If>

                    {/* Issues count column */}
                    <If when={isColVisible("issues")}>
                      <Text style={{ width: 52, flexShrink: 0, fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary), fontVariant: ["tabular-nums"] }}>
                        {String(proj().issue_count ?? proj().open_issues ?? 0)}
                      </Text>
                    </If>

                    {/* Created at column */}
                    <If when={isColVisible("created_at")}>
                      <Text style={{ width: 84, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
                        {formatCreated(proj().created_at)}
                      </Text>
                    </If>

                    {/* Row actions menu (upstream ProjectMenu: Rename / Pin / Archive / Delete) */}
                    <View style={{ width: menuWidth(), flexShrink: 0, flexDirection: "row", justifyContent: "flex-end", gap: 4 }}>
                      {(() => {
                        const rowMenuOpen = signal(false);
                        const isPinned = () => props.pinnedProjectIds().has(proj().id);
                        const isArchived = () => Boolean(proj().archived_at);
                        return (
                          <AppMenu
                            open={rowMenuOpen()}
                            onOpenChange={({ open }) => rowMenuOpen.set(open)}
                            trigger={
                              <Button
                                testID={`team-proj-rename-trigger-${proj().id}`}
                                accessibilityLabel={proj().name}
                                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                                style={{
                                  width: 26,
                                  height: 26,
                                  borderRadius: RADIUS.full,
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <Icon name="more-horizontal" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                              </Button>
                            }
                          >
                            <AppMenuItem
                              testID={`team-proj-menu-rename-${proj().id}`}
                              icon="pencil"
                              label={tr("team.chat.menu.rename")}
                              onSelect={() => {
                                rowMenuOpen.set(false);
                                props.onStartRename(proj());
                              }}
                            />
                            <If when={Boolean(props.onTogglePin)}>
                              <AppMenuItem
                                testID={`team-proj-menu-pin-${proj().id}`}
                                icon="pin"
                                label={isPinned() ? tr("team.chat.menu.unpin") : tr("team.chat.menu.pin")}
                                onSelect={() => {
                                  rowMenuOpen.set(false);
                                  props.onTogglePin?.(proj());
                                }}
                              />
                            </If>
                            <If when={Boolean(props.onToggleArchive)}>
                              <AppMenuItem
                                testID={`team-proj-menu-archive-${proj().id}`}
                                icon="archive"
                                label={isArchived() ? tr("team.chat.menu.unarchive") : tr("team.chat.menu.archive")}
                                onSelect={() => {
                                  rowMenuOpen.set(false);
                                  props.onToggleArchive?.(proj());
                                }}
                              />
                            </If>
                            <If when={Boolean(props.onDeleteProject)}>
                              <AppMenuSeparator />
                              <AppMenuItem
                                testID={`team-proj-menu-delete-${proj().id}`}
                                icon="trash-2"
                                label={tr("team.chat.menu.delete")}
                                destructive
                                onSelect={() => {
                                  rowMenuOpen.set(false);
                                  props.onDeleteProject?.(proj());
                                }}
                              />
                            </If>
                          </AppMenu>
                        );
                      })()}
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        )}
      </Each>
    </TableCard>
  );
}
