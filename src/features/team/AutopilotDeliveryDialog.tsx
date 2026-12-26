/**
 * [INPUT]:  `autopilotId`, `delivery`, `canWrite`, `active`, `onClose`, `onReplay`.
 * [OUTPUT]: Modal dialog inspecting a single Webhook delivery (`GET /team/v1/autopilots/{id}/runs/{runId}`):
 *           status, event, signature badge, 2-column metadata grid, failed filter condition / reason,
 *           4 KB-truncated copyable raw request body / headers / response body, and Replay button.
 * [POS]:    `src/features/team/AutopilotDeliveryDialog.tsx`. Upstream: `autopilots/DeliveryDetail.tsx`.
 */
import { Scroll, Text, View, effect, signal, untracked } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { fetchAutopilotRunDetail } from "../../transport/teamP2/orgSpaceApi";
import type { TeamAutopilotDeliveryDetail, TeamAutopilotRun } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { formatTeamRunStatus, formatTeamTimestamp } from "./orgPagesModel";
import { TeamDialogShell } from "./TeamDialogShell";

const TRUNCATE_AT = 4096;

export function canReplayDelivery(d: TeamAutopilotRun): boolean {
  return (
    d.source === "webhook" &&
    d.status !== "rejected" &&
    d.run_status !== "queued" &&
    d.run_status !== "deferred"
  );
}

function DeliveryCodeBlock(props: { label: string; value: string }) {
  const tokens = () => activeTheme().tokens;
  const truncated = () => props.value.length > TRUNCATE_AT;
  const shown = () => (truncated() ? props.value.slice(0, TRUNCATE_AT) : props.value);

  return (
    <View
      style={{
        borderRadius: RADIUS.md,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: SPACE["3"],
          paddingVertical: SPACE["1.5"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderSubtle),
        }}
      >
        <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {props.label}
        </Text>
        <Button
          onPress={() => {
            void copyTextToClipboard(props.value).then((res) =>
              showToast({
                title: res.ok ? tr("team.ap.run.copied") : tr("team.settings.shareLinks.copyFailed"),
                tone: res.ok ? "success" : "error",
              }),
            );
          }}
          style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingVertical: 2 }}
        >
          <Icon name="copy" size={11} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.ap.run.copy")}
          </Text>
        </Button>
      </View>
      <View style={{ padding: SPACE["2.5"], backgroundColor: themeColor("surface-hover", tokens().surfaceCard), gap: 4 }}>
        <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
          {shown()}
        </Text>
        <If when={truncated()}>
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.ap.run.truncated")}
          </Text>
        </If>
      </View>
    </View>
  );
}

