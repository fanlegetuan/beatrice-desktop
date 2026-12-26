/**
 * [INPUT]:  Re-exports the Layer-0 diagnostics utility (`src/utils/diagnostics.ts`).
 * [OUTPUT]: Preserves all `src/state/diagnosticsStore` imports for state/feature/test callers.
 * [POS]:    Compatibility barrel (`src/state/diagnosticsStore.ts`).
 */
export * from "../utils/diagnostics";
