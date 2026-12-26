import { Storage, signal, untracked } from "nsh";
import { tr } from "../../i18n";
import { reportSilentError } from "../diagnosticsStore";
import { scopedStorageKey } from "../persistence";
import {
  captureAccountOwnership,
  isAccountOwnershipCurrent,
  isTargetSpaceCurrent,
  type ExpectedSpaceContext,
} from "../authEpoch";
import { resetEmployeePages } from "../employeePageStore";
import {
  clearSpaceInviteUrlOnRevoke,
  getSpaceInviteGenerationSeq,
} from "../teamSpaceSettingsStore";

import type { RefreshTokenFn } from "../../transport/nodeClient";
import {
  fetchGuestSpaceSnapshot,
  fetchMyServerProfile,
  fetchProjectSubscription,
  fetchSpaceShareLinks,
  leaveTeamSpace,
  revokeSpaceShareLink,
  rotateVcsConnectionWebhook,
  setProjectSubscription,
  updateMyServerProfile,
  type ServerProfileInfo,
} from "../../transport/teamP2Client";
import type { AwbSessionCredentials, ConnectionMode } from "../../transport/types";
import { messageOf } from "../../utils/errors";

// ---------------------------------------------------------------------------
// Signals — Employees, Goals, Projects, Squads, Skills, Templates, Space & Profile
// ---------------------------------------------------------------------------

export const projectSubscribedById = signal<Record<string, boolean>>({});
export const serverProfile = signal<ServerProfileInfo>({
  display_name: "",
  avatar: "",
  avatar_missing: false,
  display_name_managed: false,
});

const PROFILE_CACHE_SUFFIX = "awb.profile.v1";

export interface LocalProfileCacheRecord {
  display_name: string;
  avatar: string;
  display_name_managed?: boolean;
  pending?: boolean;
  updatedAt?: number;
}

async function readLocalProfileCache(owner?: string): Promise<LocalProfileCacheRecord | null> {
  const key = scopedStorageKey(PROFILE_CACHE_SUFFIX, owner);
  if (!key) return null;
  try {
    const raw = await Storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalProfileCacheRecord>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      display_name: typeof parsed.display_name === "string" ? parsed.display_name : "",
      avatar: typeof parsed.avatar === "string" ? parsed.avatar : "",
      display_name_managed: Boolean(parsed.display_name_managed),
      pending: Boolean(parsed.pending),
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : undefined,
    };
  } catch {
    // Corrupt stored draft-builder JSON falls back to empty state.
    return null;
  }
}

async function writeLocalProfileCache(record: LocalProfileCacheRecord, owner?: string): Promise<void> {
  const key = scopedStorageKey(PROFILE_CACHE_SUFFIX, owner);
  if (!key) return;
  try {
    await Storage.setItem(key, JSON.stringify({ ...record, updatedAt: Date.now() }));
  } catch (err) {
    reportSilentError("team.writeLocalProfileCache", err);
  }
}

/** Hydrates cached per-account profile (name + avatar) on startup before network sync (`B14.2`). */
export async function hydrateLocalProfileCacheForAccount(owner: string): Promise<void> {
  const cached = await readLocalProfileCache(owner);
  if (!cached) return;
  serverProfile.set({
    display_name: cached.display_name,
    avatar: cached.avatar,
    avatar_missing: false,
    display_name_managed: Boolean(cached.display_name_managed),
  });
}

/**
 * Online profile sync (`B14.2`):
 * 1) Flushes any offline-deferred (`pending: true`) local profile edit first.
 * 2) Fetches authoritative `GET /team/v1/me/profile`.
 * 3) If `avatar_missing` is true and a local data-URI avatar exists, re-uploads it automatically to self-heal.
 */
