/**
 * [INPUT]:  A refresh that may be asked for again while it still runs.
 * [OUTPUT]: `oneAtATime`: runs it, and once more afterwards if it was asked for meanwhile. Starting anew each time
 *           would throw every unfinished answer away: where events come faster than answers, nothing ever arrives.
 * [POS]:    `src/state/`, a leaf for the live refresh of the space's lists.
 */
export function oneAtATime(failed: (err: unknown) => void, patienceMs = 30_000): (work: () => Promise<void>) => void {
  let running = false;
  let next: (() => Promise<void>) | null = null;
  // One that never answers must not hold up the others for good.
  const patiently = (work: () => Promise<void>): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enough = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, patienceMs);
    });
    return Promise.race([work().catch(failed), enough]).finally(() => clearTimeout(timer));
  };
  return (work) => {
    next = work;
    if (running) return;
    running = true;
    void (async () => {
      while (next) {
        const now: () => Promise<void> = next;
        next = null;
        await patiently(now);
      }
      running = false;
    })();
  };
}
