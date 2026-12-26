/**
 * [INPUT]:  Whether a window has the focus (`noteWindowFocus`, from its `onFocusChange`) and the setting for the first click.
 * [OUTPUT]: `ActivationShield`: over what a window without the focus shows. The click that brings it to the front ends here and does nothing
 *           else. Files dragged in and the wheel are not meant by the setting: it gets out of their way.
 * [POS]:    `src/components/layout/`, the last child of each window. Upstream: `lib/swallowActivationClick.ts`, which leaves out the
 *           events of that click; here nothing can take an event from what is pressed, so something else is pressed.
 */
import { View, effect, linkedSignal, signal, untracked, type JSX } from "nsh";
import { swallowActivationClick } from "../../state/settingsGeneralModel";
import { HostWindow } from "../../state/frontWindow";
import { TITLE_BAR_HEIGHT } from "./chromeLayoutModel";

/** The press comes right after the focus; a window brought to the front otherwise can be used after this. */
const PRESS_MS = 300;

const away = signal<ReadonlySet<string>>(new Set());

export function noteWindowFocus(window: string, focused: boolean): void {
  if (untracked(away).has(window) !== focused) return;
  const next = new Set(untracked(away));
  if (focused) next.delete(window);
  else next.add(window);
  away.set(next);
}

export function ActivationShield(): JSX.Element {
  const window = HostWindow();
  let prevUp = false;
  const up = linkedSignal<boolean>(() => {
    const enabled = swallowActivationClick();
    const isAway = away().has(window);
    const next = !enabled ? false : isAway ? true : prevUp;
    prevUp = next;
    return next;
  });
  const down = (): void => {
    prevUp = false;
    up.set(false);
  };
  effect(() => {
    if (!swallowActivationClick() || away().has(window) || !untracked(up)) return;
    const timer = setTimeout(down, PRESS_MS);
    return () => clearTimeout(timer);
  });
  return (
    <If when={up()}>
      <View testID="activation-shield" onPress={down} onWheel={down} onFileDragEnter={down} style={{ position: "absolute", left: 0, right: 0, top: TITLE_BAR_HEIGHT, bottom: 0 }} />
    </If>
  );
}
