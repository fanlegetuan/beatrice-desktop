/**
 * [INPUT]:  How issues are shown, and whose.
 * [OUTPUT]: `IssueModeMenu`: board, list, table, swimlanes or Gantt chart, and below what a page adds; `IssueScopeTabs`: all, those of members, those
 *           of digital employees.
 * [POS]:    `src/features/team/`, in the bars above lists of issues. Upstream: `ViewMenu` in `issues/IssuesView.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppPopover } from "../../components/ui";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueViewMode } from "../../transport/types";
import { ISSUE_SCOPE_TABS, ISSUE_VIEW_MODES, type IssueScopeTab } from "./issueViewsModel";

const tokens = () => activeTheme().tokens;

const VIEW_MODE_META: Record<TeamIssueViewMode, { icon: IconName; labelKey: string }> = {
  board: { icon: "square-kanban", labelKey: "team.viewBoard" },
  list: { icon: "list", labelKey: "team.viewList" },
  table: { icon: "table-2", labelKey: "team.viewTable" },
  swimlanes: { icon: "rows-3", labelKey: "team.viewSwimlanes" },
  gantt: { icon: "chart-gantt", labelKey: "team.viewGantt" },
};

export function IssueModeMenu(props: { mode: TeamIssueViewMode; onMode: (mode: TeamIssueViewMode) => void; /** Of the saved view that is open. */ name?: string; more?: (close: () => void) => JSX.Element }): JSX.Element {
  const open = signal(false);
  const meta = () => VIEW_MODE_META[props.mode] ?? VIEW_MODE_META.board;
  return (
    <AppPopover
      testID="team-view-mode-popover"
      open={open()}
      onOpenChange={({ open: next }) => open.set(next)}
      placement="bottom"
      align="end"
      popupStyle={{ width: 224, padding: SPACE["1.5"] }}
      trigger={
        <Button
          testID="team-view-mode-trigger"
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: "transparent",
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1.5"],
          }}
        >
          <Icon
            name={meta().icon}
            size={13}
            color={themeColor("text-secondary", tokens().textSecondary)}
          />
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, maxWidth: 192, numberOfLines: 1, textOverflow: "ellipsis", color: themeColor("text-primary", tokens().textPrimary) }}>
            {[props.name, tr(meta().labelKey)].filter(Boolean).join(" · ")}
          </Text>
          <Icon name="chevron-down" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
        </Button>
      }
    >
      <View style={{ gap: 2 }}>
        <Each of={ISSUE_VIEW_MODES} key={(m) => m}>
          {(m) => {
            const active = () => props.mode === m();
            return (
              <Button
                testID={`team-view-${m()}`}
                onPress={() => {
                  props.onMode(m());
                  open.set(false);
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 28,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.sm,
                  backgroundColor: active() ? themeColor("surface-chip", tokens().accentSoft) : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2"],
                }}
              >
                <Icon
                  name={VIEW_MODE_META[m()].icon}
                  size={13}
                  color={
                    active()
                      ? themeColor("text-primary", tokens().textPrimary)
                      : themeColor("text-tertiary", tokens().textTertiary)
                  }
                />
                <Text
                  style={{
                    flex: 1,
                    fontSize: FONT.xs,
                    fontWeight: active() ? WEIGHT.medium : WEIGHT.normal,
                    color: active()
                      ? themeColor("text-primary", tokens().textPrimary)
                      : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {tr(VIEW_MODE_META[m()].labelKey)}
                </Text>
              </Button>
            );
          }}
        </Each>
        {props.more?.(() => open.set(false))}
      </View>
    </AppPopover>
  );
}

export function IssueScopeTabs(props: { tab: IssueScopeTab; onTab: (tab: IssueScopeTab) => void }): JSX.Element {
  return (
    <View testID="team-issues-scope-tabs" style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
      <Each of={ISSUE_SCOPE_TABS} key={(s) => s}>
        {(s) => {
          const active = () => props.tab === s();
          return (
            <Button
              testID={`team-scope-tab-${s()}`}
              onPress={() => props.onTab(s())}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 28,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.md,
                backgroundColor: active() ? themeColor("surface-chip", tokens().accentSoft) : "transparent",
                alignItems: "center",
                justifyContent: "center",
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
                {tr(`team.issues.scope.${s()}`)}
              </Text>
            </Button>
          );
        }}
      </Each>
    </View>
  );
}
