/**
 * INPUT:  Active space statuses, members, employees, squads, projects, issues, and labels.
 * OUTPUT: 7 mutually-exclusive field picker popovers for `CreateIssueDialog` matching Electron 2.2.1
 *         (`#77` Status grouped 4-stage, `#78` Priority 5-item, `#79` Assignee Members+Employees,
 *         `#80` Project, `#81` Parent Issue, `#82` Labels + 6-week Calendar Date Picker).
 * POS:    Team Create Issue field pickers (`src/features/team/`).
 */
import { Scroll, Text, View, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppPopover } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type {
  TeamEmployeeDetail,
  TeamIssueSummary,
  TeamLabelEntry,
  TeamProjectDetail,
  TeamSpaceMember,
  TeamSquadDetail,
  TeamStatusEntry,
} from "../../transport/types";
import { IssuePrioritySvgIcon, IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { MonthCalendar } from "./MonthCalendar";
import { TeamAvatarBadge } from "./TeamNavBits";
import { matchesText } from "../../utils/pinyin";
import { localizedStatusName } from "./statusNames";
import { ProjectIcon } from "./ProjectIcon";

export type CreatePickerId =
  | "status"
  | "priority"
  | "assignee"
  | "project"
  | "parent"
  | "label"
  | "startDate"
  | "dueDate";

export interface CreateAssigneeValue {
  type: "member" | "employee" | "squad";
  id: string;
  name: string;
}

export interface CreateStatusChoice {
  key: string;
  name: string;
  category: "unstarted" | "started" | "done" | "closed";
  color?: string | null;
}

const DEFAULT_STATUS_CHOICES: readonly CreateStatusChoice[] = [
  { key: "backlog", name: "待规划", category: "unstarted", color: "#9ca3af" },
  { key: "todo", name: "待办", category: "unstarted", color: "#6b7280" },
  { key: "in_progress", name: "进行中", category: "started", color: "#f59e0b" },
  { key: "in_review", name: "待验收", category: "started", color: "#22c55e" },
  { key: "blocked", name: "受阻", category: "started", color: "#ef4444" },
  { key: "done", name: "已完成", category: "done", color: "#3b82f6" },
  { key: "cancelled", name: "已取消", category: "closed", color: "#6b7280" },
];

const STAGE_ORDER: ReadonlyArray<{ id: CreateStatusChoice["category"]; labelKey: string }> = [
  { id: "unstarted", labelKey: "team.create.stageUnstarted" },
  { id: "started", labelKey: "team.create.stageStarted" },
  { id: "done", labelKey: "team.create.stageDone" },
  { id: "closed", labelKey: "team.create.stageClosed" },
];

const PRIORITIES: readonly TeamIssueSummary["priority"][] = ["urgent", "high", "medium", "low", "none"];

function normalizeStage(cat?: string | null, key?: string): CreateStatusChoice["category"] {
  const c = (cat ?? "").toLowerCase();
  const k = (key ?? "").toLowerCase();
  if (c === "done" || c === "completed" || k === "done") return "done";
  if (c === "closed" || c === "cancelled" || c === "canceled" || k === "cancelled") return "closed";
  if (c === "started" || k === "in_progress" || k === "in_review" || k === "blocked") return "started";
  return "unstarted";
}

export function resolveCreateStatusChoices(statuses: readonly TeamStatusEntry[]): CreateStatusChoice[] {
  if (statuses.length === 0) {
    return DEFAULT_STATUS_CHOICES.map((s) => ({
      ...s,
      name: tr(`team.issues.status.${s.key}`),
    }));
  }
  const seen = new Set<string>();
  const out: CreateStatusChoice[] = [];
  for (const s of statuses) {
    const key = (s.key ?? s.name).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      name: localizedStatusName(s, key),
      category: normalizeStage(s.category, key),
      color: s.color ?? null,
    });
  }
  return out;
}

