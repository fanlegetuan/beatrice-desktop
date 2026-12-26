/**
 * Leaf revision signal shared by Team stores to trigger wakeup list refreshes without circular imports.
 */
import { signal } from "nsh";

export const wakeupsRefreshRev = signal(0);

export function bumpWakeupsRefreshRev(): void {
  wakeupsRefreshRev.set(wakeupsRefreshRev() + 1);
}
