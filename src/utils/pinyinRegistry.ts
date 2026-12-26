/**
 * [INPUT]:  None (leaf registry in `src/utils/`).
 * [OUTPUT]: `PinyinTableData`, `getPinyinTable`, `getPinyinRevision`, `registerPinyinTable`
 *           so deferred `pinyinTable.ts` depends on an eager leaf and self-registers without
 *           bundler runtime helpers hoisting into the 58 KB table chunk.
 * [POS]:    `src/utils/pinyinRegistry.ts` (eager leaf).
 */
import { signal } from "nsh";

export interface PinyinTableData {
  readonly OTHERS: string;
  readonly READINGS: string;
  readonly SYLLABLES: readonly string[];
}

let table: PinyinTableData | null = null;
const pinyinRevision = signal(0);

export function getPinyinTable(): PinyinTableData | null {
  return table;
}

export function getPinyinRevision(): number {
  return pinyinRevision();
}

export function registerPinyinTable(data: PinyinTableData): void {
  if (table === data) return;
  table = data;
  pinyinRevision.set(pinyinRevision() + 1);
}
