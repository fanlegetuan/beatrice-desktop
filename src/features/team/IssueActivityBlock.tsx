/**
 * [INPUT]:  What happened to an issue between two discussions.
 * [OUTPUT]: One line for each: who did what and when. Several fold to "N activities"; those at the end stay open, the last eight of them.
 * [POS]:    `src/features/team/`, in `IssueCommentsSection.tsx`. Upstream: `ActivityBlock`, `ActivityLine` in `issues/detail/Timeline.tsx`.
 */
import { Text, View, signal, type Accessor, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { trVars } from "../../i18n";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";
import { TeamAvatarBadge } from "./TeamNavBits";
import type { FormattedActivityLine } from "./issueActivityFormat";
import { IssuePrioritySvgIcon, IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { fullTime, timeLabel } from "./teamTime";

const LAST_VISIBLE = 8;
const ICONS: Record<string, IconName> = { start_date_changed: "calendar-clock", due_date_changed: "calendar", labels_changed: "tag" };

function ActivityIcon(props: { line: FormattedActivityLine }): JSX.Element {
  const status = () => spaceStatuses().find((entry) => entry.key === props.line.to);
  const sign = () => (props.line.action?.startsWith("wakeup_") ? "alarm-clock" : ICONS[props.line.action ?? ""]);
  return (
    <If
      when={props.line.action === "status_changed" || props.line.action === "workflow_handoff" ? props.line.to : null}
      else={
        <If
          when={props.line.action === "priority_changed" ? props.line.to : null}
          else={
            <If when={sign()} else={<TeamAvatarBadge name={props.line.actorName} avatar={props.line.actorAvatar} kind={props.line.actorKind} size={16} />}>
              {(name) => <Icon name={name()} size={16} color={paint.secondary()} />}
            </If>
          }
        >
          {(priority) => <IssuePrioritySvgIcon priority={priority()} size={16} />}
        </If>
      }
    >
      {(key) => <IssueStatusSvgIcon statusKey={key()} statusCategory={status()?.category} color={status()?.color} size={16} />}
    </If>
  );
}

function ActivityLine(props: { line: FormattedActivityLine; now: Accessor<number> }): JSX.Element {
  return (
    <View testID={`team-activity-row-${props.line.id}`} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingVertical: SPACE["1"] }}>
      <View style={{ width: 16, flexShrink: 0, alignItems: "center" }}>
        <ActivityIcon line={props.line} />
      </View>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], lineHeight: 20, color: paint.secondary() }}>
        <Text style={{ fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.line.actorName}</Text>
        {` ${props.line.actionText}`}
      </Text>
      <If when={(props.line.count ?? 1) > 1}>
        <View style={{ flexShrink: 0, paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.sm, backgroundColor: paint.chip() }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>{trVars("teamIssues.activity.coalesced", { count: props.line.count ?? 1 })}</Text>
        </View>
      </If>
      <View tooltip={beatriceTooltip(fullTime(props.line.createdAt))} style={{ flexShrink: 0 }}>
        <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{timeLabel(props.line.createdAt, props.now())}</Text>
      </View>
    </View>
  );
}

export function IssueActivityBlock(props: { lines: readonly FormattedActivityLine[]; /** The last thing on the timeline. */ trailing: boolean; now: Accessor<number> }): JSX.Element {
  /** `null`: as it is by itself. */
  const chosen = signal<boolean | null>(null);
  const older = signal(false);
  const open = () => chosen() ?? props.trailing;
  const hidden = () => (props.trailing && !older() ? Math.max(0, props.lines.length - LAST_VISIBLE) : 0);
  const toggle = (icon: () => IconName, label: () => string, onPress: () => void): JSX.Element => (
    <Button onPress={onPress} accessibilityState={{ expanded: open() }} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingVertical: SPACE["1"] }}>
      <Icon name={icon()} size={14} color={paint.secondary()} />
      <Text style={{ fontSize: FONT["13"], color: paint.secondary() }}>{label()}</Text>
    </Button>
  );
  const all = () => trVars("teamIssues.activity.count", { count: props.lines.length });
  return (
    <View testID="team-activity-block">
      <If when={props.lines.length > 1}>
        <If when={open() && hidden() > 0} else={toggle(() => (open() ? "chevron-down" : "chevron-right"), all, () => chosen.set(!open()))}>
          {toggle(() => "chevron-right", () => trVars("teamIssues.activity.showOlder", { count: hidden() }), () => older.set(true))}
        </If>
      </If>
      <If when={open() || props.lines.length === 1}>
        <Each of={props.lines.slice(hidden())} key={(line) => line.id}>{(line) => <ActivityLine line={line()} now={props.now} />}</Each>
      </If>
    </View>
  );
}
