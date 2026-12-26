/**
 * [INPUT] `teamRequest` (`./core`), `AwbSessionCredentials`, `RefreshTokenFn`
 * [OUTPUT] Verified ADR-0043 Team Channels REST API wrappers (`/team/v1/channels/*`, `/team/v1/spaces/{id}/channels`, `/team/v1/employees/{id}/channels`)
 * [POS] `src/transport/team/` — wire-exact Control Plane channel client matching `beatrice/client/apps/desktop/src/renderer/features/team/channels/model.ts` & `query/pageQueries.ts`
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import type { RefreshTokenFn } from "../nodeClient";
import type { AwbSessionCredentials } from "../types";
import { extractList, teamRequest } from "./core";

export type TeamChannelType = "dingtalk" | "weaver" | "feishu";
export const TEAM_CHANNEL_TYPES: readonly TeamChannelType[] = ["dingtalk", "weaver", "feishu"];

export const TEAM_CHANNEL_MISSING_CHAT_MANAGE = "missing_qyapi_chat_manage";

export interface TeamChannelField {
  key: string;
  secret: boolean;
  min_len: number;
}

export interface TeamChannelTypeConfig {
  type: TeamChannelType;
  fields: TeamChannelField[];
  callback_url: string;
}

export interface TeamChannelsConfig {
  enabled: boolean;
  types: TeamChannelTypeConfig[];
}

export type TeamChannelConnectionState = "connected" | "connecting" | "error" | "disconnected";

export interface TeamChannelInstallation {
  id: string;
  space_id: string;
  employee_id: string;
  channel_type: string;
  config: Record<string, string>;
  bot_name: string;
  bot_identity_issue: string;
  bound_user_ids: string[];
  groups: Array<{ group_id: string; name: string }>;
  installer_id: string;
  created_at: string;
  connection: { state: TeamChannelConnectionState; error: string };
  can_manage: boolean;
}

export interface TeamChannelGroup {
  conversation_id: string;
  title: string;
  last_active_at: string | null;
  mention_count: number;
}

export interface TeamChannelGroupsPage {
  groups: TeamChannelGroup[];
  inactive_count: number;
  next_offset: number | null;
}

function normalizeInstallation(raw: Partial<TeamChannelInstallation>): TeamChannelInstallation {
  const conn = raw.connection;
  return {
    id: String(raw.id ?? ""),
    space_id: String(raw.space_id ?? ""),
    employee_id: String(raw.employee_id ?? ""),
    channel_type: String(raw.channel_type ?? ""),
    config: raw.config && typeof raw.config === "object" ? { ...raw.config } : {},
    bot_name: typeof raw.bot_name === "string" ? raw.bot_name : "",
    bot_identity_issue: typeof raw.bot_identity_issue === "string" ? raw.bot_identity_issue : "",
    bound_user_ids: Array.isArray(raw.bound_user_ids) ? raw.bound_user_ids.map(String) : [],
    groups: Array.isArray(raw.groups)
      ? raw.groups.map((g) => ({
          group_id: String(g?.group_id ?? ""),
          name: typeof g?.name === "string" ? g.name : "",
        }))
      : [],
    installer_id: typeof raw.installer_id === "string" ? raw.installer_id : "",
    created_at: typeof raw.created_at === "string" ? raw.created_at : "",
    connection: {
      state:
        conn?.state === "connected" ||
        conn?.state === "connecting" ||
        conn?.state === "error" ||
        conn?.state === "disconnected"
          ? conn.state
          : "disconnected",
      error: typeof conn?.error === "string" ? conn.error : "",
    },
    can_manage: Boolean(raw.can_manage),
  };
}

/** `GET /team/v1/channels/config` — account-level chat channel enablement & enabled platforms. */
export async function fetchTeamChannelsConfig(
  creds: AwbSessionCredentials,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChannelsConfig> {
  const raw = await teamRequest<Partial<TeamChannelsConfig> | null>(
    creds,
    "GET",
    "/team/v1/channels/config",
    undefined,
    refreshToken,
  );
  const enabled = raw?.enabled === true;
  const types = Array.isArray(raw?.types)
    ? raw.types
        .filter(
          (item): item is TeamChannelTypeConfig =>
            Boolean(item) &&
            (item.type === "dingtalk" || item.type === "weaver" || item.type === "feishu"),
        )
        .map((item) => ({
          type: item.type,
          fields: Array.isArray(item.fields)
            ? item.fields.map((f) => ({
                key: String(f.key ?? ""),
                secret: Boolean(f.secret),
                min_len: typeof f.min_len === "number" ? f.min_len : 1,
              }))
            : [],
          callback_url: typeof item.callback_url === "string" ? item.callback_url : "",
        }))
    : [];
  return { enabled, types };
}

/** `GET /team/v1/spaces/{spaceId}/channels` — channel installations visible in the space. */
export async function fetchSpaceChannels(
  creds: AwbSessionCredentials,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChannelInstallation[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/spaces/${encodeURIComponent(spaceId)}/channels`,
    undefined,
    refreshToken,
  );
  return extractList<Partial<TeamChannelInstallation>>(raw, "channels").map(normalizeInstallation);
}

/** `GET /team/v1/employees/{employeeId}/channels` — channel installations for one digital employee. */
export async function fetchEmployeeChannels(
  creds: AwbSessionCredentials,
  employeeId: string,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChannelInstallation[]> {
  const raw = await teamRequest<unknown>(
    creds,
    "GET",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/channels`,
    undefined,
    refreshToken,
  );
  return extractList<Partial<TeamChannelInstallation>>(raw, "channels").map(normalizeInstallation);
}

/** `POST /team/v1/employees/{employeeId}/channels` — connect a chat bot to a digital employee. */
export async function connectEmployeeChannel(
  creds: AwbSessionCredentials,
  employeeId: string,
  channelType: TeamChannelType,
  config: Record<string, string>,
  refreshToken?: RefreshTokenFn,
): Promise<TeamChannelInstallation> {
  const raw = await teamRequest<Partial<TeamChannelInstallation>>(
    creds,
    "POST",
    `/team/v1/employees/${encodeURIComponent(employeeId)}/channels`,
    { channel_type: channelType, config },
    refreshToken,
  );
  return normalizeInstallation(raw ?? {});
}

/** `DELETE /team/v1/channels/{installationId}` — disconnect a chat bot installation. */
export async function disconnectChannelInstallation(
  creds: AwbSessionCredentials,
  installationId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest<unknown>(
    creds,
    "DELETE",
    `/team/v1/channels/${encodeURIComponent(installationId)}`,
    undefined,
    refreshToken,
  );
}

/** `GET /team/v1/channels/{installationId}/groups` — active or paginated inactive DingTalk groups. */
export async function fetchChannelGroups(
  creds: AwbSessionCredentials,
  installationId: string,
  opts?: { activity?: "inactive"; limit?: number; offset?: number },
  refreshToken?: RefreshTokenFn,
): Promise<TeamChannelGroupsPage> {
  const qs =
    opts?.activity === "inactive"
      ? `?activity=inactive&limit=${opts.limit ?? 20}&offset=${opts.offset ?? 0}`
      : "";
  const raw = await teamRequest<Partial<TeamChannelGroupsPage> | null>(
    creds,
    "GET",
    `/team/v1/channels/${encodeURIComponent(installationId)}/groups${qs}`,
    undefined,
    refreshToken,
  );
  return {
    groups: Array.isArray(raw?.groups)
      ? raw.groups.map((g) => ({
          conversation_id: String(g?.conversation_id ?? ""),
          title: typeof g?.title === "string" ? g.title : "",
          last_active_at: typeof g?.last_active_at === "string" ? g.last_active_at : null,
          mention_count: typeof g?.mention_count === "number" ? g.mention_count : 0,
        }))
      : [],
    inactive_count: typeof raw?.inactive_count === "number" ? raw.inactive_count : 0,
    next_offset: typeof raw?.next_offset === "number" ? raw.next_offset : null,
  };
}

/** `DELETE /team/v1/channels/{installationId}/groups/{conversationId}` — forget a DingTalk group. */
export async function forgetChannelGroup(
  creds: AwbSessionCredentials,
  installationId: string,
  conversationId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  await teamRequest<unknown>(
    creds,
    "DELETE",
    `/team/v1/channels/${encodeURIComponent(installationId)}/groups/${encodeURIComponent(conversationId)}`,
    undefined,
    refreshToken,
  );
}
