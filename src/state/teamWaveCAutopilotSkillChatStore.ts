/**
 * INPUT: Team autopilots/squads/skills/chats transport APIs, `teamStore`, `chatScrollStore`, `authEpoch`
 * OUTPUT: Autopilot detail/triggers/runs, Squad copy, Skill detail/files/versions, and Team chat management actions
 * POS: Focused Wave C state module for Autopilots/Skills/Chats (re-exported by `teamWaveCStore.ts`)
 */
import { signal } from "nsh";
import { reportSilentError } from "../utils/diagnostics";
import { currentLocale } from "../i18n";
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  archiveTeamChat,
  copySquad,
  createAutopilotTrigger,
  deleteAutopilotTrigger,
  deleteTeamChat,
  fetchAutopilotDetail,
  fetchAutopilotRuns,
  fetchSkillFiles,
  fetchSkillVersions,
  markTeamChatRead,
  patchAutopilotTrigger,
  pinTeamChat,
  regenerateTeamChatTitle,
  renameTeamChat,
  replayAutopilotRun,
  restoreSkillVersion,
  rotateAutopilotWebhookToken,
  setAutopilotWebhookSigningSecret,
  stopAutopilotRun,
} from "../transport/teamClient";
import { fetchTeamSkillDetailById } from "../transport/teamP2/orgSpaceApi";
import type {
  AwbSessionCredentials,
  ConnectionMode,
  TeamAutopilotRun,
  TeamAutopilotTrigger,
  TeamAutopilotTriggerCreateInput,
  TeamAutopilotWebhookEventFilter,
  TeamSkillDetail,
  TeamSkillEmployeeBinding,
  TeamSkillFile,
  TeamSkillItem,
  TeamSkillVersion,
} from "../transport/types";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import { deleteChatScrollSnapshotsByTarget } from "./chatScrollStore";
import { orNothing } from "./orNothing";
import {
  activeChatId,
  selectedSkillId,
  spaceAutopilots,
  spaceSkills,
  spaceSquads,
  teamChats,
} from "./teamStore";

export const selectedAutopilotDetailId = signal<string | null>(null);
export const autopilotRunsById = signal<Record<string, TeamAutopilotRun[]>>({});
/** In-memory session cache of one-time plaintext webhook URLs/tokens by trigger id (matches upstream knownTokens). */
export const knownAutopilotWebhookUrls = signal<Record<string, string>>({});

export const skillFilesById = signal<Record<string, TeamSkillFile[]>>({});
export const skillVersionsById = signal<Record<string, TeamSkillVersion[]>>({});
export const skillDetailsById = signal<Record<string, TeamSkillDetail>>({});
export const skillDetailLoading = signal(false);
export const skillDetailError = signal<string | null>(null);
let skillDetailLoadSeq = 0;

export const showArchivedChats = signal(false);

export function resetTeamWaveCAutopilotSkillChatState(): void {
  selectedAutopilotDetailId.set(null);
  autopilotRunsById.set({});
  knownAutopilotWebhookUrls.set({});
  skillFilesById.set({});
  skillVersionsById.set({});
  skillDetailsById.set({});
  skillDetailLoading.set(false);
  skillDetailError.set(null);
  skillDetailLoadSeq += 1;
  showArchivedChats.set(false);
}

// --- Autopilots details, triggers & runs ---

export async function refreshOpenAutopilotDetail(
  creds: AwbSessionCredentials,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const open = selectedAutopilotDetailId();
  if (open) await loadAutopilotDetail(creds, open, refreshToken);
}

export async function openAutopilotDetailAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  autopilotId: string,
  refreshToken: RefreshTokenFn,
  opts?: { forceOpen?: boolean },
): Promise<void> {
  const next = !opts?.forceOpen && selectedAutopilotDetailId() === autopilotId ? null : autopilotId;
  selectedAutopilotDetailId.set(next);
  if (next && mode === "real" && creds) await loadAutopilotDetail(creds, next, refreshToken);
}

async function loadAutopilotDetail(
  creds: AwbSessionCredentials,
  autopilotId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const owner = captureAccountOwnership(creds);
  const [detail, runs] = await Promise.all([
    orNothing(fetchAutopilotDetail(creds, autopilotId, refreshToken), "team.autopilotDetail"),
    orNothing(fetchAutopilotRuns(creds, autopilotId, refreshToken), "team.autopilotRuns"),
  ]);
  if (!isAccountOwnershipCurrent(owner)) return;
  if (detail) {
    spaceAutopilots.update((list) => list.map((ap) => (ap.id === autopilotId ? { ...ap, ...detail } : ap)));
  }
  autopilotRunsById.update((m) => ({ ...m, [autopilotId]: runs ?? m[autopilotId] ?? [] }));
}

