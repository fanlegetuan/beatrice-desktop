/**
 * [INPUT]:  The windows that show Solo on their own (a task opened in one), and which window something is drawn in or asked for in.
 * [OUTPUT]: `windowSignal`, `windowComputed`, `perWindow`: state every such window has of its own: its open task, what its side bars
 *           show, the files and changes of its folder. `mainSignal`: what only the main window has. All are read and written like
 *           any signal. `inWindow`: does something for a window that is not the one in front.
 *           `paneSignal`, `perPane`: what belongs to the task that is open. In a window that shows several beside each other each pane
 *           has its own, and the window has that of the pane in use (`choosePane`).
 * [POS]:    `src/state/`, a leaf. Upstream runs its layout once per window; here one layout is drawn several times over this state.
 *
 * Which window is meant: the one that what runs is drawn in (`StateWindow`), so for whatever a component shows or computes; else the
 * one `inWindow` names; else, in what the user set off, the one in front. By the time an `await` ends another may be in front:
 * `await stay(…)`, or `thisWindow`, keeps the one it began in. Work nobody asked for in a window names the main one (`inMain`).
 */
import { batch, computed, context, signal, untracked, type Accessor, type Signal } from "nsh";
import { Window } from "nsh/desktop";
import { MAIN_WINDOW, frontWindow } from "./frontWindow";

/** Around everything a window shows: its id, the main window's for those without a state of their own. */
export const StateWindow = context<string>("");

const others = signal<readonly string[]>([]);
const otherSet = new Set<string>();
/** Closed lately: work that was under way for one still ends in it, not in the main window. */
const gone: string[] = [];
const goneSet = new Set<string>();
const KEPT = 4;
/** Of each pane the window it is in; kept briefly when closed for in-flight work, then evicted. */
const windowOfPane = new Map<string, string>();
const closedPanes: string[] = [];
const closedPaneSet = new Set<string>();
const KEPT_CLOSED_PANES = 16;
const panes = signal<readonly string[]>([]);
const paneSet = new Set<string>();
/** The pane in use of each window that has some. */
const inUse = signal<ReadonlyMap<string, string>>(new Map());
/** Set while `inWindow` runs, or what goes on after `stay`. */
let named = "";

export function stateWindow(): string {
  const id = StateWindow() || named || frontWindow();
  if (windowOfPane.has(id)) {
    panes();
    return paneSet.has(id) || closedPaneSet.has(id) ? id : windowOfPane.get(id)!;
  }
  if (id === MAIN_WINDOW) return MAIN_WINDOW;
  others();
  return otherSet.has(id) || goneSet.has(id) ? id : MAIN_WINDOW;
}

/** Of a pane the window it is in. */
export const hostOf = (id: string): string => windowOfPane.get(id) ?? id;
export const inMainWindow = (): boolean => hostOf(stateWindow()) === MAIN_WINDOW;

function inNamed<T>(id: string, run: () => T): T {
  const before = named;
  named = id;
  try {
    return run();
  } finally {
    named = before;
  }
}

/** Runs `run`, up to its first `await`, for window `id`; not from what is drawn in another. */
export const inWindow = <T>(id: string, run: () => T): T => batch(() => inNamed(id, run));

export const inMain = <T>(run: () => T): T => inWindow(MAIN_WINDOW, run);

/** The same for what only the main window shows: it comes to the front. */
export function inMainShown<T>(run: () => T): T {
  Window.get(MAIN_WINDOW)?.focus();
  return inMain(run);
}

/** For work that goes on later: `const here = thisWindow(); await …; here(() => …)`. */
export function thisWindow(): <T>(run: () => T) => T {
  const id = untracked(stateWindow);
  return (run) => inWindow(id, run);
}

/** `await stay(work)`: what follows is about the window it was before, up to the next `await`. */
export function stay<T>(work: Promise<T>): PromiseLike<T> {
  const id = untracked(stateWindow);
  // What waits goes on in a job of its own, right after `go`: between the two others, so nothing else runs under the name.
  const resume = (go: () => void): void => {
    queueMicrotask(() => (named = id));
    go();
    queueMicrotask(() => (named = ""));
  };
  const then = (done: (value: T) => void, fail: (reason: unknown) => void) =>
    work.then(
      (value) => resume(() => done(value)),
      (reason: unknown) => resume(() => fail(reason)),
    );
  return { then } as unknown as PromiseLike<T>;
}

/**
 * For what also happens in a window that is not in front: it scrolls, is laid out, loses the focus, a timer ends.
 * `const own = bindWindow()` while rendering, then `onScroll={own(…)}`.
 */
export function bindWindow(): <A extends unknown[], R>(run: (...args: A) => R) => (...args: A) => R {
  const id = untracked(stateWindow);
  return (run) => (...args) => inWindow(id, () => run(...args));
}

interface Part {
  ofPane: boolean;
  open(id: string): void;
  close(id: string): void;
}

const parts: Part[] = [];

