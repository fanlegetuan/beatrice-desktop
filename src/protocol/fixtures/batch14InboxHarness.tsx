/**
 * Real-UI test harness for Batch 14 I01 / I02 / I03 Team Inbox verification.
 * Mounts real `TeamInboxPane` with controllable in-process `fetch` queues so tests can
 * release Space A / Space B / pagination / filter / detail responses in exact deterministic order
 * and observe real UI list rows, detail titles, loading/error states, AbortController signals,
 * and keyboard navigation (`down`/`up`/`e`).
 */
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { TeamInboxPane } from "../../features/team/TeamInboxPane";
import {
  activeIssueId,
  activeSpaceId,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  issuesById,
  resetAccountScopedStores,
  spaces,
  switchActiveSpace,
  teamInbox,
} from "../../state/appStore";
import { bumpAuthEpoch } from "../../state/authEpoch";
import {
  archivedInboxCursor,
  archivedInboxItems,
  invalidateInboxSecondaryRequests,
  snoozedInboxItems,
} from "../../state/teamP2Store";
import {
  mergeTeamInboxFirstPage,
  teamInboxCursor,
  teamInboxHasMore,
} from "../../state/teamStore";
import type { TeamInboxEntry, TeamIssueDetail } from "../../transport/types";

interface PendingFetch {
  id: number;
  url: string;
  aborted: boolean;
  resolve: (body: unknown, status?: number) => void;
  reject: (err: Error) => void;
}

const pendingFetches: PendingFetch[] = [];
let nextFetchId = 1;
const fetchLog: string[] = [];
const abortedLog = signal<string[]>([]);
const mounted = signal(true);
const scenarioTag = signal("idle");
const rowRefPreserved = signal("unset");

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? "OK" : "ERROR",
    headers: { get: (k: string) => (k.toLowerCase() === "content-type" ? "application/json" : null) },
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function makeInboxEntry(spaceId: string, idx: number, overrides: Partial<TeamInboxEntry> = {}): TeamInboxEntry {
  const num = String(idx).padStart(2, "0");
  return {
    id: `${spaceId}-ibx-${num}`,
    issue_id: `${spaceId}-iss-${num}`,
    identifier: `${spaceId.toUpperCase()}-${idx}`,
    title: `acc-通知 ${num}`,
    summary: `摘要 ${num}`,
    unread: idx % 2 === 0,
    updated_at: new Date(Date.now() - (60 - idx) * 60_000).toISOString(),
    status_name: "In Progress",
    status_key: "in_progress",
    status_category: "started",
    priority: "medium",
    actor_name: "Alice",
    actor_type: "member",
    ...overrides,
  };
}

function makeIssueDetail(spaceId: string, issueId: string, title: string): TeamIssueDetail {
  return {
    id: issueId,
    space_id: spaceId,
    identifier: issueId.toUpperCase(),
    title,
    description: `Detail body for ${title}`,
    status_name: "In Progress",
    status_key: "in_progress",
    status_category: "started",
    priority: "medium",
    assignee_name: "Alice",
    comments: [],
    updated_at: new Date().toISOString(),
  };
}

