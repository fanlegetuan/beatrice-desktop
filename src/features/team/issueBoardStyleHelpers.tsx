import { Image, Text, View, signal, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppPopover, beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr, zhText } from "../../i18n";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import type { BeatriceColorKey } from "../../theme/generated-themes";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueSummary } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { localizedStatusName } from "./statusNames";

function svgUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Pixel-exact port of upstream `features/team/issues/icons.tsx` (`StatusIcon`):
 *   - `done`: filled blue circle + check mark (ADR-0037 `#3b82f6`)
 *   - `closed`/`cancelled`: filled gray circle + X
 *   - `started`: ring + pie wedge (0.5 amber for `in_progress`, 0.75 green for `in_review`, full red inner circle for `blocked`)
 *   - `unstarted`: hollow ring (dashed light gray for `backlog`, solid gray for `todo`)
 */
export function IssueStatusSvgIcon(props: {
  statusKey?: string | null;
  statusCategory?: string | null;
  color?: string | null;
  size?: number;
}) {
  const size = () => props.size ?? 14;
  const src = () => {
    const tokens = activeTheme().tokens;
    const key = (props.statusKey ?? "").toLowerCase();
    const cat = (props.statusCategory ?? "").toLowerCase() || (key === "done" ? "done" : key === "cancelled" ? "closed" : key === "in_progress" || key === "in_review" || key === "blocked" ? "started" : "unstarted");
    const stroke = props.color || statusCategoryTintHex(cat, key) || "#9ca3af";
    const innerStroke = themeColor("surface-elevated", tokens.surfaceElevated);
    if (cat === "done" || cat === "completed" || cat === "closed" || key === "cancelled") {
      const inner =
        cat === "done" || cat === "completed"
          ? `<path d="M5 8.2l2 2 4-4.2" fill="none" stroke="${innerStroke}" stroke-width="1.6" stroke-linecap="round"/>`
          : `<path d="M5.5 5.5l5 5m0-5l-5 5" stroke="${innerStroke}" stroke-width="1.5" stroke-linecap="round"/>`;
      return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" fill="${stroke}"/>${inner}</svg>`);
    }
    if (cat === "started") {
      const sweep = key === "in_review" ? 0.75 : key === "blocked" ? 1 : 0.5;
      const angle = sweep * 2 * Math.PI;
      const x = (8 + 3.5 * Math.sin(angle)).toFixed(3);
      const y = (8 - 3.5 * Math.cos(angle)).toFixed(3);
      const wedge =
        sweep >= 1
          ? `<circle cx="8" cy="8" r="3.5" fill="${stroke}"/>`
          : `<path d="M8 8V4.5A3.5 3.5 0 ${sweep > 0.5 ? 1 : 0} 1 ${x} ${y}Z" fill="${stroke}"/>`;
      return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" fill="none" stroke="${stroke}" stroke-width="1.5"/>${wedge}</svg>`);
    }
    const dash = key === "backlog" ? ` stroke-dasharray="2 2"` : "";
    return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" fill="none" stroke="${stroke}" stroke-width="1.5"${dash}/></svg>`);
  };
  return <Image src={src()} style={{ width: size(), height: size(), flexShrink: 0 }} />;
}

const PRIORITY_BARS: Record<TeamIssueSummary["priority"], number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
};

/**
 * Pixel-exact port of upstream `features/team/issues/icons.tsx` (`PriorityIcon`):
 *   - `urgent`: red rounded square with crisp exclamation mark
 *   - `high`/`medium`/`low`: 3-bar ascending meter (active bars full foreground, inactive 0.3 opacity)
 *   - `none`: centered muted dash
 */
export function formatTeamPriorityLabel(priority?: string): string {
  const key =
    priority === "urgent" || priority === "high" || priority === "medium" || priority === "low"
      ? priority
      : "none";
  return key === "none" ? tr("team.inbox.priority.none") : tr(`team.org.projects.priority.${key}`);
}

