/**
 * [INPUT]:  The wakeup rules of an issue, its own and the system's for the end of its sub-issues.
 * [OUTPUT]: `IssueWakeupsSection`: in its properties, those that wait, and folded those that are over; each with a switch or what else can be
 *           done with it. A press shows all of it: its instruction, which can be changed, and when it went off.
 * [POS]:    `src/features/team/`, in `IssueSidebarSections.tsx`. Upstream: `wakeups/WakeupsSection.tsx`.
 */
import { Scroll, Text, View, signal, untracked, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppPopover, AppSwitch, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpaceId, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { changeChildDone, changeWakeup, keepIssueWakeups, newWakeup, type WakeupChange } from "../../state/issueWakeups";
import { issueChildDoneByIssue } from "../../state/teamP2Store";
import { spaceEmployees } from "../../state/teamStore";
import { wakeupsByIssue } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { fetchIssueWakeupRuns, type IssueWakeupRun } from "../../transport/team/issuesApi";
import type { WakeupPreview } from "../../transport/team/wakeupCuesApi";
import type { TeamIssueDetail, TeamIssueWakeup } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import { DateTimeField } from "./DateTimeField";
import { DialogButton } from "./DialogControls";
import { wakeupNames } from "./IssueCardExtras";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { WakeupCreatePopover } from "./WakeupCreatePopover";
import { controlOf, isCurrentWakeup, isRunGoing, ruleSummary } from "./wakeupRules";
import { describeTrigger, timeOf } from "./wakeupText";

/** In bytes, as the server counts. */
const LONGEST_INSTRUCTION = 12_000;
const LONGEST_CHILD_DONE = 4_000;
const bytes = (text: string): number => new TextEncoder().encode(text).length;

const NEEDS: Record<string, IconName> = { children_done: "list-checks", pull_request: "git-pull-request", other_issue: "link-2", issue_field: "circle-dot" };
const iconOf = (rule: TeamIssueWakeup): IconName => NEEDS[String(rule.condition?.type ?? "")] ?? (rule.kind === "event" ? "bell" : "clock-3");

/** Whoever may not do it, or did it too late, is told so. */
async function tell(work: Promise<void>, failed: string): Promise<boolean> {
  try {
    await work;
    return true;
  } catch (err) {
    reportSilentError("team.issueWakeups", err);
    const code = (err as { code?: unknown } | null)?.code;
    showToast({ title: code === "team_wakeup_forbidden" ? tr("teamWakeups.permission_error") : code === "team_wakeup_conflict" ? tr("teamWakeups.conflict_error") : `${failed} ${messageOf(err)}`.trim(), tone: "error" });
    return false;
  }
}

const line = (text: string, color = paint.tertiary()): JSX.Element => <Text style={{ fontSize: FONT.xs, lineHeight: 18, color }}>{text}</Text>;
const heading = (text: string): JSX.Element => <Text style={{ fontSize: FONT.xs, lineHeight: 18, fontWeight: WEIGHT.medium, color: paint.primary() }}>{text}</Text>;

/** What a row says; the rest is in its popover. */
function Row(props: { testID: string; icon: IconName; title: string; badge?: string; lines: readonly (readonly [text: string, color?: string])[]; control: JSX.Element; children?: JSX.Element }): JSX.Element {
  const open = signal(false);
  return (
    <View testID={props.testID} style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["1"] }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppPopover
          open={open()}
          onOpenChange={({ open: next }) => open.set(next)}
          placement="bottom"
          align="end"
          popupStyle={{ width: 320, padding: 0, overflow: "hidden" }}
          trigger={
            <Button testID={`${props.testID}-open`} accessibilityLabel={props.title} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: "100%", paddingHorizontal: SPACE["2"], paddingVertical: 6, borderRadius: RADIUS.md, alignItems: "stretch" }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"] }}>
                <View style={{ paddingTop: 2 }}>
                  <Icon name={props.icon} size={14} color={paint.tertiary()} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["1"] }}>
                    <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, lineHeight: 18, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 2, textOverflow: "ellipsis" }}>{props.title}</Text>
                    <If when={props.badge}>
                      <View style={{ flexShrink: 0, paddingHorizontal: 4, borderRadius: RADIUS.sm, backgroundColor: paint.hover() }}>
                        <Text style={{ fontSize: FONT["11"], lineHeight: 18, color: paint.tertiary() }}>{props.badge}</Text>
                      </View>
                    </If>
                  </View>
                  <Each of={props.lines} key={([text]) => text}>{(one) => line(one()[0], one()[1])}</Each>
                </View>
              </View>
            </Button>
          }
        >
          <Scroll style={{ maxHeight: 480 }} contentStyle={{ padding: SPACE["3"], gap: SPACE["2"] }}>
            {props.children}
          </Scroll>
        </AppPopover>
      </View>
      <View style={{ minHeight: 32, flexShrink: 0, justifyContent: "center", paddingRight: SPACE["1"] }}>{props.control}</View>
    </View>
  );
}

