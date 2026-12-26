/**
 * [INPUT]:  Where the tray icon and the pointer are (`beatrice-native` `TrayPointer`, Windows), or a press of the
 *           icon (macOS).
 * [OUTPUT]: `trayPanel`: whether the usage panel shows, and where. Resting on the icon opens it, leaving both
 *           closes it.
 * [POS]:    `src/app/`. Upstream: `main/windowsTrayPanel.ts`. The window is `components/layout/TrayPanelWindow.tsx`.
 */
import { signal } from "nsh";
import type { Display } from "nsh/desktop";
import { reportSilentError } from "./diagnosticsStore";

export const TRAY_PANEL_SIZE = { width: 340, height: 532 };
const GAP = 8;
const HOVER_DELAY_MS = 350;
/** Time for the pointer to travel across the gap between the icon and the panel. */
const LEAVE_GRACE_MS = 350;
const OPEN_CHECK_MS = 75;
const IDLE_CHECK_MS = 150;
const PRESS_AFTER_BLUR_MS = 300;

export interface TrayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the native side reports: places in points from the top left corner of their display. */
interface TrayPlace extends TrayRect {
  display: number;
}
export interface TrayReading {
  over: boolean;
  pressed: boolean;
  icon: TrayPlace;
  pointer: TrayPlace;
}

/** `interactive`: opened by a press, so it takes the focus and stays until it loses it. */
export const trayPanel = signal<{ bounds: TrayRect; interactive: boolean } | null>(null);

export function parseTrayReading(raw: string | null): TrayReading | null {
  if (!raw) return null;
  const reading = JSON.parse(raw) as TrayReading;
  const valid = [reading.icon, reading.pointer].every((place) =>
    [place?.display, place?.x, place?.y, place?.width, place?.height].every(Number.isFinite),
  );
  return valid ? reading : null;
}

/** `place` in screen coordinates; `null` when its display is not known (yet). */
function onScreen(place: TrayPlace, displays: readonly Display[]): TrayRect | null {
  const display = displays[place.display];
  if (!display) return null;
  const { origin } = display.bounds;
  return { x: origin.x + place.x, y: origin.y + place.y, width: place.width, height: place.height };
}

function contains(rect: TrayRect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

/** Above the icon, or below it where the taskbar is at the top; always within the display. */
export function trayPanelBounds(anchor: TrayRect, area: TrayRect): TrayRect {
  const width = Math.min(TRAY_PANEL_SIZE.width, area.width);
  const height = Math.min(TRAY_PANEL_SIZE.height, area.height);
  const above = anchor.y - height - GAP;
  const below = anchor.y + anchor.height + GAP;
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(area.x + area.width - width, Math.round(anchor.x + anchor.width / 2 - width / 2))),
    y: Math.max(area.y, Math.min(area.y + area.height - height, above >= area.y ? above : below)),
  };
}

/** The part of the display under `anchor` that windows use. */
function areaAt(anchor: TrayRect, displays: readonly Display[]): TrayRect | null {
  const rectOf = ({ origin, size }: Display["bounds"]): TrayRect => ({ ...origin, ...size });
  const [x, y] = [anchor.x + anchor.width / 2, anchor.y + anchor.height / 2];
  const display =
    displays.find((d) => contains(rectOf(d.bounds), x, y)) ?? displays.find((d) => d.primary) ?? displays[0];
  return display ? rectOf(display.visibleBounds) : null;
}

export function openTrayPanel(anchor: TrayRect, displays: readonly Display[], interactive: boolean): void {
  const area = areaAt(anchor, displays);
  if (area) trayPanel.set({ bounds: trayPanelBounds(anchor, area), interactive });
}

let closedAt = 0;

export function closeTrayPanel(): void {
  if (!trayPanel()) return;
  trayPanel.set(null);
  closedAt = Date.now();
}

/** The icon was pressed (macOS). The press takes the focus first, which already closed an open panel. */
export function toggleTrayPanel(anchor: TrayRect, displays: readonly Display[]): void {
  if (trayPanel()) closeTrayPanel();
  else if (Date.now() - closedAt > PRESS_AFTER_BLUR_MS) openTrayPanel(anchor, displays, true);
}

export interface TrayHoverSource {
  read(): TrayReading | null;
  displays(): readonly Display[];
  now(): number;
}

/** One look at the pointer per call; returns when to look again. */
export function createTrayHover(source: TrayHoverSource): () => number {
  let overSince: number | null = null;
  let awaySince: number | null = null;
  /** A press on the icon means something else: no panel until the pointer has left. */
  let dismissed = false;

  return () => {
    const reading = source.read();
    const over = reading?.over ?? false;
    if (!over) {
      overSince = null;
      dismissed = false;
    } else if (overSince !== null && reading?.pressed) {
      dismissed = true;
      if (!trayPanel()?.interactive) closeTrayPanel();
    }

    const panel = trayPanel();
    if (panel) {
      if (over) overSince ??= source.now();
      if (panel.interactive) return OPEN_CHECK_MS;
      const pointer = reading && onScreen(reading.pointer, source.displays());
      if (over || (pointer && contains(panel.bounds, pointer.x, pointer.y))) {
        awaySince = null;
      } else {
        awaySince ??= source.now();
        if (source.now() - awaySince >= LEAVE_GRACE_MS) closeTrayPanel();
      }
      return OPEN_CHECK_MS;
    }

    awaySince = null;
    if (!over || !reading) return IDLE_CHECK_MS;
    overSince ??= source.now();
    if (!dismissed && source.now() - overSince >= HOVER_DELAY_MS) {
      const anchor = onScreen(reading.icon, source.displays());
      if (anchor) openTrayPanel(anchor, source.displays(), false);
    }
    return OPEN_CHECK_MS;
  };
}

/** Watches the pointer until the returned function is called. */
export function watchTrayHover(source: TrayHoverSource): () => void {
  const check = createTrayHover(source);
  let timer: ReturnType<typeof setTimeout>;
  const run = (): void => {
    try {
      timer = setTimeout(run, check());
    } catch (err) {
      // Without the native part there is no hovering; the icon itself goes on working.
      reportSilentError("tray.hover", err);
      closeTrayPanel();
    }
  };
  timer = setTimeout(run, IDLE_CHECK_MS);
  return () => {
    clearTimeout(timer);
    closeTrayPanel();
  };
}