export async function syncProfileOnOnlineAction(
  creds: AwbSessionCredentials,
  owner: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const authCap = captureAccountOwnership(creds);
  const seq = ++serverProfileSeq;
  const cached = await readLocalProfileCache(owner);
  if (cached?.pending) {
    try {
      const patch: { display_name?: string; avatar?: string } = {};
      if (!cached.display_name_managed && cached.display_name.trim()) {
        patch.display_name = cached.display_name.trim();
      }
      patch.avatar = cached.avatar;
      const flushed = await updateMyServerProfile(creds, patch, refreshToken);
      if (seq !== serverProfileSeq || !isAccountOwnershipCurrent(authCap)) return;
      serverProfile.set(flushed);
      await writeLocalProfileCache(
        {
          display_name: flushed.display_name,
          avatar: flushed.avatar,
          display_name_managed: flushed.display_name_managed,
          pending: false,
        },
        owner,
      );
      return;
    } catch {
      // Fall through to GET or keep pending for next reconnect
    }
  }
  try {
    let remote = await fetchMyServerProfile(creds, refreshToken);
    if (seq !== serverProfileSeq || !isAccountOwnershipCurrent(authCap)) return;
    if (remote.avatar_missing && cached?.avatar && cached.avatar.startsWith("data:image/")) {
      try {
        remote = await updateMyServerProfile(creds, { avatar: cached.avatar }, refreshToken);
        if (seq !== serverProfileSeq || !isAccountOwnershipCurrent(authCap)) return;
      } catch {
        // Keep remote response even if self-heal fails transiently
      }
    }
    serverProfile.set(remote);
    await writeLocalProfileCache(
      {
        display_name: remote.display_name,
        avatar: remote.avatar,
        display_name_managed: remote.display_name_managed,
        pending: false,
      },
      owner,
    );
  } catch {
    // Keep cached profile while offline
  }
}
export const guestSpacePreview = signal<{
  projects: Array<{ id: string; title: string; description: string }>;
  issues: Array<{ id: string; identifier: string; title: string; status: string }>;
  notices: Array<{ id: string; issue_id: string; title: string; read: boolean }>;
} | null>(null);
export const spaceShareLinks = signal<Array<{ id: string; code: string; role: string; url?: string; use_count?: number; created_at?: string; expires_at?: string | null }>>([]);
export const lastRotatedVcsSecret = signal<{ connId: string; webhook_secret: string } | null>(null);

export const STALE_PROFILE_LOAD_RESULT = "Stale profile load ignored";
export const STALE_PROFILE_SAVE_RESULT = "Stale profile save ignored";
export const OFFLINE_PROFILE_SAVED_RESULT = "Profile saved offline";
export const STALE_SHARE_LINKS_RESULT = "Stale share links operation ignored";

let serverProfileSeq = 0;
let spaceShareLinksSeq = 0;
let spaceShareLinksContextSeq = 0;
let spaceShareLinksLoadedSpaceId: string | null = null;
let spaceShareLinksLoadedOwner: string | null = null;
let spaceShareLinksLoadedEpoch = -1;

export function invalidateServerProfileRequests(): number {
  serverProfileSeq += 1;
  return serverProfileSeq;
}

/**
 * Invalidates all in-flight Team Space share-link loads and revocations (space switch,
 * leave, close, reopen, or account change). Clears cached `spaceShareLinks` when `clearData: true`
 * or when transitioning to a different `nextSpaceId`.
 */
export function invalidateSpaceShareLinksRequests(opts?: {
  clearData?: boolean;
  nextSpaceId?: string;
}): number {
  spaceShareLinksContextSeq += 1;
  spaceShareLinksSeq += 1;
  const shouldClear =
    Boolean(opts?.clearData) ||
    (opts?.nextSpaceId !== undefined && spaceShareLinksLoadedSpaceId !== opts.nextSpaceId);
  if (shouldClear) {
    if (untracked(spaceShareLinks).length > 0) spaceShareLinks.set([]);
    spaceShareLinksLoadedSpaceId = null;
    spaceShareLinksLoadedOwner = null;
    spaceShareLinksLoadedEpoch = -1;
  }
  return spaceShareLinksSeq;
}

export function resetOrgSpaceP2State(): void {
  resetEmployeePages();
  serverProfileSeq += 1;
  invalidateSpaceShareLinksRequests({ clearData: true });
  projectSubscribedById.set({});
  serverProfile.set({ display_name: "", avatar: "", avatar_missing: false, display_name_managed: false });
  guestSpacePreview.set(null);
  spaceShareLinks.set([]);
  lastRotatedVcsSecret.set(null);
}

export function seedDemoOrgSpaceP2State(): void {
  serverProfile.set({ display_name: "Demo Operator", avatar: "", avatar_missing: false });
  spaceShareLinks.set([
    { id: "sl-demo-1", code: "demo-invite-2026", role: "member", created_at: "2026-12-10T00:00:00Z", expires_at: null },
  ]);
}

// ---------------------------------------------------------------------------
// Actions — Employees, Goals, Projects, Squads, Skills, Templates, Space & Profile
// ---------------------------------------------------------------------------

export async function manageGoalAndProjectP2Action(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  op:
    | { kind: "project-subscription-get"; projectId: string }
    | { kind: "project-subscription-set"; projectId: string; subscribed: boolean },
  refreshToken?: RefreshTokenFn,
): Promise<string> {
  if (mode === "demo" || !creds) {
    if (op.kind === "project-subscription-set") {
      projectSubscribedById.set({ ...projectSubscribedById(), [op.projectId]: op.subscribed });
    }
    return `Completed ${op.kind}`;
  }
  switch (op.kind) {
    case "project-subscription-get": {
      const res = await fetchProjectSubscription(creds, op.projectId, refreshToken);
      projectSubscribedById.set({ ...projectSubscribedById(), [op.projectId]: res.subscribed });
      return res.subscribed ? "Subscribed" : "Unsubscribed";
    }
    case "project-subscription-set": {
      const res = await setProjectSubscription(creds, op.projectId, op.subscribed, refreshToken);
      projectSubscribedById.set({ ...projectSubscribedById(), [op.projectId]: res.subscribed });
      return res.subscribed ? "Subscribed to project" : "Unsubscribed";
    }
  }
}

