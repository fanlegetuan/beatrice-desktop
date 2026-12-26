/**
 * [INPUT]:  An issue of a list or board.
 * [OUTPUT]: What a card shows if asked to beside its own fields: `MergeRequestChips`, each opening its page, and `CustomValues`, the values of
 *           chosen custom properties; and always `WakeupCue`: what it waits for before somebody goes on with it.
 * [POS]:    `src/features/team/`, in `IssueBoardCard.tsx` and `IssueListViewCanvas.tsx`. Upstream: `issues/IssueMergeRequests.tsx`,
 *           `wakeups/WakeupCardCue.tsx`, `CustomProps` in `issues/IssueViews.tsx`.
 */
import { Text, View, openUrl, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpaceId, credentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { wakeupCueOf } from "../../state/spaceWakeups";
import { spaceCustomProperties } from "../../state/teamP1Store";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { blend } from "../../theme/blend";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { IssueMergeRequest, TeamIssueSummary } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { customPropertyText } from "./CopyParentFields";
import { resolveIssueStatusLabel } from "./issueActivityFormat";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { awaitsReplyFrom, describeTrigger, waitingText, type ConditionNames } from "./wakeupText";

const MOST_REQUESTS = 2;
const REQUEST: Record<IssueMergeRequest["state"], { icon: IconName; color: () => string }> = {
  open: { icon: "git-pull-request-arrow", color: () => themeColor("diff-add-fg", paint.success()) },
  draft: { icon: "git-pull-request-draft", color: () => paint.tertiary() },
  merged: { icon: "git-merge", color: () => paint.focus() },
  closed: { icon: "git-pull-request-closed", color: () => paint.error() },
};

export function MergeRequestChips(props: { issue: TeamIssueSummary }): JSX.Element {
  const known = () => (props.issue.merge_requests ?? []).filter((request) => /^https?:\/\//i.test(request.html_url));
  const shown = () => known().slice(0, MOST_REQUESTS);
  const hidden = () => Math.max(known().length, props.issue.merge_request_count ?? 0) - shown().length;
  return (
    <If when={shown().length > 0}>
      <View testID={`team-issue-requests-${props.issue.id}`} style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
        <Each of={shown()} key={(request) => request.id}>
          {(request) => {
            const about = () => `${request().repo} !${request().number} · ${tr(`teamVcs.pr.state.${request().state}`)}`;
            return (
              <Button
                testID={`team-issue-request-${request().id}`}
                role="link"
                accessibilityLabel={about()}
                tooltip={beatriceTooltip([about(), request().title].filter(Boolean).join("\n"))}
                onPress={() => void openUrl(request().html_url).catch((err) => reportSilentError("team.mergeRequest.open", err))}
                hoverStyle={{ backgroundColor: paint.hover() }}
                style={{ minWidth: 0, maxWidth: 144, flexShrink: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: 6, paddingVertical: 2, borderRadius: RADIUS.md, backgroundColor: paint.chip() }}
              >
                <Icon name={REQUEST[request().state].icon} size={12} color={REQUEST[request().state].color()} />
                <If when={props.issue.merge_requests_span_repos}>
                  <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["11"], color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{request().repo.split("/").at(-1) ?? ""}</Text>
                </If>
                <Text style={{ flexShrink: 0, fontSize: FONT["11"], color: paint.secondary() }}>{`!${request().number}`}</Text>
              </Button>
            );
          }}
        </Each>
        <If when={hidden() > 0}>
          <Text style={{ flexShrink: 0, fontSize: FONT["11"], color: paint.tertiary() }}>{`+${hidden()}`}</Text>
        </If>
      </View>
    </If>
  );
}

const memberName = (spaceId: string) => (ref: string): string => {
  const id = ref.split(":")[1] ?? "";
  return resolveActorName(spaceId, "member", id, ref);
};

/** The chosen properties this issue has something in; a box that is not ticked is nothing. */
export function shownProperties(issue: TeamIssueSummary, chosen: readonly string[]): { id: string; name: string; text: string }[] {
  if (chosen.length === 0 || !issue.properties) return [];
  return chosen.flatMap((id) => {
    const property = spaceCustomProperties().find((other) => other.id === id && !other.archived && !other.archived_at);
    const value = issue.properties![id];
    if (!property || value === undefined || value === null || value === "") return [];
    if (property.type === "checkbox") return value === true ? [{ id, name: property.name, text: "✓" }] : [];
    const text = customPropertyText(property, value, memberName(issue.space_id || activeSpaceId()));
    return text ? [{ id, name: property.name, text }] : [];
  });
}

export function CustomValues(props: { issue: TeamIssueSummary; chosen: readonly string[] }): JSX.Element {
  return (
    <Each of={shownProperties(props.issue, props.chosen)} key={(one) => one.id}>
      {(one) => (
        <View testID={`team-issue-property-${props.issue.id}-${one().id}`} tooltip={beatriceTooltip(one().name)} style={{ maxWidth: 160, minWidth: 0, flexShrink: 1 }}>
          <Text style={{ fontSize: FONT.xs, color: paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{one().text}</Text>
        </View>
      )}
    </Each>
  );
}

export const wakeupNames = (spaceId: string): ConditionNames => ({
  actor: (type, id) => resolveActorName(spaceId, type as "member", id),
  status: (key) => resolveIssueStatusLabel(key, key, spaceStatuses()),
  label: (id) => getSpaceCatalog(spaceId).labels[id]?.name,
  property: (id, value) => {
    const property = spaceCustomProperties().find((other) => other.id === id);
    return property && { name: property.name, value: customPropertyText(property, value, memberName(spaceId)) };
  },
});

export function WakeupCue(props: { issue: TeamIssueSummary }): JSX.Element {
  const names = () => wakeupNames(props.issue.space_id || activeSpaceId());
  const cue = () => wakeupCueOf(props.issue.id);
  const waiting = () => {
    const now = cue();
    return now?.kind === "waiting" ? now : null;
  };
  return (
    <>
      <If when={cue()?.kind === "paused"}>
        <View testID={`team-issue-wakeup-${props.issue.id}`} style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
          <Icon name="triangle-alert" size={12} color={paint.warning()} />
          <Text style={{ fontSize: FONT["11"], color: paint.warning() }}>{tr("teamWakeups.wait.paused")}</Text>
        </View>
      </If>
      <If when={waiting()}>
        {(now) => {
          const first = () => now().previews[0]!;
          const mine = () => awaitsReplyFrom(first(), credentials()?.userId);
          const color = () => (mine() ? blend(themeColor("card-status-awaiting", paint.focus()), paint.primary(), 0.75) : paint.secondary());
          const details = () =>
            [trVars("teamWakeups.wait.upcoming", { count: now().count }), ...now().previews.map((rule) => `${describeTrigger(rule, names())} · ${trVars("teamWakeups.wake_agent", { agent: rule.employee_name })}`)].join("\n");
          return (
            <View testID={`team-issue-wakeup-${props.issue.id}`} tooltip={beatriceTooltip(details())} style={{ minWidth: 0, flexShrink: 1, alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <Icon name="bell" size={12} color={color()} />
              <Text style={{ flexShrink: 1, minWidth: 0, maxWidth: 144, fontSize: FONT["11"], fontWeight: mine() ? WEIGHT.medium : WEIGHT.normal, color: color(), numberOfLines: 1, textOverflow: "ellipsis" }}>{mine() ? tr("teamWakeups.wait.reply_you") : waitingText(first(), names())}</Text>
              <If when={now().count > 1}>
                <Text style={{ flexShrink: 0, fontSize: FONT["11"], color: color() }}>{`+${now().count - 1}`}</Text>
              </If>
            </View>
          );
        }}
      </If>
    </>
  );
}
