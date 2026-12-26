/**
 * [INPUT]:  One reply: its text, thinking and tool calls, and the order in which they came (`steps`).
 * [OUTPUT]: `timelineOf`: what stands below each other, with runs of work folded into groups; `groupSummary`: the line of a group.
 * [POS]:    `src/features/solo/`. Which steps belong together is decided by upstream's own `toolUse/workRunGrouping.ts`,
 *           used as `messageWorkGroups.ts` does; the line is that of `WorkGroupBlock.tsx`.
 */
import { stripGoalVerdictBlock } from "../../agent/upstream/goalVerdict";
import { splitRichAnswer } from "./richAnswerModel";
import { describeCall } from "./toolCallModel";
import { projectWorkActivities, type WorkActivityMessageLike, type WorkActivityProjection } from "./toolUse/workActivityProjection";
import { groupWorkRuns } from "./toolUse/workRunGrouping";
import { tr, trVars } from "../../i18n";
import type { SoloMessage, SoloStep, SoloToolCall } from "../../transport/types";
import { fillTemplate, formatDuration } from "../../utils/duration";

/** A running group shows only its latest steps. */
export const MAX_LIVE_WORK_ACTIVITIES = 5;

/** A tool call in the form the shared rules read. */
export interface ToolStep extends WorkActivityMessageLike {
  call: SoloToolCall;
}

export interface TextItem {
  kind: "text";
  key: string;
  text: string;
  at: number;
}

interface ThinkingItem {
  kind: "thinking";
  key: string;
  message: WorkActivityMessageLike;
  at: number;
}

interface ToolsItem {
  kind: "tools";
  key: string;
  toolCalls: ToolStep[];
  resultMap: Map<string, string>;
  settledIds: Set<string>;
  at: number;
  end: number;
}

export interface GroupItem {
  kind: "group";
  key: string;
  children: TimelineItem[];
  durationMs?: number;
  startedAt?: number;
  running: boolean;
}

type WorkItem = TextItem | ThinkingItem | ToolsItem;
export type TimelineItem = WorkItem | GroupItem;
export type Timeline = TextItem | GroupItem;

/** Where the reply began; the shared rules measure the first group from it. */
type Item = TimelineItem | { kind: "start"; at: number };

// ---------------------------------------------------------------------------
// Reading it
// ---------------------------------------------------------------------------

/** Without an order: first the work, then the text. */
function stepsOf(message: SoloMessage): SoloStep[] {
  const [content, thinking, calls] = [message.content.length, message.thinking?.length ?? 0, message.toolCalls ?? []];
  const steps = message.steps ?? [];
  const known = new Set(steps.map((step) => (step.kind === "tool" ? step.id : "")));
  if (steps.length > 0 && calls.every((call) => known.has(call.id)) && steps.every((step) => step.kind === "tool" || step.from <= (step.kind === "text" ? content : thinking))) return steps;
  const [start, end] = [message.createdAt, message.completedAt ?? message.createdAt];
  return [
    ...(thinking > 0 ? [{ kind: "thinking", from: 0, at: start } as const] : []),
    ...calls.map((call) => ({ kind: "tool", id: call.id, at: start }) as const),
    ...(content > 0 ? [{ kind: "text", from: 0, at: end } as const] : []),
  ];
}

