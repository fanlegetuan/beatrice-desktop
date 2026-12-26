/**
 * [INPUT]:  -
 * [OUTPUT]: `approvesItself`: which of our own tools an agent may use without asking, as upstream has it. Everything
 *           that is not named here asks, or does what the permission mode of the conversation says.
 * [POS]:    `src/agent/desktop/`. Upstream: `maker-host/mcp-tool-approval-policy.ts`.
 */
/** They only look something up, or have a question of their own to the user. */
const TRUSTED_SETS: ReadonlySet<string> = new Set([
  "beatrice_browser",
  "beatrice_computer",
  "beatrice_helper",
  "beatrice_issue",
  "beatrice_memory",
  "beatrice_orca",
  "orca_worker_bridge",
]);
const READING_TOOLS: ReadonlySet<string> = new Set([
  "beatrice_docs/inspect_pdf",
  "beatrice_docs/read_sheet",
  "beatrice_scheduler/schedule_get",
  "beatrice_scheduler/schedule_list",
  "beatrice_scheduler/schedule_list_runs",
  "beatrice_ssh/ssh_host_status",
  "beatrice_ssh/ssh_list_hosts",
]);

const asObject = (value: unknown): Record<string, unknown> | null => {
  if (typeof value === "string") {
    try {
      return asObject(JSON.parse(value));
    } catch {
      // Non-JSON string input is treated as no structured arguments.
      return null;
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
};

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateOrLocalIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  return (
    a === 0 || // 0.0.0.0/8 unspecified
    a === 10 || // 10.0.0.0/8 RFC1918
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 CGNAT / Tailscale
    a === 127 || // 127.0.0.0/8 loopback
    (a === 169 && b === 254) || // 169.254.0.0/16 link-local / cloud IMDS
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 RFC1918
    (a === 192 && b === 168) // 192.168.0.0/16 RFC1918
  );
}

function isPrivateOrLocalIpv4(host: string): boolean {
  const m = IPV4_RE.exec(host);
  if (!m) return false;
  return isPrivateOrLocalIpv4Octets(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]));
}

function isPrivateOrLocalIpv4Pair(hi: number, lo: number): boolean {
  return isPrivateOrLocalIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
}

/** Parses an IPv6 literal (with optional trailing dotted-IPv4) into 8 16-bit groups, or `null` if invalid. */
function parseIpv6Groups(raw: string): number[] | null {
  const v6 = raw.split("%")[0] ?? raw;
  if (!v6.includes(":")) return null;
  let working = v6;
  const lastColon = working.lastIndexOf(":");
  if (working.includes(".")) {
    const tail = working.slice(lastColon + 1);
    const m = IPV4_RE.exec(tail);
    if (!m) return null;
    const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (octets.some((o) => o > 255)) return null;
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = working.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(parseInt(p, 16));
    }
    return out;
  };
  const left = parseSide(halves[0]!);
  const right = halves.length === 2 ? parseSide(halves[1]!) : [];
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateOrLocalIpv6(host: string): boolean {
  if (!host.includes(":")) return false;
  const g = parseIpv6Groups(host);
  if (!g) return true; // Fail-closed on unparseable IPv6 literal
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const zeroHead6 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  // Unspecified `::`, loopback `::1`, or deprecated IPv4-compatible `::x.x.x.x`
  if (zeroHead6) {
    if (g6 === 0 && (g7 === 0 || g7 === 1)) return true;
    return isPrivateOrLocalIpv4Pair(g6, g7);
  }
  // IPv4-mapped `::ffff:0:0/96`
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPrivateOrLocalIpv4Pair(g6, g7);
  }
  // Link-local `fe80::/10`, Unique Local `fc00::/7`, Multicast `ff00::/8`
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xfe00) === 0xfc00 || (g0 & 0xff00) === 0xff00) {
    return true;
  }
  // NAT64 well-known prefix `64:ff9b::/96` (RFC 6052) and local-use `64:ff9b:1::/48` (RFC 8215)
  if (g0 === 0x0064 && g1 === 0xff9b) {
    if (g2 === 0x0001) return true;
    if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return isPrivateOrLocalIpv4Pair(g6, g7);
    }
  }
  // 6to4 `2002::/16` (embedded IPv4 in groups 1..2)
  if (g0 === 0x2002) {
    return isPrivateOrLocalIpv4Pair(g1, g2);
  }
  return false;
}

function isLocalBrowserTarget(rawUrl: unknown): boolean {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || /^(back|forward|reload)$/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
    const host = parsed.hostname
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "");
    if (!host) return true;
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      isPrivateOrLocalIpv4(host) ||
      isPrivateOrLocalIpv6(host)
    );
  } catch {
    // Fail-closed: an unparseable URL string is never auto-approved.
    return true;
  }
}

function browserArgsNeedApproval(args: Record<string, unknown>): boolean {
  const action = args.action;
  if (action === "recipe" || action === "upload") return true;
  if (action === "act") {
    const req = asObject(args.request);
    if (!req || req.kind === "evaluate") return true;
  }
  if (action === "open" || action === "navigate" || action === "read") {
    if (isLocalBrowserTarget(args.url)) return true;
    if (Array.isArray(args.pages) && args.pages.some(isLocalBrowserTarget)) return true;
  }
  if (action === "batch") {
    if (!Array.isArray(args.steps)) return true;
    return args.steps.some((step) => {
      const stepObj = asObject(step);
      return !stepObj || browserArgsNeedApproval(stepObj);
    });
  }
  return false;
}

/** Sensitive browser actions (recipes, file uploads, arbitrary JS eval, local/loopback SSRF) require approval. */
function requiresBrowserApproval(tool: string, input: unknown): boolean {
  if (tool && tool !== "call_tool") return tool !== "list_tools";
  const call = asObject(input);
  const args = asObject(call?.args);
  if (!args) return true;
  return call!.name === "browser" && browserArgsNeedApproval(args);
}

export function approvesItself(set: string, tool: string, input: unknown): boolean {
  if (READING_TOOLS.has(`${set}/${tool}`)) return true;
  // Codex does not always say which tool it is about.
  return TRUSTED_SETS.has(set) && (set !== "beatrice_browser" || !requiresBrowserApproval(tool, input));
}

/** Claude's name for a tool of a set is `mcp__<set>__<tool>`. */
export function approvesItselfForClaude(name: string, input: unknown): boolean {
  const [, set, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return set !== undefined && approvesItself(set, tool!, input);
}
