/**
 * [INPUT]:  What is typed for a digital employee, its record on the server, what the AI proposes.
 * [OUTPUT]: The form's values as the server takes them, what still keeps it from being made, and the form kept on this
 *           computer until the employee is made.
 * [POS]:    `src/features/team/employees/`, no parts of the interface. Upstream: `employees/types.ts`, `employees/manualDraft.ts`.
 */
import { Storage } from "nsh";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { scopedStorageKey } from "../../../state/persistence";
import type { TeamEmployeePatchInput } from "../../../transport/team/employeesChatsApi";
import type { AgentEngine, TeamEmployeeDetail, TeamEmployeeStarter } from "../../../transport/types";
import { concurrencyValid, identityTooLong } from "../employeesChatModel";

export type WireEngine = "claude" | "codex";
export type EmployeeAccess = "private" | "space" | "members";
export const EMPLOYEE_ACCESS = ["private", "space", "members"] as const;
export const EMPLOYEE_TOOLS = ["memory_enabled", "ssh_enabled", "docs_enabled", "host_enabled"] as const;
export type EmployeeTool = (typeof EMPLOYEE_TOOLS)[number];

/** The form, with the names of the server: the AI's drafts have the same. */
export interface EmployeeDraft {
  name: string;
  avatar: string;
  description: string;
  instructions: string;
  starters: TeamEmployeeStarter[];
  engine: WireEngine;
  model: string;
  effort: string;
  access: EmployeeAccess;
  access_members: string[];
  memory_enabled: boolean;
  ssh_enabled: boolean;
  docs_enabled: boolean;
  host_enabled: boolean;
  max_concurrent: number;
  allow_manage_employees: boolean;
  skill_ids: string[];
}

export const EMPTY_DRAFT: EmployeeDraft = {
  name: "",
  avatar: "",
  description: "",
  instructions: "",
  starters: [],
  engine: "claude",
  model: "",
  effort: "",
  access: "private",
  access_members: [],
  memory_enabled: true,
  ssh_enabled: true,
  docs_enabled: true,
  host_enabled: true,
  max_concurrent: 6,
  allow_manage_employees: false,
  skill_ids: [],
};

export const agentEngine = (engine: WireEngine): AgentEngine => (engine === "codex" ? "codex" : "claude-code");
export const nameOf = (employee: Pick<TeamEmployeeDetail, "name" | "display_name">): string => employee.display_name || employee.name;
export const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Names are unique in a space, archived employees included. */
export const nameTaken = (employees: readonly TeamEmployeeDetail[], name: string, own?: string): boolean =>
  Boolean(name.trim()) && employees.some((other) => other.id !== own && sameName(nameOf(other), name));

export function draftOf(employee: TeamEmployeeDetail): EmployeeDraft {
  return {
    name: nameOf(employee),
    avatar: employee.avatar ?? "",
    description: employee.description ?? "",
    instructions: employee.instructions ?? "",
    starters: (employee.starters ?? []).map(({ label, prompt }) => ({ label, prompt })),
    engine: employee.engine === "codex" ? "codex" : "claude",
    model: employee.model,
    effort: employee.effort ?? "",
    access: employee.access ?? "space",
    access_members: [...(employee.access_members ?? [])],
    memory_enabled: employee.memory_enabled ?? true,
    ssh_enabled: employee.ssh_enabled ?? true,
    docs_enabled: employee.docs_enabled ?? true,
    host_enabled: employee.host_enabled ?? true,
    max_concurrent: employee.max_concurrent ?? 6,
    allow_manage_employees: employee.allow_manage_employees ?? false,
    skill_ids: (employee.skills ?? []).map((skill) => skill.id),
  };
}

/** A copy starts as the original, without its face and without the right to manage others. */
export const copyOf = (employee: TeamEmployeeDetail, suffix: string): EmployeeDraft => ({
  ...draftOf(employee),
  name: `${nameOf(employee)}${suffix}`,
  avatar: "",
  allow_manage_employees: false,
});

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** What of a draft can be used: it comes from the server, the AI or an older version of the app. */
export function readDraft(raw: unknown): Partial<EmployeeDraft> {
  if (!raw || typeof raw !== "object") return {};
  const from = raw as Record<string, unknown>;
  const out: Partial<EmployeeDraft> = {};
  for (const key of ["name", "avatar", "description", "instructions", "model", "effort"] as const) {
    if (typeof from[key] === "string") out[key] = from[key];
  }
  for (const key of [...EMPLOYEE_TOOLS, "allow_manage_employees"] as const) {
    if (typeof from[key] === "boolean") out[key] = from[key];
  }
  if (from.engine === "claude" || from.engine === "codex") out.engine = from.engine;
  if (EMPLOYEE_ACCESS.some((level) => level === from.access)) out.access = from.access as EmployeeAccess;
  if (Array.isArray(from.access_members)) out.access_members = strings(from.access_members);
  if (Array.isArray(from.skill_ids)) out.skill_ids = strings(from.skill_ids);
  if (typeof from.max_concurrent === "number") out.max_concurrent = from.max_concurrent;
  if (Array.isArray(from.starters)) {
    out.starters = from.starters
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({ label: typeof item.label === "string" ? item.label : "", prompt: typeof item.prompt === "string" ? item.prompt : "" }))
      .slice(0, 3);
  }
  return out;
}

