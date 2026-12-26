/**
 * [INPUT]:  Control Plane credentials, spaceId, squadId, skillId, member/file/version payloads.
 * [OUTPUT]: Team Squads & Skills REST API functions (`fetchSpaceSquads`, `createSpaceSquad`, squad members/copy, `fetchSpaceSkills`, `createSpaceSkill`, skill files & versions).
 * [POS]:    `src/transport/team/`, re-exported by `src/transport/team/orgApi.ts`.
 */
import type { RefreshTokenFn } from "../nodeClient";
import { reportSilentError } from "../../utils/diagnostics";
import type {
  AwbSessionCredentials,
  TeamSkillFile,
  TeamSkillItem,
  TeamSkillVersion,
  TeamSquadDetail,
  TeamSquadMemberDetail,
} from "../types";
import { extractList, teamRequest } from "./core";

export async function fetchSpaceSquads(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamSquadDetail[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/squads?include_archived=true`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "squads").map(parseSquad);
}

/** A squad as `squads.py` (`squad_view`) gives it, in the list and by itself. */
export function parseSquad(raw: Record<string, unknown>): TeamSquadDetail {
  const text = (value: unknown) => (typeof value === "string" ? value : undefined);
  const preview = (Array.isArray(raw.member_preview) ? (raw.member_preview as Array<Record<string, unknown>>) : []).flatMap((member) =>
    member.member_id ? [{ member_type: member.member_type === "member" ? ("member" as const) : ("employee" as const), member_id: String(member.member_id), name: String(member.name ?? "") }] : [],
  );
  const memberIds = Array.isArray(raw.member_ids) ? raw.member_ids.map(String) : preview.map((member) => member.member_id);
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    description: String(raw.description ?? ""),
    member_ids: memberIds,
    member_preview: preview,
    leader_id: text(raw.leader_id) || undefined,
    leader_name: text(raw.leader_name),
    creator_id: text(raw.creator_id),
    creator_name: text(raw.creator_name),
    member_count: typeof raw.member_count === "number" ? raw.member_count : memberIds.length,
    collaboration_mode: raw.collaboration_mode === "direct" ? "direct" : "leader",
    instructions: text(raw.instructions) ?? "",
    avatar: text(raw.avatar) ?? "",
    ...(typeof raw.can_manage === "boolean" ? { can_manage: raw.can_manage } : {}),
    archived_at: text(raw.archived_at) ?? null,
    created_at: text(raw.created_at),
    updated_at: text(raw.updated_at),
  };
}

export async function fetchSpaceSkills(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamSkillItem[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/skills`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "skills").map((sk) => {
    const rawOrigin = sk.origin && typeof sk.origin === "object" ? (sk.origin as Record<string, unknown>) : null;
    return {
      id: String(sk.id ?? ""),
      space_id: typeof sk.space_id === "string" ? sk.space_id : spaceId,
      name: String(sk.name ?? ""),
      description: String(sk.description ?? ""),
      content: String(sk.content ?? sk.skill_md ?? ""),
      version: typeof sk.version === "number" ? sk.version : undefined,
      origin: rawOrigin?.type
        ? {
            type: String(rawOrigin.type) as NonNullable<TeamSkillItem["origin"]>["type"],
            source_url: typeof rawOrigin.source_url === "string" ? rawOrigin.source_url : undefined,
            employee_id: typeof rawOrigin.employee_id === "string" ? rawOrigin.employee_id : undefined,
            provider: typeof rawOrigin.provider === "string" ? rawOrigin.provider : undefined,
            source_path: typeof rawOrigin.source_path === "string" ? rawOrigin.source_path : undefined,
          }
        : null,
      created_by: typeof sk.created_by === "string" ? sk.created_by : undefined,
      created_by_name: typeof sk.created_by_name === "string" ? sk.created_by_name : undefined,
      created_at: typeof sk.created_at === "string" ? sk.created_at : undefined,
      employee_count: typeof sk.employee_count === "number" ? sk.employee_count : 0,
      can_manage: sk.can_manage !== false,
      labels: Array.isArray(sk.labels)
        ? (sk.labels as Array<Record<string, unknown>>).map((l) => ({
            id: String(l.id ?? ""),
            name: String(l.name ?? ""),
            color: typeof l.color === "string" ? l.color : undefined,
          }))
        : [],
      updated_at: String(sk.updated_at ?? ""),
    };
  });
}


