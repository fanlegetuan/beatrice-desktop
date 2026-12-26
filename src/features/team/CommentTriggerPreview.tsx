/**
 * [INPUT]:  What the server says a comment would set off, whom the user has left out, and what is to happen to a run under way.
 * [OUTPUT]: "X begins once sent" with the list behind it, to leave some out; who cannot begin and why; whether to put the comment into the turn
 *           under way or to stop that.
 * [POS]:    `src/features/team/`, a part of `IssueCommentComposer.tsx`. Upstream: `TriggerPreview` in `issues/detail/CommentComposer.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { CommentTriggerPreviewResult } from "../../transport/team/issuesApi";
import { Checkbox, paint } from "../settings/SettingsKit";
import { TeamAvatarBadge } from "./TeamNavBits";
import type { CommentSteering, SteerActionMode } from "./issueDetailModel";

const MOST_FACES = 4;

export function CommentTriggerPreview(props: { spaceId: string; preview: CommentTriggerPreviewResult; suppressed: readonly string[]; onToggle: (employeeId: string) => void }): JSX.Element {
  const open = signal(false);
  const everyone = () => props.preview.employees;
  const starting = () => everyone().filter((employee) => !props.suppressed.includes(employee.id));
  const label = (): string =>
    starting().length === 0 ? tr("teamIssues.preview.noneStart") : starting().length === 1 ? trVars("teamIssues.preview.willStartOne", { name: starting()[0]!.name }) : trVars("teamIssues.preview.willStartMany", { count: starting().length });
  return (
    <If when={everyone().length > 0 || props.preview.blocked.length > 0}>
      <View testID="team-comment-trigger-preview" accessibilityLabel={tr("teamIssues.preview.label")} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"] }}>
        <If when={everyone().length > 0}>
          <AppPopover
            open={open()}
            onOpenChange={({ open: next }) => open.set(next)}
            placement="top"
            align="start"
            popupStyle={{ width: 288, padding: SPACE["1"] }}
            trigger={
              <Button testID="team-comment-trigger-list" accessibilityState={{ expanded: open() }} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 24, maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6, borderRadius: RADIUS.md, backgroundColor: open() ? paint.hover() : "transparent" }}>
                <View style={{ flexDirection: "row", flexShrink: 0 }}>
                  <Each of={(starting().length > 0 ? starting() : everyone()).slice(0, MOST_FACES)} key={(employee) => employee.id}>
                    {(employee, at) => (
                      <View style={{ marginLeft: at() > 0 ? -5 : 0 }}>
                        <TeamAvatarBadge name={employee().name} id={employee().id} kind="employee" size={16} />
                      </View>
                    )}
                  </Each>
                </View>
                <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{label()}</Text>
                <Icon name="chevron-down" size={12} color={paint.secondary()} />
              </Button>
            }
          >
            <View>
              <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: 6, paddingBottom: SPACE["1"], fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamIssues.preview.title")}</Text>
              <Each of={everyone()} key={(employee) => employee.id}>
                {(employee) => {
                  const on = () => !props.suppressed.includes(employee().id);
                  return (
                    <Button
                      testID={`team-trigger-suppress-${employee().id}`}
                      role="checkbox"
                      accessibilityLabel={employee().name}
                      accessibilityState={{ checked: on() }}
                      tooltip={employee().reason ? beatriceTooltip(employee().reason) : undefined}
                      onPress={() => props.onToggle(employee().id)}
                      hoverStyle={{ backgroundColor: paint.hover() }}
                      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: 6, borderRadius: RADIUS.md }}
                    >
                      <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: 4, borderWidth: on() ? 0 : 1, borderColor: paint.tertiary(), backgroundColor: on() ? themeColor("accent-cta-bg", activeTheme().tokens.accentBg) : "transparent" }}>
                        <If when={on()}>
                          <Icon name="check" size={12} color={themeColor("accent-pure-cta-fg", activeTheme().tokens.accentFg)} />
                        </If>
                      </View>
                      <TeamAvatarBadge name={employee().name} id={employee().id} kind="employee" size="sm" />
                      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, color: on() ? paint.primary() : paint.tertiary(), textDecorationLine: on() ? "none" : "line-through", numberOfLines: 1, textOverflow: "ellipsis" }}>{employee().name}</Text>
                      <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.tertiary() }}>{tr(`teamIssues.preview.source.${employee().source}`, employee().source)}</Text>
                    </Button>
                  );
                }}
              </Each>
            </View>
          </AppPopover>
        </If>
        <Each of={props.preview.blocked} key={(target) => `${target.target_type}:${target.target_id}`}>
          {(target) => (
            <View testID={`team-comment-blocked-${target().target_id}`} tooltip={beatriceTooltip(tr("teamIssues.preview.blockedTitle"))} style={{ height: 24, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: 6 }}>
              <Icon name="triangle-alert" size={12} color={paint.error()} />
              <Text style={{ fontSize: FONT.xs, color: paint.error() }}>
                {`${resolveActorName(props.spaceId, target().target_type === "squad" ? "squad" : "employee", target().target_id, target().target_id)} · ${tr(`team.comment.outcomeReason.${target().reason_code}`, target().reason_code)}`}
              </Text>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

/** For a comment to someone at work: into the turn under way, instead of it, or, with neither, after it. */
export function CommentSteerChoice(props: { name: string; steering: CommentSteering; onChoose: (mode: SteerActionMode) => void }): JSX.Element {
  const action = () => props.steering.action;
  return (
    <View style={{ gap: SPACE["1"] }}>
      <If when={action() !== null}>
        <View testID="team-comment-steer-bar" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE["3"], rowGap: SPACE["1"] }}>
          <If when={props.steering.canSteer}>
            <Checkbox inline testID="team-steer-mode-steer" label={trVars("teamIssues.steer.option", { name: props.name })} checked={action() === "steer"} onChange={(on) => props.onChoose(on ? "steer" : "after_run")} />
          </If>
          <Checkbox inline testID="team-steer-mode-restart" label={trVars("teamIssues.steer.restartOption", { name: props.name })} checked={action() === "restart"} onChange={(on) => props.onChoose(on ? "restart" : "after_run")} />
          <If when={action() === "after_run"}>
            <Text testID="team-steer-after-run" style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{trVars("teamIssues.steer.afterRunHint", { name: props.name })}</Text>
          </If>
        </View>
      </If>
      <If when={props.steering.attachmentsBlockSteer}>
        <Text testID="team-comment-steer-attachment-notice" style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamIssues.steer.attachmentNotice")}</Text>
      </If>
    </View>
  );
}
