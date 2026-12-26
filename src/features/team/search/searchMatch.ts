/**
 * [INPUT]:  What was typed, and names of pages, commands, people, projects and issues.
 * [OUTPUT]: Which of them it means and in what order, as the server orders its own answers; the parts of a text to mark.
 * [POS]:    `src/features/team/search/`, no parts of the interface. Upstream: `search/TeamSearch.tsx`, `search/localSearch.ts`.
 */
import type { TeamIssueSummary, TeamProjectDetail, TeamSpaceMember } from "../../../transport/types";
import type { TeamSpaceSearchIssueHit, TeamSpaceSearchProjectHit } from "../../../transport/team/spacesApi";
import { matchesPinyin } from "../../../utils/pinyin";

const LOCAL_LIMIT = 20;
const MEMBER_LIMIT = 10;
const NUMBER = /^(?:[a-z][a-z0-9]*-|#)?(\d{1,9})$/i;
/** What is being done comes first, what was dropped last. */
const CATEGORY_RANK: Record<string, number> = { started: 0, unstarted: 1, done: 2, closed: 3 };

/** The name anywhere, or by pinyin; one of the other words only from its start. `query` in small letters. */
export function matchesRow(label: string, words: readonly string[], query: string): boolean {
  return label.toLowerCase().includes(query) || words.some((word) => word.startsWith(query)) || matchesPinyin(label, query);
}

/** 1 for the whole title, 2 at its start, 3 inside, 4 for all words somewhere; 0 for none. */
function titleRank(title: string, query: string): number {
  const text = title.toLowerCase();
  if (text === query) return 1;
  if (text.startsWith(query)) return 2;
  if (text.includes(query)) return 3;
  return query.split(/\s+/).every((word) => text.includes(word)) ? 4 : 0;
}

export function searchLocalIssues(issues: readonly TeamIssueSummary[], query: string): TeamSpaceSearchIssueHit[] {
  const number = NUMBER.exec(query)?.[1];
  return issues
    .flatMap((issue) => {
      const byNumber = number !== undefined && issue.identifier.endsWith(`-${number}`);
      const rank = byNumber ? 0.5 : titleRank(issue.title, query);
      if (!rank || issue.archived_at) return [];
      const category = issue.status_category ?? "";
      return [{ issue, key: [category === "closed" && rank > 1 ? 1 : 0, rank, CATEGORY_RANK[category] ?? 4, -(Date.parse(issue.updated_at) || 0)] }];
    })
    .sort((a, b) => a.key.map((value, index) => value - b.key[index]!).find((difference) => difference !== 0) ?? 0)
    .slice(0, LOCAL_LIMIT)
    .map(({ issue }) => issue);
}

export function searchLocalProjects(projects: readonly TeamProjectDetail[], query: string): TeamSpaceSearchProjectHit[] {
  return projects
    .map((project) => ({ project, rank: titleRank(project.name, query) }))
    .filter(({ project, rank }) => rank > 0 && !project.archived_at)
    .sort((a, b) => Number(a.project.status === "cancelled" && a.rank > 1) - Number(b.project.status === "cancelled" && b.rank > 1) || a.rank - b.rank)
    .slice(0, LOCAL_LIMIT)
    .map(({ project }) => ({ id: project.id, title: project.name, status: project.status }));
}

/** Dropped issues and projects go to the end, unless exactly they were asked for. */
export function isDropped(hit: { title: string; status_category?: string | null; status?: string; identifier?: string }, query: string): boolean {
  if (hit.status_category !== "closed" && hit.status !== "cancelled") return false;
  const id = hit.identifier?.toLowerCase();
  return hit.title.trim().toLowerCase() !== query && id !== query && !(id && /^\d+$/.test(query) && id.endsWith(`-${query}`));
}

/** All of them for "members" and the like, else those with this name, login or role. */
export function filterMembers(members: readonly TeamSpaceMember[], query: string): TeamSpaceMember[] {
  const all = (query.length >= 3 && ["members", "people", "users", "team"].some((word) => word.startsWith(query))) || "成员".startsWith(query);
  const fits = (member: TeamSpaceMember) =>
    matchesRow(member.display_name || member.username, [], query) || member.username.toLowerCase().includes(query) || (query.length >= 3 && member.role.startsWith(query));
  return members.filter((member) => member.kind !== "ai" && (all || fits(member))).slice(0, MEMBER_LIMIT);
}

/** The better the name fits, the higher; `all` keeps those that do not fit too. */
export function viewRank(label: string, query: string, all: boolean): number {
  const name = label.toLowerCase();
  if (name === query) return 4;
  if (name.startsWith(query)) return 3;
  return matchesRow(label, [], query) ? 2 : all ? 1 : 0;
}

/** The text in pieces; those that were typed are marked: the whole of it, or each word. */
export function markParts(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const wanted = query.trim();
  if (!wanted) return [{ text, hit: false }];
  const pattern = [...new Set([wanted, ...wanted.split(/\s+/)])].map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return text
    .split(new RegExp(`(${pattern})`, "gi"))
    .map((part, index) => ({ text: part, hit: index % 2 === 1 }))
    .filter((part) => part.text !== "");
}

/** Mentions in a title as they are read: `[@Ann](mention://…)` is "@Ann". */
export const plainTitle = (title: string): string => title.replace(/\[([^\]]*)\]\(mention:\/\/[^)]*\)/g, "$1");
