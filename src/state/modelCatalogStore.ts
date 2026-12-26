/**
 * [INPUT]:  The models each engine offers on the server.
 * [OUTPUT]: `loadModelCatalog` reads them again, `ensureModelCatalog` waits for the first time; `modelCatalogState` says whether that runs or failed.
 *           Until they are here an account has no models at all (`forgetExampleModels`): nobody may choose or send the name of an example.
 * [POS]:    `src/state/`. Upstream: `hooks/useAwbRemoteCatalog.ts`.
 */
import { signal } from "nsh";
import { fetchAgentCapabilities } from "../transport/nodeClient";
import { reconcileSessionModel } from "../protocol/sessionModelStale";
import type { AgentCapabilitiesSummary, AgentEngine, SoloSessionItem } from "../transport/types";
import { capabilitiesByEngine, connectionMode, credentials, refreshCurrentCredentials, registerAccountResetHook, sessions } from "./app/coreSignals";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import { messageOf } from "../utils/errors";

export interface ModelCatalogState {
  loading: boolean;
  error: string | null;
}

const idle: ModelCatalogState = { loading: false, error: null };

export const modelCatalogState = signal<Record<AgentEngine, ModelCatalogState>>({ "claude-code": idle, codex: idle });

/** Engines whose models came from this account's server. */
const known = new Set<AgentEngine>();
const running = new Map<AgentEngine, Promise<void>>();

registerAccountResetHook(() => {
  known.clear();
  running.clear();
  modelCatalogState.set({ "claude-code": idle, codex: idle });
});

/** Signing in: the models of the demo are not this server's. */
export function forgetExampleModels(): void {
  const all = { ...capabilitiesByEngine() };
  for (const engine of ["claude-code", "codex"] as const) {
    if (known.has(engine)) continue;
    all[engine] = { ...all[engine], availableModels: [], defaultModel: "", effortLevels: [], authMode: undefined, catalogSource: null, agentVersion: null, claudeBin: null };
  }
  capabilitiesByEngine.set(all);
}

/** The model a task runs with: its own, or the server's first choice for a task made before the models were here. */
export const modelOfSession = (session: Pick<SoloSessionItem, "engine" | "model">): string =>
  session.model || capabilitiesByEngine()[session.engine]?.defaultModel || "";

export function setModelCatalog(engine: AgentEngine, capabilities: AgentCapabilitiesSummary): void {
  // An empty answer is asked for again.
  if (capabilities.availableModels.length > 0) known.add(engine);
  capabilitiesByEngine.set({ ...capabilitiesByEngine(), [engine]: capabilities });
  // A task made before has none yet; an untouched one may have a model that is gone.
  const ids = capabilities.availableModels.map((model) => model.id);
  const wrong = (session: SoloSessionItem) => session.engine === engine && (!session.model || (session.ephemeralDraft && reconcileSessionModel(session.model, ids) !== null));
  if (sessions().some(wrong)) sessions.update((list) => list.map((session) => (wrong(session) ? { ...session, model: capabilities.defaultModel } : session)));
}

/** The models to choose from; none while they are not known. */
export const serverModelIds = (engine: AgentEngine): string[] => (known.has(engine) ? (capabilitiesByEngine()[engine]?.availableModels ?? []).map((model) => model.id) : []);

/** Tokens each of them holds, where the server says so. */
export const serverModelWindows = (engine: AgentEngine): Record<string, number> =>
  Object.fromEntries((known.has(engine) ? (capabilitiesByEngine()[engine]?.availableModels ?? []) : []).flatMap(({ id, contextWindow }) => (contextWindow ? [[id, contextWindow]] : [])));

/** Waits for the server's models unless they are here already: with an example's name the server refuses the message. */
export async function ensureModelCatalog(engine: AgentEngine): Promise<void> {
  if (connectionMode() !== "real" || known.has(engine)) return;
  const load = running.get(engine) ?? loadModelCatalog(engine).finally(() => running.delete(engine));
  running.set(engine, load);
  await load;
}

/** The start may be too early for an engine; what failed there is tried again a few times. */
export async function retryModelCatalog(engine: AgentEngine): Promise<void> {
  const epoch = getAuthEpoch();
  for (const wait of [2_000, 10_000, 30_000]) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (!isAuthEpochCurrent(epoch) || known.has(engine)) return;
    await ensureModelCatalog(engine);
  }
}

export async function loadModelCatalog(engine: AgentEngine): Promise<void> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) return;
  const epoch = getAuthEpoch();
  const show = (state: ModelCatalogState): void => {
    if (isAuthEpochCurrent(epoch)) modelCatalogState.set({ ...modelCatalogState(), [engine]: state });
  };
  show({ loading: true, error: null });
  try {
    const capabilities = await fetchAgentCapabilities(creds, engine, refreshCurrentCredentials);
    if (isAuthEpochCurrent(epoch)) setModelCatalog(engine, capabilities);
    show({ loading: false, error: capabilities.error ?? null });
  } catch (err) {
    reportSilentError("modelCatalog", err);
    show({ loading: false, error: messageOf(err) });
  }
}
