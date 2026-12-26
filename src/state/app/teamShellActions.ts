/**
 * [INPUT]:  Team space navigation, settings, and share-link actions.
 * [OUTPUT]: Space lifecycle actions (`switchActiveSpace`, `createNewTeamSpace`, `saveActiveSpaceGeneral`,
 *           `togglePinSpaceById`, `generateActiveSpaceInviteLink`) plus unified re-exports of
 *           `teamIssueShellActions.ts` and `teamOrgShellActions.ts`.
 * [POS]:    `src/state/app/`, re-exported by `src/state/appStore.ts`.
 */
import {
  createSpaceShareLink,
  createTeamSpace,
  fetchTeamInboxPage,
  pinTeamSpace,
  updateTeamSpace,
} from "../../transport/teamClient";
import type { TeamSpaceItem } from "../../transport/types";
import {
  captureAccountOwnership,
  isAccountOwnershipCurrent,
  isTargetSpaceCurrent,
  type ExpectedSpaceContext,
} from "../authEpoch";
import { reportSilentError } from "../diagnosticsStore";
import { closeIssueWindows } from "../issueWindowStore";
import { seedSeenTeamInboxItems } from "../notificationsController";
import {
  loadSavedViewsAction,
  loadSpaceSettingsP1Action,
  loadSpaceUsageOverviewAction,
  resetSpaceNotificationPrefsLoadState,
} from "../teamP1Store";
import {
  activeRunTranscript,
  archivedInboxCursor,
  archivedInboxItems,
  invalidateInboxSecondaryRequests,
  invalidateSpaceShareLinksRequests,
  lastRotatedVcsSecret,
  manageInboxP2Action,
  manageSquadSkillTemplateSpaceP2Action,
  snoozedInboxItems,
} from "../teamP2Store";
import {
  beginSpaceInviteGeneration,
  deriveSpaceSlug,
  employeeEnvById,
  invalidateSpaceSettingsRequests,
  isSpaceInviteGenerationCurrent,
  loadRealTeamSpaceSettings,
  normalizeSpacePrefix,
  resetTeamSpaceSettingsState,
  selectedEmployeeId,
  setSpaceInviteUrlForSpace,
  spaceDetailSnapshot,
  spaceInviteUrl,
} from "../teamSpaceSettingsStore";
import {
  loadRealTeamDomain,
  resetTeamDomainState,
  teamInboxCursor,
  teamInboxHasMore,
} from "../teamStore";
import {
  clearIssueSelection,
  selectedAutopilotDetailId,
  selectedGoalDetailId,
  selectedProjectDetailId,
} from "../teamWaveCStore";
import { inMain } from "../windowState";
import {
  activeIssueId,
  activeSpace,
  activeSpaceId,
  activeTeamNav,
  connectionMode,
  credentials,
  issuesById,
  loadSpaceDictionary,
  refreshCurrentCredentials,
  settingsOpen,
  settingsSpaceId,
  spaces,
  teamInbox,
} from "./coreSignals";
import { openIssueInMain, stopIssueLoads } from "./teamIssueShellActions";

export * from "./teamIssueShellActions";
export * from "./teamOrgShellActions";

let spaceSwitchSeq = 0;

