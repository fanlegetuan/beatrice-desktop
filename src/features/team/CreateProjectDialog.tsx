/**
 * [INPUT]:  `open`, `onOpenChange`, `onCreated`, active space members/employees, and `createProjectInSpace`.
 * [OUTPUT]: Centered 760px `CreateProjectDialog` matching Electron 2.2.1 (`#67`: folder icon + large
 *           borderless title, multiline description, inline status/priority/access/more pickers,
 *           `取消` + `创建 Ctrl ↵` footer, `Ctrl/⌘+Enter` submit, and `pushModalEscape` layering).
 * [POS]:    Team Create Project modal (`src/features/team/CreateProjectDialog.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { platform, Scroll, signal, Text, View, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover } from "../../components/ui";
import { tr } from "../../i18n";
import { createProjectInSpace } from "../../state/appStore";
import { spaceMembers } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamProjectDetail } from "../../transport/types";
import { CreateDatePicker } from "./CreateIssuePickers";
import { formatTeamPriorityLabel, IssuePrioritySvgIcon } from "./issueBoardStyleHelpers";
import { gitUrlProblem, PROJECT_PRIORITIES, PROJECT_STATUSES, splitGitUrlRef } from "./orgPagesModel";
import { ProjectIconPicker } from "./ProjectIcon";
import { RichTextField } from "./RichTextField";
import { TeamDialogShell } from "./TeamDialogShell";
import { TeamAvatarBadge } from "./TeamNavBits";
import { messageOf } from "../../utils/errors";

type ProjectPickerKey = "status" | "priority" | "access" | "more" | "lead" | "startDate" | "dueDate" | null;

const SUBMIT_KEYS = platform.os === "macos" ? "⌘ ↵" : "Ctrl ↵";

export function CreateProjectDialog(props: {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (project: TeamProjectDetail) => void;
}) {
  return (
    <If when={props.open()}>
      <CreateProjectDialogInner onOpenChange={props.onOpenChange} onCreated={props.onCreated} />
    </If>
  );
}

function CreateProjectDialogInner(props: {
  onOpenChange: (open: boolean) => void;
  onCreated?: (project: TeamProjectDetail) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const titleDraft = signal("");
  const descDraft = signal("");
  const icon = signal("");
  const status = signal<string>("planned");
  const priority = signal<NonNullable<TeamProjectDetail["priority"]>>("none");
  const visibility = signal<"workspace" | "private">("workspace");
  const lead = signal<{ type: "member" | "employee"; id: string; name: string } | null>(null);
  const startDate = signal<string | null>(null);
  const dueDate = signal<string | null>(null);
  const activePicker = signal<ProjectPickerKey>(null);
  const showLeadChip = signal(false);
  const showStartChip = signal(false);
  const showDueChip = signal(false);
  const showResComposer = signal(false);
  const resKind = signal<"shared" | "git">("git");
  const resGitUrl = signal("");
  const resGitRef = signal("");
  const stagedResources = signal<Array<{ label: string; wire: Record<string, unknown> }>>([]);
  const submitting = signal(false);
  const errorText = signal<string | null>(null);
  const titleRef = signal<ViewRef | null>(null);
  setTimeout(() => titleRef()?.focus(), 0);

  const canSubmit = () => Boolean(titleDraft().trim()) && !submitting();

  async function handleSubmit(): Promise<void> {
    if (!canSubmit()) return;
    submitting.set(true);
    errorText.set(null);
    try {
      const created = await createProjectInSpace(titleDraft().trim(), {
        icon: icon(),
        summary: descDraft().trim(),
        status: status(),
        priority: priority(),
        visibility: visibility(),
        lead_type: lead()?.type ?? null,
        lead_id: lead()?.id ?? null,
        lead_name: lead()?.name ?? "",
        start_date: startDate(),
        due_date: dueDate(),
        ...(stagedResources().length > 0
          ? { resources: stagedResources().map((r) => r.wire) }
          : {}),
      });
      props.onOpenChange(false);
      if (created) props.onCreated?.(created);
    } catch (err) {
      errorText.set(messageOf(err));
    } finally {
      submitting.set(false);
    }
  }

  const chipStyle = (open: boolean) => ({
    height: 28,
    paddingHorizontal: SPACE["2"],
    borderRadius: RADIUS.md,
    backgroundColor: open ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: SPACE["1.5"],
  });

  return (
    <TeamDialogShell
      testID="team-new-project-dialog"
      escapeId="team-create-project-dialog"
      onClose={() => props.onOpenChange(false)}
      canDismiss={() => !submitting()}
      onEscape={() => {
        if (!activePicker()) return false;
        activePicker.set(null);
        return true;
      }}
      onSubmitShortcut={() => void handleSubmit()}
      cardStyle={() => ({
        width: 760,
        maxWidth: "96%",
        maxHeight: "82%",
        overflow: "visible",
      })}
    >
          {/* Header (`新建项目` + `×`) */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingLeft: SPACE["6"],
              paddingRight: SPACE["4"],
              paddingTop: SPACE["5"],
              paddingBottom: SPACE["2.5"],
            }}
          >
            <Text style={{ fontSize: 18, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.proj.modal.title")}
            </Text>
            <Button
              testID="team-new-project-close"
              accessibilityLabel={tr("common.close")}
              onPress={() => props.onOpenChange(false)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="x" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          </View>

          {/* Body: folder icon + title + description */}
          <View style={{ paddingHorizontal: SPACE["6"], paddingBottom: SPACE["4"], gap: SPACE["2.5"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
              <ProjectIconPicker testID="team-new-project-icon" value={icon()} onChange={(sign) => icon.set(sign)} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Input
                  autoCorrect={false}
                  ref={(n) => titleRef.set(n)}
                  testID="team-new-project-name"
                  value={titleDraft()}
                  placeholder={tr("team.proj.modal.namePlaceholder")}
                  onChange={({ value }) => titleDraft.set(value)}
                  onSubmit={() => void handleSubmit()}
                  style={{
                    paddingHorizontal: 0,
                    paddingVertical: 4,
                    borderWidth: 0,
                    backgroundColor: "transparent",
                    fontSize: 18,
                    fontWeight: WEIGHT.medium,
                    color: themeColor("text-primary", tokens().textPrimary),
                    placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                  }}
                />
              </View>
            </View>
            <RichTextField testID="team-new-project-desc" value={descDraft()} onChange={(text) => descDraft.set(text)} onSubmit={() => void handleSubmit()} placeholder={tr("team.proj.modal.descPlaceholder")} minHeight={82} maxHeight={320} />
          </View>

          {/* Bottom Attributes Bar (`○ 计划中 | — 无优先级 | 🌐 整个团队空间 | ···`) */}
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: SPACE["1.5"],
              paddingHorizontal: SPACE["5"],
              paddingTop: SPACE["2.5"],
              paddingBottom: SPACE["2"],
              borderTopWidth: 1,
              borderColor: themeColor("border-default", tokens().borderSubtle),
            }}
          >
            {/* Status Picker */}
            <AppPopover
              open={activePicker() === "status"}
              onOpenChange={({ open }) => activePicker.set(open ? "status" : null)}
              placement="top"
              align="start"
              popupStyle={{ width: 176, padding: SPACE["1.5"] }}
              trigger={
                <Button
                  testID="team-new-project-status-trigger"
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={chipStyle(activePicker() === "status")}
                >
                  <Icon name="circle" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr(`team.org.projects.status.${status()}`)}
                  </Text>
                </Button>
              }
            >
              <View style={{ gap: 2 }}>
                {PROJECT_STATUSES.map((st) => (
                  <Button
                    testID={`team-new-project-status-${st}`}
                    onPress={() => {
                      status.set(st);
                      activePicker.set(null);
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
                      {tr(`team.org.projects.status.${st}`)}
                    </Text>
                    <If when={status() === st}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                ))}
              </View>
            </AppPopover>

            {/* Priority Picker */}
            <AppPopover
              open={activePicker() === "priority"}
              onOpenChange={({ open }) => activePicker.set(open ? "priority" : null)}
              placement="top"
              align="start"
              popupStyle={{ width: 176, padding: SPACE["1.5"] }}
              trigger={
                <Button
                  testID="team-new-project-priority-trigger"
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={chipStyle(activePicker() === "priority")}
                >
                  <IssuePrioritySvgIcon priority={priority()} size={14} />
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {formatTeamPriorityLabel(priority())}
                  </Text>
                </Button>
              }
            >
              <View style={{ gap: 2 }}>
                {PROJECT_PRIORITIES.map((pr) => (
                  <Button
                    testID={`team-new-project-priority-${pr}`}
                    onPress={() => {
                      priority.set(pr);
                      activePicker.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 30,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <IssuePrioritySvgIcon priority={pr} size={14} />
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr(`team.org.projects.priority.${pr}`)}
                    </Text>
                    <If when={priority() === pr}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                ))}
              </View>
            </AppPopover>

            {/* Access Picker */}
            <AppPopover
              open={activePicker() === "access"}
              onOpenChange={({ open }) => activePicker.set(open ? "access" : null)}
              placement="top"
              align="start"
              popupStyle={{ width: 196, padding: SPACE["1.5"] }}
              trigger={
                <Button
                  testID="team-new-project-access-trigger"
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={chipStyle(activePicker() === "access")}
                >
                  <Icon
                    name={visibility() === "private" ? "lock" : "globe"}
                    size={14}
                    color={themeColor("text-secondary", tokens().textSecondary)}
                  />
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {visibility() === "private"
                      ? tr("team.proj.modal.accessPrivate")
                      : tr("team.proj.modal.accessSpace")}
                  </Text>
                </Button>
              }
            >
              <View style={{ gap: 2 }}>
                {(["workspace", "private"] as const).map((vis) => (
                  <Button
                    testID={`team-new-project-access-${vis}`}
                    onPress={() => {
                      visibility.set(vis);
                      activePicker.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 30,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <Icon name={vis === "private" ? "lock" : "globe"} size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {vis === "private" ? tr("team.proj.modal.accessPrivate") : tr("team.proj.modal.accessSpace")}
                    </Text>
                    <If when={visibility() === vis}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                ))}
              </View>
            </AppPopover>

            {/* Optional Extra Chips once revealed from `···` */}
            <If when={showLeadChip() || Boolean(lead())}>
              <AppPopover
                open={activePicker() === "lead"}
                onOpenChange={({ open }) => activePicker.set(open ? "lead" : null)}
                placement="top"
                align="start"
                popupStyle={{ width: 224, padding: SPACE["1.5"] }}
                trigger={
                  <Button
                    testID="team-new-project-lead-trigger"
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={chipStyle(activePicker() === "lead")}
                  >
                    <Icon name="circle-user" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {lead() ? lead()!.name : tr("team.proj.props.noLead")}
                    </Text>
                  </Button>
                }
              >
                <Scroll style={{ maxHeight: 220 }} contentStyle={{ gap: 2 }}>
                  <Button
                    onPress={() => {
                      lead.set(null);
                      activePicker.set(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{ height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {tr("team.proj.props.noLead")}
                    </Text>
                    <If when={!lead()}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                  <Each of={spaceMembers()} key={(m) => m.user_id}>
                    {(m) => (
                      <Button
                        onPress={() => {
                          lead.set({ type: "member", id: m().user_id, name: m().display_name || m().username });
                          activePicker.set(null);
                        }}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{ height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                      >
                        <TeamAvatarBadge name={m().display_name || m().username} kind="member" size="sm" />
                        <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                          {m().display_name || m().username}
                        </Text>
                      </Button>
                    )}
                  </Each>
                  <Each of={spaceEmployees().filter((e) => !e.archived_at)} key={(e) => e.id}>
                    {(emp) => (
                      <Button
                        onPress={() => {
                          lead.set({ type: "employee", id: emp().id, name: emp().display_name || emp().name });
                          activePicker.set(null);
                        }}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{ height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                      >
                        <TeamAvatarBadge name={emp().display_name || emp().name} avatar={emp().avatar} kind="employee" size="sm" />
                        <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                          {emp().display_name || emp().name}
                        </Text>
                      </Button>
                    )}
                  </Each>
                </Scroll>
              </AppPopover>
            </If>

            <If when={showStartChip() || Boolean(startDate())}>
              <CreateDatePicker
                testIDPrefix="team-new-project-start-date"
                icon="calendar"
                placeholder={tr("team.proj.props.startDate")}
                open={activePicker() === "startDate"}
                onOpenChange={(open) => activePicker.set(open ? "startDate" : null)}
                value={startDate()}
                onSelect={(iso) => startDate.set(iso)}
              />
            </If>

            <If when={showDueChip() || Boolean(dueDate())}>
              <CreateDatePicker
                testIDPrefix="team-new-project-due-date"
                icon="calendar"
                placeholder={tr("team.proj.props.dueDate")}
                open={activePicker() === "dueDate"}
                onOpenChange={(open) => activePicker.set(open ? "dueDate" : null)}
                value={dueDate()}
                onSelect={(iso) => dueDate.set(iso)}
              />
            </If>

            {/* `···` Overflow Extra Properties */}
            <AppPopover
              open={activePicker() === "more"}
              onOpenChange={({ open }) => activePicker.set(open ? "more" : null)}
              placement="top"
              align="start"
              popupStyle={{ width: 164, padding: SPACE["1.5"] }}
              trigger={
                <Button
                  testID="team-new-project-more-trigger"
                  accessibilityLabel={tr("team.proj.modal.moreProps")}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: RADIUS.md,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="more-horizontal" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
                </Button>
              }
            >
              <View style={{ gap: 2 }}>
                <Button
                  onPress={() => {
                    showLeadChip.set(true);
                    activePicker.set("lead");
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                >
                  <Icon name="circle-user" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.proj.props.lead")}
                  </Text>
                </Button>
                <Button
                  onPress={() => {
                    showStartChip.set(true);
                    activePicker.set("startDate");
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                >
                  <Icon name="calendar" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.proj.props.startDate")}
                  </Text>
                </Button>
                <Button
                  onPress={() => {
                    showDueChip.set(true);
                    activePicker.set("dueDate");
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                >
                  <Icon name="calendar" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.proj.props.dueDate")}
                  </Text>
                </Button>
                <Button
                  testID="team-create-proj-add-resource-menu"
                  onPress={() => {
                    showResComposer.set(true);
                    activePicker.set(null);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ height: 30, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                >
                  <Icon name="folder-git-2" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.proj.detail.addResource")}
                  </Text>
                </Button>
              </View>
            </AppPopover>
          </View>

          {/* Optional inline resource staging (Shared / Git only — STRICT ZERO SVN) */}
          <If when={showResComposer() || stagedResources().length > 0}>
            <View style={{ paddingHorizontal: SPACE["6"], paddingBottom: SPACE["2"], gap: SPACE["2"] }}>
              <If when={stagedResources().length > 0}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
                  <Each of={stagedResources()} key={(r) => r.label}>
                    {(r, idx) => (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingHorizontal: SPACE["2"],
                          paddingVertical: 3,
                          borderRadius: RADIUS.full,
                          backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                        }}
                      >
                        <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                          {r().label}
                        </Text>
                        <Button
                          onPress={() => stagedResources.update((list) => list.filter((_, i) => i !== idx()))}
                          style={{ padding: 2 }}
                        >
                          <Icon name="x" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                        </Button>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
              <If when={showResComposer()}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexWrap: "wrap" }}>
                  {(["git", "shared"] as const).map((k) => (
                    <Button
                      onPress={() => resKind.set(k)}
                      style={{
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: 3,
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: resKind() === k ? themeColor("accent-cta-bg-pure", tokens().accentBg) : themeColor("border-default", tokens().borderDefault),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {k === "git" ? "Git" : tr("team.proj.res.tabShared")}
                      </Text>
                    </Button>
                  ))}
                  <If when={resKind() === "git"}>
                    <View style={{ flex: 1, minWidth: 180 }}>
                      <Input
                        autoCorrect={false}
                        testID="team-create-proj-git-url"
                        value={resGitUrl()}
                        placeholder="https://github.com/org/repo.git"
                        onChange={({ value }) => resGitUrl.set(value)}
                        style={{ height: 28, fontSize: FONT.xs, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault) }}
                      />
                    </View>
                  </If>
                  <Button
                    testID="team-create-proj-stage-resource-btn"
                    onPress={() => {
                      if (resKind() === "shared") {
                        stagedResources.update((list) => [...list, { label: tr("team.proj.res.tabShared"), wire: { kind: "awb", ref: { source: "shared" } } }]);
                        showResComposer.set(false);
                        return;
                      }
                      const split = splitGitUrlRef(resGitUrl());
                      if (gitUrlProblem(split.url)) {
                        errorText.set(tr("team.proj.res.gitUrlInvalidNoToken"));
                        return;
                      }
                      const branch = resGitRef().trim() || split.ref || "";
                      const lbl = split.url.split("/").pop()?.replace(/\.git$/, "") || split.url;
                      stagedResources.update((list) => [
                        ...list,
                        { label: branch ? `${lbl} (${branch})` : lbl, wire: { kind: "awb", ref: { source: "git", git_url: split.url, ...(branch ? { ref: branch } : {}) }, label: lbl } },
                      ]);
                      resGitUrl.set("");
                      resGitRef.set("");
                      showResComposer.set(false);
                    }}
                    style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: 4, borderRadius: RADIUS.md, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}
                  >
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("common.add")}
                    </Text>
                  </Button>
                </View>
              </If>
            </View>
          </If>

          {/* Footer (`取消` + `创建 Ctrl ↵`) */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: SPACE["2"],
              paddingHorizontal: SPACE["6"],
              paddingTop: SPACE["2.5"],
              paddingBottom: SPACE["4"],
            }}
          >
            <If when={Boolean(errorText())}>
              <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                {errorText() ?? ""}
              </Text>
            </If>
            <Button
              testID="team-new-project-cancel"
              onPress={() => props.onOpenChange(false)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 36,
                paddingHorizontal: SPACE["5"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("dialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="team-new-project-submit"
              disabled={!canSubmit()}
              onPress={() => void handleSubmit()}
              hoverStyle={canSubmit() ? { opacity: 0.92 } : undefined}
              style={{
                height: 36,
                paddingHorizontal: SPACE["5"],
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                opacity: canSubmit() ? 1 : 0.85,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
              }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.proj.modal.submit")}
              </Text>
              <Text style={{ fontSize: FONT.xs, color: "rgba(255,255,255,0.7)" }}>
                {SUBMIT_KEYS}
              </Text>
            </Button>
          </View>
    </TeamDialogShell>
  );
}
