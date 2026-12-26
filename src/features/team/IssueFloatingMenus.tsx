/**
 * INPUT:  Active `TeamIssueDetail`, space catalog (statuses, members, employees, squads, quick actions),
 *         pinned items, and issue action callbacks (`onStartRename`, `onCreateSubIssue`, `onOpenBlockers`).
 * OUTPUT: Floating dropdown menus matching Electron 2.2.1 `IssueActionsMenu.tsx` & `InboxSnooze.tsx`:
 *         - `IssueMoreMenu`: Copy link with title, Copy ID, Rename, Status ▸, Priority ▸, Assignee ▸,
 *           Quick Actions ▸, Start Date ▸, Due Date ▸, Pin/Unpin, + Create sub-issue, Relations ▸,
 *           Archive/Unarchive, Delete issue.
 *         - `IssueSnoozeMenu`: 1h / 3h / 1d / 3d / 1w presets with target time + Return to inbox now.
 * POS:    Floating action popovers for `IssueDetailPane` (`src/features/team/`).
 */
import { Clipboard, Scroll, Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { pad2 } from "../../utils/values";
import {
  activeSpace,
  activeSpaceId,
  connectionMode,
  credentials,
  deleteIssue,
  postTeamComment,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { openCreateSubIssueDialog } from "../../state/createIssueDialogStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { spaceQuickActions, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { pinnedTeamItems, togglePinTeamItem } from "../../state/teamStore";
import { runQuickActionOnIssueAction } from "../../state/teamWaveCStore";
import { getSpaceCatalog } from "../../team/spaceCatalog";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueDetail, TeamIssueSummary, TeamStatusEntry } from "../../transport/types";
import { mayDeleteIssue } from "./issueListActions";
import { changeIssue, changeIssueAssignee } from "./issueChangeActions";
import { addDependency, addSubIssue, chooseParent, markDuplicate } from "./issueRelations";
import {
  formatSnoozePresetTime,
  localIsoDateFromNow,
  presetSnoozeTime,
  resolveIssueStatusLabel,
  SNOOZE_PRESETS,
} from "./issueActivityFormat";
import { validateCustomSnoozeUntil } from "./inboxModel";
import {
  formatTeamPriorityLabel,
  IssuePrioritySvgIcon,
  IssueStatusSvgIcon,
} from "./issueBoardStyleHelpers";
import { canArchiveIssue } from "./issueDetailModel";
import { TeamAvatarBadge } from "./TeamNavBits";
import { matchesText } from "../../utils/pinyin";

type SubMenuKind =
  | null
  | "status"
  | "priority"
  | "assignee"
  | "quickActions"
  | "startDate"
  | "dueDate"
  | "relations";

const FALLBACK_STATUSES: TeamStatusEntry[] = [
  { id: "backlog", key: "backlog", name: "Backlog", category: "unstarted", is_system: true, color: "#9ca3af" },
  { id: "todo", key: "todo", name: "Todo", category: "unstarted", is_system: true, color: "#6b7280" },
  { id: "in_progress", key: "in_progress", name: "In Progress", category: "started", is_system: true, color: "#f59e0b" },
  { id: "in_review", key: "in_review", name: "In Review", category: "started", is_system: true, color: "#22c55e" },
  { id: "blocked", key: "blocked", name: "Blocked", category: "started", is_system: true, color: "#ef4444" },
  { id: "done", key: "done", name: "Done", category: "done", is_system: true, color: "#3b82f6" },
  { id: "cancelled", key: "cancelled", name: "Cancelled", category: "closed", is_system: true, color: "#6b7280" },
];

const PRIORITIES: readonly TeamIssueSummary["priority"][] = ["none", "urgent", "high", "medium", "low"];

function MenuDivider() {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      style={{
        height: 1,
        marginVertical: 3,
        marginHorizontal: -SPACE["1.5"],
        backgroundColor: themeColor("border-default", tokens().borderSubtle),
      }}
    />
  );
}

