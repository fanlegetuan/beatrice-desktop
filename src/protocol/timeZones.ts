/**
 * [INPUT]:  IANA names of time zones, the runtime's `Intl`, and native `Protocol` timezone helpers (for QuickJS runtimes without ICU `Intl`).
 * [OUTPUT]: `isTimeZone`, `localTimeZone`, `allTimeZones`, `zoneOffsetLabel` ("GMT+8"), and what a clock shows in a zone and when it shows that.
 * [POS]:    Leaf under `cronSchedule.ts`. Without a zone everything is the computer's own time.
 */
import * as BeatriceNative from "beatrice-native";

export interface ClockTime {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 is Sunday. */
  weekday: number;
}

interface NativeTimeZoneProtocol {
  isTimeZone?: (zone: string) => boolean;
  timeZoneOffsetMs?: (zone: string, atMs: number) => number | null | undefined;
  localTimeZone?: () => string;
  timeZones?: () => string[];
}

function nativeTz(): NativeTimeZoneProtocol | null {
  const proto = (BeatriceNative as unknown as { Protocol?: NativeTimeZoneProtocol }).Protocol;
  return proto && typeof proto.isTimeZone === "function" && typeof proto.timeZoneOffsetMs === "function"
    ? proto
    : null;
}

const formats = new Map<string, Intl.DateTimeFormat | null>();
/** Zones change their clocks at a quarter of an hour, if at all. */
const QUARTER_MS = 15 * 60_000;
const offsets = new Map<string, number>();

function formatOf(zone: string): Intl.DateTimeFormat | null {
  const known = formats.get(zone);
  if (known !== undefined) return known;
  let made: Intl.DateTimeFormat | null = null;
  if (typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function") {
    try {
      made = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch {
      // Not a zone, or one this runtime does not know.
    }
  }
  formats.set(zone, made);
  return made;
}

export const isTimeZone = (zone: string): boolean => {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(zone)) return false;
  if (formatOf(zone) !== null) return true;
  const native = nativeTz();
  return native?.isTimeZone ? native.isTimeZone(zone) : false;
};

export function localTimeZone(): string {
  if (typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function") {
    try {
      const tz = new Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) return tz;
    } catch {
      // Fall through to native helper.
    }
  }
  const native = nativeTz();
  if (native?.localTimeZone) {
    try {
      return native.localTimeZone() || "";
    } catch {
      // Ignore unavailable host timezone.
    }
  }
  return "";
}

let zoneNames: readonly string[] | null = null;

/** Those one can choose from; none if neither the runtime nor the native side knows them. */
export function allTimeZones(): readonly string[] {
  if (zoneNames) return zoneNames;
  let names: readonly string[] = [];
  try {
    names = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    // Not in this runtime.
  }
  if (names.length === 0) names = nativeTz()?.timeZones?.() ?? [];
  zoneNames = names;
  return names;
}

/** By how much the clocks of the zone are ahead of UTC at that moment. */
function offsetAt(zone: string, at: number): number {
  const slot = Math.floor(at / QUARTER_MS) * QUARTER_MS;
  const key = `${zone} ${slot}`;
  const known = offsets.get(key);
  if (known !== undefined) return known;
  let offset = 0;
  const fmt = formatOf(zone);
  if (fmt) {
    const parts: Record<string, number> = {};
    for (const { type, value } of fmt.formatToParts(new Date(slot))) parts[type] = Number(value);
    const shown = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour! % 24, parts.minute!, parts.second!);
    offset = Number.isFinite(shown) ? shown - slot : 0;
  } else {
    const nativeOffset = nativeTz()?.timeZoneOffsetMs?.(zone, slot);
    offset = typeof nativeOffset === "number" && Number.isFinite(nativeOffset) ? nativeOffset : 0;
  }
  if (offsets.size > 5_000) offsets.clear();
  offsets.set(key, offset);
  return offset;
}

/** "GMT+8", "GMT-3:30"; "" for something that is no zone. */
export function zoneOffsetLabel(zone: string, at: number = Date.now()): string {
  if (!isTimeZone(zone)) return "";
  const minutes = Math.round(offsetAt(zone, at) / 60_000);
  if (minutes === 0) return "GMT";
  const [ahead, rest] = [Math.floor(Math.abs(minutes) / 60), Math.abs(minutes) % 60];
  return `GMT${minutes < 0 ? "-" : "+"}${ahead}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
}

export function clockAt(at: number, zone?: string): ClockTime {
  if (!zone) {
    const date = new Date(at);
    return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), weekday: date.getDay() };
  }
  const date = new Date(at + offsetAt(zone, at));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: date.getUTCHours(), minute: date.getUTCMinutes(), weekday: date.getUTCDay() };
}

/** When the clocks show this; `null` for an hour they skip. */
export function momentOf(clock: Omit<ClockTime, "weekday">, zone?: string): number | null {
  const { year, month, day, hour, minute } = clock;
  let at: number;
  if (!zone) at = new Date(year, month - 1, day, hour, minute).getTime();
  else {
    const shown = Date.UTC(year, month - 1, day, hour, minute);
    // The first guess may lie on the other side of a change of the clocks.
    at = shown - offsetAt(zone, shown - offsetAt(zone, shown));
  }
  const there = clockAt(at, zone);
  return there.hour === hour && there.minute === minute ? at : null;
}
