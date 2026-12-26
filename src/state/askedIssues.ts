/**
 * [INPUT]:  What a list of issues filters by that its rows do not say: archived ones, those the user follows, those not read yet.
 * [OUTPUT]: `keepAskedIssues`: asks the server for these while the filters are on, and again after each change; `archivedIssues`
 *           (`teamStore.ts`), `subscribedIssueIds`, `unreadIssueIds` are its answers.
 * [POS]:    `src/state/`; `IssuesBoardView.tsx` and `EmbeddedIssuesView.tsx` use it. The rules are the server's: `_filter_conds` in `team/issues.py`.
 */
import { computed, effect, linkedSignal, signal, untracked, type Signal } from "nsh";
import { isTeamRequestCanceledError } from "../transport/teamClient";
import {
  buildIssueFacetsQueryString,
  fetchArchivedIssues,
  fetchMarkedIssueIds,
  fetchSpaceIssueFacets,
  type TeamIssueFacets,
  type TeamIssueFacetsQuery,
} from "../transport/team/issuesApi";
import type { AwbSessionCredentials } from "../transport/types";
import { registerAccountResetHook } from "./app/coreSignals";
import { activeSpaceId, connectionMode, credentials, refreshCurrentCredentials } from "./appStore";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import type { IssueViewConfig } from "./models/issueViewsModel";
import type { MyIssuesScope } from "./myIssuesScope";
import { archivedIssues, enrichTeamIssue, issueListTurn, subscriptionTurn } from "./teamStore";

type Marked = { spaceId: string; ids: ReadonlySet<string> } | null;
const subscribed = signal<Marked>(null);
const unread = signal<Marked>(null);
registerAccountResetHook(() => {
  subscribed.set(null);
  unread.set(null);
});

const here = (marked: Marked): ReadonlySet<string> | undefined => (marked?.spaceId === activeSpaceId() ? marked.ids : undefined);
/** `undefined` while it is not known. */
export const subscribedIssueIds = (): ReadonlySet<string> | undefined => here(subscribed());
export const unreadIssueIds = (): ReadonlySet<string> | undefined => here(unread());

interface AskedFilters {
  archived?: boolean;
  subscribed?: boolean;
  read_state?: readonly string[];
}

export interface AskedIssues {
  /** `loading` only until the first answer; later the list stays as it is until the next one. */
  state: () => "ready" | "loading" | "failed";
  retry: () => void;
}

