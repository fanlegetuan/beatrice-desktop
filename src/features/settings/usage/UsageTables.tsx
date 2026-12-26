/**
 * [INPUT]:  Usage summed by agent, by model, by task and by member of a node.
 * [OUTPUT]: The tables of the usage page.
 * [POS]:    `src/features/settings/usage/`. Upstream: `UsageBreakdownTables.tsx`, `UsageTaskTable.tsx`, `NodeUsageTable.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { formatCompactTokens } from "../../../components/new-chat/usageDashboardModel";
import { formatQuotaResetAt } from "../../../components/sidebar/quotaCardModel";
import { currentLocale, tr, trVars } from "../../../i18n";
import { capabilitiesByEngine, closeSettings, messagesBySession, selectSoloSession, sessions } from "../../../state/appStore";
import { FONT, RADIUS, SPACE } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import type { NodeUsageHistoryResult, NodeUsageQuotaResult, PersonalUsageTaskRow } from "../../../transport/nodeP2Client";
import { formatSidebarRelativeTime } from "../../solo/chatLayoutModel";
import { TeamAvatarBadge } from "../../team/TeamNavBits";
import { Hint, Table, TableText, paint } from "../SettingsKit";
import {
  AGENT_COLORS,
  NO_VALUE,
  cacheHitRate,
  formatShortModel,
  formatUsagePercent,
  inRange,
  modelColor,
  resolveUsageTaskDisplay,
  type AgentUsage,
  type ModelUsage,
  type UsageRange,
} from "./usageHistoryModel";

const isDark = () => activeTheme().type === "dark";

function Swatch(props: { color: string }): JSX.Element {
  return <View style={{ width: 8, height: 8, flexShrink: 0, borderRadius: 2, backgroundColor: props.color }} />;
}

function Share(props: { share: number; color: string }): JSX.Element {
  return (
    <>
      <View style={{ width: Math.max(2, props.share * 46), height: 4, borderRadius: 2, backgroundColor: props.color }} />
      <TableText quiet text={formatUsagePercent(props.share)} />
    </>
  );
}

export function AgentTable(props: { rows: readonly AgentUsage[]; rangeLabel: string; todayLabel: string; hideToday: boolean }): JSX.Element {
  return (
    <View style={{ gap: SPACE["3"] }}>
      <View style={{ height: 8, borderRadius: 2, overflow: "hidden", flexDirection: "row" }}>
        <Each of={props.rows} key={(row) => row.agent}>
          {(row) => <View style={{ height: 8, flexGrow: row().share, flexBasis: 0, backgroundColor: AGENT_COLORS[row().agent] }} />}
        </Each>
      </View>
      <Table
        columns={[
          { title: tr("usageHistory.byAgent.col.agent") },
          { title: trVars("usageHistory.byAgent.col.totalInRange", { range: props.rangeLabel }), width: 140 },
          { title: tr("usageHistory.byAgent.col.share"), width: 104 },
          ...(props.hideToday ? [] : [{ title: props.todayLabel, width: 96 }]),
          { title: tr("usageHistory.byAgent.col.hitRate"), tip: tr("usageHistory.cacheHitTooltip"), width: 88 },
          { title: tr("usageHistory.byAgent.col.models"), width: 80 },
        ]}
        rows={props.rows}
        rowKey={(row) => row.agent}
        cells={(row) => [
          <>
            <Swatch color={AGENT_COLORS[row().agent]} />
            <TableText strong text={row().agent} />
          </>,
          <TableText text={formatCompactTokens(row().tokens)} />,
          <Share share={row().share} color={AGENT_COLORS[row().agent]} />,
          ...(props.hideToday ? [] : [<TableText quiet text={row().todayTokens > 0 ? formatCompactTokens(row().todayTokens) : NO_VALUE} />]),
          <TableText text={formatUsagePercent(cacheHitRate(row()))} />,
          <TableText quiet text={String(row().modelCount)} />,
        ]}
      />
    </View>
  );
}

export function ModelTable(props: { rows: readonly ModelUsage[]; order: readonly string[]; rangeLabel: string }): JSX.Element {
  const color = (row: ModelUsage) => modelColor(Math.max(0, props.order.indexOf(row.key)), isDark());
  return (
    <Table
      firstWidth={180}
      columns={[
        { title: tr("usageHistory.byModel.col.model") },
        { title: trVars("usageHistory.byModel.col.totalInRange", { range: props.rangeLabel }), width: 130 },
        { title: tr("usageHistory.byModel.col.share"), width: 100 },
        { title: tr("usageHistory.byModel.col.input"), width: 60 },
        { title: tr("usageHistory.byModel.col.output"), width: 60 },
        { title: tr("usageHistory.byModel.col.cacheRead"), width: 72 },
        { title: tr("usageHistory.byModel.col.cacheCreate"), width: 72 },
        { title: tr("usageHistory.byModel.col.hitRate"), tip: tr("usageHistory.cacheHitTooltip"), width: 80 },
      ]}
      rows={props.rows}
      rowKey={(row) => row.key}
      cells={(row) => [
        <>
          <Swatch color={color(row())} />
          <TableText strong text={formatShortModel(row().model)} />
          <View style={{ flexShrink: 0, borderWidth: 1, borderRadius: RADIUS.sm, borderColor: paint.border(), paddingHorizontal: 4, paddingVertical: 1 }}>
            <Text style={{ fontSize: FONT["11"], color: paint.tertiary() }}>{row().agent}</Text>
          </View>
        </>,
        <TableText text={formatCompactTokens(row().tokens)} />,
        <Share share={row().share} color={color(row())} />,
        <TableText text={formatCompactTokens(row().input)} />,
        <TableText text={formatCompactTokens(row().output)} />,
        <TableText text={formatCompactTokens(row().cacheRead)} />,
        <TableText text={formatCompactTokens(row().cacheCreate)} />,
        <TableText text={formatUsagePercent(cacheHitRate(row()))} />,
      ]}
    />
  );
}

/** A task found on this device opens; tasks of other devices, or deleted ones, only stand there. */
export function TaskTable(props: { rows: readonly PersonalUsageTaskRow[]; rangeLabel: string }): JSX.Element {
  const shown = (row: PersonalUsageTaskRow) => resolveUsageTaskDisplay(row, sessions(), messagesBySession(), capabilitiesByEngine());
  return (
    <Table
      testID="settings-usage-top-tasks"
      columns={[
        { title: tr("usageHistory.tasks.col.task") },
        { title: tr("usageHistory.tasks.col.model"), width: 110 },
        { title: tr("usageHistory.tasks.col.provider"), tip: tr("usageHistory.tasks.providerTooltip"), width: 80 },
        { title: tr("usageHistory.tasks.col.tokens"), tip: trVars("usageHistory.tasks.tokensTooltip", { range: props.rangeLabel }), width: 80 },
        { title: tr("usageHistory.tasks.col.context"), width: 84 },
        { title: tr("usageHistory.tasks.col.lastActive"), width: 84 },
      ]}
      rows={props.rows}
      rowKey={(row) => row.session_id}
      onPress={(row) => {
        const local = shown(row).localSession;
        if (!local) return undefined;
        return () => {
          selectSoloSession(local.id);
          closeSettings();
        };
      }}
      cells={(row, index) => [
        <>
          <View style={{ opacity: Math.max(0.35, 1 - index() * 0.14) }}>
            <Swatch color={themeColor("text-secondary", activeTheme().tokens.textSecondary)} />
          </View>
          <TableText strong text={shown(row()).title} />
        </>,
        <TableText quiet text={shown(row()).model} />,
        <TableText quiet text={shown(row()).provider} />,
        <TableText text={formatCompactTokens(row().total_tokens ?? 0)} />,
        <TableText quiet text={formatUsagePercent(shown(row()).contextRatio)} />,
        <TableText quiet text={formatSidebarRelativeTime(row().last_active_at, Date.now(), currentLocale() === "en-US" ? "en" : "zh-CN") || NO_VALUE} />,
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
// Members of the node
// ---------------------------------------------------------------------------

type NodeQuota = NodeUsageQuotaResult["members"][number];

export type NodeQuotaState = "unavailable" | "unlimited" | "limited";

export function nodeQuotaState(quota: NodeQuota | undefined): NodeQuotaState {
  if (!quota?.available || quota.token_quota_used === null) return "unavailable";
  if (!quota.token_quota_limit) return "unlimited";
  return quota.token_quota_resets_at === null ? "unavailable" : "limited";
}

export interface NodeMember {
  key: string;
  name: string;
  avatar: string | null;
  tokens: number;
  quota?: NodeQuota;
}

/** Everyone with usage or an allowance, the most used first; digital employees are not members. */
export function nodeMembers(
  history: NodeUsageHistoryResult | null,
  quotas: NodeUsageQuotaResult | null,
  range: UsageRange,
  today: string,
): NodeMember[] {
  const members = new Map<string, NodeMember>();
  for (const member of history?.members ?? []) {
    if (member.kind === "ai") continue;
    const tokens = member.daily.reduce((sum, point) => sum + (inRange(point.day, today, range) ? point.total_tokens : 0), 0);
    members.set(member.account_key, {
      key: member.account_key,
      name: member.name,
      avatar: (member.user_id && history?.avatars[member.user_id]) || null,
      tokens,
      quota: quotas?.members.find((quota) => quota.user_id === member.user_id),
    });
  }
  for (const quota of quotas?.members ?? []) {
    const known = members.get(quota.user_id);
    members.set(quota.user_id, {
      key: quota.user_id,
      name: quota.name,
      avatar: known?.avatar ?? history?.avatars[quota.user_id] ?? null,
      tokens: known?.tokens ?? 0,
      quota,
    });
  }
  return [...members.values()].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
}

function MemberQuota(props: { quota?: NodeQuota; showReset: boolean }): JSX.Element {
  const state = () => nodeQuotaState(props.quota);
  const limit = () => props.quota?.token_quota_limit ?? 1;
  const left = () => Math.max(0, limit() - (props.quota?.token_quota_used ?? 0));
  const percent = () => Math.round((left() / limit()) * 100);
  const reset = () => (props.showReset ? formatQuotaResetAt(props.quota?.token_quota_resets_at, Date.now()) : null);
  const fill = () => {
    const used = 100 - percent();
    const tokens = activeTheme().tokens;
    return used >= 90
      ? themeColor("quota-bar-crit", tokens.destructive)
      : used > 70
        ? themeColor("quota-bar-warn", tokens.warning)
        : themeColor("quota-bar-fill", tokens.textSecondary);
  };
  return (
    <If when={state() === "limited"} else={<TableText quiet text={tr(`nodeUsage.${state()}`)} />}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TableText text={`${left() > 0 ? formatCompactTokens(left()) : "0"} / ${formatCompactTokens(limit())}`} />
          </View>
          <View style={{ width: 40, height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: themeColor("quota-bar-track", paint.chip()) }}>
            <View style={{ width: Math.round(percent() * 0.4), height: 4, borderRadius: 2, backgroundColor: fill() }} />
          </View>
          <View style={{ width: 34, alignItems: "flex-end" }}>
            <Hint text={`${percent()}%`} />
          </View>
        </View>
        <If when={reset()}>{(time) => <Hint text={trVars("nodeUsage.resetsAt", { time: time() })} />}</If>
      </View>
    </If>
  );
}

export function MemberTable(props: { members: readonly NodeMember[]; total: number; hasHistory: boolean }): JSX.Element {
  const resets = () => [...new Set(props.members.flatMap(({ quota }) => (quota?.token_quota_resets_at ? [quota.token_quota_resets_at] : [])))];
  /** One time for all stands in the heading instead of every row. */
  const common = () => (resets().length === 1 ? formatQuotaResetAt(resets()[0], Date.now()) : null);
  const share = (member: NodeMember) => (props.total > 0 ? member.tokens / props.total : 0);
  return (
    <Table
      testID="settings-usage-node-members"
      columns={[
        { title: tr("nodeUsage.member") },
        { title: tr("nodeUsage.tokens"), width: 88 },
        { title: tr("nodeUsage.share"), width: 80 },
        {
          title: `${tr("nodeUsage.fiveHourQuota")}${common() ? `  ${trVars("nodeUsage.resetsAt", { time: common()! })}` : ""}`,
          width: 240,
          align: "left",
        },
      ]}
      rows={props.members}
      rowKey={(member) => member.key}
      cells={(member) => [
        <>
          <TeamAvatarBadge size="sm" kind="member" name={member().name} avatar={member().avatar} />
          <TableText text={member().name} />
        </>,
        <TableText text={props.hasHistory && member().tokens > 0 ? formatCompactTokens(member().tokens) : props.hasHistory ? "0" : NO_VALUE} />,
        <TableText quiet text={!props.hasHistory ? NO_VALUE : share(member()) > 0 && share(member()) < 0.001 ? "<0.1%" : formatUsagePercent(share(member()))} />,
        <MemberQuota quota={member().quota} showReset={!common()} />,
      ]}
    />
  );
}
