/**
 * [INPUT]:  Automations that outside events start, and the server that receives these events for this computer.
 * [OUTPUT]: `startWebhookWorker` asks every 15 seconds whether something came in and runs it; the panel reads, makes and
 *           ends the connection of one automation.
 * [POS]:    `src/state/`. Upstream: `main/scheduler-host/soloWebhook.ts`. The server forgets every connection it is not
 *           told of, so nothing is said before the automations of the account have really been read.
 */
import { Storage } from "nsh";
import { webhookForServer } from "../protocol/soloWebhook";
import {
  claimWebhookRun,
  connectWebhook,
  disconnectWebhook,
  fetchWebhookStatus,
  finishWebhookRun,
  pollWebhooks,
  type ClaimedRunWire,
  type OfferedRunWire,
  type WebhookCaller,
  type WebhookRunEnd,
  type WebhookStatusWire,
} from "../transport/soloWebhookApi";
import type { SoloAutomationItem } from "../transport/types";
import { uuid } from "../utils/uuid";
import { dropRunsWithoutSession, runWebhookAutomation } from "./app/automationActions";
import { connectionMode, credentials, refreshCurrentCredentials } from "./app/coreSignals";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import { soloAutomations, soloAutomationsLoaded } from "./m3Store";
import { freeRunSlots, isUnfinished, schedulerRuns } from "./schedulerHostStore";

const POLL_MS = 15_000;
const DEVICE_KEY = "beatrice.soloWebhook.device.v1";

let device: Promise<string> | null = null;
/** This installation, for the server: 64 hexadecimal digits that say nothing else. */
function deviceId(): Promise<string> {
  device ??= (async () => {
    const known = await Storage.getItem(DEVICE_KEY);
    if (known && /^[a-f0-9]{64}$/.test(known)) return known;
    const made = `${uuid()}${uuid()}`.replace(/-/g, "").toLowerCase();
    await Storage.setItem(DEVICE_KEY, made);
    return made;
  })().catch((err: unknown) => {
    // Another id next time would lose every connection.
    device = null;
    throw err;
  });
  return device;
}

async function caller(): Promise<WebhookCaller> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) throw new Error("not signed in");
  return { creds, device: await deviceId(), refreshToken: refreshCurrentCredentials };
}

/** A snapshot of the automations must not overtake a connection just being made or ended. */
let order: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const turn = order.then(work, work);
  order = turn.catch(() => {
    // Keep serial webhook queue unblocked; caller observes `turn`.
  });
  return turn;
}

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

export type WebhookStatus = Omit<WebhookStatusWire, "path" | "connection_id"> & { url: string };

const shown = ({ path, connection_id: _connection, ...rest }: WebhookStatusWire, from: WebhookCaller): WebhookStatus => ({ ...rest, url: `${from.creds.controlPlaneUrl.replace(/\/+$/, "")}${path}` });

/** `null` while there is no connection. */
export async function readWebhookStatus(item: SoloAutomationItem): Promise<WebhookStatus | null> {
  const from = await caller();
  const status = await fetchWebhookStatus(from, item.webhook!.id);
  return status && status.connection_id === item.webhook!.connectionId ? shown(status, from) : null;
}

export const connectWebhookOf = (itemId: string, rotate: boolean): Promise<WebhookStatus & { secret: string }> =>
  inOrder(async () => {
    const from = await caller();
    const item = soloAutomations().find((entry) => entry.id === itemId);
    const schedule = item && webhookForServer(item);
    if (!schedule) throw new Error("请先保存 Webhook 自动化");
    const { secret, ...status } = await connectWebhook(from, schedule, rotate);
    return { ...shown(status, from), secret };
  });

export const disconnectWebhookOf = (item: SoloAutomationItem): Promise<void> =>
  inOrder(async () => {
    await disconnectWebhook(await caller(), item.webhook!.id);
  });

// ---------------------------------------------------------------------------
// The worker
// ---------------------------------------------------------------------------

