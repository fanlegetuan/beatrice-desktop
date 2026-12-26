/**
 * [INPUT]:  Non-ephemeral Solo sessions, live lamp signals (`computeLiveSessionLampSignals`),
 *           automation bindings (`soloAutomations`), and account-scoped snooze/settled state (`soloInboxStore`).
 * [OUTPUT]: Upstream-aligned Solo Sidebar Inbox mode (`inbox`, `working`, `snoozed`, `archived`),
 *           with collapsible sections, 20-item paging, snooze presets, and automation-aware complete.
 * [POS]:    `src/features/solo/SoloTaskInbox.tsx`, rendered inside `SoloSidebarContent.tsx` when `soloInboxMode()` is on.
 *           Upstream: `features/cc-agent/sidebar/TaskInbox.tsx`.
 */
import { Text, View, computed, signal, type Signal } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { computeLiveSessionLampSignals } from "../../components/sidebar/RailPanelHost";
import { resolveSessionLamp } from "../../components/sidebar/railPanelStore";
import { AppMenu, AppMenuItem, AppMenuSeparator, beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSessionId,
  archiveSoloSession,
  listedSessions,
  selectSoloSession,
  sidebarMainStyle,
} from "../../state/appStore";
import { soloAutomations } from "../../state/m3Store";
import {
  clearSoloSessionSnooze,
  getSoloInboxSessionSnoozeState,
  markSoloInboxSessionRead,
  snoozeSoloSession,
  soloInboxSettledAt,
  soloInboxSnoozes,
} from "../../state/soloInboxStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloSessionItem } from "../../transport/types";
import {
  INDEFINITE_SNOOZE_UNTIL,
  computeSnoozeUntil,
  taskInboxSection,
  taskSnoozeUntil,
  type SnoozePreset,
  type TaskInboxSection,
} from "./soloInboxModel";
import { SoloSidebarSessionRow } from "./SoloSidebarSessionRow";

const SECTIONS: readonly TaskInboxSection[] = ["inbox", "working", "snoozed", "archived"];
const PAGE_SIZE = 20;
const SNOOZES: readonly SnoozePreset[] = ["1h", "3h", "tomorrow", "nextWeek", "indefinite"];