/** A text that is changed on a press of the button beside it. */
function Instruction(props: { testID: string; title: string; shown: JSX.Element; text: string; edit: string; note?: string; placeholder?: string; most: number; mayBeEmpty?: boolean; save: (text: string) => Promise<boolean> }): JSX.Element {
  const draft = signal<string | null>(null);
  const busy = signal(false);
  const tooLong = () => bytes(draft() ?? "") > props.most;
  const settled = () => !busy() && !tooLong() && (props.mayBeEmpty || (draft() ?? "").trim() !== "");
  async function save(): Promise<void> {
    if (!settled()) return;
    busy.set(true);
    if (await props.save(draft()!.trim())) draft.set(null);
    busy.set(false);
  }
  return (
    <View style={{ gap: SPACE["1.5"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
        {heading(props.title)}
        <If when={draft() === null}>
          <DialogButton small testID={`${props.testID}-edit`} label={props.edit} onPress={() => draft.set(props.text)} />
        </If>
      </View>
      <If when={draft() !== null} else={props.shown}>
        <Input
          autoCorrect={false}
          autoFocus
          multiline
          testID={`${props.testID}-input`}
          accessibilityLabel={props.title}
          value={draft() ?? ""}
          placeholder={props.placeholder}
          onChange={({ value }) => draft.set(value)}
          style={{ minHeight: 80, maxHeight: 200, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: tooLong() ? paint.error() : paint.border(), fontSize: FONT.xs, lineHeight: 18, color: paint.primary(), placeholderColor: paint.tertiary() }}
        />
        <If when={tooLong()}>{line(trVars("teamWakeups.settings.instruction_invalid", { max: props.most }), paint.error())}</If>
        <If when={props.note}>{(note) => line(note())}</If>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["1"] }}>
          <DialogButton small testID={`${props.testID}-cancel`} disabled={busy()} label={tr("teamWakeups.instruction_cancel")} onPress={() => draft.set(null)} />
          <DialogButton small testID={`${props.testID}-save`} primary disabled={!settled()} label={tr("teamWakeups.instruction_save")} onPress={() => void save()} />
        </View>
      </If>
    </View>
  );
}

function History(props: { rule: TeamIssueWakeup }): JSX.Element {
  const runs = signal<IssueWakeupRun[] | null | "failed">(null);
  const { id, issue_id: issueId } = untracked(() => props.rule);
  const creds = untracked(credentials);
  if (untracked(connectionMode) !== "real" || !creds) runs.set([]);
  else fetchIssueWakeupRuns(creds, issueId, id, refreshCurrentCredentials).then((found) => runs.set(found), (err) => (reportSilentError("team.wakeupRuns", err), runs.set("failed")));
  const list = () => (Array.isArray(runs()) ? (runs() as IssueWakeupRun[]) : []);
  const told = (run: IssueWakeupRun): string => {
    const state = tr(`teamWakeups.run_states.${run.status}`, run.status);
    return run.checkin_note ? `${tr("teamWakeups.detail.run_checkin")} · ${run.checkin_note}` : run.commented ? trVars("teamWakeups.detail.run_commented", { state }) : state;
  };
  return (
    <View style={{ gap: SPACE["1"] }}>
      {heading(tr("teamWakeups.detail.history_title"))}
      <If when={runs() === "failed"}>{line(tr("teamWakeups.detail.history_error"))}</If>
      <If when={Array.isArray(runs()) && list().length === 0}>{line(tr("teamWakeups.detail.history_empty"))}</If>
      <Each of={list()} key={(run) => run.id}>
        {(run) => (
          <View style={{ flexDirection: "row", gap: SPACE["3"] }}>
            {line(timeOf(run().created_at))}
            <View style={{ flex: 1, minWidth: 0 }}>{line(told(run()), paint.primary())}</View>
          </View>
        )}
      </Each>
    </View>
  );
}

function RuleRow(props: { rule: TeamIssueWakeup; closed: boolean }): JSX.Element {
  const rule = () => props.rule;
  const busy = signal(false);
  const preview = () => rule() as unknown as WakeupPreview;
  const trigger = () => describeTrigger(preview(), wakeupNames(activeSpaceId()));
  const agent = () => rule().employee_name ?? "";
  const mayStart = () => !props.closed && (!isRunGoing(rule().last_run_status) || rule().mode === "continuous");
  const paused = () => (rule().paused_reason ? trVars(`teamWakeups.paused.${rule().paused_reason}`, { count: rule().fire_count ?? 0 }) : "");
  async function act(change: WakeupChange, failed: string): Promise<boolean> {
    if (busy()) return false;
    busy.set(true);
    const done = await tell(changeWakeup(rule(), change), failed);
    busy.set(false);
    return done;
  }
  const turn = (on: boolean): void => void act(on ? { kind: "on" } : { kind: "off" }, tr(on ? "teamWakeups.enable_error" : "teamWakeups.disable_error"));
  async function remove(): Promise<void> {
    const sure = await requestConfirm({ title: tr("teamWakeups.detail.delete_title"), description: trVars("teamWakeups.detail.delete_body", { agent: agent() }), confirmLabel: tr("teamWakeups.detail.delete"), destructive: true });
    if (sure) await act({ kind: "delete" }, tr("teamWakeups.detail.delete_error"));
  }
  async function wakeNow(): Promise<void> {
    if (await act({ kind: "trigger" }, tr("teamWakeups.detail.wake_now_error"))) showToast({ title: trVars("teamWakeups.detail.wake_now_done", { agent: agent() }), tone: "success" });
  }
  const lines = (): (readonly [string, string?])[] => {
    const run = rule().last_run_status;
    return [
      [ruleSummary(rule(), props.closed)],
      ...(run ? [[trVars(isRunGoing(run) || rule().mode === "once" ? "teamWakeups.execution_summary" : "teamWakeups.recent_execution", { state: tr(`teamWakeups.run_states.${run}`, run) })] as const] : []),
      ...((rule().disabled_at || props.closed) && isRunGoing(run) ? [[tr("teamWakeups.stopped_running")] as const] : []),
      ...(paused() ? [[paused(), paint.warning()] as const] : []),
      ...(rule().last_error ? [[tr("teamWakeups.needs_attention"), paint.error()] as const] : []),
    ];
  };
  const kind = () => controlOf(rule(), props.closed);
  const button = (label: string, onPress: () => void, disabled: boolean): JSX.Element => <DialogButton small testID={`team-wakeup-${kind()}-${rule().id}`} label={label} disabled={busy() || disabled} onPress={onPress} />;
  const control = (): JSX.Element => (
    <>
      <If when={kind() === "switch"}>
        <AppSwitch testID={`team-wakeup-toggle-${rule().id}`} checked={rule().enabled} disabled={busy() || (!rule().enabled && !mayStart())} accessibilityLabel={trVars("teamWakeups.toggle", { agent: agent() })} onChange={turn} />
      </If>
      <If when={kind() === "withdraw"}>{button(tr("teamWakeups.withdraw"), () => turn(false), false)}</If>
      <If when={kind() === "resubscribe"}>{button(tr("teamWakeups.resubscribe"), () => void act({ kind: "on", rearm: true }, tr("teamWakeups.enable_error")), !mayStart())}</If>
      <If when={kind() === "reschedule"}>
        <Reschedule id={rule().id} disabled={busy() || !mayStart()} onChoose={(at) => void act({ kind: "on", at, rearm: true }, tr("teamWakeups.enable_error"))} />
      </If>
    </>
  );
  const ends = () => (rule().timed_out_at ? trVars("teamWakeups.expiry_timed_out", { time: timeOf(rule().timed_out_at!) }) : trVars("teamWakeups.expiry_at", { time: timeOf(rule().expires_at!) }));
  return (
    <Row testID={`team-issue-wakeup-row-${rule().id}`} icon={iconOf(rule())} title={trigger()} lines={lines()} control={control()}>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{trigger()}</Text>
      {line(`${trVars("teamWakeups.wake_agent", { agent: agent() })} · ${tr(rule().mode === "once" ? "teamWakeups.once" : "teamWakeups.continuous")}`)}
      <If when={rule().created_by_name}>
        {(name) => line(`${tr("teamWakeups.source_title")}: ${rule().created_by_employee ? trVars("teamWakeups.source_agent", { agent: rule().source_employee_name ?? "", name: name() }) : trVars("teamWakeups.source_member", { name: name() })}`)}
      </If>
      <If when={rule().expires_at}>{line(`${tr("teamWakeups.expiry_title")}: ${ends()} · ${rule().on_timeout === "wake" ? trVars("teamWakeups.timeout_then_wake", { agent: agent() }) : tr("teamWakeups.timeout_then_end")}`)}</If>
      <If when={(rule().fire_count ?? 0) > 0}>{line(rule().max_fires ? trVars("teamWakeups.detail.fires_max", { count: rule().fire_count!, max: rule().max_fires! }) : trVars("teamWakeups.detail.fires", { count: rule().fire_count! }))}</If>
      <If when={paused()}>{(words) => line(words(), paint.warning())}</If>
      <Instruction
        testID={`team-wakeup-instruction-${rule().id}`}
        title={tr("teamWakeups.instruction_title")}
        shown={line(rule().instruction, paint.primary())}
        text={rule().instruction}
        edit={tr("teamWakeups.edit_instruction")}
        note={tr("teamWakeups.instruction_effect")}
        most={LONGEST_INSTRUCTION}
        save={(text) => act({ kind: "instruction", text, before: { instruction: rule().instruction, revision: rule().revision } }, tr("teamWakeups.instruction_save_error"))}
      />
      <If when={rule().next_fire_at && !rule().condition}>{line(trVars("teamWakeups.next_at", { time: timeOf(rule().next_fire_at!) }))}</If>
      <If when={rule().last_checkin_note}>{(note) => line(`${tr("teamWakeups.detail.run_checkin")}: ${note()}`)}</If>
      <If when={rule().last_error}>{(error) => line(error(), paint.error())}</If>
      <History rule={rule()} />
      <If when={!props.closed}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingTop: SPACE["2"], borderTopWidth: 1, borderColor: paint.border() }}>
          <If when={!rule().disabled_at && !(rule().mode === "once" && rule().last_run_id)}>
            <DialogButton small testID={`team-wakeup-trigger-${rule().id}`} disabled={busy()} label={tr("teamWakeups.detail.wake_now")} onPress={() => void wakeNow()} />
          </If>
          <View style={{ flex: 1 }} />
          <DialogButton small testID={`team-wakeup-del-${rule().id}`} disabled={busy()} label={tr("teamWakeups.detail.delete")} onPress={() => void remove()} />
        </View>
      </If>
    </Row>
  );
}

