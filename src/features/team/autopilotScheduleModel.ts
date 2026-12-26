/**
 * [INPUT]:  Cron string or `ScheduleParts`; time zones.
 * [OUTPUT]: Upstream-exact schedule model (`fromCron`, `toCron`, `describeSchedule`, `stepNumber`), how long until a time (`countdown`), a day
 *           with its time (`dayAndTime`), names of time zones (`timezoneCity`) and the one a new schedule begins with (`newScheduleTimezone`).
 * [POS]:    `src/features/team/autopilotScheduleModel.ts`. Upstream: `autopilots/autopilotData.ts`.
 */
import { currentLocale, isChinese, tr, trVars } from "../../i18n";
import { localTimeZone } from "../../protocol/timeZones";
import { teamProfileTimezone } from "../../state/teamTimezone";
import { pad2 } from "../../utils/values";

export type RepeatKind = "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "custom";

export interface ScheduleParts {
  repeat: RepeatKind;
  timeKind: "at" | "every";
  time: string;
  interval: number;
  unit: "hours" | "minutes";
  minute: number;
  winFrom: number;
  winTo: number;
  weekdays: number[];
  monthDay: number;
  month: number;
}

export const DEFAULT_SCHEDULE_PARTS: ScheduleParts = {
  repeat: "daily",
  timeKind: "at",
  time: "09:00",
  interval: 1,
  unit: "hours",
  minute: 0,
  winFrom: 0,
  winTo: 23,
  weekdays: [1],
  monthDay: 1,
  month: 1,
};

function dowField(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1;
    out.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]));
    i = j + 1;
  }
  return out.join(",") || "1";
}

function parseDow(field: string): number[] | null {
  const days = new Set<number>();
  for (const part of field.split(",")) {
    const m = /^(\d)(?:-(\d))?$/.exec(part);
    if (!m) return null;
    const lo = Number(m[1]);
    const hi = m[2] === undefined ? lo : Number(m[2]);
    if (lo > hi || hi > 7) return null;
    for (let d = lo; d <= hi; d += 1) days.add(d % 7);
  }
  return [...days].sort((a, b) => a - b);
}

export function stepNumber(typed: number, committed: number, min: number, max: number, dir: 1 | -1): number {
  const inRange = Number.isNaN(typed) || (typed >= min && typed <= max);
  if (!inRange) return Math.min(max, Math.max(min, typed));
  const next = (Number.isNaN(typed) ? committed : typed) + dir;
  return next > max ? min : next < min ? max : next;
}

export function toCron(p: ScheduleParts): string {
  if (p.repeat === "custom") return "";
  const [h, m] = p.time.split(":").map((x) => Number.parseInt(x, 10) || 0);
  const every = (n: number) => (n === 1 ? "*" : `*/${n}`);
  const windowed = p.winFrom !== 0 || p.winTo !== 23;
  const span = p.winFrom === p.winTo ? String(p.winFrom) : `${p.winFrom}-${p.winTo}`;
  const hours = !windowed ? every(p.interval) : `${p.winFrom}-${p.winTo}${p.interval === 1 ? "" : `/${p.interval}`}`;
  const clock =
    p.timeKind === "at"
      ? `${m} ${h}`
      : p.unit === "minutes"
        ? `${every(p.interval)} ${windowed ? span : "*"}`
        : `${p.minute} ${hours}`;
  const days = {
    daily: "* * *",
    weekdays: "* * 1-5",
    weekly: `* * ${dowField(p.weekdays)}`,
    monthly: `${p.monthDay} * *`,
    yearly: `${p.monthDay} ${p.month} *`,
  }[p.repeat];
  return `${clock} ${days}`;
}

