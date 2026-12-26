/**
 * [INPUT]:  `extraBuiltinThemes.ts`.
 * [OUTPUT]: Side-effect registration of all 11 built-in themes for unit tests and Settings Appearance.
 * [POS]:    `src/theme/` (not imported by eager startup).
 */
import { EXTRA_BUILTIN_THEMES } from "./extraBuiltinThemes";
import { registerExtraBuiltinThemes } from "./themeFamilies";

registerExtraBuiltinThemes(EXTRA_BUILTIN_THEMES);
