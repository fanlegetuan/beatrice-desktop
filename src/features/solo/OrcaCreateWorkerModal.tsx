/**
 * [INPUT]:  `orcaCreateModalRequest`, `orcaWorkerCreationPrefs`, `capabilitiesByEngine`, `workspaces`,
 *           and `createOrcaWorkerWithRuntime` / `sendToOrcaWorkerWithRuntime` / `updateOrcaWorkerIdentity`.
 * [OUTPUT]: Centered 500px `OrcaCreateWorkerModal` (role chips + custom role validation + Claude/Codex +
 *           model/effort + permissionMode with bypass confirm + workspace dir + worktree on AWB only +
 *           optional initialTask) and `OrcaEditWorkerModal` (`role` & `label` editor) (`B12`).
 * [POS]:    Solo Orca manual collaboration modals (`src/features/solo/OrcaCreateWorkerModal.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { ModelCatalogNotice } from "../../components/new-chat/ModelCatalogNotice";
import { requestConfirm, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { isWorktreeSupportedForWorkdir } from "../../protocol/capabilityGates";
import {
  activeWorkspace,
  capabilitiesByEngine,
  connectionMode,
  credentials,
  ensureRightSidebarVisible,
  refreshCurrentCredentials,
  workspaces,
} from "../../state/appStore";
import {
  closeOrcaCreateModal,
  createOrcaWorkerWithRuntime,
  ORCA_PREDEFINED_ROLES,
  orcaCreateModalRequest,
  orcaWorkerCreationPrefs,
  saveOrcaWorkerCreationPrefs,
  startOrcaTeam,
  updateOrcaWorkerIdentity,
  validateOrcaCustomRole,
  validateOrcaWorktreeName,
  workersForLead,
  type OrcaCreateModalRequest,
  type OrcaWorker,
  type OrcaWorkerPermissionMode,
} from "../../state/orcaStore";
import { sendToOrcaWorkerWithRuntime } from "../../state/orcaTurns";
import { orcaRuntime } from "../../state/app/soloLaunchSettings";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine } from "../../transport/types";
import { TeamDialogShell } from "../team/TeamDialogShell";

const EFFORT_OPTIONS = ["low", "medium", "high"] as const;

export function OrcaCreateWorkerModalHost() {
  return (
    <If when={orcaCreateModalRequest()}>
      {(req) => <OrcaCreateWorkerModalInner req={req()} />}
    </If>
  );
}

function OrcaCreateWorkerModalInner(props: { req: OrcaCreateModalRequest }) {
  const tokens = () => activeTheme().tokens;
  const prefs = orcaWorkerCreationPrefs();
  const leadWs = activeWorkspace();

  const selectedPredefinedRole = signal<string>("developer");
  const customRoleDraft = signal("");
  const customRoleError = signal<string | null>(null);
  const labelDraft = signal("");
  const engineDraft = signal<AgentEngine>(prefs.lastAgent || "claude-code");
  const modelDraft = signal<string>(
    prefs.modelByAgent[prefs.lastAgent || "claude-code"] ||
      (capabilitiesByEngine()[prefs.lastAgent || "claude-code"]?.defaultModel ?? ""),
  );
  const effortDraft = signal<string>(
    prefs.effortByAgent[prefs.lastAgent || "claude-code"] || "medium",
  );
  const permDraft = signal<OrcaWorkerPermissionMode>(prefs.workerPermissionMode || "bypassPermissions");
  const selectedWsId = signal<string>(leadWs?.id ?? "");
  const worktreeEnabled = signal(false);
  const worktreeNameDraft = signal("");
  const worktreeBranchDraft = signal("");
  const worktreeNameError = signal<string | null>(null);
  const initialTaskDraft = signal("");
  const submitting = signal(false);

  const chosenWorkspace = () =>
    workspaces().find((w) => w.id === selectedWsId()) ?? leadWs ?? null;
  const targetRootUri = () => chosenWorkspace()?.rootUri ?? "awb://default";
  const isSshRemote = () => targetRootUri().startsWith("ssh://") || chosenWorkspace()?.kind === "ssh";
  const canUseWorktree = () =>
    props.req.showWorkdir && !isSshRemote() && isWorktreeSupportedForWorkdir(targetRootUri()).supported;

  const availableModels = () => capabilitiesByEngine()[engineDraft()]?.availableModels ?? [];
  // Once the models are here: the one from last time may be gone.
  effect(() => {
    const models = availableModels();
    if (models.length === 0 || models.some((m) => m.id === modelDraft())) return;
    const first = capabilitiesByEngine()[engineDraft()]?.defaultModel || models[0]!.id;
    untracked(() => modelDraft.set(first));
  });

  function handleSelectEngine(next: AgentEngine): void {
    engineDraft.set(next);
    const savedModel = orcaWorkerCreationPrefs().modelByAgent[next];
    const models = capabilitiesByEngine()[next]?.availableModels ?? [];
    if (savedModel && (models.length === 0 || models.some((m) => m.id === savedModel))) {
      modelDraft.set(savedModel);
    } else {
      modelDraft.set(capabilitiesByEngine()[next]?.defaultModel ?? "");
    }
    const savedEff = orcaWorkerCreationPrefs().effortByAgent[next];
    if (savedEff) effortDraft.set(savedEff);
  }

  async function handleSelectPerm(next: OrcaWorkerPermissionMode): Promise<void> {
    if (next === permDraft()) return;
    if (next === "bypassPermissions") {
      const ok = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("orca.modal.permBypassConfirmTitle"),
        description: tr("orca.modal.permBypassConfirmDesc"),
        destructive: true,
      });
      if (!ok) return;
    }
    permDraft.set(next);
  }

  async function handleSubmit(): Promise<void> {
    if (submitting() || !modelDraft().trim()) return;
    let resolvedRole = selectedPredefinedRole();
    const rawCustom = customRoleDraft().trim();
    if (rawCustom) {
      const check = validateOrcaCustomRole(rawCustom);
      if (!check.ok) {
        customRoleError.set(
          check.reason === "predefined"
            ? tr("orca.modal.customRoleConflict")
            : tr("orca.modal.customRolePlaceholder"),
        );
        return;
      }
      resolvedRole = check.value;
    }
    if (canUseWorktree() && worktreeEnabled() && !validateOrcaWorktreeName(worktreeNameDraft())) {
      worktreeNameError.set(tr("orca.modal.worktreeNameInvalid"));
      return;
    }

    submitting.set(true);
    try {
      const leadId = props.req.leadSessionId;
      const startRes = startOrcaTeam(leadId);
      if (!startRes.ok) {
        showToast({ title: startRes.error, tone: "error" });
        return;
      }
      const ws = chosenWorkspace();
      const rootUri = targetRootUri();
      const eng = engineDraft();
      const mdl = modelDraft().trim();
      const eff = effortDraft();
      const perm = permDraft();
      const existingCount = workersForLead(leadId).length;
      const label = labelDraft().trim() || `${resolvedRole}-${existingCount + 1}`;
      const worktree =
        canUseWorktree() && worktreeEnabled()
          ? { name: worktreeNameDraft().trim(), sourceBranch: worktreeBranchDraft().trim() }
          : undefined;

      const res = await createOrcaWorkerWithRuntime(
        leadId,
        {
          label,
          role: resolvedRole,
          engine: eng,
          model: mdl,
          effort: eff,
          permissionMode: perm,
          workingDir: rootUri,
          worktree,
        },
        {
          mode: connectionMode(),
          creds: credentials(),
          workspaceRootUri: rootUri,
          refreshToken: refreshCurrentCredentials,
        },
      );
      if (!res.ok) {
        showToast({ title: res.error, tone: "error" });
        return;
      }
      saveOrcaWorkerCreationPrefs({
        lastAgent: eng,
        modelByAgent: { [eng]: mdl },
        effortByAgent: { [eng]: eff },
        workerPermissionMode: perm,
      });
      ensureRightSidebarVisible("orca");
      if (res.softWarning) {
        showToast({ title: res.softWarning, tone: "info" });
      }
      const task = initialTaskDraft().trim();
      if (task) {
        void sendToOrcaWorkerWithRuntime(res.worker.id, task, "queue", orcaRuntime(eng, { id: ws?.id ?? "ws-1", rootUri }));
      }
      showToast({ title: `${tr("orca.created")}: ${res.worker.label}`, tone: "success" });
      closeOrcaCreateModal();
    } finally {
      submitting.set(false);
    }
  }

  const inputStyle = () => ({
    height: 32,
    paddingHorizontal: SPACE["2.5"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
    fontSize: FONT.xs,
    color: themeColor("text-primary", tokens().textPrimary),
  });

  return (
    <TeamDialogShell
      testID="orca-create-worker-modal"
      escapeId="orca-create-worker-modal"
      onClose={closeOrcaCreateModal}
      canDismiss={() => !submitting()}
      onSubmitShortcut={() => void handleSubmit()}
      cardStyle={() => ({
        width: 500,
        maxWidth: "94%",
        maxHeight: "88%",
        padding: SPACE["5"],
        borderRadius: RADIUS.xl,
        gap: SPACE["3"],
      })}
    >
      <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
        {props.req.mode === "enable" ? tr("orca.modal.enableTitle") : tr("orca.modal.addTitle")}
      </Text>

      <Scroll style={{ maxHeight: 460 }} contentStyle={{ gap: SPACE["3"] }}>
        {/* 1. Role chips + optional custom role + optional label */}
        <View style={{ gap: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("orca.modal.roleLabel")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
            {ORCA_PREDEFINED_ROLES.map((role) => {
              const active = () => !customRoleDraft().trim() && selectedPredefinedRole() === role;
              return (
                <Button
                  testID={`orca-modal-role-${role}`}
                  onPress={() => {
                    selectedPredefinedRole.set(role);
                    customRoleDraft.set("");
                    customRoleError.set(null);
                  }}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["2.5"],
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: active()
                      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                      : themeColor("border-default", tokens().borderDefault),
                    backgroundColor: active()
                      ? themeColor("surface-chip", tokens().accentSoft)
                      : themeColor("surface-elevated", tokens().surfaceElevated),
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {role}
                  </Text>
                </Button>
              );
            })}
          </View>
          <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
            <View style={{ flex: 1 }}>
              <Input
                autoCorrect={false}
                testID="orca-modal-custom-role-input"
                value={customRoleDraft()}
                placeholder={tr("orca.modal.customRolePlaceholder")}
                onChange={({ value }) => {
                  customRoleDraft.set(value.slice(0, 32));
                  customRoleError.set(null);
                }}
                style={inputStyle()}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Input
                autoCorrect={false}
                testID="orca-modal-label-input"
                value={labelDraft()}
                placeholder={tr("orca.modal.labelLabel")}
                onChange={({ value }) => labelDraft.set(value.slice(0, 32))}
                style={inputStyle()}
              />
            </View>
          </View>
          <If when={Boolean(customRoleError())}>
            <Text testID="orca-modal-role-error" style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
              {customRoleError() ?? ""}
            </Text>
          </If>
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("orca.modal.roleHint")}
          </Text>
        </View>

        {/* 2. Agent Engine (`claude-code` | `codex`) */}
        <View style={{ gap: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("orca.modal.agentLabel")}
          </Text>
          <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
            {(["claude-code", "codex"] as const).map((eng) => {
              const active = () => engineDraft() === eng;
              return (
                <Button
                  testID={`orca-modal-engine-${eng}`}
                  onPress={() => handleSelectEngine(eng)}
                  style={{
                    flex: 1,
                    height: 32,
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: active()
                      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                      : themeColor("border-default", tokens().borderDefault),
                    backgroundColor: active()
                      ? themeColor("surface-chip", tokens().accentSoft)
                      : themeColor("surface-elevated", tokens().surfaceElevated),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, fontWeight: active() ? WEIGHT.semibold : WEIGHT.normal, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {eng === "codex" ? "Codex" : "Claude Code"}
                  </Text>
                </Button>
              );
            })}
          </View>
        </View>

        {/* 3. Model + Effort */}
        <View style={{ gap: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("orca.modal.modelLabel")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
            <If when={availableModels().length === 0}>
              <ModelCatalogNotice engine={engineDraft()} />
            </If>
            <Each of={availableModels()} key={(m) => m.id}>
              {(m) => {
                const active = () => modelDraft() === m().id;
                return (
                  <Button
                    testID={`orca-modal-model-${m().id}`}
                    onPress={() => modelDraft.set(m().id)}
                    style={{
                      height: 28,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      borderWidth: 1,
                      borderColor: active()
                        ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                        : themeColor("border-default", tokens().borderDefault),
                      backgroundColor: active()
                        ? themeColor("surface-chip", tokens().accentSoft)
                        : themeColor("surface-elevated", tokens().surfaceElevated),
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {m().label || m().id}
                    </Text>
                  </Button>
                );
              }}
            </Each>
          </View>
          <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
            {EFFORT_OPTIONS.map((eff) => {
              const active = () => effortDraft() === eff;
              return (
                <Button
                  testID={`orca-modal-effort-${eff}`}
                  onPress={() => effortDraft.set(eff)}
                  style={{
                    height: 24,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: active()
                      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                      : themeColor("border-default", tokens().borderDefault),
                    backgroundColor: active()
                      ? themeColor("surface-chip", tokens().accentSoft)
                      : "transparent",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {eff}
                  </Text>
                </Button>
              );
            })}
          </View>
        </View>

        {/* 4. Worker Permission Mode (`auto` | `bypassPermissions`) */}
        <View style={{ gap: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("orca.modal.permLabel")}
          </Text>
          <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
            {(
              [
                { id: "auto", label: tr("orca.modal.permAuto") },
                { id: "bypassPermissions", label: tr("orca.modal.permBypass") },
              ] as const
            ).map((opt) => {
              const active = () => permDraft() === opt.id;
              return (
                <Button
                  testID={`orca-modal-perm-${opt.id}`}
                  onPress={() => void handleSelectPerm(opt.id)}
                  style={{
                    flex: 1,
                    height: 30,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: active()
                      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                      : themeColor("border-default", tokens().borderDefault),
                    backgroundColor: active()
                      ? themeColor("surface-chip", tokens().accentSoft)
                      : themeColor("surface-elevated", tokens().surfaceElevated),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {opt.label}
                  </Text>
                </Button>
              );
            })}
          </View>
        </View>

        {/* 5. Optional Working Dir & AWB-Only Worktree (only in `add` mode) */}
        <If when={props.req.showWorkdir && workspaces().length > 0}>
          <View style={{ gap: SPACE["1.5"] }}>
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("orca.modal.workdirLabel")}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
              <Each of={workspaces().slice(0, 6)} key={(w) => w.id}>
                {(w) => {
                  const active = () => selectedWsId() === w().id;
                  return (
                    <Button
                      testID={`orca-modal-ws-${w().id}`}
                      onPress={() => {
                        selectedWsId.set(w().id);
                        if (w().kind === "ssh" || w().rootUri.startsWith("ssh://")) {
                          worktreeEnabled.set(false);
                        }
                      }}
                      style={{
                        height: 26,
                        paddingHorizontal: SPACE["2.5"],
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: active()
                          ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                          : themeColor("border-default", tokens().borderDefault),
                        backgroundColor: active()
                          ? themeColor("surface-chip", tokens().accentSoft)
                          : "transparent",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {w().name}
                      </Text>
                    </Button>
                  );
                }}
              </Each>
            </View>
          </View>
        </If>

        <If when={canUseWorktree()}>
          <View testID="orca-modal-worktree-section" style={{ gap: SPACE["1.5"] }}>
            <Button
              testID="orca-modal-worktree-toggle"
              onPress={() => {
                worktreeEnabled.set(!worktreeEnabled());
                worktreeNameError.set(null);
              }}
              style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], alignSelf: "flex-start" }}
            >
              <Icon
                name={worktreeEnabled() ? "check-square" : "square"}
                size={14}
                color={
                  worktreeEnabled()
                    ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                    : themeColor("text-tertiary", tokens().textTertiary)
                }
              />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("orca.modal.worktreeEnable")}
              </Text>
            </Button>
            <If when={worktreeEnabled()}>
              <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                <View style={{ flex: 1 }}>
                  <Input
                    autoCorrect={false}
                    testID="orca-modal-worktree-name"
                    value={worktreeNameDraft()}
                    placeholder={tr("orca.modal.worktreeName")}
                    onChange={({ value }) => {
                      worktreeNameDraft.set(value);
                      worktreeNameError.set(null);
                    }}
                    style={inputStyle()}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Input
                    autoCorrect={false}
                    testID="orca-modal-worktree-branch"
                    value={worktreeBranchDraft()}
                    placeholder={tr("orca.modal.worktreeBranch")}
                    onChange={({ value }) => worktreeBranchDraft.set(value)}
                    style={inputStyle()}
                  />
                </View>
              </View>
              <If when={Boolean(worktreeNameError())}>
                <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
                  {worktreeNameError() ?? ""}
                </Text>
              </If>
            </If>
          </View>
        </If>

        {/* 6. Optional Initial Task */}
        <View style={{ gap: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("orca.modal.initialTask")}
          </Text>
          <Input
            autoCorrect={false}
            testID="orca-modal-initial-task"
            multiline
            value={initialTaskDraft()}
            placeholder={tr("orca.modal.initialTaskPlaceholder")}
            onChange={({ value }) => initialTaskDraft.set(value)}
            style={{
              ...inputStyle(),
              height: undefined,
              minHeight: 56,
              paddingVertical: SPACE["2"],
            }}
          />
        </View>
      </Scroll>

      {/* Footer */}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"], paddingTop: SPACE["1"] }}>
        <Button
          testID="orca-modal-cancel"
          disabled={submitting()}
          onPress={closeOrcaCreateModal}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 32,
            paddingHorizontal: SPACE["3.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("dialog.cancel")}
          </Text>
        </Button>
        <Button
          testID="orca-modal-submit"
          disabled={submitting() || !modelDraft().trim()}
          onPress={() => void handleSubmit()}
          style={{
            height: 32,
            paddingHorizontal: SPACE["4"],
            borderRadius: RADIUS.md,
            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            opacity: submitting() || !modelDraft().trim() ? 0.6 : 1,
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
            {props.req.mode === "enable" ? tr("orca.modal.enableSubmit") : tr("orca.modal.addSubmit")}
          </Text>
        </Button>
      </View>
    </TeamDialogShell>
  );
}

export function OrcaEditWorkerModal(props: {
  worker: () => OrcaWorker | null;
  onClose: () => void;
}) {
  return (
    <If when={props.worker()}>
      {(w) => <OrcaEditWorkerModalInner worker={w()} onClose={props.onClose} />}
    </If>
  );
}

function OrcaEditWorkerModalInner(props: { worker: OrcaWorker; onClose: () => void }) {
  const tokens = () => activeTheme().tokens;
  const roleDraft = signal(props.worker.role);
  const labelDraft = signal(props.worker.label);

  const submit = () => {
    updateOrcaWorkerIdentity(props.worker.id, {
      role: roleDraft(),
      label: labelDraft(),
    });
    props.onClose();
  };

  return (
    <TeamDialogShell
      testID="orca-edit-worker-modal"
      escapeId="orca-edit-worker-modal"
      onClose={props.onClose}
      onSubmitShortcut={submit}
      cardStyle={() => ({
        width: 380,
        maxWidth: "92%",
        padding: SPACE["4"],
        borderRadius: RADIUS.xl,
        gap: SPACE["3"],
      })}
    >
      <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
        {tr("orca.edit.title")}
      </Text>
      <View style={{ gap: SPACE["2"] }}>
        <Input
          autoCorrect={false}
          testID="orca-edit-role-input"
          value={roleDraft()}
          placeholder={tr("orca.modal.roleLabel")}
          onChange={({ value }) => roleDraft.set(value.slice(0, 32))}
          style={{
            height: 32,
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            fontSize: FONT.xs,
            color: themeColor("text-primary", tokens().textPrimary),
          }}
        />
        <Input
          autoCorrect={false}
          testID="orca-edit-label-input"
          value={labelDraft()}
          placeholder={tr("orca.modal.labelLabel")}
          onChange={({ value }) => labelDraft.set(value.slice(0, 32))}
          onSubmit={submit}
          style={{
            height: 32,
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            fontSize: FONT.xs,
            color: themeColor("text-primary", tokens().textPrimary),
          }}
        />
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
        <Button
          testID="orca-edit-cancel"
          onPress={props.onClose}
          style={{
            height: 30,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("dialog.cancel")}
          </Text>
        </Button>
        <Button
          testID="orca-edit-save"
          onPress={submit}
          style={{
            height: 30,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.md,
            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
            {tr("common.save")}
          </Text>
        </Button>
      </View>
    </TeamDialogShell>
  );
}
