/**
 * [INPUT]:  The run whose record was asked for (`activeRunTranscript`); while it goes on, its messages as they come in.
 * [OUTPUT]: What was said and done in it, step by step: tools in words, thinking folded, answers as text. It can be searched, shown by kind and
 *           from the end, copied, and gone through on a line of time. Why it failed stands above, with what can be done.
 * [POS]:    `src/features/team/`; once in the team workspace and in each window of an issue. The steps are made in `runLog.ts`. Upstream:
 *           `RunTranscriptDialog` in `issues/detail/ExecutionLog.tsx`, `RunFailureNotice.tsx`.
 */
import { List, Scroll, Storage, Text, View, computed, effect, signal, untracked, type JSX, type ListRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { ErrorNotice } from "../../components/chat/ErrorNotice";
import type { ToolHost } from "../../components/chat/toolHost";
import { AppMenu, AppMenuItem, beatriceTooltip, showToast } from "../../components/ui";
import { tr, trCount, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { requestedEmployeeTab } from "../../state/employeePageStore";
import { shownHere } from "../../state/frontWindow";
import { isBlockOpen, toggleBlock } from "../../state/openBlockStore";
import { activeRunTranscript } from "../../state/teamP2Store";
import { mergeRunMessagesBySeq } from "../../state/teamSseDispatcher";
import { openTeamThing } from "../../state/teamPlaces";
import { loadIssueRunsAction, spaceEmployees } from "../../state/teamStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { fade } from "../../theme/blend";
import { themeColor } from "../../theme/themeStore";
import { retryIssueRun } from "../../transport/team/issuesApi";
import { fetchRunDetail, fetchRunMessages } from "../../transport/teamP2/issuesInboxApi";
import { copyTextToClipboard } from "../../utils/clipboard";
import { messageOf } from "../../utils/errors";
import { ToolCallCard } from "../solo/ToolCallCard";
import { paint } from "../settings/SettingsKit";
import { DialogButton } from "./DialogControls";
import { TeamAvatarBadge } from "./TeamNavBits";
import { TeamDialogShell } from "./TeamDialogShell";
import { TeamMarkdown } from "./TeamMarkdown";
import { isActive, runStatus, runTone, shortTime } from "./employees/runModel";
import { entryText, failureOfRun, runLog, shownEntries, timeline, type LogEntry } from "./runLog";
import type { RunStep } from "./runSteps";
import { formatAttachmentBytes } from "./teamAttachmentUpload";
import { createNow, fullTime, shortDuration } from "./teamTime";

type Kind = RunStep["kind"];
type Detail = Record<string, unknown>;

const PREFS = "team.runTranscript.prefs";
/** What the server says of a run that goes on is asked for again this often. */
const REFRESH_MS = 5_000;
const BATCH = 2_000;
const KINDS: readonly (readonly [Kind, string])[] = [["tool", "tools"], ["text", "text"], ["thinking", "thinking"], ["error", "errors"]];

const prefs = signal<{ kinds: readonly Kind[]; newestFirst: boolean }>({ kinds: [], newestFirst: false });
let prefsRead = false;
function readPrefs(): void {
  if (prefsRead) return;
  prefsRead = true;
  Storage.getItem(PREFS)
    .then((raw) => {
      const kept = JSON.parse(raw ?? "{}") as { kinds?: unknown; newestFirst?: unknown };
      prefs.set({ kinds: Array.isArray(kept.kinds) ? KINDS.map(([kind]) => kind).filter((kind) => (kept.kinds as unknown[]).includes(kind)) : [], newestFirst: kept.newestFirst === true });
    })
    .catch((err) => reportSilentError("team.runLog.prefs", err));
}
function keepPrefs(change: Partial<{ kinds: readonly Kind[]; newestFirst: boolean }>): void {
  prefs.set({ ...prefs(), ...change });
  Storage.setItem(PREFS, JSON.stringify(prefs())).catch((err) => reportSilentError("team.runLog.prefs", err));
}

const text = (detail: Detail, key: string): string => (typeof detail[key] === "string" ? (detail[key] as string) : "");
const colorOf = (kind: Kind): string => ({ tool: themeColor("info-700", paint.secondary()), thinking: paint.tertiary(), text: themeColor("diff-add-fg", paint.success()), error: paint.error() })[kind];

/** The files are where the digital employee works. */
const ELSEWHERE: ToolHost = { canOpen: () => false, open: () => {}, loadImage: () => Promise.resolve("") };

export function RunTranscriptDialog(): JSX.Element {
  const transcript = shownHere(activeRunTranscript);
  return <Each of={transcript() ? [transcript()!.runId] : []} key={(id) => id}>{(id) => <RunLogDialog runId={id()} />}</Each>;
}

function RunLogDialog(props: { runId: string }): JSX.Element {
  const runId = untracked(() => props.runId);
  /** What is open in it is folded again the next time. */
  const scope = `team-run:${runId}:${Date.now()}`;
  readPrefs();

  const messages = computed(() => (activeRunTranscript()?.runId === runId ? activeRunTranscript()!.messages : []));
  const detail = computed((): Detail => (activeRunTranscript()?.runId === runId ? (activeRunTranscript()!.detail ?? {}) : {}));
  const status = () => text(detail(), "status");
  const live = () => isActive({ status: status() });
  const now = createNow(1_000, live);
  const facts = () => ({ error: text(detail(), "error"), result_output: text(detail(), "result_output"), completed_at: text(detail(), "completed_at") || null });
  const log = computed(() => runLog(messages(), facts(), untracked(now)));
  const query = signal("");
  const found = computed(() => shownEntries(log(), { ...prefs(), query: query() }));
  const close = (): void => activeRunTranscript.set(null);

  /** What the server has of it by now, also what the live connection missed. It gives at most `BATCH` messages at a time. */
  async function catchUp(all = false): Promise<void> {
    const creds = credentials();
    if (!creds) return;
    try {
      const fresh = await fetchRunDetail(creds, runId, refreshCurrentCredentials);
      const known = activeRunTranscript();
      if (known?.runId !== runId) return;
      activeRunTranscript.set({ ...known, detail: fresh });
      let after = all ? 0 : (untracked(messages).at(-1)?.seq ?? 0);
      for (;;) {
        const batch = await fetchRunMessages(creds, runId, after, refreshCurrentCredentials);
        const shown = activeRunTranscript();
        if (shown?.runId !== runId || batch.length === 0) return;
        activeRunTranscript.set({ ...shown, messages: mergeRunMessagesBySeq(shown.messages, batch) });
        if (batch.length < BATCH) return;
        after = batch.at(-1)!.seq;
      }
    } catch (err) {
      reportSilentError("team.runLog.refresh", err);
    }
  }
  let wasLive = false;
  effect(() => {
    const goesOn = live();
    if (connectionMode() !== "real") return;
    // Once more when it has ended, and where one answer did not hold all.
    if (wasLive || untracked(messages).length >= BATCH) {
      const all = wasLive;
      untracked(() => void catchUp(all));
    }
    wasLive = goesOn;
    if (!goesOn) return;
    const timer = setInterval(() => void catchUp(), REFRESH_MS);
    return () => clearInterval(timer);
  });

  let steps: ListRef | null = null;
  const follows = () => live() && !prefs().newestFirst;
  /** From the line of time: all steps, at this one. */
  function seek(number: number): void {
    query.set("");
    if (prefs().kinds.length > 0) keepPrefs({ kinds: [] });
    setTimeout(() => {
      const index = untracked(found).findIndex((entry) => entry.number === number);
      if (index >= 0) steps?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    }, 0);
  }

  const retrying = signal(false);
  async function retry(fresh: boolean): Promise<void> {
    const creds = credentials();
    if (!creds || retrying()) return;
    retrying.set(true);
    try {
      await retryIssueRun(creds, runId, fresh, refreshCurrentCredentials);
      const issueId = text(detail(), "issue_id");
      if (issueId) await loadIssueRunsAction(connectionMode(), creds, issueId, refreshCurrentCredentials);
      close();
    } catch (err) {
      showToast({ title: messageOf(err) || tr("teamRuns.retryFailed"), tone: "error" });
    } finally {
      retrying.set(false);
    }
  }
  const copy = (what: string, done: string): void => void copyTextToClipboard(what).then((res) => showToast(res.ok ? { title: done, tone: "info" } : { title: tr("teamRuns.fix.copyFailed"), tone: "error" }));
  const copyAll = (): void => copy(log().map((entry) => `#${entry.number} [${tr(`teamRuns.kind.${entry.kind}`)}]\n${entryText(entry)}`).join("\n\n"), tr("teamRuns.copied"));

  const name = () => text(detail(), "employee_name");
  const failure = computed(() => (status() === "failed" ? failureOfRun(text(detail(), "failure_reason"), text(detail(), "error"), credentials()?.userId) : null));
  const manages = () => spaceEmployees().some((employee) => employee.id === text(detail(), "employee_id") && employee.can_manage);
  const started = () => text(detail(), "started_at") || text(detail(), "created_at");
  const took = (): number | null => {
    const from = Date.parse(started());
    const to = facts().completed_at ? Date.parse(facts().completed_at!) : live() ? now() : Number.NaN;
    return Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, to - from) : null;
  };
  const about = () =>
    [started() && trVars("teamRuns.meta.started", { time: shortTime(started()) }), took() !== null && trVars("teamRuns.meta.took", { duration: shortDuration(took()!) }), trVars("teamRuns.meta.events", { count: log().length })].filter(Boolean).join(" · ");

  const tool = (id: string, icon: IconName, label: string, onPress: () => void, on = false): JSX.Element => (
    <Button testID={`team-run-log-${id}`} onPress={onPress} hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 28, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}>
      <Icon name={icon} size={14} color={on ? paint.primary() : paint.secondary()} />
      <Text style={{ fontSize: FONT.xs, color: on ? paint.primary() : paint.secondary() }}>{label}</Text>
    </Button>
  );
  const tone = () => ({ orange: themeColor("warning-accent", paint.warning()), green: paint.success(), red: paint.error(), gray: paint.secondary() })[runTone(status())];

  return (
    <TeamDialogShell testID="team-run-transcript-modal" escapeId="team-run-transcript-modal" onClose={close} cardStyle={() => ({ width: "92%", maxWidth: 860, height: log().length > 0 ? "80%" : undefined, maxHeight: "80%", padding: SPACE["4"], gap: SPACE["2"] })}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <If when={status()}>
          <View testID="team-run-log-status" style={{ flexShrink: 0, paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, backgroundColor: fade(tone(), 0.14) }}>
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: tone() }}>{runStatus(status())}</Text>
          </View>
        </If>
        <If when={name()}>
          <TeamAvatarBadge name={name()} id={text(detail(), "employee_id")} kind="employee" size="sm" />
        </If>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{name() || tr("teamRuns.transcript")}</Text>
        <If when={text(detail(), "trigger_source")}>{(source) => <Text style={{ flexShrink: 0, fontSize: FONT.sm, color: paint.secondary() }}>{`· ${tr(`teamRuns.trigger.${source()}`, source())}`}</Text>}</If>
        <View style={{ flex: 1 }} />
        <Button testID="team-run-transcript-close-btn" accessibilityLabel={tr("common.close")} onPress={close} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 26, height: 26, flexShrink: 0, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}>
          <Icon name="x" size={16} color={paint.secondary()} />
        </Button>
      </View>

      <ContextReceipt detail={detail()} blockKey={`${scope}:context`} />

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1"] }}>
        <Text style={{ flexGrow: 1, fontSize: FONT.xs, color: paint.secondary() }}>{about()}</Text>
        <If when={log().length > 0}>
          <>
            <View style={{ width: 200, height: 28, flexShrink: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, backgroundColor: paint.chip() }}>
              <Icon name="search" size={14} color={paint.secondary()} />
              <Input autoCorrect={false} testID="team-run-log-search" value={query()} placeholder={tr("teamRuns.search.placeholder")} onChange={({ value }) => query.set(value)} style={{ flex: 1, minWidth: 0, height: 26, borderWidth: 0, backgroundColor: "transparent", fontSize: FONT.xs, color: paint.primary(), placeholderColor: paint.tertiary() }} />
            </View>
            <AppMenu align="end" trigger={tool("filter", "filter", `${tr("teamRuns.filter.label")}${prefs().kinds.length > 0 ? ` ${prefs().kinds.length}` : ""}`, () => {}, prefs().kinds.length > 0)}>
              <AppMenuItem testID="team-run-log-filter-all" label={tr("teamRuns.filter.all")} note={prefs().kinds.length === 0 ? "✓" : undefined} onSelect={() => keepPrefs({ kinds: [] })} />
              <Each of={KINDS} key={([kind]) => kind}>
                {(one) => (
                  <AppMenuItem
                    testID={`team-run-log-filter-${one()[0]}`}
                    label={tr(`teamRuns.filter.${one()[1]}`)}
                    note={prefs().kinds.includes(one()[0]) ? "✓" : undefined}
                    onSelect={() => keepPrefs({ kinds: prefs().kinds.includes(one()[0]) ? prefs().kinds.filter((kind) => kind !== one()[0]) : [...prefs().kinds, one()[0]] })}
                  />
                )}
              </Each>
            </AppMenu>
            {tool("order", "arrow-up-down", tr(prefs().newestFirst ? "teamRuns.newestFirst" : "teamRuns.oldestFirst"), () => keepPrefs({ newestFirst: !prefs().newestFirst }), prefs().newestFirst)}
            {tool("copy", "copy", tr("teamRuns.copyAll"), copyAll)}
          </>
        </If>
      </View>

      <Outcome detail={detail()} />

      <If when={log().length > 0}>
        <View testID="team-run-log-timeline" accessibilityLabel={tr("teamRuns.timeline")} style={{ height: 8, flexShrink: 0, flexDirection: "row", gap: 1, borderRadius: RADIUS.full, overflow: "hidden" }}>
          <Each of={timeline(log())} key={(part) => String(part.number)}>
            {(part) => (
              <Button
                accessibilityLabel={`${trVars("teamRuns.eventIndex", { n: part().number })} ${tr(`teamRuns.kind.${part().kind}`)}`}
                tooltip={beatriceTooltip(`${trVars("teamRuns.eventIndex", { n: part().number })} ${tr(`teamRuns.kind.${part().kind}`)}`)}
                onPress={() => seek(part().number)}
                hoverStyle={{ opacity: 1 }}
                style={{ flexGrow: part().weight, flexBasis: 0, minWidth: 2, height: 8, opacity: 0.65, backgroundColor: colorOf(part().kind) }}
              />
            )}
          </Each>
        </View>
      </If>

      <If when={failure()}>
        {(why) => (
          <ErrorNotice
            testID="team-run-log-failure"
            message={() => why().label}
            hasDescription={() => why().hint !== ""}
            description={() => <Text style={{ fontSize: FONT.xs, lineHeight: 20, color: paint.secondary() }}>{why().hint}</Text>}
            details={() => {
              const raw = text(detail(), "error");
              return raw ? (why().cause ? `${why().cause}\n\n${tr("teamRuns.rawError")}\n${raw}` : raw) : undefined;
            }}
            actions={() => (
              <>
                <If when={why().needsSettings}>
                  <If
                    when={manages()}
                    else={
                      <DialogButton
                        testID="team-run-log-copy-for-admin"
                        primary
                        label={tr("teamRuns.fix.copyForAdmin")}
                        onPress={() =>
                          copy(
                            [
                              trVars("teamRuns.fix.reportEmployee", { name: name() }),
                              trVars("teamRuns.fix.reportError", { label: why().label, code: why().code }),
                              why().cause && trVars("teamRuns.fix.reportCause", { cause: why().cause }),
                              trVars("teamRuns.fix.reportRun", { id: runId }),
                              why().requestId && trVars("teamRuns.fix.reportRequest", { id: why().requestId }),
                            ]
                              .filter(Boolean)
                              .join("\n"),
                            tr("teamRuns.fix.copied"),
                          )
                        }
                      />
                    }
                  >
                    <DialogButton
                      testID="team-run-log-settings"
                      primary
                      label={tr("teamRuns.fix.openSettings")}
                      onPress={() => {
                        const employee = text(detail(), "employee_id");
                        close();
                        openTeamThing("employee", employee);
                        requestedEmployeeTab.set("general");
                      }}
                    />
                  </If>
                </If>
                <DialogButton testID="team-run-log-retry" disabled={retrying()} label={tr("teamRuns.retry")} onPress={() => void retry(false)} />
                <DialogButton testID="team-run-log-retry-fresh" disabled={retrying()} label={tr("teamRuns.retryFresh")} onPress={() => void retry(true)} />
              </>
            )}
          />
        )}
      </If>

      <If when={found().length > 0} else={<If when={log().length > 0 || !failure()}><Text testID="team-run-log-empty" style={{ paddingVertical: SPACE["4"], fontSize: FONT.xs, color: paint.secondary() }}>{tr(log().length > 0 ? "teamRuns.filter.empty" : live() ? "teamRuns.waiting" : "teamRuns.noMessages")}</Text></If>}>
        {/* Another order begins at its own end. */}
        <Each of={[prefs().newestFirst]} key={String}>
          {() => (
            <List
              ref={(node) => void (steps = node)}
              testID="team-run-log-steps"
              each={found()}
              keyExtractor={(entry) => `${entry.seq}:${entry.kind}`}
              estimatedItemSize={32}
              initialScrollAtEnd={untracked(follows)}
              maintainVisibleContentPosition={follows() ? { autoscrollToBottomThreshold: 24 } : undefined}
              contentStyle={{ gap: SPACE["1"] }}
              style={{ flex: 1, minHeight: 64 }}
            >
              {(row) => (
                // The list gives a row to another step.
                <Each of={[row()]} key={(entry) => `${entry.seq}:${entry.kind}`}>
                  {(entry) => <Step entry={entry()} blockKey={`${scope}:${entry().seq}`} live={live()} />}
                </Each>
              )}
            </List>
          )}
        </Each>
      </If>
    </TeamDialogShell>
  );
}

