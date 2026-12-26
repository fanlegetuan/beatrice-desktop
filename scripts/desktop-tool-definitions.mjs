/**
 * Writes `src/desktop-tools/definitions/*.ts`: names, descriptions and argument schemas of the tools of this computer,
 * read from upstream's own MCP servers, which are run with hosts that do nothing.
 *
 * It needs packages this project does not have. In a directory outside of it:
 *   npm install esbuild zod@4 @modelcontextprotocol/sdk entities eventsource-parser undici marked
 *   node scripts/desktop-tool-definitions.mjs --ref ../beatrice/client --modules <that directory>
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const arg = (name) => path.resolve(process.argv[process.argv.indexOf(`--${name}`) + 1]);
const [ref, modules] = [arg("ref"), arg("modules")];
const require = createRequire(path.join(modules, "package.json"));
const { build } = require("esbuild");
const work = fs.mkdtempSync(path.join(modules, "tools-"));

const packages = new Map();
for (const name of fs.readdirSync(path.join(ref, "packages"))) {
  const file = path.join(ref, "packages", name, "package.json");
  if (!fs.existsSync(file)) continue;
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  packages.set(json.name, { dir: path.dirname(file), json });
}

const MCPS = `${ref}/packages/lizi-mcps/src`;
fs.writeFileSync(path.join(work, "entry.ts"), `
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { createOrcaMcpServer } from "${MCPS}/orca/server.ts";
import { createXdtHelperMcpServer } from "${MCPS}/lizi_xdtHelperMcpServer.ts";
import { XdtHelperToolRegistry } from "${MCPS}/lizi_xdtHelperToolRegistry.ts";
import { createSchedulerMcpServer } from "${MCPS}/cindy_schedulerMcpServer.ts";
import { createBeatriceMcpManagementMcpServer } from "${MCPS}/beatrice_mcpMcpServer.ts";
import { renderOrcaLeadSystemPrompt, renderOrcaWorkerSystemPrompt } from "${ref}/packages/orca-workflow/src/orca-bridge-prompt.ts";
import { createOrcaWorkerBridgeMcpProvider } from "${ref}/packages/orca-workflow/src/orca-bridge-mcp.ts";

const inert = new Proxy(function () {}, { get: (_t, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => "" : inert), apply: () => inert, has: () => true });
const session = { agentKind: "claude-code", workingDir: "/w", sessionId: "s", vendorOptions: { orcaRole: "worker" } };
/** The helper hides its tools behind \`call_tool\`. */
const hidden = new Map();
const register = XdtHelperToolRegistry.prototype.register;
XdtHelperToolRegistry.prototype.register = function (def) { hidden.set(def.name, def); return register.call(this, def); };
const toSchema = (shape) => z.toJSONSchema(z.object(shape), { io: "input", unrepresentable: "any" });

