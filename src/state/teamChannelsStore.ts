/**
 * [INPUT] `channelsApi` (`../transport/teamClient`), `authEpoch` ownership guards, `reportSilentError`
 * [OUTPUT] Account-epoch-guarded reactive signals and actions for ADR-0043 Team Channels (Space Settings & Employee Integrations)
 * [POS] `src/state/` — domain store for `ChannelsSettings` and `EmployeeChannelsSubtab`
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal, untracked } from "nsh";
import {
  captureAccountOwnership,
  getAuthEpoch,
  isAccountOwnershipCurrent,
  isAuthEpochCurrent,
  isTargetSpaceCurrent,
  type ExpectedSpaceContext,
} from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  connectEmployeeChannel,
  disconnectChannelInstallation,
  fetchChannelGroups,
  fetchEmployeeChannels,
  fetchSpaceChannels,
  fetchTeamChannelsConfig,
  forgetChannelGroup,
  type TeamChannelGroup,
  type TeamChannelGroupsPage,
  type TeamChannelInstallation,
  type TeamChannelType,
  type TeamChannelsConfig,
} from "../transport/teamClient";
import type { AwbSessionCredentials, ConnectionMode } from "../transport/types";
import { messageOf } from "../utils/errors";

export const EMPTY_CHANNELS_CONFIG: TeamChannelsConfig = {
  enabled: false,
  types: [],
};

export interface InactiveGroupsState {
  groups: TeamChannelGroup[];
  nextOffset: number | null;
  loading: boolean;
  error: string | null;
}

export const teamChannelsConfig = signal<TeamChannelsConfig>({ ...EMPTY_CHANNELS_CONFIG });
export const teamChannelsConfigLoaded = signal(false);

export const spaceChannelInstallations = signal<TeamChannelInstallation[]>([]);
export const spaceChannelsLoading = signal(false);
export const spaceChannelsError = signal<string | null>(null);

export const employeeChannelsById = signal<Record<string, TeamChannelInstallation[]>>({});
export const employeeChannelsLoadingById = signal<Record<string, boolean>>({});

export const channelGroupsByInstallId = signal<Record<string, TeamChannelGroupsPage>>({});
export const channelGroupsLoadingByInstallId = signal<Record<string, boolean>>({});
export const channelGroupsErrorByInstallId = signal<Record<string, string | null>>({});
export const inactiveGroupsByInstallId = signal<Record<string, InactiveGroupsState>>({});

let channelsConfigReqSeq = 0;
let spaceChannelsReqSeq = 0;

export function resetTeamChannelsState(): void {
  channelsConfigReqSeq += 1;
  spaceChannelsReqSeq += 1;
  teamChannelsConfig.set({ ...EMPTY_CHANNELS_CONFIG });
  teamChannelsConfigLoaded.set(false);
  spaceChannelInstallations.set([]);
  spaceChannelsLoading.set(false);
  spaceChannelsError.set(null);
  employeeChannelsById.set({});
  employeeChannelsLoadingById.set({});
  channelGroupsByInstallId.set({});
  channelGroupsLoadingByInstallId.set({});
  channelGroupsErrorByInstallId.set({});
  inactiveGroupsByInstallId.set({});
}

/** Enables/configures Team Channels in Demo mode or protocol tests without network calls. */
export function setDemoTeamChannelsConfig(
  config: TeamChannelsConfig,
  initialInstallations?: TeamChannelInstallation[],
): void {
  teamChannelsConfig.set({
    enabled: config.enabled,
    types: config.types.map((t) => ({
      ...t,
      fields: t.fields.map((f) => ({ ...f })),
    })),
  });
  teamChannelsConfigLoaded.set(true);
  if (initialInstallations) {
    spaceChannelInstallations.set([...initialInstallations]);
    const byEmp: Record<string, TeamChannelInstallation[]> = {};
    for (const inst of initialInstallations) {
      if (!byEmp[inst.employee_id]) byEmp[inst.employee_id] = [];
      byEmp[inst.employee_id].push(inst);
    }
    employeeChannelsById.set(byEmp);
  }
}

export async function loadTeamChannelsConfigAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChannelsConfig> {
  if (mode !== "real" || !creds) {
    teamChannelsConfigLoaded.set(true);
    return teamChannelsConfig();
  }
  const ownership = captureAccountOwnership(creds);
  const seq = ++channelsConfigReqSeq;
  try {
    const cfg = await fetchTeamChannelsConfig(creds, refreshToken);
    if (!isAccountOwnershipCurrent(ownership) || seq !== channelsConfigReqSeq) {
      return teamChannelsConfig();
    }
    teamChannelsConfig.set(cfg);
    teamChannelsConfigLoaded.set(true);
    return cfg;
  } catch (err) {
    reportSilentError("state.teamChannels.loadConfig", err);
    if (isAccountOwnershipCurrent(ownership) && seq === channelsConfigReqSeq) {
      teamChannelsConfig.set({ ...EMPTY_CHANNELS_CONFIG });
      teamChannelsConfigLoaded.set(true);
    }
    return teamChannelsConfig();
  }
}

export async function loadSpaceChannelsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
  opts?: { expectedSpaceContext?: ExpectedSpaceContext },
): Promise<TeamChannelInstallation[]> {
  if (!spaceId) return [];
  if (mode !== "real" || !creds) {
    return spaceChannelInstallations().filter((i) => !i.space_id || i.space_id === spaceId);
  }
  const ownership = captureAccountOwnership(creds);
  const seq = ++spaceChannelsReqSeq;
  const ctx = opts?.expectedSpaceContext ?? "active";
  spaceChannelsLoading.set(true);
  spaceChannelsError.set(null);
  try {
    const rows = await fetchSpaceChannels(creds, spaceId, refreshToken);
    if (!isTargetSpaceCurrent(spaceId, ctx, ownership) || seq !== spaceChannelsReqSeq) {
      return spaceChannelInstallations();
    }
    spaceChannelInstallations.set(rows);
    const byEmp = { ...employeeChannelsById() };
    const seen = new Set<string>();
    for (const row of rows) {
      if (!seen.has(row.employee_id)) {
        seen.add(row.employee_id);
        byEmp[row.employee_id] = [];
      }
      byEmp[row.employee_id].push(row);
    }
    employeeChannelsById.set(byEmp);
    return rows;
  } catch (err) {
    reportSilentError("state.teamChannels.loadSpace", err);
    if (isTargetSpaceCurrent(spaceId, ctx, ownership) && seq === spaceChannelsReqSeq) {
      spaceChannelsError.set(messageOf(err));
    }
    return spaceChannelInstallations();
  } finally {
    if (isAccountOwnershipCurrent(ownership) && seq === spaceChannelsReqSeq) {
      spaceChannelsLoading.set(false);
    }
  }
}

export async function loadEmployeeChannelsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  spaceId: string,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChannelInstallation[]> {
  if (!employeeId) return [];
  if (mode !== "real" || !creds) {
    return employeeChannelsById()[employeeId] ?? [];
  }
  const ownership = captureAccountOwnership(creds);
  // Yield one microtask before writing loading state so calling from an effect never triggers a synchronous secondary flush.
  await Promise.resolve();
  if (!isAccountOwnershipCurrent(ownership)) return [];
  employeeChannelsLoadingById.set({ ...untracked(employeeChannelsLoadingById), [employeeId]: true });
  try {
    const rows = await fetchEmployeeChannels(creds, employeeId, refreshToken);
    if (!isAccountOwnershipCurrent(ownership)) return [];
    if (spaceId && !isTargetSpaceCurrent(spaceId, "active", ownership)) return [];
    employeeChannelsById.set({ ...employeeChannelsById(), [employeeId]: rows });
    return rows;
  } catch (err) {
    reportSilentError("state.teamChannels.loadEmployee", err);
    return employeeChannelsById()[employeeId] ?? [];
  } finally {
    if (isAccountOwnershipCurrent(ownership)) {
      employeeChannelsLoadingById.set({ ...employeeChannelsLoadingById(), [employeeId]: false });
    }
  }
}