function syncAutopilotTriggersLocally(
  autopilotId: string,
  updater: (prev: TeamAutopilotTrigger[]) => TeamAutopilotTrigger[],
): void {
  spaceAutopilots.update((list) =>
    list.map((ap) => {
      if (ap.id !== autopilotId) return ap;
      const base: TeamAutopilotTrigger[] =
        ap.triggers && ap.triggers.length > 0
          ? ap.triggers
          : ap.schedule
            ? [
                {
                  id: `tapt-local-${ap.id}`,
                  kind: "schedule",
                  enabled: true,
                  cron_expression: ap.schedule,
                  timezone: ap.timezone ?? "Asia/Shanghai",
                },
              ]
            : [];
      const nextTriggers = updater(base);
      const firstSched = nextTriggers.find((t) => t.kind === "schedule" && t.cron_expression);
      return {
        ...ap,
        triggers: nextTriggers,
        trigger_kinds: [...new Set(nextTriggers.map((t) => t.kind))],
        schedule: firstSched?.cron_expression ?? "",
        timezone: firstSched?.timezone ?? ap.timezone ?? null,
      };
    }),
  );
}

export async function addAutopilotTriggerAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  autopilotId: string;
  input: TeamAutopilotTriggerCreateInput;
  refreshToken: RefreshTokenFn;
}): Promise<TeamAutopilotTrigger> {
  let created: TeamAutopilotTrigger;
  if (params.mode === "real" && params.creds) {
    created = await createAutopilotTrigger(params.creds, params.autopilotId, params.input, params.refreshToken);
  } else {
    const tok = params.input.kind === "webhook" ? `awt_demo_${Date.now().toString(36)}` : null;
    created = {
      id: `tapt-demo-${Date.now()}`,
      kind: params.input.kind,
      enabled: params.input.enabled !== false,
      label: params.input.label ?? null,
      cron_expression:
        params.input.kind === "schedule" ? params.input.cron_expression?.trim() || "0 9 * * *" : null,
      timezone:
        params.input.kind === "schedule" ? params.input.timezone?.trim() || "Asia/Shanghai" : null,
      webhook_token: tok,
      webhook_token_hint: tok ? tok.slice(-4) : null,
      webhook_path: tok ? `/team/hooks/autopilots/${tok}` : null,
      webhook_url: tok ? `https://cp.demo.local/team/hooks/autopilots/${tok}` : null,
      has_signing_secret: Boolean(params.input.signing_secret?.trim()),
      signing_secret_hint: params.input.signing_secret?.trim()
        ? params.input.signing_secret.trim().slice(-4)
        : null,
      event_filters: params.input.event_filters ?? [],
    };
  }
  if (created.webhook_url) {
    knownAutopilotWebhookUrls.update((m) => ({ ...m, [created.id]: created.webhook_url! }));
  }
  syncAutopilotTriggersLocally(params.autopilotId, (prev) => [...prev, created]);
  return created;
}

export async function updateAutopilotTriggerAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  autopilotId: string;
  triggerId: string;
  patch: {
    enabled?: boolean;
    label?: string;
    cron_expression?: string;
    timezone?: string;
    event_filters?: TeamAutopilotWebhookEventFilter[];
  };
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  let updated: TeamAutopilotTrigger | null = null;
  if (params.mode === "real" && params.creds) {
    updated = await patchAutopilotTrigger(
      params.creds,
      params.autopilotId,
      params.triggerId,
      params.patch,
      params.refreshToken,
    );
  }
  syncAutopilotTriggersLocally(params.autopilotId, (prev) =>
    prev.map((t) => (t.id === params.triggerId ? { ...t, ...params.patch, ...(updated ?? {}) } : t)),
  );
}

export async function deleteAutopilotTriggerAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  autopilotId: string;
  triggerId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await deleteAutopilotTrigger(params.creds, params.autopilotId, params.triggerId, params.refreshToken);
  }
  syncAutopilotTriggersLocally(params.autopilotId, (prev) =>
    prev.filter((t) => t.id !== params.triggerId),
  );
}

export async function rotateAutopilotWebhookTokenAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  autopilotId: string;
  triggerId: string;
  refreshToken: RefreshTokenFn;
}): Promise<TeamAutopilotTrigger> {
  let rotated: TeamAutopilotTrigger;
  if (params.mode === "real" && params.creds) {
    rotated = await rotateAutopilotWebhookToken(
      params.creds,
      params.autopilotId,
      params.triggerId,
      params.refreshToken,
    );
  } else {
    const tok = `awt_rot_${Date.now().toString(36)}`;
    rotated = {
      id: params.triggerId,
      kind: "webhook",
      enabled: true,
      webhook_token: tok,
      webhook_token_hint: tok.slice(-4),
      webhook_path: `/team/hooks/autopilots/${tok}`,
      webhook_url: `https://cp.demo.local/team/hooks/autopilots/${tok}`,
    };
  }
  if (rotated.webhook_url) {
    knownAutopilotWebhookUrls.update((m) => ({ ...m, [params.triggerId]: rotated.webhook_url! }));
  }
  syncAutopilotTriggersLocally(params.autopilotId, (prev) =>
    prev.map((t) => (t.id === params.triggerId ? { ...t, ...rotated } : t)),
  );
  return rotated;
}

export async function setAutopilotSigningSecretAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  autopilotId: string;
  triggerId: string;
  signingSecret: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  let updated: TeamAutopilotTrigger | null = null;
  if (params.mode === "real" && params.creds) {
    updated = await setAutopilotWebhookSigningSecret(
      params.creds,
      params.autopilotId,
      params.triggerId,
      params.signingSecret,
      params.refreshToken,
    );
  }
  const hasSecret = params.signingSecret.trim().length > 0;
  const hint = hasSecret ? params.signingSecret.trim().slice(-4) : null;
  syncAutopilotTriggersLocally(params.autopilotId, (prev) =>
    prev.map((t) =>
      t.id === params.triggerId
        ? { ...t, has_signing_secret: hasSecret, signing_secret_hint: hint, ...(updated ?? {}) }
        : t,
    ),
  );
}

export async function stopAutopilotRunAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  autopilotId: string;
  runId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await stopAutopilotRun(params.creds, params.autopilotId, params.runId, params.refreshToken);
  }
  autopilotRunsById.update((m) => ({
    ...m,
    [params.autopilotId]: (m[params.autopilotId] ?? []).map((r) =>
      r.id === params.runId ? { ...r, status: "stopped" } : r,
    ),
  }));
}

export async function replayAutopilotRunAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  autopilotId: string;
  runId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await replayAutopilotRun(params.creds, params.autopilotId, params.runId, params.refreshToken);
  }
  autopilotRunsById.update((m) => ({
    ...m,
    [params.autopilotId]: [
      {
        id: `apr-replay-${Date.now()}`,
        status: "running",
        started_at: "刚刚",
        summary: `重放任务 ${params.runId}`,
      },
      ...(m[params.autopilotId] ?? []),
    ],
  }));
  spaceAutopilots.update((list) =>
    list.map((ap) => (ap.id === params.autopilotId ? { ...ap, last_run_status: "running" } : ap)),
  );
}

// --- Squads & Skills Wave C ---

export async function copySquadAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  squadId: string;
  targetSpaceId: string;
  currentSpaceId?: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const isSameSpace = !params.currentSpaceId || params.targetSpaceId === params.currentSpaceId;
  if (params.mode === "real" && params.creds) {
    const serverClone = await copySquad(
      params.creds,
      params.squadId,
      params.targetSpaceId,
      params.refreshToken,
    );
    if (serverClone && isSameSpace) {
      spaceSquads.update((list) => [serverClone, ...list.filter((s) => s.id !== serverClone.id)]);
    }
    return;
  }
  const src = spaceSquads().find((s) => s.id === params.squadId);
  if (src && isSameSpace) {
    spaceSquads.update((list) => [
      { ...src, id: `sq-${Date.now()}`, name: `${src.name} (Copy)` },
      ...list,
    ]);
  }
}