const code = (words: string): JSX.Element => (
  <Scroll style={{ maxHeight: 256, borderRadius: RADIUS.md, backgroundColor: paint.chip() }} contentStyle={{ padding: SPACE["2"] }}>
    <Text style={{ fontFamily: FONT_CODE, fontSize: FONT["11"], lineHeight: 16, color: paint.secondary() }}>{words.length > 20_000 ? `${words.slice(0, 20_000)}…` : words}</Text>
  </Scroll>
);

function Fold(props: { blockKey: string; label: string; children?: JSX.Element }): JSX.Element {
  const open = () => isBlockOpen(props.blockKey);
  return (
    <View style={{ gap: SPACE["1"] }}>
      <Button testID={`team-run-log-fold-${props.blockKey.split(":").at(-1)}`} accessibilityState={{ expanded: open() }} onPress={() => toggleBlock(props.blockKey)} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
        <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} color={paint.tertiary()} />
        <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{props.label}</Text>
      </Button>
      <If when={open()}>{props.children}</If>
    </View>
  );
}

function Step(props: { entry: LogEntry; blockKey: string; live: boolean }): JSX.Element {
  const kind = untracked(() => props.entry.kind);
  const when = () => [trVars("teamRuns.eventIndex", { n: props.entry.number }), props.entry.at !== null && fullTime(new Date(props.entry.at).toISOString())].filter(Boolean).join(" · ");
  const body = (): JSX.Element => {
    if (kind === "tool") {
      return (
        <View style={{ gap: SPACE["1"] }}>
          <ToolCallCard toolCall={props.entry.tool!} blockKey={props.blockKey} running={props.live && !props.entry.tool!.done} host={ELSEWHERE} />
          <If when={props.entry.tool!.truncated}>
            <Text style={{ paddingHorizontal: SPACE["2"], fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamRuns.outputTruncated")}</Text>
          </If>
          <If when={props.entry.tool!.raw && isBlockOpen(props.blockKey)}>
            <View style={{ paddingHorizontal: SPACE["2"] }}>
              <Fold blockKey={`${props.blockKey}:raw`} label={tr("teamRuns.rawData")}>{code(props.entry.tool!.raw)}</Fold>
            </View>
          </If>
        </View>
      );
    }
    if (kind === "thinking") {
      return (
        <View style={{ paddingHorizontal: SPACE["2"], paddingVertical: 3 }}>
          <Fold blockKey={props.blockKey} label={[tr("teamRuns.kind.thinking"), props.entry.tookMs !== null && shortDuration(props.entry.tookMs)].filter(Boolean).join(" · ")}>
            <Text style={{ fontSize: FONT.sm, lineHeight: 20, fontStyle: "italic", color: paint.tertiary() }}>{props.entry.text}</Text>
          </Fold>
        </View>
      );
    }
    if (kind === "error") return <Text style={{ paddingHorizontal: SPACE["2"], paddingVertical: 2, fontSize: FONT.sm, color: paint.error() }}>{props.entry.text}</Text>;
    return (
      <View style={{ paddingHorizontal: SPACE["2"] }}>
        <TeamMarkdown content={props.entry.text} />
      </View>
    );
  };
  return (
    <View testID={`team-run-log-step-${props.entry.number}`} style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"] }}>
      <View tooltip={beatriceTooltip(when())} style={{ width: 40, flexShrink: 0, marginTop: 4, alignItems: "center", paddingVertical: 1, borderRadius: RADIUS.sm, backgroundColor: fade(colorOf(kind), 0.14) }}>
        <Text style={{ fontSize: FONT["11"], lineHeight: 16, fontWeight: WEIGHT.medium, color: colorOf(kind) }}>{tr(`teamRuns.kind.${kind}`)}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>{body()}</View>
    </View>
  );
}

const record = (value: unknown): Detail | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Detail) : null);
const records = (value: unknown): Detail[] => (Array.isArray(value) ? value.map(record).filter((one) => one !== null) : []);
const size = (value: unknown): string => formatAttachmentBytes(Number(value) || 0);