function installControlledFetch(): void {
  const holdMode = {
    holdArchivedA: false,
    holdSnoozedA: false,
    holdInboxPageA: false,
    holdUnreadFilter: false,
    holdDetailIssue0: false,
  };
  (globalThis as unknown as { __b14HoldMode: typeof holdMode }).__b14HoldMode = holdMode;

  globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const signalArg = init?.signal;
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    fetchLog.push(`${method} ${path}`);

    const shouldHold =
      (holdMode.holdArchivedA && path.includes("/spaces/space-A/inbox/archived/page")) ||
      (holdMode.holdSnoozedA && path.includes("/spaces/space-A/inbox/snoozed")) ||
      (holdMode.holdInboxPageA && path.includes("/spaces/space-A/inbox?") && !path.includes("cursor=")) ||
      (holdMode.holdUnreadFilter && path.includes("unread_only=true")) ||
      (holdMode.holdDetailIssue0 && path.includes("/issues/space-A-iss-01"));

    if (shouldHold) {
      return await new Promise<Response>((resolve, reject) => {
        const entry: PendingFetch = {
          id: nextFetchId++,
          url: path,
          aborted: false,
          resolve: (body, status = 200) => resolve(jsonResponse(body, status)),
          reject: (err) => reject(err),
        };
        pendingFetches.push(entry);
        if (signalArg) {
          const onAbort = () => {
            entry.aborted = true;
            abortedLog.set([...abortedLog(), path]);
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          };
          if (signalArg.aborted) {
            onAbort();
          } else {
            signalArg.addEventListener("abort", onAbort, { once: true });
          }
        }
      });
    }

    // Immediate deterministic responses for Space B / pagination / details / actions
    if (path.includes("/spaces/space-B/inbox/archived/page")) {
      return jsonResponse({
        items: [
          {
            id: "b-arch-1",
            issue_id: "b-iss-arch-1",
            issue_identifier: "SPB-1",
            issue_title: "Space B 归档条目",
            body: "Space B archived body",
            archived_at: new Date().toISOString(),
          },
        ],
        next_cursor: "b-arch-cur-2",
        has_more: true,
      });
    }
    if (path.includes("/spaces/space-B/inbox/snoozed")) {
      return jsonResponse({
        items: [
          {
            id: "b-snz-1",
            issue_id: "b-iss-snz-1",
            issue_identifier: "SPB-2",
            issue_title: "Space B 稍后条目",
            body: "Space B snoozed body",
            snoozed_until: new Date(Date.now() + 3_600_000).toISOString(),
          },
        ],
      });
    }
    if (path.includes("/spaces/space-A/inbox") && path.includes("cursor=page-2")) {
      // Page 2 of 60 notifications: indices 09 down to 00 (newest-first, so 00 is oldest!)
      const items = Array.from({ length: 10 }, (_, i) => {
        const num = 9 - i;
        return {
          id: `space-A-ibx-${String(num).padStart(2, "0")}`,
          issue_id: `space-A-iss-${String(num).padStart(2, "0")}`,
          issue_identifier: `SPA-${num}`,
          issue_title: `acc-通知 ${String(num).padStart(2, "0")}`,
          body: `第2页通知 ${num}`,
          read_at: null,
          updated_at: new Date(Date.now() - (60 - num) * 60_000).toISOString(),
        };
      });
      return jsonResponse({ items, next_cursor: null, has_more: false });
    }
    if (path.includes("/spaces/space-A/inbox") && !path.includes("/archived") && !path.includes("/snoozed")) {
      if (scenarioTag() === "i03-kbd") {
        const items = teamInbox().map((it) => ({
          id: it.id,
          issue_id: it.issue_id,
          issue_identifier: it.identifier,
          issue_title: it.title,
          body: it.summary,
          read_at: it.unread ? null : new Date().toISOString(),
          updated_at: it.updated_at,
        }));
        return jsonResponse({ items, next_cursor: null, has_more: false });
      }
      const unreadOnly = path.includes("unread_only=true");
      const items = [
        {
          id: unreadOnly ? "space-A-ibx-unread" : "space-A-ibx-all",
          issue_id: unreadOnly ? "space-A-iss-unread" : "space-A-iss-all",
          issue_identifier: "SPA-99",
          issue_title: unreadOnly ? "Space A 仅未读结果" : "Space A 全部结果",
          body: "Fresh filter response",
          read_at: null,
          updated_at: new Date().toISOString(),
        },
      ];
      return jsonResponse({ items, next_cursor: null, has_more: false });
    }
    if (path.includes("/spaces/space-B/inbox") && !path.includes("/archived") && !path.includes("/snoozed")) {
      return jsonResponse({
        items: [
          {
            id: "space-B-ibx-01",
            issue_id: "space-B-iss-01",
            issue_identifier: "SPB-1",
            issue_title: "Space B 收件箱首条",
            body: "B inbox body",
            read_at: null,
            updated_at: new Date().toISOString(),
          },
        ],
        next_cursor: null,
        has_more: false,
      });
    }
    const issueMatch = path.match(/\/team\/v1\/issues\/([^/?]+)/);
    if (issueMatch && method === "GET") {
      const id = decodeURIComponent(issueMatch[1]);
      const matchInbox = teamInbox().find((it) => it.issue_id === id);
      const title = matchInbox?.title ?? `Detail ${id}`;
      return jsonResponse({
        id,
        space_id: activeSpaceId(),
        identifier: matchInbox?.identifier ?? id.toUpperCase(),
        title,
        description: `Loaded detail for ${title}`,
        status: "in_progress",
        status_name: "In Progress",
        status_key: "in_progress",
        status_category: "started",
        priority: "medium",
        labels: [],
        comments: [],
        updated_at: new Date().toISOString(),
      });
    }
    if (path.includes("/archive") || path.includes("/unarchive") || path.includes("/read")) {
      return jsonResponse({ ok: true });
    }
    // Generic empty endpoints for switchActiveSpace parallel loads
    if (path.includes("/issues")) return jsonResponse({ items: [] });
    if (path.includes("/projects")) return jsonResponse({ items: [] });
    if (path.includes("/employees")) return jsonResponse({ items: [] });
    if (path.includes("/members")) return jsonResponse({ items: [] });
    if (path.includes("/goals")) return jsonResponse({ items: [] });
    if (path.includes("/autopilots")) return jsonResponse({ items: [] });
    if (path.includes("/pins")) return jsonResponse({ items: [] });
    if (path.includes("/statuses")) return jsonResponse({ items: [] });
    if (path.includes("/labels")) return jsonResponse({ items: [] });
    return jsonResponse({ items: [] });
  }) as typeof fetch;
}

