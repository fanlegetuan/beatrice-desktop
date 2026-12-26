/**
 * [INPUT]:  The files an agent has written while learning a skill.
 * [OUTPUT]: `readProposal`: the one skill in them, checked, or why there is none; `compareSkill`: what it changes of the one installed.
 * [POS]:    `src/agent/`, pure. Upstream: `learn-host/{staging,stagingValidation.pure}.ts`, `skillhub/{packageIgnore,frontmatterValidation}.ts`.
 */
import { redactSensitive } from "./upstream/learnRedaction";
import { isSensitiveCredentialPath } from "./upstream/sensitivePaths";

const NOISE: ReadonlySet<string> = new Set([".claude", ".agents", ".codex", ".git", ".hg", ".svn", ".venv", "node_modules", "__macosx", "claude.md", "agents.md", ".ds_store", "_reference"]);
export const MOST_FILES = 200;
const MOST_BYTES = 20 * 1024 * 1024;

export interface SkillFile {
  path: string;
  bytes: Uint8Array;
}

export interface Proposal {
  name: string;
  /** Below the folder of the skill. */
  files: SkillFile[];
  /** Kinds of what looks like a secret in it. */
  warnings: string[];
}

/** Never part of a skill, wherever it lies. */
export const isLeftOut = (path: string): boolean => path.split("/").some((part) => NOISE.has(part.toLowerCase()) || part.startsWith("._")) || isSensitiveCredentialPath(`/${path}`);

/** `null` for what is not text. */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.length > 1024 * 1024 || bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Reject non-UTF-8 binary files; only plain text files are included in proposals.
    return null;
  }
}

const fieldOf = (head: string, name: string): string => {
  const [, value = "", rest = ""] = new RegExp(`^${name}:[ \\t]*(.*)((?:\\n[ \\t]+.*)*)`, "m").exec(head) ?? [];
  const folded = /^[>|][+-]?$/.test(value.trim()) ? rest : `${value}${rest}`;
  return folded.replace(/\s+/g, " ").trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
};

export function readProposal(files: readonly SkillFile[]): Proposal | { reason: string } {
  const kept = files.filter((file) => !isLeftOut(file.path) && file.path.includes("/"));
  const folders = [...new Set(kept.map((file) => file.path.split("/")[0]!))];
  if (folders.length === 0) return { reason: "the agent produced no skill directory" };
  if (folders.length > 1) return { reason: `expected exactly one skill directory, got ${folders.length}` };
  const own = kept.map((file) => ({ ...file, path: file.path.slice(folders[0]!.length + 1) }));
  const main = own.find((file) => file.path === "SKILL.md");
  const text = main ? textOf(main.bytes) : null;
  if (!text) return { reason: "SKILL.md missing in proposal directory" };
  const head = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]?.replace(/\r/g, "");
  const name = head ? fieldOf(head, "name") : "";
  if (!head || !fieldOf(head, "description")) return { reason: "SKILL.md frontmatter invalid — name and description are required" };
  if (!/^[a-z0-9][a-z0-9-]{0,199}$/.test(name)) return { reason: `frontmatter name "${name}" invalid — expected lowercase [a-z0-9-], starting with a letter or digit` };
  if (own.length > MOST_FILES) return { reason: `too many files: ${own.length} (limit ${MOST_FILES})` };
  if (own.reduce((sum, file) => sum + file.bytes.length, 0) > MOST_BYTES) return { reason: `proposal too large (limit ${MOST_BYTES} bytes)` };
  const warnings = new Set(own.flatMap((file) => redactSensitive(textOf(file.bytes) ?? "").categories));
  return { name, files: own.sort((a, b) => (a.path < b.path ? -1 : 1)), warnings: [...warnings] };
}

export interface SkillFileChange {
  path: string;
  kind: "added" | "removed" | "changed";
  before: string;
  after: string;
}

/** Installing replaces the whole folder: what the new one does not have is gone. */
export function compareSkill(installed: ReadonlyMap<string, string>, proposal: Proposal): SkillFileChange[] {
  const next = new Map(proposal.files.map((file) => [file.path, textOf(file.bytes) ?? `(${file.bytes.length} B)`]));
  const paths = [...new Set([...installed.keys(), ...next.keys()])].sort();
  return paths.flatMap((path) => {
    const [before, after] = [installed.get(path), next.get(path)];
    if (before === after) return [];
    return [{ path, kind: before === undefined ? "added" : after === undefined ? "removed" : "changed", before: before ?? "", after: after ?? "" } satisfies SkillFileChange];
  });
}
