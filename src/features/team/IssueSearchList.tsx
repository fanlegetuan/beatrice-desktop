/**
 * [INPUT]:  The issues of the space.
 * [OUTPUT]: `IssueSearchList`: finds one by its number or title, the last changed first; duplicates of others are left out.
 * [POS]:    `src/features/team/`, for `IssueWritePrompts.tsx`. Upstream: `issues/detail/IssueSearchList.tsx`.
 */
import { Scroll, Text, View, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { tr } from "../../i18n";
import { spaceIssues } from "../../state/teamStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueSummary } from "../../transport/types";
import { matchesText } from "../../utils/pinyin";
import { IssueStatusSvgIcon } from "./issueBoardStyleHelpers";

const MOST = 20;

export function searchIssues(query: string, options: { excludeIds: readonly string[]; unfinished?: boolean }, issues: readonly TeamIssueSummary[] = spaceIssues()): TeamIssueSummary[] {
  const wanted = query.trim().toLowerCase();
  return issues
    .filter(
      (issue) =>
        !options.excludeIds.includes(issue.id) &&
        !(options.unfinished && (issue.status_category === "done" || issue.status_category === "closed")) &&
        (!wanted || issue.identifier.toLowerCase().includes(wanted) || matchesText(issue.title, wanted)),
    )
    .sort((a, b) => Date.parse(b.updated_at ?? "") - Date.parse(a.updated_at ?? "") || 0)
    .slice(0, MOST);
}

export function IssueSearchList(props: { testID: string; excludeIds: readonly string[]; unfinished?: boolean; onPick: (issue: TeamIssueSummary) => void }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const query = signal("");
  const found = () => searchIssues(query(), props);
  return (
    <View style={{ gap: SPACE["1"], flexShrink: 1, minHeight: 0 }}>
      <Input
        autoCorrect={false}
        testID={`${props.testID}-search`}
        autoFocus
        value={query()}
        placeholder={tr("teamIssues.relations.search")}
        onChange={({ value }) => query.set(value)}
        style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault), fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary) }}
      />
      <Scroll style={{ maxHeight: 256, flexShrink: 1 }}>
        <Each of={found()} key={(issue) => issue.id}>
          {(issue) => (
            <Button
              testID={`${props.testID}-${issue().id}`}
              onPress={() => {
                query.set("");
                props.onPick(issue());
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.md }}
            >
              <IssueStatusSvgIcon statusKey={issue().status_key} statusCategory={issue().status_category} size={14} />
              <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>{issue().identifier}</Text>
              <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>{issue().title}</Text>
            </Button>
          )}
        </Each>
        <If when={found().length === 0}>
          <Text style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1.5"], fontSize: FONT.sm, color: themeColor("text-tertiary", tokens().textTertiary) }}>{tr("teamIssues.picker.empty")}</Text>
        </If>
      </Scroll>
    </View>
  );
}
