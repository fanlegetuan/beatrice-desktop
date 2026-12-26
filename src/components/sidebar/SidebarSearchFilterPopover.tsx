/**
 * INPUT:  Reactive sidebar search filter/sort signals from `sidebarSearchStore.ts`, `workspaces()`, and `sessions()`.
 * OUTPUT: Compact 248px 5-row cascading submenu popover (`#49`) anchored to `solo-search-filter-toggle-btn`
 *         matching Electron `ConversationSearchBox.tsx:834-1005` (`排序 / 状态 / 项目 / Agent / 最近活跃`),
 *         with hover/click right-side submenu flyout, checkmarks, project session counts, and Reset.
 * POS:    Companion popover component for `SidebarTopNav.tsx` (`DIFF-004`).
 */
import { Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { listedSessions, workspaces } from "../../state/appStore";
import {
  resetSidebarSearchFilters,
  sidebarSearchActiveFilterCount,
  sidebarSearchAgentFilter,
  sidebarSearchLastActivityFilter,
  sidebarSearchMenuOpen,
  sidebarSearchProjectSelection,
  sidebarSearchSortBy,
  sidebarSearchStatusFilter,
  toggleSidebarSearchProject,
  type SidebarSearchAgentFilter,
  type SidebarSearchLastActivityFilter,
  type SidebarSearchSortBy,
  type SidebarSearchStatusFilter,
} from "../../state/sidebarSearchStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { AppPopover } from "../ui";

type FilterSubmenuKey = "sort" | "status" | "projects" | "agent" | "activity";

const SORT_OPTIONS: ReadonlyArray<{ value: SidebarSearchSortBy; labelKey: string }> = [
  { value: "relevance", labelKey: "solo.search.sortRelevance" },
  { value: "activityDesc", labelKey: "solo.search.sortActivityDesc" },
  { value: "activityAsc", labelKey: "solo.search.sortActivityAsc" },
];

const STATUS_OPTIONS: ReadonlyArray<{ value: SidebarSearchStatusFilter; labelKey: string }> = [
  { value: "all", labelKey: "solo.search.statusAll" },
  { value: "active", labelKey: "solo.search.statusActive" },
  { value: "archived", labelKey: "solo.search.statusArchived" },
];

const AGENT_OPTIONS: ReadonlyArray<{ value: SidebarSearchAgentFilter; label: () => string }> = [
  { value: "all", label: () => tr("solo.search.agentAll") },
  { value: "claude-code", label: () => "Claude Code" },
  { value: "codex", label: () => "Codex" },
];

const ACTIVITY_OPTIONS: ReadonlyArray<{ value: SidebarSearchLastActivityFilter; labelKey: string }> = [
  { value: "all", labelKey: "solo.search.activityAll" },
  { value: "1d", labelKey: "solo.search.activity1d" },
  { value: "3d", labelKey: "solo.search.activity3d" },
  { value: "7d", labelKey: "solo.search.activity7d" },
  { value: "30d", labelKey: "solo.search.activity30d" },
];

export function SidebarSearchFilterPopover() {
  const tokens = () => activeTheme().tokens;
  const openSubmenu = signal<FilterSubmenuKey | null>(null);

  const navText = () => themeColor("sidebar-nav-text", tokens().textPrimary);
  const itemHover = () => themeColor("sidebar-item-hover", tokens().sidebarItemHover);
  const keycapBg = () => themeColor("surface-chip", tokens().surfaceChip);
  const mutedText = () => themeColor("sidebar-list-muted", tokens().textTertiary);
  const activeFilterCount = () => sidebarSearchActiveFilterCount();

  const sortValueLabel = () => {
    const found = SORT_OPTIONS.find((o) => o.value === sidebarSearchSortBy());
    return found ? tr(found.labelKey) : tr("solo.search.sortRelevance");
  };
  const statusValueLabel = () => {
    const found = STATUS_OPTIONS.find((o) => o.value === sidebarSearchStatusFilter());
    return found ? tr(found.labelKey) : tr("solo.search.statusAll");
  };
  const projectValueLabel = () => {
    const sel = sidebarSearchProjectSelection();
    if (sel === "all" || sel.length === 0) return tr("solo.search.allProjects");
    if (sel.length === 1) {
      const ws = workspaces().find((w) => w.id === sel[0]);
      if (ws) return ws.name;
    }
    return trVars("solo.search.selectedProjects", { count: sel.length });
  };
  const agentValueLabel = () => {
    const found = AGENT_OPTIONS.find((o) => o.value === sidebarSearchAgentFilter());
    return found ? found.label() : tr("solo.search.agentAll");
  };
  const activityValueLabel = () => {
    const found = ACTIVITY_OPTIONS.find((o) => o.value === sidebarSearchLastActivityFilter());
    return found ? tr(found.labelKey) : tr("solo.search.activityAll");
  };

  function sessionCountForWorkspace(wsId: string): number {
    return listedSessions().filter((s) => s.workspaceId === wsId && !s.ephemeralDraft).length;
  }

  function renderSelectOption(
    testID: string,
    label: () => string,
    selected: () => boolean,
    onSelect: () => void,
    count?: () => number | null,
    leadingIcon?: "cloud" | null,
  ) {
    return (
      <Button
        testID={testID}
        accessibilityState={{ selected: selected() }}
        onPress={onSelect}
        hoverStyle={{ backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover) }}
        style={{
          height: 32,
          paddingHorizontal: SPACE["2"],
          borderRadius: RADIUS.md,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
        }}
      >
        <If when={leadingIcon === "cloud"}>
          <Icon name="cloud" size={13} color={themeColor("folder-item-icon", tokens().textSecondary)} />
        </If>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: FONT["13"],
            color: themeColor("text-primary", tokens().textPrimary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {label()}
        </Text>
        <If when={count !== undefined && count() !== null}>
          <Text style={{ fontSize: FONT.xs, color: mutedText(), flexShrink: 0 }}>
            {String(count?.() ?? "")}
          </Text>
        </If>
        <If when={selected()}>
          <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
        </If>
      </Button>
    );
  }

  const SUBMENU_ROW_OFFSETS: Readonly<Record<FilterSubmenuKey, number>> = {
    sort: 28,
    status: 62,
    projects: 96,
    agent: 130,
    activity: 164,
  };

  function renderSubRow(
    key: FilterSubmenuKey,
    label: () => string,
    value: () => string,
  ) {
    const isSubOpen = () => openSubmenu() === key;
    return (
      <Button
        testID={`solo-search-filter-row-${key}`}
        onMouseEnter={() => openSubmenu.set(key)}
        onPress={() => openSubmenu.set(isSubOpen() ? null : key)}
        hoverStyle={{ backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover) }}
        style={{
          height: 32,
          width: "100%",
          paddingHorizontal: SPACE["2"],
          borderRadius: RADIUS.md,
          backgroundColor: isSubOpen()
            ? themeColor("cmd-palette-item-hover", tokens().surfaceHover)
            : "transparent",
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
        }}
      >
        <Text
          style={{
            fontSize: FONT["13"],
            color: themeColor("text-primary", tokens().textPrimary),
            flexShrink: 0,
          }}
        >
          {label()}
        </Text>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: FONT.xs,
            color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
            textAlign: "right",
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {value()}
        </Text>
        <Icon
          name="chevron-right"
          size={13}
          color={themeColor("cmd-palette-item-meta", tokens().textTertiary)}
        />
      </Button>
    );
  }

  return (
    <AppPopover
      testID="solo-search-filter-popover"
      open={sidebarSearchMenuOpen()}
      onOpenChange={({ open: next }) => {
        sidebarSearchMenuOpen.set(next);
        if (!next) openSubmenu.set(null);
      }}
      placement="bottom"
      align="start"
      offset={6}
      popupStyle={{
        padding: 0,
        borderWidth: 0,
        backgroundColor: "transparent",
        boxShadow: "none",
      }}
      trigger={
        <Button
          testID="solo-search-filter-toggle-btn"
          accessibilityLabel={tr("solo.search.filterTitle")}
          accessibilityState={{ pressed: activeFilterCount() > 0 }}
          hoverStyle={{ backgroundColor: itemHover() }}
          style={{
            position: "relative",
            width: 22,
            height: 22,
            borderRadius: RADIUS.full,
            backgroundColor:
              activeFilterCount() > 0 || sidebarSearchMenuOpen() ? keycapBg() : "transparent",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Icon
            name="sliders-horizontal"
            size={13}
            color={activeFilterCount() > 0 ? navText() : mutedText()}
          />
          <If when={activeFilterCount() > 0}>
            <View
              testID="solo-search-filter-active-dot"
              style={{
                position: "absolute",
                top: 2,
                right: 2,
                width: 5,
                height: 5,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
              }}
            />
          </If>
        </Button>
      }
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
        <View
          testID="solo-search-filter-menu-body"
          style={{
            width: 248,
            padding: SPACE["1.5"],
            borderRadius: 12,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            boxShadow: themeShadow("menu"),
            gap: 2,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: SPACE["2"],
              paddingVertical: SPACE["1.5"],
            }}
          >
            <Text
              style={{
                fontSize: FONT.xs,
                fontWeight: WEIGHT.medium,
                color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
              }}
            >
              {tr("solo.search.filterTitle")}
            </Text>
            <If when={activeFilterCount() > 0}>
              <Button
                testID="solo-search-filter-reset-btn"
                onPress={() => resetSidebarSearchFilters()}
                hoverStyle={{ backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover) }}
                style={{
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: 2,
                  borderRadius: RADIUS.full,
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: mutedText() }}>
                  {tr("solo.search.reset")}
                </Text>
              </Button>
            </If>
          </View>

          {renderSubRow("sort", () => tr("solo.search.sortHeading"), sortValueLabel)}
          {renderSubRow("status", () => tr("solo.search.statusHeading"), statusValueLabel)}
          {renderSubRow("projects", () => tr("solo.search.projectsHeading"), projectValueLabel)}
          {renderSubRow("agent", () => tr("solo.search.agentHeading"), agentValueLabel)}
          {renderSubRow("activity", () => tr("solo.search.activityHeading"), activityValueLabel)}
        </View>

        <If when={openSubmenu() !== null}>
          <View
            testID={`solo-search-filter-submenu-${openSubmenu() ?? "none"}`}
            style={{
              width: 240,
              marginTop: openSubmenu() ? SUBMENU_ROW_OFFSETS[openSubmenu()!] : 0,
              padding: SPACE["1.5"],
              borderRadius: 12,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              boxShadow: themeShadow("menu"),
              gap: 2,
            }}
          >
            <If when={openSubmenu() === "sort"}>
              <Each of={[...SORT_OPTIONS]} key={(opt) => opt.value}>
                {(opt) =>
                  renderSelectOption(
                    `solo-search-sort-${opt().value}`,
                    () => tr(opt().labelKey),
                    () => sidebarSearchSortBy() === opt().value,
                    () => sidebarSearchSortBy.set(opt().value),
                  )
                }
              </Each>
            </If>
            <If when={openSubmenu() === "status"}>
              <Each of={[...STATUS_OPTIONS]} key={(opt) => opt.value}>
                {(opt) =>
                  renderSelectOption(
                    `solo-search-status-${opt().value}`,
                    () => tr(opt().labelKey),
                    () => sidebarSearchStatusFilter() === opt().value,
                    () => sidebarSearchStatusFilter.set(opt().value),
                  )
                }
              </Each>
            </If>
            <If when={openSubmenu() === "projects"}>
              <>
                {renderSelectOption(
                  "solo-search-project-all",
                  () => tr("solo.search.allProjects"),
                  () => sidebarSearchProjectSelection() === "all",
                  () => sidebarSearchProjectSelection.set("all"),
                )}
                <If when={workspaces().length > 0}>
                  <View
                    style={{
                      height: 1,
                      backgroundColor: themeColor("border-default", tokens().borderDefault),
                      marginVertical: SPACE["1"],
                    }}
                  />
                </If>
                <Scroll style={{ maxHeight: 260 }}>
                  <View style={{ gap: 2 }}>
                    <Each of={workspaces()} key={(ws) => ws.id}>
                      {(ws) =>
                        renderSelectOption(
                          `solo-search-project-${ws().id}`,
                          () => ws().name,
                          () => {
                            const sel = sidebarSearchProjectSelection();
                            return sel !== "all" && sel.includes(ws().id);
                          },
                          () => toggleSidebarSearchProject(ws().id),
                          () => sessionCountForWorkspace(ws().id),
                          ws().kind === "ssh" ? "cloud" : null,
                        )
                      }
                    </Each>
                  </View>
                </Scroll>
              </>
            </If>
            <If when={openSubmenu() === "agent"}>
              <Each of={[...AGENT_OPTIONS]} key={(opt) => opt.value}>
                {(opt) =>
                  renderSelectOption(
                    `solo-search-agent-${opt().value}`,
                    () => opt().label(),
                    () => sidebarSearchAgentFilter() === opt().value,
                    () => sidebarSearchAgentFilter.set(opt().value),
                  )
                }
              </Each>
            </If>
            <If when={openSubmenu() === "activity"}>
              <Each of={[...ACTIVITY_OPTIONS]} key={(opt) => opt.value}>
                {(opt) =>
                  renderSelectOption(
                    `solo-search-activity-${opt().value}`,
                    () => tr(opt().labelKey),
                    () => sidebarSearchLastActivityFilter() === opt().value,
                    () => sidebarSearchLastActivityFilter.set(opt().value),
                  )
                }
              </Each>
            </If>
          </View>
        </If>
      </View>
    </AppPopover>
  );
}
