/**
 * [INPUT]:  The templates of the company and what was installed from them into a Team space.
 * [OUTPUT]: `teamTemplates` and `templateInstalls` with whether they could be read, the contents of one template, and
 *           publishing, taking back, installing and undoing.
 * [POS]:    `src/state/`. Upstream: `templates/model.ts` (`templatesApi`), `query/pageQueries.ts`.
 */
import { signal } from "nsh";
import { publishable, PUBLISH_KINDS, templateKind, type PreviewItem, type PublishKind, type Row, type TemplateContent } from "./models/teamTemplatesModel";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { teamRequest } from "../transport/team/core";
import { fetchTeamTemplates, installTeamTemplate, previewTeamTemplate, undoTeamTemplateInstall } from "../transport/team/spacesApi";
import {
  fetchSpaceTemplateInstalls,
  fetchTemplateDetailById,
  publishSpaceTemplate,
  publishTemplateNewVersion,
  withdrawPublishedTemplate,
} from "../transport/teamP2/orgSpaceApi";
import type { AwbSessionCredentials, ConnectionMode, TeamTemplateInstallRecord, TeamTemplateItem, TeamTemplateUndoResult } from "../transport/types";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import { spaceAutopilots, spaceEmployees, spaceSkills, spaceSquads } from "./teamStore";
import { spaceLabels, spaceQuickActions, spaceWorkflows } from "./teamSpaceSettingsStore";

export interface TemplateAccess {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  refreshToken: RefreshTokenFn;
}

export const teamTemplates = signal<TeamTemplateItem[]>([]);
/** `null` until the first answer; a message when reading failed. */
export const templatesState = signal<"loading" | "ready" | { error: string }>("loading");
export const templateInstalls = signal<TeamTemplateInstallRecord[]>([]);
export const templateInstallsError = signal<string | null>(null);

const messageOf = (err: unknown): string => (err instanceof Error && err.message ? err.message : String(err));

export function resetTemplates(): void {
  teamTemplates.set([]);
  templatesState.set("loading");
  templateInstalls.set([]);
  templateInstallsError.set(null);
}

export async function loadTeamTemplatesAction(mode: ConnectionMode, creds: AwbSessionCredentials | null, refreshToken: RefreshTokenFn): Promise<void> {
  if (mode === "demo" || !creds) {
    if (templatesState() !== "ready") templatesState.set("ready");
    return;
  }
  const account = captureAccountOwnership(creds);
  try {
    const list = await fetchTeamTemplates(creds, refreshToken);
    if (!isAccountOwnershipCurrent(account)) return;
    teamTemplates.set(list);
    templatesState.set("ready");
  } catch (err) {
    reportSilentError("templates.load", err);
    // What was read before stays.
    if (isAccountOwnershipCurrent(account) && templatesState() !== "ready") templatesState.set({ error: messageOf(err) });
  }
}

let installsSpace: string | null = null;

export async function loadTemplateInstalls({ mode, creds, refreshToken, spaceId }: TemplateAccess & { spaceId: string }): Promise<void> {
  if (installsSpace !== spaceId) {
    installsSpace = spaceId;
    if (mode === "real" && templateInstalls().length > 0) templateInstalls.set([]);
    if (templateInstallsError() !== null) templateInstallsError.set(null);
  }
  if (mode === "demo" || !creds) return;
  const account = captureAccountOwnership(creds);
  const current = () => installsSpace === spaceId && isAccountOwnershipCurrent(account);
  try {
    const rows = await fetchSpaceTemplateInstalls(creds, spaceId, refreshToken);
    if (!current()) return;
    templateInstalls.set(rows.map(installOf));
    templateInstallsError.set(null);
  } catch (err) {
    reportSilentError("templates.installs", err);
    if (current()) templateInstallsError.set(messageOf(err));
  }
}