function PickerTriggerPill(props: {
  testID: string;
  active: boolean;
  muted?: boolean;
  label: string;
  icon: unknown;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <Button
      testID={props.testID}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{
        height: 28,
        paddingHorizontal: SPACE["2"],
        borderRadius: RADIUS.md,
        backgroundColor: props.active ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1.5"],
        flexShrink: 0,
      }}
    >
      {props.icon as never}
      <Text
        style={{
          fontSize: FONT["13"],
          color: props.muted
            ? themeColor("text-secondary", tokens().textSecondary)
            : themeColor("text-primary", tokens().textPrimary),
          maxWidth: 132,
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.label}
      </Text>
    </Button>
  );
}

function PickerSearchBox(props: {
  testID: string;
  value: string;
  onChange: (val: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View style={{ padding: SPACE["2"], paddingBottom: SPACE["1.5"] }}>
      <Input
        autoCorrect={false}
        testID={props.testID}
        value={props.value}
        placeholder={tr("team.create.searchPlaceholder")}
        onChange={({ value }) => props.onChange(value)}
        style={{
          height: 30,
          paddingHorizontal: SPACE["2.5"],
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface", tokens().surface),
          fontSize: FONT["13"],
          color: themeColor("text-primary", tokens().textPrimary),
          placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
        }}
      />
    </View>
  );
}

function PriorityIconBadge(props: { priority: TeamIssueSummary["priority"] }) {
  return <IssuePrioritySvgIcon priority={props.priority} size={14} />;
}

/** #77: Grouped 4-stage searchable status popover opening upward. */
export function CreateStatusPicker(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: string;
  statuses: readonly CreateStatusChoice[];
  projectName?: string | null;
  onSelect: (statusKey: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const query = signal("");
  const current = () =>
    props.statuses.find((s) => s.key === props.value) ??
    props.statuses.find((s) => s.key === "todo") ??
    props.statuses[0];
  const filtered = () => {
    const q = query().trim().toLowerCase();
    if (!q) return props.statuses;
    return props.statuses.filter((s) => matchesText(s.name, q) || s.key.includes(q));
  };
  const grouped = () =>
    STAGE_ORDER.map((stage) => ({
      ...stage,
      items: filtered().filter((s) => s.category === stage.id),
    })).filter((g) => g.items.length > 0);

  return (
    <AppPopover
      open={props.open}
      onOpenChange={({ open }) => {
        props.onOpenChange(open);
        if (!open) query.set("");
      }}
      placement="top"
      align="start"
      popupStyle={{ width: 252, padding: 0, overflow: "hidden" }}
      trigger={
        <PickerTriggerPill
          testID="team-new-issue-target-status"
          active={props.open}
          label={current()?.name ?? tr("team.issues.status.todo")}
          icon={
            <IssueStatusSvgIcon
              statusKey={current()?.key}
              statusCategory={current()?.category}
              color={current()?.color}
              size={14}
            />
          }
        />
      }
    >
      <View testID="team-new-issue-status-popover" style={{ paddingBottom: SPACE["1.5"] }}>
        <PickerSearchBox testID="team-new-issue-status-search" value={query()} onChange={(v) => query.set(v)} />
        <Text
          style={{
            paddingHorizontal: SPACE["3"],
            paddingBottom: SPACE["1.5"],
            fontSize: FONT["11"],
            color: themeColor("text-tertiary", tokens().textTertiary),
          }}
        >
          {props.projectName
            ? trVars("team.create.projectWorkflowHint", { project: props.projectName })
            : tr("team.create.defaultWorkflowHint")}
        </Text>
        <Scroll style={{ maxHeight: 360 }} contentStyle={{ paddingHorizontal: SPACE["1.5"], gap: SPACE["1"] }}>
          <If
            when={grouped().length > 0}
            else={
              <Text style={{ padding: SPACE["2.5"], fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.create.noMatches")}
              </Text>
            }
          >
            <Each of={grouped()} key={(g) => g.id}>
              {(g) => (
                <View style={{ gap: 1 }}>
                  <Text
                    style={{
                      paddingHorizontal: SPACE["2"],
                      paddingTop: SPACE["1"],
                      paddingBottom: 2,
                      fontSize: FONT["11"],
                      color: themeColor("text-tertiary", tokens().textTertiary),
                    }}
                  >
                    {tr(g().labelKey)}
                  </Text>
                  <Each of={g().items} key={(s) => s.key}>
                    {(s) => {
                      const active = () => s().key === props.value;
                      return (
                        <Button
                          testID={`team-new-issue-status-${s().key}`}
                          onPress={() => {
                            props.onSelect(s().key);
                            props.onOpenChange(false);
                          }}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{
                            height: 32,
                            paddingHorizontal: SPACE["2"],
                            borderRadius: RADIUS.md,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE["2"],
                          }}
                        >
                          <IssueStatusSvgIcon
                            statusKey={s().key}
                            statusCategory={s().category}
                            color={s().color}
                            size={14}
                          />
                          <Text
                            style={{
                              flex: 1,
                              fontSize: FONT["13"],
                              color: themeColor("text-primary", tokens().textPrimary),
                              numberOfLines: 1,
                            }}
                          >
                            {s().name}
                          </Text>
                          <If when={active()}>
                            <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                          </If>
                        </Button>
                      );
                    }}
                  </Each>
                </View>
              )}
            </Each>
          </If>
        </Scroll>
      </View>
    </AppPopover>
  );
}

/** #78: 5-row Priority picker popover opening downward. */
export function CreatePriorityPicker(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: TeamIssueSummary["priority"];
  onSelect: (p: TeamIssueSummary["priority"]) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <AppPopover
      open={props.open}
      onOpenChange={({ open }) => props.onOpenChange(open)}
      placement="bottom"
      align="start"
      popupStyle={{ width: 248, padding: SPACE["1.5"], gap: 2 }}
      trigger={
        <PickerTriggerPill
          testID="team-new-issue-priority-trigger"
          active={props.open}
          muted={props.value === "none"}
          label={tr(`team.inbox.priority.${props.value}`)}
          icon={<PriorityIconBadge priority={props.value} />}
        />
      }
    >
      <View testID="team-new-issue-priority-popover" style={{ gap: 2 }}>
        <Each of={PRIORITIES} key={(p) => p}>
          {(p) => {
            const active = () => props.value === p();
            return (
              <Button
                testID={`team-new-issue-prio-${p()}`}
                onPress={() => {
                  props.onSelect(p());
                  props.onOpenChange(false);
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 34,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.md,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2.5"],
                }}
              >
                <PriorityIconBadge priority={p()} />
                <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr(`team.inbox.priority.${p()}`)}
                </Text>
                <If when={active()}>
                  <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                </If>
              </Button>
            );
          }}
        </Each>
      </View>
    </AppPopover>
  );
}

/** #79: Searchable Assignee picker grouped by Members / Digital Employees / Squads opening upward. */
export function CreateAssigneePicker(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: CreateAssigneeValue | null;
  members: readonly TeamSpaceMember[];
  employees: readonly TeamEmployeeDetail[];
  squads: readonly TeamSquadDetail[];
  onSelect: (next: CreateAssigneeValue | null) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const query = signal("");
  const qNorm = () => query().trim().toLowerCase();

  const filteredMembers = () =>
    props.members.filter((m) => {
      const name = (m.display_name || m.username).toLowerCase();
      return !qNorm() || name.includes(qNorm());
    });
  const filteredEmployees = () =>
    props.employees.filter((e) => {
      if (e.status === "archived") return false;
      const name = (e.display_name || e.name).toLowerCase();
      return !qNorm() || name.includes(qNorm());
    });
  const filteredSquads = () =>
    props.squads.filter((s) => !s.archived_at && (!qNorm() || matchesText(s.name, qNorm())));

  return (
    <AppPopover
      open={props.open}
      onOpenChange={({ open }) => {
        props.onOpenChange(open);
        if (!open) query.set("");
      }}
      placement="top"
      align="start"
      popupStyle={{ width: 252, padding: 0, overflow: "hidden" }}
      trigger={
        <PickerTriggerPill
          testID="team-new-issue-assignee-trigger"
          active={props.open}
          muted={!props.value}
          label={props.value ? props.value.name : tr("team.issues.filter.noAssignee")}
          icon={
            props.value ? (
              <TeamAvatarBadge
                name={props.value.name}
                kind={props.value.type === "employee" ? "employee" : "member"}
                size="sm"
              />
            ) : (
              <Icon name="circle-user" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
            )
          }
        />
      }
    >
      <View testID="team-new-issue-assignee-popover" style={{ paddingBottom: SPACE["1.5"] }}>
        <PickerSearchBox testID="team-new-issue-assignee-search" value={query()} onChange={(v) => query.set(v)} />
        <Scroll style={{ maxHeight: 280 }} contentStyle={{ paddingHorizontal: SPACE["1.5"], gap: 2 }}>
          <Button
            testID="team-new-issue-assignee-none"
            onPress={() => {
              props.onSelect(null);
              props.onOpenChange(false);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
            }}
          >
            <Icon name="circle-user" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.issues.filter.noAssignee")}
            </Text>
            <If when={!props.value}>
              <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
            </If>
          </Button>

          <If when={filteredMembers().length > 0}>
            <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.create.groupMembers")}
            </Text>
            <Each of={filteredMembers()} key={(m) => m.user_id}>
              {(m) => {
                const name = () => m().display_name || m().username;
                const active = () => props.value?.type === "member" && props.value.id === m().user_id;
                return (
                  <Button
                    testID={`team-new-issue-assignee-member-${m().user_id}`}
                    onPress={() => {
                      props.onSelect({ type: "member", id: m().user_id, name: name() });
                      props.onOpenChange(false);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <TeamAvatarBadge name={name()} kind="member" size="sm" />
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                      {name()}
                    </Text>
                    <If when={active()}>
                      <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </If>

          <If when={filteredEmployees().length > 0}>
            <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.create.groupEmployees")}
            </Text>
            <Each of={filteredEmployees()} key={(e) => e.id}>
              {(e) => {
                const name = () => e().display_name || e().name;
                const active = () => props.value?.type === "employee" && props.value.id === e().id;
                return (
                  <Button
                    testID={`team-new-issue-assignee-emp-${e().id}`}
                    onPress={() => {
                      props.onSelect({ type: "employee", id: e().id, name: name() });
                      props.onOpenChange(false);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <TeamAvatarBadge name={name()} kind="employee" size="sm" />
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                      {name()}
                    </Text>
                    <If when={active()}>
                      <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </If>

          <If when={filteredSquads().length > 0}>
            <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.create.groupSquads")}
            </Text>
            <Each of={filteredSquads()} key={(s) => s.id}>
              {(s) => {
                const active = () => props.value?.type === "squad" && props.value.id === s().id;
                return (
                  <Button
                    testID={`team-new-issue-assignee-squad-${s().id}`}
                    onPress={() => {
                      props.onSelect({ type: "squad", id: s().id, name: s().name });
                      props.onOpenChange(false);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <Icon name="users" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                      {s().name}
                    </Text>
                    <If when={active()}>
                      <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </If>
        </Scroll>
      </View>
    </AppPopover>
  );
}

/** #80: Searchable Project picker opening downward. */
export function CreateProjectPicker(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: string | null;
  projects: readonly TeamProjectDetail[];
  onSelect: (projectId: string | null) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const query = signal("");
  const current = () => props.projects.find((p) => p.id === props.value) ?? null;
  const filtered = () => {
    const q = query().trim().toLowerCase();
    return q ? props.projects.filter((p) => matchesText(p.name, q)) : props.projects;
  };

  return (
    <AppPopover
      open={props.open}
      onOpenChange={({ open }) => {
        props.onOpenChange(open);
        if (!open) query.set("");
      }}
      placement="bottom"
      align="start"
      popupStyle={{ width: 252, padding: 0, overflow: "hidden" }}
      trigger={
        <PickerTriggerPill
          testID="team-new-issue-project-trigger"
          active={props.open}
          muted={!current()}
          label={current()?.name ?? tr("team.issues.filter.noProject")}
          icon={<ProjectIcon value={current()?.icon} size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />}
        />
      }
    >
      <View testID="team-new-issue-project-popover" style={{ paddingBottom: SPACE["1.5"] }}>
        <PickerSearchBox testID="team-new-issue-project-search" value={query()} onChange={(v) => query.set(v)} />
        <Scroll style={{ maxHeight: 240 }} contentStyle={{ paddingHorizontal: SPACE["1.5"], gap: 2 }}>
          <Button
            testID="team-new-issue-project-none"
            onPress={() => {
              props.onSelect(null);
              props.onOpenChange(false);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
            }}
          >
            <ProjectIcon size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.issues.filter.noProject")}
            </Text>
            <If when={!props.value}>
              <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
            </If>
          </Button>
          <Each of={filtered()} key={(p) => p.id}>
            {(p) => {
              const active = () => props.value === p().id;
              return (
                <Button
                  testID={`team-new-issue-project-${p().id}`}
                  onPress={() => {
                    props.onSelect(p().id);
                    props.onOpenChange(false);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 32,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.md,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["2"],
                  }}
                >
                  <ProjectIcon value={p().icon} size={14} />
                  <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                    {p().name}
                  </Text>
                  <If when={active()}>
                    <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                  </If>
                </Button>
              );
            }}
          </Each>
        </Scroll>
      </View>
    </AppPopover>
  );
}

/** #81: Searchable Parent Issue picker opening downward. */
export function CreateParentPicker(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: string | null;
  issues: readonly TeamIssueSummary[];
  onSelect: (parentId: string | null) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const query = signal("");
  const current = () => props.issues.find((i) => i.id === props.value) ?? null;
  const filtered = () => {
    const q = query().trim().toLowerCase();
    return q
      ? props.issues.filter(
          (i) => i.identifier.toLowerCase().includes(q) || i.title.toLowerCase().includes(q),
        )
      : props.issues;
  };

  return (
    <AppPopover
      open={props.open}
      onOpenChange={({ open }) => {
        props.onOpenChange(open);
        if (!open) query.set("");
      }}
      placement="bottom"
      align="start"
      popupStyle={{ width: 268, padding: 0, overflow: "hidden" }}
      trigger={
        <PickerTriggerPill
          testID="team-new-issue-parent-trigger"
          active={props.open}
          muted={!current()}
          label={current() ? `${current()!.identifier} ${current()!.title}` : tr("team.create.noParent")}
          icon={<Icon name="git-branch" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />}
        />
      }
    >
      <View testID="team-new-issue-parent-popover" style={{ paddingBottom: SPACE["1.5"] }}>
        <PickerSearchBox testID="team-new-issue-parent-search" value={query()} onChange={(v) => query.set(v)} />
        <Scroll style={{ maxHeight: 240 }} contentStyle={{ paddingHorizontal: SPACE["1.5"], gap: 2 }}>
          <Button
            testID="team-new-issue-parent-none"
            onPress={() => {
              props.onSelect(null);
              props.onOpenChange(false);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
            }}
          >
            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.create.noParent")}
            </Text>
            <If when={!props.value}>
              <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
            </If>
          </Button>
          <Each of={filtered()} key={(it) => it.id}>
            {(it) => {
              const active = () => props.value === it().id;
              return (
                <Button
                  testID={`team-new-issue-parent-${it().id}`}
                  onPress={() => {
                    props.onSelect(it().id);
                    props.onOpenChange(false);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 32,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.md,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: FONT["13"],
                      color: themeColor("text-primary", tokens().textPrimary),
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {`${it().identifier} ${it().title}`}
                  </Text>
                  <If when={active()}>
                    <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                  </If>
                </Button>
              );
            }}
          </Each>
        </Scroll>
      </View>
    </AppPopover>
  );
}

/** #82 (bottom): Searchable Multi-Select Label picker opening downward. */
export function CreateLabelPicker(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: readonly string[];
  labels: readonly TeamLabelEntry[];
  onToggle: (labelId: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const query = signal("");
  const filtered = () => {
    const q = query().trim().toLowerCase();
    return q ? props.labels.filter((l) => matchesText(l.name, q)) : props.labels;
  };
  const triggerLabel = () => {
    if (props.value.length === 0) return tr("team.issues.filter.unlabeled");
    const first = props.labels.find((l) => l.id === props.value[0])?.name ?? props.value[0];
    return props.value.length > 1 ? `${first} +${props.value.length - 1}` : first;
  };

  return (
    <AppPopover
      open={props.open}
      onOpenChange={({ open }) => {
        props.onOpenChange(open);
        if (!open) query.set("");
      }}
      placement="bottom"
      align="start"
      popupStyle={{ width: 248, padding: 0, overflow: "hidden" }}
      trigger={
        <PickerTriggerPill
          testID="team-new-issue-label-trigger"
          active={props.open}
          muted={props.value.length === 0}
          label={triggerLabel()}
          icon={<Icon name="tag" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />}
        />
      }
    >
      <View testID="team-new-issue-label-popover" style={{ paddingBottom: SPACE["1.5"] }}>
        <PickerSearchBox testID="team-new-issue-label-search" value={query()} onChange={(v) => query.set(v)} />
        <Scroll style={{ maxHeight: 220 }} contentStyle={{ paddingHorizontal: SPACE["1.5"], gap: 2 }}>
          <If
            when={filtered().length > 0}
            else={
              <Text style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["2"], fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.create.noMatches")}
              </Text>
            }
          >
            <Each of={filtered()} key={(l) => l.id}>
              {(l) => {
                const active = () => props.value.includes(l().id);
                return (
                  <Button
                    testID={`team-new-issue-label-${l().id}`}
                    onPress={() => props.onToggle(l().id)}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <View style={{ width: 8, height: 8, borderRadius: RADIUS.full, backgroundColor: l().color || "#3b82f6" }} />
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                      {l().name}
                    </Text>
                    <If when={active()}>
                      <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </If>
        </Scroll>
      </View>
    </AppPopover>
  );
}

/** #82 (top) & #59: Calendar Date Picker with `无日期` + 6-week interactive month grid. */
export function CreateDatePicker(props: {
  testIDPrefix: string;
  icon: IconName;
  placeholder: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: string | null;
  onSelect: (iso: string | null) => void;
  todayIso?: string;
  /** Days after it cannot be picked. */
  max?: string;
  /** Below the button instead of above it. */
  below?: boolean;
  /** In place of the button. */
  trigger?: JSX.Element;
}) {
  const tokens = () => activeTheme().tokens;

  return (
    <AppPopover
      open={props.open}
      onOpenChange={({ open }) => props.onOpenChange(open)}
      placement={props.below ? "bottom" : "top"}
      align="end"
      popupStyle={{ width: 268, padding: 0, overflow: "hidden" }}
      trigger={
        props.trigger ?? (
          <PickerTriggerPill
            testID={`${props.testIDPrefix}-trigger`}
            active={props.open}
            muted={!props.value}
            label={props.value ?? props.placeholder}
            icon={<Icon name={props.icon} size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />}
          />
        )
      }
    >
      <View testID={`${props.testIDPrefix}-popover`} style={{ paddingBottom: SPACE["2.5"] }}>
        <View style={{ padding: SPACE["1.5"] }}>
          <Button
            testID={`${props.testIDPrefix}-none`}
            onPress={() => {
              props.onSelect(null);
              props.onOpenChange(false);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.create.noDate")}
            </Text>
            <If when={!props.value}>
              <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
            </If>
          </Button>
        </View>
        <View style={{ height: 1, backgroundColor: themeColor("border-default", tokens().borderSubtle) }} />

        <MonthCalendar
          testIDPrefix={props.testIDPrefix}
          value={props.value}
          todayIso={props.todayIso}
          max={props.max}
          onSelect={(iso) => {
            props.onSelect(iso);
            props.onOpenChange(false);
          }}
        />
      </View>
    </AppPopover>
  );
}