const listed = async (server) => {
  const [here, there] = InMemoryTransport.createLinkedPair();
  await server.connect(there);
  const client = new Client({ name: "definitions", version: "1" }, { capabilities: {} });
  await client.connect(here);
  return (await client.listTools()).tools;
};
export const prompts = {
  lead: renderOrcaLeadSystemPrompt(),
  worker: renderOrcaWorkerSystemPrompt({ workerId: "{workerId}", sessionId: "{sessionId}", workflowId: "{teamId}", leadSessionId: "{leadSessionId}" }),
};
export default async function read() {
  const helper = await listed(createXdtHelperMcpServer(inert, session));
  const helperTools = [...hidden.values()].filter((def) => !helper.some((tool) => tool.name === def.name)).map((def) => ({ ...def, inputSchema: toSchema(def.inputShape) }));
  hidden.clear();
  return {
    orca: await listed(createOrcaMcpServer(inert, session)),
    orcaWorker: await listed(createOrcaWorkerBridgeMcpProvider(inert).toClaudeSdkConfig(session).instance),
    scheduler: await listed(createSchedulerMcpServer(inert, session)),
    customMcp: await listed(createBeatriceMcpManagementMcpServer(inert)),
    helper,
    helperTools,
  };
}
`);

const nothing = 'const p=new Proxy(function(){}, {get:(t,k)=>k==="__esModule"?false:p,apply:()=>p,construct:()=>p});module.exports=p;';
await build({
  entryPoints: [path.join(work, "entry.ts")],
  outfile: path.join(work, "entry.mjs"),
  bundle: true,
  format: "esm",
  platform: "node",
  logLevel: "error",
  loader: { ".md": "text" },
  define: { "import.meta.env": "{}" },
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  plugins: [{
    name: "upstream",
    setup(b) {
      b.onResolve({ filter: /playwright-core\.runtime/ }, (a) => ({ path: a.path, namespace: "playwright" }));
      b.onLoad({ filter: /.*/, namespace: "playwright" }, () => ({ contents: "export const playwrightCore = { chromium: {}, devices: {} };", loader: "js" }));
      b.onResolve({ filter: /\.md\?raw$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path.slice(0, -4)) }));
      b.onResolve({ filter: /^[^./]/ }, async (a) => {
        if (a.pluginData === "found" || a.path.startsWith("node:") || path.isAbsolute(a.path)) return undefined;
        const name = a.path.split("/").slice(0, a.path[0] === "@" ? 2 : 1).join("/");
        const own = packages.get(name);
        if (own) {
          const sub = `.${a.path.slice(name.length)}`;
          const target = own.json.exports?.[sub] ?? (sub === "." ? own.json.main : null) ?? `./src/${sub === "." ? "index" : sub.slice(2)}.ts`;
          return { path: path.join(own.dir, typeof target === "string" ? target : (target.import ?? target.default ?? target.types)) };
        }
        const found = await b.resolve(a.path, { resolveDir: modules, kind: a.kind, pluginData: "found" });
        return found.errors.length === 0 ? found : { path: a.path, namespace: "nothing" };
      });
      b.onLoad({ filter: /.*/, namespace: "nothing" }, () => ({ contents: nothing, loader: "js" }));
    },
  }],
});

const { default: read, prompts } = await import(pathToFileURL(path.join(work, "entry.mjs")).href);
const servers = await read();
fs.rmSync(work, { recursive: true });

/** The brand is the user's to choose, and upstream's old names are nobody's business. */
const ours = (text) => text.replace(/Beatrice|CINDY|Cindy|xdt-maker/g, "{appTitle}");
const NOISE = (key, value) => key === "$schema" || (key === "additionalProperties" && !Object.keys(value || {}).length);
/** JSON Schema has no flag for upper and lower case. */
const PATTERNS = { "^[a-z0-9_-]+$": "^[A-Za-z0-9_-]+$" };
function clean(schema) {
  if (Array.isArray(schema)) return schema.map(clean);
  if (typeof schema === "string") return ours(schema);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema).filter(([key, value]) => !NOISE(key, value)).map(([key, value]) => [key, key === "pattern" ? (PATTERNS[value] ?? value) : clean(value)]));
}
const out = path.resolve(import.meta.dirname, "../src/desktop-tools/definitions");
fs.mkdirSync(out, { recursive: true });
for (const [name, tools] of Object.entries(servers)) {
  const lines = tools.map((tool) => `  ${JSON.stringify({ name: tool.name, ...(tool.category ? { category: tool.category } : {}), description: ours(tool.description ?? ""), inputSchema: clean(tool.inputSchema) })},`);
  const type = tools.some((tool) => tool.category) ? "ToolDefinition & { category: string }" : "ToolDefinition";
  fs.writeFileSync(path.join(out, `${name}.ts`), `/** Generated by scripts/desktop-tool-definitions.mjs from upstream. */\nimport type { ToolDefinition } from "../../agent/desktop/toolServer";\n\nexport const ${name}Definitions: ReadonlyArray<${type}> = [\n${lines.join("\n")}\n];\n`);
  console.log(name, tools.length);
}
const HEAD = "/** Generated by scripts/desktop-tool-definitions.mjs from upstream. */\n";
fs.writeFileSync(path.join(out, "orcaPrompts.ts"), `${HEAD}export const LEAD_PROMPT = ${JSON.stringify(ours(prompts.lead))};\n\n/** With {workerId}, {sessionId}, {teamId} and {leadSessionId} to fill in. */\nexport const WORKER_PROMPT = ${JSON.stringify(ours(prompts.worker))};\n`);
