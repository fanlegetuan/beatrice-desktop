/** Wire contract and ownership-isolation tests for `GET /team/v1/spaces/{spaceId}/issues/facets`. */
import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { connectionMode, credentials } from "../state/appStore";
import { buildIssueFacetsQuery, keepIssueFacets } from "../state/askedIssues";
import { bumpAuthEpoch } from "../state/authEpoch";
import { DEFAULT_ISSUE_VIEW_CONFIG } from "../state/models/issueViewsModel";
import { issueListTurn } from "../state/teamStore";
import { buildIssueFacetsQueryString, fetchSpaceIssueFacets } from "../transport/team/issuesApi";
import type { AwbSessionCredentials } from "../transport/types";

const CREDS_A: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  nodeId: "node-1",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "tok-a",
  nodeExpiresAt: Date.now() + 3600_000,
  userId: "user-a",
  username: "alice",
  displayName: "Alice",
};

const CREDS_B: AwbSessionCredentials = {
  ...CREDS_A,
  nodeAccessToken: "tok-b",
  userId: "user-b",
  username: "bob",
  displayName: "Bob",
};

async function until(what: () => boolean): Promise<void> {
  for (let turn = 0; turn < 200 && !what(); turn += 1) {
    await new Promise((done) => setTimeout(done, 5));
  }
  expect(what()).toBe(true);
}

test("issues/facets wire contract: serializes all filter dimensions and parses 7 facet buckets", async () => {
  const query = buildIssueFacetsQuery(
    {
      ...DEFAULT_ISSUE_VIEW_CONFIG,
      tab: "employees",
      show_sub_issues: false,
      filters: {
        status: ["todo", "in_progress"],
        priority: ["urgent"],
        assignee: ["employee:emp-1"],
        project_status: ["in_progress", "paused"],
        label: ["lbl-1", "none"],
        property: {
          p_env: ["prod", { op: "contains", value: "eu" }],
          p_score: [{ op: "gte", value: "80" }],
        },
        date: { field: "created", from: "2026-12-01", to: "2026-12-25" },
        working: true,
        idle: true,
        subscribed: true,
        read_state: ["unread"],
        archived: true,
      },
    },
    { searchQuery: "  IME fix  ", fixed: { project: ["proj-9"] } },
  );

  const qs = buildIssueFacetsQueryString(query);
  const parsed = new URLSearchParams(qs.slice(1));
  expect(parsed.get("status")).toBe("todo,in_progress");
  expect(parsed.get("priority")).toBe("urgent");
  expect(parsed.get("assignee")).toBe("employee:emp-1");
  expect(parsed.get("assignee_types")).toBe("employee,squad");
  expect(parsed.get("project")).toBe("proj-9");
  expect(parsed.get("project_status")).toBe("in_progress,paused");
  expect(parsed.get("label")).toBe("lbl-1,none");
  expect(parsed.get("parent_id")).toBe("none");
  expect(parsed.get("q")).toBe("IME fix");
  expect(parsed.get("created_from")).toBe("2026-12-01");
  expect(parsed.get("created_to")).toBe("2026-12-25");
  expect(Boolean(parsed.get("tz"))).toBe(true);
  expect(parsed.get("working")).toBe("true");
  expect(parsed.get("idle")).toBe(null);
  expect(parsed.get("subscribed")).toBe("true");
  expect(parsed.get("read_state")).toBe("unread");
  expect(parsed.get("archived")).toBe("include");
  expect(parsed.getAll("property")).toEqual(["p_env:prod"]);
  expect(parsed.getAll("property_op")).toEqual(["p_env:contains:eu", "p_score:gte:80"]);

  const origFetch = globalThis.fetch;
  const seen: Array<{ method: string; url: string }> = [];
  globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    seen.push({ method: String(init?.method ?? "GET"), url });
    return new Response(
      JSON.stringify({
        ok: true,
        result: {
          total: 12,
          facets: {
            status: { todo: 5, done: 7, bad: -1 },
            priority: { urgent: 3 },
            assignee: { "employee:emp-1": 4, none: 2 },
            creator: { "member:user-a": 12 },
            project: { "proj-9": 12 },
            project_status: { in_progress: 10, paused: 2 },
            label: { "lbl-1": 6, none: 6 },
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const res = await fetchSpaceIssueFacets(CREDS_A, "sp-1", { scope: "assigned", priority: ["urgent"] });
    expect(seen.length).toBe(1);
    expect(seen[0]?.method).toBe("GET");
    expect(seen[0]?.url).toBe("https://cp.test.local/team/v1/spaces/sp-1/issues/facets?scope=assigned&priority=urgent");
    expect(res.total).toBe(12);
    expect(res.facets.status).toEqual({ todo: 5, done: 7 });
    expect(res.facets.assignee).toEqual({ "employee:emp-1": 4, none: 2 });
    expect(res.facets.project_status).toEqual({ in_progress: 10, paused: 2 });
    expect(res.facets.label).toEqual({ "lbl-1": 6, none: 6 });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("keepIssueFacets: fetches lazily when open, refreshes on list turn, and isolates space/account switches", async () => {
  const origFetch = globalThis.fetch;
  const prevMode = connectionMode();
  const prevCreds = credentials();
  const calls: string[] = [];
  const resolvers: Array<() => void> = [];

  globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    if (url.includes("sp-slow")) {
      await new Promise<void>((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), {
          once: true,
        });
        resolvers.push(resolve);
      });
    }
    const count = url.includes("sp-b") ? 99 : url.includes("priority=high") ? 4 : 11;
    return new Response(
      JSON.stringify({
        ok: true,
        result: {
          total: count,
          facets: { status: { todo: count }, priority: {}, assignee: {}, creator: {}, project: {}, project_status: {}, label: {} },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const open = signal(false);
  const spaceId = signal("sp-a");
  const priority = signal<string[] | undefined>(undefined);
  try {
    connectionMode.set("real");
    credentials.set(CREDS_A);

    const readFacets = keepIssueFacets(() => ({
      enabled: open(),
      spaceId: spaceId(),
      query: priority() ? { priority: priority() } : {},
    }));

    await new Promise((done) => setTimeout(done, 15));
    expect(calls.length).toBe(0);
    expect(readFacets()).toBe(null);

    open.set(true);
    await until(() => readFacets()?.status.todo === 11);
    expect(calls.length).toBe(1);

    // Filter change triggers refetch
    priority.set(["high"]);
    await until(() => readFacets()?.status.todo === 4);
    expect(calls.length).toBe(2);

    // SSE issueListTurn triggers refetch while open
    issueListTurn.update((n) => n + 1);
    await until(() => calls.length === 3);

    // Slow request on sp-slow superseded by sp-b never leaks stale counts
    spaceId.set("sp-slow");
    await until(() => calls.some((u) => u.includes("sp-slow")));
    spaceId.set("sp-b");
    await until(() => readFacets()?.status.todo === 99);
    for (const r of resolvers) r();
    await new Promise((done) => setTimeout(done, 15));
    expect(readFacets()?.status.todo).toBe(99);

    // Account switch clears cached facets immediately
    bumpAuthEpoch();
    credentials.set(CREDS_B);
    open.set(false);
    await new Promise((done) => setTimeout(done, 15));
    expect(readFacets()).toBe(null);
  } finally {
    open.set(false);
    globalThis.fetch = origFetch;
    connectionMode.set(prevMode);
    credentials.set(prevCreds);
  }
});
