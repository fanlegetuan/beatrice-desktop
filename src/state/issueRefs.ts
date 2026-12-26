/**
 * [INPUT]:  Text of a team space or a reply in Solo, which names issues as `ABC-12`.
 * [OUTPUT]: `teamTextLinks`, `soloTextLinks`: the text with those that exist, and everyone and everything mentioned, as links (`mention://…`)
 *           for `openTeamMention`. An issue that is not among those loaded, an archived one say, is asked for once. What a link shows
 *           by itself, the title, is taken out of the text beside it. `issueOfNumber`: the issue of one number.
 * [POS]:    `src/state/`. Upstream: `issues/issueRefs.ts`, `issues/mentions.tsx`.
 */
import { computed, signal, untracked } from "nsh";
import { findIssueByIdentifier } from "../transport/team/issuesApi";
import { activeSpaceId, connectionMode, credentials, refreshCurrentCredentials, registerAccountResetHook, spaces } from "./app/coreSignals";
import { reportSilentError } from "./diagnosticsStore";
import { openTeamThing, type TeamThing } from "./teamPlaces";
import { openTeamRef, teamRef, type TeamRefKind } from "./teamRefs";
import { spaceIssues } from "./teamStore";

const IDENTIFIER = /(?<![A-Za-z0-9_-])([A-Z][A-Z0-9]*-\d+)(?![A-Za-z0-9_-])/g;
/** Code, formulas, links, tags and addresses: what stands there is no mention. */
const SKIPPED = [
  /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm,
  /\$\$[\s\S]*?\$\$/g,
  /(?<!\$)\$(?!\$)[^$\n]+\$(?!\$)/g,
  /(?<!`)`(?!`)[^`\n]+`(?!`)/g,
  /!?\[[^\]\n]*\]\([^)\n]*\)/g,
  /!?\[[^\]\n]*\]\[[^\]\n]*\]/g,
  /<[^>\n]+>/g,
  /\b(?:https?:\/\/|www\.)[^\s<>)\]]+/g,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
];
const MOST = 30;
const ASK_AGAIN_MS = 30_000;

export function findIssueIdentifiers(text: string): Array<{ identifier: string; from: number; to: number }> {
  if (!/[A-Z][A-Z0-9]*-\d/.test(text)) return [];
  const skipped = SKIPPED.flatMap((rule) => [...text.matchAll(rule)].map((m) => [m.index, m.index + m[0].length] as const));
  return [...text.matchAll(IDENTIFIER)].flatMap((m) => {
    const from = m.index;
    const to = from + m[0].length;
    const [before, after] = [text[from - 1], text[to]];
    // `ABC-1.ts`, `FOO-1/bar`: parts of a path.
    const inPath = before === "/" || before === "." || after === "/" || (after === "." && /[A-Za-z0-9]/.test(text[to + 1] ?? ""));
    return inPath || skipped.some(([start, end]) => from < end && to > start) ? [] : [{ identifier: m[0], from, to }];
  });
}

const loaded = computed(() => new Map(spaceIssues().map((issue) => [issue.identifier, issue.id])));
/** By space and number; `null` while asked for or not there. */
const asked = signal<ReadonlyMap<string, string | null>>(new Map());
const askedAt = new Map<string, number>();

registerAccountResetHook(() => {
  asked.set(new Map());
  askedAt.clear();
});

function idIn(spaceId: string, identifier: string): string | null {
  const here = spaceId === activeSpaceId() ? loaded().get(identifier) : undefined;
  if (here) return here;
  const key = `${spaceId}:${identifier}`;
  const known = asked().get(key);
  if (known) return known;
  const creds = untracked(credentials);
  if (!spaceId || !creds || untracked(connectionMode) !== "real" || Date.now() - (askedAt.get(key) ?? 0) < ASK_AGAIN_MS) return null;
  askedAt.set(key, Date.now());
  void findIssueByIdentifier(creds, spaceId, identifier, refreshCurrentCredentials).then(
    (id) => id && asked.update((all) => new Map(all).set(key, id)),
    (err) => reportSilentError("team.issueRefs", err),
  );
  return null;
}

/** For a number that was just written. `null`: there is no such issue in the space, or it cannot be told now. */
export async function issueOfNumber(spaceId: string, identifier: string): Promise<string | null> {
  const known = (spaceId === activeSpaceId() ? loaded().get(identifier) : undefined) ?? asked().get(`${spaceId}:${identifier}`);
  if (known) return known;
  // `UTF-8` is none.
  const prefix = spaces().find((space) => space.id === spaceId)?.issue_prefix;
  const creds = credentials();
  if ((prefix && !identifier.startsWith(`${prefix}-`)) || !creds || connectionMode() !== "real") return null;
  try {
    return await findIssueByIdentifier(creds, spaceId, identifier, refreshCurrentCredentials);
  } catch (err) {
    reportSilentError("team.issueRefs", err);
    return null;
  }
}

export function linkIssueIdentifiers(text: string, find: (identifier: string) => string | null): string {
  let out = "";
  let last = 0;
  for (const { identifier, from, to } of findIssueIdentifiers(text).slice(0, MOST)) {
    const id = find(identifier);
    if (!id) continue;
    out += `${text.slice(last, from)}[${identifier}](mention://issue/${id})`;
    last = to;
  }
  return out + text.slice(last);
}