function Reschedule(props: { id: string; disabled: boolean; onChoose: (iso: string) => void }): JSX.Element {
  const open = signal(false);
  const value = signal("");
  function choose(): void {
    const at = new Date(value());
    if (!(at.getTime() > Date.now())) return void showToast({ title: tr("teamWakeups.future_time"), tone: "error" });
    open.set(false);
    props.onChoose(at.toISOString());
  }
  return (
    <AppPopover
      open={open()}
      onOpenChange={({ open: next }) => {
        if (next && !open()) value.set("");
        open.set(next && !props.disabled);
      }}
      placement="bottom"
      align="end"
      popupStyle={{ width: 320, padding: SPACE["3"], gap: SPACE["2"] }}
      trigger={
        <Button testID={`team-wakeup-reschedule-${props.id}`} disabled={props.disabled} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 24, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), justifyContent: "center", opacity: props.disabled ? 0.5 : 1 }}>
          <Text style={{ fontSize: FONT["11"], color: paint.primary() }}>{tr("teamWakeups.reschedule")}</Text>
        </Button>
      }
    >
      <DateTimeField testID={`team-wakeup-at-${props.id}`} label={tr("teamWakeups.reschedule")} value={value()} onChange={(next) => value.set(next)} />
      <View style={{ flexDirection: "row" }}>
        <DialogButton small testID={`team-wakeup-at-save-${props.id}`} primary label={tr("teamWakeups.reschedule")} onPress={choose} />
      </View>
    </AppPopover>
  );
}