/** Floating Electron-parity `IssueActionsMenu` with side flyout submenus. */
export function IssueMoreMenu(props: {
  issue: () => TeamIssueDetail;
  onCopyIdentifier: () => void;
  onStartRename?: () => void;
  onClose: () => void;
  flyoutSide?: "left" | "right";
}) {
  const tokens = () => activeTheme().tokens;
  const openSub = signal<SubMenuKind>(null);
  const assigneeSearch = signal("");

  const canMutateIssue = () => activeSpace()?.role !== "guest";
  const archiveAllowed = () => canMutateIssue() && canArchiveIssue(props.issue());
  const deleteAllowed = (): boolean => mayDeleteIssue(props.issue());
  const isPinned = () => pinnedTeamItems().some((p) => p.id === props.issue().id);
  const statusList = () => (spaceStatuses().length > 0 ? spaceStatuses() : FALLBACK_STATUSES);
  const activeQuickActions = () => spaceQuickActions().filter((a) => a.status === "active");

  const currentStatusKey = () => {
    const it = props.issue();
    if (it.status_key) return it.status_key;
    const hit = statusList().find((s) => s.name === it.status_name || s.key === it.status_name);
    return hit?.key ?? it.status_name;
  };

  const catalog = () => getSpaceCatalog(props.issue().space_id || activeSpaceId());
  const assigneeOptions = () => {
    const q = assigneeSearch().trim().toLowerCase();
    const cat = catalog();
    const all: Array<{
      key: string;
      kind: "none" | "member" | "employee" | "squad";
      id: string;
      name: string;
      avatar?: string | null;
      sub?: string;
    }> = [
      { key: "__none__", kind: "none", id: "", name: tr("team.issues.filter.noAssignee") },
      ...Object.values(cat.members).map((m) => ({
        key: `member:${m.id}`,
        kind: "member" as const,
        id: m.id,
        name: m.display_name || m.name,
        avatar: m.avatar_url,
      })),
      ...Object.values(cat.employees).map((e) => ({
        key: `employee:${e.id}`,
        kind: "employee" as const,
        id: e.id,
        name: e.display_name || e.name,
        avatar: e.avatar_url,
        sub: tr("team.mention.employee"),
      })),
      ...Object.values(cat.squads).map((s) => ({
        key: `squad:${s.id}`,
        kind: "squad" as const,
        id: s.id,
        name: s.name,
        sub: tr("team.mention.squad"),
      })),
    ];
    if (!q) return all;
    return all.filter((opt) => opt.kind === "none" || matchesText(opt.name, q));
  };

  async function applyPatch(patch: Parameters<typeof changeIssue>[1]): Promise<void> {
    props.onClose();
    await changeIssue(props.issue().id, patch);
  }

  function handleCopyTitleLink(): void {
    const it = props.issue();
    const sp = it.space_id || activeSpaceId();
    const label = [it.identifier, it.title].filter(Boolean).join(" ");
    const href = `beatrice://team/${encodeURIComponent(sp)}/issues/${encodeURIComponent(it.id)}`;
    const md = `[${label}](${href})`;
    void Clipboard.writeText(md).catch((err) => reportSilentError("team.issueDetail.copyTitleLink", err));
    showToast({ title: tr("team.detail.menu.titleLinkCopied"), tone: "info" });
    props.onClose();
  }

  function rowStyle(active = false) {
    return {
      height: 30,
      paddingHorizontal: SPACE["2"],
      borderRadius: RADIUS.md,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: SPACE["2"],
      backgroundColor: active ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
    };
  }

  function renderSubRow(opts: {
    testID: string;
    sub: SubMenuKind;
    icon?: IconName;
    customIcon?: unknown;
    label: string;
  }) {
    const active = () => openSub() === opts.sub;
    return (
      <Button
        testID={opts.testID}
        onPress={() => openSub.set(active() ? null : opts.sub)}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={rowStyle(active())}
      >
        <If when={Boolean(opts.customIcon)} else={<Icon name={opts.icon ?? "circle"} size={14} color={themeColor("text-secondary", tokens().textSecondary)} />}>
          {opts.customIcon as never}
        </If>
        <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
          {opts.label}
        </Text>
        <Icon name="chevron-right" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
      </Button>
    );
  }

  function renderDateFlyout(field: "start_date" | "due_date") {
    const hasCurrent = () => Boolean(props.issue()[field]);
    return (
      <View style={{ gap: 2 }}>
        {(
          [
            ["today", 0],
            ["tomorrow", 1],
            ["nextWeek", 7],
          ] as const
        ).map(([k, offset]) => (
          <Button
            testID={`team-issue-menu-${field}-${k}`}
            onPress={() => void applyPatch({ [field]: localIsoDateFromNow(offset) })}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={rowStyle()}
          >
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr(`team.detail.menu.${k}`)}
            </Text>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {localIsoDateFromNow(offset)}
            </Text>
          </Button>
        ))}
        <If when={hasCurrent()}>
          <MenuDivider />
          <Button
            testID={`team-issue-menu-${field}-clear`}
            onPress={() => void applyPatch({ [field]: null })}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={rowStyle()}
          >
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.detail.menu.clearDate")}
            </Text>
          </Button>
        </If>
      </View>
    );
  }

  const flyoutPanel = () => (
    <If when={openSub() !== null}>
      <View
        testID={`team-issue-menu-sub-${openSub() ?? ""}`}
        style={{
          width: openSub() === "assignee" ? 236 : 196,
          maxHeight: 360,
          padding: SPACE["1.5"],
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("popover", tokens().surfaceElevated),
          boxShadow: themeShadow("menu"),
          overflow: "hidden",
        }}
      >
        <If when={openSub() === "status"}>
          <Scroll style={{ maxHeight: 340 }} contentStyle={{ gap: 2 }}>
            <Each of={statusList()} key={(s) => s.key || s.id}>
              {(st) => {
                const stKey = () => st().key ?? st().name;
                const label = () => resolveIssueStatusLabel(st().key, st().name, statusList());
                const selected = () => stKey() === currentStatusKey() || st().name === props.issue().status_name;
                return (
                  <Button
                    testID={`team-issue-menu-status-${stKey()}`}
                    onPress={() => void applyPatch({ status: stKey(), status_name: label() })}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={rowStyle(selected())}
                  >
                    <IssueStatusSvgIcon
                      statusKey={st().key}
                      statusCategory={st().category}
                      color={st().color}
                      size={14}
                    />
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                      {label()}
                    </Text>
                    <If when={selected()}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </Scroll>
        </If>

        <If when={openSub() === "priority"}>
          <View style={{ gap: 2 }}>
            {PRIORITIES.map((p) => {
              const selected = () => props.issue().priority === p;
              return (
                <Button
                  testID={`team-issue-menu-priority-${p}`}
                  onPress={() => void applyPatch({ priority: p })}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={rowStyle(selected())}
                >
                  <IssuePrioritySvgIcon priority={p} size={14} />
                  <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {formatTeamPriorityLabel(p)}
                  </Text>
                  <If when={selected()}>
                    <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                  </If>
                </Button>
              );
            })}
          </View>
        </If>

        <If when={openSub() === "assignee"}>
          <View style={{ gap: SPACE["1.5"], maxHeight: 340 }}>
            <Input
              autoCorrect={false}
              testID="team-issue-menu-assignee-search"
              value={assigneeSearch()}
              placeholder={tr("team.create.searchPlaceholder")}
              onChange={({ value }) => assigneeSearch.set(value)}
              style={{
                height: 28,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            />
            <Scroll style={{ maxHeight: 296 }} contentStyle={{ gap: 2 }}>
              <Each of={assigneeOptions()} key={(opt) => opt.key}>
                {(opt) => {
                  const selected = () => {
                    const it = props.issue();
                    if (opt().kind === "none") return !it.assignee_id;
                    return it.assignee_id === opt().id && (it.assignee_type ?? "member") === opt().kind;
                  };
                  return (
                    <Button
                      testID={`team-issue-menu-assignee-${opt().key}`}
                      onPress={async () => {
                        const { kind, id, name } = opt();
                        props.onClose();
                        if (kind === "none") await changeIssueAssignee(props.issue().id, "", "member", "");
                        else await changeIssueAssignee(props.issue().id, id, kind, name);
                      }}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={rowStyle(selected())}
                    >
                      <If
                        when={opt().kind === "none"}
                        else={
                          <TeamAvatarBadge
                            name={opt().name}
                            avatar={opt().avatar}
                            kind={opt().kind === "employee" ? "employee" : opt().kind === "squad" ? "squad" : "member"}
                            size="sm"
                          />
                        }
                      >
                        <Icon name="circle-user" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                      </If>
                      <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                        {opt().name}
                      </Text>
                      <If when={Boolean(opt().sub)}>
                        <Text style={{ fontSize: FONT["10"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {opt().sub}
                        </Text>
                      </If>
                      <If when={selected()}>
                        <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                      </If>
                    </Button>
                  );
                }}
              </Each>
            </Scroll>
          </View>
        </If>

        <If when={openSub() === "quickActions"}>
          <Scroll style={{ maxHeight: 300 }} contentStyle={{ gap: 2 }}>
            <Each of={activeQuickActions()} key={(a) => a.id}>
              {(act) => (
                <Button
                  testID={`team-issue-menu-qa-${act().id}`}
                  onPress={async () => {
                    props.onClose();
                    try {
                      await runQuickActionOnIssueAction({
                        mode: connectionMode(),
                        creds: credentials(),
                        issueId: props.issue().id,
                        quickActionId: act().id,
                        quickActionName: act().name,
                        refreshToken: refreshCurrentCredentials,
                        onDemoComment: (text) => void postTeamComment(text, { issueId: props.issue().id }),
                      });
                      showToast({ title: act().name, tone: "info" });
                    } catch (err) {
                      reportSilentError("team.issueMenu.quickAction", err);
                      showToast({
                        title: err instanceof Error ? err.message : tr("team.detail.saveFailed"),
                        tone: "error",
                      });
                    }
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={rowStyle()}
                >
                  <Icon name="zap" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                    {act().name}
                  </Text>
                </Button>
              )}
            </Each>
          </Scroll>
        </If>

        <If when={openSub() === "startDate"}>{renderDateFlyout("start_date")}</If>
        <If when={openSub() === "dueDate"}>{renderDateFlyout("due_date")}</If>

        <If when={openSub() === "relations"}>
          <View style={{ gap: 2 }}>
            <Button
              testID="team-issue-menu-rel-blocker"
              onPress={() => {
                props.onClose();
                void addDependency(props.issue());
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={rowStyle()}
            >
              <Icon name="network" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("teamIssues.blocked.addDependency")}
              </Text>
            </Button>
            <Button
              testID="team-issue-menu-rel-parent"
              onPress={() => {
                props.onClose();
                void chooseParent(props.issue());
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={rowStyle()}
            >
              <Icon name="arrow-up" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("teamIssues.menu.setParent")}
              </Text>
            </Button>
            <If when={Boolean(props.issue().parent_issue_id)}>
              <Button
                testID="team-issue-menu-rel-remove-parent"
                onPress={() => void applyPatch({ parent_id: null })}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={rowStyle()}
              >
                <Icon name="x" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.detail.removeParent")}
                </Text>
              </Button>
            </If>
            <Button
              testID="team-issue-menu-rel-child"
              onPress={() => {
                props.onClose();
                void addSubIssue(props.issue());
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={rowStyle()}
            >
              <Icon name="arrow-down" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("teamIssues.menu.addSubIssue")}
              </Text>
            </Button>
            <Button
              testID="team-issue-menu-rel-duplicate"
              onPress={() => {
                props.onClose();
                void markDuplicate(props.issue());
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={rowStyle()}
            >
              <Icon name="copy" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("teamIssues.menu.markDuplicate")}
              </Text>
            </Button>
          </View>
        </If>
      </View>
    </If>
  );

  const flyoutOnLeft = () => (props.flyoutSide ?? "left") === "left";

  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["1.5"] }}>
      <If when={flyoutOnLeft()}>{flyoutPanel()}</If>
      <View
        testID="team-issue-more-menu"
        style={{
          width: 218,
          padding: SPACE["1.5"],
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("popover", tokens().surfaceElevated),
          boxShadow: themeShadow("menu"),
          gap: 2,
        }}
      >
        <Button
          testID="team-issue-copy-title-link-btn"
          onPress={handleCopyTitleLink}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={rowStyle()}
        >
          <Icon name="copy" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.detail.menu.copyTitleLink")}
          </Text>
        </Button>

        <Button
          testID="team-issue-copy-id-btn"
          onPress={() => {
            props.onCopyIdentifier();
            props.onClose();
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={rowStyle()}
        >
          <Icon name="link" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.detail.copyIdentifier")}
          </Text>
        </Button>

        <If when={canMutateIssue()}>
          <Button
            testID="team-issue-rename-btn"
            onPress={() => {
              props.onClose();
              props.onStartRename?.();
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={rowStyle()}
          >
            <Icon name="pencil" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.detail.menu.rename")}
            </Text>
          </Button>

          <MenuDivider />

          {renderSubRow({
            testID: "team-issue-menu-status",
            sub: "status",
            customIcon: (
              <IssueStatusSvgIcon
                statusKey={props.issue().status_key}
                statusCategory={props.issue().status_category}
                size={14}
              />
            ),
            label: tr("team.issues.filter.status"),
          })}
          {renderSubRow({
            testID: "team-issue-menu-priority",
            sub: "priority",
            customIcon: <IssuePrioritySvgIcon priority={props.issue().priority} size={14} />,
            label: tr("team.issues.filter.priority"),
          })}
          {renderSubRow({
            testID: "team-issue-menu-assignee",
            sub: "assignee",
            icon: "circle-user",
            label: tr("team.issues.filter.assignee"),
          })}
          <If when={activeQuickActions().length > 0}>
            {renderSubRow({
              testID: "team-issue-menu-quickactions",
              sub: "quickActions",
              icon: "zap",
              label: tr("team.detail.sidebar.quickActions"),
            })}
          </If>
          {renderSubRow({
            testID: "team-issue-menu-startdate",
            sub: "startDate",
            icon: "calendar-days",
            label: tr("team.create.startDate"),
          })}
          {renderSubRow({
            testID: "team-issue-menu-duedate",
            sub: "dueDate",
            icon: "calendar",
            label: tr("team.create.dueDate"),
          })}

          <MenuDivider />

          <Button
            testID="team-issue-menu-pin"
            onPress={() => {
              props.onClose();
              void togglePinTeamItem(
                {
                  id: props.issue().id,
                  identifier: props.issue().identifier,
                  title: props.issue().title,
                  item_type: "issue",
                },
                {
                  mode: connectionMode(),
                  creds: credentials(),
                  spaceId: props.issue().space_id || activeSpaceId(),
                  refreshToken: refreshCurrentCredentials,
                },
              );
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={rowStyle()}
          >
            <Icon name={isPinned() ? "pin-off" : "pin"} size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {isPinned() ? tr("team.detail.unpin") : tr("team.detail.pin")}
            </Text>
          </Button>

          <MenuDivider />

          <Button
            testID="team-issue-menu-create-subissue"
            onPress={() => {
              const it = props.issue();
              props.onClose();
              openCreateSubIssueDialog(it);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={rowStyle()}
          >
            <Icon name="plus" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.detail.menu.createSubIssue")}
            </Text>
          </Button>

          {renderSubRow({
            testID: "team-issue-menu-relations",
            sub: "relations",
            icon: "network",
            label: tr("team.detail.menu.relations"),
          })}

          <MenuDivider />

          <Button
            testID="team-issue-archive-btn"
            disabled={!archiveAllowed()}
            tooltip={!archiveAllowed() ? beatriceTooltip(tr("team.detail.archiveTerminalOnly")) : undefined}
            onPress={async () => {
              if (!archiveAllowed()) return;
              await applyPatch({ archived: !props.issue().archived_at });
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              ...rowStyle(),
              opacity: archiveAllowed() ? 1 : 0.45,
            }}
          >
            <Icon
              name={props.issue().archived_at ? "archive-restore" : "archive"}
              size={14}
              color={themeColor("text-secondary", tokens().textSecondary)}
            />
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {props.issue().archived_at ? tr("team.detail.unarchive") : tr("team.detail.archive")}
            </Text>
          </Button>

          <Button
            testID="team-issue-delete-btn"
            disabled={!deleteAllowed()}
            tooltip={!deleteAllowed() ? beatriceTooltip(tr("team.detail.deleteRestricted"), undefined, "top") : undefined}
            onPress={async () => {
              if (!deleteAllowed()) return;
              props.onClose();
              const target = props.issue();
              const ok = await requestConfirm({
                testID: "confirm-dialog",
                title: tr("team.detail.deleteTitle"),
                description: tr("team.detail.deleteDescription"),
                destructive: true,
              });
              if (!ok) return;
              const deleted = await deleteIssue(target.id);
              if (deleted) {
                showToast({ title: trVars("team.detail.deleted", { id: target.identifier }), tone: "info" });
              }
            }}
            hoverStyle={deleteAllowed() ? { backgroundColor: themeColor("error-bg", tokens().surfaceHover) } : undefined}
            style={{
              ...rowStyle(),
              opacity: deleteAllowed() ? 1 : 0.45,
            }}
          >
            <Icon name="trash-2" size={14} color={themeColor("destructive", tokens().destructive)} />
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("destructive", tokens().destructive) }}>
              {tr("team.detail.delete")}
            </Text>
          </Button>
        </If>
      </View>
      <If when={!flyoutOnLeft()}>{flyoutPanel()}</If>
    </View>
  );
}

/** Floating Electron-parity `InboxSnoozeMenu` popover with 1h/3h/1d/3d/1w presets, Custom time & Return now. */
export function IssueSnoozeMenu(props: {
  snoozedUntil: () => string | null;
  onSelect: (until: string | null) => void;
  onClose: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const now = new Date();
  const customMode = signal(false);
  const defaultCustomDate = () => {
    const t = new Date(Date.now() + 24 * 3600 * 1000);
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
  };
  const customDate = signal(defaultCustomDate());
  const customTime = signal("09:00");
  const customError = signal<string | null>(null);

  const submitCustom = () => {
    const d = customDate().trim();
    const t = customTime().trim() || "09:00";
    const parsed = new Date(`${d}T${t}:00`);
    const v = validateCustomSnoozeUntil(parsed);
    if (!v.ok) {
      customError.set(
        v.reason === "too_soon"
          ? tr("team.inbox.snooze.errorTooSoon")
          : v.reason === "too_far"
            ? tr("team.inbox.snooze.errorTooFar")
            : tr("team.inbox.snooze.errorInvalid"),
      );
      return;
    }
    customError.set(null);
    props.onClose();
    props.onSelect(v.iso);
  };

  return (
    <View
      testID="team-issue-snooze-menu"
      style={{
        width: 244,
        padding: SPACE["1.5"],
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("popover", tokens().surfaceElevated),
        boxShadow: themeShadow("menu"),
        gap: 2,
      }}
    >
      <Text
        style={{
          fontSize: FONT["11"],
          fontWeight: WEIGHT.medium,
          color: themeColor("text-tertiary", tokens().textTertiary),
          paddingHorizontal: SPACE["2"],
          paddingVertical: SPACE["1"],
        }}
      >
        {props.snoozedUntil() ? tr("team.inbox.snooze.change") : tr("team.inbox.snooze.action")}
      </Text>
      {SNOOZE_PRESETS.map((preset) => {
        const targetIso = presetSnoozeTime(now, preset.hours, preset.days);
        return (
          <Button
            testID={`team-issue-snooze-preset-${preset.key}`}
            onPress={() => {
              props.onClose();
              props.onSelect(targetIso);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 30,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["2"],
            }}
          >
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr(`team.inbox.snooze.${preset.key}`)}
            </Text>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {formatSnoozePresetTime(targetIso)}
            </Text>
          </Button>
        );
      })}
      <MenuDivider />
      <If
        when={customMode()}
        else={
          <Button
            testID="team-issue-snooze-custom-open"
            onPress={() => {
              customError.set(null);
              customMode.set(true);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 30,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
            }}
          >
            <Icon name="calendar" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.inbox.snooze.custom")}
            </Text>
          </Button>
        }
      >
        <View testID="team-issue-snooze-custom-form" style={{ padding: SPACE["1.5"], gap: SPACE["1.5"] }}>
          <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
            <Input
              autoCorrect={false}
              testID="team-issue-snooze-custom-date"
              value={customDate()}
              placeholder={tr("team.inbox.snooze.customDate")}
              onChange={({ value }) => {
                customDate.set(value);
                customError.set(null);
              }}
              style={{
                flex: 1,
                height: 28,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                fontSize: FONT["11"],
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            />
            <Input
              autoCorrect={false}
              testID="team-issue-snooze-custom-time"
              value={customTime()}
              placeholder={tr("team.inbox.snooze.customTime")}
              onChange={({ value }) => {
                customTime.set(value);
                customError.set(null);
              }}
              style={{
                width: 68,
                height: 28,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                fontSize: FONT["11"],
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            />
          </View>
          <If when={Boolean(customError())}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
              {customError() ?? ""}
            </Text>
          </If>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["1.5"] }}>
            <Button
              testID="team-issue-snooze-custom-cancel"
              onPress={() => customMode.set(false)}
              style={{ height: 26, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.sm, justifyContent: "center" }}
            >
              <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("common.cancel")}
              </Text>
            </Button>
            <Button
              testID="team-issue-snooze-custom-submit"
              onPress={submitCustom}
              style={{
                height: 26,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.sm,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.inbox.snooze.customApply")}
              </Text>
            </Button>
          </View>
        </View>
      </If>
      <If when={Boolean(props.snoozedUntil())}>
        <MenuDivider />
        <Button
          testID="team-issue-snooze-return-now"
          onPress={() => {
            props.onClose();
            props.onSelect(null);
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 30,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <Icon name="rotate-ccw" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.inbox.snooze.returnNow")}
          </Text>
        </Button>
      </If>
    </View>
  );
}
