import { Scroll, Text, View, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppPopover } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, sessions } from "../../state/app/coreShellSignals";
import type { AutomationTemplateItem } from "../../state/m3Store";
import { schedulerRuns, type SchedulerRunRecord } from "../../state/schedulerHostStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloAutomationItem } from "../../transport/types";
import { pad2 } from "../../utils/values";
import { describeTiming, summarizeAutomationCron } from "./AutomationTiming";
import { SoloWebhookPanel } from "./SoloWebhookPanel";

export { summarizeAutomationCron };

export type AutomationStatusFilter = "all" | "active" | "paused";

const NUM_RE = /^\d+$/;

/** Extracts workspace display basename (`awb://beatrice-client-nsh` -> `beatrice-client-nsh`). */
export function workspaceBasename(uri?: string | null): string {
  if (!uri) return "";
  const cleaned = uri.replace(/^[a-z]+:\/\//i, "").replace(/[\\/]+$/, "");
  const segs = cleaned.split(/[\\/]/).filter(Boolean);
  return segs[segs.length - 1] ?? cleaned;
}

function formatShortRunTime(tsOrIso?: number | string | null): string {
  if (!tsOrIso) return "";
  const ts = typeof tsOrIso === "number" ? tsOrIso : Date.parse(tsOrIso);
  if (!Number.isFinite(ts)) return "";
  const d = new Date(ts);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function runStatusLabel(status: SchedulerRunRecord["status"]): string {
  if (status === "queued") return tr("automations.statusQueued");
  if (status === "running") return tr("automations.statusRunning");
  if (status === "success") return tr("automations.statusSuccess");
  if (status === "skipped") return tr("automations.statusSkipped");
  if (status === "interrupted") return tr("automations.statusInterrupted");
  if (status === "aborted") return tr("automations.statusStopped");
  return tr("automations.statusFailed");
}

function templateIconName(id: string): IconName {
  switch (id) {
    case "nightly-test-heal":
      return "flask-conical";
    case "pr-gatekeeper":
      return "git-pull-request";
    case "domain-radar":
      return "radar";
    case "competitor-watch":
      return "telescope";
    case "weekly-work-draft":
      return "file-text";
    case "knowledge-freshness":
      return "book-open-check";
    default:
      return "sparkles";
  }
}

const CAPABILITY_META: Record<
  "worktree" | "pr" | "web" | "params",
  { icon: IconName; labelKey: Parameters<typeof tr>[0] }
> = {
  worktree: { icon: "git-branch", labelKey: "auto.tplCapWorktree" },
  pr: { icon: "git-pull-request", labelKey: "auto.tplCapPr" },
  web: { icon: "globe", labelKey: "auto.tplCapWeb" },
  params: { icon: "sliders-horizontal", labelKey: "auto.tplCapParams" },
};

/** Compact template-card schedule formatter matching Electron `cronToHuman` (`周一 09:00`, `每天 02:00`, `每月 1 日 10:00`). */
export function formatTemplateScheduleCron(expr: string): string {
  const trimmed = expr.trim();
  const parts = trimmed.split(/\s+/);
  if (parts.length === 5) {
    const [mm, hh, dom, mon, dow] = parts;
    if (dom === "*" && mon === "*" && NUM_RE.test(mm) && NUM_RE.test(hh) && /^[0-6]$/.test(dow)) {
      const time = `${pad2(Number(hh))}:${pad2(Number(mm))}`;
      const shortKey = `auto.shortWeekday${dow}` as Parameters<typeof tr>[0];
      return trVars("auto.tplWeekly", { weekday: tr(shortKey), time });
    }
  }
  return summarizeAutomationCron(expr);
}

function pairTemplateRows(items: AutomationTemplateItem[]): Array<[AutomationTemplateItem, AutomationTemplateItem | null]> {
  const rows: Array<[AutomationTemplateItem, AutomationTemplateItem | null]> = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push([items[i], items[i + 1] ?? null]);
  }
  return rows;
}

/** Upstream `TemplateGallery.tsx` + `TemplateCard.tsx`: returns nothing when `templates.length === 0`. */
export function AutomationTemplateGallery(props: {
  templates: () => AutomationTemplateItem[];
  onSelect: (tpl: AutomationTemplateItem) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const groups = () => {
    const map = new Map<string, { id: string; name: string; items: AutomationTemplateItem[] }>();
    for (const tpl of props.templates()) {
      const existing = map.get(tpl.category);
      if (existing) existing.items.push(tpl);
      else map.set(tpl.category, { id: tpl.category, name: tpl.categoryName, items: [tpl] });
    }
    return [...map.values()];
  };

  function renderCard(getTpl: () => AutomationTemplateItem) {
    return (
      <Button
        testID={`auto-template-card-${getTpl().id}`}
        onPress={() => props.onSelect(getTpl())}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 136,
          padding: SPACE["4"],
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          alignItems: "flex-start",
          gap: SPACE["2"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], width: "100%" }}>
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon name={templateIconName(getTpl().id)} size={13} color={themeColor("settings-section-desc", tokens().textSecondary)} />
          </View>
          <Text
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: FONT.sm,
              fontWeight: WEIGHT.medium,
              color: themeColor("msg-assistant-text", tokens().textPrimary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {getTpl().name}
          </Text>
        </View>
        <Text
          style={{
            minHeight: 34,
            fontSize: FONT.xs,
            lineHeight: 17,
            color: themeColor("settings-section-desc", tokens().textSecondary),
            numberOfLines: 2,
            textOverflow: "ellipsis",
          }}
        >
          {getTpl().description}
        </Text>
        <View style={{ marginTop: "auto", flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
          <View
            style={{
              height: 20,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
            }}
          >
            <Icon name="timer" size={10} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
            <Text style={{ fontSize: FONT["11"], color: themeColor("settings-section-desc", tokens().textSecondary) }}>
              {formatTemplateScheduleCron(getTpl().cron)}
            </Text>
          </View>
          <Each of={[...new Set(getTpl().capabilities ?? [])]} key={(cap) => cap}>
            {(cap) => {
              const meta = CAPABILITY_META[cap()];
              if (!meta) return null;
              return (
                <View
                  style={{
                    height: 20,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <Icon name={meta.icon} size={10} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
                  <Text style={{ fontSize: FONT["11"], color: themeColor("settings-section-desc", tokens().textSecondary) }}>
                    {tr(meta.labelKey)}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </Button>
    );
  }

  return (
    <If when={props.templates().length > 0}>
      <View testID="auto-template-gallery" style={{ gap: SPACE["6"] }}>
        <Each of={groups()} key={(g) => g.id}>
          {(group) => (
            <View style={{ gap: SPACE["2"] }}>
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: WEIGHT.medium,
                  letterSpacing: 0.6,
                  color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
                }}
              >
                {group().name}
              </Text>
              <View style={{ gap: SPACE["3"] }}>
                <Each of={pairTemplateRows(group().items)} key={([first, second]) => `${first.id}|${second?.id ?? ""}`}>
                  {(pair) => (
                    <View style={{ flexDirection: "row", gap: SPACE["3"] }}>
                      {renderCard(() => pair()[0])}
                      <If when={pair()[1]} else={<View style={{ flex: 1, minWidth: 0 }} />}>
                        {(second) => renderCard(second)}
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

/** Upstream `TaskListPane.tsx` (300pt left pane with status filter popover + collapsible project groups). */
export function AutomationTaskListPane(props: {
  items: () => SoloAutomationItem[];
  selectedId: () => string | null;
  statusFilter: () => AutomationStatusFilter;
  onStatusFilterChange: (next: AutomationStatusFilter) => void;
  onSelect: (id: string) => void;
  onCreateInWorkspace: (wsUri: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const filterOpen = signal(false);
  const collapsedGroups = signal<Record<string, boolean>>({});

  const statusLabel = (status: AutomationStatusFilter) =>
    status === "active"
      ? tr("auto.filterActive")
      : status === "paused"
        ? tr("auto.filterPaused")
        : tr("auto.filterAll");

  const groups = () => {
    const grouped = new Map<string, { key: string; displayName: string; wsUri: string; items: SoloAutomationItem[] }>();
    for (const item of props.items()) {
      const wsUri = item.workspaceUri || "__other__";
      const displayName = workspaceBasename(item.workspaceUri) || tr("auto.groupOther");
      const existing = grouped.get(wsUri);
      if (existing) existing.items.push(item);
      else grouped.set(wsUri, { key: wsUri, displayName, wsUri, items: [item] });
    }
    return [...grouped.values()];
  };

  return (
    <View
      testID="auto-task-list-pane"
      style={{
        width: 300,
        flexShrink: 0,
        minHeight: 0,
        borderRightWidth: 1,
        borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
      }}
    >
      <View
        style={{
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 10,
          paddingTop: 14,
          paddingBottom: 8,
        }}
      >
        <AppPopover
          testID="auto-status-filter-popover"
          open={filterOpen()}
          onOpenChange={({ open }) => filterOpen.set(open)}
          placement="bottom"
          align="start"
          popupStyle={{ width: 220, padding: SPACE["3"] }}
          trigger={
            <Button
              testID="auto-status-filter-btn"
              accessibilityLabel={statusLabel(props.statusFilter())}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1"],
                paddingHorizontal: 4,
                paddingVertical: 2,
                borderRadius: 6,
              }}
            >
              <Text
                style={{
                  fontSize: FONT["11"],
                  fontWeight: WEIGHT.medium,
                  color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
                }}
              >
                {statusLabel(props.statusFilter())}
              </Text>
              <Icon name="chevron-down" size={11} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
            </Button>
          }
        >
          <View style={{ gap: SPACE["2"] }}>
            <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("sidebar-list-muted", tokens().textTertiary) }}>
              {tr("auto.filterStatusHeading")}
            </Text>
            <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
              {(["all", "active", "paused"] as const).map((choice) => {
                const active = () => props.statusFilter() === choice;
                return (
                  <Button
                    testID={`auto-status-filter-${choice}`}
                    onPress={() => {
                      props.onStatusFilterChange(choice);
                      filterOpen.set(false);
                    }}
                    style={{
                      flex: 1,
                      height: 24,
                      borderRadius: RADIUS.full,
                      borderWidth: active() ? 0 : 1,
                      borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                      backgroundColor: active()
                        ? themeColor("lightbox-cta-bg", tokens().accentBg)
                        : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: FONT.xs,
                        fontWeight: WEIGHT.medium,
                        color: active()
                          ? themeColor("lightbox-cta-fg", tokens().accentFg)
                          : themeColor("text-secondary", tokens().textSecondary),
                      }}
                    >
                      {statusLabel(choice)}
                    </Text>
                  </Button>
                );
              })}
            </View>
          </View>
        </AppPopover>

        <Text testID="auto-list-count" style={{ fontSize: FONT["11"], color: themeColor("settings-section-desc", tokens().textTertiary) }}>
          {String(props.items().length)}
        </Text>
      </View>

      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingHorizontal: SPACE["3"], paddingBottom: SPACE["4"], gap: SPACE["1"] }}>
        <Each of={groups()} key={(g) => g.key}>
          {(group) => {
            const isCollapsed = () => Boolean(collapsedGroups()[group().key]);
            return (
              <View>
                <View
                  style={{
                    height: 32,
                    borderRadius: 6,
                    paddingHorizontal: 6,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <Button
                    testID={`auto-group-toggle-${group().displayName}`}
                    onPress={() =>
                      collapsedGroups.update((cur) => ({ ...cur, [group().key]: !cur[group().key] }))
                    }
                    style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, height: 28 }}
                  >
                    <Icon
                      name={isCollapsed() ? "chevron-right" : "chevron-down"}
                      size={12}
                      color={themeColor("cmd-palette-item-meta", tokens().textTertiary)}
                    />
                    <Text
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: FONT.xs,
                        fontWeight: WEIGHT.medium,
                        color: themeColor("msg-assistant-text", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {group().displayName}
                    </Text>
                  </Button>

                  <If when={!isCollapsed() && group().wsUri !== "__other__"}>
                    <Button
                      testID={`auto-group-create-${group().displayName}`}
                      accessibilityLabel={tr("auto.createInProject")}
                      onPress={() => props.onCreateInWorkspace(group().wsUri)}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 6,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="square-pen" size={14} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
                    </Button>
                  </If>
                </View>

                <If when={!isCollapsed()}>
                  <View style={{ paddingLeft: 18, paddingTop: 4, gap: 4 }}>
                    <Each of={group().items} key={(a) => a.id}>
                      {(item) => {
                        const isSelected = () => props.selectedId() === item().id;
                        const isPaused = () => !item().enabled;
                        const latestRun = () =>
                          schedulerRuns().find((r) => r.scheduleId === item().id) ?? null;
                        const lastTime = () =>
                          formatShortRunTime(latestRun()?.finishedAt ?? latestRun()?.startedAt ?? item().lastRunAt);
                        return (
                          <Button
                            testID={`auto-card-${item().id}`}
                            accessibilityState={{ selected: isSelected() }}
                            onPress={() => props.onSelect(item().id)}
                            hoverStyle={
                              isSelected()
                                ? undefined
                                : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
                            }
                            style={{
                              borderRadius: 10,
                              paddingHorizontal: 14,
                              paddingVertical: 12,
                              gap: 4,
                              alignItems: "flex-start",
                              backgroundColor: isSelected()
                                ? themeColor("chat-input-chip-bg", tokens().surfaceChip)
                                : "transparent",
                            }}
                          >
                            <Text
                              style={{
                                width: "100%",
                                fontSize: FONT.sm,
                                fontWeight: WEIGHT.medium,
                                color: isPaused()
                                  ? themeColor("settings-section-desc", tokens().textSecondary)
                                  : themeColor("msg-assistant-text", tokens().textPrimary),
                                numberOfLines: 1,
                                textOverflow: "ellipsis",
                              }}
                            >
                              {item().name}
                            </Text>
                            <If when={isPaused() || Boolean(latestRun()) || Boolean(lastTime())}>
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, width: "100%" }}>
                                <If when={isPaused()}>
                                  <Text
                                    style={{
                                      fontSize: FONT["11"],
                                      color: themeColor("settings-section-desc", tokens().textTertiary),
                                    }}
                                  >
                                    {tr("auto.detail.paused")}
                                  </Text>
                                </If>
                                <If when={Boolean(latestRun())}>
                                  <Text
                                    style={{
                                      fontSize: FONT["11"],
                                      fontWeight: WEIGHT.medium,
                                      color:
                                        latestRun()?.status === "success"
                                          ? tokens().success
                                          : latestRun()?.status === "failed" || latestRun()?.status === "interrupted"
                                            ? tokens().destructive
                                            : themeColor("settings-section-desc", tokens().textTertiary),
                                    }}
                                  >
                                    {runStatusLabel(latestRun()!.status)}
                                  </Text>
                                </If>
                                <If when={Boolean(lastTime())}>
                                  <Text
                                    style={{
                                      fontSize: FONT["11"],
                                      color: themeColor("settings-section-desc", tokens().textTertiary),
                                      numberOfLines: 1,
                                    }}
                                  >
                                    {lastTime()}
                                  </Text>
                                </If>
                              </View>
                            </If>
                            <If
                              when={
                                (latestRun()?.status === "failed" || latestRun()?.status === "interrupted") &&
                                Boolean(latestRun()?.output?.trim())
                              }
                            >
                              <Text
                                style={{
                                  width: "100%",
                                  fontSize: FONT["11"],
                                  color: tokens().destructive,
                                  numberOfLines: 1,
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {latestRun()?.output ?? ""}
                              </Text>
                            </If>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </Scroll>
    </View>
  );
}

/** Upstream `RunHistoryPane.tsx`: selected task header + 4 pill actions + recent runs list / empty state. */
export function AutomationRunHistoryPane(props: {
  schedule: () => SoloAutomationItem;
  runs: () => SchedulerRunRecord[];
  preRunHook: () => string | undefined;
  onRunNow: (item: SoloAutomationItem) => void;
  onEdit: (item: SoloAutomationItem) => void;
  onTogglePause: (item: SoloAutomationItem) => void;
  onDelete: (item: SoloAutomationItem) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const metaLine = () => {
    const s = props.schedule();
    const cronText =
      s.triggerMode === "webhook"
        ? tr("auto.detail.webhookTrigger")
        : s.triggerMode === "manually"
          ? tr("auto.detail.manualTrigger")
          : describeTiming(s.cron, s);
    const agentText =
      s.mode === "script"
        ? s.timeoutSeconds
          ? `${tr("auto.modeScript")} (${s.timeoutSeconds}s)`
          : tr("auto.modeScript")
        : s.effort
          ? `${s.engine === "codex" ? "Codex" : "Claude"} · ${s.effort}`
          : s.engine === "codex"
            ? "Codex"
            : "Claude";
    const isDialogue = !s.workspaceUri?.trim() || s.workspaceUri.trim() === "awb://default";
    const base = workspaceBasename(s.workspaceUri);
    const bound = s.runSessionMode === "bound" && sessions().find((x) => x.id === s.boundSessionId);
    const destText = bound
      ? `${tr("auto.runBound")} · ${bound.title}`
      : isDialogue
      ? tr("auto.detail.newDialogue")
      : base
        ? `${tr("auto.detail.newSessionIn")}${base}`
        : tr("auto.detail.newSession");
    return `${cronText} · ${agentText} · ${destText}`;
  };

  function ActionPill(p: { testID: string; icon: IconName; label: string; onPress: () => void }) {
    return (
      <Button
        testID={p.testID}
        accessibilityLabel={p.label}
        onPress={p.onPress}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{
          height: 30,
          paddingHorizontal: SPACE["3"],
          borderRadius: RADIUS.full,
          backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1.5"],
        }}
      >
        <Icon name={p.icon} size={12} color={themeColor("msg-assistant-text", tokens().textPrimary)} />
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("msg-assistant-text", tokens().textPrimary) }}>
          {p.label}
        </Text>
      </Button>
    );
  }

  return (
    <View testID="auto-detail-pane" style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      <View
        style={{
          flexShrink: 0,
          paddingHorizontal: SPACE["6"],
          paddingTop: 18,
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: SPACE["3"],
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Text
            testID="auto-detail-title"
            style={{
              fontSize: FONT.lg,
              fontWeight: WEIGHT.medium,
              color: themeColor("msg-assistant-text", tokens().textPrimary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.schedule().name}
          </Text>
          <Text
            testID="auto-detail-meta"
            style={{
              fontSize: FONT.xs,
              color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {metaLine()}
          </Text>
          <If when={Boolean(props.preRunHook())}>
            <Text style={{ fontSize: FONT["11"], color: tokens().info }}>
              {`Pre-run hook: ${props.preRunHook()}`}
            </Text>
          </If>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <ActionPill
            testID={`auto-run-${props.schedule().id}`}
            icon="play"
            label={tr("auto.runNow")}
            onPress={() => props.onRunNow(props.schedule())}
          />
          <ActionPill
            testID={`auto-edit-${props.schedule().id}`}
            icon="pencil"
            label={tr("auto.detail.edit")}
            onPress={() => props.onEdit(props.schedule())}
          />
          <ActionPill
            testID={`auto-toggle-pause-${props.schedule().id}`}
            icon={props.schedule().enabled ? "pause" : "play"}
            label={props.schedule().enabled ? tr("auto.detail.disable") : tr("auto.detail.enable")}
            onPress={() => props.onTogglePause(props.schedule())}
          />
          <ActionPill
            testID={`auto-delete-${props.schedule().id}`}
            icon="trash-2"
            label={tr("auto.detail.delete")}
            onPress={() => props.onDelete(props.schedule())}
          />
        </View>
      </View>

      <If when={props.schedule().triggerMode === "webhook" && Boolean(props.schedule().webhook) && connectionMode() === "real"}>
        <SoloWebhookPanel schedule={props.schedule()} />
      </If>

      <Text
        testID="auto-recent-runs-heading"
        style={{
          paddingHorizontal: SPACE["6"],
          paddingTop: SPACE["4"],
          paddingBottom: SPACE["2"],
          fontSize: 10,
          fontWeight: WEIGHT.medium,
          letterSpacing: 0.6,
          color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
        }}
      >
        {trVars("auto.detail.recentRuns", { count: props.runs().length })}
      </Text>

      <If
        when={props.runs().length > 0}
        else={
          <View
            testID="auto-runs-empty-state"
            style={{
              flex: 1,
              minHeight: 0,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: SPACE["6"],
              paddingBottom: SPACE["6"],
              gap: SPACE["2"],
            }}
          >
            <Icon name="history" size={28} strokeWidth={1.5} color={themeColor("settings-section-desc", tokens().textTertiary)} />
            <Text style={{ fontSize: FONT.sm, color: themeColor("cmd-palette-item-meta", tokens().textSecondary) }}>
              {tr("auto.detail.noRunsHeading")}
            </Text>
            <Text style={{ fontSize: FONT.xs, maxWidth: 260, textAlign: "center", color: themeColor("settings-section-desc", tokens().textTertiary) }}>
              {tr("auto.detail.noRunsHint")}
            </Text>
          </View>
        }
      >
        <Scroll
          testID="auto-scheduler-runs-panel"
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{ paddingHorizontal: SPACE["6"], paddingBottom: SPACE["6"], gap: SPACE["3"] }}
        >
          <Each of={props.runs().slice(0, 20)} key={(r) => r.id}>
            {(run) => (
              <View
                testID={`auto-run-row-${run().id}`}
                style={{
                  paddingHorizontal: SPACE["4"],
                  paddingVertical: SPACE["3.5"],
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  gap: SPACE["1.5"],
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                  <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: SPACE["2"] }}>
                    <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                      {run().scheduleName}
                    </Text>
                    <If when={Boolean(run().startedAt)}>
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                        {formatShortRunTime(run().finishedAt ?? run().startedAt)}
                      </Text>
                    </If>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: SPACE["2.5"],
                      paddingVertical: 3,
                      borderRadius: RADIUS.full,
                      borderWidth: run().status === "failed" || run().status === "interrupted" ? 1 : 0,
                      borderColor: tokens().destructive,
                      backgroundColor:
                        run().status === "failed" || run().status === "interrupted"
                          ? "transparent"
                          : themeColor("chat-input-chip-bg", tokens().surfaceChip),
                    }}
                  >
                    <Text
                      testID={`auto-run-status-${run().id}`}
                      style={{
                        fontSize: FONT.xs,
                        fontWeight: WEIGHT.medium,
                        color:
                          run().status === "success"
                            ? tokens().success
                            : run().status === "failed" || run().status === "interrupted"
                              ? tokens().destructive
                              : run().status === "aborted"
                                ? themeColor("text-secondary", tokens().textSecondary)
                                : tokens().warning,
                      }}
                    >
                      {runStatusLabel(run().status)}
                    </Text>
                  </View>
                </View>
                <If when={Boolean(run().resolvedModel)}>
                  <Text testID={`auto-run-model-${run().id}`} style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {run().resolvedModel ?? ""}
                  </Text>
                </If>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {run().output}
                </Text>
                <If when={Boolean(run().sessionId) && Boolean(props.onOpenSession)}>
                  <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
                    <Button
                      testID={`auto-run-open-session-${run().id}`}
                      onPress={() => props.onOpenSession?.(run().sessionId!)}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 24,
                        paddingHorizontal: SPACE["2"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("automations.openSession")}
                      </Text>
                    </Button>
                  </View>
                </If>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}
