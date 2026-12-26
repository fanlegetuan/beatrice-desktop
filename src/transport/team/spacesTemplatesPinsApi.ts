/**
 * [INPUT]:  Control Plane `teamRequest`/`extractList` from `./core`, template/search/pin types.
 * [OUTPUT]: Team templates list/preview/install/undo, Solo-token request, Space search, and
 *           Space pins list/pin/unpin REST adapters.
 * [POS]:    `src/transport/team/spacesTemplatesPinsApi.ts`, re-exported by `./spacesApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import type {
  AwbSessionCredentials,
  TeamPinRecord,
  TeamTemplateItem,
  TeamTemplatePreview,
  TeamTemplatePreviewBinding,
  TeamTemplatePreviewItem,
  TeamTemplateUndoResult,
} from "../types";
import { extractList, teamRequest } from "./core";

export async function fetchTeamTemplates(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<TeamTemplateItem[]> {
  const raw = await teamRequest<unknown>(creds, "GET", "/team/v1/templates", undefined, refreshToken);
  return extractList<Record<string, unknown>>(raw, "templates").map((tpl) => {
    const summary =
      tpl.summary && typeof tpl.summary === "object" && !Array.isArray(tpl.summary)
        ? (tpl.summary as Partial<Record<string, number>>)
        : undefined;
    return {
      id: String(tpl.id ?? ""),
      name: String(tpl.name ?? ""),
      description: String(tpl.description ?? ""),
      category: String(tpl.category ?? "engineering"),
      employees_count: Number(tpl.employees_count ?? summary?.employees ?? 0),
      skills_count: Number(tpl.skills_count ?? summary?.skills ?? 0),
      version: typeof tpl.version === "number" ? tpl.version : 1,
      source_space_id: typeof tpl.source_space_id === "string" ? tpl.source_space_id : undefined,
      source_space_name: typeof tpl.source_space_name === "string" ? tpl.source_space_name : undefined,
      published_by: typeof tpl.published_by === "string" ? tpl.published_by : undefined,
      published_by_name: typeof tpl.published_by_name === "string" ? tpl.published_by_name : undefined,
      can_withdraw: typeof tpl.can_withdraw === "boolean" ? tpl.can_withdraw : undefined,
      install_count: typeof tpl.install_count === "number" ? tpl.install_count : undefined,
      summary,
    };
  });
}

export async function previewTeamTemplate(
  creds: AwbSessionCredentials,
  templateId: string,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamTemplatePreview> {
  const raw = await teamRequest<Record<string, unknown>>(
    creds,
    "POST",
    `/team/v1/templates/${encodeURIComponent(templateId)}/preview`,
    { space_id: spaceId },
    refreshToken,
  );
  const rawItems = Array.isArray(raw?.items) ? (raw.items as Array<Record<string, unknown>>) : [];
  const rawExisting =
    raw?.existing && typeof raw.existing === "object" && !Array.isArray(raw.existing)
      ? (raw.existing as Record<string, unknown>)
      : {};
  const existing: Record<string, Array<{ id: string; name: string }>> = {};
  for (const [k, v] of Object.entries(rawExisting)) {
    if (!Array.isArray(v)) continue;
    existing[k] = (v as Array<Record<string, unknown>>)
      .filter((entry) => typeof entry.id === "string")
      .map((entry) => ({ id: String(entry.id), name: String(entry.name ?? entry.title ?? entry.id) }));
  }
  const items: TeamTemplatePreviewItem[] = rawItems.map((it, idx) => {
    const kind = String(it.kind ?? "employee");
    const name = String(it.name ?? it.new_name ?? "");
    const key = typeof it.key === "string" && it.key.trim() ? it.key.trim() : `${kind}:${idx}:${name}`;
    const rawBindings = Array.isArray(it.bindings) ? (it.bindings as Array<Record<string, unknown>>) : undefined;
    const bindings: TeamTemplatePreviewBinding[] | undefined = rawBindings?.map((b) => ({
      key: String(b.key ?? ""),
      kind: String(b.kind ?? ""),
      name: String(b.name ?? b.key ?? ""),
      required: Boolean(b.required),
      workflow_key: typeof b.workflow_key === "string" ? b.workflow_key : undefined,
    }));
    return {
      kind,
      key,
      name,
      new_name: typeof it.new_name === "string" ? it.new_name : undefined,
      conflict: Boolean(it.conflict),
      existing_id: typeof it.existing_id === "string" ? it.existing_id : null,
      needs: Array.isArray(it.needs) ? it.needs.map(String).filter(Boolean) : undefined,
      bindings,
      engine: it.engine === "codex" ? "codex" : it.engine === "claude" ? "claude" : undefined,
      env_keys: Array.isArray(it.env_keys) ? it.env_keys.map(String).filter(Boolean) : undefined,
    };
  });
  return {
    template_id: templateId,
    version: typeof raw?.version === "number" ? raw.version : undefined,
    items,
    existing,
  };
}

export async function installTeamTemplate(
  creds: AwbSessionCredentials,
  templateId: string,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
  items?: Record<string, Record<string, unknown>>,
): Promise<{ installId: string; created: unknown }> {
  const body: Record<string, unknown> = {
    space_id: spaceId,
    items: items ?? {},
  };
  const raw = await teamRequest<Record<string, unknown>>(
    creds,
    "POST",
    `/team/v1/templates/${encodeURIComponent(templateId)}/install`,
    body,
    refreshToken,
  );
  return { installId: String(raw?.install_id ?? raw?.id ?? `inst-${Date.now()}`), created: raw?.created };
}

export async function undoTeamTemplateInstall(
  creds: AwbSessionCredentials,
  installId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamTemplateUndoResult> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/template-installs/${encodeURIComponent(installId)}/undo`,
      {},
      refreshToken,
    )) ?? {};
  const removed = Array.isArray(raw.removed)
    ? (raw.removed as Array<Record<string, unknown>>).map((r) => ({
        kind: String(r.kind ?? ""),
        id: String(r.id ?? ""),
        name: String(r.name ?? ""),
      }))
    : [];
  const kept = Array.isArray(raw.kept)
    ? (raw.kept as Array<Record<string, unknown>>).map((k) => ({
        kind: String(k.kind ?? ""),
        id: String(k.id ?? ""),
        name: String(k.name ?? ""),
        reason: String(k.reason ?? "in_use"),
      }))
    : [];
  return {
    id: String(raw.id ?? installId),
    status: String(raw.status ?? "undone"),
    removed,
    kept,
  };
}

/** A token for the team tools of one Solo session; none when the user switched them off. */
export async function requestTeamSoloToken(
  creds: AwbSessionCredentials,
  sessionId: string,
  refreshToken?: RefreshTokenFn,
): Promise<string | null> {
  const raw = await teamRequest<{ token?: string | null }>(
    creds,
    "POST",
    "/team/v1/me/solo-token",
    { session_id: sessionId },
    refreshToken,
  );
  return raw?.token || null;
}

