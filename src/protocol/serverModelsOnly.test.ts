import { expect, test } from "nsh/test";
import { normalizeSessionControlsForEngine } from "../components/new-chat/composerControlsModel";
import { activeSession, capabilitiesByEngine, connectionMode, createSoloSession, credentials, sessions, setSessionEngine } from "../state/appStore";
import { enterDemoMode } from "../state/app/demoMode";
import { ensureModelCatalog, forgetExampleModels, modelCatalogState, modelOfSession, serverModelIds, setModelCatalog } from "../state/modelCatalogStore";
import { DEMO_CREDENTIALS } from "../transport/mockScenario";
import type { AgentCapabilitiesSummary, AgentEngine } from "../transport/types";

const catalog = (engine: AgentEngine, ids: string[]): AgentCapabilitiesSummary => ({
  engine,
  defaultModel: ids[0] ?? "",
  permissionModes: ["default"],
  hasFastMode: false,
  effortLevels: ["high"],
  availableModels: ids.map((id) => ({ id, label: id, engine })),
});

/** An account that has just signed in: nothing of its server is known. */
function signedIn(): void {
  enterDemoMode();
  connectionMode.set("real");
  credentials.set({ ...DEMO_CREDENTIALS, nodeUrl: "http://127.0.0.1:9", controlPlaneUrl: "http://127.0.0.1:9" });
  forgetExampleModels();
}

test("an account starts without the models of the demo", () => {
  signedIn();
  try {
    for (const engine of ["claude-code", "codex"] as const) {
      expect(capabilitiesByEngine()[engine].availableModels.length).toBe(0);
      expect(capabilitiesByEngine()[engine].defaultModel).toBe("");
      expect(normalizeSessionControlsForEngine({ prevPermissionMode: "default", targetEngine: engine, capabilities: capabilitiesByEngine()[engine] }).model).toBe("");
    }
  } finally {
    enterDemoMode();
  }
  expect(capabilitiesByEngine()["claude-code"].availableModels.length > 0).toBe(true);
});

test("a task made before the models are here gets the server's first choice, also after changing the agent", () => {
  signedIn();
  try {
    createSoloSession();
    expect(activeSession()?.model).toBe("");
    expect(modelOfSession(activeSession()!)).toBe("");
    setModelCatalog("claude-code", catalog("claude-code", ["house-model", "other-model"]));
    expect(activeSession()?.model).toBe("house-model");

    setSessionEngine("codex");
    expect(activeSession()?.model).toBe("");
    setModelCatalog("codex", catalog("codex", ["house-codex"]));
    expect(activeSession()?.model).toBe("house-codex");

    // Restored without one: it is found when the message goes out.
    expect(modelOfSession({ engine: "codex", model: "" })).toBe("house-codex");
    expect(modelOfSession({ engine: "codex", model: "chosen" })).toBe("chosen");
  } finally {
    enterDemoMode();
  }
});

test("a task that has begun keeps its model when the server's list comes", () => {
  signedIn();
  try {
    createSoloSession();
    const id = activeSession()!.id;
    sessions.set(sessions().map((item) => (item.id === id ? { ...item, model: "older-model", ephemeralDraft: false } : item)));
    setModelCatalog("claude-code", catalog("claude-code", ["house-model"]));
    expect(activeSession()?.model).toBe("older-model");
  } finally {
    enterDemoMode();
  }
});

test("a list that could not be read, or was empty, is asked for again", async () => {
  signedIn();
  const before = globalThis.fetch;
  let asked = 0;
  let answer: "fails" | "empty" | "models" = "fails";
  globalThis.fetch = (async () => {
    asked += 1;
    if (answer === "fails") throw new Error("offline");
    const result = answer === "empty" ? { availableModels: [], defaultModel: null } : { availableModels: [{ id: "house-model", label: "House" }], defaultModel: "house-model" };
    return new Response(JSON.stringify({ result }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await ensureModelCatalog("claude-code");
    expect(Boolean(modelCatalogState()["claude-code"].error)).toBe(true);
    answer = "empty";
    await ensureModelCatalog("claude-code");
    expect(capabilitiesByEngine()["claude-code"].defaultModel).toBe("");
    answer = "models";
    await ensureModelCatalog("claude-code");
    expect(serverModelIds("claude-code").join()).toBe("house-model");
    expect(modelCatalogState()["claude-code"].error).toBe(null);
    const sofar = asked;
    await ensureModelCatalog("claude-code");
    expect(asked).toBe(sofar);
  } finally {
    globalThis.fetch = before;
    enterDemoMode();
  }
});
