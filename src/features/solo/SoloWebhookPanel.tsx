/**
 * [INPUT]:  One automation that events start, and its connection on the server.
 * [OUTPUT]: Under its title: whether it is connected and what came in; the address and the secret to give to the sender.
 * [POS]:    `src/features/solo/`, part of `AutomationRunHistoryPane`. Upstream: `SoloWebhookPanel.tsx`. The secret is shown
 *           when asked for and kept nowhere.
 */
import { Text, View, cleanup, effect, signal, untracked, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectWebhookOf, disconnectWebhookOf, readWebhookStatus, type WebhookStatus } from "../../state/soloWebhookStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { WebhookDeliveryState } from "../../transport/soloWebhookApi";
import type { SoloAutomationItem } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";

const REFRESH_MS = 5_000;
const SHOWN_DELIVERIES = 10;

const STATES: Record<WebhookDeliveryState, string> = {
  queued: "scheduler.webhook.states.queued",
  ignored: "scheduler.webhook.states.ignored",
  expired: "scheduler.webhook.states.expired",
  running: "scheduler.webhook.states.running",
  success: "scheduler.webhook.states.success",
  failed: "scheduler.webhook.states.failed",
  skipped: "scheduler.webhook.states.skipped",
  aborted: "scheduler.webhook.states.aborted",
  interrupted: "scheduler.webhook.states.interrupted",
};