export function fromCron(cron: string): ScheduleParts {
  const custom: ScheduleParts = { ...DEFAULT_SCHEDULE_PARTS, repeat: "custom" };
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return custom;
  const [mi, ho, dom, mon, dow] = f;
  const parseIntRange = (x: string, lo: number, hi: number): number | null =>
    /^\d+$/.test(x) && Number(x) >= lo && Number(x) <= hi ? Number(x) : null;
  const parseStep = (x: string, hi: number): number | null =>
    x === "*" ? 1 : /^\*\/\d+$/.test(x) ? parseIntRange(x.slice(2), 1, hi) : null;
  const out: ScheduleParts = { ...DEFAULT_SCHEDULE_PARTS, weekdays: [...DEFAULT_SCHEDULE_PARTS.weekdays] };
  const minute = parseIntRange(mi, 0, 59);
  const hour = parseIntRange(ho, 0, 23);
  const win = /^(\d+)-(\d+)(?:\/(\d+))?$/.exec(ho);
  const lo = win ? parseIntRange(win[1], 0, 23) : null;
  const hi = win ? parseIntRange(win[2], 0, 23) : null;
  const winStep = win?.[3] === undefined ? 1 : parseIntRange(win[3], 1, 23);
  const windowed = lo !== null && hi !== null && lo <= hi && winStep !== null;
  const hourStep = parseStep(ho, 23);
  const minuteStep = parseStep(mi, 59);
  if (minute !== null && hour !== null) {
    out.time = `${pad2(hour)}:${pad2(minute)}`;
    out.minute = minute;
  } else if (minute !== null && hourStep !== null) {
    out.timeKind = "every";
    out.unit = "hours";
    out.interval = hourStep;
    out.minute = minute;
  } else if (minute !== null && windowed && lo !== null && hi !== null && winStep !== null) {
    out.timeKind = "every";
    out.unit = "hours";
    out.interval = winStep;
    out.minute = minute;
    out.winFrom = lo;
    out.winTo = hi;
  } else if (minuteStep !== null && ho === "*") {
    out.timeKind = "every";
    out.unit = "minutes";
    out.interval = minuteStep;
  } else if (minuteStep !== null && (hour !== null || (windowed && winStep === 1))) {
    out.timeKind = "every";
    out.unit = "minutes";
    out.interval = minuteStep;
    out.winFrom = lo ?? hour ?? 0;
    out.winTo = hi ?? hour ?? 23;
  } else {
    return custom;
  }
  const day = parseIntRange(dom, 1, 31);
  const parsedDow = parseDow(dow);
  const parsedMon = parseIntRange(mon, 1, 12);
  if (dom === "*" && mon === "*" && dow === "*") out.repeat = "daily";
  else if (dom === "*" && mon === "*" && dow === "1-5") out.repeat = "weekdays";
  else if (dom === "*" && mon === "*" && parsedDow) {
    out.repeat = "weekly";
    out.weekdays = parsedDow;
  } else if (day !== null && mon === "*" && dow === "*") {
    out.repeat = "monthly";
    out.monthDay = day;
  } else if (day !== null && parsedMon !== null && dow === "*") {
    out.repeat = "yearly";
    out.monthDay = day;
    out.month = parsedMon;
  } else {
    return custom;
  }
  return out;
}

function formatDayList(days: number[]): string {
  const name = (d: number) => tr(`teamAutopilots.schedule.days.${d}`);
  const parts: string[] = [];
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1;
    if (sorted[j] - sorted[i] >= 2) {
      parts.push(trVars("teamAutopilots.schedule.describe.range", { from: name(sorted[i]), to: name(sorted[j]) }));
    } else {
      for (let d = i; d <= j; d += 1) parts.push(name(sorted[d]));
    }
    i = j + 1;
  }
  return parts.join(tr("teamAutopilots.schedule.describe.join"));
}

