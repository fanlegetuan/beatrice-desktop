/**
 * [INPUT]:  A space, and what is to become a skill of it: a text, a link, folders, archives, skills of this computer, of the user's own
 *           home on the server or of an employee's workplace.
 * [OUTPUT]: `createSkill`, `importFromUrl`, `importUploaded`, `importInstalled`; `uploadSkillFolder`, `uploadSkillArchive`; `soloSkills`,
 *           `employeeSkills`; `showNewSkills`; `skillProblem`, what went wrong in words. Without a server a skill of that name is made up.
 * [POS]:    `src/state/`. Upstream: `features/team/skills/{CreateSkillDialog.tsx,skills.ts}`, `main/team/ipc.ts` (`uploadFolderAsBlob`).
 */
import { tr } from "../i18n";
import { createSpaceSkill } from "../transport/team/orgApi";
import { fetchEmployeeLocalSkills } from "../transport/teamP1Client";
import { fetchMyServerLocalSkills, importSpaceLocalSkill, importSpaceSkill } from "../transport/teamP2/orgSpaceApi";
import { uploadTeamSpaceBlob } from "../transport/teamP2Client";
import type { AwbSessionCredentials } from "../transport/types";
import { messageOf } from "../utils/errors";
import { zipFolder, type ReadFolder } from "../utils/folderZip";
import { connectionMode, createSkillInSpace, credentials, refreshCurrentCredentials } from "./appStore";
import { reportSilentError } from "./diagnosticsStore";
import { refreshSpaceSkillsAction, selectedSkillId, spaceSkills } from "./teamStore";

/** What to do when the space has a skill of that name. */
export type OnConflict = "fail" | "overwrite" | "rename" | "skip";

export interface ImportedSkill {
  status: "created" | "updated" | "skipped";
  id?: string;
  name?: string;
}

/** A skill that can be copied into the space. */
export interface InstalledSkill {
  name: string;
  description: string;
  provider: string;
  path: string;
}

export type SkillHome = { mine: true } | { employee_id: string };

const server = (): AwbSessionCredentials | null => (connectionMode() === "real" ? credentials() : null);

async function madeUp(name: string, description = "", content = `# ${name}`): Promise<ImportedSkill> {
  const before = selectedSkillId();
  await createSkillInSpace(name, description, content);
  const made = spaceSkills()[0];
  // It opens what it made; the dialog decides that here.
  selectedSkillId.set(before);
  return { status: "created", id: made?.id, name };
}

const resultOf = (raw: { status: ImportedSkill["status"]; skill?: Record<string, unknown> }): ImportedSkill => ({
  status: raw.status,
  id: typeof raw.skill?.id === "string" ? raw.skill.id : undefined,
  name: typeof raw.skill?.name === "string" ? raw.skill.name : undefined,
});

export async function createSkill(spaceId: string, skill: { name: string; description: string; content: string }): Promise<ImportedSkill> {
  const creds = server();
  if (!creds) return madeUp(skill.name, skill.description, skill.content);
  const made = await createSpaceSkill(creds, spaceId, skill, refreshCurrentCredentials);
  return { status: "created", id: made.id, name: made.name };
}

export async function importFromUrl(spaceId: string, url: string, onConflict: OnConflict): Promise<ImportedSkill> {
  const creds = server();
  if (!creds) return madeUp(url.split("/").filter(Boolean).at(-1) ?? url, url);
  return resultOf(await importSpaceSkill(creds, spaceId, { url, on_conflict: onConflict }, refreshCurrentCredentials));
}

/** `blobId` is of `uploadSkillFolder` or `uploadSkillArchive`; it can be used again when the name was taken. */
export async function importUploaded(spaceId: string, blobId: string, name: string, onConflict: OnConflict): Promise<ImportedSkill> {
  const creds = server();
  if (!creds) return madeUp(name.replace(/\.(zip|skill)$/i, ""));
  return resultOf(await importSpaceSkill(creds, spaceId, { blob_id: blobId, on_conflict: onConflict }, refreshCurrentCredentials));
}

export async function importInstalled(spaceId: string, home: SkillHome, path: string, onConflict: OnConflict): Promise<ImportedSkill> {
  const creds = server();
  if (!creds) return madeUp(path.split("/").filter(Boolean).at(-1) ?? path);
  return resultOf(await importSpaceLocalSkill(creds, spaceId, { ...home, path, on_conflict: onConflict }, refreshCurrentCredentials));
}

export async function uploadSkillArchive(spaceId: string, filename: string, bytes: Uint8Array): Promise<string> {
  const creds = server();
  if (!creds) return filename;
  return (await uploadTeamSpaceBlob(creds, spaceId, { filename, contentType: "application/zip", bytes }, refreshCurrentCredentials)).id;
}

/** Caches: never of use to a team. */
const CACHES = new Set(["__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox"]);
/** As upstream has them (`FOLDER_ZIP_PROJECT_ARTIFACT_DIR_NAMES`). */
const BUILT = new Set(["build", "dist", "out", "target", "venv", ".venv", "coverage", ".cache", ".next", ".turbo", ".vite"]);

export async function uploadSkillFolder(spaceId: string, name: string, read: ReadFolder): Promise<{ blobId: string; skipped: string[] }> {
  const { bytes, skipped } = await zipFolder(read, CACHES, BUILT);
  return { blobId: await uploadSkillArchive(spaceId, `${name}.zip`, bytes), skipped };
}

const MADE_UP: InstalledSkill = { name: "demo-skill", description: "Example", provider: "claude", path: "skills/demo-skill" };

/** Those in the user's own home on the server. */
export async function soloSkills(): Promise<InstalledSkill[]> {
  const creds = server();
  return creds ? fetchMyServerLocalSkills(creds, refreshCurrentCredentials) : [MADE_UP];
}

export async function employeeSkills(employeeId: string): Promise<InstalledSkill[]> {
  const creds = server();
  if (!creds) return [MADE_UP];
  const list = await fetchEmployeeLocalSkills(creds, employeeId, refreshCurrentCredentials);
  return list.flatMap(({ name, description, provider, path }) => (path ? [{ name, description: description ?? "", provider: provider ?? "", path }] : []));
}

/** The list of the space with what was added. */
export async function showNewSkills(spaceId: string): Promise<void> {
  const creds = server();
  if (!creds) return;
  await refreshSpaceSkillsAction(creds, spaceId, refreshCurrentCredentials).catch((err) => reportSilentError("team.skills.added", err));
}

const codeOf = (err: unknown): string => (err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string" ? (err as { code: string }).code : "");

export const isNameTaken = (err: unknown): boolean => codeOf(err) === "team_skill_name_taken";

export function skillProblem(err: unknown): string {
  const code = codeOf(err);
  const message = messageOf(err);
  const text = code ? tr(`teamSkills.errors.${code}`, message) : message;
  // The server says which limit it was.
  return code === "team_skill_too_large" && message && message !== text ? `${text} ${message}` : text || tr("teamSkills.errors.generic");
}