export function SoloWebhookPanel(props: { schedule: SoloAutomationItem }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);
  /** `undefined` until the server has said something, `null` without a connection. */
  const status = signal<WebhookStatus | null | undefined>(undefined);
  const secret = signal<string | null>(null);
  const problem = signal(false);
  const busy = signal(false);
  const asking = signal<"rotate" | "disconnect" | null>(null);
  /** What is heard belongs to the connection shown when it was asked for. */
  let version = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone = false;

  async function refresh(): Promise<void> {
    clearTimeout(timer);
    const [asked, item] = [version, props.schedule];
    try {
      const next = await readWebhookStatus(item);
      if (gone || asked !== version) return;
      status.set(next);
      problem.set(false);
      if (next === null) secret.set(null);
    } catch {
      if (!gone && asked === version) problem.set(true);
    } finally {
      if (!gone && asked === version) timer = setTimeout(() => void refresh(), REFRESH_MS);
    }
  }
  const connection = () => `${props.schedule.id} ${props.schedule.webhook?.connectionId ?? ""}`;
  let shown = "";
  effect(() => {
    const next = connection();
    if (next === shown) return;
    shown = next;
    untracked(() => {
      version += 1;
      status.set(undefined);
      secret.set(null);
      asking.set(null);
      void refresh();
    });
  });
  cleanup(() => {
    gone = true;
    clearTimeout(timer);
  });

  async function change(action: "connect" | "show" | "rotate" | "disconnect"): Promise<void> {
    const item = props.schedule;
    asking.set(null);
    const asked = ++version;
    clearTimeout(timer);
    busy.set(true);
    try {
      let next: WebhookStatus | null = null;
      let key: string | null = null;
      if (action === "disconnect") await disconnectWebhookOf(item);
      else ({ secret: key, ...next } = await connectWebhookOf(item.id, action === "rotate"));
      if (gone || asked !== version) return;
      status.set(next);
      secret.set(key);
      problem.set(false);
    } catch (err) {
      showToast({ title: err instanceof Error ? err.message : tr("scheduler.webhook.connectionError"), tone: "error" });
    } finally {
      busy.set(false);
      if (!gone && asked === version) timer = setTimeout(() => void refresh(), REFRESH_MS);
    }
  }

  async function copy(text: string): Promise<void> {
    const { ok } = await copyTextToClipboard(text);
    showToast({ title: tr(ok ? "scheduler.webhook.copied" : "scheduler.webhook.copyError"), tone: ok ? "success" : "error" });
  }

  const source = () => (props.schedule.webhook?.source === "generic" ? "generic" : "github");
  const latest = () => status()?.deliveries[0];
  const summary = () => {
    if (problem()) return tr("scheduler.webhook.connectionError");
    if (status() === undefined) return tr("scheduler.webhook.loading");
    if (status() === null) return tr("scheduler.webhook.disconnected");
    if (!props.schedule.enabled) return tr("scheduler.webhook.paused");
    const last = latest();
    return last ? tr(STATES[last.state] ?? STATES.ignored) : tr("scheduler.webhook.waiting");
  };
  const secondary = () => themeColor("text-secondary", tokens().textSecondary);

  const Act = (p: { testID: string; label: string; onPress: () => void }): JSX.Element => (
    <Button
      testID={p.testID}
      disabled={busy()}
      onPress={p.onPress}
      hoverStyle={{ opacity: 0.85 }}
      style={{ height: 26, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, justifyContent: "center", backgroundColor: themeColor("surface-hover", tokens().surfaceHover), opacity: busy() ? 0.5 : 1 }}
    >
      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>{p.label}</Text>
    </Button>
  );
  const Shown = (p: { testID: string; label: string; value: string }): JSX.Element => (
    <View style={{ gap: SPACE["1"] }}>
      <Text style={{ fontSize: FONT.xs, color: secondary() }}>{p.label}</Text>
      <Input
        autoCorrect={false}
        testID={p.testID}
        value={p.value}
        readonly
        selectTextOnFocus
        style={{ height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("cmd-palette-border", tokens().borderDefault), backgroundColor: "transparent", fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}
      />
    </View>
  );

  return (
    <View
      testID="auto-webhook-panel"
      style={{ flexShrink: 0, marginHorizontal: SPACE["6"], marginTop: SPACE["4"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], gap: SPACE["2"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: themeColor("cmd-palette-border", tokens().borderDefault) }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
        <Text testID="auto-webhook-summary" style={{ flexShrink: 1, fontSize: FONT.xs, color: secondary() }}>
          {`${tr(source() === "github" ? "scheduler.webhook.github" : "scheduler.webhook.generic")} · ${summary()}`}
        </Text>
        <Act
          testID="auto-webhook-settings"
          label={tr("scheduler.webhook.settings")}
          onPress={() => {
            open.set(!open());
            secret.set(null);
            asking.set(null);
          }}
        />
      </View>
      <If when={open() && status() === null && !problem()}>
        <View style={{ alignSelf: "flex-start" }}>
          <Act testID="auto-webhook-connect" label={tr("scheduler.webhook.connect")} onPress={() => void change("connect")} />
        </View>
      </If>
      <If when={open() ? status() : null}>
        {(connected) => (
          <View style={{ gap: SPACE["2"] }}>
            <Shown testID="auto-webhook-address" label={tr("scheduler.webhook.address")} value={connected().url} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
              <Act testID="auto-webhook-copy" label={tr("scheduler.webhook.copyAddress")} onPress={() => void copy(connected().url)} />
              <Act testID="auto-webhook-show-secret" label={tr("scheduler.webhook.showSecret")} onPress={() => void change("show")} />
              <Act testID="auto-webhook-rotate" label={tr("scheduler.webhook.rotate")} onPress={() => asking.set("rotate")} />
              <Act testID="auto-webhook-disconnect" label={tr("scheduler.webhook.disconnect")} onPress={() => asking.set("disconnect")} />
            </View>
            <If when={asking()}>
              {(wanted) => (
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr(wanted() === "rotate" ? "scheduler.webhook.confirm.rotate" : "scheduler.webhook.confirm.disconnect")}
                  </Text>
                  <Act testID="auto-webhook-confirm" label={tr("scheduler.webhook.confirmAction")} onPress={() => void change(wanted())} />
                  <Act testID="auto-webhook-cancel" label={tr("scheduler.webhook.cancel")} onPress={() => asking.set(null)} />
                </View>
              )}
            </If>
            <If when={secret()}>
              {(key) => (
                <View style={{ gap: SPACE["2"] }}>
                  <Shown testID="auto-webhook-secret" label={tr("scheduler.webhook.secret")} value={key()} />
                  <View style={{ alignSelf: "flex-start" }}>
                    <Act testID="auto-webhook-copy-secret" label={tr("scheduler.webhook.copySecret")} onPress={() => void copy(key())} />
                  </View>
                </View>
              )}
            </If>
            <If
              when={connected().deliveries.length > 0}
              else={<Text style={{ fontSize: FONT.xs, lineHeight: 18, color: secondary() }}>{tr(source() === "github" ? "scheduler.webhook.guide.github" : "scheduler.webhook.guide.generic")}</Text>}
            >
              <View style={{ gap: SPACE["1"] }}>
                <Text style={{ fontSize: FONT.xs, color: secondary() }}>{tr("scheduler.webhook.deliveries")}</Text>
                <Each of={connected().deliveries.slice(0, SHOWN_DELIVERIES)} key={(delivery) => delivery.id}>
                  {(delivery) => (
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                      {`${new Date(delivery().received_at).toLocaleString()}  ${delivery().event}  ${tr(STATES[delivery().state] ?? STATES.ignored)}`}
                    </Text>
                  )}
                </Each>
              </View>
            </If>
          </View>
        )}
      </If>
    </View>
  );
}