export function describeSchedule(cron: string | null | undefined): string | null {
  if (!cron) return null;
  const p = fromCron(cron);
  if (p.repeat === "custom") return null;
  const days = {
    daily: tr("teamAutopilots.schedule.describe.daily"),
    weekdays: tr("teamAutopilots.schedule.describe.weekdays"),
    weekly: trVars("teamAutopilots.schedule.describe.weekly", { days: formatDayList(p.weekdays) }),
    monthly: trVars("teamAutopilots.schedule.describe.monthly", { day: String(p.monthDay) }),
    yearly: trVars("teamAutopilots.schedule.describe.yearly", { month: String(p.month), day: String(p.monthDay) }),
  }[p.repeat];
  if (p.timeKind === "at") return trVars("teamAutopilots.schedule.describe.at", { days, time: p.time });
  const windowed = p.winFrom !== 0 || p.winTo !== 23;
  const windowStr = windowed
    ? trVars("teamAutopilots.schedule.describe.window", {
        from: `${pad2(p.winFrom)}:${pad2(p.unit === "hours" ? p.minute : 0)}`,
        to: `${pad2(p.winTo)}:${pad2(p.unit === "hours" ? p.minute : 59)}`,
      })
    : "";
  let every =
    p.unit === "minutes"
      ? trVars(p.interval === 1 ? "teamAutopilots.schedule.describe.everyMinute" : "teamAutopilots.schedule.describe.everyMinutes", {
          n: String(p.interval),
        })
      : windowed
        ? trVars(p.interval === 1 ? "teamAutopilots.schedule.describe.everyHourWindow" : "teamAutopilots.schedule.describe.everyHoursWindow", {
            n: String(p.interval),
          })
        : trVars(p.interval === 1 ? "teamAutopilots.schedule.describe.everyHour" : "teamAutopilots.schedule.describe.everyHours", {
            n: String(p.interval),
            minute: pad2(p.minute),
          });
  if (windowStr) every = trVars("teamAutopilots.schedule.describe.everyIn", { every, window: windowStr });
  return p.repeat === "daily" ? every : trVars("teamAutopilots.schedule.describe.every", { days, every });
}

const MINUTES_A_DAY = 1440;

/** "19 小时 55 分后", "1 天 19 小时后", "约 2 个月后". */
export function countdown(iso: string, now: number): string {
  const minutes = Math.floor((new Date(iso).getTime() - now) / 60_000);
  if (!(minutes >= 1)) return tr("teamAutopilots.schedule.countdown.lessThanMinute");
  const days = Math.floor(minutes / MINUTES_A_DAY);
  if (days > 30) {
    const months = Math.round(days / 30.44);
    return months < 12
      ? trVars("teamAutopilots.schedule.countdown.months", { count: months })
      : trVars("teamAutopilots.schedule.countdown.years", { count: Math.round(days / 365.25) });
  }
  const hours = Math.floor((minutes % MINUTES_A_DAY) / 60);
  if (days > 0) {
    return hours ? trVars("teamAutopilots.schedule.countdown.days", { days, hours }) : trVars("teamAutopilots.schedule.countdown.daysOnly", { days });
  }
  if (hours > 0) {
    return minutes % 60
      ? trVars("teamAutopilots.schedule.countdown.hours", { hours, minutes: minutes % 60 })
      : trVars("teamAutopilots.schedule.countdown.hoursOnly", { hours });
  }
  return trVars("teamAutopilots.schedule.countdown.minutes", { minutes });
}

/** "2026年12月26日 09:00" on the clock of this computer. */
export function dayAndTime(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  if (isChinese()) return `${at.getFullYear()}年${at.getMonth() + 1}月${at.getDate()}日 ${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
  const day = at.toLocaleDateString(currentLocale(), { year: "numeric", month: "short", day: "numeric" });
  return `${day}, ${at.getHours() % 12 || 12}:${pad2(at.getMinutes())} ${at.getHours() < 12 ? "AM" : "PM"}`;
}

export const DEFAULT_TIMEZONE = "Asia/Shanghai";

export const COMMON_TIMEZONES: readonly string[] = [
  "Asia/Shanghai",
  "UTC",
  "Asia/Tokyo",
  "America/New_York",
  "Europe/London",
  "America/Los_Angeles",
  "Asia/Singapore",
  "Asia/Seoul",
];

/** What systems call the same clocks. */
const SHANGHAI_ALIASES = new Set(["Asia/Hong_Kong", "Asia/Macau", "Asia/Chongqing", "Asia/Chungking", "Asia/Harbin", "PRC"]);

/** That of the profile, else that of this computer. */
export function newScheduleTimezone(): string {
  const chosen = teamProfileTimezone().trim();
  if (chosen) return chosen;
  const local = localTimeZone() || DEFAULT_TIMEZONE;
  return SHANGHAI_ALIASES.has(local) ? DEFAULT_TIMEZONE : local;
}

/** "上海"; the last part of its name where there is no other. */
export function timezoneCity(zone: string): string {
  if (!zone || zone === "UTC") return "UTC";
  return tr(`teamAutopilots.tzCity.${zone.replace(/\//g, "_")}`, zone.split("/").pop()?.replace(/_/g, " ") || zone);
}