/** For a component that lists issues: lasts as long as it does. `scope`: those of "My issues", else all of the space. */
export function keepAskedIssues(ask: () => { filters: AskedFilters; scope?: MyIssuesScope }): AskedIssues {
  const again = signal(0);

  /** Keeps the answer to one question; `about` says which, `null` that there is none. */
  function keep(about: () => string | null, turns: () => unknown, load: (creds: AwbSessionCredentials, spaceId: string, again: boolean) => Promise<() => void>, forget: () => void) {
    const question = computed(() => (connectionMode() === "real" && activeSpaceId() ? about() : null));
    let answeredInit = false;
    const answered: Signal<string | null> = linkedSignal<string | null>(() => {
      const asked = question();
      if (!answeredInit) {
        answeredInit = true;
        return null;
      }
      return untracked(answered) === asked ? asked : null;
    });
    const failed = linkedSignal<boolean>(() => {
      void [question(), credentials(), activeSpaceId(), turns(), again()];
      return false;
    });
    let turn = 0;
    let lastAsked: string | null = null;
    effect(() => {
      const [asked, creds, spaceId] = [question(), credentials(), activeSpaceId()];
      void [turns(), again()];
      const mine = ++turn;
      const questionChanged = asked !== lastAsked;
      lastAsked = asked;
      const prevAnswered = untracked(answered);
      if (asked === null || !creds) {
        if (questionChanged) {
          queueMicrotask(() => {
            if (mine === turn) forget();
          });
        }
        return;
      }
      queueMicrotask(() => {
        if (mine !== turn) return;
        if (questionChanged) forget();
        load(creds, spaceId, !questionChanged && prevAnswered === asked).then(
          (take) => {
            if (mine !== turn) return;
            take();
            answered.set(asked);
          },
          (err) => {
            if (mine !== turn) return;
            reportSilentError("team.askedIssues", err);
            // What was known before is still better than nothing.
            failed.set(untracked(answered) !== asked);
          },
        );
      });
      return () => void (turn += 1);
    });
    return { waiting: () => question() !== null && answered() !== question(), failed };
  }

  const kept = [
    keep(
      () => (ask().filters.archived ? `${activeSpaceId()} ${ask().scope ?? ""}` : null),
      issueListTurn,
      async (creds, spaceId, asBefore) => {
        const rows = await fetchArchivedIssues(creds, spaceId, untracked(ask).scope, asBefore ? untracked(archivedIssues) : [], refreshCurrentCredentials);
        return () => archivedIssues.set(rows.map((row) => enrichTeamIssue(spaceId, row)));
      },
      () => archivedIssues.set([]),
    ),
    keep(
      () => (ask().filters.subscribed ? activeSpaceId() : null),
      () => [issueListTurn(), subscriptionTurn()],
      async (creds, spaceId) => {
        const ids = await fetchMarkedIssueIds(creds, spaceId, "subscribed", refreshCurrentCredentials);
        return () => subscribed.set({ spaceId, ids });
      },
      () => subscribed.set(null),
    ),
    keep(
      () => (new Set(ask().filters.read_state).size === 1 ? activeSpaceId() : null),
      issueListTurn,
      async (creds, spaceId) => {
        const ids = await fetchMarkedIssueIds(creds, spaceId, "unread", refreshCurrentCredentials);
        return () => unread.set({ spaceId, ids });
      },
      () => unread.set(null),
    ),
  ];

  const waiting = computed(() => kept.some((one) => one.waiting()));
  let hasShown = false;
  const shown = computed(() => {
    if (hasShown) return true;
    if (!waiting()) hasShown = true;
    return hasShown;
  });
  return {
    state: () => (kept.some((one) => one.failed()) ? "failed" : waiting() && !shown() ? "loading" : "ready"),
    retry: () => again.update((count) => count + 1),
  };
}