export async function switchActiveSpace(spaceId: string): Promise<void> {
  if (!spaceId || activeSpaceId() === spaceId) return;
  const seq = ++spaceSwitchSeq;
  // Cancel & clear outgoing Space A state BEFORE updating `activeSpaceId` so reactive views
  // (like `TeamInboxPane` archived/snoozed tabs) start fresh Space B requests without being
  // immediately invalidated by post-switch cleanup.
  invalidateInboxSecondaryRequests();
  invalidateSpaceSettingsRequests({ clearData: true });
  invalidateSpaceShareLinksRequests({ clearData: true });
  resetSpaceNotificationPrefsLoadState();
  clearIssueSelection();
  selectedEmployeeId.set(null);
  selectedGoalDetailId.set(null);
  selectedProjectDetailId.set(null);
  selectedAutopilotDetailId.set(null);
  activeIssueId.set("");
  closeIssueWindows();
  issuesById.set({});
  teamInbox.set([]);
  lastRotatedVcsSecret.set(null);
  employeeEnvById.set({});
  spaceInviteUrl.set("");
  activeRunTranscript.set(null);
  stopIssueLoads();
  archivedInboxItems.set([]);
  archivedInboxCursor.set(null);
  snoozedInboxItems.set([]);
  teamInboxCursor.set(null);
  teamInboxHasMore.set(false);
  activeSpaceId.set(spaceId);
  const creds = credentials();
  const targetSpace = spaces().find((s) => s.id === spaceId);
  if (targetSpace?.role === "guest") {
    resetTeamDomainState();
    resetTeamSpaceSettingsState();
    void manageSquadSkillTemplateSpaceP2Action(
      connectionMode(),
      creds,
      { kind: "guest-portal-load", spaceId },
      refreshCurrentCredentials,
    ).catch((err) => reportSilentError("team.switchGuestPortal", err));
    return;
  }
  if (connectionMode() === "real" && creds) {
    const authCap = captureAccountOwnership(creds);
    const isStillCurrentSpace = () =>
      seq === spaceSwitchSeq &&
      activeSpaceId() === spaceId &&
      connectionMode() === "real" &&
      isAccountOwnershipCurrent(authCap);

    const inboxLoad = fetchTeamInboxPage(creds, spaceId, undefined, refreshCurrentCredentials)
      .catch((err) => {
        reportSilentError("team.inbox.loadFallback", err);
        return {
          items: [],
          next_cursor: null,
          has_more: false,
        };
      })
      .then(async (inboxPage) => {
        if (!isStillCurrentSpace()) return;
        teamInbox.set(inboxPage.items);
        teamInboxCursor.set(inboxPage.next_cursor);
        teamInboxHasMore.set(inboxPage.has_more);
        seedSeenTeamInboxItems(spaceId, inboxPage.items);
        if (!activeIssueId() && inboxPage.items[0] && activeTeamNav() === "inbox") {
          await openIssueInMain(inboxPage.items[0].issue_id);
        }
      });

    await Promise.all([
      loadSpaceDictionary(creds, spaceId).catch((err) => reportSilentError("team.switchCatalog", err)),
      inboxLoad,
      manageInboxP2Action("real", creds, { kind: "refresh-summary" }, refreshCurrentCredentials).catch((err) =>
        reportSilentError("team.switchUnreadSummary", err),
      ),
      loadRealTeamDomain(creds, spaceId, refreshCurrentCredentials).catch((err) =>
        reportSilentError("team.switchDomain", err),
      ),
      loadRealTeamSpaceSettings(creds, spaceId, refreshCurrentCredentials, {
        expectedSpaceContext: "active",
      }).catch((err) => reportSilentError("team.switchSpaceSettings", err)),
      loadSavedViewsAction("real", creds, spaceId, refreshCurrentCredentials).catch((err) =>
        reportSilentError("team.switchSavedViews", err),
      ),
      loadSpaceSettingsP1Action("real", creds, spaceId, refreshCurrentCredentials, {
        expectedSpaceContext: "active",
      }).catch((err) => reportSilentError("team.switchSpaceSettingsP1", err)),
      loadSpaceUsageOverviewAction("real", creds, spaceId, 30, refreshCurrentCredentials).catch((err) =>
        reportSilentError("team.switchUsageOverview", err),
      ),
    ]);
  }
}

export async function createNewTeamSpace(input: {
  name: string;
  slug?: string;
  issue_prefix?: string;
  description?: string;
}): Promise<{ ok: true; space: TeamSpaceItem } | { ok: false; error: string }> {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "空间名称不能为空" };
  const slug = input.slug?.trim() ? deriveSpaceSlug(input.slug) : deriveSpaceSlug(name);
  const issue_prefix = normalizeSpacePrefix(input.issue_prefix ?? "", slug);
  const description = input.description?.trim() ?? "";

  const creds = credentials();
  const owner = creds ? captureAccountOwnership(creds) : null;
  const created =
    connectionMode() === "real" && creds
      ? await createTeamSpace(
          creds,
          { name, slug, issue_prefix, description },
          refreshCurrentCredentials,
        )
      : {
          id: `space-${slug}-${Date.now().toString(36)}`,
          name,
          slug,
          role: "owner",
          issue_prefix,
          description,
          pinned: false,
        };
  if (owner && !isAccountOwnershipCurrent(owner)) {
    return { ok: true, space: created };
  }
  spaces.update((list) => [created, ...list.filter((s) => s.id !== created.id)]);
  await switchActiveSpace(created.id);
  return { ok: true, space: created };
}