export function IssuePrioritySvgIcon(props: {
  priority: TeamIssueSummary["priority"] | string | null | undefined;
  size?: number;
}) {
  const size = () => props.size ?? 14;
  const src = () => {
    const tokens = activeTheme().tokens;
    const key = (props.priority ?? "none") as TeamIssueSummary["priority"];
    const bars = PRIORITY_BARS[key] ?? 0;
    const fg = themeColor("text-primary", tokens.textPrimary);
    const muted = themeColor("text-tertiary", tokens.textTertiary);
    const err = themeColor("error-fg", tokens.destructive);
    const surface = themeColor("surface-elevated", tokens.surfaceElevated);
    if (bars === 0) {
      return svgUri(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><line x1="3" y1="8" x2="13" y2="8" stroke="${muted}" stroke-width="1.5" stroke-linecap="round"/></svg>`,
      );
    }
    if (bars === 4) {
      return svgUri(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" rx="3" fill="${err}"/><line x1="8" y1="5" x2="8" y2="8.6" stroke="${surface}" stroke-width="1.7" stroke-linecap="round"/><circle cx="8" cy="11" r="0.95" fill="${surface}"/></svg>`,
      );
    }
    const rects = [6, 9, 12]
      .map(
        (h, i) =>
          `<rect x="${2 + i * 4.25}" y="${14 - h}" width="3.5" height="${h}" rx="1" fill="${fg}" opacity="${i < bars ? 1 : 0.28}"/>`,
      )
      .join("");
    return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${rects}</svg>`);
  };
  return <Image src={src()} style={{ width: size(), height: size(), flexShrink: 0 }} />;
}

/**
 * Upstream `IssueViews.tsx:1427-1439`: first-column empty CTA when the whole board is empty and unfiltered.
 */
export function BoardFirstTaskEmpty(props: {
  canCreate: boolean;
  onCreate: () => void;
  onBindButtonRef?: (ref: ViewRef | null) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID="team-board-first-task-empty"
      style={{
        paddingHorizontal: SPACE["2"],
        paddingVertical: SPACE["6"],
        alignItems: "center",
        gap: SPACE["2"],
      }}
    >
      <Text
        testID="team-board-first-task-hint"
        style={{
          fontSize: FONT.xs,
          color: themeColor("text-secondary", tokens().textSecondary),
          textAlign: "center",
        }}
      >
        {tr("team.issues.group.firstTask")}
      </Text>
      <Button
        testID="team-board-first-task-create"
        ref={(node) => props.onBindButtonRef?.(node)}
        disabled={!props.canCreate}
        accessibilityLabel={tr("team.newIssue")}
        onPress={props.onCreate}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{
          height: 28,
          paddingHorizontal: SPACE["2.5"],
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          opacity: props.canCreate ? 1 : 0.45,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1"],
        }}
      >
        <Icon name="plus" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
        <Text
          style={{
            fontSize: FONT.xs,
            fontWeight: WEIGHT.medium,
            color: themeColor("text-primary", tokens().textPrimary),
          }}
        >
          {tr("team.newIssue")}
        </Text>
      </Button>
    </View>
  );
}

export function formatIssueCardRelativeTime(iso: string | null | undefined, isZh: boolean): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return isZh ? zhText("刚刚") : "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return isZh ? zhText(`${mins} 分钟前`) : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return isZh ? zhText(`${hrs} 小时前`) : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return isZh ? zhText(`${days}天前`) : `${days}d ago`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function parseHexRgba(hex: string): [number, number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b, 1];
  }
  if (clean.length === 8) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    const a = Number.parseInt(clean.slice(6, 8), 16) / 255;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) && Number.isFinite(a)) {
      return [r, g, b, a];
    }
  }
  return null;
}

/**
 * Exact sRGB linear mix mirroring upstream `IssueViews.tsx:1371`:
 * `color-mix(in srgb, var(--col-tint) 4%, var(--surface-hover-soft))` (light) / `2%` (dark).
 * Composites semi-transparent `surface-hover-soft` over `surface` first so 8-digit RGBA tokens blend accurately.
 */
export function mixStatusColumnBg(
  tintHex: string | null | undefined,
  overlayHex: string,
  backdropHex: string,
  ratio: number,
): string {
  const ov = parseHexRgba(overlayHex);
  const bg = parseHexRgba(backdropHex);
  if (!ov || !bg) return backdropHex;
  const baseR = ov[0] * ov[3] + bg[0] * (1 - ov[3]);
  const baseG = ov[1] * ov[3] + bg[1] * (1 - ov[3]);
  const baseB = ov[2] * ov[3] + bg[2] * (1 - ov[3]);
  const a = tintHex ? parseHexRgba(tintHex) : null;
  const r = Math.round(a ? a[0] * ratio + baseR * (1 - ratio) : baseR);
  const g = Math.round(a ? a[1] * ratio + baseG * (1 - ratio) : baseG);
  const bl = Math.round(a ? a[2] * ratio + baseB * (1 - ratio) : baseB);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${bl.toString(16).padStart(2, "0")}`;
}

export function statusCategoryTintHex(category?: string | null, statusKey?: string | null): string | null {
  const cat = (category ?? "").toLowerCase();
  const key = (statusKey ?? "").toLowerCase();
  if (key === "blocked") return "#ef4444";
  if (cat === "completed" || cat === "done" || key === "done") return "#3b82f6";
  if (key === "in_review") return "#22c55e";
  if (cat === "started" || key === "in_progress") return "#f59e0b";
  if (key === "backlog") return "#9ca3af";
  if (cat === "closed" || cat === "cancelled" || cat === "canceled" || key === "cancelled" || key === "canceled") {
    return "#6b7280";
  }
  if (cat === "unstarted" || key === "todo") return "#6b7280";
  return null;
}

export function issueStatusVisual(
  statusName: string,
  statusCategory?: string | null,
): { icon: IconName; colorKey: BeatriceColorKey } {
  const cat = (statusCategory ?? "").toLowerCase();
  const low = statusName.toLowerCase();
  if (cat === "done" || cat === "completed" || low === "done" || low === "completed") {
    return { icon: "circle-check", colorKey: "card-status-done" };
  }
  if (cat === "closed" || cat === "cancelled" || low.includes("cancel")) {
    return { icon: "circle-stop", colorKey: "text-tertiary" };
  }
  if (low.includes("block")) {
    return { icon: "circle-alert", colorKey: "error-fg" };
  }
  if (cat === "started" || low.includes("progress") || low.includes("review")) {
    return { icon: "circle-dot", colorKey: "warning-fg" };
  }
  return { icon: "circle-dashed", colorKey: "text-tertiary" };
}

export function issuePriorityVisual(priority: TeamIssueSummary["priority"]): {
  label: string;
  icon: IconName;
  colorKey: BeatriceColorKey;
} {
  if (priority === "urgent") return { label: "!!!", icon: "circle-alert", colorKey: "error-fg" };
  if (priority === "high") return { label: "!!", icon: "signal-high", colorKey: "warning-fg" };
  if (priority === "medium") return { label: "!", icon: "signal-medium", colorKey: "text-secondary" };
  if (priority === "low") return { label: "↓", icon: "signal-low", colorKey: "text-tertiary" };
  return { label: "—", icon: "minus", colorKey: "text-tertiary" };
}

export function IssueSelectCheckbox(props: {
  issueId: string;
  checked: boolean;
  onToggle: (issueId: string, shift: boolean) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      role="checkbox"
      accessibilityState={{ checked: props.checked }}
      testID={`team-issue-select-${props.issueId}`}
      onPress={(press) => props.onToggle(props.issueId, press.modifiers.shift)}
      style={{
        width: 16,
        height: 16,
        flexShrink: 0,
        borderRadius: RADIUS.sm,
        borderWidth: 1,
        borderColor: props.checked
          ? themeColor("accent-cta-bg-pure", tokens().accentBg)
          : themeColor("border-default", tokens().borderDefault),
        backgroundColor: props.checked
          ? themeColor("accent-cta-bg-pure", tokens().accentBg)
          : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If when={props.checked}>
        <Icon name="check" size={10} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
      </If>
    </View>
  );
}

const QUICK_MENU_PRIORITIES: readonly TeamIssueSummary["priority"][] = [
  "urgent",
  "high",
  "medium",
  "low",
  "none",
];

/** Quick context/overflow menu for Kanban cards & List rows (Open, Status, Priority, Pin, Copy, Delete). */
export function IssueRowActionsMenu(props: {
  issue: TeamIssueSummary;
  pinned?: boolean;
  onOpen: (issueId: string) => void;
  onQuickMoveStatus?: (issue: TeamIssueSummary, targetStatusName: string) => void;
  onChangePriority?: (issue: TeamIssueSummary, priority: TeamIssueSummary["priority"]) => void;
  onTogglePin?: (issue: TeamIssueSummary) => void;
  onDelete?: (issue: TeamIssueSummary) => void;
  onMenuOpenChange?: (open: boolean) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);

  function setMenuOpen(next: boolean): void {
    open.set(next);
    props.onMenuOpenChange?.(next);
  }

  return (
    <AppPopover
      open={open()}
      onOpenChange={({ open: next }) => setMenuOpen(next)}
      align="end"
      placement="bottom"
      popupStyle={{ width: 204, padding: SPACE["1.5"] }}
      trigger={
        <Button
          testID={`team-issue-card-menu-${props.issue.id}`}
          accessibilityLabel={tr("team.issues.menu.more")}
          tooltip={beatriceTooltip(tr("team.issues.menu.more"))}
          onPress={() => setMenuOpen(!open())}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          focusStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ width: 20, height: 20, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="more-horizontal" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
      }
    >
      <View testID={`team-issue-menu-popover-${props.issue.id}`} style={{ gap: 2 }}>
        <Button
          testID={`team-issue-menu-open-${props.issue.id}`}
          onPress={() => {
            setMenuOpen(false);
            props.onOpen(props.issue.id);
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <Icon name="external-link" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.issues.menu.open")}
          </Text>
        </Button>

        <If when={Boolean(props.onQuickMoveStatus && spaceStatuses().length > 0)}>
          <View style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1"], gap: SPACE["1"] }}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.issue.status")}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              <Each of={spaceStatuses().slice(0, 6)} key={(st) => st.key}>
                {(st) => {
                  const active = () =>
                    props.issue.status_key === st().key || props.issue.status_name === st().name;
                  return (
                    <Button
                      testID={`team-issue-menu-status-${props.issue.id}-${st().key}`}
                      onPress={() => {
                        setMenuOpen(false);
                        props.onQuickMoveStatus?.(props.issue, st().name);
                      }}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 22,
                        paddingHorizontal: SPACE["1.5"],
                        borderRadius: RADIUS.sm,
                        borderWidth: 1,
                        borderColor: active()
                          ? themeColor("border-default", tokens().borderDefault)
                          : "transparent",
                        backgroundColor: active()
                          ? themeColor("surface-chip", tokens().surfaceChip)
                          : "transparent",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {localizedStatusName(st(), st().name)}
                      </Text>
                    </Button>
                  );
                }}
              </Each>
            </View>
          </View>
        </If>

        <If when={Boolean(props.onChangePriority)}>
          <View style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1"], gap: SPACE["1"] }}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.issue.priority")}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              {QUICK_MENU_PRIORITIES.map((p) => {
                const active = () => props.issue.priority === p;
                return (
                  <Button
                    testID={`team-issue-menu-priority-${props.issue.id}-${p}`}
                    onPress={() => {
                      setMenuOpen(false);
                      props.onChangePriority?.(props.issue, p);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 22,
                      paddingHorizontal: SPACE["1.5"],
                      borderRadius: RADIUS.sm,
                      borderWidth: 1,
                      borderColor: active()
                        ? themeColor("border-default", tokens().borderDefault)
                        : "transparent",
                      backgroundColor: active()
                        ? themeColor("surface-chip", tokens().surfaceChip)
                        : "transparent",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {formatTeamPriorityLabel(p)}
                    </Text>
                  </Button>
                );
              })}
            </View>
          </View>
        </If>

        <View
          style={{
            height: 1,
            marginVertical: SPACE["1"],
            backgroundColor: themeColor("border-default", tokens().borderSubtle),
          }}
        />

        <If when={Boolean(props.onTogglePin)}>
          <Button
            testID={`team-issue-menu-pin-${props.issue.id}`}
            onPress={() => {
              setMenuOpen(false);
              props.onTogglePin?.(props.issue);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
            }}
          >
            <Icon name="pin" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {props.pinned ? tr("team.issues.menu.unpin") : tr("team.issues.menu.pin")}
            </Text>
          </Button>
        </If>

        <Button
          testID={`team-issue-menu-copy-${props.issue.id}`}
          onPress={() => {
            setMenuOpen(false);
            const text = `${props.issue.identifier}: ${props.issue.title}`;
            void copyTextToClipboard(text).then((res) => {
              showToast({
                title: res.ok ? tr("team.issues.menu.copied") : tr("team.settings.shareLinks.copyFailed"),
                description: res.ok ? props.issue.identifier : undefined,
                tone: res.ok ? "info" : "error",
              });
            });
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <Icon name="copy" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.issues.menu.copyTitle")}
          </Text>
        </Button>

        <If when={Boolean(props.onDelete)}>
          <Button
            testID={`team-issue-menu-delete-${props.issue.id}`}
            onPress={async () => {
              setMenuOpen(false);
              const ok = await requestConfirm({
                testID: "confirm-dialog",
                title: tr("team.issues.menu.deleteTitle"),
                description: `${props.issue.identifier} · ${props.issue.title}`,
                destructive: true,
              });
              if (!ok) return;
              props.onDelete?.(props.issue);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
            }}
          >
            <Icon name="trash-2" size={12} color={themeColor("error-fg", tokens().destructive)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
              {tr("common.delete")}
            </Text>
          </Button>
        </If>
      </View>
    </AppPopover>
  );
}

/** Upstream `display.tsx:46-63`: compact 32px progress bar + `done/total`. */
export function IssueChildProgress(props: { progress: { done: number; total: number } | null | undefined }) {
  const tokens = () => activeTheme().tokens;
  return (
    <If when={Boolean(props.progress && props.progress.total > 0)}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 }}>
        <View
          style={{
            width: 32,
            height: 4,
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("todo-bar-track", tokens().borderDefault),
            overflow: "hidden",
          }}
        >
          <View
            style={{
              height: 4,
              width: `${Math.min(100, Math.round(((props.progress?.done ?? 0) / Math.max(1, props.progress?.total ?? 1)) * 100))}%`,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            }}
          />
        </View>
        <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {`${props.progress?.done ?? 0}/${props.progress?.total ?? 0}`}
        </Text>
      </View>
    </If>
  );
}

export function IssueShowMoreButton(props: { hiddenCount: number; onPress: () => void }) {
  const tokens = () => activeTheme().tokens;
  return (
    <If when={props.hiddenCount > 0}>
      <Button
        testID="team-issues-show-more-btn"
        onPress={props.onPress}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{
          alignSelf: "center",
          height: 28,
          paddingHorizontal: SPACE["3"],
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: FONT.xs, color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
          {`${tr("team.board.showMoreIssues")} (${props.hiddenCount})`}
        </Text>
      </Button>
    </If>
  );
}

export function IssuesBoardLoadStates(props: {
  showLoadError: boolean;
  showLoading: boolean;
  onRetry: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <>
      <If when={props.showLoadError}>
        <View
          testID="team-issues-load-error"
          style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE["6"], gap: SPACE["2.5"] }}
        >
          <Icon name="triangle-alert" size={24} color={themeColor("error-fg", tokens().destructive)} />
          <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.issues.loadFailed")}
          </Text>
          <Button
            testID="team-issues-retry-btn"
            onPress={props.onRetry}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.inbox.list.retry")}
            </Text>
          </Button>
        </View>
      </If>
      <If when={props.showLoading}>
        <View testID="team-issues-loading-skeleton" style={{ padding: SPACE["4"], gap: SPACE["2"] }}>
          {[0, 1, 2, 3].map(() => (
            <View style={{ height: 36, borderRadius: RADIUS.md, backgroundColor: themeColor("surface-hover-soft", tokens().surfaceElevated) }} />
          ))}
        </View>
      </If>
    </>
  );
}
