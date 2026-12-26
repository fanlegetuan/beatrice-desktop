/**
 * [INPUT]:  The history of the runs of an issue and which of them is open.
 * [OUTPUT]: They by day, the latest first: what set each off, who ran it with which model, how long it took and what it used. Opened, one says what
 *           its tokens were of and cost, and how it went. A run picked in the chart is brought into view.
 * [POS]:    `src/features/team/`, a part of `RunHistoryDialog.tsx`. Upstream: `issues/detail/RunHistoryList.tsx`.
 */
import { Scroll, Text, View, computed, effect, signal, untracked, type JSX, type ScrollRef, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { beatriceTooltip } from "../../components/ui";
import { currentLocale, tr, trVars } from "../../i18n";
import { activeSpaceId } from "../../state/appStore";
import { openTeamThing } from "../../state/teamPlaces";
import { reportSilentError } from "../../state/diagnosticsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { TeamIssueRunItem } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { IconButton, oneLine, openRunLog } from "./IssueCommentCard";
import { Swatch, historyColor } from "./RunHistoryChart";
import { TeamAvatarBadge } from "./TeamNavBits";
import { resolveActorWithMe } from "./issueActivityFormat";
import { TOKEN_PARTS, dayOf, formatRunTokensShort, historyCost, percentOf, runDays, shortModel, type HistoryRun, type RunDay } from "./runHistoryModel";
import { shortDuration } from "./teamTime";

const MEDIUM = 600;
const WIDE = 900;
const TIME = 64;
const NUMBER = 72;
const DURATION = 96;
const TOOL = 28;

const statusOf = (run: TeamIssueRunItem): string => tr(`teamRuns.status.${run.status}`, run.status);
const failureOf = (code: string): string => tr(code.startsWith("quota.") ? `teamRuns.failure.${code}_soon` : `teamRuns.failure.${code}`, code.replace(/^agent_error\./, ""));
const costOf = (run: HistoryRun): string => (run.priced ? historyCost(run.cost) : "—");
const clock = (at: number, more: Intl.DateTimeFormatOptions = {}): string => new Date(at).toLocaleTimeString(currentLocale(), { hour: "numeric", minute: "2-digit", ...more });

function dayLabel(day: RunDay, now: number): string {
  if (day.day === dayOf(now)) return tr("teamRuns.dayToday");
  if (day.day === dayOf(now - 86_400_000)) return tr("teamRuns.dayYesterday");
  return new Date(day.at).toLocaleDateString(currentLocale(), { weekday: "short", month: "short", day: "numeric" });
}

/** What someone said to set it off, or else what kind of thing did. */
function triggerOf(run: TeamIssueRunItem): string {
  const kind = tr(`teamRuns.trigger.${run.trigger_source ?? ""}`, run.trigger_source ?? "");
  const summary = oneLine((run.trigger_summary ?? "").replace(/^Wakeup: /, ""));
  if (!summary) return kind;
  const actor = run.trigger_actor;
  return `${actor ? resolveActorWithMe({ spaceId: activeSpaceId(), actorType: actor.type, actorId: actor.id }).name : kind} · ${summary}`;
}

export function RunHistoryList(props: { runs: readonly HistoryRun[]; now: number; width: number; opened: string | null; onToggle: (runId: string) => void; /** The one to bring into view, anew with each `nonce`. */ wanted: { id: string; nonce: number } | null }): JSX.Element {
  const days = computed(() => runDays(props.runs));
  const scroller = signal<ScrollRef | null>(null);
  const rows = new Map<string, ViewRef>();
  let offset = 0;

  effect(() => {
    const wanted = props.wanted;
    if (wanted) untracked(() => setTimeout(() => void show(wanted.id).catch((err) => reportSilentError("team.runHistory.show", err)), 50));
  });
  async function show(id: string): Promise<void> {
    const [row, around] = await Promise.all([rows.get(id)?.measure(), scroller()?.measure()]);
    if (!row || !around) return;
    const above = row.pagePosition.y - around.pagePosition.y;
    const below = above + row.bounds.size.height - around.bounds.size.height;
    if (above < 0 || row.bounds.size.height > around.bounds.size.height) scroller()?.scrollTo({ y: Math.max(0, offset + above), animated: true });
    else if (below > 0) scroller()?.scrollTo({ y: offset + below, animated: true });
  }

  const medium = () => props.width >= MEDIUM;
  const wide = () => props.width >= WIDE;
  const head = (label: string, style: Record<string, unknown>): JSX.Element => <Text style={{ fontSize: FONT["11"], color: paint.secondary(), numberOfLines: 1, ...style }}>{label}</Text>;
  const number = { width: NUMBER, flexShrink: 0, textAlign: "right" as const };
  return (
    <View testID="team-run-history-list" accessibilityLabel={tr("teamRuns.runList")} style={{ flex: 1, minHeight: 120, paddingHorizontal: SPACE["5"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border() }}>
        <If when={medium()}>{head(tr("teamRuns.history.time"), { width: TIME, flexShrink: 0 })}</If>
        {head(tr("teamRuns.history.trigger"), { flex: 2.5, minWidth: 0 })}
        <If when={medium()}>
          {head(tr("teamRuns.history.employee"), { flex: 1, minWidth: 0 })}
          {head(tr("teamRuns.history.model"), { flex: 1.15, minWidth: 0 })}
        </If>
        <If when={wide()}>{head(tr("teamRuns.history.duration"), { width: DURATION, flexShrink: 0 })}</If>
        {head(tr("teamRuns.history.tokens"), number)}
        {head(tr("teamRuns.history.cost"), number)}
        <View style={{ width: TOOL * 2 + SPACE["2"], flexShrink: 0 }} />
      </View>
      <Scroll ref={(node) => scroller.set(node)} onScroll={(event) => (offset = Math.max(0, event.offset.y))} style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingBottom: SPACE["3"] }}>
        <Each of={days()} key={(day) => day.day}>
          {(day) => (
            <View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingTop: 10, paddingBottom: 6, borderBottomWidth: 1, borderColor: paint.border() }}>
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: paint.primary() }}>{dayLabel(day(), props.now)}</Text>
                <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>
                  {[
                    trVars("teamRuns.summaryRuns", { count: day().runs.length }),
                    day().worked > 0 ? shortDuration(day().worked) : "",
                    day().tokens > 0 ? `${formatRunTokensShort(day().tokens)} ${tr("teamRuns.history.tokens")}` : "",
                    day().priced ? historyCost(day().cost) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
              <Each of={day().runs} key={(run) => run.run.id}>
                {(run) => (
                  <View ref={(node: ViewRef) => void rows.set(run().run.id, node)} testID={`team-run-history-row-${run().run.id}`} style={{ borderBottomWidth: 1, borderColor: paint.border() }}>
                    <Row row={run()} medium={medium()} wide={wide()} open={props.opened === run().run.id} onToggle={() => props.onToggle(run().run.id)} />
                    <If when={props.opened === run().run.id}>
                      <Details row={run()} medium={medium()} wide={wide()} />
                    </If>
                  </View>
                )}
              </Each>
            </View>
          )}
        </Each>
      </Scroll>
    </View>
  );
}

