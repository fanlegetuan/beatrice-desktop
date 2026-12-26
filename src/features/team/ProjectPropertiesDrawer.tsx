/**
 * [INPUT]:  Active `TeamProjectDetail`, project members list, space members/employees,
 *           `patchTeamProject`, `inputStyle`, and `onClose` callback.
 * [OUTPUT]: `ProjectPropertiesDrawer` matching Electron 2.2.1 (`#93`: local body-only scrim below
 *           the 46px header so left sidebar & header stay undimmed, right 280px 7-row editable
 *           property inspector wired to Control Plane APIs + preserved private/member management).
 * [POS]:    Right properties drawer of `ProjectDetailPanel` (`src/features/team/ProjectPropertiesDrawer.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, computed, effect, linkedSignal, Scroll, signal, Text, untracked, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSelect, showToast, type AppSelectOption } from "../../components/ui";
import { pushModalEscape } from "../../components/ui/modalEscapeRegistry";
import { tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { spaceMembers } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceProjects } from "../../state/teamStore";
import {
  addProjectMemberAction,
  removeProjectMemberAction,
} from "../../state/teamWaveCStore";
import { modalOverlayColor, themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { patchTeamProject } from "../../transport/teamP2Client";
import type { TeamProjectDetail } from "../../transport/types";
import { formatTeamPriorityLabel, IssuePrioritySvgIcon } from "./issueBoardStyleHelpers";
import { normalizeProjectStatus } from "./orgPagesModel";
import { ProjectWorkflowRow } from "./ProjectWorkflowRow";
import { messageOf } from "../../utils/errors";

const PROJECT_STATUS_VALUES = ["planned", "in_progress", "paused", "completed", "cancelled"] as const;
const PROJECT_PRIORITY_VALUES = ["none", "low", "medium", "high", "urgent"] as const;

export function ProjectPropertiesDrawer(props: {
  proj: () => TeamProjectDetail;
  members: () => string[];
  inputStyle: () => Record<string, unknown>;
  onClose: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const projMemberDraft = signal("");
  const saving = signal(false);
  // A date being typed stays until the project or its saved date is another one, however often the project is read again.
  const startDateKey = computed(() => `${props.proj().id}|${props.proj().start_date ?? ""}`);
  const dueDateKey = computed(() => `${props.proj().id}|${props.proj().due_date ?? ""}`);
  const startDateDraft = linkedSignal(() => {
    void startDateKey();
    return untracked(() => props.proj().start_date ?? "");
  });
  const dueDateDraft = linkedSignal(() => {
    void dueDateKey();
    return untracked(() => props.proj().due_date ?? "");
  });

  effect(() => {
    const pop = pushModalEscape("team-project-properties-drawer", () => {
      props.onClose();
      return true;
    });
    cleanup(pop);
  });

  async function applyProjectPatch(
    wirePatch: Record<string, unknown>,
    localUpdater: (prev: TeamProjectDetail) => TeamProjectDetail,
  ): Promise<void> {
    if (saving()) return;
    const p = props.proj();
    const prevProjects = spaceProjects();
    spaceProjects.set(prevProjects.map((x) => (x.id === p.id ? localUpdater(x) : x)));
    saving.set(true);
    try {
      if (connectionMode() === "real" && credentials()) {
        await patchTeamProject(credentials()!, p.id, wirePatch, refreshCurrentCredentials);
      }
      showToast({ title: tr("team.proj.props.saved"), tone: "success" });
    } catch (err) {
      spaceProjects.set(prevProjects);
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      saving.set(false);
    }
  }

  function commitDateField(field: "start_date" | "due_date", rawValue: string): void {
    const p = props.proj();
    const trimmed = rawValue.trim();
    const current = (field === "start_date" ? p.start_date : p.due_date) ?? "";
    if (trimmed === current) return;
    if (trimmed && !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      showToast({ title: tr("team.proj.props.datePlaceholder"), tone: "error" });
      if (field === "start_date") startDateDraft.set(current);
      else dueDateDraft.set(current);
      return;
    }
    const nextVal = trimmed || null;
    void applyProjectPatch({ [field]: nextVal }, (x) => ({ ...x, [field]: nextVal }));
  }

  const statusOptions = (): AppSelectOption[] =>
    PROJECT_STATUS_VALUES.map((st) => ({
      value: st,
      label: tr(`team.org.projects.status.${st}`),
    }));

  const priorityOptions = (): AppSelectOption[] =>
    PROJECT_PRIORITY_VALUES.map((pr) => ({
      value: pr,
      label: formatTeamPriorityLabel(pr),
    }));

  const leadValue = (): string => {
    const p = props.proj();
    if (!p.lead_id) return "";
    const kind = p.lead_type === "employee" ? "employee" : "member";
    return `${kind}:${p.lead_id}`;
  };

  const leadOptions = (): AppSelectOption[] => {
    const opts: AppSelectOption[] = [{ value: "", label: tr("team.proj.props.noLead") }];
    const seen = new Set<string>();
    for (const m of spaceMembers()) {
      const val = `member:${m.user_id}`;
      if (seen.has(val)) continue;
      seen.add(val);
      opts.push({ value: val, label: m.display_name || m.username || m.user_id });
    }
    for (const emp of spaceEmployees()) {
      const val = `employee:${emp.id}`;
      if (seen.has(val)) continue;
      seen.add(val);
      opts.push({ value: val, label: emp.display_name || emp.name || emp.id });
    }
    const curVal = leadValue();
    if (curVal && !seen.has(curVal)) {
      opts.push({ value: curVal, label: props.proj().lead_name || curVal });
    }
    return opts;
  };

  const visibilityOptions = (): AppSelectOption<"workspace" | "private">[] => [
    { value: "workspace", label: tr("team.proj.modal.accessSpace") },
    { value: "private", label: tr("team.proj.modal.accessPrivate") },
  ];

  const compactTriggerStyle = () => ({
    height: 26,
    paddingHorizontal: SPACE["2"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: "transparent",
    backgroundColor: "transparent",
    width: "100%",
  });

  const dateInputStyle = () => ({
    height: 26,
    paddingHorizontal: SPACE["2"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderSubtle),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
    fontSize: FONT.xs,
    color: themeColor("text-primary", tokens().textPrimary),
    placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
  });

  return (
    <View
      testID="team-proj-properties-overlay"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 30,
        flexDirection: "row",
      }}
    >
      <Button
        testID="team-proj-properties-scrim"
        accessibilityLabel={tr("common.close")}
        onPress={props.onClose}
        style={{
          flex: 1,
          backgroundColor: modalOverlayColor(),
        }}
      >
        <View />
      </Button>
      <View
        testID="team-proj-properties-drawer"
        style={{
          width: 280,
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          borderLeftWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          boxShadow: themeShadow("softPanel"),
        }}
      >
        <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE["5"], gap: SPACE["3"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["1"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.proj.detail.propsBtn")}
              </Text>
              <Icon name="chevron-down" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
            </View>
            <Button
              testID="team-proj-properties-close"
              accessibilityLabel={tr("common.close")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ width: 24, height: 24, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="x" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
            </Button>
          </View>

          {/* 1. Status */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minHeight: 28 }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.proj.props.status")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <Icon name="circle" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
              <View style={{ flex: 1 }}>
                <AppSelect
                  testID="team-proj-prop-status"
                  optionTestIDPrefix="team-proj-prop-status-opt"
                  value={normalizeProjectStatus(props.proj().status)}
                  options={statusOptions()}
                  disabled={saving()}
                  minWidth={168}
                  triggerStyle={compactTriggerStyle()}
                  onChange={(nextStatus) => {
                    if (nextStatus === normalizeProjectStatus(props.proj().status)) return;
                    void applyProjectPatch({ status: nextStatus }, (x) => ({ ...x, status: nextStatus }));
                  }}
                />
              </View>
            </View>
          </View>

          {/* 2. Priority */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minHeight: 28 }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.proj.props.priority")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <IssuePrioritySvgIcon priority={props.proj().priority ?? "none"} size={14} />
              <View style={{ flex: 1 }}>
                <AppSelect
                  testID="team-proj-prop-priority"
                  optionTestIDPrefix="team-proj-prop-priority-opt"
                  value={props.proj().priority ?? "none"}
                  options={priorityOptions()}
                  disabled={saving()}
                  minWidth={168}
                  triggerStyle={compactTriggerStyle()}
                  onChange={(nextPriority) => {
                    const pVal = nextPriority as NonNullable<TeamProjectDetail["priority"]>;
                    if (pVal === (props.proj().priority ?? "none")) return;
                    void applyProjectPatch({ priority: pVal }, (x) => ({ ...x, priority: pVal }));
                  }}
                />
              </View>
            </View>
          </View>

          {/* 3. Lead */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minHeight: 28 }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.proj.props.lead")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <Icon
                name="circle-user"
                size={13}
                color={
                  leadValue()
                    ? themeColor("text-primary", tokens().textPrimary)
                    : themeColor("text-tertiary", tokens().textTertiary)
                }
              />
              <View style={{ flex: 1 }}>
                <AppSelect
                  testID="team-proj-prop-lead"
                  optionTestIDPrefix="team-proj-prop-lead-opt"
                  value={leadValue()}
                  options={leadOptions()}
                  disabled={saving()}
                  minWidth={176}
                  triggerStyle={compactTriggerStyle()}
                  onChange={(nextVal) => {
                    if (nextVal === leadValue()) return;
                    if (!nextVal) {
                      void applyProjectPatch({ lead_type: null, lead_id: null }, (x) => ({
                        ...x,
                        lead_type: null,
                        lead_id: null,
                        lead_name: "",
                      }));
                      return;
                    }
                    const [rawType, ...rest] = nextVal.split(":");
                    const nextLeadId = rest.join(":");
                    const nextLeadType: "member" | "employee" = rawType === "employee" ? "employee" : "member";
                    const matched = leadOptions().find((o) => o.value === nextVal);
                    void applyProjectPatch({ lead_type: nextLeadType, lead_id: nextLeadId }, (x) => ({
                      ...x,
                      lead_type: nextLeadType,
                      lead_id: nextLeadId,
                      lead_name: matched?.label || nextLeadId,
                    }));
                  }}
                />
              </View>
            </View>
          </View>

          {/* 4. Start Date */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minHeight: 28 }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.proj.props.startDate")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
              <Icon name="calendar" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
              <View style={{ flex: 1 }}>
                <Input
                  autoCorrect={false}
                  testID="team-proj-prop-start-date"
                  value={startDateDraft()}
                  placeholder={tr("team.proj.props.datePlaceholder")}
                  onChange={({ value }) => startDateDraft.set(value)}
                  onSubmit={() => commitDateField("start_date", startDateDraft())}
                  onBlur={() => commitDateField("start_date", startDateDraft())}
                  style={dateInputStyle()}
                />
              </View>
            </View>
          </View>

          {/* 5. Due Date */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minHeight: 28 }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.proj.props.dueDate")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
              <Icon name="calendar" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
              <View style={{ flex: 1 }}>
                <Input
                  autoCorrect={false}
                  testID="team-proj-prop-due-date"
                  value={dueDateDraft()}
                  placeholder={tr("team.proj.props.datePlaceholder")}
                  onChange={({ value }) => dueDateDraft.set(value)}
                  onSubmit={() => commitDateField("due_date", dueDateDraft())}
                  onBlur={() => commitDateField("due_date", dueDateDraft())}
                  style={dateInputStyle()}
                />
              </View>
            </View>
          </View>

          {/* 6. Access / Visibility (`workspace` | `private`) */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minHeight: 28 }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.proj.props.access")}
            </Text>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              <Icon
                name={props.proj().visibility === "private" ? "lock" : "globe"}
                size={13}
                color={themeColor("text-primary", tokens().textPrimary)}
              />
              <View style={{ flex: 1 }}>
                <AppSelect
                  testID="team-proj-prop-visibility"
                  optionTestIDPrefix="team-proj-prop-visibility-opt"
                  value={props.proj().visibility === "private" ? "private" : "workspace"}
                  options={visibilityOptions()}
                  disabled={saving()}
                  minWidth={168}
                  triggerStyle={compactTriggerStyle()}
                  onChange={(nextVis) => {
                    const currentVis = props.proj().visibility === "private" ? "private" : "workspace";
                    if (nextVis === currentVis) return;
                    void applyProjectPatch({ visibility: nextVis }, (x) => ({ ...x, visibility: nextVis }));
                  }}
                />
              </View>
            </View>
          </View>

          {/* 7. Workflow */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], minHeight: 28 }}>
            <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.proj.props.workflow")}
            </Text>
            <ProjectWorkflowRow project={props.proj()} />
          </View>

          {/* Preserved Project Members Management (Wave C parity) */}
          <If when={props.proj().visibility === "private" || props.members().length > 0}>
            <View
              style={{
                marginTop: SPACE["2"],
                paddingTop: SPACE["3"],
                borderTopWidth: 1,
                borderColor: themeColor("border-default", tokens().borderSubtle),
                gap: SPACE["2"],
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {`${tr("team.projectMembers")} (${props.members().length})`}
              </Text>
              <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
                <View style={{ flex: 1 }}>
                  <Input
                    autoCorrect={false}
                    testID="team-proj-member-input"
                    value={projMemberDraft()}
                    placeholder={tr("team.settings.memberPlaceholder")}
                    onChange={({ value }) => projMemberDraft.set(value)}
                    style={{ ...props.inputStyle(), height: 30, fontSize: FONT.xs }}
                  />
                </View>
                <Button
                  testID="team-proj-member-add"
                  onPress={() => {
                    void addProjectMemberAction({
                      mode: connectionMode(),
                      creds: credentials(),
                      projectId: props.proj().id,
                      userId: projMemberDraft(),
                      refreshToken: refreshCurrentCredentials,
                    });
                    projMemberDraft.set("");
                  }}
                  style={{
                    height: 30,
                    paddingHorizontal: SPACE["2.5"],
                    borderRadius: RADIUS.md,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {tr("team.settings.addMember")}
                  </Text>
                </Button>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
                <Each of={props.members()} key={(m) => m}>
                  {(member) => (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: 2,
                        borderRadius: RADIUS.full,
                        backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {member()}
                      </Text>
                      <Button
                        accessibilityLabel={`${tr("team.org.projects.delete")} ${member()}`}
                        onPress={() =>
                          void removeProjectMemberAction({
                            mode: connectionMode(),
                            creds: credentials(),
                            projectId: props.proj().id,
                            userId: member(),
                            refreshToken: refreshCurrentCredentials,
                          })
                        }
                      >
                        <Icon name="x" size={10} color={themeColor("text-tertiary", tokens().textTertiary)} />
                      </Button>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>
        </Scroll>
      </View>
    </View>
  );
}
