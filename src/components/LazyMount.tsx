/**
 * Minimal reactive dynamic-import wrapper for `nsh build --split` code splitting.
 * Caches the resolved component in a module-scoped signal so subsequent mounts are synchronous.
 */
import { signal, type JSX } from "nsh";
import { reportSilentError } from "../state/diagnosticsStore";

export function createLazyComponent<P extends object>(
  label: string,
  loader: () => Promise<(props: P) => JSX.Element>,
): (props: P) => JSX.Element | null {
  const loaded = signal<{ render: (props: P) => JSX.Element } | null>(null);
  let inflight: Promise<void> | null = null;

  const ensureLoaded = () => {
    if (loaded() || inflight) return;
    inflight = loader()
      .then((render) => {
        loaded.set({ render });
      })
      .catch((err) => {
        inflight = null;
        reportSilentError(`lazy.${label}`, err);
      });
  };

  return function LazyComponent(props: P): JSX.Element {
    ensureLoaded();
    return (
      <If when={loaded()}>
        {(entry) => entry().render(props)}
      </If>
    );
  };
}