export function normalizeSkillDetailPayload(
  raw: Record<string, unknown>,
  fallback?: Partial<TeamSkillItem>,
): TeamSkillDetail {
  const rawOrigin =
    raw.origin && typeof raw.origin === "object" ? (raw.origin as Record<string, unknown>) : null;
  const rawFiles = Array.isArray(raw.files) ? (raw.files as Array<Record<string, unknown>>) : [];
  const files: TeamSkillFile[] = rawFiles
    .map((f) => {
      const content = typeof f.content === "string" ? f.content : undefined;
      return {
        id: typeof f.id === "string" ? f.id : undefined,
        path: String(f.path ?? f.name ?? ""),
        content,
        size: typeof f.size === "number" ? f.size : content ? content.length : 0,
        updated_at: typeof f.updated_at === "string" ? f.updated_at : undefined,
      };
    })
    .filter((f) => Boolean(f.path));
  const rawEmployees = Array.isArray(raw.employees)
    ? (raw.employees as Array<Record<string, unknown>>)
    : [];
  const employees: TeamSkillEmployeeBinding[] = rawEmployees
    .map((e) => ({
      id: String(e.id ?? ""),
      name: String(e.name ?? e.display_name ?? ""),
      enabled: e.enabled !== false,
      can_manage: e.can_manage !== false,
    }))
    .filter((e) => Boolean(e.id));
  const labels = Array.isArray(raw.labels)
    ? (raw.labels as Array<Record<string, unknown>>).map((l) => ({
        id: String(l.id ?? ""),
        name: String(l.name ?? ""),
        color: typeof l.color === "string" ? l.color : undefined,
      }))
    : (fallback?.labels ?? []);
  return {
    id: String(raw.id ?? fallback?.id ?? ""),
    space_id: typeof raw.space_id === "string" ? raw.space_id : fallback?.space_id,
    name: String(raw.name ?? fallback?.name ?? ""),
    description: String(raw.description ?? fallback?.description ?? ""),
    content: typeof raw.content === "string" ? raw.content : (fallback?.content ?? ""),
    version: typeof raw.version === "number" ? raw.version : (fallback?.version ?? 1),
    origin: rawOrigin?.type
      ? {
          type: String(rawOrigin.type) as NonNullable<TeamSkillItem["origin"]>["type"],
          source_url: typeof rawOrigin.source_url === "string" ? rawOrigin.source_url : undefined,
          employee_id: typeof rawOrigin.employee_id === "string" ? rawOrigin.employee_id : undefined,
          provider: typeof rawOrigin.provider === "string" ? rawOrigin.provider : undefined,
          source_path: typeof rawOrigin.source_path === "string" ? rawOrigin.source_path : undefined,
        }
      : (fallback?.origin ?? null),
    created_by: typeof raw.created_by === "string" ? raw.created_by : fallback?.created_by,
    created_by_name:
      typeof raw.created_by_name === "string" ? raw.created_by_name : fallback?.created_by_name,
    created_at: typeof raw.created_at === "string" ? raw.created_at : fallback?.created_at,
    employee_count:
      typeof raw.employee_count === "number"
        ? raw.employee_count
        : employees.length > 0
          ? employees.length
          : (fallback?.employee_count ?? 0),
    can_manage: raw.can_manage !== undefined ? raw.can_manage !== false : (fallback?.can_manage ?? true),
    labels,
    updated_at: String(raw.updated_at ?? fallback?.updated_at ?? ""),
    files,
    employees,
  };
}

export function applySkillDetailToStores(detail: TeamSkillDetail): void {
  skillDetailsById.update((m) => ({ ...m, [detail.id]: detail }));
  skillFilesById.update((m) => ({ ...m, [detail.id]: detail.files }));
  spaceSkills.update((list) => {
    const exists = list.some((s) => s.id === detail.id);
    const summary: TeamSkillItem = {
      id: detail.id,
      space_id: detail.space_id,
      name: detail.name,
      description: detail.description,
      content: detail.content,
      version: detail.version,
      origin: detail.origin,
      created_by: detail.created_by,
      created_by_name: detail.created_by_name,
      created_at: detail.created_at,
      employee_count: detail.employees.length || detail.employee_count || 0,
      can_manage: detail.can_manage,
      labels: detail.labels,
      updated_at: detail.updated_at,
    };
    return exists ? list.map((s) => (s.id === detail.id ? { ...s, ...summary } : s)) : [summary, ...list];
  });
}