function installOf(row: Row): TeamTemplateInstallRecord {
  return {
    id: String(row.id ?? ""),
    template_id: String(row.template_id ?? ""),
    template_name: String(row.template_name ?? ""),
    template_version: typeof row.template_version === "number" ? row.template_version : undefined,
    latest_version: typeof row.latest_version === "number" ? row.latest_version : undefined,
    installed_by_name: typeof row.installed_by_name === "string" ? row.installed_by_name : undefined,
    installed_at: String(row.created_at ?? ""),
    undone: row.status === "undone",
    items: Array.isArray(row.items)
      ? (row.items as Row[]).map((item) => ({ kind: String(item.kind ?? ""), id: String(item.id ?? ""), name: String(item.name ?? ""), present: item.present !== false }))
      : [],
  };
}

export interface TemplateDetail {
  name: string;
  description: string;
  content: TemplateContent;
  /** What was chosen in the space it comes from. */
  sourceIds: Partial<Record<string, string[]>>;
}

export async function readTemplate({ mode, creds, refreshToken }: TemplateAccess, template: TeamTemplateItem): Promise<TemplateDetail> {
  if (mode === "demo" || !creds) {
    return {
      name: template.name,
      description: template.description,
      sourceIds: {},
      content: {
        employees: [{ key: "e1", name: "QA 回归巡检员", description: "按清单走一遍回归。", skill_keys: ["s1"], env_keys: ["GITHUB_TOKEN"] }],
        skills: [{ key: "s1", name: "release-gate-checklist", description: "发版前逐项检查。" }],
      },
    };
  }
  const detail = await fetchTemplateDetailById(creds, template.id, refreshToken);
  return {
    name: String(detail.name ?? template.name),
    description: String(detail.description ?? ""),
    content: (detail.content ?? {}) as TemplateContent,
    sourceIds: (detail.source_ids ?? {}) as Partial<Record<string, string[]>>,
  };
}

const LIST_PATH: Record<PublishKind, string> = {
  employee: "employees",
  skill: "skills",
  squad: "squads",
  workflow: "workflows",
  quick_action: "quick-actions",
  label: "labels",
  skill_label: "labels?resource_type=skill",
  view: "issue-views",
  autopilot: "autopilots",
};

/** Everything of a space that can go into a template. Fails when one of the lists cannot be read. */
export async function readPublishLists({ mode, creds, refreshToken, spaceId }: TemplateAccess & { spaceId: string }): Promise<Record<PublishKind, Row[]>> {
  const demo = (): Record<PublishKind, Row[]> => ({
    employee: spaceEmployees().map((employee) => ({ ...employee, name: employee.display_name })),
    skill: spaceSkills().map((skill) => ({ ...skill })),
    squad: spaceSquads().map((squad) => ({ ...squad })),
    workflow: spaceWorkflows().map((workflow) => ({ ...workflow })),
    quick_action: spaceQuickActions().map((action) => ({ ...action })),
    label: spaceLabels().filter((label) => label.resource_type !== "skill").map((label) => ({ ...label })),
    skill_label: spaceLabels().filter((label) => label.resource_type === "skill").map((label) => ({ ...label })),
    view: [],
    autopilot: spaceAutopilots().map((autopilot) => ({ ...autopilot })),
  });
  const read = async (kind: PublishKind): Promise<Row[]> => {
    const answer = await teamRequest<Row[] | { workflows?: Row[] }>(creds!, "GET", `/team/v1/spaces/${encodeURIComponent(spaceId)}/${LIST_PATH[kind]}`, undefined, refreshToken);
    return Array.isArray(answer) ? answer : (answer?.workflows ?? []);
  };
  const lists = mode === "demo" || !creds ? demo() : Object.fromEntries(await Promise.all(PUBLISH_KINDS.map(async (kind) => [kind, await read(kind)] as const)));
  return Object.fromEntries(PUBLISH_KINDS.map((kind) => [kind, (lists[kind] ?? []).filter((row: Row) => row && publishable(kind, row))])) as Record<PublishKind, Row[]>;
}

export async function readSquadMembers({ mode, creds, refreshToken }: TemplateAccess, squadId: string): Promise<Row[]> {
  if (mode === "demo" || !creds) return [];
  const rows = await teamRequest<Row[]>(creds, "GET", `/team/v1/squads/${encodeURIComponent(squadId)}/members`, undefined, refreshToken);
  return Array.isArray(rows) ? rows : [];
}