/** Build Control Plane POST /team/v1/spaces/{id}/squads wire body matching Beatrice CreateSquadDialog.tsx. */
export function buildSquadCreateWireBody(
  payload: { name: string; description?: string; leader_id?: string; avatar?: string },
  defaultLeaderId: string,
): Record<string, unknown> {
  return {
    name: payload.name.trim(),
    description: (payload.description ?? "").trim(),
    leader_id: payload.leader_id || defaultLeaderId,
    avatar: payload.avatar ?? "",
  };
}

export async function createSpaceSquad(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: {
    name: string;
    description?: string;
    member_ids?: string[];
    members?: Array<{ member_type: "member" | "employee"; member_id: string }>;
    leader_id?: string;
    avatar?: string;
    /** The squad is there all the same. */
    onMemberFailed?: (memberId: string, err: unknown) => void;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamSquadDetail> {
  const leaderId = payload.leader_id || payload.member_ids?.[0] || creds.userId || creds.username;
  const wireBody = buildSquadCreateWireBody({ ...payload, leader_id: leaderId }, leaderId);
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/squads`,
      wireBody,
      refreshToken,
    )) ?? {};
  const squadId = String(raw.id ?? `sq-${Date.now()}`);
  const typedMembers: Array<{ member_type: "member" | "employee"; member_id: string }> =
    payload.members && payload.members.length > 0
      ? payload.members
      : (payload.member_ids ?? [])
          .filter(Boolean)
          .map((memberId) => ({ member_type: "employee" as const, member_id: memberId }));
  const joined: string[] = [];
  for (const m of typedMembers) {
    if (!m.member_id) continue;
    await teamRequest(
      creds,
      "POST",
      `/team/v1/squads/${encodeURIComponent(squadId)}/members`,
      { member_type: m.member_type, member_id: m.member_id, role: "" },
      refreshToken,
    ).then(
      () => joined.push(m.member_id),
      (err) => {
        reportSilentError("transport.team.orgApi", err);
        payload.onMemberFailed?.(m.member_id, err);
      },
    );
  }
  const made = parseSquad({ name: payload.name, description: payload.description, leader_id: leaderId, ...raw, id: squadId });
  const ids = [...new Set([...made.member_ids, ...joined])];
  return { ...made, member_ids: ids, member_count: ids.length };
}

export async function createSpaceSkill(
  creds: AwbSessionCredentials,
  spaceId: string,
  payload: {
    name: string;
    description: string;
    content: string;
    files?: Array<{ path: string; content: string }>;
  },
  refreshToken?: RefreshTokenFn,
): Promise<TeamSkillItem> {
  const raw =
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/spaces/${encodeURIComponent(spaceId)}/skills`,
      payload,
      refreshToken,
    )) ?? {};
  return {
    id: String(raw.id ?? `sk-${Date.now()}`),
    space_id: typeof raw.space_id === "string" ? raw.space_id : spaceId,
    name: String(raw.name ?? payload.name),
    description: String(raw.description ?? payload.description),
    content: String(raw.content ?? payload.content),
    version: typeof raw.version === "number" ? raw.version : 1,
    origin: raw.origin && typeof raw.origin === "object" ? (raw.origin as TeamSkillItem["origin"]) : undefined,
    created_by: typeof raw.created_by === "string" ? raw.created_by : undefined,
    created_by_name: typeof raw.created_by_name === "string" ? raw.created_by_name : undefined,
    created_at: typeof raw.created_at === "string" ? raw.created_at : undefined,
    updated_at: String(raw.updated_at ?? "刚刚"),
    employee_count: typeof raw.employee_count === "number" ? raw.employee_count : 0,
    can_manage: typeof raw.can_manage === "boolean" ? raw.can_manage : true,
    labels: Array.isArray(raw.labels) ? (raw.labels as TeamSkillItem["labels"]) : [],
  };
}

