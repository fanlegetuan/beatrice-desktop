import { expect, test } from "nsh/test";
import { enterDemoMode } from "../state/app/demoMode";
import { connectionMode, credentials, nodeConnectionState, retryNodeConnection } from "../state/appStore";
import { forgetReachability, isUnreachableError, serverFetch } from "../transport/reachability";
import { DEMO_CREDENTIALS } from "../transport/mockScenario";

const NODE = "https://node.test";
const SERVER = "https://cp.test";
const refused = () => new TypeError("Network request failed: io: 由于目标计算机积极拒绝，无法连接。 (os error 10061)");

/** `down`: the places no way leads to; `broken`: those that answer with an error. */
async function withServers(run: (net: { down: Set<string>; broken: Set<string>; cut: boolean }) => Promise<void>): Promise<void> {
  const before = globalThis.fetch;
  const net = { down: new Set<string>(), broken: new Set<string>(), cut: false };
  enterDemoMode();
  forgetReachability();
  connectionMode.set("real");
  credentials.set({ ...DEMO_CREDENTIALS, nodeUrl: NODE, controlPlaneUrl: SERVER });
  nodeConnectionState.set("connected");
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    const place = url.startsWith(NODE) ? NODE : SERVER;
    if (net.down.has(place)) throw refused();
    if (net.cut) throw new TypeError("Network request failed: io: 远程主机强迫关闭了一个现有的连接。 (os error 10054)");
    return new Response(JSON.stringify({ result: {} }), { status: net.broken.has(place) ? 503 : 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await run(net);
  } finally {
    globalThis.fetch = before;
    forgetReachability();
    enterDemoMode();
  }
}

const ask = (url: string) => serverFetch(url).catch(() => undefined);

test("only an error that says there is no way counts, in whatever language the system speaks", () => {
  for (const text of ["(os error 10061)", "io: No route to host (os error 113)", "host not found", "timeout: connect", "connect ECONNREFUSED 10.0.0.1"]) {
    expect(isUnreachableError(new TypeError(`Network request failed: ${text}`))).toBe(true);
  }
  for (const text of ["io: (os error 10054)", "io: Connection reset by peer (os error 104)", "timeout: receive response", "protocol: http parse fail"]) {
    expect(isUnreachableError(new TypeError(`Network request failed: ${text}`))).toBe(false);
  }
});

test("the client goes offline when a request finds no way, and back online with the next answer", async () => {
  await withServers(async (net) => {
    net.cut = true;
    await ask(`${NODE}/rpc`);
    expect(nodeConnectionState()).toBe("connected");
    net.cut = false;
    net.broken.add(NODE);
    await ask(`${NODE}/rpc`);
    expect(nodeConnectionState()).toBe("connected");

    net.down.add(NODE);
    await ask(`${NODE}/rpc`);
    expect(nodeConnectionState()).toBe("offline");
    // The other machine says nothing of this one.
    await ask(`${SERVER}/team/v1/spaces`);
    expect(nodeConnectionState()).toBe("offline");
    net.down.clear();
    await ask(`${NODE}/rpc`);
    expect(nodeConnectionState()).toBe("connected");
  });
});

test("trying again asks whoever was out of reach", async () => {
  await withServers(async (net) => {
    net.down.add(SERVER);
    await ask(`${SERVER}/team/v1/spaces`);
    expect(nodeConnectionState()).toBe("offline");
    await retryNodeConnection();
    expect(nodeConnectionState()).toBe("offline");
    net.down.clear();
    await retryNodeConnection();
    expect(nodeConnectionState()).toBe("connected");
  });
});
