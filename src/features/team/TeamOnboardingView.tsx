/**
 * INPUT:  Company templates (`teamTemplates`), Server model catalog (`capabilitiesByEngine`),
 *         and Team space creation / template install / Amadeus enable transport actions.
 * OUTPUT: Full-page `新建团队空间` onboarding wizard (`#51–#52`) aligned 1:1 with Electron:
 *         `TeamOnboarding.tsx`, `SpaceFields.tsx`, and `EmployeeForm.tsx` (`EngineModelFields`):
 *           1) `团队模板` 2-col Field card with pill `StartPicker` dropdown + checkable template items
 *           2) `名称` section heading + white card with pill input & collapsible `team/` slug + prefix
 *           3) `团队助手` section heading + divided white card (Amadeus Kurisu avatar + Switch,
 *              pill `SegmentedControl` for Engine, upward `ModelSelector` field dropdown, and
 *              model-driven dynamic 5/6-step pill `SegmentedControl` for Effort)
 *           4) Bottom summary (`未命名团队空间 · 1 名数字员工`) + pill `取消` / `创建` buttons.
 * POS:    Full-screen Team Space creation overlay (`src/features/team/`).
 */
import "../../utils/pinyinPreload";
import { effect, linkedSignal, platform, Scroll, signal, Text, untracked, View, type Signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { WindowControls } from "../../components/layout/WindowControls";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { showToast } from "../../components/ui";
import { isChinese, tr, trVars } from "../../i18n";
import {
  activeTeamNav,
  appMode,
  capabilitiesByEngine,
  connectionMode,
  createNewTeamSpace,
  credentials,
  refreshCurrentCredentials,
  switchActiveSpace,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { deriveSpaceSlug, normalizeSpacePrefix } from "../../state/teamSpaceSettingsStore";
import { selectOrStartEmployeeChat, spaceEmployees } from "../../state/teamStore";
import {
  installTemplateAction,
  loadTeamTemplatesAction,
  teamTemplates,
} from "../../state/teamTemplatesStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { completeTeamOnboarding } from "../../transport/teamP1Client";
import { ensureBeatriceEmployee, fetchTemplateDetailById } from "../../transport/teamP2Client";
import type { TeamEmployeeDetail, TeamSpaceItem } from "../../transport/types";
import {
  TeamOnboardingAssistantCard,
  TeamOnboardingNameCard,
  TeamOnboardingStartCard,
} from "./TeamOnboardingCards";
import {
  buildOnboardingSummaryParts,
  buildTemplateInstallItems,
  canSubmitTeamOnboarding,
  closeTeamOnboarding,
  computeOnboardingEmployeeCount,
  extractTemplateContentItems,
  registerTeamOnboardingEscapeHandler,
  teamMeOnboardedAt,
  teamOnboardingBackMode,
  type OnboardingTemplateContentItem,
} from "./teamOnboardingModel";
import { matchesText } from "../../utils/pinyin";
import { messageOf } from "../../utils/errors";

const DEFAULT_CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const DEFAULT_CODEX_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;

export function TeamOnboardingView() {
  const tokens = () => activeTheme().tokens;
  const isMac = () => platform.os === "macos";

  const templateId = signal("");
  const startPickerOpen = signal(false);
  const templateSearch = signal("");
  const spaceName = signal("");
  const spaceSlug = signal("");
  const spacePrefix = signal("");
  const showAdvanced = signal(false);

  const amadeusOn = signal(true);
  const runtimeEngine = signal<"claude" | "codex">("claude");

  const createdSpace = signal<TeamSpaceItem | null>(null);
  const templateInstalled = signal(false);
  const busy = signal(false);
  const failureMsg = signal("");
  const templateItemsById = signal<Record<string, OnboardingTemplateContentItem[]>>({});
  let leaving = false;

  const selectedItemKeys = linkedSignal<string[]>(() => {
    const tid = templateId();
    if (!tid) return [];
    const existing = templateItemsById()[tid];
    return existing ? existing.map((i) => i.key) : [];
  });

  const availableModels = () => {
    const capKey = runtimeEngine() === "codex" ? "codex" : "claude-code";
    return capabilitiesByEngine()[capKey]?.availableModels ?? [];
  };

  let modelInit = false;
  const runtimeModel: Signal<string> = linkedSignal<string>(() => {
    const engine = runtimeEngine();
    const capKey = engine === "codex" ? "codex" : "claude-code";
    const cap = capabilitiesByEngine()[capKey];
    const list = cap?.availableModels ?? [];
    const def = cap?.defaultModel || list[0]?.id || "";
    if (!modelInit) {
      modelInit = true;
      return def;
    }
    const cur = untracked(runtimeModel);
    if (!cur || (list.length > 0 && !list.some((m) => m.id === cur))) return def;
    return cur;
  });

  const selectedModelCap = () => availableModels().find((m) => m.id === runtimeModel()) ?? null;

  const activeEfforts = (): string[] => {
    const capEfforts = selectedModelCap()?.effortLevels;
    if (capEfforts && capEfforts.length > 0) return [...capEfforts];
    return runtimeEngine() === "codex" ? [...DEFAULT_CODEX_EFFORTS] : [...DEFAULT_CLAUDE_EFFORTS];
  };

  let effortInit = false;
  const runtimeEffort: Signal<string> = linkedSignal<string>(() => {
    const engine = runtimeEngine();
    const modelId = runtimeModel();
    const capKey = engine === "codex" ? "codex" : "claude-code";
    const list = capabilitiesByEngine()[capKey]?.availableModels ?? [];
    const modelObj = list.find((m) => m.id === modelId);
    const efforts = modelObj?.effortLevels?.length
      ? modelObj.effortLevels
      : engine === "codex"
        ? DEFAULT_CODEX_EFFORTS
        : DEFAULT_CLAUDE_EFFORTS;
    const def = modelObj?.defaultEffort ?? (engine === "codex" ? "low" : "high");
    const fallback = efforts.includes(def as never) ? def : (efforts[0] ?? "high");
    if (!effortInit) {
      effortInit = true;
      return fallback;
    }
    const cur = untracked(runtimeEffort);
    if (!cur || !efforts.includes(cur as never)) return fallback;
    return cur;
  });

  function pickEngineDefaultModel(engine: "claude" | "codex"): void {
    const capKey = engine === "codex" ? "codex" : "claude-code";
    const cap = capabilitiesByEngine()[capKey];
    const list = cap?.availableModels ?? [];
    const nextModel =
      cap?.defaultModel ||
      list[0]?.id ||
      "";
    runtimeModel.set(nextModel);
    const modelObj = list.find((m) => m.id === nextModel);
    const defaultEff =
      modelObj?.defaultEffort ??
      (engine === "codex" ? "low" : "high");
    runtimeEffort.set(defaultEff);
  }

  function handleSelectEngine(next: "claude" | "codex"): void {
    if (next === runtimeEngine()) return;
    runtimeEngine.set(next);
    pickEngineDefaultModel(next);
  }

  function handleSelectModel(nextId: string): void {
    runtimeModel.set(nextId);
    const modelObj = availableModels().find((m) => m.id === nextId);
    const efforts = modelObj?.effortLevels?.length
      ? modelObj.effortLevels
      : runtimeEngine() === "codex"
        ? DEFAULT_CODEX_EFFORTS
        : DEFAULT_CLAUDE_EFFORTS;
    const preferred =
      modelObj?.defaultEffort ??
      (efforts.includes(runtimeEffort() as never) ? runtimeEffort() : efforts[0] ?? "high");
    runtimeEffort.set(preferred);
  }

  effect(() => {
    const mode = connectionMode();
    const creds = credentials();
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      void loadTeamTemplatesAction(mode, creds, refreshCurrentCredentials).catch((err) =>
        reportSilentError("onboarding.loadTemplates", err),
      );
    });
    return () => {
      alive = false;
    };
  });

  effect(() => {
    const tid = templateId();
    if (!tid) return;
    if (templateItemsById()[tid]) return;
    const creds = credentials();
    if (connectionMode() === "real" && creds) {
      let alive = true;
      void fetchTemplateDetailById(creds, tid, refreshCurrentCredentials)
        .then((detail) => {
          if (!alive) return;
          const content =
            detail && typeof detail.content === "object" && detail.content !== null
              ? (detail.content as Record<string, unknown>)
              : undefined;
          const items = extractTemplateContentItems(content);
          templateItemsById.update((m) => ({ ...m, [tid]: items }));
          if (templateId() === tid) selectedItemKeys.set(items.map((i) => i.key));
        })
        .catch((err) => reportSilentError("onboarding.fetchTemplateDetail", err));
      return () => {
        alive = false;
      };
    }
    const demoItems: OnboardingTemplateContentItem[] = [
      { kind: "employee", key: "e1", name: "QA 回归巡检员" },
      { kind: "skill", key: "s1", name: "release-gate-checklist" },
    ];
    templateItemsById.update((m) => ({ ...m, [tid]: demoItems }));
    selectedItemKeys.set(demoItems.map((i) => i.key));
  });

  effect(() => {
    registerTeamOnboardingEscapeHandler(() => {
      if (busy()) return;
      void leaveWizard(createdSpace());
    });
    return () => registerTeamOnboardingEscapeHandler(null);
  });

  const filteredTemplates = () => {
    const q = templateSearch().trim().toLowerCase();
    const list = teamTemplates();
    if (!q) return list;
    return list.filter(
      (t) => matchesText(t.name, q) || t.description.toLowerCase().includes(q),
    );
  };

  const selectedTemplate = () => teamTemplates().find((t) => t.id === templateId()) ?? null;
  const previewItems = () => (templateId() ? (templateItemsById()[templateId()] ?? []) : []);
  const selectedKeySet = () => new Set(selectedItemKeys());
  const templateDetailReady = () => !templateId() || templateItemsById()[templateId()] !== undefined;
  const templateEmpCount = () => {
    const items = previewItems();
    if (items.length > 0) {
      const picked = selectedKeySet();
      return items.filter((it) => it.kind === "employee" && picked.has(it.key)).length;
    }
    return selectedTemplate()?.employees_count ?? 0;
  };

  const locked = () => busy() || createdSpace() !== null;
  const needsInstall = () => Boolean(templateId()) && !templateInstalled() && selectedItemKeys().length > 0;
  const needsRuntime = () => (needsInstall() && templateEmpCount() > 0) || amadeusOn();

  const effectiveSlug = () =>
    spaceSlug().trim() ? deriveSpaceSlug(spaceSlug()) : deriveSpaceSlug(spaceName() || "new-space");
  const effectivePrefix = () =>
    spacePrefix().trim()
      ? normalizeSpacePrefix(spacePrefix(), effectiveSlug())
      : normalizeSpacePrefix("", effectiveSlug());

  const canSubmit = () =>
    canSubmitTeamOnboarding({
      busy: busy(),
      hasCreatedSpace: createdSpace() !== null,
      draftNameValid: spaceName().trim().length > 0,
      needsRuntime: needsRuntime(),
      model: runtimeModel(),
      templateSelected: Boolean(templateId()),
      templateReady: Boolean(selectedTemplate()) && templateDetailReady(),
    });

  const summaryText = () => {
    const empCount = computeOnboardingEmployeeCount(amadeusOn(), templateEmpCount());
    const tpl = selectedTemplate();
    return buildOnboardingSummaryParts({
      spaceName: spaceName().trim() || createdSpace()?.name || "",
      unnamedLabel: tr("team.onboarding.unnamed"),
      employeeCount: empCount,
      employeesLabel: trVars("team.onboarding.summaryEmployees", { count: empCount }),
      noEmployeesLabel: tr("team.onboarding.summaryNoEmployees"),
      templateLabel:
        tpl && selectedItemKeys().length > 0
          ? trVars("team.onboarding.summaryTemplate", { name: tpl.name })
          : null,
    }).join(" · ");
  };

  function toggleTemplateItemKey(key: string): void {
    const cur = selectedItemKeys();
    if (cur.includes(key)) {
      selectedItemKeys.set(cur.filter((k) => k !== key));
    } else {
      selectedItemKeys.set([...cur, key]);
    }
  }

  async function markOnboardingComplete(): Promise<void> {
    const nowIso = new Date().toISOString();
    teamMeOnboardedAt.set(nowIso);
    const creds = credentials();
    if (connectionMode() === "real" && creds) {
      await completeTeamOnboarding(creds, refreshCurrentCredentials).catch((err) =>
        reportSilentError("onboarding.complete", err),
      );
    }
  }

  async function leaveWizard(
    targetSpace?: TeamSpaceItem | null,
    landOnChatEmployee?: TeamEmployeeDetail | null,
  ): Promise<void> {
    if (leaving) return;
    leaving = true;
    try {
      await markOnboardingComplete();
      closeTeamOnboarding();
      if (targetSpace) {
        appMode.set("team");
        await switchActiveSpace(targetSpace.id);
        if (landOnChatEmployee) {
          const resolved =
            spaceEmployees().find((emp) => emp.id === landOnChatEmployee.id) ?? landOnChatEmployee;
          await selectOrStartEmployeeChat({
            mode: connectionMode(),
            creds: credentials(),
            spaceId: targetSpace.id,
            employee: resolved,
            refreshToken: refreshCurrentCredentials,
          }).catch((err) => reportSilentError("onboarding.openAmadeusChat", err));
          activeTeamNav.set("chat");
        } else {
          activeTeamNav.set("issues");
        }
        return;
      }
      appMode.set(teamOnboardingBackMode());
    } finally {
      leaving = false;
    }
  }

  async function handleSubmit(): Promise<void> {
    if (!canSubmit()) return;
    busy.set(true);
    failureMsg.set("");
    try {
      let target = createdSpace();
      if (!target) {
        try {
          const res = await createNewTeamSpace({
            name: spaceName().trim(),
            slug: effectiveSlug(),
            issue_prefix: effectivePrefix(),
          });
          if (!res.ok) {
            failureMsg.set(res.error);
            return;
          }
          target = res.space;
          createdSpace.set(target);
        } catch (err) {
          failureMsg.set(messageOf(err));
          return;
        }
      }

      const tpl = selectedTemplate();
      if (needsInstall() && tpl) {
        try {
          const installItemsPayload = buildTemplateInstallItems(
            previewItems(),
            {
              engine: runtimeEngine(),
              model: runtimeModel().trim(),
              effort: runtimeEffort(),
            },
            selectedKeySet(),
          );
          await installTemplateAction({
            mode: connectionMode(),
            creds: credentials(),
            template: tpl,
            spaceId: target.id,
            refreshToken: refreshCurrentCredentials,
            items: installItemsPayload,
          });
          templateInstalled.set(true);
        } catch (err) {
          const reason = messageOf(err);
          failureMsg.set(trVars("team.onboarding.installFailed", { name: target.name, reason }));
          return;
        }
      }

      let amadeusEmployee: TeamEmployeeDetail | null = null;
      if (amadeusOn()) {
        try {
          const creds = credentials();
          const fallbackEngine = runtimeEngine() === "codex" ? "codex" : "claude-code";
          if (connectionMode() === "real" && creds) {
            const bea = await ensureBeatriceEmployee(
              creds,
              target.id,
              {
                engine: runtimeEngine(),
                language: isChinese() ? "zh" : "en",
                model: runtimeModel().trim(),
                effort: runtimeEffort(),
              },
              refreshCurrentCredentials,
            );
            if (typeof bea.id === "string" && bea.id.trim()) {
              const displayName =
                typeof bea.display_name === "string" && bea.display_name.trim()
                  ? bea.display_name
                  : typeof bea.name === "string" && bea.name.trim()
                    ? bea.name
                    : "Amadeus";
              amadeusEmployee = {
                id: bea.id,
                name: typeof bea.name === "string" && bea.name.trim() ? bea.name : displayName,
                display_name: displayName,
                engine: fallbackEngine,
                model: typeof bea.model === "string" ? bea.model : runtimeModel().trim(),
                role: typeof bea.role === "string" ? bea.role : "assistant",
                status: "online",
                can_invoke: true,
              };
            }
          } else {
            amadeusEmployee = {
              id: "emp-amadeus",
              name: "amadeus",
              display_name: "Amadeus",
              engine: fallbackEngine,
              model: runtimeModel().trim(),
              role: "assistant",
              status: "online",
              can_invoke: true,
            };
          }
        } catch (err) {
          const reason = messageOf(err);
          failureMsg.set(trVars("team.onboarding.amadeusFailed", { name: target.name, reason }));
          return;
        }
      }

      showToast({ title: tr("team.spaceCreated"), description: target.name, tone: "success" });
      await leaveWizard(target, amadeusEmployee);
    } finally {
      busy.set(false);
    }
  }

  return (
    <View
      testID="team-onboarding-view"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 60,
        backgroundColor: themeColor("settings-bg", tokens().surface),
      }}
    >
      {/* Top 46px drag area + Windows/Linux controls */}
      <View
        desktop={WINDOW_DRAG_DESKTOP}
        style={{
          height: TITLE_BAR_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          paddingRight: SPACE["2"],
        }}
      >
        <If when={!isMac()}>
          <View desktop={WINDOW_NO_DRAG_DESKTOP}>
            <WindowControls />
          </View>
        </If>
      </View>

      <Scroll
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{
          paddingHorizontal: SPACE["6"],
          paddingBottom: SPACE["12"],
          alignItems: "center",
        }}
      >
        <View style={{ width: "100%", maxWidth: 920, gap: SPACE["6"], paddingTop: SPACE["5"] }}>
          {/* Header: Back arrow + 24px Title (upstream TeamOnboarding.tsx:307-321) */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
            <Button
              testID="team-onboarding-back-btn"
              disabled={busy()}
              accessibilityLabel={tr("team.onboarding.back")}
              onPress={() => void leaveWizard(createdSpace())}
              hoverStyle={{ backgroundColor: themeColor("titlebar-button-hover", tokens().surfaceHover) }}
              style={{
                width: 28,
                height: 28,
                borderRadius: RADIUS.full,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="arrow-left" size={19} color={themeColor("settings-back-icon", tokens().textSecondary)} />
            </Button>
            <Text style={{ fontSize: FONT["2xl"], fontWeight: WEIGHT.medium, color: themeColor("settings-back-text", tokens().textPrimary) }}>
              {tr("team.onboarding.title")}
            </Text>
          </View>

          <TeamOnboardingStartCard
            templateId={templateId}
            startPickerOpen={startPickerOpen}
            templateSearch={templateSearch}
            selectedItemKeys={selectedItemKeys}
            locked={locked}
            filteredTemplates={filteredTemplates}
            selectedTemplate={selectedTemplate}
            previewItems={previewItems}
            selectedKeySet={selectedKeySet}
            onToggleTemplateItemKey={toggleTemplateItemKey}
          />

          <TeamOnboardingNameCard
            spaceName={spaceName}
            spaceSlug={spaceSlug}
            spacePrefix={spacePrefix}
            showAdvanced={showAdvanced}
            locked={locked}
            effectiveSlug={effectiveSlug}
            effectivePrefix={effectivePrefix}
          />

          <TeamOnboardingAssistantCard
            amadeusOn={amadeusOn}
            runtimeEngine={runtimeEngine}
            runtimeModel={runtimeModel}
            runtimeEffort={runtimeEffort}
            busy={busy}
            needsRuntime={needsRuntime}
            availableModelsCount={() => availableModels().length}
            activeEfforts={activeEfforts}
            onSelectEngine={handleSelectEngine}
            onSelectModel={handleSelectModel}
          />

          {/* Error banner with partial-failure hint */}
          <If when={Boolean(failureMsg())}>
            <View
              testID="team-onboarding-error-banner"
              style={{
                padding: SPACE["3.5"],
                borderRadius: RADIUS.lg,
                backgroundColor: themeColor("warning-bg-soft", tokens().surfaceElevated),
                gap: SPACE["1"],
              }}
            >
              <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                {failureMsg()}
              </Text>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.onboarding.failedHint")}
              </Text>
            </View>
          </If>

          {/* Footer: Summary + pill Cancel/Open Space + Create/Retry (#51/#52) */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], paddingTop: SPACE["1"] }}>
            <Text
              testID="team-onboarding-summary"
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: FONT.xs,
                color: themeColor("text-secondary", tokens().textSecondary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {summaryText()}
            </Text>
            <Button
              testID="team-onboarding-cancel-btn"
              disabled={busy()}
              onPress={() => void leaveWizard(createdSpace())}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 36,
                paddingHorizontal: 18,
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {createdSpace() ? tr("team.onboarding.enterSpace") : tr("common.cancel")}
              </Text>
            </Button>
            <Button
              testID="team-onboarding-submit-btn"
              disabled={!canSubmit()}
              onPress={() => void handleSubmit()}
              hoverStyle={canSubmit() ? { opacity: 0.9 } : undefined}
              style={{
                height: 36,
                paddingHorizontal: SPACE["5"],
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                alignItems: "center",
                justifyContent: "center",
                opacity: canSubmit() ? 1 : 0.48,
              }}
            >
              <Text
                style={{
                  fontSize: FONT["13"],
                  fontWeight: WEIGHT.medium,
                  color: themeColor("accent-pure-cta-fg", tokens().accentFg),
                }}
              >
                {createdSpace() ? tr("team.onboarding.retry") : tr("team.onboarding.create")}
              </Text>
            </Button>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