export async function fetchSquadMembers(
  creds: AwbSessionCredentials,
  squadId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamSquadMemberDetail[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/squads/${encodeURIComponent(squadId)}/members`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "members").map((m) => ({
    member_type: m.member_type === "member" ? "member" : "employee",
    member_id: String(m.member_id ?? m.id ?? ""),
    name: String(m.name ?? m.display_name ?? m.member_id ?? ""),
    role: String(m.role ?? ""),
    avatar: typeof m.avatar === "string" ? m.avatar : null,
  }));
}

export async function patchSquadMemberRole(
  creds: AwbSessionCredentials,
  squadId: string,
  memberType: "employee" | "member",
  memberId: string,
  role: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "PATCH",
    `/team/v1/squads/${encodeURIComponent(squadId)}/members/${encodeURIComponent(memberType)}/${encodeURIComponent(memberId)}`,
    { role },
    refreshToken,
  );
}

export async function addSquadMember(
  creds: AwbSessionCredentials,
  squadId: string,
  memberType: "employee" | "member",
  memberId: string,
  role = "",
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "POST",
    `/team/v1/squads/${encodeURIComponent(squadId)}/members`,
    { member_type: memberType, member_id: memberId, role },
    refreshToken,
  );
}

export async function removeSquadMember(
  creds: AwbSessionCredentials,
  squadId: string,
  memberType: "employee" | "member",
  memberId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest(
    creds,
    "DELETE",
    `/team/v1/squads/${encodeURIComponent(squadId)}/members/${encodeURIComponent(memberType)}/${encodeURIComponent(memberId)}`,
    undefined,
    refreshToken,
  );
}

export async function copySquad(
  creds: AwbSessionCredentials,
  squadId: string,
  targetSpaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamSquadDetail | null> {
  const raw = await teamRequest<Record<string, unknown> | null>(
    creds,
    "POST",
    `/team/v1/squads/${encodeURIComponent(squadId)}/copy`,
    { target_space_id: targetSpaceId },
    refreshToken,
  );
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  const memberIds = Array.isArray(raw.member_ids)
    ? raw.member_ids.map(String)
    : Array.isArray(raw.member_preview)
      ? (raw.member_preview as Array<Record<string, unknown>>).map((m) => String(m.member_id ?? "")).filter(Boolean)
      : [];
  return {
    id: String(raw.id),
    name: String(raw.name ?? ""),
    description: String(raw.description ?? ""),
    member_ids: memberIds,
    leader_id: raw.leader_id ? String(raw.leader_id) : undefined,
    leader_name: typeof raw.leader_name === "string" ? raw.leader_name : undefined,
    creator_id: typeof raw.creator_id === "string" ? raw.creator_id : undefined,
    creator_name: typeof raw.creator_name === "string" ? raw.creator_name : undefined,
    member_count: typeof raw.member_count === "number" ? raw.member_count : memberIds.length,
    archived_at: typeof raw.archived_at === "string" ? raw.archived_at : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : undefined,
  };
}

export async function fetchSkillFiles(
  creds: AwbSessionCredentials,
  skillId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamSkillFile[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/skills/${encodeURIComponent(skillId)}/files`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "files").map((f) => ({
    id: typeof f.id === "string" ? f.id : undefined,
    path: String(f.path ?? f.name ?? ""),
    size: Number(f.size ?? 0),
    content: typeof f.content === "string" ? f.content : undefined,
    updated_at: typeof f.updated_at === "string" ? f.updated_at : undefined,
  }));
}

export async function putTeamSkillFile(
  creds: AwbSessionCredentials,
  skillId: string,
  path: string,
  content: string,
  expectedVersion: number,
  refreshToken?: RefreshTokenFn,
): Promise<{ id?: string; path?: string; content?: string; size?: number; version?: number }> {
  return (
    (await teamRequest<{ id?: string; path?: string; content?: string; size?: number; version?: number } | null>(
      creds,
      "PUT",
      `/team/v1/skills/${encodeURIComponent(skillId)}/files`,
      { path, content, expected_version: expectedVersion },
      refreshToken,
    )) ?? {}
  );
}