/** Whoever has the issue is woken when its sub-issues are over. Only its switch and its instruction are of this issue. */
function SystemRow(props: { issueId: string; onTurnedOff?: () => void }): JSX.Element {
  const rule = () => issueChildDoneByIssue()[props.issueId];
  const observed = () => rule()?.observed ?? { total: 0, closed: 0 };
  const change = (next: Parameters<typeof changeChildDone>[1]): Promise<boolean> => tell(changeChildDone(props.issueId, next), tr("teamWakeups.system.save_error"));
  const target = (): string => {
    const to = rule()?.target;
    return to ? trVars(to.type === "member" ? "teamWakeups.system.notify_member" : "teamWakeups.system.wake_assignee", { name: to.name }) : tr("teamWakeups.system.blocked_none");
  };
  const title = () => (observed().next_stage ? trVars("teamWakeups.system.title_stage", { stage: observed().next_stage! }) : tr("teamWakeups.system.title_all"));
  return (
    <Row
      testID="team-issue-wakeup-system"
      icon="list-checks"
      title={title()}
      badge={tr("teamWakeups.system.badge")}
      lines={[
        [`${target()} · ${trVars("teamWakeups.system.progress", { done: observed().closed, total: observed().total })}`],
        ...(rule()?.enabled === false ? [[tr("teamWakeups.system.turned_off")] as const] : []),
        ...(rule()?.space_enabled === false ? [[tr("teamWakeups.system.default_off")] as const] : []),
      ]}
      control={
        <AppSwitch
          testID="team-issue-wakeup-system-toggle"
          checked={rule()?.enabled === true}
          accessibilityLabel={tr("teamWakeups.system.toggle")}
          onChange={(enabled) => {
            if (!enabled) props.onTurnedOff?.();
            void change({ enabled });
          }}
        />
      }
    >
      {line(tr("teamWakeups.system.source"))}
      {line(tr(rule()?.space_enabled ? "teamWakeups.system.default_on" : "teamWakeups.system.default_off"))}
      <Instruction
        testID="team-issue-wakeup-system-instruction"
        title={tr("teamWakeups.system.instruction")}
        shown={rule()?.instruction ? line(rule()!.instruction, paint.primary()) : line(`${tr("teamWakeups.system.instruction_default")} ${rule()?.default_instruction ?? ""}`)}
        text={rule()?.instruction ?? ""}
        edit={tr("teamWakeups.system.instruction_edit")}
        placeholder={tr("teamWakeups.system.instruction_placeholder")}
        most={LONGEST_CHILD_DONE}
        mayBeEmpty
        save={(instruction) => change({ instruction })}
      />
    </Row>
  );
}