function itemsOf(message: SoloMessage): WorkItem[] {
  const steps = stepsOf(message);
  const calls = new Map((message.toolCalls ?? []).map((call) => [call.id, call]));
  const items: WorkItem[] = [];
  // Precompute each text/thinking step's slice end offset in one O(N) reverse pass (avoids O(N^2) `steps.slice`).
  const nextEnd = new Array<number | undefined>(steps.length);
  let nextTextFrom: number | undefined;
  let nextThinkingFrom: number | undefined;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i]!;
    if (step.kind === "text") {
      nextEnd[i] = nextTextFrom;
      nextTextFrom = step.from;
    } else if (step.kind === "thinking") {
      nextEnd[i] = nextThinkingFrom;
      nextThinkingFrom = step.from;
    }
  }
  let cachedContent: string | undefined;
  const thinkingWhole = message.thinking ?? "";
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    if (step.kind === "tool") {
      const call = calls.get(step.id);
      if (!call) continue;
      const { name, input } = describeCall(call).named;
      const last = items.length > 0 ? items[items.length - 1] : undefined;
      const end = call.endedAt ?? (message.steps ? step.at : (message.completedAt ?? step.at));
      const tools: ToolsItem = last?.kind === "tools" ? last : { kind: "tools", key: call.id, toolCalls: [], resultMap: new Map(), settledIds: new Set(), at: step.at, end };
      if (tools !== last) items.push(tools);
      tools.toolCalls.push({ clientId: call.id, content: "", toolName: name, toolInput: input, call });
      tools.end = Math.max(tools.end, end);
      if (call.output || call.endedAt) tools.settledIds.add(call.id);
      continue;
    }
    const whole = step.kind === "text" ? (cachedContent ??= shownContent(message)) : thinkingWhole;
    const text = whole.slice(step.from, nextEnd[index]).replace(/^(?:[ \t]*\r?\n)+/, "");
    if (!text.trim()) continue;
    const key = `${step.kind}-${step.from}`;
    if (step.kind === "text") items.push({ kind: "text", key, text, at: step.at });
    else items.push({ kind: "thinking", key, message: { clientId: key, content: text }, at: step.at });
  }
  return items;
}

/** Text that is a result of its own and not a remark on the way: it stays in sight. Upstream: `isDeliveryProseText`. */
export function isDelivery(text: string): boolean {
  const body = text.trim();
  return (
    body.length >= 600 ||
    /^[ \t]{0,3}#{1,6}[ \t]+\S/m.test(body) ||
    /^[ \t]{0,3}\|?[ \t]*:?-{3,}:?[ \t]*\|[-:| \t]*$/m.test(body) ||
    /!\[[^\]\n]*\]\([^)\s]+(?:\s[^)]*)?\)/.test(body) ||
    /<img(?=[\s/>])[^<>]*\ssrc\s*=\s*["']?[^\s"'<>]+[^<>]*>/i.test(body) ||
    (body.match(/^[ \t]{0,3}(?:[-*+][ \t]+|\d{1,3}[.)][ \t]+)\S/gm)?.length ?? 0) >= 3 ||
    splitRichAnswer(body).some((part) => part.kind === "rich")
  );
}

const startOf = (item: Item): number | null => (item.kind === "group" ? (item.startedAt ?? null) : item.at);
const endOf = (item: Item): number | null => (item.kind === "group" ? Math.max(...item.children.map((child) => endOf(child) ?? 0)) : item.kind === "tools" ? item.end : item.at);
const isActivity = (item: Item): boolean => item.kind === "tools" || item.kind === "thinking";

function group(run: WorkItem[], next: Item | undefined, running: boolean, boundary: number | null): GroupItem {
  const first = run.find(isActivity) ?? run[0]!;
  const start = boundary !== null && boundary <= first.at ? boundary : first.at;
  const end = next?.kind === "text" ? next.at : Math.max(...run.map((item) => endOf(item) ?? 0));
  return { kind: "group", key: `work-${first.key}`, children: run, running, startedAt: start, ...(end >= start ? { durationMs: end - start } : {}) };
}

/** With remarks in between, these stand among groups of their own. */
function completedGroup(run: WorkItem[], next: Item | undefined, boundary: number | null): GroupItem {
  const whole = group(run, next, false, boundary);
  if (!run.some((item) => item.kind === "text")) return whole;
  const children: TimelineItem[] = [];
  let work: WorkItem[] = [];
  let from = boundary;
  const flush = (until: Item | undefined) => {
    if (work.length > 0) children.push(group(work, until, false, from));
    work = [];
  };
  for (const item of run) {
    if (isActivity(item)) {
      work.push(item);
      continue;
    }
    flush(item);
    children.push(item);
    from = item.at;
  }
  flush(next);
  return { ...whole, key: `work-summary-${whole.key.slice("work-".length)}`, children };
}