export async function saveActiveSpaceGeneral(patch: {
  icon?: string;
  name?: string;
  description?: string;
  context?: string;
  issue_prefix?: string;
  settings?: Record<string, unknown>;
}): Promise<boolean> {
  const sp = activeSpace();
  if (!sp) return false;
  const nextName = patch.name !== undefined ? patch.name.trim() : sp.name;
  if (!nextName) return false;
  const wirePatch: typeof patch = {};
  if (patch.icon !== undefined) wirePatch.icon = patch.icon;
  if (patch.name !== undefined) wirePatch.name = nextName;
  if (patch.description !== undefined) wirePatch.description = patch.description.trim();
  if (patch.context !== undefined) wirePatch.context = patch.context;
  if (patch.issue_prefix !== undefined) wirePatch.issue_prefix = normalizeSpacePrefix(patch.issue_prefix, sp.slug);
  if (patch.settings !== undefined) wirePatch.settings = patch.settings;
  const creds = credentials();
  const owner = creds ? captureAccountOwnership(creds) : null;
  const mergeSpace = (s: TeamSpaceItem): TeamSpaceItem => ({
    ...s,
    ...wirePatch,
    ...(wirePatch.settings ? { settings: { ...(s.settings ?? {}), ...wirePatch.settings } } : {}),
  });
  if (connectionMode() === "real" && creds) {
    await updateTeamSpace(creds, sp.id, wirePatch, refreshCurrentCredentials);
    if (owner && !isAccountOwnershipCurrent(owner)) return true;
  }
  spaces.update((list) => list.map((s) => (s.id === sp.id ? mergeSpace(s) : s)));
  const snap = spaceDetailSnapshot();
  if (snap && snap.id === sp.id) spaceDetailSnapshot.set(mergeSpace(snap));
  return true;
}

export async function togglePinSpaceById(spaceId: string): Promise<boolean> {
  const sp = spaces().find((s) => s.id === spaceId);
  if (!sp) return false;
  const desired = !Boolean(sp.pinned);
  const creds = credentials();
  const owner = creds ? captureAccountOwnership(creds) : null;
  let nextPinned = desired;
  if (connectionMode() === "real" && creds) {
    const res = await pinTeamSpace(creds, sp.id, desired, refreshCurrentCredentials);
    nextPinned = res.pinned;
    if (owner && !isAccountOwnershipCurrent(owner)) return nextPinned;
  }
  spaces.update((list) => {
    const updated = list.map((s) => (s.id === sp.id ? { ...s, pinned: nextPinned } : s));
    return updated.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  });
  return nextPinned;
}

export async function generateActiveSpaceInviteLink(
  role: "member" | "admin" = "member",
  expiresInHours: number | null = 168,
  explicitSpaceId?: string,
  opts?: { expectedSpaceContext?: ExpectedSpaceContext },
): Promise<string> {
  const hasExplicitSpace = explicitSpaceId !== undefined;
  const targetId = hasExplicitSpace
    ? explicitSpaceId.trim()
    : inMain(settingsOpen) && inMain(settingsSpaceId)
      ? inMain(settingsSpaceId)!
      : activeSpaceId();
  if (!targetId) return "";
  // Never fall back to `activeSpace()` when an explicit target space ID is invalid or gone.
  const sp = spaces().find((s) => s.id === targetId) ?? (hasExplicitSpace ? null : activeSpace());
  if (!sp || sp.role === "guest") return "";
  const expected: ExpectedSpaceContext =
    opts?.expectedSpaceContext ??
    (inMain(settingsOpen) && inMain(settingsSpaceId) === sp.id ? "settings" : "any");
  const creds = credentials();
  if (connectionMode() === "real" && creds) {
    const authCap = captureAccountOwnership(creds);
    // Validate space context BEFORE issuing POST so a stale/removed target never fires a mutation.
    if (!isTargetSpaceCurrent(sp.id, expected, authCap)) {
      return "";
    }
    const genSeq = beginSpaceInviteGeneration();
    const res = await createSpaceShareLink(creds, sp.id, role, expiresInHours, refreshCurrentCredentials);
    if (
      !isSpaceInviteGenerationCurrent(genSeq) ||
      !isAccountOwnershipCurrent(authCap) ||
      !isTargetSpaceCurrent(sp.id, expected, authCap)
    ) {
      return "";
    }
    setSpaceInviteUrlForSpace(res.url, sp.id, authCap, res.id, genSeq);
    return res.url;
  }
  if (!isTargetSpaceCurrent(sp.id, expected)) {
    return "";
  }
  const url = `https://demo.local/team/join/${sp.slug}-${Date.now().toString(36).slice(-4)}`;
  setSpaceInviteUrlForSpace(url, sp.id);
  return url;
}