export function IssueWakeupsSection(props: { issue: TeamIssueDetail; closed: boolean }): JSX.Element {
  const id = () => props.issue.id;
  keepIssueWakeups(id);
  const open = signal(true);
  const historyOpen = signal(false);
  const rules = () => wakeupsByIssue()[id()] ?? [];
  const current = () => rules().filter(isCurrentWakeup);
  const over = () => rules().filter((rule) => !isCurrentWakeup(rule));
  const system = () => {
    const rule = issueChildDoneByIssue()[id()];
    if (props.closed || !rule || (rule.observed?.total ?? 0) === 0) return null;
    return rule.enabled && rule.space_enabled ? "current" : "over";
  };
  const overCount = () => over().length + (system() === "over" ? 1 : 0);
  return (
    <If when={!props.closed || rules().length > 0}>
      <View testID="team-issue-wakeups-section">
        <SidebarSectionHeader
          testID="team-issue-section-hdr-wakeups"
          title={tr("teamWakeups.title")}
          count={current().length + (system() === "current" ? 1 : 0)}
          expanded={open()}
          onToggle={() => open.set(!open())}
          trailing={
            props.closed ? null : (
              <WakeupCreatePopover
                fixedIssue={() => ({ id: id(), identifier: props.issue.identifier, title: props.issue.title })}
                defaultEmployeeId={() => (props.issue.assignee_type === "employee" && props.issue.assignee_id ? props.issue.assignee_id : (spaceEmployees()[0]?.id ?? ""))}
                trigger={() => (
                  <Button testID="team-issue-wakeup-toggle-add" hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 24, height: 24, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}>
                    <Icon name="plus" size={14} color={paint.tertiary()} />
                  </Button>
                )}
                onCreatedPayload={async (issueId, payload) => {
                  open.set(true);
                  const employee = spaceEmployees().find((one) => one.id === payload.employee_id);
                  await newWakeup(issueId, payload, employee?.display_name || employee?.name || "");
                }}
                onRefresh={() => {}}
              />
            )
          }
        />
        <If when={open()}>
          <>
            <If when={props.closed}>
              <View style={{ paddingHorizontal: SPACE["2"] }}>{line(tr("teamWakeups.closed_hint"))}</View>
            </If>
            <If when={system() === "current"}>
              <SystemRow issueId={id()} onTurnedOff={() => historyOpen.set(true)} />
            </If>
            <Each of={current()} key={(rule) => rule.id}>{(rule) => <RuleRow rule={rule()} closed={props.closed} />}</Each>
            <If when={overCount() > 0}>
              <Button testID="team-issue-wakeups-history" accessibilityState={{ expanded: historyOpen() }} onPress={() => historyOpen.set(!historyOpen())} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 26, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}>
                <Icon name={historyOpen() ? "chevron-down" : "chevron-right"} size={12} color={paint.tertiary()} />
                {line(trVars("teamWakeups.ended", { count: overCount() }))}
              </Button>
              <If when={historyOpen()}>
                <If when={system() === "over"}>
                  <SystemRow issueId={id()} />
                </If>
                <Each of={over()} key={(rule) => rule.id}>{(rule) => <RuleRow rule={rule()} closed={props.closed} />}</Each>
              </If>
            </If>
          </>
        </If>
      </View>
    </If>
  );
}