function StatusMark(props: { row: HistoryRun }): JSX.Element {
  const status = () => props.row.run.status;
  return (
    <If
      when={status() === "running"}
      else={
        <Icon
          name={props.row.active ? "clock" : status() === "completed" ? "check" : status() === "failed" ? "circle-alert" : "ban"}
          size={13}
          color={status() === "completed" ? themeColor("card-status-done", paint.success()) : status() === "failed" ? paint.error() : paint.secondary()}
        />
      }
    >
      <Spinner size={13} color={themeColor("warning-accent", paint.warning())} />
    </If>
  );
}

function Row(props: { row: HistoryRun; medium: boolean; wide: boolean; open: boolean; onToggle: () => void }): JSX.Element {
  const over = signal(false);
  const run = () => props.row.run;
  const at = () => clock(props.row.start);
  const cell = { fontSize: FONT.xs, numberOfLines: 1, textOverflow: "ellipsis" } as const;
  return (
    <View
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      style={{ minHeight: 36, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: 6, borderTopLeftRadius: RADIUS.md, borderTopRightRadius: RADIUS.md, backgroundColor: props.open ? paint.hover() : "transparent" }}
    >
      <If when={props.medium}>
        <Text style={{ ...cell, width: TIME, flexShrink: 0, color: paint.secondary() }}>{at()}</Text>
      </If>
      <View style={{ flex: 2.5, minWidth: 0 }}>
        <Button testID={`team-run-history-open-${run().id}`} accessibilityState={{ expanded: props.open }} tooltip={beatriceTooltip(triggerOf(run()))} onPress={props.onToggle} hoverStyle={{ opacity: 0.8 }} style={{ alignSelf: "flex-start", maxWidth: "100%" }}>
          <Text style={{ ...cell, fontWeight: WEIGHT.medium, color: paint.primary() }}>{triggerOf(run())}</Text>
        </Button>
        <If when={!props.medium || run().source_issue}>
          <View style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
            <If when={!props.medium}>
              <Text style={{ ...cell, flexShrink: 1, fontSize: FONT["11"], color: paint.secondary() }}>{`${at()} · ${run().employee_name}`}</Text>
            </If>
            <If when={run().source_issue}>
              {(issue) => (
                <Button testID={`team-run-history-issue-${run().id}`} role="link" tooltip={beatriceTooltip(issue().title)} onPress={() => openTeamThing("issue", issue().id)} hoverStyle={{ opacity: 0.7 }}>
                  <Text style={{ ...cell, fontSize: FONT["11"], color: paint.secondary(), textDecorationLine: "underline" }}>{issue().identifier}</Text>
                </Button>
              )}
            </If>
          </View>
        </If>
      </View>
      <If when={props.medium}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <TeamAvatarBadge name={run().employee_name} id={run().employee_id} kind="employee" size="sm" />
          <Text style={{ ...cell, flexShrink: 1, minWidth: 0, color: paint.primary() }}>{run().employee_name}</Text>
        </View>
        <View style={{ flex: 1.15, minWidth: 0, alignItems: "flex-start" }}>
          <If when={run().model} else={<Text style={{ ...cell, color: paint.secondary() }}>—</Text>}>
            {(model) => (
              <View tooltip={beatriceTooltip(model())} style={{ maxWidth: "100%", paddingHorizontal: 6, paddingVertical: 2, borderRadius: RADIUS.sm, backgroundColor: paint.chip() }}>
                <Text style={{ ...cell, color: paint.secondary() }}>{shortModel(model())}</Text>
              </View>
            )}
          </If>
        </View>
      </If>
      <If when={props.wide}>
        <View tooltip={beatriceTooltip(statusOf(run()))} style={{ width: DURATION, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
          <StatusMark row={props.row} />
          <Text style={{ ...cell, flexShrink: 1, color: paint.secondary() }}>{props.row.worked === null ? statusOf(run()) : shortDuration(props.row.worked)}</Text>
        </View>
      </If>
      <Text style={{ ...cell, width: NUMBER, flexShrink: 0, textAlign: "right", color: paint.primary() }}>{formatRunTokensShort(props.row.tokens)}</Text>
      <Text style={{ ...cell, width: NUMBER, flexShrink: 0, textAlign: "right", fontWeight: WEIGHT.medium, color: paint.primary() }}>{costOf(props.row)}</Text>
      <View style={{ width: TOOL, flexShrink: 0, alignItems: "center", opacity: over() || props.open ? 1 : 0 }}>
        <IconButton testID={`team-run-history-log-${run().id}`} label={tr("teamRuns.transcript")} icon="scroll-text" onPress={() => openRunLog(run().id)} />
      </View>
      <View style={{ width: TOOL, flexShrink: 0, alignItems: "center" }}>
        <IconButton label={trVars(props.open ? "teamRuns.history.collapse" : "teamRuns.history.expand", { time: at(), employee: run().employee_name })} icon={props.open ? "chevron-down" : "chevron-right"} size={15} onPress={props.onToggle} />
      </View>
    </View>
  );
}

function Details(props: { row: HistoryRun; medium: boolean; wide: boolean }): JSX.Element {
  const run = () => props.row.run;
  const usage = () => (props.row.recorded ? run().usage : undefined);
  const costs = () => usage()?.cost_breakdown ?? null;
  const costOfPart = (at: number): number => costs()?.[TOKEN_PARTS[at]!.cost] ?? 0;
  const allCosts = () => TOKEN_PARTS.reduce((sum, _, at) => sum + costOfPart(at), 0);
  const times = (): string => {
    const seconds = { second: "2-digit" as const };
    const from = clock(props.row.start, seconds);
    if (!run().completed_at) return from;
    const day = dayOf(props.row.start) === dayOf(props.row.end) ? "" : `${new Date(props.row.end).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" })} `;
    return `${from} – ${day}${clock(props.row.end, seconds)}`;
  };
  const cache = (): string => {
    const used = usage();
    if (!used) return "";
    const saved = costs()?.cache_savings_usd ?? 0;
    const given = used.input_tokens + used.cache_read_tokens + used.cache_creation_tokens;
    return [given > 0 ? `${percentOf(used.cache_read_tokens, given)}%` : "", saved > 0 ? trVars("teamRuns.history.cacheSavingsValue", { cost: historyCost(saved) }) : ""].filter(Boolean).join(" · ");
  };
  const facts = (): { key: string; value: string }[] =>
    [
      { key: "status", value: statusOf(run()) },
      { key: "failure", value: run().status === "failed" ? failureOf(run().failure_reason ?? "agent_error.unknown") : "" },
      { key: "model", value: props.medium ? "" : run().model || "—" },
      { key: "cacheHit", value: cache() },
      { key: "timeRange", value: times() },
      { key: "duration", value: props.wide ? "" : props.row.worked === null ? "—" : shortDuration(props.row.worked) },
      { key: "branch", value: run().branch_name ?? "" },
    ].filter((fact) => fact.value);
  const title = (text: string): JSX.Element => <Text style={{ marginBottom: SPACE["2"], fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{text}</Text>;
  const cells = (texts: readonly [string, string, string], strong = false): JSX.Element =>
    texts.map((text, at) => <Text style={{ width: 64, flexShrink: 0, textAlign: "right", fontSize: FONT.xs, fontWeight: strong ? WEIGHT.semibold : WEIGHT.normal, color: strong || at < 2 ? paint.primary() : paint.secondary() }}>{text}</Text>) as never;
  const line = { flexDirection: "row", alignItems: "center", paddingVertical: 2 } as const;
  return (
    <View
      testID={`team-run-history-details-${run().id}`}
      style={{ flexDirection: props.medium ? "row" : "column", gap: SPACE["5"], paddingVertical: SPACE["3"], paddingRight: SPACE["3"], paddingLeft: props.wide ? TIME + SPACE["4"] : SPACE["3"], borderBottomLeftRadius: RADIUS.md, borderBottomRightRadius: RADIUS.md, backgroundColor: paint.hover() }}
    >
      <View style={{ ...(props.medium ? { flex: 1.3 } : {}), minWidth: 0 }}>
        {title(tr("teamRuns.history.breakdown"))}
        <If when={usage()} else={<Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{props.row.recorded ? `${formatRunTokensShort(props.row.tokens)} · ${costOf(props.row)}` : tr("teamRuns.stripNoUsage")}</Text>}>
          {(used) => (
            <View>
              <If when={allCosts() > 0}>
                <View style={{ height: 6, marginBottom: SPACE["2"], flexDirection: "row", gap: 2, borderRadius: RADIUS.full, overflow: "hidden" }}>
                  <Each of={TOKEN_PARTS} key={(part) => part.key}>{(_, at) => <View style={{ height: 6, flexGrow: costOfPart(at()) / allCosts(), flexBasis: 0, backgroundColor: historyColor(at()) }} />}</Each>
                </View>
              </If>
              <View style={line}>
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamRuns.history.usageType")}</Text>
                {(["tokens", "cost", "costShare"] as const).map((key) => <Text style={{ width: 64, flexShrink: 0, textAlign: "right", fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1 }}>{tr(`teamRuns.history.${key}`)}</Text>)}
              </View>
              <Each of={TOKEN_PARTS} key={(part) => part.key}>
                {(part, at) => (
                  <View style={line}>
                    <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Swatch color={historyColor(at())} />
                      <Text style={{ flexShrink: 1, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1 }}>{tr(`teamRuns.history.${part().key}`)}</Text>
                    </View>
                    {cells([used()[part().tokens] > 0 ? formatRunTokensShort(used()[part().tokens]) : "0", costs() ? historyCost(costOfPart(at())) : "—", allCosts() > 0 ? `${percentOf(costOfPart(at()), allCosts())}%` : "—"])}
                  </View>
                )}
              </Each>
              <View style={{ ...line, marginTop: 2, borderTopWidth: 1, borderColor: paint.border() }}>
                <Text style={{ flex: 1, fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: paint.primary() }}>{tr("teamRuns.history.total")}</Text>
                {cells([formatRunTokensShort(props.row.tokens), costOf(props.row), ""], true)}
              </View>
            </View>
          )}
        </If>
      </View>
      <View style={{ ...(props.medium ? { flex: 1 } : {}), minWidth: 0 }}>
        {title(tr("teamRuns.history.runInfo"))}
        <Each of={facts()} key={(fact) => fact.key}>
          {(fact) => (
            <View style={{ flexDirection: "row", gap: SPACE["3"], paddingVertical: 2 }}>
              <Text style={{ width: 88, flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{tr(`teamRuns.history.${fact().key}`)}</Text>
              <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: fact().key === "status" && run().status === "completed" ? themeColor("card-status-done", paint.success()) : paint.primary() }}>{fact().value}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