export async function loadSkillFilesAndVersions(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  skillId: string,
  refreshToken: RefreshTokenFn,
): Promise<TeamSkillDetail | null> {
  if (!skillId) return null;
  if (mode === "demo" || !creds) {
    skillDetailLoading.set(false);
    skillDetailError.set(null);
    return skillDetailsById()[skillId] ?? null;
  }
  const seq = ++skillDetailLoadSeq;
  const authCap = captureAccountOwnership(creds);
  skillDetailLoading.set(true);
  skillDetailError.set(null);
  try {
    const [detailRes, versionsRes] = await Promise.allSettled([
      fetchTeamSkillDetailById(creds, skillId, refreshToken),
      fetchSkillVersions(creds, skillId, refreshToken),
    ]);
    if (seq !== skillDetailLoadSeq || !isAccountOwnershipCurrent(authCap)) return null;
    if (versionsRes.status === "fulfilled") {
      skillVersionsById.update((m) => ({ ...m, [skillId]: versionsRes.value }));
    }
    if (detailRes.status === "fulfilled" && detailRes.value && typeof detailRes.value === "object") {
      const fallback = spaceSkills().find((s) => s.id === skillId);
      const detail = normalizeSkillDetailPayload(detailRes.value, fallback);
      applySkillDetailToStores(detail);
      return detail;
    }
    // Fallback to `/files` endpoint if `/skills/:id` fails partially
    const fallbackFiles = await fetchSkillFiles(creds, skillId, refreshToken).catch((err) => {
      reportSilentError("team.skill.fallbackFiles", err);
      return null;
    });
    if (seq !== skillDetailLoadSeq || !isAccountOwnershipCurrent(authCap)) return null;
    if (fallbackFiles) {
      skillFilesById.update((m) => ({ ...m, [skillId]: fallbackFiles }));
    }
    if (detailRes.status === "rejected") {
      skillDetailError.set(
        detailRes.reason instanceof Error ? detailRes.reason.message : String(detailRes.reason),
      );
    }
    return null;
  } finally {
    if (seq === skillDetailLoadSeq) {
      skillDetailLoading.set(false);
    }
  }
}

export async function openSkillDetailAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  skillId: string,
  refreshToken: RefreshTokenFn,
): Promise<TeamSkillDetail | null> {
  selectedSkillId.set(skillId);
  if (!skillId) return null;
  return loadSkillFilesAndVersions(mode, creds, skillId, refreshToken);
}

export async function restoreSkillVersionAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  skillId: string;
  version: number;
  expectedVersion?: number;
  refreshToken: RefreshTokenFn;
}): Promise<TeamSkillDetail | null> {
  const versions = skillVersionsById()[params.skillId] ?? [];
  const currentDetail = skillDetailsById()[params.skillId];
  const currentSummary = spaceSkills().find((s) => s.id === params.skillId);
  const expected =
    params.expectedVersion ?? currentDetail?.version ?? currentSummary?.version ?? versions[0]?.version;
  const target = versions.find((v) => v.version === params.version);
  if (params.mode === "real" && params.creds) {
    const authCap = captureAccountOwnership(params.creds);
    const raw = await restoreSkillVersion(
      params.creds,
      params.skillId,
      params.version,
      expected,
      params.refreshToken,
    );
    if (!isAccountOwnershipCurrent(authCap)) return null;
    const nextVersions = await fetchSkillVersions(
      params.creds,
      params.skillId,
      params.refreshToken,
    ).catch((err) => {
      reportSilentError("team.skill.refreshVersions", err);
      return null;
    });
    if (!isAccountOwnershipCurrent(authCap)) return null;
    if (nextVersions) {
      skillVersionsById.update((m) => ({ ...m, [params.skillId]: nextVersions }));
    }
    if (raw && typeof raw === "object") {
      const normalized = normalizeSkillDetailPayload(raw, currentSummary);
      applySkillDetailToStores(normalized);
      return normalized;
    }
    return loadSkillFilesAndVersions(params.mode, params.creds, params.skillId, params.refreshToken);
  }
  if (target) {
    const nextVersion = (expected ?? 1) + 1;
    const nextFiles: TeamSkillFile[] = (target.files ?? []).map((f, idx) => ({
      id: `sf-restored-${nextVersion}-${idx}`,
      path: f.path,
      content: f.content,
      size: f.content.length,
    }));
    const nowIso = new Date().toISOString();
    const updatedDetail: TeamSkillDetail = {
      id: params.skillId,
      space_id: currentDetail?.space_id ?? currentSummary?.space_id,
      name: target.name ?? currentDetail?.name ?? currentSummary?.name ?? "",
      description: target.description ?? currentDetail?.description ?? currentSummary?.description ?? "",
      content: target.content,
      version: nextVersion,
      origin: currentDetail?.origin ?? currentSummary?.origin ?? null,
      created_by: currentDetail?.created_by ?? currentSummary?.created_by,
      created_by_name: currentDetail?.created_by_name ?? currentSummary?.created_by_name,
      created_at: currentDetail?.created_at ?? currentSummary?.created_at,
      employee_count: currentDetail?.employees.length ?? currentSummary?.employee_count ?? 0,
      can_manage: currentDetail?.can_manage ?? currentSummary?.can_manage ?? true,
      labels: currentDetail?.labels ?? currentSummary?.labels ?? [],
      updated_at: nowIso,
      files: nextFiles.length > 0 ? nextFiles : (skillFilesById()[params.skillId] ?? []),
      employees: currentDetail?.employees ?? [],
    };
    applySkillDetailToStores(updatedDetail);
    skillVersionsById.update((m) => ({
      ...m,
      [params.skillId]: [
        {
          version: nextVersion,
          name: updatedDetail.name,
          description: updatedDetail.description,
          summary: `v${nextVersion}`,
          author_name: updatedDetail.created_by_name,
          created_by_type: "member",
          restored_from_version: params.version,
          content_size: updatedDetail.content.length,
          file_count: updatedDetail.files.length,
          created_at: nowIso,
          content: updatedDetail.content,
          files: updatedDetail.files.map((f) => ({ path: f.path, content: f.content ?? "" })),
        },
        ...(m[params.skillId] ?? []),
      ],
    }));
    return updatedDetail;
  }
  return null;
}

