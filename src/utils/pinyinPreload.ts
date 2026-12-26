/**
 * [INPUT]:  `pinyinTable.ts` (58 KB CJK reading table, which self-registers into `pinyinRegistry.ts`).
 * [OUTPUT]: Side-effect registration for deferred UI chunks (Team/CommandPalette/Settings) and tests.
 * [POS]:    `src/utils/` (never statically imported by eager startup).
 */
import "./pinyinTable";
