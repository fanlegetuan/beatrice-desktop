/**
 * [INPUT]:  A model and how much the server's catalogue says it holds.
 * [OUTPUT]: `claudeModelWindow`: how Claude Code is told, for it knows only its own models and takes a small window for any other: the
 *           conversation would be compacted long before it has to be. Of an unknown window nothing is said. `bareModelId`: the model again.
 * [POS]:    `src/agent/`, a leaf. Upstream: `main/maker-host/awb-model-window.ts`.
 */
const LONG = "[1m]";
const LONG_TOKENS = 1_000_000;

export const bareModelId = (model: string): string => (model.endsWith(LONG) ? model.slice(0, -LONG.length) : model);

export function claudeModelWindow(model: string, contextWindow: number | undefined): { model: string; env: Record<string, string> } {
  const name = model.trim();
  if (!name || !contextWindow || !Number.isFinite(contextWindow) || contextWindow <= 0) return { model: name, env: {} };
  const bare = bareModelId(name);
  if (contextWindow >= LONG_TOKENS) return { model: `${bare}${LONG}`, env: {} };
  return { model: bare, env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(Math.floor(contextWindow)) } };
}