/** Publishes a template, or a new version of `template`; answers with its version. */
export async function publishTemplate(
  { mode, creds, refreshToken, spaceId }: TemplateAccess & { spaceId: string },
  body: Record<string, unknown>,
  template?: TeamTemplateItem,
): Promise<number | undefined> {
  if (mode === "demo" || !creds) {
    const version = template ? (template.version ?? 1) + 1 : 1;
    const values = { name: String(body.name), description: String(body.description), version };
    teamTemplates.set(
      template
        ? teamTemplates().map((other) => (other.id === template.id ? { ...other, ...values } : other))
        : [{ id: `tpl-${Date.now()}`, category: "", employees_count: 0, skills_count: 0, source_space_id: spaceId, can_withdraw: true, ...values }, ...teamTemplates()],
    );
    return version;
  }
  const answer = template ? await publishTemplateNewVersion(creds, template.id, body, refreshToken) : await publishSpaceTemplate(creds, spaceId, body, refreshToken);
  await loadTeamTemplatesAction(mode, creds, refreshToken);
  return typeof answer?.version === "number" ? answer.version : undefined;
}

export async function withdrawTemplate({ mode, creds, refreshToken }: TemplateAccess, templateId: string): Promise<void> {
  if (mode === "real" && creds) await withdrawPublishedTemplate(creds, templateId, refreshToken);
  teamTemplates.set(teamTemplates().filter((template) => template.id !== templateId));
}

export interface InstallPreview {
  items: PreviewItem[];
  /** By kind, what the space has. */
  existing: Record<string, Array<{ id: string; name: string }>>;
}

export async function previewTemplate({ mode, creds, refreshToken, spaceId }: TemplateAccess & { spaceId: string }, templateId: string): Promise<InstallPreview> {
  if (mode === "demo" || !creds) {
    const skill = spaceSkills().find((other) => other.name.toLowerCase() === "release-gate-checklist");
    return {
      items: [
        { kind: "skill", key: "s1", name: "release-gate-checklist", conflict: Boolean(skill), existing_id: skill?.id ?? null },
        { kind: "employee", key: "e1", name: "QA 回归巡检员", needs: ["s1"], engine: "claude", env_keys: ["GITHUB_TOKEN"] },
      ],
      existing: {
        skill: spaceSkills().map(({ id, name }) => ({ id, name })),
        squad: spaceSquads().map(({ id, name }) => ({ id, name })),
        employee: spaceEmployees().map((employee) => ({ id: employee.id, name: employee.display_name })),
      },
    };
  }
  const preview = await previewTeamTemplate(creds, templateId, spaceId, refreshToken);
  return {
    items: preview.items.flatMap((item) => {
      const kind = templateKind(item.kind);
      return kind ? [{ ...item, kind }] : [];
    }),
    existing: preview.existing ?? {},
  };
}

/** Answers with what the server says it made. */
export async function installTemplateAction(params: TemplateAccess & { template: TeamTemplateItem; spaceId: string; items: Record<string, Record<string, unknown>> }): Promise<unknown> {
  const { mode, creds, refreshToken, template, spaceId, items } = params;
  if (mode === "real" && creds) {
    const { created } = await installTeamTemplate(creds, template.id, spaceId, refreshToken, items);
    void loadTemplateInstalls({ mode, creds, refreshToken, spaceId });
    return created;
  }
  const record: TeamTemplateInstallRecord = {
    id: `inst-${Date.now().toString(36)}`,
    template_id: template.id,
    template_name: template.name,
    template_version: template.version ?? 1,
    installed_at: new Date().toISOString(),
    items: [],
  };
  templateInstalls.set([record, ...templateInstalls()]);
  return undefined;
}

export async function undoInstall({ mode, creds, refreshToken, spaceId }: TemplateAccess & { spaceId: string }, installId: string): Promise<Pick<TeamTemplateUndoResult, "removed" | "kept">> {
  if (mode === "real" && creds) {
    try {
      return await undoTeamTemplateInstall(creds, installId, refreshToken);
    } finally {
      await loadTemplateInstalls({ mode, creds, refreshToken, spaceId });
    }
  }
  const record = templateInstalls().find((other) => other.id === installId);
  templateInstalls.set(templateInstalls().map((other) => (other.id === installId ? { ...other, undone: true } : other)));
  return { removed: record?.items ?? [], kept: [] };
}