export async function manageSquadSkillTemplateSpaceP2Action(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  op:
    | { kind: "profile-load" }
    | { kind: "profile-save"; displayName?: string; avatar?: string }
    | { kind: "space-leave"; spaceId: string }
    | { kind: "share-links-load"; spaceId: string; expectedSpaceContext?: ExpectedSpaceContext }
    | { kind: "share-link-revoke"; spaceId: string; linkId: string; expectedSpaceContext?: ExpectedSpaceContext }
    | { kind: "guest-portal-load"; spaceId: string }
    | { kind: "vcs-rotate-webhook"; connId: string },
  refreshToken?: RefreshTokenFn,
): Promise<string> {
  if (mode === "demo" || !creds) {
    if (op.kind === "profile-save") {
      const prev = serverProfile();
      serverProfile.set({
        ...prev,
        display_name: op.displayName !== undefined ? op.displayName : prev.display_name,
        avatar: op.avatar !== undefined ? op.avatar : prev.avatar,
        avatar_missing: false,
      });
    } else if (op.kind === "guest-portal-load") {
      guestSpacePreview.set({
        projects: [{ id: "proj-nsh", title: `${tr("app.title")} NSH Desktop`, description: "Guest visible project" }],
        issues: [{ id: "iss-101", identifier: "BEA-101", title: "Verify Guest Portal", status: "in_progress" }],
        notices: [{ id: "gn-1", issue_id: "iss-101", title: "New comment on BEA-101", read: false }],
      });
    } else if (op.kind === "vcs-rotate-webhook") {
      lastRotatedVcsSecret.set({ connId: op.connId, webhook_secret: `whsec_demo_${Date.now().toString(36)}` });
    } else if (op.kind === "share-links-load") {
      if (spaceShareLinksLoadedSpaceId !== op.spaceId || spaceShareLinks().length === 0) {
        spaceShareLinksLoadedSpaceId = op.spaceId;
        spaceShareLinks.set([
          { id: "sl-demo-1", code: "demo-invite-2026", role: "member", created_at: "2026-12-10T00:00:00Z", expires_at: null },
        ]);
      }
    } else if (op.kind === "share-link-revoke") {
      const revoked = spaceShareLinks().find((l) => l.id === op.linkId);
      spaceShareLinks.set(spaceShareLinks().filter((l) => l.id !== op.linkId));
      clearSpaceInviteUrlOnRevoke({
        spaceId: op.spaceId,
        linkId: op.linkId,
        revokedUrl: revoked?.url,
        revokedCode: revoked?.code,
      });
    }
    return `Completed ${op.kind}`;
  }
  const authCap = captureAccountOwnership(creds);
  switch (op.kind) {
    case "profile-load": {
      const seq = ++serverProfileSeq;
      const loaded = await fetchMyServerProfile(creds, refreshToken);
      if (seq !== serverProfileSeq || !isAccountOwnershipCurrent(authCap)) {
        return STALE_PROFILE_LOAD_RESULT;
      }
      serverProfile.set(loaded);
      await writeLocalProfileCache(
        {
          display_name: loaded.display_name,
          avatar: loaded.avatar,
          display_name_managed: loaded.display_name_managed,
          pending: false,
        },
        authCap.owner,
      );
      return "Profile loaded";
    }
    case "profile-save": {
      const seq = ++serverProfileSeq;
      const patch: { display_name?: string; avatar?: string } = {};
      if (op.displayName !== undefined) patch.display_name = op.displayName;
      if (op.avatar !== undefined) patch.avatar = op.avatar;
      try {
        const saved = await updateMyServerProfile(creds, patch, refreshToken);
        if (seq !== serverProfileSeq || !isAccountOwnershipCurrent(authCap)) {
          return STALE_PROFILE_SAVE_RESULT;
        }
        serverProfile.set(saved);
        await writeLocalProfileCache(
          {
            display_name: saved.display_name,
            avatar: saved.avatar,
            display_name_managed: saved.display_name_managed,
            pending: false,
          },
          authCap.owner,
        );
        return "Profile updated";
      } catch (err) {
        if (seq !== serverProfileSeq || !isAccountOwnershipCurrent(authCap)) {
          return STALE_PROFILE_SAVE_RESULT;
        }
        const msg = messageOf(err);
        if (/display_name_managed_by_directory/i.test(msg)) {
          throw new Error(tr("settings.profile.managedByDirectory"));
        }
        const isNetwork =
          /ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ENOTFOUND|fetch failed|failed to fetch|network/i.test(msg);
        if (isNetwork) {
          const prev = serverProfile();
          const nextLocal: ServerProfileInfo = {
            ...prev,
            display_name: op.displayName !== undefined ? op.displayName : prev.display_name,
            avatar: op.avatar !== undefined ? op.avatar : prev.avatar,
            avatar_missing: false,
          };
          serverProfile.set(nextLocal);
          await writeLocalProfileCache(
            {
              display_name: nextLocal.display_name,
              avatar: nextLocal.avatar,
              display_name_managed: nextLocal.display_name_managed,
              pending: true,
            },
            authCap.owner,
          );
          return OFFLINE_PROFILE_SAVED_RESULT;
        }
        throw err;
      }
    }
    case "space-leave":
      await leaveTeamSpace(creds, op.spaceId, refreshToken);
      return "Left space";
    case "share-links-load": {
      const expected = op.expectedSpaceContext ?? "any";
      if (
        spaceShareLinksLoadedSpaceId !== op.spaceId ||
        spaceShareLinksLoadedOwner !== authCap.owner ||
        spaceShareLinksLoadedEpoch !== authCap.epoch
      ) {
        spaceShareLinks.set([]);
        spaceShareLinksLoadedSpaceId = null;
        spaceShareLinksLoadedOwner = null;
        spaceShareLinksLoadedEpoch = -1;
      }
      const seq = ++spaceShareLinksSeq;
      const startCtxSeq = spaceShareLinksContextSeq;
      const links = await fetchSpaceShareLinks(creds, op.spaceId, refreshToken);
      if (
        seq !== spaceShareLinksSeq ||
        startCtxSeq !== spaceShareLinksContextSeq ||
        !isAccountOwnershipCurrent(authCap) ||
        !isTargetSpaceCurrent(op.spaceId, expected, authCap)
      ) {
        return STALE_SHARE_LINKS_RESULT;
      }
      spaceShareLinks.set(links);
      spaceShareLinksLoadedSpaceId = op.spaceId;
      spaceShareLinksLoadedOwner = authCap.owner;
      spaceShareLinksLoadedEpoch = authCap.epoch;
      return "Loaded share links";
    }
    case "share-link-revoke": {
      const expected = op.expectedSpaceContext ?? "any";
      const startCtxSeq = spaceShareLinksContextSeq;
      const startedAtGenSeq = getSpaceInviteGenerationSeq();
      const revokedEntry = spaceShareLinks().find((l) => l.id === op.linkId);
      await revokeSpaceShareLink(creds, op.spaceId, op.linkId, refreshToken);
      if (
        startCtxSeq !== spaceShareLinksContextSeq ||
        !isAccountOwnershipCurrent(authCap) ||
        !isTargetSpaceCurrent(op.spaceId, expected, authCap)
      ) {
        return STALE_SHARE_LINKS_RESULT;
      }
      // Advance read sequence so any earlier in-flight share-links-load cannot resurrect the revoked link.
      spaceShareLinksSeq += 1;
      if (spaceShareLinksLoadedSpaceId === null || spaceShareLinksLoadedSpaceId === op.spaceId) {
        spaceShareLinks.set(spaceShareLinks().filter((l) => l.id !== op.linkId));
        spaceShareLinksLoadedSpaceId = op.spaceId;
        spaceShareLinksLoadedOwner = authCap.owner;
        spaceShareLinksLoadedEpoch = authCap.epoch;
      }
      clearSpaceInviteUrlOnRevoke({
        spaceId: op.spaceId,
        linkId: op.linkId,
        revokedUrl: revokedEntry?.url,
        revokedCode: revokedEntry?.code,
        startedAtGenSeq,
        ownership: authCap,
      });
      return "Share link revoked";
    }
    case "guest-portal-load": {
      const snapshot = await fetchGuestSpaceSnapshot(creds, op.spaceId, refreshToken);
      if (isAccountOwnershipCurrent(authCap) && isTargetSpaceCurrent(op.spaceId, "any", authCap)) {
        guestSpacePreview.set(snapshot);
      }
      return "Loaded guest portal";
    }
    case "vcs-rotate-webhook": {
      const res = await rotateVcsConnectionWebhook(creds, op.connId, refreshToken);
      if (res.webhook_secret) {
        lastRotatedVcsSecret.set({ connId: op.connId, webhook_secret: res.webhook_secret });
      }
      return res.webhook_secret ? "Webhook secret rotated" : "Webhook rotated";
    }
  }
}
