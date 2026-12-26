/**
 * [INPUT]:  Tick interval in ms and a reactive `active` accessor.
 * [OUTPUT]: `useSharedClock(intervalMs, active)` — reference-counted shared clock accessor that
 *           runs at most ONE `setInterval` per interval bucket across all active UI subscribers,
 *           auto-stops when the last subscriber deactivates/unmounts, and performs zero synchronous
 *           signal writes inside `effect()`.
 * [POS]:    `src/utils/` (L6), shared across Solo, Team, and Right Sidebar live elapsed/relative-time views.
 */
import { effect, linkedSignal, signal, type Accessor, type Signal } from "nsh";

interface ClockBucket {
  tick: Signal<number>;
  refs: number;
  timer: ReturnType<typeof setInterval> | null;
}

const buckets = new Map<number, ClockBucket>();

function getBucket(intervalMs: number): ClockBucket {
  const key = Math.max(100, Math.round(intervalMs));
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { tick: signal(0), refs: 0, timer: null };
    buckets.set(key, bucket);
  }
  return bucket;
}

function retainBucket(intervalMs: number, bucket: ClockBucket): () => void {
  bucket.refs += 1;
  if (bucket.refs === 1 && !bucket.timer) {
    const key = Math.max(100, Math.round(intervalMs));
    bucket.timer = setInterval(() => {
      bucket.tick.set(Date.now());
    }, key);
    const maybeUnref = bucket.timer as unknown as { unref?: () => void };
    if (typeof maybeUnref.unref === "function") {
      maybeUnref.unref();
    }
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    bucket.refs = Math.max(0, bucket.refs - 1);
    if (bucket.refs === 0 && bucket.timer) {
      clearInterval(bucket.timer);
      bucket.timer = null;
    }
  };
}

/**
 * Returns a reactive timestamp accessor (`Date.now()`) ticking every `intervalMs` while `active()` is true.
 * Multiple components sharing the same `intervalMs` share a single underlying timer.
 */
export function useSharedClock(
  intervalMs: number,
  active: () => boolean = () => true,
): Accessor<number> {
  const bucket = getBucket(intervalMs);
  const anchor = linkedSignal(() => {
    void active();
    return Date.now();
  });
  effect(() => {
    if (!active()) return;
    return retainBucket(intervalMs, bucket);
  });
  return () => (active() ? Math.max(anchor(), bucket.tick()) : anchor());
}

/** Diagnostic/test helper returning active shared timer bucket count. */
export function activeSharedClockTimerCount(): number {
  let count = 0;
  for (const bucket of buckets.values()) {
    if (bucket.timer) count += 1;
  }
  return count;
}
