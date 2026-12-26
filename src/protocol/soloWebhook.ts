/**
 * [INPUT]:  An automation before and after a change.
 * [OUTPUT]: `withWebhook`: the automation with the connection the server is to know, `webhookEvents` for the form,
 *           `webhookForServer` for what is sent.
 * [POS]:    Leaf shared by `automationActions.ts`, the form and `soloWebhookStore.ts`. Upstream: `maker-scheduler`
 *           (`webhook-trigger.ts`, `engine/scheduler.ts`) and `main/scheduler-host/soloWebhook.ts` (`descriptor`).
 */
import type { SoloAutomationItem, SoloWebhookTrigger } from "../transport/types";
import { uuid } from "../utils/uuid";

/** What the user or an agent says of the trigger; the rest is kept here. */
export type WebhookWish = Pick<SoloWebhookTrigger, "source" | "events">;

/** From "a, b" to names, each once. */
export const webhookEvents = (typed: string | readonly string[]): string[] =>
  [...new Set((typeof typed === "string" ? typed.split(/[,，\s]+/) : typed).map((event) => event.trim().toLowerCase()).filter(Boolean))].sort();

/** `next` may carry only a wish as its `webhook`. Every change counts the revision up: the server ignores what is not newer. */
export function withWebhook(before: SoloAutomationItem | undefined, next: Omit<SoloAutomationItem, "webhook"> & { webhook?: WebhookWish }): SoloAutomationItem {
  if (next.triggerMode !== "webhook") return { ...next, webhook: undefined };
  const wish = next.webhook ?? { source: "github" as const, events: [] };
  const events = webhookEvents(wish.events);
  const known = before?.webhook;
  if (!known || known.source !== wish.source) {
    return { ...next, webhook: { id: known?.id ?? uuid(), connectionId: uuid(), revision: 1, source: wish.source, events } };
  }
  const changed = known.events.join() !== events.join() || before.enabled !== next.enabled || before.expiresAt !== next.expiresAt;
  return { ...next, webhook: { ...known, events, revision: known.revision + (changed ? 1 : 0) } };
}

export interface WebhookScheduleWire {
  id: string;
  connection_id: string;
  revision: number;
  source: "github" | "generic";
  events: string[];
  enabled: boolean;
}

export function webhookForServer(item: SoloAutomationItem): WebhookScheduleWire | null {
  if (item.triggerMode !== "webhook" || !item.webhook) return null;
  const { id, connectionId, revision, source, events } = item.webhook;
  return { id, connection_id: connectionId, revision, source, events, enabled: item.enabled && (item.expiresAt === undefined || item.expiresAt > Date.now()) };
}
