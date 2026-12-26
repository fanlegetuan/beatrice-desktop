import { expect, test } from "nsh/test";
import { buildSoloRuntimeLaunchConfig } from "../agent/agentManager";
import { openCallbackBridge } from "../agent/desktop/callbackBridge";
import { newDesktopSessionId, openDesktopSession } from "../agent/desktop/desktopSession";
import { serverPathOf } from "../agent/desktop/hostTools";
import { done, type ToolServer } from "../agent/desktop/toolServer";
import type { connectNodeSocketWithRefresh } from "../agent/types";
import type { CustomMcpServerConfig } from "../state/settingsP1Store";
import type { AwbSessionCredentials } from "../transport/types";

const PROXY = "/opt/awb/cc-mgr/beatrice-mcp-proxy.cjs";
const tools: ToolServer = {
  tools: [{ name: "say", description: "", inputSchema: { type: "object", properties: { word: { type: "string" } }, required: ["word"] } }],
  call: async (name, input) => done({ name, word: input.word }),
};
const session = () => openDesktopSession({ id: newDesktopSessionId("s1"), serverSessionId: "s1", servers: new Map([["given", tools]]), programs: new Map() });

test("an agent reaches only the tools its conversation was given", async () => {
  const desktop = session();
  const ask = (params: Record<string, unknown>) => desktop.answer("mcpProxy/call", { sessionId: "s1", server: "given", ...params }) as Promise<Record<string, unknown>>;
  expect(desktop.answer("approval/request", {})).toBe(undefined);
  expect((await ask({ op: "listTools" })).ok).toBe(true);
  const said = await ask({ op: "callTool", params: { name: "say", arguments: { word: "hi" } } });
  expect(JSON.stringify(said)).toContain("hi");
  expect(JSON.stringify(await ask({ op: "callTool", params: { name: "say" } }))).toContain("INVALID_ARGS");
  expect((await ask({ op: "callTool", params: { name: "other", arguments: {} } })).errorCode).toBe("CALL_FAILED");
  expect((await ask({ op: "listTools", server: "beatrice_host" })).errorCode).toBe("CAPABILITY_DISABLED");
  expect((await ask({ op: "listTools", sessionId: "s2" })).errorCode).toBe("HOST_NOT_READY");
  const stream = (await desktop.answer("mcpStream/call", { sessionId: "s1", server: "rm", op: "push", line: "{}" })) as Record<string, unknown>;
  expect(stream.errorCode).toBe("HOST_NOT_READY");
  desktop.close();
  expect((await ask({ op: "listTools" })).errorCode).toBe("HOST_NOT_READY");
  expect(newDesktopSessionId("s1") === newDesktopSessionId("s1")).toBe(false);
});

test("commands of this computer never run on the server", () => {
  const local: CustomMcpServerConfig = { id: "custom_db", name: "db", enabled: true, transport: "stdio", command: "npx", args: ["-y", "db"], env: { PASSWORD: "p" } } as CustomMcpServerConfig;
  const input = { serverSessionId: "s1", workspaceRootUri: "awb://w", customMcpServers: [local], prefs: { builtinTools: { ssh: false, docs: false, hostExec: true, collab: false, browser: false, computer: false, soloTeamTools: false } } };
  const without = buildSoloRuntimeLaunchConfig(input);
  for (const name of ["custom_db", "beatrice_host"]) {
    expect(without.claudeMcpServers[name]).toEqual({ type: "stdio", command: "node", args: [PROXY, "--server", name] });
    expect(without.codexConfigOverrides[`mcp_servers.${name}.command`]).toBe(undefined);
  }
  const withBridge = buildSoloRuntimeLaunchConfig({ ...input, callbackEnv: { CC_MGR_SOCK: "/x", CC_MGR_SESSION_ID: "s1" } });
  expect(withBridge.codexConfigOverrides["mcp_servers.custom_db.env"]).toEqual({ CC_MGR_SOCK: "/x", CC_MGR_SESSION_ID: "s1" });
  expect(withBridge.codexConfigOverrides["mcp_servers.beatrice_host.args"]).toEqual([PROXY, "--server", "beatrice_host"]);
  expect(JSON.stringify(withBridge)).not.toContain("PASSWORD");
  const off = buildSoloRuntimeLaunchConfig({ ...input, customMcpServers: [], prefs: { builtinTools: { ...input.prefs.builtinTools, hostExec: false } } });
  expect(off.claudeMcpServers.beatrice_host).toBe(undefined);
});

test("paths of the server are read against the working directory", () => {
  expect(serverPathOf("a/b.txt", "/ws/")).toBe("/ws/a/b.txt");
  expect(serverPathOf("./a", "/ws")).toBe("/ws/a");
  expect(serverPathOf(" /etc/x ", "/ws")).toBe("/etc/x");
  expect(serverPathOf("a\\b", "/ws")).toBe("/ws/a/b");
});

test("the connection for Codex takes over the questions and comes back", async () => {
  let live: Array<{ text: (frame: unknown) => void; drop: () => void; closed: boolean }> = [];
  const seen: Array<Record<string, unknown>> = [];
  const connectSocket = (async (opts: { path: string; onText: (text: string) => void; onClose: (code: number, reason: string) => void }) => {
    const own = { text: (frame: unknown) => opts.onText(`${JSON.stringify(frame)}\n`), drop: () => opts.onClose(1006, ""), closed: false };
    live.push(own);
    return {
      sendText: async (text: string) => {
        const frame = JSON.parse(text) as { type: string; id: number; method?: string };
        seen.push(frame as unknown as Record<string, unknown>);
        if (frame.type === "request") own.text({ type: "response", id: frame.id, result: frame.method === "callback/attach" ? { env: { CC_MGR_SOCK: "/x" } } : {} });
      },
      close: async () => {
        own.closed = true;
      },
    };
  }) as unknown as typeof connectNodeSocketWithRefresh;
  const creds = {} as AwbSessionCredentials;
  const bridge = await openCallbackBridge({ creds, serverSessionId: "s1", desktop: session(), connectSocket, retryMs: 5 });
  expect(bridge.env).toEqual({ CC_MGR_SOCK: "/x" });
  live[0]!.text({ type: "request", id: "q1", method: "mcpProxy/call", params: { sessionId: "s1", server: "given", op: "listTools" } });
  live[0]!.text({ type: "request", id: "q2", method: "something/else", params: {} });
  live[0]!.drop();
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(live.length).toBe(2);
  expect(JSON.stringify(seen.find((frame) => frame.id === "q1"))).toContain("say");
  expect(JSON.stringify(seen.find((frame) => frame.id === "q2"))).toContain("UNKNOWN_METHOD");
  bridge.close();
  expect(live[1]!.closed).toBe(true);
  live[1]!.drop();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(live.length).toBe(2);
  live = [];
});
