/**
 * [INPUT]:  What `git log` printed in `GIT_GRAPH_FORMAT`.
 * [OUTPUT]: The commits with their branches and tags, and where each is drawn: its lane, and the lines that cross its row.
 * [POS]:    `src/protocol/`, pure. Upstream: `main/git-review/graphReader.ts`, `features/git/gitGraphLayout.ts`.
 */

export const GIT_GRAPH_FORMAT = "%H%x00%P%x00%an%x00%at%x00%s%x00%D%x1e";

export interface GitGraphRef {
  kind: "head" | "branch" | "tag" | "remote";
  name: string;
}

export interface GitGraphCommit {
  hash: string;
  parents: string[];
  refs: GitGraphRef[];
  subject: string;
  authorName: string;
  /** Epoch ms; 0 when unknown. */
  at: number;
}

const OID = /^[0-9a-f]{40,64}$/i;

export function parseGitGraphRefs(raw: string): GitGraphRef[] {
  const refs = new Map<string, GitGraphRef>();
  const add = (kind: GitGraphRef["kind"], name: string) => refs.set(`${kind}:${name}`, { kind, name });
  for (const part of raw.split(",").map((item) => item.trim()).filter(Boolean)) {
    const [, current] = /^HEAD -> (.+)$/.exec(part) ?? [];
    const [, tag] = /^(?:tag: |refs\/tags\/)(.+)$/.exec(part) ?? [];
    if (part === "HEAD" || current) add("head", "HEAD");
    if (current) add("branch", current);
    else if (tag) add("tag", tag);
    else if (part.startsWith("refs/heads/")) add("branch", part.slice("refs/heads/".length));
    else if (part.startsWith("refs/remotes/")) add("remote", part.slice("refs/remotes/".length));
    else if (part !== "HEAD") add(part.includes("/") ? "remote" : "branch", part);
  }
  return [...refs.values()];
}

export function parseGitGraphLog(stdout: string): GitGraphCommit[] {
  return stdout.split("\x1e").flatMap((record) => {
    const [hash = "", parents = "", authorName = "", at = "", subject = "", refs = ""] = record.trim().split("\0");
    if (!OID.test(hash)) return [];
    return [
      {
        hash,
        parents: parents.split(" ").filter((parent) => OID.test(parent)),
        refs: parseGitGraphRefs(refs),
        subject,
        authorName,
        at: Number.parseInt(at, 10) * 1000 || 0,
      },
    ];
  });
}

export const GRAPH_ROW_HEIGHT = 42;
const LANE_GAP = 18;
const LANE_PADDING = 16;
const NODE_TOP = 20;

/** From a commit to one of its parents that is listed too. */
export interface GraphEdge {
  child: number;
  parent: number;
  childHash: string;
  parentHash: string;
  fromLane: number;
  toLane: number;
}

export interface GraphRow {
  commit: GitGraphCommit;
  index: number;
  lane: number;
  /** The lines drawn in this row, also those that only pass through. */
  edges: GraphEdge[];
}

/** Gives every commit a lane: a branch keeps its own until it joins its parent's. */
export function layoutGitGraph(commits: readonly GitGraphCommit[]): { rows: GraphRow[]; width: number } {
  /** Which commit a lane waits for. */
  const lanes: Array<string | null> = [];
  const take = (hash: string, preferred: number | null): number => {
    const waiting = lanes.indexOf(hash);
    if (waiting >= 0) return waiting;
    const free = preferred !== null && lanes[preferred] === null ? preferred : lanes.indexOf(null);
    const lane = free >= 0 ? free : lanes.length;
    lanes[lane] = hash;
    return lane;
  };

  const indexOf = new Map<string, number>();
  commits.forEach((commit, index) => {
    if (!indexOf.has(commit.hash)) indexOf.set(commit.hash, index);
  });
  const rows = commits.map((commit, index): GraphRow => ({ commit, index, lane: 0, edges: [] }));
  for (const row of rows) {
    row.lane = take(row.commit.hash, null);
    lanes[row.lane] = null;
    row.commit.parents.forEach((parentHash, order) => {
      const toLane = take(parentHash, order === 0 ? row.lane : null);
      const parent = indexOf.get(parentHash);
      if (parent === undefined) return;
      const edge: GraphEdge = { child: row.index, parent, childHash: row.commit.hash, parentHash, fromLane: row.lane, toLane };
      for (let at = Math.min(row.index, parent); at <= Math.max(row.index, parent); at += 1) rows[at]!.edges.push(edge);
    });
  }
  return { rows, width: LANE_PADDING * 2 + Math.max(0, lanes.length - 1) * LANE_GAP };
}

export const graphLaneX = (lane: number): number => LANE_PADDING + lane * LANE_GAP;
/** Where a commit's dot is in the row `from`; other rows are above or below it. */
export const graphNodeY = (index: number, from: number): number => NODE_TOP + (index - from) * GRAPH_ROW_HEIGHT;

/** The two points that bend a line from one lane to another; `null` for a straight one. */
export function graphBend(x1: number, y1: number, x2: number, y2: number): number | null {
  if (x1 === x2) return null;
  const offset = Math.max(14, Math.abs(y2 - y1) * 0.38);
  return x2 > x1 ? y1 + offset : y2 - offset;
}

/** The commit in focus with its parents and children; `null` when none is. */
export function relatedCommits(rows: readonly GraphRow[], focus: string | null): Set<string> | null {
  if (!focus) return null;
  const related = new Set([focus]);
  for (const { commit } of rows) {
    if (commit.hash === focus) commit.parents.forEach((parent) => related.add(parent));
    else if (commit.parents.includes(focus)) related.add(commit.hash);
  }
  return related;
}

/** `12/23 17:40`, by the clock of this computer. */
export function graphDate(at: number): string {
  if (!at) return "";
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(date.getMonth() + 1)}/${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
