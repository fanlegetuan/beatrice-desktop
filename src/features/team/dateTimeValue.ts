/**
 * [INPUT]:  A day with a time as it is on this clock, `2026-12-24T18:30`, or an empty text; what is changed of it.
 * [OUTPUT]: `localDay`, `localDateTime`, `withPart`.
 * [POS]:    `src/features/team/`, no parts of the interface; for `DateTimeField.tsx`. Upstream: `components/ui/date-picker.tsx`.
 */
const pad = (n: number): string => String(n).padStart(2, "0");
export const localDay = (at: Date): string => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
export const localDateTime = (at: Date): string => `${localDay(at)}T${pad(at.getHours())}:${pad(at.getMinutes())}`;

/** Without a day there is no time either. What is still missing becomes today, nine o'clock. */
export function withPart(value: string, change: { day?: string | null; hour?: string; minute?: string }, now = new Date()): string {
  if ("day" in change && !change.day) return "";
  const day = change.day ?? (value.slice(0, 10) || localDay(now));
  return `${day}T${change.hour ?? (value.slice(11, 13) || "09")}:${change.minute ?? (value.slice(14, 16) || "00")}`;
}
