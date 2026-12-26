/**
 * [INPUT]:  Readings of the pointer over time, displays, usage rows and stored settings.
 * [OUTPUT]: Checks when the tray panel opens and closes, where, and what it counts.
 * [POS]:    `src/protocol/`.
 */
import { expect, test } from "nsh/test";
import type { Display } from "nsh/desktop";
import {
  closeTrayPanel,
  createTrayHover,
  parseTrayReading,
  toggleTrayPanel,
  trayPanel,
  trayPanelBounds,
  type TrayReading,
} from "../app/trayPanelController";
import { effectiveQuotaSeverity, quotaSeverity } from "../components/sidebar/quotaCardModel";
import { parseTrayOptions, summarizeTrayUsage } from "../state/trayPanelStore";

const rect = (x: number, y: number, width: number, height: number) => ({ origin: { x, y }, size: { width, height } });
const DISPLAYS = [
  { id: "a", primary: true, bounds: rect(0, 0, 1920, 1080), visibleBounds: rect(0, 0, 1920, 1040), scaleFactor: 1 },
  { id: "b", primary: false, bounds: rect(-1280, 0, 1280, 720), visibleBounds: rect(-1280, 0, 1280, 680), scaleFactor: 1.5 },
] as unknown as Display[];
const ICON = { display: 0, x: 1700, y: 1048, width: 24, height: 24 };

function hover() {
  let now = 1000;
  let reading: TrayReading | null = null;
  const check = createTrayHover({ read: () => reading, displays: () => DISPLAYS, now: () => now });
  return (ms: number, at: { x: number; y: number; display?: number } | "icon" | null, pressed = false) => {
    now += ms;
    const pointer = at === "icon" ? { x: 1710, y: 1060 } : at;
    reading = pointer && {
      over: at === "icon",
      pressed,
      icon: ICON,
      pointer: { display: 0, width: 0, height: 0, ...pointer },
    };
    check();
    return trayPanel() !== null;
  };
}

test("resting on the tray icon opens the panel, leaving both closes it", () => {
  closeTrayPanel();
  const look = hover();
  expect(look(0, "icon")).toBe(false);
  expect(look(200, "icon")).toBe(false);
  expect(look(200, "icon")).toBe(true);
  const { bounds, interactive } = trayPanel()!;
  expect(interactive).toBe(false);
  expect(bounds).toEqual({ x: 1542, y: 508, width: 340, height: 532 });
  // Across the gap and into the panel.
  expect(look(100, { x: 1710, y: 1044 })).toBe(true);
  expect(look(100, { x: 1710, y: 900 })).toBe(true);
  expect(look(5000, { x: 1710, y: 900 })).toBe(true);
  // The same numbers on another display are elsewhere.
  expect(look(100, { x: 1710, y: 900, display: 1 })).toBe(true);
  expect(look(400, { x: 1710, y: 900, display: 1 })).toBe(false);
});

test("only passing over the icon opens nothing, and a press on it keeps the panel away until the pointer left", () => {
  closeTrayPanel();
  const look = hover();
  look(0, "icon");
  look(200, { x: 5, y: 5 });
  expect(look(200, "icon")).toBe(false);
  expect(look(100, "icon", true)).toBe(false);
  expect(look(2000, "icon")).toBe(false);
  look(100, { x: 5, y: 5 });
  look(100, "icon");
  expect(look(400, "icon")).toBe(true);
  expect(look(50, "icon", true)).toBe(false);
  // A click elsewhere on the way to the icon is no press on it.
  look(100, { x: 5, y: 5 });
  look(100, "icon", true);
  expect(look(400, "icon")).toBe(true);
  // The icon is gone.
  look(100, null);
  expect(look(400, null)).toBe(false);
});

test("a press opens a panel that waits for the focus to go, and closes it again", async () => {
  const icon = { x: 1700, y: 4, width: 24, height: 16 };
  const look = hover();
  look(0, "icon");
  look(400, "icon");
  closeTrayPanel();
  // That press took the focus from the open panel a moment ago: it was meant to close it.
  toggleTrayPanel(icon, DISPLAYS);
  expect(trayPanel()).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 320));
  toggleTrayPanel(icon, DISPLAYS);
  expect(trayPanel()?.interactive).toBe(true);
  expect(look(5000, { x: 5, y: 5 })).toBe(true);
  toggleTrayPanel(icon, DISPLAYS);
  expect(trayPanel()).toBeNull();
});

test("the panel stays on its display, above the taskbar or below it", () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  expect(trayPanelBounds({ x: 1900, y: 1048, width: 20, height: 20 }, area)).toEqual({ x: 1580, y: 508, width: 340, height: 532 });
  expect(trayPanelBounds({ x: 100, y: 0, width: 24, height: 24 }, { x: 0, y: 28, width: 1920, height: 1052 }).y).toBe(32);
  expect(trayPanelBounds({ x: 0, y: 300, width: 24, height: 24 }, { x: 0, y: 0, width: 300, height: 320 })).toEqual({
    x: 0,
    y: 0,
    width: 300,
    height: 320,
  });
});

test("readings from the native side", () => {
  const reading = { over: true, pressed: false, icon: ICON, pointer: { ...ICON, width: 0, height: 0 } };
  expect(parseTrayReading(JSON.stringify(reading))).toEqual(reading);
  expect(parseTrayReading(null)).toBeNull();
  expect(parseTrayReading('{"over":true}')).toBeNull();
});

test("usage by day: gaps count as nothing and older days are left out", () => {
  const row = (day: string, tokens: number) => ({ day, engine: "codex", model: "m", input_tokens: tokens, cache_read_tokens: 1 });
  const usage = summarizeTrayUsage(
    [row("2026-12-22", 10), row("2026-12-22", 5), row("2026-12-20", 100), row("2026-12-01", 999)],
    7,
    new Date(2026, 11, 22, 9),
  );
  expect(usage.trend).toEqual([0, 0, 0, 0, 101, 0, 17]);
  expect([usage.today, usage.total]).toEqual([17, 118]);
});

test("stored settings: unknown sources are dropped, missing ones added", () => {
  expect(parseTrayOptions(null)).toEqual({ order: ["mine", "claude", "codex"], hidden: [], privateTitles: false, lowWarning: true, days: 30 });
  expect(parseTrayOptions('{"order":["codex","pi","codex"],"hidden":["claude"],"days":7,"lowWarning":false}')).toEqual({
    order: ["codex", "mine", "claude"],
    hidden: ["claude"],
    privateTitles: false,
    lowWarning: false,
    days: 7,
  });
  expect(parseTrayOptions("not json").days).toBe(30);
});

test("allowance levels change where upstream's do", () => {
  expect([70, 71, 89, 90].map(quotaSeverity)).toEqual(["normal", "warn", "warn", "crit"]);
  expect(effectiveQuotaSeverity(10, "limit_exceeded")).toBe("crit");
  expect(effectiveQuotaSeverity(10, "something new")).toBe("warn");
  expect(effectiveQuotaSeverity(95, "normal")).toBe("crit");
});
