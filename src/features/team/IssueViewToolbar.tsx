/**
 * Team Issues & My Issues header, toolbar, FilterChipsBar, and quick-create strip
 * (`M6:team/IssuesPage` + `M6:team/MyIssuesPage`).
 */
import { Text, View, signal, type JSX } from "nsh";
import type { MyIssuesScope } from "../../state/myIssuesScope";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { activeSpace } from "../../state/appStore";
import { buildIssueFacetsQuery } from "../../state/askedIssues";
import { PillButton } from "../settings/SettingsKit";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SavedIssueViewRecord } from "../../transport/teamP1Client";
import type { TeamIssueSummary } from "../../transport/types";
import { IssueDisplayMenu } from "./IssueDisplayMenu";
import { IssueFilterMenu } from "./IssueFilterMenu";
import { ManageViewsDialog, SaveViewDialog, canEditView, saveChangedView, savedViewsOf } from "./IssueSavedViewDialogs";
import { IssueRunsChip } from "./IssueRunsChip";
import { IssueModeMenu, IssueScopeTabs } from "./IssueViewMenus";
import { IssueFilterChips, IssueSearchBox } from "./IssueToolbarParts";
import { countActiveIssueFilters, MY_ISSUES_SCOPES, type IssueFacet, type IssueViewConfig } from "./issueViewsModel";

/** What a page of the user's own issues has settled already. */
const FIXED_BY_SCOPE: Partial<Record<MyIssuesScope, "assignee" | "creator">> = { assigned: "assignee", created: "creator" };

export interface IssueViewToolbarProps {
  isMyIssues: boolean;
  myScope: MyIssuesScope;
  onChangeMyScope: (scope: MyIssuesScope) => void;
  shownCount: number;
  config: IssueViewConfig;
  onPatchConfig: (patch: Partial<IssueViewConfig>) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  /** Those that are shown. */
  issues: readonly TeamIssueSummary[];
  onOpenIssue: (issueId: string) => void;
  failedOnly: boolean;
  onToggleFailedOnly: () => void;
  onClearAllFilters: () => void;
  activeSavedView: SavedIssueViewRecord | null;
  savedViewDirty: boolean;
  onSelectSavedView: (view: SavedIssueViewRecord | null) => void;
  onSavedViewUpdated: (view: SavedIssueViewRecord) => void;
  onFocusCreate: () => void;
  onToggleCreate?: () => void;
  countsOf: (facet: IssueFacet) => ReadonlyMap<string, number>;
}