/** What the engine was given to begin with. */
function ContextReceipt(props: { detail: Detail; blockKey: string }): JSX.Element {
  const line = (left: string, right: string): JSX.Element => (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: SPACE["3"] }}>
      <Text style={{ flexShrink: 1, fontSize: FONT.xs, color: paint.secondary() }}>{left}</Text>
      <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{right}</Text>
    </View>
  );
  return (
    <If when={record(props.detail.context_receipt)}>
      {(receipt) => {
        const packages = () => records(receipt().packages);
        const servers = () => (Array.isArray(receipt().mcp_servers) ? (receipt().mcp_servers as unknown[]).map(String) : []);
        return (
          <View style={{ flexShrink: 0, paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border() }}>
            <Fold blockKey={props.blockKey} label={tr("teamRuns.contextReceipt.title")}>
              <Scroll style={{ maxHeight: 220 }} contentStyle={{ gap: SPACE["1"] }}>
                {line(tr("teamRuns.contextReceipt.brief"), size(receipt().brief_bytes))}
                {line(tr("teamRuns.contextReceipt.input"), size(receipt().input_bytes))}
                {line(tr("teamRuns.contextReceipt.inlineSkills"), size(receipt().inline_skill_bytes))}
                {line(tr("teamRuns.contextReceipt.packages"), size(packages().reduce((sum, one) => sum + (Number(one.size_bytes) || 0), 0)))}
                <If when={[text(receipt(), "model"), servers().length > 0 && `MCP · ${servers().join(", ")}`].filter(Boolean).join(" · ")}>{(words) => <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{words()}</Text>}</If>
                <Each of={records(receipt().sources)} key={(source, at) => `${text(source, "kind")}:${at}`}>
                  {(source) => line(text(source(), "name") || tr(`teamRuns.contextReceipt.source.${text(source(), "kind")}`), `${source().delivery === "available" ? `${tr("teamRuns.contextReceipt.available")} · ` : ""}${size(source().size_bytes)}`)}
                </Each>
                <Each of={packages()} key={(one, at) => text(one, "id") || String(at)}>
                  {(one) => line(`${text(one(), "name")} · v${String(one().version ?? "")}`, `${tr(`teamRuns.contextReceipt.${text(one(), "delivery")}`)} · ${size(one().size_bytes)}`)}
                </Each>
                <If when={receipt().resumed === true}>
                  <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{tr("teamRuns.contextReceipt.resumed")}</Text>
                </If>
              </Scroll>
            </Fold>
          </View>
        );
      }}
    </If>
  );
}

