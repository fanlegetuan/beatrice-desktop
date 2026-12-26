/**
 * INPUT:  Active lead session, Orca collaboration team/worker signals & limits from `src/state/orcaStore.ts`,
 *         and optional `isDetachedWindow` flag from `RightSidebarPane`.
 * OUTPUT: Right-sidebar Orca multi-worker collaboration panel (Create / Switch / Pause / Complete /
 *         Archive / End / Collaboration Settings entry + hard-limit guard, `D-1913`).
 * POS:    Solo right-sidebar collaboration surface (`src/features/solo/`).
 */
import { Scroll, Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSession,
  activeWorkspace,
  connectionMode,
  openSettingsAt,
  setRightSidebarTab,
} from "../../state/appStore";
import {
  archiveOrcaWorker,
  confirmAndEndOrcaTeam,
  focusOrcaWorker,
  markOrcaWorkerDone,
  openOrcaCreateModal,
  orcaTeamsByLead,
  orcaWorkerHardLimit,
  orcaWorkerSoftLimit,
  resolveOrcaWorkerApproval,
  seedDemoOrcaTeam,
  workersForLead,
  type OrcaWorker,
} from "../../state/orcaStore";
import { interruptOrcaWorkerWithRuntime, sendToOrcaWorkerWithRuntime } from "../../state/orcaTurns";
import { orcaRuntime } from "../../state/app/soloLaunchSettings";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { activeTheme } from "../../theme/themeStore";
import { closeRightSidebarTab, openRightSidebarTabs } from "../right-sidebar/rightSidebarChromeModel";
import { OrcaEditWorkerModal } from "./OrcaCreateWorkerModal";

