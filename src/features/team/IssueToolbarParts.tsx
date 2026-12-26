/**
 * [INPUT]:  How a list of issues is shown and narrowed (`IssueViewConfig`).
 * [OUTPUT]: The parts of the bar above such a list: search, the filters in force, and the line about hidden statuses.
 * [POS]:    `src/features/team/`. The issue pages and the work of a digital employee use them. Upstream: `issues/IssuesView.tsx`.
 */
import { Text, View, effect, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { teamIssuesSearchFocusNonce } from "../../state/teamChatWindowStore";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { spaceLabels, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { spaceProjects } from "../../state/teamStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { resolveIssueStatusLabel } from "./issueActivityFormat";
import { propertyFilterText } from "./IssuePropertyFilterMenu";
import { propertyNamed } from "./issueFieldNames";
import { propertyKey } from "./issuePropertyViews";
import { hasDateFilter, type IssueViewConfig, type IssueViewFilters } from "./issueViewsModel";

const tokens = () => activeTheme().tokens;
type PatchConfig = (patch: Partial<IssueViewConfig>) => void;

/** A button until it is needed. */
export function IssueSearchBox(props: { query: string; onChange: (query: string) => void }): JSX.Element {
  const searchOpen = signal(false);
  let lastSearchFocusNonce = teamIssuesSearchFocusNonce();
  effect(() => {
    const n = teamIssuesSearchFocusNonce();
    if (n === lastSearchFocusNonce) return;
    lastSearchFocusNonce = n;
    searchOpen.set(true);
  });
  return (
    <If
      when={searchOpen() || Boolean(props.query.trim())}
      else={
        <Button
          testID="team-issue-search-toggle"
          accessibilityLabel={tr("team.searchPlaceholder")}
          tooltip={beatriceTooltip(tr("team.searchPlaceholder"), undefined, "bottom")}
          onPress={() => searchOpen.set(true)}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            width: 28,
            height: 28,
            borderRadius: RADIUS.md,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="search" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
      }
    >
      <View style={{ width: 170 }}>
        <Input
          autoCorrect={false}
          testID="team-issue-search"
          value={props.query}
          placeholder={tr("team.searchPlaceholder")}
          onChange={({ value }) => props.onChange(value)}
          onBlur={() => {
            if (!props.query.trim()) searchOpen.set(false);
          }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("chat-input-border", tokens().chatInputBorder),
            backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
            fontSize: FONT.xs,
            color: themeColor("text-primary", tokens().textPrimary),
            placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
          }}
        />
      </View>
    </If>
  );
}

interface Chip {
  key: string;
  label: string;
  /** What must be the case; without, the label says it all. */
  text?: string;
  clear: () => void;
}

const actorText = (ref: string): string => {
  if (ref === "none") return tr("teamIssues.assignee.none");
  const [type = "", ...rest] = ref.split(":");
  return resolveActorName(resolveActiveSpaceId(), type as "member" | "employee" | "squad", rest.join(":"), ref);
};
const labelText = (id: string): string => {
  if (id === "none") return tr("team.issues.filter.unlabeled");
  return Object.values(getSpaceCatalog(resolveActiveSpaceId()).labels).find((label) => label.id === id)?.name ?? spaceLabels().find((label) => label.id === id)?.name ?? id;
};

/** Each kind of list a filter may have: what it is called, and what its values are. */
const LISTS = [
  ["status", "team.issues.filter.status", (key: string) => resolveIssueStatusLabel(key, key, spaceStatuses())],
  ["priority", "team.issues.filter.priority", (key: string) => tr(`team.inbox.priority.${key}`)],
  ["assignee", "team.issues.filter.assignee", actorText],
  ["creator", "team.issues.filter.creator", actorText],
  ["project", "team.issues.filter.project", (id: string) => (id === "none" ? tr("team.issues.filter.noProject") : (spaceProjects().find((project) => project.id === id)?.name ?? id))],
  ["project_status", "team.issues.filter.projectStatus", (key: string) => tr(`team.org.projects.status.${key}`)],
  ["label", "team.issues.filter.labels", labelText],
  ["read_state", "team.issues.filter.readState", (key: string) => tr(`team.issues.filter.${key}`)],
] as const;

/** What the list is narrowed by, in words; each can be taken away. */
export function IssueFilterChips(props: {
  config: IssueViewConfig;
  failedOnly: boolean;
  onPatchConfig: PatchConfig;
  onToggleFailedOnly: () => void;
  onClearAllFilters: () => void;
}): JSX.Element {
  const chips = (): Chip[] => {
    const { filters } = props.config;
    const without = (patch: Partial<IssueViewFilters>) => (): void => props.onPatchConfig({ filters: { ...props.config.filters, ...patch } });
    const { date } = filters;
    return [
      ...LISTS.filter(([key]) => filters[key]?.length).map(([key, label, text]) => ({ key, label: tr(label), text: filters[key]!.map(text).join(", "), clear: without({ [key]: undefined }) })),
      ...Object.entries(filters.property ?? {})
        .filter(([, values]) => values.length > 0)
        .map(([id, values]) => {
          const property = propertyNamed(propertyKey(id));
          return {
            key: `property-${id}`,
            label: property?.name ?? tr("team.issues.filter.property"),
            text: property ? propertyFilterText(property, values) : "",
            clear: () => without({ property: Object.fromEntries(Object.entries(props.config.filters.property ?? {}).filter(([other]) => other !== id)) })(),
          };
        }),
      ...(date && hasDateFilter(filters) ? [{ key: "date", label: tr(`teamIssueViews.filter.dateField.${date.field}`), text: `${date.from ?? "…"} → ${date.to ?? "…"}`, clear: without({ date: undefined }) }] : []),
      ...(["subscribed", "archived", "working", "idle"] as const).filter((key) => filters[key]).map((key) => ({ key, label: tr(`team.issues.filter.${key}`), clear: without({ [key]: undefined }) })),
      ...(props.failedOnly ? [{ key: "failed", label: tr("team.issues.filter.failed"), clear: () => props.onToggleFailedOnly() }] : []),
    ];
  };
  return (
    <If when={chips().length > 0}>
      <View
        testID="team-issues-filter-chips"
        style={{
          paddingHorizontal: SPACE["4"],
          paddingVertical: SPACE["1.5"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: SPACE["1.5"],
        }}
      >
        <Each of={chips()} key={(chip) => chip.key}>
          {(chip) => (
            <View
              testID={`team-chip-${chip().key}`}
              // Cut off when there are many: all of it when pointed at.
              tooltip={chip().text ? beatriceTooltip(`${chip().label} ${chip().text}`) : undefined}
              style={{ height: 24, maxWidth: 320, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: SPACE["2"], paddingRight: SPACE["1"], borderRadius: RADIUS.full, backgroundColor: themeColor("surface-chip", tokens().accentSoft) }}
            >
              <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>{chip().label}</Text>
              <If when={chip().text}>
                <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>{chip().text}</Text>
              </If>
              <Button
                testID={`team-chip-clear-${chip().key}`}
                accessibilityLabel={trVars("teamIssueViews.filter.clearOne", { name: chip().label })}
                onPress={() => chip().clear()}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{ width: 16, height: 16, flexShrink: 0, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="x" size={12} color={themeColor("text-primary", tokens().textPrimary)} />
              </Button>
            </View>
          )}
        </Each>
        <Button
          testID="team-clear-filters-btn"
          onPress={props.onClearAllFilters}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ height: 24, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.full, justifyContent: "center" }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>{tr("teamIssues.filter.reset")}</Text>
        </Button>
      </View>
    </If>
  );
}

/** Upstream IssuesView.tsx:949-963 */
export function IssueHiddenFooter(props: { config: IssueViewConfig; count: number; statusKeys: readonly string[]; onPatchConfig: PatchConfig }): JSX.Element {
  return (
    <View
      testID="team-issues-hidden-footer"
      style={{
        flexShrink: 0,
        paddingHorizontal: SPACE["4"],
        paddingVertical: SPACE["1.5"],
        borderTopWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1.5"],
      }}
    >
      <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
        {trVars("team.issues.hidden.count", {
          count: props.count,
          names: props.statusKeys.map((key) => resolveIssueStatusLabel(key, key, spaceStatuses())).join("、"),
        })}
      </Text>
      <Button
        testID="team-issues-unhide-btn"
        onPress={() =>
          props.onPatchConfig({ hidden_statuses: props.config.hidden_statuses.filter((key) => !props.statusKeys.includes(key)) })
        }
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: 2, borderRadius: RADIUS.sm }}
      >
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("team.issues.hidden.show")}
        </Text>
      </Button>
    </View>
  );
}