const trimmedStarters = (starters: readonly TeamEmployeeStarter[]): TeamEmployeeStarter[] =>
  starters.map(({ label, prompt }) => ({ label: label.trim(), prompt: prompt.trim() })).filter(({ label, prompt }) => label && prompt);

/** What a page of the settings saves; the other fields are left alone. */
export type SettingsPart = "general" | "access" | "tools";

export function settingsPatch(draft: EmployeeDraft, part: SettingsPart, mayManageOthers: boolean): TeamEmployeePatchInput {
  if (part === "access") return { access: draft.access, access_members: draft.access === "members" ? draft.access_members : [] };
  if (part === "tools") {
    return {
      memory_enabled: draft.memory_enabled,
      ssh_enabled: draft.ssh_enabled,
      docs_enabled: draft.docs_enabled,
      host_enabled: draft.host_enabled,
      ...(mayManageOthers ? { allow_manage_employees: draft.allow_manage_employees } : {}),
    };
  }
  return {
    name: draft.name.trim(),
    avatar: draft.avatar,
    description: draft.description.trim(),
    starters: trimmedStarters(draft.starters),
    engine: agentEngine(draft.engine),
    model: draft.model,
    effort: draft.effort,
    max_concurrent: draft.max_concurrent,
  };
}

export type Missing = "needName" | "nameTaken" | "fixLimits" | "needAvatar" | "needModel";

/** The first thing that keeps the employee from being made. */
export function missingFrom(draft: EmployeeDraft, taken: boolean): Missing | null {
  if (!draft.name.trim()) return "needName";
  if (taken) return "nameTaken";
  if (identityTooLong(draft) || !concurrencyValid(draft.max_concurrent)) return "fixLimits";
  if (!draft.avatar) return "needAvatar";
  return draft.model ? null : "needModel";
}

/** Skills may have been deleted since the draft was kept. */
export function withoutLostSkills(draft: EmployeeDraft, existing: readonly string[]): EmployeeDraft {
  const kept = draft.skill_ids.filter((id) => existing.includes(id));
  return kept.length === draft.skill_ids.length ? draft : { ...draft, skill_ids: kept };
}

/** Takes over what changed elsewhere, but not over what was changed here. */
export function mergedDraft(shown: EmployeeDraft, before: EmployeeDraft, after: EmployeeDraft, own: ReadonlySet<string> = new Set()): EmployeeDraft {
  const next: Record<string, unknown> = { ...shown };
  for (const key of Object.keys(after) as Array<keyof EmployeeDraft>) {
    if (!own.has(key) && JSON.stringify(shown[key]) === JSON.stringify(before[key])) next[key] = after[key];
  }
  return next as unknown as EmployeeDraft;
}

// ---------------------------------------------------------------------------
// The form that was filled by hand, kept until the employee is made
// ---------------------------------------------------------------------------

const keyOf = (spaceId: string): string | null => scopedStorageKey(`team.employeeDraft.v1.${spaceId}`);

/** A model is chosen by itself, so that it does not count. */
function untouched(draft: EmployeeDraft): boolean {
  return (
    draft.name === EMPTY_DRAFT.name &&
    draft.avatar === EMPTY_DRAFT.avatar &&
    draft.description === EMPTY_DRAFT.description &&
    draft.instructions === EMPTY_DRAFT.instructions &&
    draft.starters.length === 0 &&
    draft.engine === EMPTY_DRAFT.engine &&
    draft.access === EMPTY_DRAFT.access &&
    draft.access_members.length === 0 &&
    draft.memory_enabled === EMPTY_DRAFT.memory_enabled &&
    draft.ssh_enabled === EMPTY_DRAFT.ssh_enabled &&
    draft.docs_enabled === EMPTY_DRAFT.docs_enabled &&
    draft.host_enabled === EMPTY_DRAFT.host_enabled &&
    draft.max_concurrent === EMPTY_DRAFT.max_concurrent &&
    draft.allow_manage_employees === EMPTY_DRAFT.allow_manage_employees &&
    draft.skill_ids.length === 0
  );
}

export async function loadKeptDraft(spaceId: string): Promise<EmployeeDraft | null> {
  const key = keyOf(spaceId);
  if (!key) return null;
  try {
    const raw = await Storage.getItem(key);
    return raw ? { ...EMPTY_DRAFT, ...readDraft(JSON.parse(raw)) } : null;
  } catch (err) {
    reportSilentError("team.employeeDraft.load", err);
    return null;
  }
}

/** `null` forgets it. */
export async function keepDraft(spaceId: string, draft: EmployeeDraft | null): Promise<void> {
  const key = keyOf(spaceId);
  if (!key) return;
  try {
    if (!draft || untouched(draft)) await Storage.removeItem(key);
    else await Storage.setItem(key, JSON.stringify(draft));
  } catch (err) {
    reportSilentError("team.employeeDraft.save", err);
  }
}
