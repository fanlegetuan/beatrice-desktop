/**
 * [INPUT]:  `autopilot`, `runs`, `canWrite`, `busy`, and run action callbacks from `AutopilotDetailPanel.tsx`.
 * [OUTPUT]: Expandable Autopilot run history list with log/retry/issue/delivery/stop/replay actions,
 *           environment-prepare failure fix links, per-attempt logs, and webhook payload preview.
 * [POS]:    Decomposed run history section for `AutopilotDetailPanel.tsx` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeTeamNav,
  connectionMode,
  credentials,
  openIssue,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { inspectTeamRunAction } from "../../state/teamP2Store";
import { openProjectDetailAction, stopAutopilotRunAction } from "../../state/teamWaveCStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamAutopilotItem, TeamAutopilotRun } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { messageOf } from "../../utils/errors";
import { formatTeamRunStatus, formatTeamTimestamp } from "./orgPagesModel";
import { requestedFixProjectRepoId } from "./ProjectDetailPanel";

export function AutopilotRunsHistorySection(props: {
  autopilot: () => TeamAutopilotItem;
  runs: () => TeamAutopilotRun[];
  canWrite: () => boolean;
  busy: () => boolean;
  onEdit: (ap: TeamAutopilotItem, focus?: "project") => void;
  onOpenDelivery: (run: TeamAutopilotRun) => void;
  onRetryFailedRun: (run: TeamAutopilotRun) => Promise<void>;
  onReplay: (run: TeamAutopilotRun) => Promise<void>;
}) {
  const tokens = () => activeTheme().tokens;
  const ap = () => props.autopilot();
  const expandedRunId = signal<string | null>(null);
  const payloadOpenRunIds = signal<Record<string, boolean>>({});

  /** The working environment could not be made, mostly because the repository is not to be had: where that is put right. */
  const fixOf = (run: TeamAutopilotRun): "repo" | "project" | null => {
    if (![run.failure_reason, run.failure_code].some((text) => String(text ?? "").includes("environment_prepare_failed"))) return null;
    if (ap().project_id) return "repo";
    return props.canWrite() && ap().status !== "archived" ? "project" : null;
  };

  return (
    <View style={{ gap: SPACE["1.5"] }}>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
        {`${tr("team.runs")} (${props.runs().length})`}
      </Text>
      <Each of={props.runs()} key={(r) => r.id}>
        {(run) => {
          const attempts = () => run().attempts ?? [];
          const hasPayload = () => run().source === "webhook" && run().trigger_payload != null;
          const expandable = () =>
            run().status === "failed" || attempts().length > 1 || hasPayload();
          const isExpanded = () => expandable() && expandedRunId() === run().id;
          const payloadOpen = () => Boolean(payloadOpenRunIds()[run().id]);
          const payloadJson = () => {
            const raw = run().trigger_payload;
            if (!raw) return "";
            const obj = typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
            const inner = obj && "eventPayload" in obj ? obj.eventPayload : raw;
            return JSON.stringify(inner, null, 2) ?? "";
          };
          return (
            <View
              style={{
                padding: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                gap: SPACE["1.5"],
              }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: SPACE["2"] }}>
                <Button
                  testID={`team-ap-run-expand-${run().id}`}
                  disabled={!expandable()}
                  onPress={() => {
                    if (!expandable()) return;
                    expandedRunId.set(isExpanded() ? null : run().id);
                  }}
                  style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}
                >
                  <If when={expandable()}>
                    <Icon
                      name={isExpanded() ? "chevron-down" : "chevron-right"}
                      size={12}
                      color={themeColor("text-tertiary", tokens().textTertiary)}
                    />
                  </If>
                  <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                    <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {`${formatTeamRunStatus(run().status, tr)}${run().started_at ? ` · ${formatTeamTimestamp(run().started_at)}` : ""}${attempts().length > 1 ? ` · ${attempts().length}x` : ""}`}
                    </Text>
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {run().summary}
                    </Text>
                  </View>
                </Button>
                <View style={{ flexDirection: "row", gap: SPACE["1"], flexWrap: "wrap", alignItems: "center" }}>
                  <If when={Boolean(run().run_id) && !run().issue_id}>
                    <Button
                      testID={`team-ap-run-log-${run().id}`}
                      onPress={() =>
                        void inspectTeamRunAction(
                          connectionMode(),
                          credentials(),
                          { kind: "open", runId: run().run_id! },
                          refreshCurrentCredentials,
                        )
                      }
                      style={{
                        paddingHorizontal: 7,
                        paddingVertical: 3,
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {tr("team.ap.run.viewLog")}
                      </Text>
                    </Button>
                  </If>
                  <If when={run().status === "failed" && Boolean(run().retry_run_id)}>
                    <Button
                      testID={`team-ap-run-retry-${run().id}`}
                      disabled={props.busy()}
                      onPress={() => void props.onRetryFailedRun(run())}
                      style={{
                        paddingHorizontal: 7,
                        paddingVertical: 3,
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.ap.run.retry")}
                      </Text>
                    </Button>
                  </If>
                  <If when={Boolean(run().issue_id)}>
                    <Button
                      testID={`team-ap-run-issue-${run().id}`}
                      onPress={() => {
                        const targetIssueId = run().issue_id;
                        if (!targetIssueId) return;
                        activeTeamNav.set("issues");
                        void openIssue(targetIssueId);
                      }}
                      style={{
                        paddingHorizontal: 7,
                        paddingVertical: 3,
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                        {trVars("team.ap.detail.openIssue", { id: run().issue_identifier || run().issue_id || "" })}
                      </Text>
                    </Button>
                  </If>
                  <If when={run().source === "webhook"}>
                    <Button
                      testID={`team-ap-delivery-${run().id}`}
                      onPress={() => props.onOpenDelivery(run())}
                      style={{
                        paddingHorizontal: 7,
                        paddingVertical: 3,
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {tr("team.ap.detail.deliveryDetail")}
                      </Text>
                    </Button>
                  </If>
                  <If when={run().active || run().status === "running"}>
                    <Button
                      testID={`team-ap-stop-${run().id}`}
                      onPress={() =>
                        void stopAutopilotRunAction({
                          mode: connectionMode(),
                          creds: credentials(),
                          autopilotId: ap().id,
                          runId: run().id,
                          refreshToken: refreshCurrentCredentials,
                        }).catch((err) => {
                          reportSilentError("team.autopilots.stopRun", err);
                          showToast({ title: messageOf(err), tone: "error" });
                        })
                      }
                      style={{
                        paddingHorizontal: 7,
                        paddingVertical: 3,
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: themeColor("error-border", tokens().destructive),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                        {tr("solo.stop")}
                      </Text>
                    </Button>
                  </If>
                  <If when={run().source === "webhook"}>
                    <Button
                      testID={`team-ap-replay-${run().id}`}
                      onPress={() => void props.onReplay(run())}
                      style={{
                        paddingHorizontal: 7,
                        paddingVertical: 3,
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.replay")}
                      </Text>
                    </Button>
                  </If>
                </View>
              </View>

              {/* Expanded: failure details, per-attempt records, and webhook payload preview */}
              <If when={isExpanded()}>
                <View style={{ gap: SPACE["2"], paddingTop: SPACE["1"], paddingLeft: SPACE["4"] }}>
                  <If when={run().status === "failed" && Boolean(run().failure_reason || run().failure_code)}>
                    <View
                      style={{
                        padding: SPACE["2"],
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: themeColor("error-border", tokens().destructive),
                        backgroundColor: themeColor("error-bg", tokens().surfaceCard),
                        gap: 2,
                      }}
                    >
                      <If when={Boolean(run().failure_code)}>
                        <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("error-fg", tokens().destructive) }}>
                          {run().failure_code ?? ""}
                        </Text>
                      </If>
                      <If when={Boolean(run().failure_reason)}>
                        <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
                          {run().failure_reason ?? ""}
                        </Text>
                      </If>
                      <If when={fixOf(run())}>
                        {(fix) => (
                          <Button
                            testID={`team-ap-fix-repo-${run().id}`}
                            onPress={() => {
                              if (fix() === "project") return props.onEdit(ap(), "project");
                              requestedFixProjectRepoId.set(ap().project_id!);
                              activeTeamNav.set("projects");
                              void openProjectDetailAction(
                                connectionMode(),
                                credentials(),
                                ap().project_id!,
                                refreshCurrentCredentials,
                              );
                            }}
                            style={{ alignSelf: "flex-start", paddingVertical: 2 }}
                          >
                            <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                              {tr(`teamAutopilots.detail.fix.${fix()}`)}
                            </Text>
                          </Button>
                        )}
                      </If>
                    </View>
                  </If>

                  <If when={attempts().length > 1}>
                    <View testID={`team-ap-run-attempts-${run().id}`} style={{ gap: 4 }}>
                      <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {tr("team.ap.run.attempts")}
                      </Text>
                      <Each of={attempts()} key={(a) => a.run_id}>
                        {(att, attIdx) => (
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: SPACE["2"],
                              paddingVertical: 2,
                            }}
                          >
                            <Text style={{ flex: 1, fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {[
                                trVars("team.ap.run.attemptN", { n: attIdx() + 1, total: attempts().length }),
                                formatTeamTimestamp(att().at),
                                formatTeamRunStatus(att().status, tr),
                                att().failure_code || "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </Text>
                            <If when={Boolean(att().run_id)}>
                              <Button
                                testID={`team-ap-attempt-log-${att().run_id}`}
                                onPress={() =>
                                  void inspectTeamRunAction(
                                    connectionMode(),
                                    credentials(),
                                    { kind: "open", runId: att().run_id },
                                    refreshCurrentCredentials,
                                  )
                                }
                                style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                              >
                                <Text style={{ fontSize: FONT["11"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                                  {tr("team.ap.run.viewLog")}
                                </Text>
                              </Button>
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>

                  <If when={hasPayload()}>
                    <View
                      testID={`team-ap-run-payload-${run().id}`}
                      style={{
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderSubtle),
                        overflow: "hidden",
                      }}
                    >
                      <Button
                        onPress={() =>
                          payloadOpenRunIds.update((prev) => ({ ...prev, [run().id]: !prev[run().id] }))
                        }
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          paddingHorizontal: SPACE["2"],
                          paddingVertical: 5,
                        }}
                      >
                        <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                          {`${tr("team.ap.run.payload")} · ${run().event || "webhook.received"}`}
                        </Text>
                        <Icon
                          name={payloadOpen() ? "chevron-down" : "chevron-right"}
                          size={12}
                          color={themeColor("text-tertiary", tokens().textTertiary)}
                        />
                      </Button>
                      <If when={payloadOpen()}>
                        <View style={{ padding: SPACE["2"], backgroundColor: themeColor("surface-chip", tokens().surfaceCard), gap: 4 }}>
                          <Button
                            onPress={() => {
                              void copyTextToClipboard(payloadJson()).then((res) =>
                                showToast({
                                  title: res.ok ? tr("team.ap.run.copied") : tr("team.settings.shareLinks.copyFailed"),
                                  tone: res.ok ? "success" : "error",
                                }),
                              );
                            }}
                            style={{ alignSelf: "flex-end", paddingHorizontal: 6, paddingVertical: 2 }}
                          >
                            <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {tr("team.ap.run.copy")}
                            </Text>
                          </Button>
                          <Text style={{ fontFamily: FONT_CODE, fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                            {payloadJson().length > 4096 ? `${payloadJson().slice(0, 4096)}\n…` : payloadJson()}
                          </Text>
                        </View>
                      </If>
                    </View>
                  </If>
                </View>
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