export async function connectEmployeeChannelAction(args: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  employeeId: string;
  channelType: TeamChannelType;
  config: Record<string, string>;
  refreshToken?: RefreshTokenFn;
}): Promise<TeamChannelInstallation> {
  const startEpoch = getAuthEpoch();
  const ownership = args.creds ? captureAccountOwnership(args.creds) : null;
  const stillOwned = () =>
    ownership ? isAccountOwnershipCurrent(ownership) : isAuthEpochCurrent(startEpoch);
  let created: TeamChannelInstallation;
  if (args.mode === "real" && args.creds) {
    created = await connectEmployeeChannel(
      args.creds,
      args.employeeId,
      args.channelType,
      args.config,
      args.refreshToken,
    );
  } else {
    const sanitizedConfig: Record<string, string> = {};
    if (args.config.app_key) sanitizedConfig.app_key = args.config.app_key;
    created = {
      id: `ch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      space_id: args.spaceId,
      employee_id: args.employeeId,
      channel_type: args.channelType,
      config: sanitizedConfig,
      bot_name: args.channelType === "dingtalk" ? "Demo Bot" : "",
      bot_identity_issue: "",
      bound_user_ids: [],
      groups: [],
      installer_id: "demo-user",
      created_at: new Date().toISOString(),
      connection: { state: "connected", error: "" },
      can_manage: true,
    };
  }
  if (!stillOwned()) return created;

  const existingEmp = (employeeChannelsById()[args.employeeId] ?? []).filter(
    (item) => item.id !== created.id && item.channel_type !== created.channel_type,
  );
  employeeChannelsById.set({
    ...employeeChannelsById(),
    [args.employeeId]: [...existingEmp, created],
  });
  const nextSpace = spaceChannelInstallations().filter((item) => item.id !== created.id);
  spaceChannelInstallations.set([...nextSpace, created]);
  return created;
}

export async function disconnectChannelInstallationAction(args: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  installation: TeamChannelInstallation;
  refreshToken?: RefreshTokenFn;
}): Promise<void> {
  const startEpoch = getAuthEpoch();
  const ownership = args.creds ? captureAccountOwnership(args.creds) : null;
  const stillOwned = () =>
    ownership ? isAccountOwnershipCurrent(ownership) : isAuthEpochCurrent(startEpoch);
  if (args.mode === "real" && args.creds) {
    await disconnectChannelInstallation(args.creds, args.installation.id, args.refreshToken);
  }
  if (!stillOwned()) return;
  spaceChannelInstallations.set(
    spaceChannelInstallations().filter((item) => item.id !== args.installation.id),
  );
  const empId = args.installation.employee_id;
  if (empId) {
    const nextEmp = (employeeChannelsById()[empId] ?? []).filter(
      (item) => item.id !== args.installation.id,
    );
    employeeChannelsById.set({ ...employeeChannelsById(), [empId]: nextEmp });
  }
}

export async function loadChannelGroupsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  installationId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChannelGroupsPage> {
  if (!installationId) return { groups: [], inactive_count: 0, next_offset: null };
  if (mode !== "real" || !creds) {
    return channelGroupsByInstallId()[installationId] ?? { groups: [], inactive_count: 0, next_offset: null };
  }
  const ownership = captureAccountOwnership(creds);
  channelGroupsLoadingByInstallId.set({ ...channelGroupsLoadingByInstallId(), [installationId]: true });
  channelGroupsErrorByInstallId.set({ ...channelGroupsErrorByInstallId(), [installationId]: null });
  try {
    const page = await fetchChannelGroups(creds, installationId, undefined, refreshToken);
    if (!isAccountOwnershipCurrent(ownership)) return page;
    channelGroupsByInstallId.set({ ...channelGroupsByInstallId(), [installationId]: page });
    return page;
  } catch (err) {
    reportSilentError("state.teamChannels.loadGroups", err);
    if (isAccountOwnershipCurrent(ownership)) {
      channelGroupsErrorByInstallId.set({
        ...channelGroupsErrorByInstallId(),
        [installationId]: messageOf(err),
      });
    }
    return channelGroupsByInstallId()[installationId] ?? { groups: [], inactive_count: 0, next_offset: null };
  } finally {
    if (isAccountOwnershipCurrent(ownership)) {
      channelGroupsLoadingByInstallId.set({ ...channelGroupsLoadingByInstallId(), [installationId]: false });
    }
  }
}

export async function loadInactiveChannelGroupsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  installationId: string,
  reset: boolean,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (!installationId) return;
  const cur = inactiveGroupsByInstallId()[installationId] ?? {
    groups: [],
    nextOffset: 0,
    loading: false,
    error: null,
  };
  if (cur.loading) return;
  const offset = reset ? 0 : (cur.nextOffset ?? 0);
  if (mode !== "real" || !creds) {
    inactiveGroupsByInstallId.set({
      ...inactiveGroupsByInstallId(),
      [installationId]: { ...cur, loading: false, error: null, nextOffset: null },
    });
    return;
  }
  const ownership = captureAccountOwnership(creds);
  inactiveGroupsByInstallId.set({
    ...inactiveGroupsByInstallId(),
    [installationId]: { ...cur, loading: true, error: null },
  });
  try {
    const page = await fetchChannelGroups(
      creds,
      installationId,
      { activity: "inactive", limit: 20, offset },
      refreshToken,
    );
    if (!isAccountOwnershipCurrent(ownership)) return;
    const prevGroups = reset ? [] : (inactiveGroupsByInstallId()[installationId]?.groups ?? []);
    const merged = [...prevGroups];
    const seen = new Set(merged.map((g) => g.conversation_id));
    for (const g of page.groups) {
      if (!seen.has(g.conversation_id)) {
        seen.add(g.conversation_id);
        merged.push(g);
      }
    }
    inactiveGroupsByInstallId.set({
      ...inactiveGroupsByInstallId(),
      [installationId]: {
        groups: merged,
        nextOffset: page.next_offset,
        loading: false,
        error: null,
      },
    });
  } catch (err) {
    reportSilentError("state.teamChannels.loadInactiveGroups", err);
    if (isAccountOwnershipCurrent(ownership)) {
      const latest = inactiveGroupsByInstallId()[installationId] ?? cur;
      inactiveGroupsByInstallId.set({
        ...inactiveGroupsByInstallId(),
        [installationId]: {
          ...latest,
          loading: false,
          error: messageOf(err),
        },
      });
    }
  }
}

export async function forgetChannelGroupAction(args: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  installationId: string;
  conversationId: string;
  refreshToken?: RefreshTokenFn;
}): Promise<void> {
  const startEpoch = getAuthEpoch();
  const ownership = args.creds ? captureAccountOwnership(args.creds) : null;
  const stillOwned = () =>
    ownership ? isAccountOwnershipCurrent(ownership) : isAuthEpochCurrent(startEpoch);
  if (args.mode === "real" && args.creds) {
    await forgetChannelGroup(args.creds, args.installationId, args.conversationId, args.refreshToken);
  }
  if (!stillOwned()) return;
  const activePage = channelGroupsByInstallId()[args.installationId];
  if (activePage) {
    channelGroupsByInstallId.set({
      ...channelGroupsByInstallId(),
      [args.installationId]: {
        ...activePage,
        groups: activePage.groups.filter((g) => g.conversation_id !== args.conversationId),
      },
    });
  }
  const inactiveState = inactiveGroupsByInstallId()[args.installationId];
  if (inactiveState) {
    inactiveGroupsByInstallId.set({
      ...inactiveGroupsByInstallId(),
      [args.installationId]: {
        ...inactiveState,
        groups: inactiveState.groups.filter((g) => g.conversation_id !== args.conversationId),
      },
    });
  }
}