const REFERENCE = /\[[^\]\n]*\]\(mention:\/\/(issue|project|goal)\/([0-9A-Za-z_-]+)\)/g;
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PUNCTUATION = "\\s|，。,.;；:：!！?？、";
const AFTER = `(?=$|[${PUNCTUATION})）\\]」』”"*])`;
const BEFORE = `(?:^|(?<=[${PUNCTUATION}(（\\[「『“"*]))`;
const BETWEEN = "[ \\t]*(?:[：:\\-–—][ \\t]*)?";
const WRAPS = [["", ""], ["（", "）"], ["(", ")"], ["「", "」"], ["『", "』"], ["“", "”"], ['"', '"'], ["《", "》"], ["**", "**"]] as const;

/** `ABC-12: Title`, `Title (ABC-12)`: the link shows the title already. Only the very same words go. */
export function dropEchoedTitles(text: string, titleOf: (kind: TeamRefKind, id: string) => string | undefined): string {
  let out = "";
  let last = 0;
  for (const link of text.matchAll(REFERENCE)) {
    const end = link.index + link[0].length;
    let before = text.slice(last, link.index);
    let next = end;
    const title = titleOf(link[1] as TeamRefKind, link[2]!)?.trim();
    if (title) {
      const words = literal(title);
      const lead = new RegExp(`${BEFORE}${words}[ \\t]*([（(]|[：:\\-–—][ \\t]*)$`).exec(before);
      const wrapped = lead !== null && /[（(]/.test(lead[1]!);
      const closing = wrapped ? /^[ \t]*[)）]/.exec(text.slice(end)) : null;
      if (lead && (!wrapped || closing)) {
        before = before.slice(0, lead.index);
        next += closing?.[0].length ?? 0;
      } else {
        for (const [open, close] of WRAPS) {
          const echo = new RegExp(`^${BETWEEN}${literal(open)}${words}${literal(close)}${close ? "" : AFTER}`).exec(text.slice(end));
          if (!echo) continue;
          next += echo[0].length;
          break;
        }
      }
    }
    out += before + link[0];
    last = next;
  }
  return out + text.slice(last);
}

const linked = (text: string, find: (identifier: string) => string | null): string => dropEchoedTitles(linkIssueIdentifiers(text, find), (kind, id) => teamRef(kind, id)?.title);

/** Precomputed map of unambiguous space `issue_prefix` -> `spaceId` plus fast pre-check regex. */
const uniquePrefixIndex = computed(() => {
  const counts = new Map<string, number>();
  const all = spaces();
  for (const s of all) {
    if (!s.issue_prefix) continue;
    counts.set(s.issue_prefix, (counts.get(s.issue_prefix) ?? 0) + 1);
  }
  const map = new Map<string, string>();
  const prefixes: string[] = [];
  for (const s of all) {
    if (s.issue_prefix && counts.get(s.issue_prefix) === 1) {
      map.set(s.issue_prefix, s.id);
      prefixes.push(literal(s.issue_prefix));
    }
  }
  const quickRe =
    prefixes.length > 0
      ? new RegExp(`(?:${prefixes.join("|")})-\\d|mention://`)
      : null;
  return { map, quickRe };
});

/** The space whose issues begin so, if there is only one. */
export function spaceOfPrefix(all: ReadonlyArray<{ id: string; issue_prefix: string }>, prefix: string): string | null {
  const [one, another] = all.filter((space) => space.issue_prefix === prefix);
  return one && !another ? one.id : null;
}

/** For replies in Solo, which belong to no space: the number of an issue names it. */
export const soloTextLinks = (text: string): string => {
  const { map, quickRe } = uniquePrefixIndex();
  if (quickRe ? !quickRe.test(text) : !text.includes("mention://")) return text;
  return linked(text, (identifier) => {
    const spaceId = map.get(identifier.slice(0, identifier.lastIndexOf("-")));
    return spaceId ? idIn(spaceId, identifier) : null;
  });
};

export const teamTextLinks = (text: string): string => {
  if (!/[A-Z][A-Z0-9]*-\d|mention:\/\/|slash:\/\//.test(text)) return text;
  return linked(text, (identifier) => idIn(activeSpaceId(), identifier))
    // Everybody is no one's page.
    .replace(/\[@?([^\]\n]+?)\]\(mention:\/\/all\/[0-9A-Za-z_-]+\)/g, "**@$1**")
    .replace(/\[\/((?:[^\]\\]|\\.)+)\]\(slash:\/\/skill\/[0-9A-Za-z_-]+\)/g, "`/$1`");
};

const MENTION = /^mention:\/\/(member|employee|squad|issue|project|goal|autopilot)\/([0-9A-Za-z_-]+)$/;

export function teamMention(url: string): { kind: TeamThing; id: string } | null {
  const [, kind, id] = MENTION.exec(url) ?? [];
  return kind && id ? { kind: kind as TeamThing, id } : null;
}

export const isTeamMention = (url: string): boolean => MENTION.test(url);

const isReference = (kind: TeamThing): kind is TeamRefKind => kind === "issue" || kind === "project" || kind === "goal";

export function openTeamMention(url: string): void {
  const named = teamMention(url);
  if (!named) return;
  if (isReference(named.kind) && teamRef(named.kind, named.id)) openTeamRef(named.kind, named.id);
  else openTeamThing(named.kind, named.id);
}