export interface TeamSpaceSearchIssueHit {
  id: string;
  identifier: string;
  title: string;
  status_category?: string | null;
  assignee_type?: string | null;
  assignee_id?: string | null;
  matched_description_snippet?: string;
  matched_comment_snippet?: string;
}

export interface TeamSpaceSearchProjectHit {
  id: string;
  title: string;
  icon?: string;
  status?: string;
  matched_snippet?: string;
}

export interface TeamSpaceSearchResult {
  issues: TeamSpaceSearchIssueHit[];
  projects: TeamSpaceSearchProjectHit[];
}

/** Control Plane `issue_extras.py:5` / Electron `TeamSearch.tsx:332`: GET /team/v1/spaces/{id}/search?q= */
export async function searchTeamSpace(
  creds: AwbSessionCredentials,
  spaceId: string,
  query: string,
  refreshToken?: RefreshTokenFn,
  opts?: { limit?: number; signal?: AbortSignal },
): Promise<TeamSpaceSearchResult> {
  const qs = new URLSearchParams({ q: query });
  if (typeof opts?.limit === "number" && opts.limit > 0) {
    qs.set("limit", String(Math.min(100, Math.floor(opts.limit))));
  }
  const raw = await teamRequest<Record<string, unknown> | null>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/search?${qs.toString()}`,
    undefined,
    refreshToken,
    opts?.signal ? { signal: opts.signal } : undefined,
  );
  return {
    issues: Array.isArray(raw?.issues) ? (raw!.issues as TeamSpaceSearchIssueHit[]) : [],
    projects: Array.isArray(raw?.projects) ? (raw!.projects as TeamSpaceSearchProjectHit[]) : [],
  };
}

export async function fetchSpacePins(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamPinRecord[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/pins`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "pins").map((p) => ({
    id: String(p.item_id ?? p.issue_id ?? p.id ?? ""),
    pin_id: String(p.id ?? p.pin_id ?? ""),
    item_type: (p.item_type as TeamPinRecord["item_type"]) ?? "issue",
    identifier: String(p.identifier ?? p.item_identifier ?? "PIN"),
    title: String(p.title ?? p.name ?? ""),
    unread: Boolean(p.unread),
    status: typeof p.status === "string" ? p.status : undefined,
    status_category: typeof p.status_category === "string" ? p.status_category : null,
    status_color: typeof p.status_color === "string" ? p.status_color : undefined,
    icon: typeof p.icon === "string" ? p.icon : undefined,
    visibility: p.visibility === "private" ? "private" : p.visibility === "workspace" ? "workspace" : undefined,
    view_scope: p.view_scope === "my" ? "my" : p.view_scope === "issues" ? "issues" : undefined,
  }));
}

export async function pinSpaceItem(
  creds: AwbSessionCredentials,
  spaceId: string,
  item: { item_type: "issue" | "project" | "view"; item_id: string },
  refreshToken?: RefreshTokenFn,
): Promise<{ pin_id: string }> {
  const raw = await teamRequest<Record<string, unknown>>(
    creds,
    "POST",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/pins`,
    item,
    refreshToken,
  );
  return { pin_id: String(raw?.id ?? `pin-${Date.now()}`) };
}

export async function unpinSpaceItem(
  creds: AwbSessionCredentials,
  pinId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/pins/${encodeURIComponent(pinId)}`,
    undefined,
    refreshToken,
  );
}