function localTimezoneOrUtc(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Converts local `IssueViewConfig` + search/scope/fixed filters into the server `issues/facets` query shape. */
export function buildIssueFacetsQuery(
  config: Pick<IssueViewConfig, "tab" | "show_sub_issues" | "filters">,
  opts?: {
    searchQuery?: string;
    scope?: MyIssuesScope;
    fixed?: Partial<Pick<TeamIssueFacetsQuery, "assignee" | "creator" | "project">>;
  },
): TeamIssueFacetsQuery {
  const f = config.filters;
  const property: string[] = [];
  const property_op: string[] = [];
  for (const [id, values] of Object.entries(f.property ?? {})) {
    for (const v of values) {
      if (typeof v === "string") property.push(`${id}:${v}`);
      else property_op.push(`${id}:${v.op}:${v.value}`);
    }
  }
  const hasDate = Boolean(f.date && (f.date.from || f.date.to));
  const assignee_types =
    !opts?.scope && config.tab === "members"
      ? ["member"]
      : !opts?.scope && config.tab === "employees"
        ? ["employee", "squad"]
        : undefined;
  return {
    ...(opts?.scope ? { scope: opts.scope } : {}),
    ...(f.status?.length ? { status: f.status } : {}),
    ...(f.priority?.length ? { priority: f.priority } : {}),
    ...(opts?.fixed?.assignee?.length
      ? { assignee: opts.fixed.assignee }
      : f.assignee?.length
        ? { assignee: f.assignee }
        : {}),
    ...(assignee_types ? { assignee_types } : {}),
    ...(opts?.fixed?.creator?.length
      ? { creator: opts.fixed.creator }
      : f.creator?.length
        ? { creator: f.creator }
        : {}),
    ...(opts?.fixed?.project?.length
      ? { project: opts.fixed.project }
      : f.project?.length
        ? { project: f.project }
        : {}),
    ...(f.project_status?.length ? { project_status: f.project_status } : {}),
    ...(f.label?.length ? { label: f.label } : {}),
    ...(!config.show_sub_issues ? { parent_id: "none" } : {}),
    ...(opts?.searchQuery?.trim() ? { q: opts.searchQuery.trim() } : {}),
    ...(hasDate && f.date?.field === "created" && f.date.from ? { created_from: f.date.from } : {}),
    ...(hasDate && f.date?.field === "created" && f.date.to ? { created_to: f.date.to } : {}),
    ...(hasDate && f.date?.field === "updated" && f.date.from ? { updated_from: f.date.from } : {}),
    ...(hasDate && f.date?.field === "updated" && f.date.to ? { updated_to: f.date.to } : {}),
    ...(hasDate ? { tz: localTimezoneOrUtc() } : {}),
    ...(f.working ? { working: true } : f.idle ? { idle: true } : {}),
    ...(f.subscribed ? { subscribed: true } : {}),
    ...(f.read_state?.length ? { read_state: f.read_state } : {}),
    ...(f.archived ? { archived: "include" as const } : {}),
    ...(property.length ? { property } : {}),
    ...(property_op.length ? { property_op } : {}),
  };
}

/**
 * Fetches server-computed `GET /team/v1/spaces/{spaceId}/issues/facets` strictly while the filter
 * menu is open (`enabled === true`) in Real mode, re-fetching on filter/list/subscription updates
 * and discarding stale or cross-account/cross-space responses cleanly via `AbortController`.
 */
export function keepIssueFacets(
  ask: () => { enabled: boolean; spaceId: string; query: TeamIssueFacetsQuery } | null,
): () => TeamIssueFacets | null {
  const scopeKey = computed(() => {
    const req = ask();
    return `${connectionMode()}:${credentials()?.userId ?? ""}:${req?.spaceId ?? ""}`;
  });
  const cached = linkedSignal<TeamIssueFacets | null>(() => {
    void scopeKey();
    return null;
  });

  const requestSpec = computed(() => {
    if (connectionMode() !== "real") return null;
    const req = ask();
    if (!req || !req.enabled || !req.spaceId) return null;
    const qs = buildIssueFacetsQueryString(req.query);
    return { spaceId: req.spaceId, query: req.query, key: `${req.spaceId}${qs}` };
  });

  let seq = 0;
  effect(() => {
    const spec = requestSpec();
    const creds = credentials();
    void [issueListTurn(), subscriptionTurn()];
    if (!spec || !creds) return;
    const mine = ++seq;
    const owner = captureAccountOwnership(creds);
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    queueMicrotask(() => {
      if (mine !== seq || !isAccountOwnershipCurrent(owner)) return;
      fetchSpaceIssueFacets(
        creds,
        spec.spaceId,
        spec.query,
        refreshCurrentCredentials,
        controller ? { signal: controller.signal } : undefined,
      ).then(
        (res) => {
          if (mine !== seq || !isAccountOwnershipCurrent(owner)) return;
          if (untracked(requestSpec)?.spaceId !== spec.spaceId) return;
          cached.set(res.facets);
        },
        (err) => {
          if (mine !== seq || isTeamRequestCanceledError(err) || !isAccountOwnershipCurrent(owner)) return;
          reportSilentError("team.issueFacets", err);
        },
      );
    });
    return () => {
      seq += 1;
      controller?.abort();
    };
  });

  return () => {
    const spec = requestSpec();
    return spec ? cached() : null;
  };
}