function parted<T>(make: (id: string) => T, ofPane: boolean): (id?: string) => T {
  const main = make(MAIN_WINDOW);
  const own = new Map<string, T>();
  parts.push({ ofPane, open: (id) => own.set(id, make(id)), close: (id) => own.delete(id) });
  return (id = stateWindow()) => {
    if (ofPane && windowOfPane.has(id) && own.has(id)) return own.get(id)!;
    const window = hostOf(id);
    const pane = ofPane ? inUse().get(window) : undefined;
    return own.get(pane ?? window) ?? main;
  };
}

/** One value per window; without an id, that of the window it is asked for in. */
export const perWindow = <T>(make: (id: string) => T): ((id?: string) => T) => parted(make, false);
/** The same for what each pane of a window has of its own. */
export const perPane = <T>(make: (id: string) => T): ((id?: string) => T) => parted(make, true);

export interface WindowSignal<T> extends Signal<T> {
  /** That of a certain window. */
  of(id: string): Signal<T>;
}

const signalOf = <T>(at: (id?: string) => Signal<T>): WindowSignal<T> =>
  Object.assign(() => at()(), { set: (value: T) => at().set(value), update: (change: (value: T) => T) => at().update(change), of: at });

/** `elsewhere`: what it is at first in a window beside the main one. */
export const windowSignal = <T>(initial: T, elsewhere: T = initial): WindowSignal<T> => signalOf(perWindow((id) => signal<T>(id === MAIN_WINDOW ? initial : elsewhere)));
export const paneSignal = <T>(initial: T): WindowSignal<T> => signalOf(perPane(() => signal<T>(initial)));

export function windowComputed<T>(derive: () => T): Accessor<T> {
  const at = perPane((id) => computed(() => inNamed(id, derive)) as Accessor<T>);
  return () => at()();
}

/**
 * What only the main window has: the team pages, quick chat. In the others it reads as `elsewhere`; anything else asked for there
 * is set in the main window, which comes to the front.
 */
export function mainSignal<T>(initial: T, elsewhere: T): Signal<T> {
  const value = signal(initial);
  const set = (next: T): void => {
    if (untracked(inMainWindow)) return value.set(next);
    if (next === elsewhere) return;
    value.set(next);
    Window.get(MAIN_WINDOW)?.focus();
  };
  return Object.assign(() => (inMainWindow() ? value() : elsewhere), { set, update: (change: (value: T) => T) => set(change(untracked(value))) });
}

/** Called before the window is drawn, not while something renders: what is made here belongs to no component. Ids are not used twice. */
export function openStateWindow(id: string): void {
  if (otherSet.has(id)) return;
  otherSet.add(id);
  for (const part of parts) part.open(id);
  others.update((all) => [...all, id]);
}

export function closeStateWindow(id: string): void {
  if (!otherSet.has(id)) return;
  otherSet.delete(id);
  for (const pane of untracked(() => panesOf(id))) closePane(pane);
  gone.push(id);
  goneSet.add(id);
  others.update((all) => all.filter((other) => other !== id));
  if (gone.length <= KEPT) return;
  const [forgotten] = gone.splice(0, 1);
  if (forgotten) {
    goneSet.delete(forgotten);
    for (const part of parts) part.close(forgotten);
  }
}

export const panesOf = (window: string): readonly string[] => panes().filter((pane) => windowOfPane.get(pane) === window);
export const paneInUse = (window: string): string | null => inUse().get(window) ?? null;
/** Every pane of every window. */
export const allPanes = (): readonly string[] => panes();

/** As with windows: not while something renders, and an id is not used twice. */
export function openPane(window: string, id: string): void {
  if (windowOfPane.has(id)) return;
  windowOfPane.set(id, window);
  for (const part of parts) if (part.ofPane) part.open(id);
  paneSet.add(id);
  panes.update((all) => [...all, id]);
}

export function closePane(id: string): void {
  if (!paneSet.has(id)) return;
  const window = hostOf(id);
  paneSet.delete(id);
  if (untracked(() => paneInUse(window)) === id) choosePane(window, null);
  closedPanes.push(id);
  closedPaneSet.add(id);
  panes.update((all) => all.filter((other) => other !== id));
  while (closedPanes.length > KEPT_CLOSED_PANES) {
    const oldest = closedPanes.shift();
    if (oldest && !paneSet.has(oldest)) {
      closedPaneSet.delete(oldest);
      windowOfPane.delete(oldest);
      for (const part of parts) if (part.ofPane) part.close(oldest);
    }
  }
}

/** From now on the window means the task of this pane; `null`: a task of its own again. */
export function choosePane(window: string, pane: string | null): void {
  inUse.update((all) => {
    const next = new Map(all);
    if (pane) next.set(window, pane);
    else next.delete(window);
    return next;
  });
}

/** Every window with a state, the main one first. */
export const stateWindows = (): readonly string[] => [MAIN_WINDOW, ...others()];

/** Does the same for each window. */
export function inEveryWindow(run: () => void): void {
  for (const id of untracked(stateWindows)) inWindow(id, run);
}
