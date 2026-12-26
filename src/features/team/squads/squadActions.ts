/**
 * [INPUT]:  A squad and what is to be done with it.
 * [OUTPUT]: Who may change it; the change on the server and in the list, with the question before and a word after.
 * [POS]:    `src/features/team/squads/`, no parts of the interface. Upstream: `pages/SquadDetailPage.tsx`, `squads/squadData.ts`.
 */
import { requestConfirm, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { activeSpace, connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { spaceEmployees, spaceSquads } from "../../../state/teamStore";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "../../../state/authEpoch";
import { selectedSquadId, spaceMembers } from "../../../state/teamSpaceSettingsStore";
import { copySquadAction } from "../../../state/teamWaveCStore";
import { addSquadMember, parseSquad, patchSquadMemberRole, removeSquadMember } from "../../../transport/team/orgApi";
import { deleteTeamSquad, fetchSquadDetailById, patchTeamSquad } from "../../../transport/teamP2/orgSpaceApi";
import type { AwbSessionCredentials, TeamEmployeeDetail, TeamSquadDetail, TeamSquadMemberDetail } from "../../../transport/types";
import { codeOf, messageOf } from "../../../utils/errors";
import { resolveActiveSpaceId } from "../../../state/app/coreSignals";

export const myUserId = (): string => credentials()?.userId || (connectionMode() === "demo" ? "usr-demo-1" : "");
const isAdmin = (): boolean => connectionMode() === "demo" || ["owner", "admin"].includes(activeSpace()?.role ?? "");

/** As the server decides it (`can_manage_squad`): who made it, and those who run the space. */
export const mayManageSquad = (squad: TeamSquadDetail): boolean => squad.can_manage ?? (isAdmin() || (squad.creator_id !== undefined && squad.creator_id === myUserId()));

/** Whom this user may put into a squad: those they may give work to. */
export const employeesToAdd = (): TeamEmployeeDetail[] =>
  spaceEmployees().filter((employee) => !employee.archived_at && employee.status !== "archived" && (isAdmin() || employee.can_invoke !== false));

export function squadProblem(err: unknown): string {
  const key = `teamSquads.errors.${codeOf(err)}`;
  const text = codeOf(err) ? tr(key) : key;
  return text.endsWith(key) ? messageOf(err) || tr("teamSquads.errors.generic") : text;
}

const live = (): AwbSessionCredentials | null => (connectionMode() === "real" ? credentials() : null);
const put = (id: string, patch: Partial<TeamSquadDetail>): void => spaceSquads.update((list) => list.map((squad) => (squad.id === id ? { ...squad, ...patch } : squad)));

/** Reads it anew: its members, their number and the first faces are counted by the server. */
export async function loadSquad(id: string): Promise<"ok" | "missing" | { error: string }> {
  const creds = live();
  if (!creds) return spaceSquads().some((squad) => squad.id === id) ? "ok" : "missing";
  const owner = captureAccountOwnership(creds);
  try {
    const raw = await fetchSquadDetailById(creds, id, refreshCurrentCredentials);
    if (raw?.id && isAccountOwnershipCurrent(owner)) {
      const fresh = parseSquad(raw);
      if (spaceSquads().some((squad) => squad.id === id)) put(id, fresh);
      else spaceSquads.update((list) => [...list, fresh]);
    }
    return "ok";
  } catch (err) {
    if ((err as { status?: number }).status === 404) return "missing";
    reportSilentError("team.squad.load", err);
    return { error: squadProblem(err) };
  }
}

/** The members as far as the lists of the space tell, until the server has named them. */
export function knownMembers(squad: TeamSquadDetail): TeamSquadMemberDetail[] {
  const named = new Map(squad.member_preview?.map((member) => [member.member_id, member.name]));
  const ids = [...new Set([squad.leader_id, ...squad.member_ids])].filter((id): id is string => Boolean(id));
  return ids.map((id) => {
    const person = spaceMembers().find((member) => member.user_id === id);
    const employee = spaceEmployees().find((other) => other.id === id);
    const name = employee?.display_name || employee?.name || person?.display_name || person?.username || named.get(id) || (id === squad.leader_id ? squad.leader_name : undefined) || id;
    return { member_type: person && !employee ? "member" : "employee", member_id: id, name, role: "" };
  });
}

async function change(scope: string, action: () => Promise<void>, done: string): Promise<boolean> {
  try {
    await action();
    showToast({ title: done, tone: "success" });
    return true;
  } catch (err) {
    reportSilentError(`team.squad.${scope}`, err);
    showToast({ title: squadProblem(err), tone: "error" });
    return false;
  }
}

export type SquadPatch = Parameters<typeof patchTeamSquad>[2];

export const saveSquad = (squad: TeamSquadDetail, patch: SquadPatch, done: string = tr("teamSquads.detail.saved")): Promise<boolean> =>
  change(
    "save",
    async () => {
      const creds = live();
      if (creds) await patchTeamSquad(creds, squad.id, patch, refreshCurrentCredentials);
      put(squad.id, patch);
      // A new leader becomes a member and stands first.
      if (patch.leader_id) {
        const leader = spaceEmployees().find((employee) => employee.id === patch.leader_id);
        put(squad.id, { leader_name: leader?.display_name || leader?.name });
        await loadSquad(squad.id);
      }
    },
    done,
  );

const memberOf = (squad: TeamSquadDetail, id: string, there: boolean): Partial<TeamSquadDetail> => {
  const without = squad.member_ids.filter((other) => other !== id);
  return { member_ids: there ? [...without, id] : without, member_count: Math.max(0, (squad.member_count ?? squad.member_ids.length) + (there ? 1 : -1)) };
};

export const addToSquad = (squad: TeamSquadDetail, member: { type: "employee" | "member"; id: string; role: string }): Promise<boolean> =>
  change(
    "add",
    async () => {
      const creds = live();
      if (creds) await addSquadMember(creds, squad.id, member.type, member.id, member.role, refreshCurrentCredentials);
      put(squad.id, memberOf(squad, member.id, true));
      await loadSquad(squad.id);
    },
    tr("teamSquads.toasts.memberAdded"),
  );

export const removeFromSquad = (squad: TeamSquadDetail, member: TeamSquadMemberDetail): Promise<boolean> =>
  change(
    "remove",
    async () => {
      const creds = live();
      if (creds) await removeSquadMember(creds, squad.id, member.member_type, member.member_id, refreshCurrentCredentials);
      put(squad.id, { ...memberOf(squad, member.member_id, false), member_preview: squad.member_preview?.filter((other) => other.member_id !== member.member_id) });
      await loadSquad(squad.id);
    },
    tr("teamSquads.toasts.memberRemoved"),
  );

export const saveMemberRole = (squad: TeamSquadDetail, member: TeamSquadMemberDetail, role: string): Promise<boolean> =>
  change(
    "role",
    async () => {
      const creds = live();
      if (creds) await patchSquadMemberRole(creds, squad.id, member.member_type, member.member_id, role, refreshCurrentCredentials);
    },
    tr("teamSquads.toasts.roleUpdated"),
  );

/** Neither can be taken back: the work of the squad goes to its leader. */
export async function dropSquad(squad: TeamSquadDetail, how: "archive" | "delete"): Promise<void> {
  const yes = await requestConfirm({
    testID: "confirm-dialog",
    title: tr(`teamSquads.${how}.title`),
    description: trVars(`teamSquads.${how}.description`, { name: squad.name }),
    confirmLabel: tr(`teamSquads.${how}.confirm`),
    destructive: true,
  });
  if (!yes) return;
  await change(
    how,
    async () => {
      const creds = live();
      if (creds) await deleteTeamSquad(creds, squad.id, how === "delete", refreshCurrentCredentials);
      if (selectedSquadId() === squad.id) selectedSquadId.set(null);
      if (how === "delete") spaceSquads.update((list) => list.filter((other) => other.id !== squad.id));
      else put(squad.id, { archived_at: new Date().toISOString() });
    },
    tr(`teamSquads.${how}.success`),
  );
}

export const copySquadTo = (squad: TeamSquadDetail, spaceId: string, done: string): Promise<boolean> =>
  change(
    "copy",
    () => copySquadAction({ mode: connectionMode(), creds: credentials(), squadId: squad.id, targetSpaceId: spaceId, currentSpaceId: resolveActiveSpaceId(), refreshToken: refreshCurrentCredentials }),
    done,
  );