export function IssueViewToolbar(props: IssueViewToolbarProps) {
  const tokens = () => activeTheme().tokens;
  const dialog = signal<"save" | "manage" | null>(null);
  const isGuest = () => activeSpace()?.role === "guest";
  const filterCount = () => countActiveIssueFilters(props.config.filters) + (props.failedOnly ? 1 : 0);
  /** The user's own before those of the team. */
  const savedViews = () => savedViewsOf(props.isMyIssues).sort((a, b) => Number(Boolean(a.shared)) - Number(Boolean(b.shared)));
  const rule = (): JSX.Element => <View style={{ height: 1, marginVertical: 2, backgroundColor: themeColor("border-default", tokens().borderDefault) }} />;
  const entry = (close: () => void, testID: string, label: string, on: boolean, choose: () => void, icon?: IconName): JSX.Element => (
    <Button
      testID={testID}
      accessibilityState={{ selected: on }}
      onPress={() => {
        close();
        choose();
      }}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.sm, backgroundColor: on ? themeColor("surface-chip", tokens().accentSoft) : "transparent", flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
    >
      <If when={icon}>{(name) => <Icon name={name()} size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />}</If>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: on ? WEIGHT.medium : WEIGHT.normal, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>{label}</Text>
    </Button>
  );

  return (
    <View style={{ flexShrink: 0 }}>
      {/* 1. Upstream TeamPage.tsx:241 list header bar (min-h-[68px], px-6, icon 18px, h1 18px fw500, pill CTA) */}
      <View
        testID="team-issues-page-header"
        style={{
          minHeight: 68,
          paddingHorizontal: SPACE["6"],
          paddingVertical: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["3"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], minWidth: 0 }}>
          <Icon
            name="list-todo"
            size={18}
            color={themeColor("settings-section-desc", tokens().textSecondary)}
          />
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2.5"], minWidth: 0 }}>
            <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, lineHeight: 20, color: themeColor("msg-assistant-text", tokens().textPrimary) }}>
              {props.isMyIssues ? tr("team.nav.my-issues") : tr("team.nav.issues")}
            </Text>
            <Text
              testID="team-issues-total-count"
              style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}
            >
              {trVars("team.issues.count", { count: props.shownCount })}
            </Text>
          </View>
        </View>

        <If
          when={props.isMyIssues}
          else={
            <Button
              testID="team-issues-header-new-btn"
              onPress={() => {
                if (props.onToggleCreate) props.onToggleCreate();
                else props.onFocusCreate();
              }}
              hoverStyle={{ opacity: 0.9 }}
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
              <Icon name="plus" size={13} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.newIssue")}
              </Text>
            </Button>
          }
        >
          <View
            testID="team-my-issues-scope-tabs"
            style={{
              height: 30,
              padding: 2,
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("segmented-track", tokens().surfaceElevated),
              flexDirection: "row",
              alignItems: "center",
              gap: 2,
            }}
          >
            <Each of={MY_ISSUES_SCOPES} key={(sc) => sc}>
              {(sc) => {
                const active = () => props.myScope === sc();
                return (
                  <Button
                    testID={`team-my-scope-${sc()}`}
                    onPress={() => props.onChangeMyScope(sc())}
                    accessibilityState={{ selected: active() }}
                    hoverStyle={active() ? undefined : { backgroundColor: themeColor("segmented-hover-bg", tokens().surfaceHover) }}
                    style={{
                      height: 26,
                      paddingHorizontal: SPACE["3"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: active() ? themeColor("segmented-selected-border", tokens().borderDefault) : "transparent",
                      backgroundColor: active() ? themeColor("segmented-selected-bg", tokens().surfaceCard) : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: FONT.xs,
                        color: active() ? themeColor("text-primary", tokens().textPrimary) : themeColor("segmented-option-fg", tokens().textSecondary),
                      }}
                    >
                      {tr(`team.issues.my.${sc()}`)}
                    </Text>
                  </Button>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      {/* 2. Toolbar row */}
      <View
        style={{
          paddingHorizontal: SPACE["4"],
          paddingVertical: SPACE["2"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["2"],
        }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"], minWidth: 0 }}>
          <If when={!props.isMyIssues}>
            <IssueScopeTabs tab={props.config.tab} onTab={(tab) => props.onPatchConfig({ tab })} />
          </If>

          <IssueSearchBox query={props.searchQuery} onChange={props.onSearchChange} />
          <IssueRunsChip
            issues={props.issues}
            narrowed={countActiveIssueFilters(props.config.filters) > 0 || Boolean(props.searchQuery.trim()) || (!props.isMyIssues && props.config.tab !== "all")}
            config={props.config}
            failedOnly={props.failedOnly}
            onPatchConfig={props.onPatchConfig}
            onToggleFailedOnly={props.onToggleFailedOnly}
            onOpenIssue={props.onOpenIssue}
          />
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1"], minWidth: 0, maxWidth: "100%" }}>
          <IssueFilterMenu
            config={props.config}
            filterCount={filterCount()}
            without={props.isMyIssues ? FIXED_BY_SCOPE[props.myScope] : undefined}
            countsOf={props.countsOf}
            facets={() => ({
              spaceId: resolveActiveSpaceId(),
              query: buildIssueFacetsQuery(props.config, {
                searchQuery: props.searchQuery,
                scope: props.isMyIssues ? props.myScope : undefined,
              }),
            })}
            onPatchConfig={props.onPatchConfig}
          />
          <IssueDisplayMenu config={props.config} onPatchConfig={props.onPatchConfig} />
          <If when={props.savedViewDirty && props.activeSavedView && canEditView(props.activeSavedView) ? props.activeSavedView : null}>
            {(view) => <PillButton testID="team-saved-view-update-btn" size="xs" label={tr("teamIssueViews.save")} onPress={() => void saveChangedView(view(), props, props.onSavedViewUpdated)} />}
          </If>

          <IssueModeMenu
            mode={props.config.mode}
            onMode={(mode) => props.onPatchConfig({ mode })}
            name={props.activeSavedView?.name}
            more={(close) => (
              <>
              <If when={savedViews().length > 0}>
                {rule()}
                {entry(close, "team-view-saved-all", tr("teamIssueViews.all"), !props.activeSavedView, () => props.onSelectSavedView(null))}
                <Each of={savedViews()} key={(view) => view.id}>
                  {(view, at) => (
                    <View>
                      <If when={view().shared !== savedViews()[at() - 1]?.shared}>
                        <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>{tr(view().shared ? "teamIssueViews.team" : "teamIssueViews.personal")}</Text>
                      </If>
                      {entry(close, `team-view-saved-${view().id}`, view().name, props.activeSavedView?.id === view().id, () => props.onSelectSavedView(view()), view().shared ? "users" : undefined)}
                    </View>
                  )}
                </Each>
              </If>
              <If when={!isGuest() || savedViews().length > 0}>{rule()}</If>
              <If when={!isGuest()}>{entry(close, "team-view-save-current", tr("teamIssueViews.saveViewMenu"), false, () => dialog.set("save"))}</If>
              {/* Names, sharing and deleting: nothing to do as long as there is none. */}
              <If when={savedViews().length > 0}>{entry(close, "team-saved-views-toggle", tr("teamIssueViews.manageMenu"), false, () => dialog.set("manage"))}</If>
              </>
            )}
          />
        </View>
      </View>

      <IssueFilterChips
        config={props.config}
        failedOnly={props.failedOnly}
        onPatchConfig={props.onPatchConfig}
        onToggleFailedOnly={props.onToggleFailedOnly}
        onClearAllFilters={props.onClearAllFilters}
      />

      <If when={dialog() === "save"}>
        <SaveViewDialog isMyIssues={props.isMyIssues} myScope={props.myScope} config={props.config} onClose={() => dialog.set(null)} onSaved={props.onSavedViewUpdated} />
      </If>
      <If when={dialog() === "manage"}>
        <ManageViewsDialog isMyIssues={props.isMyIssues} onClose={() => dialog.set(null)} onDeleted={(id) => props.activeSavedView?.id === id && props.onSelectSavedView(null)} />
      </If>
    </View>
  );
}