/** What became of its work: the branch it pushed, the shared folder it wrote to. */
function Outcome(props: { detail: Detail }): JSX.Element {
  const lines = (): { words: string; bad: boolean }[] => {
    const out: { words: string; bad: boolean }[] = [];
    const [push, sync, branch] = [record(props.detail.push), record(props.detail.sync), text(props.detail, "branch_name")];
    if (push && branch) out.push(push.ok === true ? { words: trVars("teamRuns.push.ok", { branch, sha: text(push, "sha").slice(0, 8) }), bad: false } : { words: trVars(push.reason === "auth" ? "teamRuns.push.failedAuth" : "teamRuns.push.failed", { branch, error: text(push, "error") }), bad: true });
    if (sync) {
      const [applied, merged] = [Number(sync.applied) || 0, Number(sync.merged) || 0];
      out.push({ words: [sync.ok === true ? trCount("teamRuns.sync.ok", applied + merged) : trVars("teamRuns.sync.failed", { error: text(sync, "error") }), merged > 0 && trCount("teamRuns.sync.merged", merged)].filter(Boolean).join(" "), bad: sync.ok !== true });
      for (const one of records(sync.copies)) out.push({ words: trVars("teamRuns.sync.copy", { path: text(one, "path"), copy: text(one, "copy") }), bad: true });
      const skipped = records(sync.skipped).filter((one) => one.reason !== "error");
      if (skipped.length > 0) out.push({ words: trVars("teamRuns.sync.skipped", { files: skipped.slice(0, 5).map((one) => `${text(one, "path")}（${tr(`teamRuns.sync.reason.${text(one, "reason")}`, text(one, "reason"))}）`).join("、") }), bad: false });
    }
    return out;
  };
  return (
    <If when={lines().length > 0}>
      <View testID="team-run-log-outcome" style={{ flexShrink: 0, gap: 2 }}>
        <Each of={lines()} key={(line) => line.words}>{(line) => <Text style={{ fontSize: FONT.xs, color: line().bad ? paint.warning() : paint.secondary() }}>{line().words}</Text>}</Each>
      </View>
    </If>
  );
}