/** Host-orchestrated Orca Multi-Worker Collaboration panel (Lead <-> Workers roster, queue/steer, settings & feed). */
export function OrcaCollabPanel(props?: { isDetachedWindow?: boolean }) {
  const tokens = () => activeTheme().tokens;
  const isDetached = () => Boolean(props?.isDetachedWindow);
  const leadId = () => activeSession()?.id ?? (connectionMode() === "demo" ? "sess-1" : "");
  const team = () => (leadId() ? orcaTeamsByLead()[leadId()] : undefined);
  const workers = () => (leadId() ? workersForLead(leadId()) : []);
  const focusedWorker = () => workers().find((w) => w.focused) ?? workers()[0] ?? null;
  const atHardLimit = () => workers().length >= orcaWorkerHardLimit();

  const editingWorker = signal<OrcaWorker | null>(null);
  const hoveredPillId = signal<string | null>(null);
  const msgDraft = signal("");
  const deliveryMode = signal<"queue" | "steer">("queue");

  function handleSendMessage(): void {
    const w = focusedWorker();
    const text = msgDraft().trim();
    if (!w || !text) return;
    msgDraft.set("");
    void sendToOrcaWorkerWithRuntime(w.id, text, deliveryMode(), orcaRuntime(w.engine, activeWorkspace()));
  }

  async function handleEndTeam(): Promise<void> {
    const res = await confirmAndEndOrcaTeam(leadId(), {
      onCloseTab: () => {
        const next = closeRightSidebarTab("orca", "orca", openRightSidebarTabs());
        if (next) setRightSidebarTab(next);
      },
    });
    if (res.error) {
      showToast({ title: res.error, tone: "error" });
      return;
    }
    if (res.ended) {
      showToast({ title: tr("orca.teamEnded"), tone: "info" });
    }
  }

  async function handleArchiveWorker(w: OrcaWorker): Promise<void> {
    const displayName = w.label ? `${w.role} #${w.label}` : w.role;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("orca.confirmArchiveTitle", { name: displayName }),
      description: tr("orca.confirmArchiveDesc"),
      confirmLabel: tr("orca.confirmArchiveConfirm"),
      destructive: true,
    });
    if (!ok) return;
    archiveOrcaWorker(w.id);
  }

  return (
    <View testID="orca-collab-panel" style={{ flex: 1, minHeight: 0, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="network" size={14} color={tokens().accentBg} />
          <Text style={{ fontSize: 13, fontWeight: "700", color: tokens().textPrimary }}>
            {`${tr("orca.title")} (${workers().length}/${orcaWorkerHardLimit()})`}
          </Text>
          <If when={workers().length > orcaWorkerSoftLimit()}>
            <Text style={{ fontSize: 11, color: tokens().warning }}>{`>${orcaWorkerSoftLimit()}`}</Text>
          </If>
        </View>
        <View style={{ flexDirection: "row", gap: 5, alignItems: "center" }}>
          <Button
            testID="orca-new-worker-toggle"
            disabled={atHardLimit()}
            tooltip={
              atHardLimit()
                ? beatriceTooltip(trVars("orca.hardLimitReached", { max: orcaWorkerHardLimit() }))
                : undefined
            }
            onPress={() => {
              if (!atHardLimit() && leadId()) {
                openOrcaCreateModal({ leadSessionId: leadId(), mode: "add", showWorkdir: true });
              }
            }}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: tokens().accentBg,
              opacity: atHardLimit() ? 0.45 : 1,
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Icon name="plus" size={11} color={tokens().accentFg} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().accentFg }}>
              {tr("orca.newWorker")}
            </Text>
          </Button>
          <Button
            testID="orca-settings-btn"
            disabled={isDetached()}
            accessibilityLabel={
              isDetached() ? tr("orca.settingsDisabledDetached") : tr("orca.settings")
            }
            tooltip={beatriceTooltip(
              isDetached() ? tr("orca.settingsDisabledDetached") : tr("orca.settings"),
            )}
            onPress={() => {
              if (isDetached()) return;
              openSettingsAt("general");
              highlightedSettingsSection.set("collaboration");
            }}
            hoverStyle={isDetached() ? undefined : { backgroundColor: tokens().surfaceHover }}
            style={{
              width: 26,
              height: 26,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: tokens().borderSubtle,
              alignItems: "center",
              justifyContent: "center",
              opacity: isDetached() ? 0.45 : 1,
            }}
          >
            <Icon name="settings" size={13} color={tokens().textSecondary} />
          </Button>
          <If when={team()?.status === "active"}>
            <Button
              testID="orca-end-team-btn"
              onPress={() => void handleEndTeam()}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: tokens().destructive,
              }}
            >
              <Text style={{ fontSize: 12, color: tokens().destructive }}>{tr("orca.endTeam")}</Text>
            </Button>
          </If>
        </View>
      </View>

      <If
        when={workers().length > 0}
        else={
          <View
            testID="orca-empty-state"
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: tokens().borderSubtle,
              backgroundColor: tokens().surfaceCard,
              gap: 8,
            }}
          >
            <Text style={{ fontSize: 13, color: tokens().textSecondary, textAlign: "center" }}>
              {tr("orca.empty")}
            </Text>
            <If when={connectionMode() === "demo"}>
              <Button
                testID="orca-seed-demo-btn"
                onPress={() => seedDemoOrcaTeam(leadId())}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                  backgroundColor: tokens().accentSoft,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().accentBg }}>
                  {tr("orca.seedDemo")}
                </Text>
              </Button>
            </If>
          </View>
        }
      >
        <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            <Each of={workers()} key={(w) => w.id}>
              {(w) => (
                <View
                  onMouseEnter={() => hoveredPillId.set(w().id)}
                  onMouseLeave={() => {
                    if (hoveredPillId() === w().id) hoveredPillId.set(null);
                  }}
                  style={{
                    paddingLeft: 8,
                    paddingRight: 5,
                    paddingVertical: 4,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: focusedWorker()?.id === w().id ? tokens().accentBg : tokens().borderSubtle,
                    backgroundColor:
                      focusedWorker()?.id === w().id ? tokens().accentSoft : tokens().surfaceCard,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <Button
                    testID={`orca-worker-pill-${w().label}`}
                    onPress={() => focusOrcaWorker(leadId(), w().id)}
                    style={{ flexDirection: "row", alignItems: "center", gap: 5 }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().textPrimary }}>
                      {w().label}
                    </Text>
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: "700",
                        color:
                          w().status === "running"
                            ? tokens().info
                            : w().status === "done"
                              ? tokens().success
                              : w().status === "error"
                                ? tokens().destructive
                                : tokens().textTertiary,
                      }}
                    >
                      {w().status.toUpperCase()}
                    </Text>
                  </Button>
                  <If when={hoveredPillId() === w().id || focusedWorker()?.id === w().id}>
                    <Button
                      testID={`orca-worker-pill-archive-${w().label}`}
                      accessibilityLabel={`${tr("orca.archive")} ${w().label}`}
                      onPress={() => void handleArchiveWorker(w())}
                      style={{ width: 16, height: 16, borderRadius: 4, alignItems: "center", justifyContent: "center" }}
                    >
                      <Icon name="x" size={10} color={tokens().textTertiary} />
                    </Button>
                  </If>
                </View>
              )}
            </Each>
          </View>

          <If when={focusedWorker()}>
            {(fw) => (
              <View
                testID="orca-focused-worker-card"
                style={{
                  flex: 1,
                  minHeight: 0,
                  padding: 10,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: tokens().borderSubtle,
                  backgroundColor: tokens().surfaceCard,
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
                  <View style={{ gap: 2 }}>
                    <Text style={{ fontSize: 13, fontWeight: "700", color: tokens().textPrimary }}>
                      {`${fw().label} · ${fw().role}`}
                    </Text>
                    <Text style={{ fontSize: 11, color: tokens().textTertiary }}>
                      {`${fw().engine} · ${fw().model}${fw().worktreeBranch ? ` · ${fw().worktreeBranch}` : ""}${fw().queue.length ? ` · Q:${fw().queue.length}` : ""}`}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", gap: 4 }}>
                    <Button
                      testID="orca-worker-edit-btn"
                      accessibilityLabel={tr("orca.edit.title")}
                      onPress={() => editingWorker.set(fw())}
                      style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6, backgroundColor: tokens().surfaceElevated, alignItems: "center", justifyContent: "center" }}
                    >
                      <Icon name="pencil" size={11} color={tokens().textSecondary} />
                    </Button>
                    <Button
                      testID="orca-worker-interrupt"
                      onPress={() => void interruptOrcaWorkerWithRuntime(connectionMode(), fw().id)}
                      style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6, backgroundColor: tokens().surfaceElevated }}
                    >
                      <Text style={{ fontSize: 11, color: tokens().warning }}>{tr("team.stop")}</Text>
                    </Button>
                    <Button
                      testID="orca-worker-done"
                      onPress={() => markOrcaWorkerDone(fw().id)}
                      style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6, backgroundColor: tokens().surfaceElevated }}
                    >
                      <Text style={{ fontSize: 11, color: tokens().success }}>{tr("orca.markDone")}</Text>
                    </Button>
                    <Button
                      testID="orca-worker-archive"
                      onPress={() => void handleArchiveWorker(fw())}
                      style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6, backgroundColor: tokens().surfaceElevated }}
                    >
                      <Text style={{ fontSize: 11, color: tokens().destructive }}>{tr("orca.archive")}</Text>
                    </Button>
                  </View>
                </View>

                {/* Live tool/thinking & inline approval card (`B12`) */}
                <If when={Boolean(fw().activeTool || fw().thinking)}>
                  <View
                    testID="orca-worker-live-activity"
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: tokens().surfaceElevated,
                      gap: 2,
                    }}
                  >
                    <If when={Boolean(fw().activeTool)}>
                      <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().info }}>
                        {`Tool: ${fw().activeTool}`}
                      </Text>
                    </If>
                    <If when={Boolean(fw().thinking)}>
                      <Text style={{ fontSize: 11, color: tokens().textTertiary, numberOfLines: 2, textOverflow: "ellipsis" }}>
                        {fw().thinking ?? ""}
                      </Text>
                    </If>
                  </View>
                </If>
                <If when={Boolean(fw().pendingApproval)}>
                  <View
                    testID="orca-worker-approval-card"
                    style={{
                      padding: 8,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: tokens().warning,
                      backgroundColor: tokens().surfaceElevated,
                      gap: 6,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().textPrimary }}>
                      {fw().pendingApproval?.toolName ?? ""}
                    </Text>
                    <If when={Boolean(fw().pendingApproval?.detail)}>
                      <Text style={{ fontSize: 11, color: tokens().textSecondary, numberOfLines: 2, textOverflow: "ellipsis" }}>
                        {fw().pendingApproval?.detail ?? ""}
                      </Text>
                    </If>
                    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
                      <Button
                        testID="orca-worker-deny-btn"
                        onPress={() => resolveOrcaWorkerApproval(fw().id, false)}
                        style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: tokens().borderDefault }}
                      >
                        <Text style={{ fontSize: 11, color: tokens().textSecondary }}>{tr("orca.approvalDeny")}</Text>
                      </Button>
                      <Button
                        testID="orca-worker-approve-btn"
                        onPress={() => resolveOrcaWorkerApproval(fw().id, true)}
                        style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: tokens().accentBg }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().accentFg }}>{tr("orca.approvalAllow")}</Text>
                      </Button>
                    </View>
                  </View>
                </If>

                <Scroll style={{ flex: 1, minHeight: 80 }}>
                  <View style={{ gap: 6 }}>
                    <Each of={fw().messages} key={(m) => m.id}>
                      {(m) => (
                        <View
                          style={{
                            padding: 7,
                            borderRadius: 8,
                            backgroundColor:
                              m().from === "worker" ? tokens().surfaceElevated : tokens().accentSoft,
                            gap: 2,
                          }}
                        >
                          <Text style={{ fontSize: 10, fontWeight: "700", color: tokens().textTertiary }}>
                            {m().from.toUpperCase()}
                          </Text>
                          <Text style={{ fontSize: 12, color: tokens().textPrimary }}>{m().text}</Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </Scroll>

                <View style={{ flexDirection: "row", gap: 5, alignItems: "center" }}>
                  <Button
                    testID="orca-delivery-toggle"
                    onPress={() => deliveryMode.set(deliveryMode() === "queue" ? "steer" : "queue")}
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: tokens().surfaceElevated,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().accentBg }}>
                      {deliveryMode() === "steer" ? tr("solo.queue.modeSteer") : tr("solo.queue.modeQueue")}
                    </Text>
                  </Button>
                  <View style={{ flex: 1 }}>
                    <Input
                      autoCorrect={false}
                      testID="orca-worker-msg-input"
                      value={msgDraft()}
                      placeholder={tr("orca.sendPlaceholder")}
                      onChange={({ value }) => msgDraft.set(value)}
                      onSubmit={handleSendMessage}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: tokens().chatInputBorder,
                        backgroundColor: tokens().chatInputBg,
                        fontSize: 12,
                        color: tokens().textPrimary,
                      }}
                    />
                  </View>
                  <Button
                    testID="orca-worker-send-btn"
                    onPress={handleSendMessage}
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: tokens().accentBg,
                    }}
                  >
                    <Icon name="send" size={11} color={tokens().accentFg} />
                  </Button>
                </View>
              </View>
            )}
          </If>
        </View>
      </If>

      <OrcaEditWorkerModal
        worker={() => editingWorker()}
        onClose={() => editingWorker.set(null)}
      />
    </View>
  );
}
