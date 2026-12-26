/**
 * Team Autopilots & Wakeups Directory (`M6:team/AutopilotsPage`).
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/features/team/pages/AutopilotsPage.tsx`
 *   - `client/apps/desktop/src/renderer/features/team/autopilots/autopilotData.ts`
 *   - `client/apps/desktop/src/renderer/features/team/wakeups/WorkspaceWakeups.tsx`
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppMenuItem, AppMenuSeparator, AppPopover, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSpace,
  activeTeamNav,
  connectionMode,
  credentials,
  openIssue,
  refreshCurrentCredentials,
  toggleAutopilotInSpace,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { isAwaited, loadRealTeamDomain, spaceAutopilots, teamAutopilotsError } from "../../state/teamStore";
import {
  openAutopilotDetailAction,
  selectedAutopilotDetailId,
} from "../../state/teamWaveCStore";
import { AutopilotDetailPanel } from "./AutopilotDetailPanel";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { deleteSpaceAutopilot, patchAutopilot } from "../../transport/teamClient";
import type { TeamAutopilotItem } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import {
  AutopilotDialog,
  TEAM_AUTOPILOT_TEMPLATES,
  type TeamAutopilotTemplateDef,
} from "./AutopilotDialog";
import { AutopilotsTable } from "./AutopilotsTable";
import { ListDisplayButton, ListFilterButton, type FilterDimension } from "./ListTools";
import { TeamAvatarBadge, TeamLoadErrorBanner, TeamNoMatches } from "./TeamNavBits";
import { TeamWakeupsTab } from "./TeamWakeupsTab";
import { InstallFromTemplateButton } from "./templates/InstallDialog";
import {
  AUTOPILOT_HIDEABLE_COLS,
  AUTOPILOT_PROPERTIES,
  AUTOPILOT_SCOPES,
  AUTOPILOT_SORTS,
  AUTOPILOT_SORT_DEFAULT_DIR,
  autopilotScopeCounts,
  autopilotStatusOf,
  filterAndSortAutopilots,
  countValues,
  getAutopilotListView,
  saveAutopilotListView,
  toggleFilter,
  type AutopilotColumnKey,
  type AutopilotScope,
  type AutopilotSortField,
} from "./orgPagesModel";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { SkeletonRows } from "./LoadStates";

export function TeamAutopilotsView(props: {
  cardStyle: () => Record<string, unknown>;
  inputStyle: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const currentSpaceId = resolveActiveSpaceId;
  const isGuest = () => activeSpace()?.role === "guest";
  const canWriteAutopilot = (ap: TeamAutopilotItem) => !isGuest() && ap.can_write !== false;

  const tab = signal<"autopilots" | "wakeups">("autopilots");
  const createOpen = signal(false);
  const editingAutopilot = signal<TeamAutopilotItem | null>(null);
  const editFocus = signal<"project" | null>(null);
  const pickedTemplate = signal<TeamAutopilotTemplateDef | null>(null);
  const scopeMenuOpen = signal(false);
  const selectedIds = signal<string[]>([]);
  const batchBusy = signal(false);
  const wakeupTotal = signal<number | null>(null);
  const createdWebhookBanner = signal<{
    autopilotName: string;
    webhookUrl: string;
    webhookToken: string;
  } | null>(null);

  const view = () => getAutopilotListView(currentSpaceId());
  const counts = () => autopilotScopeCounts(spaceAutopilots());
  const rows = () => filterAndSortAutopilots(spaceAutopilots(), view());
  const scopeRows = () => spaceAutopilots().filter((a) => view().scope === "all" || autopilotStatusOf(a) === view().scope);
  const narrowed = () => Object.values(view().filters).some((values) => values.length > 0);
  const hasFilters = () => narrowed() || view().scope !== "all";
  const dimensions = (): FilterDimension[] => {
    const options = (key: keyof typeof AUTOPILOT_PROPERTIES, look: (value: string) => { label: string; icon?: () => JSX.Element }) =>
      [...countValues(scopeRows(), AUTOPILOT_PROPERTIES[key])].map(([value, count]) => ({ value, count, ...look(value) }));
    return [
      {
        key: "assignee",
        label: tr("teamAutopilots.table.assignee"),
        options: options("assignee", (value) => {
          const found = scopeRows().find((a) => AUTOPILOT_PROPERTIES.assignee(a) === value);
          const name = found?.employee_name ?? value;
          return { label: name, icon: () => <TeamAvatarBadge size={18} kind={found?.assignee_type === "squad" ? "squad" : "employee"} id={found?.assignee_id} name={name} /> };
        }),
      },
      {
        key: "creator",
        label: tr("teamAutopilots.table.creator"),
        options: options("creator", (id) => {
          const name = scopeRows().find((a) => a.creator_id === id)?.creator_name || id;
          return { label: name, icon: () => <TeamAvatarBadge size={18} kind="member" id={id} name={name} /> };
        }),
      },
      { key: "mode", label: tr("teamAutopilots.table.mode"), options: options("mode", (value) => ({ label: tr(`teamAutopilots.mode.${value}`) })) },
      { key: "trigger", label: tr("teamAutopilots.table.trigger"), options: options("trigger", (value) => ({ label: tr(`teamAutopilots.triggerKind.${value}`) })) },
    ].filter((dimension) => dimension.options.length > 0);
  };
  const activeAutopilot = () =>
    spaceAutopilots().find((a) => a.id === selectedAutopilotDetailId()) ?? null;

  const pickedRows = () => {
    const set = new Set(selectedIds());
    return rows().filter((a) => set.has(a.id));
  };
  const writablePicked = () => pickedRows().filter((a) => a.can_write !== false);

  function updateView(patch: Partial<ReturnType<typeof view>>): void {
    void saveAutopilotListView(currentSpaceId(), { ...view(), ...patch });
  }

  function toggleSort(field: AutopilotSortField): void {
    const cur = view();
    const nextDir = cur.sort === field ? (cur.dir === "asc" ? "desc" : "asc") : AUTOPILOT_SORT_DEFAULT_DIR[field];
    updateView({ sort: field, dir: nextDir });
  }

  function toggleColumn(col: AutopilotColumnKey): void {
    const cur = view().hidden;
    const next = cur.includes(col) ? cur.filter((c) => c !== col) : [...cur, col];
    updateView({ hidden: next });
  }

  function toggleSelect(id: string): void {
    selectedIds.update((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function openCreateDialog(tpl: TeamAutopilotTemplateDef | null = null): void {
    editingAutopilot.set(null);
    pickedTemplate.set(tpl);
    createOpen.set(true);
  }

  function openEditDialog(ap: TeamAutopilotItem, focus: "project" | null = null): void {
    editFocus.set(focus);
    pickedTemplate.set(null);
    editingAutopilot.set(ap);
    createOpen.set(true);
  }

  async function handleDeleteSingle(ap: TeamAutopilotItem): Promise<void> {
    if (ap.can_write === false) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamAutopilots.detail.deleteTitle"),
      description: trVars("teamAutopilots.detail.deleteDescription", { title: ap.name }),
      confirmLabel: tr("teamAutopilots.detail.deleteConfirm"),
      destructive: true,
    });
    if (!ok) return;
    try {
      if (connectionMode() === "real" && credentials()) {
        await deleteSpaceAutopilot(credentials()!, ap.id, refreshCurrentCredentials);
      }
      spaceAutopilots.set(spaceAutopilots().filter((x) => x.id !== ap.id));
      selectedIds.set(selectedIds().filter((x) => x !== ap.id));
      if (selectedAutopilotDetailId() === ap.id) selectedAutopilotDetailId.set(null);
      showToast({ title: tr("teamAutopilots.detail.deleted"), tone: "success" });
    } catch (err) {
      reportSilentError("features.team.TeamAutopilotsView.delete", err);
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleBatchStatus(status: "active" | "paused"): Promise<void> {
    const targets = writablePicked().filter((a) => autopilotStatusOf(a) !== status);
    if (targets.length === 0) return;
    batchBusy.set(true);
    try {
      const results = await Promise.allSettled(
        targets.map(async (ap) => {
          if (connectionMode() === "real" && credentials()) {
            await patchAutopilot(credentials()!, ap.id, { status }, refreshCurrentCredentials);
          }
          return ap.id;
        }),
      );
      const okIds = new Set<string>();
      const failedReasons: string[] = [];
      for (const r of results) {
        if (r.status === "fulfilled") okIds.add(r.value);
        else failedReasons.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
      }
      if (okIds.size > 0) {
        spaceAutopilots.set(
          spaceAutopilots().map((a) => (okIds.has(a.id) ? { ...a, status, enabled: status === "active" } : a)),
        );
      }
      if (failedReasons.length > 0) {
        showToast({
          title: trVars("team.emp.batch.partialError", {
            ok: okIds.size,
            failed: failedReasons.length,
            reason: failedReasons[0],
          }),
          tone: "error",
        });
      } else {
        showToast({
          title: status === "active" ? tr("team.org.ap.batchResume") : tr("team.org.ap.batchPause"),
          tone: "success",
        });
        selectedIds.set([]);
      }
    } finally {
      batchBusy.set(false);
    }
  }

  async function handleBatchDelete(): Promise<void> {
    const targets = writablePicked();
    if (targets.length === 0) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("team.org.ap.deleteConfirm"),
      description: targets.map((a) => a.name).join(", "),
      destructive: true,
    });
    if (!ok) return;
    batchBusy.set(true);
    try {
      const results = await Promise.allSettled(
        targets.map(async (ap) => {
          if (connectionMode() === "real" && credentials()) {
            await deleteSpaceAutopilot(credentials()!, ap.id, refreshCurrentCredentials);
          }
          return ap.id;
        }),
      );
      const deleted = new Set<string>();
      const failed: string[] = [];
      for (const r of results) {
        if (r.status === "fulfilled") deleted.add(r.value);
        else failed.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
      }
      if (deleted.size > 0) {
        spaceAutopilots.set(spaceAutopilots().filter((a) => !deleted.has(a.id)));
        selectedIds.set(selectedIds().filter((id) => !deleted.has(id)));
      }
      if (failed.length > 0) {
        showToast({
          title: trVars("team.emp.batch.partialError", { ok: deleted.size, failed: failed.length, reason: failed[0] }),
          tone: "error",
        });
      } else {
        showToast({ title: `${tr("team.org.ap.batchDelete")} (${deleted.size})`, tone: "info" });
      }
    } finally {
      batchBusy.set(false);
    }
  }

  async function setStatus(ap: TeamAutopilotItem, on: boolean): Promise<void> {
    if (!canWriteAutopilot(ap)) return;
    try {
      await toggleAutopilotInSpace(ap.id, on);
      showToast({ title: tr(on ? "teamAutopilots.detail.resumed" : "teamAutopilots.detail.paused"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  const rowMenu = (ap: () => TeamAutopilotItem): JSX.Element => (
    <>
      <If when={autopilotStatusOf(ap()) === "active"}>
        <AppMenuItem testID={`team-ap-pause-${ap().id}`} icon="pause" label={tr("teamAutopilots.batch.pause")} onSelect={() => void setStatus(ap(), false)} />
      </If>
      <If when={autopilotStatusOf(ap()) === "paused"}>
        <AppMenuItem testID={`team-ap-resume-${ap().id}`} icon="play" label={tr("teamAutopilots.batch.resume")} onSelect={() => void setStatus(ap(), true)} />
      </If>
      <If when={autopilotStatusOf(ap()) !== "archived"}>
        <AppMenuSeparator />
      </If>
      <AppMenuItem testID={`team-autopilot-delete-${ap().id}`} icon="trash-2" destructive label={tr("teamAutopilots.batch.delete")} onSelect={() => void handleDeleteSingle(ap())} />
    </>
  );

  function openLastRun(ap: TeamAutopilotItem): void {
    if (ap.last_run_issue_id) {
      activeTeamNav.set("issues");
      void openIssue(ap.last_run_issue_id);
      return;
    }
    void openAutopilotDetailAction(connectionMode(), credentials(), ap.id, refreshCurrentCredentials);
  }

  return (
    <View
      testID="team-autopilots-root"
      style={{ gap: SPACE["3"] }}
    >
      {/* Near-fullscreen 2-column AutopilotDialog (`#76`) */}
      <AutopilotDialog
        open={() => createOpen()}
        editing={() => editingAutopilot()}
        focus={() => editFocus()}
        initialTemplate={() => pickedTemplate()}
        onOpenChange={(open) => {
          createOpen.set(open);
          if (!open) editingAutopilot.set(null);
        }}
        onCreated={(created) => {
          if (created.created_webhook?.webhook_token) {
            createdWebhookBanner.set({
              autopilotName: created.name,
              webhookUrl: created.created_webhook.webhook_url,
              webhookToken: created.created_webhook.webhook_token,
            });
          }
          void openAutopilotDetailAction(connectionMode(), credentials(), created.id, refreshCurrentCredentials);
        }}
      />

      {/* One-time plaintext Webhook URL/secret returned on webhook autopilot creation */}
      <If when={createdWebhookBanner()}>
        {(secret) => (
          <View
            testID="team-ap-webhook-secret-banner"
            style={{
              ...props.cardStyle(),
              borderColor: themeColor("accent-cta-bg", tokens().accentBg),
              gap: SPACE["2"],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1 }}>
                <Icon name="key" size={14} color={themeColor("accent-cta-bg", tokens().accentBg)} />
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {trVars("team.ap.webhookSecret.title", { name: secret().autopilotName })}
                </Text>
              </View>
              <Button
                testID="team-ap-webhook-secret-dismiss"
                onPress={() => createdWebhookBanner.set(null)}
                style={{ padding: 4, borderRadius: RADIUS.sm }}
              >
                <Icon name="x" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
              </Button>
            </View>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.ap.webhookSecret.onceNotice")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <View
                style={{
                  flex: 1,
                  paddingHorizontal: SPACE["2.5"],
                  paddingVertical: SPACE["1.5"],
                  borderRadius: RADIUS.md,
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                }}
              >
                <Text
                  testID="team-ap-webhook-secret-url"
                  style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}
                >
                  {secret().webhookUrl}
                </Text>
              </View>
              <Button
                testID="team-ap-webhook-secret-copy"
                onPress={() => {
                  void copyTextToClipboard(secret().webhookUrl).then((res) => {
                    showToast({
                      title: res.ok ? tr("team.ap.webhookSecret.copied") : tr("team.settings.shareLinks.copyFailed"),
                      tone: res.ok ? "success" : "error",
                    });
                  });
                }}
                style={{
                  height: 28,
                  paddingHorizontal: SPACE["3"],
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                  {tr("team.ap.webhookSecret.copy")}
                </Text>
              </Button>
            </View>
          </View>
        )}
      </If>

      <If
        when={activeAutopilot()}
        else={
          <>
            {/* Upstream 68px List Header (`#75`: `[zap] 全部 v` + `从模板安装` + `+ 新建自动化`; `#84`: `[zap] 任务唤醒 共 N 条` + `+ 新建自动化`) */}
            <View
              style={{
                minHeight: 68,
                // Its line reaches both edges of the page.
                marginHorizontal: -SPACE["6"],
                paddingHorizontal: SPACE["6"],
                paddingVertical: SPACE["4"],
                borderBottomWidth: 1,
                borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: SPACE["3"],
                flexWrap: "wrap",
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
                <Icon name="zap" size={18} color={themeColor("text-primary", tokens().textPrimary)} />
                <If
                  when={tab() === "autopilots"}
                  else={
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2.5"] }}>
                      <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, lineHeight: 20, color: themeColor("msg-assistant-text", tokens().textPrimary) }}>
                        {tr("team.wakeups.headerTitle")}
                      </Text>
                      <Text
                        testID="team-ap-header-count"
                        style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}
                      >
                        {trVars("team.wakeups.headerCount", { count: String(wakeupTotal() ?? 0) })}
                      </Text>
                    </View>
                  }
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                    <AppPopover
                      open={scopeMenuOpen()}
                      onOpenChange={({ open }) => scopeMenuOpen.set(open)}
                      placement="bottom"
                      align="start"
                      popupStyle={{ width: 164, padding: SPACE["1.5"] }}
                      trigger={
                        <Button
                          testID="team-ap-header-scope-trigger"
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{
                            height: 30,
                            paddingHorizontal: SPACE["1.5"],
                            borderRadius: RADIUS.md,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE["1.5"],
                          }}
                        >
                          <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, lineHeight: 20, color: themeColor("msg-assistant-text", tokens().textPrimary) }}>
                            {view().scope === "all"
                              ? tr("team.issues.scope.all")
                              : tr(`team.org.ap.scope.${view().scope}`)}
                          </Text>
                          <Icon name="chevron-down" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                        </Button>
                      }
                    >
                      <View style={{ gap: 2 }}>
                        {(AUTOPILOT_SCOPES as readonly AutopilotScope[]).map((sc) => (
                          <Button
                            testID={`team-ap-header-scope-${sc}`}
                            onPress={() => {
                              updateView({ scope: sc });
                              scopeMenuOpen.set(false);
                            }}
                            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                            style={{
                              height: 30,
                              paddingHorizontal: SPACE["2.5"],
                              borderRadius: RADIUS.md,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                            }}
                          >
                            <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                              {`${tr(`team.org.ap.scope.${sc}`)} (${counts()[sc]})`}
                            </Text>
                            <If when={view().scope === sc}>
                              <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                            </If>
                          </Button>
                        ))}
                      </View>
                    </AppPopover>
                  </View>
                </If>
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <If when={tab() === "autopilots"}>
                  <InstallFromTemplateButton testID="team-ap-install-template-btn" />
                </If>
                <Button
                  testID="team-ap-new-toggle"
                  onPress={() => openCreateDialog(null)}
                  hoverStyle={{ opacity: 0.92 }}
                  style={{
                    height: 32,
                    paddingHorizontal: SPACE["3.5"],
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <Icon name="plus" size={14} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
                  <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {tr("team.newAutopilot")}
                  </Text>
                </Button>
              </View>
            </View>

            {/* Sub-tabs row (`自动化 | 任务唤醒` pill switch, plus non-empty scope/display controls) */}
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE["2"] }}>
              <View
                style={{
                  flexDirection: "row",
                  padding: 3,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("segmented-track", tokens().surfaceChip),
                  gap: 2,
                }}
              >
                {(["autopilots", "wakeups"] as const).map((t) => {
                  const active = () => tab() === t;
                  return (
                    <Button
                      testID={`team-ap-tab-${t}`}
                      onPress={() => tab.set(t)}
                      style={{
                        height: 28,
                        paddingHorizontal: SPACE["3.5"],
                        borderRadius: RADIUS.full,
                        backgroundColor: active()
                          ? themeColor("segmented-selected-bg", tokens().surfaceElevated)
                          : "transparent",
                        boxShadow: active() ? themeShadow("chipRaised") : undefined,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: FONT.xs,
                          fontWeight: active() ? WEIGHT.medium : WEIGHT.normal,
                          color: active()
                            ? themeColor("text-primary", tokens().textPrimary)
                            : themeColor("segmented-option-fg", tokens().textSecondary),
                        }}
                      >
                        {t === "autopilots"
                          ? tr("team.org.ap.tabAutopilots")
                          : tr("team.wakeups.headerTitle")}
                      </Text>
                    </Button>
                  );
                })}
              </View>
            </View>

            {/* Autopilots tab */}
            <If when={tab() === "autopilots"}>
              <View style={{ gap: SPACE["2.5"] }}>
                <If when={spaceAutopilots().length > 0}>
                  <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE["2"] }}>
                    <If when={narrowed()}>
                      <Text testID="team-ap-filtered-count" style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>{`${rows().length} / ${scopeRows().length}`}</Text>
                    </If>
                    <View style={{ flex: 1 }} />
                    <ListFilterButton
                      testID="team-ap-filter"
                      dimensions={dimensions()}
                      chosen={view().filters}
                      onToggle={(key, value) => updateView({ filters: toggleFilter(view().filters, key, value) })}
                      onClear={() => updateView({ filters: {} })}
                    />
                    <ListDisplayButton
                      testID="team-ap-display"
                      sorts={AUTOPILOT_SORTS.map((value) => ({ value, label: tr(`teamAutopilots.table.${value}`) }))}
                      sort={view().sort}
                      dir={view().dir}
                      onSort={(sort) => updateView({ sort, dir: AUTOPILOT_SORT_DEFAULT_DIR[sort] })}
                      onDir={(dir) => updateView({ dir })}
                      columns={AUTOPILOT_HIDEABLE_COLS.map((value) => ({ value, label: tr(`teamAutopilots.table.${value}`) }))}
                      hidden={view().hidden}
                      onToggleColumn={toggleColumn}
                    />
                  </View>
                </If>

                {/* Autopilots list */}
                <TeamLoadErrorBanner
                  testID="team-autopilots-error"
                  error={teamAutopilotsError()}
                  onRetry={
                    connectionMode() === "real" && credentials() && currentSpaceId()
                      ? () => void loadRealTeamDomain(credentials()!, currentSpaceId(), refreshCurrentCredentials)
                      : undefined
                  }
                />
                <View testID="team-autopilots-list" style={{ gap: SPACE["2"] }}>
                  <If
                    when={rows().length > 0}
                    else={
                      teamAutopilotsError() ? null : isAwaited("autopilots") ? (
                        <SkeletonRows testID="team-autopilots-loading" rows={6} />
                      ) : spaceAutopilots().length === 0 ? (
                        <View
                          testID="team-autopilot-templates"
                          style={{
                            alignItems: "center",
                            paddingTop: SPACE["12"],
                            paddingBottom: SPACE["10"],
                            gap: SPACE["5"],
                          }}
                        >
                          <View style={{ alignItems: "center", gap: SPACE["2.5"] }}>
                            <Icon name="zap" size={30} color={themeColor("text-secondary", tokens().textSecondary)} />
                            <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                              {tr("team.ap.empty.title")}
                            </Text>
                          </View>

                          {/* 2x3 Grid of 6 Official Templates (`#75`) */}
                          <View style={{ width: "100%", maxWidth: 688, gap: SPACE["3"] }}>
                            {[0, 2, 4].map((startIdx) => (
                              <View style={{ flexDirection: "row", gap: SPACE["3"] }}>
                                {TEAM_AUTOPILOT_TEMPLATES.slice(startIdx, startIdx + 2).map((tpl) => (
                                  <Button
                                    testID={`team-autopilot-tpl-${tpl.id}`}
                                    onPress={() => openCreateDialog(tpl)}
                                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                                    style={{
                                      flex: 1,
                                      minHeight: 68,
                                      paddingHorizontal: SPACE["4"],
                                      paddingVertical: SPACE["3.5"],
                                      borderRadius: RADIUS.xl,
                                      borderWidth: 1,
                                      borderColor: themeColor("settings-theme-card-border", tokens().borderSubtle),
                                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                                      flexDirection: "row",
                                      alignItems: "flex-start",
                                      gap: SPACE["3"],
                                      justifyContent: "flex-start",
                                    }}
                                  >
                                    <View style={{ paddingTop: 2 }}>
                                      <Icon name={tpl.icon} size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
                                    </View>
                                    <View style={{ flex: 1, gap: 3, alignItems: "flex-start" }}>
                                      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                                        {tr(tpl.titleKey)}
                                      </Text>
                                      <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 2 }}>
                                        {tr(tpl.descKey)}
                                      </Text>
                                    </View>
                                  </Button>
                                ))}
                              </View>
                            ))}
                          </View>

                          <Button
                            testID="team-autopilot-start-blank-btn"
                            onPress={() => openCreateDialog(null)}
                            hoverStyle={{ opacity: 0.92 }}
                            style={{
                              height: 36,
                              paddingHorizontal: SPACE["5"],
                              borderRadius: RADIUS.full,
                              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                              flexDirection: "row",
                              alignItems: "center",
                              gap: SPACE["1.5"],
                            }}
                          >
                            <Icon name="plus" size={14} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
                            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                              {tr("team.ap.empty.startBlank")}
                            </Text>
                          </Button>
                        </View>
                      ) : (
                        <TeamNoMatches
                          title={tr("team.org.ap.noMatch")}
                          hasFilters={hasFilters()}
                          onReset={() => updateView({ scope: "all", filters: {} })}
                        />
                      )
                    }
                  >
                    <AutopilotsTable
                      rows={rows()}
                      hidden={view().hidden}
                      sort={view().sort}
                      dir={view().dir}
                      chosen={selectedIds()}
                      canWrite={canWriteAutopilot}
                      onSort={toggleSort}
                      onChoose={toggleSelect}
                      onChooseAll={() => selectedIds.set(rows().every((ap) => selectedIds().includes(ap.id)) ? [] : rows().map((ap) => ap.id))}
                      onOpen={(ap) => void openAutopilotDetailAction(connectionMode(), credentials(), ap.id, refreshCurrentCredentials)}
                      onOpenLastRun={openLastRun}
                      onSwitch={(ap, on) => void setStatus(ap, on)}
                      menu={rowMenu}
                    />
                  </If>
                </View>

                {/* Floating BatchBar */}
                <If when={selectedIds().length > 0}>
                  <View
                    testID="team-ap-batch-bar"
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingHorizontal: SPACE["3"],
                      paddingVertical: SPACE["2"],
                      borderRadius: RADIUS.xl,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      gap: SPACE["2"],
                      boxShadow: themeShadow("menu"),
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {trVars("team.org.ap.selectedCount", { count: selectedIds().length })}
                    </Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                      <If when={writablePicked().some((ap) => autopilotStatusOf(ap) === "active")}>
                        <Button
                          testID="team-ap-batch-pause"
                          disabled={batchBusy()}
                          onPress={() => void handleBatchStatus("paused")}
                          style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: 5, borderRadius: RADIUS.md, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                        >
                          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                            {tr("team.org.ap.batchPause")}
                          </Text>
                        </Button>
                      </If>
                      <If when={writablePicked().some((ap) => autopilotStatusOf(ap) === "paused")}>
                        <Button
                          testID="team-ap-batch-resume"
                          disabled={batchBusy()}
                          onPress={() => void handleBatchStatus("active")}
                          style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: 5, borderRadius: RADIUS.md, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                        >
                          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                            {tr("team.org.ap.batchResume")}
                          </Text>
                        </Button>
                      </If>
                      <Button
                        testID="team-ap-batch-delete"
                        disabled={batchBusy() || writablePicked().length === 0}
                        onPress={() => void handleBatchDelete()}
                        style={{
                          paddingHorizontal: SPACE["2.5"],
                          paddingVertical: 5,
                          borderRadius: RADIUS.md,
                          borderWidth: 1,
                          borderColor: themeColor("error-border", tokens().destructive),
                          backgroundColor: themeColor("error-bg", tokens().surfaceElevated),
                        }}
                      >
                        <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                          {tr("team.org.ap.batchDelete")}
                        </Text>
                      </Button>
                      <Button
                        onPress={() => selectedIds.set([])}
                        style={{ paddingHorizontal: SPACE["2"], paddingVertical: 5 }}
                      >
                        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                          {tr("team.emp.batch.clear")}
                        </Text>
                      </Button>
                    </View>
                  </View>
                </If>
              </View>
            </If>

            {/* Wakeups inventory tab */}
            <If when={tab() === "wakeups"}>
              <TeamWakeupsTab
                cardStyle={props.cardStyle}
                inputStyle={props.inputStyle}
                onTotalChange={(n) => wakeupTotal.set(n)}
              />
            </If>
          </>
        }
      >
        {(ap) => (
          <>
            <Button
              testID="team-ap-back"
              onPress={() => selectedAutopilotDetailId.set(null)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ alignSelf: "flex-start", height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}
            >
              <Icon name="arrow-left" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>{tr("teamAutopilots.page.title")}</Text>
            </Button>
            <AutopilotDetailPanel
              autopilot={ap}
              canWrite={() => canWriteAutopilot(ap())}
              cardStyle={props.cardStyle}
              onClose={() => selectedAutopilotDetailId.set(null)}
              onEdit={(target, focus) => openEditDialog(target, focus)}
            />
          </>
        )}
      </If>
    </View>
  );
}

