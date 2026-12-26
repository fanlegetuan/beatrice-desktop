/**
 * Leaf module holding SettingsView focus-boundary and trigger-focus restore hooks.
 * Decoupled from `SettingsView.tsx` so `AppShell`, `shortcuts`, and `SidebarFooter` do not
 * pull the entire Settings UI tree into the initial startup bundle (`nsh build --split`).
 */
import { perWindow } from "../windowState";

const boundary = perWindow(() => ({ focus: null as (() => void) | null }));
let pendingSettingsTriggerFocus: (() => void) | null = null;

export function setSettingsBoundaryFocus(fn: (() => void) | null): void {
  boundary().focus = fn;
}

export function clearSettingsBoundaryFocus(fn: () => void): void {
  if (boundary().focus === fn) boundary().focus = null;
}

export function registerSettingsTriggerFocus(restoreFn: () => void): void {
  pendingSettingsTriggerFocus = restoreFn;
}

export function restoreSettingsTriggerFocus(): void {
  const fn = pendingSettingsTriggerFocus;
  pendingSettingsTriggerFocus = null;
  if (!fn) return;
  setTimeout(() => {
    try {
      fn();
    } catch {
      // Ignore if trigger unmounted
    }
  }, 0);
}

export function focusActiveSettingsBoundary(): void {
  boundary().focus?.();
}