// --- Team Chat management ---

export async function togglePinTeamChatAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  chatId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const target = teamChats().find((c) => c.id === params.chatId);
  if (!target) return;
  const pinned = !Boolean(target.pinned);
  if (params.mode === "real" && params.creds) {
    await pinTeamChat(params.creds, params.chatId, pinned, params.refreshToken);
  }
  const pinnedAt = pinned ? new Date().toISOString() : null;
  teamChats.update((list) =>
    list
      .map((c) => (c.id === params.chatId ? { ...c, pinned, pinned_at: pinnedAt } : c))
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))),
  );
}

export async function toggleArchiveTeamChatAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  chatId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const target = teamChats().find((c) => c.id === params.chatId);
  if (!target) return;
  const archived = !(Boolean(target.archived) || target.status === "archived");
  if (params.mode === "real" && params.creds) {
    await archiveTeamChat(params.creds, params.chatId, archived, params.refreshToken);
  }
  teamChats.update((list) =>
    list.map((c) =>
      c.id === params.chatId
        ? { ...c, archived, status: archived ? "archived" : "active" }
        : c,
    ),
  );
}

export async function deleteTeamChatAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  chatId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await deleteTeamChat(params.creds, params.chatId, params.refreshToken);
  }
  const remaining = teamChats().filter((c) => c.id !== params.chatId);
  teamChats.set(remaining);
  deleteChatScrollSnapshotsByTarget("team", params.chatId);
  if (activeChatId() === params.chatId) {
    activeChatId.set(remaining[0]?.id ?? "");
  }
}

export async function markTeamChatReadAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  chatId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await markTeamChatRead(params.creds, params.chatId, params.refreshToken);
  }
  teamChats.update((list) =>
    list.map((c) => (c.id === params.chatId ? { ...c, unread_count: 0, has_unread: false } : c)),
  );
}

/** They have been read, here or on another computer. */
export function noteChatsRead(chatIds: readonly string[]): void {
  const read = new Set(chatIds);
  teamChats.update((list) =>
    list.map((c) =>
      read.has(c.id) && (c.unread_count || c.has_unread)
        ? { ...c, unread_count: 0, has_unread: false }
        : c,
    ),
  );
}

export async function regenerateTeamChatTitleAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  chatId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  let nextTitle = "";
  if (params.mode === "real" && params.creds) {
    nextTitle = await regenerateTeamChatTitle(
      params.creds,
      params.chatId,
      params.refreshToken,
      currentLocale(),
    );
    if (nextTitle.trim()) {
      await renameTeamChat(params.creds, params.chatId, nextTitle.trim(), params.refreshToken);
    }
  } else {
    const cur = teamChats().find((c) => c.id === params.chatId);
    nextTitle = `${cur?.employee_name ?? "员工"} · 智能主题摘要`;
  }
  if (nextTitle.trim()) {
    teamChats.update((list) =>
      list.map((c) => (c.id === params.chatId ? { ...c, title: nextTitle.trim() } : c)),
    );
  }
}
