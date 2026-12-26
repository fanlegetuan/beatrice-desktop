/**
 * [INPUT]:  The account's credentials and this computer's id.
 * [OUTPUT]: Calls of `/me/solo-webhooks/{device}` (`awb_cp/solo_webhooks.py`).
 * [POS]:    `src/transport/`, used by `soloWebhookStore.ts` only.
 */
import type { WebhookScheduleWire } from "../protocol/soloWebhook";
import type { RefreshTokenFn } from "./nodeClient";
import { teamRequest } from "./teamClient";
import type { AwbSessionCredentials } from "./types";

export type WebhookDeliveryState = "queued" | "ignored" | "expired" | "running" | "success" | "failed" | "skipped" | "aborted" | "interrupted";

export interface WebhookStatusWire {
  path: string;
  connection_id: string;
  enabled: boolean;
  source: "github" | "generic";
  deliveries: Array<{ id: string; event: string; received_at: number; state: WebhookDeliveryState; run_id: string | null }>;
}
export interface OfferedRunWire {
  schedule_id: string;
  connection_id: string;
  revision: number;
}
export type ClaimedRunWire = OfferedRunWire & { run_id: string };
export type WebhookRunEnd = "success" | "failed" | "skipped" | "aborted" | "interrupted" | "deferred";

export interface WebhookCaller {
  creds: AwbSessionCredentials;
  device: string;
  refreshToken?: RefreshTokenFn;
}

async function call<T>({ creds, device, refreshToken }: WebhookCaller, method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const raw = await teamRequest<unknown>(creds, method, `/me/solo-webhooks/${device}${path}`, body, refreshToken);
  return (raw && typeof raw === "object" && "result" in raw ? (raw as { result: T }).result : raw) as T;
}

const schedulePath = (id: string) => `/schedules/${encodeURIComponent(id)}`;
const runBody = (run: ClaimedRunWire) => ({ run_id: run.run_id, connection_id: run.connection_id, revision: run.revision });

export const fetchWebhookStatus = (from: WebhookCaller, id: string) => call<WebhookStatusWire | null>(from, "GET", schedulePath(id));
export const connectWebhook = (from: WebhookCaller, schedule: WebhookScheduleWire, rotate: boolean) =>
  call<WebhookStatusWire & { secret: string }>(from, "POST", "/connect", { ...schedule, rotate });
export const disconnectWebhook = (from: WebhookCaller, id: string) => call<unknown>(from, "DELETE", schedulePath(id));
export const pollWebhooks = (from: WebhookCaller, schedules: WebhookScheduleWire[]) =>
  call<{ ready: OfferedRunWire[]; running: ClaimedRunWire[] }>(from, "POST", "/poll", { schedules });
export const claimWebhookRun = (from: WebhookCaller, run: ClaimedRunWire) => call<{ claimed: boolean }>(from, "POST", `${schedulePath(run.schedule_id)}/claim`, runBody(run));
export const finishWebhookRun = (from: WebhookCaller, run: ClaimedRunWire, state: WebhookRunEnd) =>
  call<unknown>(from, "POST", `${schedulePath(run.schedule_id)}/finish`, { ...runBody(run), state });
