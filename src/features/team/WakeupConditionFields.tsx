/**
 * [INPUT]:  Wakeup form condition signals and space metadata (employees, members, statuses, labels, custom properties).
 * [OUTPUT]: `WakeupConditionFields` rendering the condition-specific sub-forms (`at`, `recurring`, `reply`,
 *           `run_end`, `children`, `field`, `pull_request`, `other_issue`, `custom`, and event mode/wait/timeout controls).
 * [POS]:    `src/features/team/`, extracted from `WakeupCreatePopover.tsx`.
 */
import { Text, View, type JSX, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { spaceCustomProperties } from "../../state/teamP1Store";
import { spaceLabels, spaceMembers, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamEmployeeDetail, TeamIssueSummary } from "../../transport/types";
import { DateField, DateTimeField } from "./DateTimeField";
import { localizedStatusName } from "./statusNames";
import {
  AT_PRESETS,
  OTHER_ISSUE_STATE_OPTIONS,
  PR_EVENT_OPTIONS,
  RECURRENCE_OPTIONS,
  WAKEUP_MAX_FIRES_OPTIONS,
  WAKEUP_WAIT_DAYS_OPTIONS,
  isEventWakeupCondition,
  type AtPresetKey,
  type RecurrenceKey,
  type WakeupConditionKey,
  type WakeupEventMode,
  type WakeupFieldTarget,
  type WakeupOtherIssueState,
  type WakeupPrEvent,
} from "./wakeupCreateModel";

export interface WakeupConditionFieldsProps {
  cond: () => WakeupConditionKey;
  createSubMenu: Signal<"cond" | "at" | "freq" | "emp" | null>;
  atPreset: Signal<AtPresetKey>;
  customAtDraft: Signal<string>;
  customAtInvalid: () => boolean;
  recurrence: Signal<RecurrenceKey>;
  untilDraft: Signal<string>;
  untilWrong: () => string | null;
  eventMode: Signal<WakeupEventMode>;
  maxFires: Signal<number>;
  waitDays: Signal<number>;
  onTimeout: Signal<"wake" | "end">;
  fieldTarget: Signal<WakeupFieldTarget>;
  fieldStatusVal: Signal<string>;
  fieldAssigneeType: Signal<"member" | "employee">;
  fieldPropertyId: Signal<string>;
  fieldPropertyVal: Signal<string>;
  childrenStage: Signal<number | null>;
  filterActorType: Signal<"member" | "employee" | "">;
  filterActorId: Signal<string>;
  prEvent: Signal<WakeupPrEvent>;
  otherIssueId: Signal<string>;
  otherIssueState: Signal<WakeupOtherIssueState>;
  customEventTypes: Signal<string[]>;
  filterEmployeeId: Signal<string>;
  liveEmployees: () => TeamEmployeeDetail[];
  otherIssueCandidates: () => TeamIssueSummary[];
  formSelectPillStyle: (focused: boolean) => Record<string, unknown>;
}

const atPresetLabel = (k: AtPresetKey) =>
  k === "10m"
    ? tr("team.wakeups.at10m")
    : k === "1h"
      ? tr("team.wakeups.at1h")
      : k === "tomorrow"
        ? tr("team.wakeups.atTomorrow")
        : tr("team.wakeups.atCustom");

const freqLabel = (k: RecurrenceKey) =>
  k === "hourly"
    ? tr("team.wakeups.freqHourly")
    : k === "weekdays"
      ? tr("team.wakeups.freqWeekdays")
      : tr("team.wakeups.freqDaily");

export function WakeupConditionFields(props: WakeupConditionFieldsProps): JSX.Element {
  const tokens = () => activeTheme().tokens;

  const pillChip = (opts: {
    testID?: string;
    active: () => boolean;
    label: () => string;
    onPress: () => void;
    outlined?: boolean;
    padV?: number;
    padH?: number;
  }) => (
    <Button
      testID={opts.testID}
      onPress={opts.onPress}
      style={{
        paddingHorizontal: opts.padH ?? 8,
        paddingVertical: opts.padV ?? 3,
        borderRadius: RADIUS.full,
        ...(opts.outlined
          ? {
              borderWidth: 1,
              borderColor: opts.active()
                ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                : themeColor("border-default", tokens().borderSubtle),
            }
          : {
              backgroundColor: opts.active()
                ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                : themeColor("surface-chip", tokens().surfaceChip),
            }),
      }}
    >
      <Text
        style={{
          fontSize: FONT["11"],
          color: opts.outlined
            ? themeColor("text-primary", tokens().textPrimary)
            : opts.active()
              ? themeColor("accent-pure-cta-fg", tokens().accentFg)
              : themeColor("text-secondary", tokens().textSecondary),
        }}
      >
        {opts.label()}
      </Text>
    </Button>
  );

  return (
    <>
      {/* Condition: at */}
      <If when={props.cond() === "at"}>
        <View style={{ gap: SPACE["2"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <Text style={{ width: 64, fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.wakeups.timeLabel")}
            </Text>
            <AppPopover
              open={props.createSubMenu() === "at"}
              onOpenChange={({ open }) => props.createSubMenu.set(open ? "at" : null)}
              placement="bottom"
              align="start"
              popupStyle={{ width: 292, padding: SPACE["1.5"] }}
              trigger={
                <Button testID="team-wakeup-at-trigger" style={props.formSelectPillStyle(props.createSubMenu() === "at")}>
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {atPresetLabel(props.atPreset())}
                  </Text>
                  <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              }
            >
              <View testID="team-wakeup-at-menu" style={{ gap: 2 }}>
                {AT_PRESETS.map((p) => (
                  <Button
                    testID={`team-wakeup-at-opt-${p}`}
                    onPress={() => {
                      props.atPreset.set(p);
                      props.createSubMenu.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 34,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      backgroundColor: props.atPreset() === p ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {atPresetLabel(p)}
                    </Text>
                    <If when={props.atPreset() === p}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                ))}
              </View>
            </AppPopover>
          </View>
          <If when={props.atPreset() === "custom"}>
            <View style={{ gap: SPACE["1"] }}>
              <DateTimeField
                testID="team-wakeup-at-custom"
                label={tr("team.wakeups.atCustom")}
                value={props.customAtDraft()}
                onChange={(value) => props.customAtDraft.set(value)}
              />
              <If when={props.customAtInvalid()}>
                <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
                  {tr("teamWakeups.future_time")}
                </Text>
              </If>
            </View>
          </If>
        </View>
      </If>

      {/* Condition: recurring */}
      <If when={props.cond() === "recurring"}>
        <View style={{ gap: SPACE["2"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <Text style={{ width: 64, fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.wakeups.freqLabel")}
            </Text>
            <AppPopover
              open={props.createSubMenu() === "freq"}
              onOpenChange={({ open }) => props.createSubMenu.set(open ? "freq" : null)}
              placement="bottom"
              align="start"
              popupStyle={{ width: 292, padding: SPACE["1.5"] }}
              trigger={
                <Button testID="team-wakeup-freq-trigger" style={props.formSelectPillStyle(props.createSubMenu() === "freq")}>
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {freqLabel(props.recurrence())}
                  </Text>
                  <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              }
            >
              <View style={{ gap: 2 }}>
                {RECURRENCE_OPTIONS.map((fr) => (
                  <Button
                    testID={`team-wakeup-freq-opt-${fr}`}
                    onPress={() => {
                      props.recurrence.set(fr);
                      props.createSubMenu.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {freqLabel(fr)}
                    </Text>
                    <If when={props.recurrence() === fr}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                ))}
              </View>
            </AppPopover>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <Text style={{ width: 64, fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.wakeups.untilLabel")}
            </Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <DateField
                testID="team-wakeup-until"
                label={tr("team.wakeups.untilLabel")}
                value={props.untilDraft() || null}
                onChange={(day) => props.untilDraft.set(day ?? "")}
              />
            </View>
          </View>
          <If when={props.untilWrong()}>
            {(key) => <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>{tr(key())}</Text>}
          </If>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.wakeups.untilHint")}
          </Text>
        </View>
      </If>

      {/* Condition: reply (optional actor filter) */}
      <If when={props.cond() === "reply"}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"] }}>
          <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), paddingTop: 4 }}>
            {tr("team.wakeups.filterActorLabel")}
          </Text>
          <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            {pillChip({
              testID: "team-wakeup-reply-actor-any",
              active: () => !props.filterActorId(),
              label: () => tr("team.wakeups.filterAny"),
              onPress: () => {
                props.filterActorType.set("");
                props.filterActorId.set("");
              },
            })}
            <Each of={props.liveEmployees().slice(0, 6)} key={(e) => `emp:${e.id}`}>
              {(e) =>
                pillChip({
                  testID: `team-wakeup-reply-emp-${e().id}`,
                  active: () => props.filterActorType() === "employee" && props.filterActorId() === e().id,
                  label: () => e().display_name || e().name,
                  onPress: () => {
                    props.filterActorType.set("employee");
                    props.filterActorId.set(e().id);
                  },
                })
              }
            </Each>
            <Each of={spaceMembers().slice(0, 6)} key={(m) => `mem:${m.user_id}`}>
              {(m) =>
                pillChip({
                  testID: `team-wakeup-reply-mem-${m().user_id}`,
                  active: () => props.filterActorType() === "member" && props.filterActorId() === m().user_id,
                  label: () => m().display_name || m().user_id,
                  onPress: () => {
                    props.filterActorType.set("member");
                    props.filterActorId.set(m().user_id);
                  },
                })
              }
            </Each>
          </View>
        </View>
      </If>

      {/* Condition: run_end (optional filterEmployeeId) */}
      <If when={props.cond() === "run_end"}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"] }}>
          <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), paddingTop: 4 }}>
            {tr("team.wakeups.filterEmployeeLabel")}
          </Text>
          <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            {pillChip({
              testID: "team-wakeup-runend-emp-any",
              active: () => !props.filterEmployeeId(),
              label: () => tr("team.wakeups.filterAny"),
              onPress: () => props.filterEmployeeId.set(""),
            })}
            <Each of={props.liveEmployees().slice(0, 8)} key={(e) => e.id}>
              {(e) =>
                pillChip({
                  testID: `team-wakeup-runend-emp-${e().id}`,
                  active: () => props.filterEmployeeId() === e().id,
                  label: () => e().display_name || e().name,
                  onPress: () => props.filterEmployeeId.set(e().id),
                })
              }
            </Each>
          </View>
        </View>
      </If>

      {/* Condition: children (optional stage selector) */}
      <If when={props.cond() === "children"}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
          <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.wakeups.childrenStageLabel")}
          </Text>
          <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            {([null, 1, 2, 3, 4, 5] as const).map((st) =>
              pillChip({
                testID: `team-wakeup-children-stage-${st ?? "all"}`,
                active: () => props.childrenStage() === st,
                label: () => (st === null ? tr("team.wakeups.childrenStageAll") : String(st)),
                onPress: () => props.childrenStage.set(st),
              }),
            )}
          </View>
        </View>
      </If>

      {/* Condition: field (target switcher: status | assignee | label | property) */}
      <If when={props.cond() === "field"}>
        <View style={{ gap: SPACE["2"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.wakeups.fieldTargetLabel")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              {(
                [
                  ["status", "team.wakeups.fieldTargetStatus"],
                  ["assignee", "team.wakeups.fieldTargetAssignee"],
                  ["label", "team.wakeups.fieldTargetLabelOpt"],
                  ["property", "team.wakeups.fieldTargetProperty"],
                ] as const
              ).map(([k, lbl]) => (
                <Button
                  testID={`team-wakeup-field-target-${k}`}
                  onPress={() => {
                    props.fieldTarget.set(k);
                    props.fieldStatusVal.set(k === "status" ? "done" : "");
                  }}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor:
                      props.fieldTarget() === k
                        ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                        : themeColor("border-default", tokens().borderSubtle),
                    backgroundColor: props.fieldTarget() === k ? tokens().accentSoft : "transparent",
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr(lbl)}
                  </Text>
                </Button>
              ))}
            </View>
          </View>
          <If when={props.fieldTarget() === "status"}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
              <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.wakeups.fieldStatusLabel")}
              </Text>
              <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                <Each of={spaceStatuses()} key={(s) => s.key ?? s.id}>
                  {(st) => {
                    const key = () => st().key ?? st().name;
                    return pillChip({
                      testID: `team-wakeup-field-status-${key()}`,
                      active: () => props.fieldStatusVal() === key(),
                      label: () => localizedStatusName(st(), key()),
                      onPress: () => props.fieldStatusVal.set(key()),
                    });
                  }}
                </Each>
              </View>
            </View>
          </If>
          <If when={props.fieldTarget() === "assignee"}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, paddingLeft: 76 }}>
              <Each of={props.liveEmployees().slice(0, 6)} key={(e) => `fa-emp:${e.id}`}>
                {(e) =>
                  pillChip({
                    active: () => props.fieldAssigneeType() === "employee" && props.fieldStatusVal() === e().id,
                    label: () => e().display_name || e().name,
                    onPress: () => {
                      props.fieldAssigneeType.set("employee");
                      props.fieldStatusVal.set(e().id);
                    },
                  })
                }
              </Each>
              <Each of={spaceMembers().slice(0, 6)} key={(m) => `fa-mem:${m.user_id}`}>
                {(m) =>
                  pillChip({
                    active: () => props.fieldAssigneeType() === "member" && props.fieldStatusVal() === m().user_id,
                    label: () => m().display_name || m().user_id,
                    onPress: () => {
                      props.fieldAssigneeType.set("member");
                      props.fieldStatusVal.set(m().user_id);
                    },
                  })
                }
              </Each>
            </View>
          </If>
          <If when={props.fieldTarget() === "label"}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, paddingLeft: 76 }}>
              <Each of={spaceLabels().slice(0, 12)} key={(l) => l.id}>
                {(l) =>
                  pillChip({
                    active: () => props.fieldStatusVal() === l().id,
                    label: () => l().name,
                    onPress: () => props.fieldStatusVal.set(l().id),
                  })
                }
              </Each>
            </View>
          </If>
          <If when={props.fieldTarget() === "property"}>
            <View style={{ gap: SPACE["1.5"], paddingLeft: 76 }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                <Each of={spaceCustomProperties().filter((p) => !p.archived).slice(0, 10)} key={(p) => p.id}>
                  {(p) =>
                    pillChip({
                      active: () => props.fieldPropertyId() === p().id,
                      label: () => p().name,
                      onPress: () => props.fieldPropertyId.set(p().id),
                    })
                  }
                </Each>
              </View>
              <Input
                autoCorrect={false}
                value={props.fieldPropertyVal()}
                placeholder={tr("team.wakeups.fieldTargetProperty")}
                onChange={({ value }) => props.fieldPropertyVal.set(value)}
                style={{
                  height: 30,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  fontSize: FONT.xs,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              />
            </View>
          </If>
        </View>
      </If>

      {/* Condition: pull_request (MR checks / merged / conflicts) */}
      <If when={props.cond() === "pull_request"}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
          <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.wakeups.prEventLabel")}
          </Text>
          <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            {PR_EVENT_OPTIONS.map((ev) =>
              pillChip({
                testID: `team-wakeup-pr-${ev}`,
                active: () => props.prEvent() === ev,
                label: () => tr(`team.wakeups.pr.${ev}`),
                onPress: () => props.prEvent.set(ev),
              }),
            )}
          </View>
        </View>
      </If>

      {/* Condition: other_issue (linked issue + target state) */}
      <If when={props.cond() === "other_issue"}>
        <View style={{ gap: SPACE["2"] }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"] }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), paddingTop: 4 }}>
              {tr("team.wakeups.otherIssueLabel")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              <Each of={props.otherIssueCandidates()} key={(it) => it.id}>
                {(it) =>
                  pillChip({
                    testID: `team-wakeup-other-issue-${it().id}`,
                    active: () => props.otherIssueId() === it().id,
                    label: () => it().identifier,
                    onPress: () => props.otherIssueId.set(it().id),
                    outlined: true,
                  })
                }
              </Each>
            </View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.wakeups.otherIssueStateLabel")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              {OTHER_ISSUE_STATE_OPTIONS.map((st) =>
                pillChip({
                  testID: `team-wakeup-other-state-${st}`,
                  active: () => props.otherIssueState() === st,
                  label: () => tr(`team.wakeups.otherState.${st}`),
                  onPress: () => props.otherIssueState.set(st),
                }),
              )}
            </View>
          </View>
        </View>
      </If>

      {/* Event Mode (`once` vs `continuous` + `max_fires` + `waitDays` + `onTimeout`) */}
      <If when={isEventWakeupCondition(props.cond())}>
        <View style={{ gap: SPACE["1.5"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.wakeups.modeLabel")}
            </Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {(
                [
                  { id: "once", label: tr("team.wakeups.modeOnce") },
                  { id: "continuous", label: tr("team.wakeups.modeContinuous") },
                ] as const
              ).map((m) =>
                pillChip({
                  testID: `team-wakeup-mode-${m.id}`,
                  active: () => props.eventMode() === m.id,
                  label: () => m.label,
                  onPress: () => props.eventMode.set(m.id),
                  padH: 9,
                }),
              )}
            </View>
          </View>
          <If when={props.eventMode() === "continuous"}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
              <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.wakeups.maxFiresLabel")}
              </Text>
              <View style={{ flexDirection: "row", gap: 4 }}>
                {WAKEUP_MAX_FIRES_OPTIONS.map((n) =>
                  pillChip({
                    testID: `team-wakeup-maxfires-${n}`,
                    active: () => props.maxFires() === n,
                    label: () => String(n),
                    onPress: () => props.maxFires.set(n),
                    outlined: true,
                    padV: 2,
                  }),
                )}
              </View>
            </View>
          </If>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.wakeups.waitDaysLabel")}
            </Text>
            <View style={{ flexDirection: "row", gap: 4, flexWrap: "wrap" }}>
              {WAKEUP_WAIT_DAYS_OPTIONS.map((d) =>
                pillChip({
                  active: () => props.waitDays() === d,
                  label: () => trVars("team.wakeups.waitDaysValue", { days: d }),
                  onPress: () => props.waitDays.set(d),
                  outlined: true,
                  padH: 7,
                  padV: 2,
                }),
              )}
              {(["wake", "end"] as const).map((t) => (
                <Button
                  onPress={() => props.onTimeout.set(t)}
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: RADIUS.full,
                    backgroundColor:
                      props.onTimeout() === t
                        ? themeColor("surface-chip", tokens().surfaceChip)
                        : "transparent",
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {t === "wake" ? tr("team.wakeups.timeoutWake") : tr("team.wakeups.timeoutEnd")}
                  </Text>
                </Button>
              ))}
            </View>
          </View>
        </View>
      </If>

      {/* Custom event types selector */}
      <If when={props.cond() === "custom"}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"], paddingLeft: 76 }}>
          {["comment.created", "status.changed", "assignee.changed", "run.completed", "run.failed"].map((ev) => {
            const active = () => props.customEventTypes().includes(ev);
            return (
              <Button
                testID={`team-wakeup-custom-ev-${ev}`}
                onPress={() =>
                  props.customEventTypes.update((list) =>
                    list.includes(ev) ? list.filter((x) => x !== ev) : [...list, ev],
                  )
                }
                style={{
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: 3,
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: active()
                    ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                    : themeColor("border-default", tokens().borderDefault),
                  backgroundColor: active()
                    ? themeColor("settings-menu-bg-selected", tokens().accentSoft)
                    : themeColor("surface-elevated", tokens().surfaceElevated),
                }}
              >
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                  {ev}
                </Text>
              </Button>
            );
          })}
        </View>
      </If>
    </>
  );
}