/** Rename a supporting file (`PATCH /team/v1/skills/:id/files/:file_id`, verified in `awb_cp/team/skills.py:1303`). */
export async function renameTeamSkillFile(
  creds: AwbSessionCredentials,
  skillId: string,
  fileId: string,
  path: string,
  expectedVersion?: number,
  refreshToken?: RefreshTokenFn,
): Promise<{ id?: string; path?: string; content?: string; size?: number; version?: number }> {
  return (
    (await teamRequest<{ id?: string; path?: string; content?: string; size?: number; version?: number } | null>(
      creds,
      "PATCH",
      `/team/v1/skills/${encodeURIComponent(skillId)}/files/${encodeURIComponent(fileId)}`,
      expectedVersion !== undefined ? { path, expected_version: expectedVersion } : { path },
      refreshToken,
    )) ?? {}
  );
}

/** Delete a supporting file (`DELETE /team/v1/skills/:id/files/:file_id?expected_version=...`, verified in `awb_cp/team/skills.py:1312`). */
export async function deleteTeamSkillFile(
  creds: AwbSessionCredentials,
  skillId: string,
  fileId: string,
  expectedVersion?: number,
  refreshToken?: RefreshTokenFn,
): Promise<{ deleted?: string; version?: number }> {
  const qs = expectedVersion !== undefined ? `?expected_version=${encodeURIComponent(String(expectedVersion))}` : "";
  return (
    (await teamRequest<{ deleted?: string; version?: number } | null>(
      creds,
      "DELETE",
      `/team/v1/skills/${encodeURIComponent(skillId)}/files/${encodeURIComponent(fileId)}${qs}`,
      undefined,
      refreshToken,
    )) ?? {}
  );
}

export async function fetchSkillVersions(
  creds: AwbSessionCredentials,
  skillId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamSkillVersion[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/skills/${encodeURIComponent(skillId)}/versions`,
    undefined,
    refreshToken,
  );
  return extractList<Record<string, unknown>>(raw, "versions").map((v, i) => ({
    version: Number(v.version ?? i + 1),
    name: typeof v.name === "string" ? v.name : undefined,
    description: typeof v.description === "string" ? v.description : undefined,
    summary: String(v.summary ?? v.note ?? `v${Number(v.version ?? i + 1)}`),
    author_name:
      typeof v.author_name === "string"
        ? v.author_name
        : typeof v.created_by_name === "string"
          ? v.created_by_name
          : typeof v.author === "string"
            ? v.author
            : undefined,
    created_by_type:
      v.created_by_type === "employee" || v.created_by_type === "system" || v.created_by_type === "member"
        ? v.created_by_type
        : undefined,
    restored_from_version:
      typeof v.restored_from_version === "number" ? v.restored_from_version : null,
    content_size: typeof v.content_size === "number" ? v.content_size : undefined,
    file_count: typeof v.file_count === "number" ? v.file_count : undefined,
    created_at: String(v.created_at ?? ""),
    content: String(v.content ?? ""),
    files: Array.isArray(v.files)
      ? (v.files as Array<Record<string, unknown>>).map((f) => ({
          path: String(f.path ?? ""),
          content: String(f.content ?? ""),
        }))
      : undefined,
  }));
}

export async function restoreSkillVersion(
  creds: AwbSessionCredentials,
  skillId: string,
  version: number,
  expectedVersion?: number,
  refreshToken?: RefreshTokenFn,
): Promise<Record<string, unknown> | null> {
  return (
    (await teamRequest<Record<string, unknown> | null>(
      creds,
      "POST",
      `/team/v1/skills/${encodeURIComponent(skillId)}/versions/${version}/restore`,
      expectedVersion !== undefined ? { expected_version: expectedVersion } : {},
      refreshToken,
    )) ?? null
  );
}
