/**
 * INPUT: Employee settings signals from `teamSpaceSettingsCore` and employee env/SSH/MCP APIs from `teamClient`
 * OUTPUT: Per-employee env, SSH host, and MCP server assignment/toggle actions
 * POS: Employee-scoped settings actions (re-exported by `teamSpaceSettingsStore.ts`)
 */
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  addEmployeeSshHost,
  assignEmployeeMcpServer,
  copySoloSshHostToEmployee,
  fetchEmployeeEnv,
  fetchEmployeeMcpServers,
  fetchEmployeeSshHosts,
  putEmployeeEnv,
  removeEmployeeSshHost,
  setEmployeeMcpServerEnabled,
  testEmployeeSshHost,
  unassignEmployeeMcpServer,
} from "../transport/teamClient";
import type {
  AwbSessionCredentials,
  ConnectionMode,
  SshHostItem,
} from "../transport/types";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import {
  employeeEnvById,
  employeeMcpById,
  employeeSshById,
  spaceMcpServers,
} from "./teamSpaceSettingsCore";

/**
 * Reads one part of an employee's settings, when it is shown: reading the variables is written into the employee's history.
 * Throws when it fails; nothing would be worse than an empty list that is then saved.
 */
export async function loadEmployeePart(
  part: "env" | "ssh" | "mcp",
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  employeeId: string,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) {
    if (part === "env") employeeEnvById.update((prev) => ({ [employeeId]: {}, ...prev }));
    if (part === "ssh") employeeSshById.update((prev) => ({ [employeeId]: [], ...prev }));
    return;
  }
  const authCap = captureAccountOwnership(creds);
  if (part === "env") {
    const env = await fetchEmployeeEnv(creds, employeeId, refreshToken);
    if (isAccountOwnershipCurrent(authCap)) employeeEnvById.update((prev) => ({ ...prev, [employeeId]: env }));
  } else if (part === "ssh") {
    const hosts = await fetchEmployeeSshHosts(creds, employeeId, refreshToken);
    if (isAccountOwnershipCurrent(authCap)) employeeSshById.update((prev) => ({ ...prev, [employeeId]: hosts }));
  } else {
    const servers = await fetchEmployeeMcpServers(creds, employeeId, refreshToken);
    if (isAccountOwnershipCurrent(authCap)) employeeMcpById.update((prev) => ({ ...prev, [employeeId]: servers }));
  }
}

export async function saveEmployeeEnvAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  employeeId: string;
  env: Record<string, string>;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await putEmployeeEnv(params.creds, params.employeeId, params.env, params.refreshToken);
  }
  employeeEnvById.update((prev) => ({ ...prev, [params.employeeId]: { ...params.env } }));
}

export async function addEmployeeSshHostAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  employeeId: string;
  host: SshHostItem & { secret?: string };
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await addEmployeeSshHost(params.creds, params.employeeId, params.host, params.refreshToken);
  }
  employeeSshById.update((prev) => {
    const cur = prev[params.employeeId] ?? [];
    const nextItem: SshHostItem = {
      id: params.host.id,
      host: params.host.host,
      port: params.host.port,
      user: params.host.user,
      auth: params.host.auth,
    };
    return {
      ...prev,
      [params.employeeId]: [...cur.filter((h) => h.id !== nextItem.id), nextItem],
    };
  });
}

export async function removeEmployeeSshHostAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  employeeId: string;
  hostId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await removeEmployeeSshHost(params.creds, params.employeeId, params.hostId, params.refreshToken);
  }
  employeeSshById.update((prev) => ({
    ...prev,
    [params.employeeId]: (prev[params.employeeId] ?? []).filter((h) => h.id !== params.hostId),
  }));
}

export async function copySoloSshHostToEmployeeAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  employeeId: string;
  sourceHost: SshHostItem;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await copySoloSshHostToEmployee(params.creds, params.employeeId, params.sourceHost.id, params.refreshToken);
  }
  employeeSshById.update((prev) => {
    const cur = prev[params.employeeId] ?? [];
    return {
      ...prev,
      [params.employeeId]: [...cur.filter((h) => h.id !== params.sourceHost.id), { ...params.sourceHost }],
    };
  });
}

export async function testEmployeeSshHostAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  employeeId: string;
  hostId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await testEmployeeSshHost(params.creds, params.employeeId, params.hostId, params.refreshToken);
  }
}

export async function toggleEmployeeMcpAssignmentAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  employeeId: string;
  serverId: string;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  const cur = employeeMcpById()[params.employeeId] ?? [];
  const assigned = cur.some((server) => server.id === params.serverId);
  if (params.mode === "real" && params.creds) {
    if (assigned) {
      await unassignEmployeeMcpServer(params.creds, params.employeeId, params.serverId, params.refreshToken);
    } else {
      await assignEmployeeMcpServer(params.creds, params.employeeId, params.serverId, params.refreshToken);
    }
  }
  const added = spaceMcpServers()
    .filter((server) => server.id === params.serverId)
    .map((server) => ({ ...server, enabled: true }));
  const next = assigned ? cur.filter((server) => server.id !== params.serverId) : [...cur, ...added];
  employeeMcpById.update((prev) => ({ ...prev, [params.employeeId]: next }));
}

export async function setEmployeeMcpEnabledAction(params: {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  employeeId: string;
  serverId: string;
  enabled: boolean;
  refreshToken: RefreshTokenFn;
}): Promise<void> {
  if (params.mode === "real" && params.creds) {
    await setEmployeeMcpServerEnabled(
      params.creds,
      params.employeeId,
      params.serverId,
      params.enabled,
      params.refreshToken,
    );
  }
  employeeMcpById.update((prev) => ({
    ...prev,
    [params.employeeId]: (prev[params.employeeId] ?? []).map((server) =>
      server.id === params.serverId ? { ...server, enabled: params.enabled } : server,
    ),
  }));
}