export function SoloTaskInbox(props: { onRequestDelete: (session: SoloSessionItem) => void }) {
  const tokens = () => activeTheme().tokens;
  const hoveredSessionId = signal<string | null>(null);
  const collapsed = signal<Record<TaskInboxSection, boolean>>({
    inbox: false,
    working: true,
    snoozed: true,
    archived: true,
  });
  const expanded = signal<Record<TaskInboxSection, boolean>>({
    inbox: false,
    working: false,
    snoozed: false,
    archived: false,
  });

  const followingIds = computed(() => {
    const ids = new Set<string>();
    for (const a of soloAutomations()) {
      if (a.enabled && a.boundSessionId) ids.add(a.boundSessionId);
    }
    return ids;
  });

  const grouped = computed(() => {
    // Track snoozes and settled signals reactively
    void soloInboxSnoozes();
    const settled = soloInboxSettledAt();
    const sig = computeLiveSessionLampSignals();
    const following = followingIds();
    const nowMs = Date.now();
    const map: Record<TaskInboxSection, Array<{ session: SoloSessionItem; snoozedUntil: string | null }>> = {
      inbox: [],
      working: [],
      snoozed: [],
      archived: [],
    };
    const sorted = [...listedSessions()]
      .filter((s) => !s.ephemeralDraft)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    for (const s of sorted) {
      const snooze = getSoloInboxSessionSnoozeState(s.id);
      const lamp = resolveSessionLamp(s.id, sig);
      const settledAt = settled[s.id] ?? 0;
      const isUnread = lamp.dotTone === "done" && (s.updatedAt ?? 0) > settledAt;
      const section = taskInboxSection(
        {
          status: s.archived ? "archived" : "active",
          snoozedAt: snooze.snoozedAt,
          snoozedUntil: snooze.snoozedUntil,
          userSendAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
        },
        {
          waiting: lamp.dotTone === "awaiting" || lamp.dotTone === "error",
          running: lamp.running,
          unread: isUnread,
          following: following.has(s.id),
        },
        nowMs,
      );
      if (section) {
        map[section].push({ session: s, snoozedUntil: snooze.snoozedUntil });
      }
    }
    map.snoozed.sort(
      (a, b) =>
        taskSnoozeUntil({ snoozedUntil: a.snoozedUntil }) - taskSnoozeUntil({ snoozedUntil: b.snoozedUntil }),
    );
    return map;
  });

  const handleComplete = (session: SoloSessionItem) => {
    if (followingIds().has(session.id)) {
      markSoloInboxSessionRead(session.id, Date.now());
      return;
    }
    archiveSoloSession(session.id, true);
  };

  const formatSnoozeDeadline = (iso: string | null): string => {
    if (!iso || iso === INDEFINITE_SNOOZE_UNTIL) return tr("solo.inbox.indefinite");
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? d.toLocaleString() : tr("solo.inbox.indefinite");
  };

  const applySnooze = (sessionId: string, preset: SnoozePreset) => {
    snoozeSoloSession(sessionId, computeSnoozeUntil(preset, Date.now()));
  };

  const rowButton = (testID: string, label: string, icon: IconName, onPress?: () => void) => (
    <Button
      testID={testID}
      accessibilityLabel={label}
      tooltip={beatriceTooltip(label)}
      onPress={onPress}
      hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
      style={{ width: 20, height: 20, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name={icon} size={13} color={themeColor("sidebar-list-muted", tokens().textTertiary)} />
    </Button>
  );
  const restoreButton = (sess: () => SoloSessionItem) =>
    rowButton(`solo-inbox-unarchive-${sess().id}`, tr("solo.inbox.unarchive"), "rotate-ccw", () => {
      archiveSoloSession(sess().id, false);
      clearSoloSessionSnooze(sess().id);
    });
  /** `held` keeps them there while the menu is open and the pointer is on it. */
  const openButtons = (sess: () => SoloSessionItem, section: TaskInboxSection, held: Signal<boolean>) => (
    <>
      <AppMenu open={held()} onOpenChange={({ open }) => held.set(open)} align="end" trigger={rowButton(`solo-inbox-snooze-${sess().id}`, tr("solo.inbox.snooze"), "clock")}>
        {SNOOZES.map((preset) => (
          <AppMenuItem
            testID={`solo-inbox-snooze-${preset}-${sess().id}`}
            label={tr(`solo.inbox.snooze.${preset}`)}
            onSelect={() => {
              held.set(false);
              applySnooze(sess().id, preset);
            }}
          />
        ))}
        <If when={section === "snoozed"}>
          <AppMenuSeparator />
          <AppMenuItem
            label={tr("solo.inbox.snooze.clear")}
            onSelect={() => {
              held.set(false);
              clearSoloSessionSnooze(sess().id);
              if (activeSessionId() === sess().id) selectSoloSession(sess().id);
            }}
          />
        </If>
      </AppMenu>
      {rowButton(`solo-inbox-complete-${sess().id}`, tr("solo.inbox.complete"), "check", () => handleComplete(sess()))}
    </>
  );

  return (
    <View testID="solo-task-inbox" style={{ gap: SPACE["2"], paddingTop: SPACE["1"] }}>
      {SECTIONS.map((section) => {
        const entries = () => grouped()[section];
        const isClosed = () => collapsed()[section];
        const visibleEntries = () =>
          expanded()[section] ? entries() : entries().slice(0, PAGE_SIZE);
        return (
          <View testID={`solo-inbox-section-${section}`} style={{ gap: 2 }}>
            <Button
              testID={`solo-inbox-toggle-${section}`}
              onPress={() => collapsed.update((prev) => ({ ...prev, [section]: !prev[section] }))}
              hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
              style={{
                height: 30,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.full,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
              }}
            >
              <Icon
                name={isClosed() ? "chevron-right" : "chevron-down"}
                size={12}
                color={themeColor("sidebar-list-muted", tokens().textTertiary)}
              />
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("sidebar-list-muted", tokens().textTertiary) }}>
                {tr(`solo.inbox.section.${section}`)}
              </Text>
              <View style={{ flex: 1 }} />
              <Text style={{ fontSize: FONT.xs, color: themeColor("sidebar-list-muted", tokens().textTertiary) }}>
                {String(entries().length)}
              </Text>
            </Button>

            <If when={!isClosed()}>
              <View style={{ gap: 2 }}>
                <If when={section === "inbox" && entries().length === 0}>
                  <Text style={{ paddingHorizontal: SPACE["3"], paddingVertical: SPACE["3"], fontSize: FONT.xs, color: themeColor("sidebar-list-muted", tokens().textTertiary) }}>
                    {tr("solo.inbox.empty")}
                  </Text>
                </If>
                <Each of={visibleEntries()} key={(item) => item.session.id}>
                  {(item) => {
                    const sess = () => item().session;
                    return (
                      <View style={{ gap: 2 }}>
                        <SoloSidebarSessionRow
                          sess={sess}
                          indented={false}
                          look={() => sidebarMainStyle()}
                          visiblePinned={() => []}
                          hoveredSessionId={hoveredSessionId}
                          setHoveredSessionId={(id) => hoveredSessionId.set(id)}
                          onRequestDelete={props.onRequestDelete}
                          actions={(held) => (section === "archived" ? restoreButton(sess) : openButtons(sess, section, held))}
                        />
                        <If when={section === "snoozed"}>
                          <Text style={{ paddingLeft: SPACE["3"], paddingBottom: 2, fontSize: FONT["11"], color: themeColor("sidebar-list-muted", tokens().textTertiary) }}>
                            {formatSnoozeDeadline(item().snoozedUntil)}
                          </Text>
                        </If>
                      </View>
                    );
                  }}
                </Each>
                <If when={visibleEntries().length < entries().length}>
                  <Button
                    testID={`solo-inbox-show-all-${section}`}
                    onPress={() => expanded.update((prev) => ({ ...prev, [section]: true }))}
                    hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
                    style={{ height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
                  >
                    <Text style={{ fontSize: FONT.xs, color: themeColor("sidebar-list-muted", tokens().textTertiary) }}>
                      {trVars("solo.inbox.showAll", { count: String(entries().length) })}
                    </Text>
                  </Button>
                </If>
              </View>
            </If>
          </View>
        );
      })}
    </View>
  );
}