export function AutopilotDeliveryDialog(props: {
  autopilotId: string;
  delivery: TeamAutopilotRun;
  canWrite: boolean;
  active: boolean;
  onClose: () => void;
  onReplay: (d: TeamAutopilotRun) => Promise<void>;
}) {
  const tokens = () => activeTheme().tokens;
  const loading = signal(false);
  const replaying = signal(false);
  const detail = signal<TeamAutopilotDeliveryDetail | null>(null);
  const fullRun = signal<TeamAutopilotRun>(untracked(() => props.delivery));

  effect(() => {
    const runId = props.delivery.id;
    const apId = props.autopilotId;
    if (connectionMode() !== "real" || !credentials()) {
      detail.set({
        selected_headers: { "content-type": "application/json" },
        raw_body: JSON.stringify({ event: props.delivery.event ?? "webhook.received", run_id: runId }, null, 2),
        response_body: JSON.stringify({ ok: true }, null, 2),
      });
      return;
    }
    let alive = true;
    loading.set(true);
    void fetchAutopilotRunDetail(credentials()!, apId, runId, refreshCurrentCredentials)
      .then((res) => {
        if (!alive) return;
        detail.set({
          selected_headers:
            res.selected_headers && typeof res.selected_headers === "object"
              ? (res.selected_headers as Record<string, string | boolean>)
              : null,
          payload_condition_failure:
            res.payload_condition_failure && typeof res.payload_condition_failure === "object"
              ? (res.payload_condition_failure as TeamAutopilotDeliveryDetail["payload_condition_failure"])
              : null,
          raw_body: typeof res.raw_body === "string" ? res.raw_body : null,
          response_body: typeof res.response_body === "string" ? res.response_body : null,
        });
        fullRun.set({
          ...untracked(fullRun),
          signature_status:
            (res.signature_status as TeamAutopilotRun["signature_status"]) ?? untracked(fullRun).signature_status,
          response_status:
            typeof res.response_status === "number" ? res.response_status : untracked(fullRun).response_status,
          attempt_count:
            typeof res.attempt_count === "number" ? res.attempt_count : untracked(fullRun).attempt_count,
          last_received_at:
            typeof res.last_received_at === "string" ? res.last_received_at : untracked(fullRun).last_received_at,
          dedupe_key: typeof res.dedupe_key === "string" ? res.dedupe_key : untracked(fullRun).dedupe_key,
          replayed_from: typeof res.replayed_from === "string" ? res.replayed_from : untracked(fullRun).replayed_from,
          failure_reason:
            typeof res.failure_reason === "string" ? res.failure_reason : untracked(fullRun).failure_reason,
        });
      })
      .catch(() => {
        if (!alive) return;
        detail.set({ selected_headers: null, raw_body: null, response_body: null });
      })
      .finally(() => {
        if (alive) loading.set(false);
      });
    return () => {
      alive = false;
    };
  });

  const blockedReason = () => {
    const r = fullRun();
    if (r.status === "rejected") return "rejected";
    if (!canReplayDelivery(r)) return "queued";
    return null;
  };

  const contentType = () => {
    const payload = fullRun().trigger_payload as { request?: { contentType?: string } } | null | undefined;
    return payload?.request?.contentType ?? "";
  };

  const headersText = () => {
    const h = detail()?.selected_headers;
    if (!h || Object.keys(h).length === 0) return "";
    return JSON.stringify(h, null, 2);
  };

  const metaCell = (label: string, value: string) => (
    <View style={{ width: "48%", gap: 2 }}>
      <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>{label}</Text>
      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
        {value}
      </Text>
    </View>
  );

  return (
    <TeamDialogShell
      testID="team-ap-delivery-modal"
      escapeId="team-ap-delivery-modal"
      onClose={props.onClose}
      cardStyle={() => ({ width: "92%", maxWidth: 640, maxHeight: "82%", padding: SPACE["4"], gap: SPACE["3"] })}
    >
      {/* Header */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Icon name="webhook" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.ap.delivery.title")}
          </Text>
        </View>
        <Button testID="team-ap-delivery-close" accessibilityLabel={tr("common.close")} onPress={props.onClose} style={{ padding: 4 }}>
          <Icon name="x" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
      </View>

      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: SPACE["3"] }}>
        {/* Status + event + signature */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {formatTeamRunStatus(fullRun().status, tr)}
          </Text>
          <View style={{ paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.sm, backgroundColor: themeColor("surface-hover", tokens().surfaceChip) }}>
            <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {fullRun().event || "webhook.received"}
            </Text>
          </View>
          <If when={Boolean(fullRun().signature_status)}>
            <View
              style={{
                paddingHorizontal: SPACE["2"],
                paddingVertical: 2,
                borderRadius: RADIUS.full,
                backgroundColor:
                  fullRun().signature_status === "valid"
                    ? themeColor("diff-add-bg", tokens().surfaceChip)
                    : fullRun().signature_status === "invalid"
                      ? themeColor("error-bg", tokens().surfaceChip)
                      : themeColor("surface-chip", tokens().surfaceChip),
              }}
            >
              <Text
                style={{
                  fontSize: FONT["11"],
                  color:
                    fullRun().signature_status === "valid"
                      ? themeColor("diff-add-fg", tokens().success)
                      : fullRun().signature_status === "invalid"
                        ? themeColor("error-fg", tokens().destructive)
                        : themeColor("text-secondary", tokens().textSecondary),
                }}
              >
                {tr(`team.ap.delivery.signature.${fullRun().signature_status}`)}
              </Text>
            </View>
          </If>
        </View>

        {/* Metadata 2-col grid */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2.5"] }}>
          {metaCell(tr("team.ap.delivery.receivedAt"), formatTeamTimestamp(fullRun().triggered_at || fullRun().started_at))}
          {metaCell(tr("team.ap.delivery.lastReceivedAt"), formatTeamTimestamp(fullRun().last_received_at || fullRun().triggered_at || fullRun().started_at))}
          {metaCell(tr("team.ap.delivery.attemptCount"), String(fullRun().attempt_count ?? 1))}
          {metaCell(tr("team.ap.delivery.responseStatus"), fullRun().response_status != null ? String(fullRun().response_status) : "—")}
          {metaCell(tr("team.ap.delivery.dedupeKey"), fullRun().dedupe_key || "—")}
          <If when={Boolean(contentType())}>{metaCell("Content-Type", contentType())}</If>
          <If when={Boolean(fullRun().replayed_from)}>{metaCell(tr("team.ap.delivery.replayedFrom"), fullRun().replayed_from || "")}</If>
        </View>

        {/* Failure / payload condition diagnostic */}
        <If when={Boolean(detail()?.payload_condition_failure)}>
          <View style={{ gap: SPACE["2"] }}>
            <DeliveryCodeBlock
              label={tr("team.ap.delivery.payloadCondition")}
              value={JSON.stringify(detail()!.payload_condition_failure!.condition, null, 2)}
            />
            <DeliveryCodeBlock
              label={tr("team.ap.delivery.payloadActual")}
              value={
                detail()!.payload_condition_failure!.missing
                  ? tr("team.ap.delivery.payloadMissing")
                  : [
                      ...detail()!.payload_condition_failure!.actual_values,
                      ...(detail()!.payload_condition_failure!.truncated ? ["…"] : []),
                    ].join("\n") || "—"
              }
            />
          </View>
        </If>

        <If when={Boolean(fullRun().failure_reason) && !detail()?.payload_condition_failure}>
          <View
            style={{
              padding: SPACE["2.5"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("error-fg", tokens().destructive),
              backgroundColor: themeColor("error-bg", tokens().surfaceElevated),
            }}
          >
            <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
              {fullRun().failure_reason ?? ""}
            </Text>
          </View>
        </If>

        {/* Body / Headers / Response */}
        <If
          when={!loading()}
          else={
            <View style={{ paddingVertical: SPACE["4"], alignItems: "center" }}>
              <Spinner size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
            </View>
          }
        >
          <View style={{ gap: SPACE["2.5"] }}>
            <If when={Boolean(detail()?.raw_body)}>
              <DeliveryCodeBlock label={tr("team.ap.delivery.rawBody")} value={detail()!.raw_body!} />
            </If>
            <If when={Boolean(headersText())}>
              <DeliveryCodeBlock label={tr("team.ap.delivery.headers")} value={headersText()} />
            </If>
            <If when={Boolean(detail()?.response_body)}>
              <DeliveryCodeBlock label={tr("team.ap.delivery.responseBody")} value={detail()!.response_body!} />
            </If>
            <If when={!detail()?.raw_body}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.ap.delivery.noBody")}
              </Text>
            </If>
          </View>
        </If>
      </Scroll>

      {/* Footer Replay */}
      <If when={props.canWrite}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {blockedReason() ? tr(`team.ap.delivery.replayBlocked.${blockedReason()}`) : ""}
          </Text>
          <Button
            testID="team-ap-delivery-replay-btn"
            disabled={Boolean(blockedReason()) || !props.active || replaying()}
            onPress={() => {
              replaying.set(true);
              void props.onReplay(fullRun()).finally(() => {
                replaying.set(false);
                props.onClose();
              });
            }}
            style={{
              height: 30,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              opacity: Boolean(blockedReason()) || !props.active || replaying() ? 0.5 : 1,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Icon name="rotate-ccw" size={12} color={themeColor("text-primary", tokens().textPrimary)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.replay")}
            </Text>
          </Button>
        </View>
      </If>
    </TeamDialogShell>
  );
}