export function timelineOf(message: SoloMessage): Timeline[] {
  const items = itemsOf(message);
  if (items.length === 0) return [];
  const answer = message.streaming ? undefined : items.findLast((item) => item.kind === "text");
  // An older message without times has none to show.
  const timed = Boolean(message.steps || message.completedAt !== undefined || message.streaming);
  const grouped = groupWorkRuns<Item, WorkItem>([{ kind: "start", at: message.createdAt }, ...items], Boolean(message.streaming), {
    isUserBoundary: (item) => item.kind === "start",
    isAnswer: (item) => item.kind === "text",
    isSealedAnswer: (item) => item === answer,
    isCompactBoundary: () => false,
    isActivity: (item): item is WorkItem => isActivity(item),
    isArchivable: (item): item is WorkItem => isActivity(item) || (item.kind === "text" && !isDelivery(item.text)),
    startTimestamp: startOf,
    endTimestamp: endOf,
    boundaryTimestamp: (item) => (item?.kind === "text" ? item.at : null),
    userBoundaryEnd: (item) => startOf(item),
    createGroup: group,
    createCompletedGroup: completedGroup,
  }).filter((item): item is Timeline => item.kind === "group" || item.kind === "text");
  if (!timed) for (const item of grouped) if (item.kind === "group") delete item.durationMs;
  return grouped;
}

function same(a: TimelineItem, b: TimelineItem): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if (a.kind === "text") return a.text === (b as TextItem).text;
  if (a.kind === "thinking") return a.message.content === (b as ThinkingItem).message.content;
  if (a.kind === "tools") {
    const other = (b as ToolsItem).toolCalls;
    return a.toolCalls.length === other.length && a.toolCalls.every((step, index) => step.call === other[index]!.call);
  }
  const other = b as GroupItem;
  return a.running === other.running && a.durationMs === other.durationMs && a.startedAt === other.startedAt && a.children.length === other.children.length && a.children.every((child, index) => same(child, other.children[index]!));
}

/** Takes over what has not changed: with every word of a reply only its last part is worked out and drawn again. */
export function keepSame(before: readonly Timeline[], after: readonly Timeline[]): Timeline[] {
  return after.map((item, index) => (before[index] && same(before[index], item) ? before[index] : item));
}

/** The answer itself: what comes after the last work. Plans and cards of subagents stand before it. */
/** A goal has the agent end each reply with a block for the app; nobody is to read it. */
export const shownContent = (message: { content: string }): string => stripGoalVerdictBlock(message.content);

export function splitAnswer(timeline: readonly Timeline[]): { work: Timeline[]; answer: TextItem[] } {
  const last = timeline.findLastIndex((item) => item.kind === "group");
  return { work: timeline.slice(0, last + 1), answer: timeline.slice(last + 1) as TextItem[] };
}

// ---------------------------------------------------------------------------
// A group
// ---------------------------------------------------------------------------

/** Its steps, repeated reads of a file only once. */
export const activitiesOf = (item: GroupItem): WorkActivityProjection<ToolStep> =>
  projectWorkActivities<ToolStep>(item.children as Parameters<typeof projectWorkActivities<ToolStep>>[0], item.running);

export function localizedDuration(ms: number): string {
  return formatDuration(ms, ({ days, hours, minutes }) =>
    days > 0
      ? fillTemplate(tr("solo.work.durationDaysHoursMinutes"), { days, hours, minutes })
      : fillTemplate(tr("solo.work.durationHoursMinutes"), { hours, minutes }),
  );
}

/** "Working…", "Worked 12s" or "Work details", and what was looked at when nothing else was done. */
export function groupSummary(item: GroupItem): string {
  if (item.running) return tr("solo.work.working");
  const base = item.durationMs === undefined ? tr("solo.work.details") : fillTemplate(tr("solo.work.worked"), { duration: localizedDuration(item.durationMs) });
  if (item.children.some((child) => child.kind === "group")) return base;
  const { explorationCounts: counts, isPureExploration } = activitiesOf(item);
  if (!isPureExploration) return base;
  const parts = [
    counts.read > 0 ? fillTemplate(tr("solo.work.exploreRead"), { count: counts.read }) : null,
    counts.search > 0 ? fillTemplate(tr("solo.work.exploreSearch"), { count: counts.search }) : null,
    counts.list > 0 ? fillTemplate(tr("solo.work.exploreList"), { count: counts.list }) : null,
  ].filter((part): part is string => part !== null);
  return [base, ...parts].join(" · ");
}

/** "1 天 2 小时 5 分" */
export function longDuration(parts: { days: number; hours: number; minutes: number }): string {
  return parts.days > 0
    ? trVars("solo.work.durationDaysHoursMinutes", parts)
    : trVars("solo.work.durationHoursMinutes", { hours: parts.hours, minutes: parts.minutes });
}
