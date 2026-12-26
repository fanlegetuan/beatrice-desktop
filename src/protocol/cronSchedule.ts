/**
 * Five-field cron expressions (minute hour day month weekday) for Solo automations.
 *
 * [INPUT]:  `timeZones.ts`.
 * [OUTPUT]: `isValidCron`, `isCronDueAt`, `nextCronAt`.
 * [POS]:    Shared by the form check (`capabilityGates.ts`) and the scheduler (`schedulerHostStore.ts`).
 */
import { clockAt, momentOf, type ClockTime } from "./timeZones";

const RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]] as const;

/** The values a field stands for, or `null` when it is malformed. Steps count from the start of the range. */
function expandField(field: string, index: number): Set<number> | null {
  const [min, max] = RANGES[index]!;
  const values = new Set<number>();
  for (const part of field.split(",")) {
    const m = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = Number(m[3] ?? 1);
    const from = Number(m[1] ?? min);
    const to = Number(m[2] ?? (m[1] !== undefined && m[3] === undefined ? m[1] : max));
    if (step === 0 || from < min || to > max || from > to) return null;
    // 7 is Sunday too.
    for (let v = from; v <= to; v += step) values.add(index === 4 ? v % 7 : v);
  }
  return values;
}

function parseCron(cron: string): Set<number>[] | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== RANGES.length) return null;
  const parsed = fields.map(expandField);
  return parsed.every((f) => f !== null) ? (parsed as Set<number>[]) : null;
}

/** Whether the scheduler understands the expression; one it does not would just never come due. */
export function isValidCron(cron: string): boolean {
  return parseCron(cron) !== null;
}

/** With both day fields given, either one is enough. */
function isCronDay(cron: string, parsed: readonly Set<number>[], date: Pick<ClockTime, "month" | "day" | "weekday">): boolean {
  if (!parsed[3]!.has(date.month)) return false;
  const [, , dayField, , weekdayField] = cron.trim().split(/\s+/);
  const day = parsed[2]!.has(date.day);
  const weekday = parsed[4]!.has(date.weekday);
  return dayField !== "*" && weekdayField !== "*" ? day || weekday : day && weekday;
}

/** Whether the expression names this minute, on the clocks of `zone` or else of this computer. */
export function isCronDueAt(cron: string, now: Date, zone?: string): boolean {
  const parsed = parseCron(cron);
  if (parsed === null) return false;
  const clock = clockAt(now.getTime(), zone);
  return parsed[0]!.has(clock.minute) && parsed[1]!.has(clock.hour) && isCronDay(cron, parsed, clock);
}

/** The next minute after `after` the expression names; `null` when there is none in the coming years (30 February). */
export function nextCronAt(cron: string, after: Date, zone?: string): number | null {
  const parsed = parseCron(cron);
  if (!parsed) return null;
  const inOrder = (values: Set<number>) => [...values].sort((a, b) => a - b);
  const [minutes, hours] = [inOrder(parsed[0]!), inOrder(parsed[1]!)];
  const first = clockAt(after.getTime(), zone);
  for (let ahead = 0; ahead < 366 * 8; ahead += 1) {
    // Only the calendar is asked here, which is the same everywhere.
    const day = new Date(Date.UTC(first.year, first.month - 1, first.day + ahead));
    const date = { year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate(), weekday: day.getUTCDay() };
    if (!isCronDay(cron, parsed, date)) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        // An hour the clocks skip in spring does not exist on that day.
        const at = momentOf({ ...date, hour, minute }, zone);
        if (at !== null && at > after.getTime()) return at;
      }
    }
  }
  return null;
}