installControlledFetch();

function initRealBase(accountId = "acct-A", spaceId = "space-A"): void {
  pendingFetches.length = 0;
  fetchLog.length = 0;
  abortedLog.set([]);
  invalidateInboxSecondaryRequests();
  resetAccountScopedStores();
  const creds = {
    controlPlaneUrl: "https://team.local.test",
    userId: accountId,
    username: accountId,
    displayName: accountId,
    nodeId: "local",
    nodeUrl: "https://node.local.test",
    nodeAccessToken: `tok-${accountId}`,
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  bumpAuthEpoch();
  connectionMode.set("real");
  credentials.set(creds);
  appMode.set("team");
  activeTeamNav.set("inbox");
  spaces.set([
    { id: "space-A", name: "Space A", slug: "space-a", issue_prefix: "SPA", role: "owner" },
    { id: "space-B", name: "Space B", slug: "space-b", issue_prefix: "SPB", role: "owner" },
  ]);
  activeSpaceId.set(spaceId);
  archivedInboxItems.set([]);
  archivedInboxCursor.set(null);
  snoozedInboxItems.set([]);
  teamInbox.set([makeInboxEntry(spaceId, 1, { title: `${spaceId} 初始通知` })]);
  teamInboxCursor.set(null);
  teamInboxHasMore.set(false);
  activeIssueId.set("");
  issuesById.set({});
  mounted.set(true);
}

function getHoldMode() {
  return (globalThis as unknown as {
    __b14HoldMode: {
      holdArchivedA: boolean;
      holdSnoozedA: boolean;
      holdInboxPageA: boolean;
      holdUnreadFilter: boolean;
      holdDetailIssue0: boolean;
    };
  }).__b14HoldMode;
}

function HarnessRoot() {
  return (
    <View testID="b14-inbox-harness" style={{ width: "100%", height: "100%", flexDirection: "column" }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, padding: 4 }}>
        <Button
          testID="h-setup-i01-archived"
          onPress={() => {
            initRealBase("acct-A", "space-A");
            const hm = getHoldMode();
            hm.holdArchivedA = true;
            hm.holdSnoozedA = true;
            hm.holdInboxPageA = false;
            hm.holdUnreadFilter = false;
            hm.holdDetailIssue0 = false;
            scenarioTag.set("i01-archived");
          }}
        >
          <Text>I01-Arch</Text>
        </Button>

        <Button
          testID="h-switch-space-b"
          onPress={() => {
            void switchActiveSpace("space-B");
          }}
        >
          <Text>To-B</Text>
        </Button>

        <Button
          testID="h-switch-space-a"
          onPress={() => {
            void switchActiveSpace("space-A");
          }}
        >
          <Text>To-A</Text>
        </Button>

        <Button
          testID="h-release-stale-a-archived"
          onPress={() => {
            const idx = pendingFetches.findIndex((p) => p.url.includes("/spaces/space-A/inbox/archived/page"));
            if (idx >= 0) {
              const p = pendingFetches.splice(idx, 1)[0];
              p.resolve({
                items: [
                  {
                    id: "stale-a-arch",
                    issue_id: "stale-a-iss",
                    issue_identifier: "SPA-STALE",
                    issue_title: "过期SpaceA归档",
                    body: "stale",
                  },
                ],
                next_cursor: "stale-a-cur",
                has_more: true,
              });
            }
          }}
        >
          <Text>Rel-A-Arch</Text>
        </Button>

        <Button
          testID="h-release-stale-a-snoozed"
          onPress={() => {
            const idx = pendingFetches.findIndex((p) => p.url.includes("/spaces/space-A/inbox/snoozed"));
            if (idx >= 0) {
              const p = pendingFetches.splice(idx, 1)[0];
              p.resolve({
                items: [
                  {
                    id: "stale-a-snz",
                    issue_id: "stale-a-snz-iss",
                    issue_identifier: "SPA-SNZ-STALE",
                    issue_title: "过期SpaceA稍后",
                    body: "stale snooze",
                    snoozed_until: new Date(Date.now() + 3_600_000).toISOString(),
                  },
                ],
              });
            }
          }}
        >
          <Text>Rel-A-Snz</Text>
        </Button>

        <Button
          testID="h-logout-relogin-b"
          onPress={() => {
            initRealBase("acct-B", "space-B");
            scenarioTag.set("acct-B");
          }}
        >
          <Text>Relogin-B</Text>
        </Button>

        <Button
          testID="h-unmount-inbox"
          onPress={() => mounted.set(false)}
        >
          <Text>Unmount</Text>
        </Button>

        <Button
          testID="h-setup-i02-60"
          onPress={() => {
            initRealBase("acct-A", "space-A");
            const hm = getHoldMode();
            hm.holdArchivedA = false;
            hm.holdSnoozedA = false;
            hm.holdUnreadFilter = true;
            hm.holdDetailIssue0 = false;
            // Page 1: 50 items, indices 59 down to 10 (newest first); Page 2 has 09..00
            const page1 = Array.from({ length: 50 }, (_, i) => makeInboxEntry("space-A", 59 - i));
            teamInbox.set(page1);
            teamInboxCursor.set("page-2");
            teamInboxHasMore.set(true);
            scenarioTag.set("i02-60");
          }}
        >
          <Text>I02-60</Text>
        </Button>

        <Button
          testID="h-inject-live-sse"
          onPress={() => {
            const before = teamInbox();
            const targetBefore = before[5];
            const fresh = makeInboxEntry("space-A", 99, {
              id: "space-A-ibx-live",
              issue_id: "space-A-iss-live",
              title: "实时增量通知 99",
            });
            const merged = mergeTeamInboxFirstPage(before, [fresh, ...before], true);
            teamInbox.set(merged);
            const targetAfter = merged.find((r) => r.id === targetBefore?.id);
            rowRefPreserved.set(targetAfter === targetBefore ? "same-ref" : "rebuilt");
          }}
        >
          <Text>Inject-SSE</Text>
        </Button>

        <Button
          testID="h-release-unread-error"
          onPress={() => {
            const idx = pendingFetches.findIndex((p) => p.url.includes("unread_only=true"));
            if (idx >= 0) {
              const p = pendingFetches.splice(idx, 1)[0];
              p.resolve({ message: "stale filter 500" }, 500);
            }
          }}
        >
          <Text>Rel-Filter-Err</Text>
        </Button>

        <Button
          testID="h-setup-i03-kbd"
          onPress={() => {
            initRealBase("acct-A", "space-A");
            const hm = getHoldMode();
            hm.holdArchivedA = false;
            hm.holdSnoozedA = false;
            hm.holdUnreadFilter = false;
            hm.holdDetailIssue0 = true; // First item detail returns slowly so row 6 must win!
            const rows = Array.from({ length: 10 }, (_, i) =>
              makeInboxEntry("space-A", i + 1, { title: `键盘项 ${i + 1}` }),
            );
            teamInbox.set(rows);
            // Pre-populate details for rows 2..10 to let row 6 return fast while row 1 is held in fetch
            const map: Record<string, TeamIssueDetail> = {};
            for (let i = 1; i < rows.length; i++) {
              map[rows[i].issue_id] = makeIssueDetail("space-A", rows[i].issue_id, rows[i].title);
            }
            issuesById.set(map);
            scenarioTag.set("i03-kbd");
          }}
        >
          <Text>I03-Kbd</Text>
        </Button>

        <Button
          testID="h-release-slow-detail-1"
          onPress={() => {
            const idx = pendingFetches.findIndex((p) => p.url.includes("/issues/space-A-iss-01"));
            if (idx >= 0) {
              const p = pendingFetches.splice(idx, 1)[0];
              p.resolve({
                id: "space-A-iss-01",
                space_id: "space-A",
                identifier: "SPA-1",
                title: "迟到详情 1",
                description: "stale detail 1",
                status: "in_progress",
                priority: "medium",
                labels: [],
                comments: [],
              });
            }
          }}
        >
          <Text>Rel-Detail-1</Text>
        </Button>

        <Text testID="h-state-summary">
          {`sp=${activeSpaceId()}|iss=${activeIssueId()}|aborted=${abortedLog().length}|ref=${rowRefPreserved()}|cur=${archivedInboxCursor() ?? "none"}`}
        </Text>
      </View>

      <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
        <If when={mounted()}>
          <TeamInboxPane />
        </If>
      </View>
      <ConfirmDialogHost />
      <AppToastHost />
    </View>
  );
}

mount(() => <HarnessRoot />);
