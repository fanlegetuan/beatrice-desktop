/**
 * [INPUT]:  Global Escape / top-layer dismissal handlers registered by `src/app/shortcuts.ts`.
 * [OUTPUT]: `closeTopLayer()` and `handleGlobalEscape()` callable from components/features without importing `src/app/`.
 * [POS]:    `src/state/`, decoupling `SecondWindow`, `ComposerRichInput`, and `SettingsView` from `src/app/shortcuts.ts`.
 */
export interface EscapeActionHandlers {
  closeTopLayer: () => string | null;
  handleGlobalEscape: () => string | null;
}

let handlers: EscapeActionHandlers | null = null;

export function registerEscapeActionHandlers(next: EscapeActionHandlers): void {
  handlers = next;
}

export function closeTopLayer(): string | null {
  return handlers ? handlers.closeTopLayer() : null;
}

export function handleGlobalEscape(): string | null {
  return handlers ? handlers.handleGlobalEscape() : null;
}