/** Watches for the account that is signed in now; returns how to stop. */
export function startWebhookWorker(pollMs = POLL_MS): () => void {
  const epoch = getAuthEpoch();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The server is told once that there are none left. */
  let hadSome = true;
  let failed = false;
  const starting = new Set<string>();
  const unsaid = new Map<string, { run: ClaimedRunWire; state: WebhookRunEnd }>();
  const over = () => stopped || !isAuthEpochCurrent(epoch);

  function report(err: unknown): void {
    if (!over() && !failed) reportSilentError("soloWebhook", err);
    failed = true;
  }

  async function finish(from: WebhookCaller, run: ClaimedRunWire, state: WebhookRunEnd): Promise<void> {
    if (over()) return;
    unsaid.set(run.run_id, { run, state });
    try {
      await finishWebhookRun(from, run, state);
      unsaid.delete(run.run_id);
    } catch (err) {
      report(err);
    }
  }

  async function take(from: WebhookCaller, offer: OfferedRunWire): Promise<void> {
    const current = () => soloAutomations().find((item) => item.webhook?.id === offer.schedule_id && item.enabled && item.webhook.connectionId === offer.connection_id && item.webhook.revision === offer.revision);
    const item = current();
    // Not taken now, it is offered again.
    if (!item || freeRunSlots() - starting.size <= 0 || schedulerRuns().some((run) => run.scheduleId === item.id && isUnfinished(run))) return;
    const run = { ...offer, run_id: uuid() };
    starting.add(run.run_id);
    try {
      const claim = await claimWebhookRun(from, run).catch((err: unknown) => {
        const status = (err as { status?: number }).status ?? 0;
        if (over() || (status >= 400 && status < 500)) throw err;
        // It may have been granted without our hearing of it.
        return claimWebhookRun(from, run);
      });
      if (!claim.claimed || over()) return;
      const granted = current();
      if (!granted) return void (await finish(from, run, "deferred"));
      const record = await runWebhookAutomation(granted, run.run_id);
      if (!isUnfinished(record)) await finish(from, run, record.status as WebhookRunEnd);
    } catch (err) {
      report(err);
      await finish(from, run, "deferred");
    } finally {
      starting.delete(run.run_id);
    }
  }

  let wakePending = false;
  let running = false;

  async function poll(): Promise<void> {
    if (running || over()) return;
    running = true;
    let shouldReschedule = false;
    try {
      if (!soloAutomationsLoaded()) {
        shouldReschedule = true;
        return;
      }
      const schedulesNow = soloAutomations().map(webhookForServer).filter((entry) => entry !== null);
      if (schedulesNow.length === 0 && !hadSome) {
        // Idle: zero webhook automations exist; reactive effect/wakeWebhookWorker wakes us if one is added.
        return;
      }
      shouldReschedule = true;
      const from = await caller();
      const answer = await inOrder(async () => {
        const schedules = soloAutomations().map(webhookForServer).filter((entry) => entry !== null);
        if (over() || (schedules.length === 0 && !hadSome)) {
          shouldReschedule = false;
          return null;
        }
        const reply = await pollWebhooks(from, schedules);
        hadSome = schedules.length > 0;
        shouldReschedule = hadSome;
        return reply;
      });
      if (!answer || over()) return;
      failed = false;
      dropRunsWithoutSession();
      const said = new Set(unsaid.keys());
      for (const { run, state } of [...unsaid.values()]) await finish(from, run, state);
      for (const run of answer.running ?? []) {
        if (starting.has(run.run_id) || said.has(run.run_id)) continue;
        const own = schedulerRuns().find((entry) => entry.id === run.run_id);
        if (!own || !isUnfinished(own)) await finish(from, run, own ? (own.status as WebhookRunEnd) : "interrupted");
      }
      for (const offer of answer.ready ?? []) void take(from, offer);
    } catch (err) {
      report(err);
      shouldReschedule = hadSome || soloAutomations().some((item) => webhookForServer(item) !== null);
    } finally {
      running = false;
      if (!over()) {
        if (wakePending) {
          wakePending = false;
          void poll();
        } else if (shouldReschedule) {
          timer = setTimeout(() => void poll(), pollMs);
        }
      }
    }
  }

  const wake = () => {
    if (over()) return;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (running) {
      wakePending = true;
    } else {
      void poll();
    }
  };
  activeWebhookWake = wake;
  void poll();

  return () => {
    stopped = true;
    if (activeWebhookWake === wake) activeWebhookWake = null;
    clearTimeout(timer);
  };
}

let activeWebhookWake: (() => void) | null = null;

/** Wakes an idle webhook worker when automations change (avoids 15s idle polling when zero webhooks exist). */
export function wakeWebhookWorker(): void {
  activeWebhookWake?.();
}
