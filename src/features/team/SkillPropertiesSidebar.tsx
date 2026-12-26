/**
 * [INPUT]:  Active `TeamSkillDetail`, space employees/labels stores, employee-skill binding actions,
 *           skill label attach/detach/create actions, and `onOpenHistory` / `onChanged` callbacks.
 * [OUTPUT]: Right 280px `属性` sidebar matching Electron `SkillDetailPage.tsx` (`SkillAside` + `SkillLabels`
 *           + `数字员工 (N)` with `挂载` picker, enable switches, hover unmount, and dashed empty box).
 * [POS]:    Team Skill Detail right properties sidebar (`src/features/team/SkillPropertiesSidebar.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View, openUrl, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, AppSwitch, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeTeamNav, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { employeeBoundSkillsById } from "../../state/teamP1Store";
import { createSpaceLabelAction, selectedEmployeeId, spaceLabels } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceSkills } from "../../state/teamStore";
import { applySkillDetailToStores } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  bindEmployeeSkills,
  setEmployeeBoundSkillEnabled,
  unbindEmployeeSkill,
} from "../../transport/teamP1Client";
import { addTeamSkillLabel, removeTeamSkillLabel } from "../../transport/teamP2/orgSpaceApi";
import type { TeamSkillDetail, TeamSkillEmployeeBinding } from "../../transport/types";
import { TeamAvatarBadge } from "./TeamNavBits";
import {
  formatSkillDateSlash,
  formatSkillOriginLabel,
  formatSkillUpdatedShort,
  skillOriginExternalUrl,
  skillOriginIconName,
} from "./skillTreeModel";
import { matchesText } from "../../utils/pinyin";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";

const LABEL_PALETTE = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#06b6d4"];

export function SkillPropertiesSidebar(props: {
  skill: () => TeamSkillDetail;
  isGuest: () => boolean;
  onOpenHistory: () => void;
  onChanged: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const currentSpaceId = () =>
    props.skill().space_id || resolveActiveSpaceId();
  const propsOpen = signal(true);
  const employeesOpen = signal(true);
  const labelPopoverOpen = signal(false);
  const labelQuery = signal("");
  const attachPopoverOpen = signal(false);
  const attachQuery = signal("");
  const busy = signal(false);

  const canManage = () => !props.isGuest() && props.skill().can_manage !== false;

  // Merge authoritative detail.employees with local employeeBoundSkillsById fallback in Demo mode
  const boundEmployees = (): TeamSkillEmployeeBinding[] => {
    const sk = props.skill();
    if (sk.employees.length > 0 || connectionMode() === "real") {
      return sk.employees;
    }
    const boundMap = employeeBoundSkillsById();
    const out: TeamSkillEmployeeBinding[] = [];
    for (const emp of spaceEmployees()) {
      const hit = (boundMap[emp.id] ?? []).find((b) => b.id === sk.id);
      if (hit) {
        out.push({
          id: emp.id,
          name: emp.display_name,
          enabled: hit.enabled !== false,
          can_manage: emp.can_manage !== false,
        });
      }
    }
    return out;
  };

  const attachableEmployees = () => {
    const boundIds = new Set(boundEmployees().map((e) => e.id));
    const q = attachQuery().trim().toLowerCase();
    return spaceEmployees().filter(
      (e) =>
        !e.archived_at &&
        e.can_manage !== false &&
        !boundIds.has(e.id) &&
        (!q || matchesText(e.display_name, q)),
    );
  };

  const availableSkillLabels = () => {
    const q = labelQuery().trim().toLowerCase();
    return spaceLabels().filter(
      (l) => l.resource_type === "skill" && (!q || matchesText(l.name, q)),
    );
  };

  const canCreateInlineLabel = () => {
    const q = labelQuery().trim();
    if (!q) return false;
    return !spaceLabels().some(
      (l) => l.resource_type === "skill" && l.name.toLowerCase() === q.toLowerCase(),
    );
  };

  const creatorName = () => {
    const sk = props.skill();
    if (sk.created_by_name) return sk.created_by_name;
    const emp = spaceEmployees().find((e) => e.id === sk.created_by);
    return emp?.display_name || sk.created_by || "—";
  };

  const creatorKind = () => {
    const sk = props.skill();
    return spaceEmployees().some((e) => e.id === sk.created_by) ? "employee" : "member";
  };

  async function handleToggleLabel(labelId: string, labelName: string, labelColor?: string): Promise<void> {
    if (busy() || !canManage()) return;
    const sk = props.skill();
    const attached = (sk.labels ?? []).some((l) => l.id === labelId);
    busy.set(true);
    try {
      if (connectionMode() === "real" && credentials()) {
        if (attached) {
          await removeTeamSkillLabel(credentials()!, sk.id, labelId, refreshCurrentCredentials);
        } else {
          await addTeamSkillLabel(credentials()!, sk.id, labelId, refreshCurrentCredentials);
        }
      }
      const nextLabels = attached
        ? (sk.labels ?? []).filter((l) => l.id !== labelId)
        : [...(sk.labels ?? []), { id: labelId, name: labelName, color: labelColor }];
      applySkillDetailToStores({ ...sk, labels: nextLabels });
      props.onChanged();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleCreateAndAttachLabel(): Promise<void> {
    const name = labelQuery().trim();
    const sp = currentSpaceId();
    if (!name || !sp || busy() || !canManage()) return;
    busy.set(true);
    try {
      const existingCount = spaceLabels().filter((l) => l.resource_type === "skill").length;
      const color = LABEL_PALETTE[existingCount % LABEL_PALETTE.length];
      const created = await createSpaceLabelAction({
        mode: connectionMode(),
        creds: credentials(),
        spaceId: sp,
        name,
        color,
        resource_type: "skill",
        refreshToken: refreshCurrentCredentials,
      });
      if (created) {
        const sk = props.skill();
        if (connectionMode() === "real" && credentials()) {
          await addTeamSkillLabel(credentials()!, sk.id, created.id, refreshCurrentCredentials);
        }
        applySkillDetailToStores({
          ...sk,
          labels: [...(sk.labels ?? []), { id: created.id, name: created.name, color: created.color }],
        });
        labelQuery.set("");
        props.onChanged();
      }
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleAttachEmployee(empId: string, empName: string): Promise<void> {
    if (busy()) return;
    const sk = props.skill();
    busy.set(true);
    try {
      if (connectionMode() === "real" && credentials()) {
        const updated = await bindEmployeeSkills(credentials()!, empId, [sk.id], refreshCurrentCredentials);
        employeeBoundSkillsById.update((m) => ({ ...m, [empId]: updated }));
      } else {
        const cur = employeeBoundSkillsById()[empId] ?? [];
        if (!cur.some((x) => x.id === sk.id)) {
          employeeBoundSkillsById.update((m) => ({
            ...m,
            [empId]: [...cur, { id: sk.id, name: sk.name, enabled: true, origin: sk.origin?.type ?? "manual" }],
          }));
        }
      }
      const nextEmployees: TeamSkillEmployeeBinding[] = boundEmployees().some((e) => e.id === empId)
        ? boundEmployees()
        : [...boundEmployees(), { id: empId, name: empName, enabled: true, can_manage: true }];
      applySkillDetailToStores({ ...sk, employees: nextEmployees, employee_count: nextEmployees.length });
      spaceSkills.update((list) =>
        list.map((s) => (s.id === sk.id ? { ...s, employee_count: nextEmployees.length } : s)),
      );
      attachPopoverOpen.set(false);
      attachQuery.set("");
      showToast({ title: trVars("team.org.skills.attachedToast", { name: empName }), tone: "success" });
      props.onChanged();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleToggleEmployeeEnabled(emp: TeamSkillEmployeeBinding, enabled: boolean): Promise<void> {
    if (busy()) return;
    const sk = props.skill();
    busy.set(true);
    try {
      if (connectionMode() === "real" && credentials()) {
        const updated = await setEmployeeBoundSkillEnabled(
          credentials()!,
          emp.id,
          sk.id,
          enabled,
          refreshCurrentCredentials,
        );
        employeeBoundSkillsById.update((m) => ({ ...m, [emp.id]: updated }));
      } else {
        employeeBoundSkillsById.update((m) => ({
          ...m,
          [emp.id]: (m[emp.id] ?? []).map((x) => (x.id === sk.id ? { ...x, enabled } : x)),
        }));
      }
      const nextEmployees = boundEmployees().map((e) => (e.id === emp.id ? { ...e, enabled } : e));
      applySkillDetailToStores({ ...sk, employees: nextEmployees });
      props.onChanged();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleDetachEmployee(emp: TeamSkillEmployeeBinding): Promise<void> {
    if (busy()) return;
    const sk = props.skill();
    busy.set(true);
    try {
      if (connectionMode() === "real" && credentials()) {
        const updated = await unbindEmployeeSkill(credentials()!, emp.id, sk.id, refreshCurrentCredentials);
        employeeBoundSkillsById.update((m) => ({ ...m, [emp.id]: updated }));
      } else {
        employeeBoundSkillsById.update((m) => ({
          ...m,
          [emp.id]: (m[emp.id] ?? []).filter((x) => x.id !== sk.id),
        }));
      }
      const nextEmployees = boundEmployees().filter((e) => e.id !== emp.id);
      applySkillDetailToStores({ ...sk, employees: nextEmployees, employee_count: nextEmployees.length });
      spaceSkills.update((list) =>
        list.map((s) => (s.id === sk.id ? { ...s, employee_count: nextEmployees.length } : s)),
      );
      props.onChanged();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  const originUrl = () => skillOriginExternalUrl(props.skill().origin);
  const totalFilesCount = () => {
    const support = props.skill().files.filter((f) => f.path.toLowerCase() !== "skill.md");
    return 1 + support.length;
  };
  const updatedText = () => formatSkillUpdatedShort(props.skill().updated_at);

  function PropRow(rowProps: { label: string; children: JSX.Element; alignTop?: boolean }) {
    return (
      <View
        style={{
          flexDirection: "row",
          alignItems: rowProps.alignTop ? "flex-start" : "center",
          minHeight: 30,
          gap: SPACE["2"],
        }}
      >
        <Text
          style={{
            width: 66,
            flexShrink: 0,
            paddingTop: rowProps.alignTop ? 4 : 0,
            fontSize: FONT.xs,
            color: themeColor("text-tertiary", tokens().textTertiary),
          }}
        >
          {rowProps.label}
        </Text>
        <View style={{ flex: 1, minWidth: 0 }}>{rowProps.children}</View>
      </View>
    );
  }

  return (
    <View
      testID="team-skill-properties-sidebar"
      style={{
        width: 280,
        flexShrink: 0,
        minHeight: 0,
        borderLeftWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
      }}
    >
      <Scroll style={{ flex: 1, minHeight: 0, paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3.5"] }}>
        <View style={{ gap: SPACE["5"] }}>
          {/* 属性 Section */}
          <View style={{ gap: SPACE["2"] }}>
            <Button
              onPress={() => propsOpen.set(!propsOpen())}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
                alignSelf: "flex-start",
              }}
            >
              <Text
                style={{
                  fontSize: FONT["13"],
                  fontWeight: WEIGHT.medium,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              >
                {tr("team.skills.detail.properties")}
              </Text>
              <Icon
                name={propsOpen() ? "chevron-down" : "chevron-right"}
                size={12}
                color={themeColor("text-tertiary", tokens().textTertiary)}
              />
            </Button>

            <If when={propsOpen()}>
              <View style={{ gap: SPACE["1"] }}>
                {/* 来源 */}
                <PropRow label={tr("team.skills.detail.source")}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                    <Icon
                      name={skillOriginIconName(props.skill().origin)}
                      size={12}
                      color={themeColor("text-secondary", tokens().textSecondary)}
                    />
                    <If
                      when={Boolean(originUrl())}
                      else={
                        <Text
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontSize: FONT.xs,
                            color: themeColor("text-primary", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {formatSkillOriginLabel(props.skill().origin)}
                        </Text>
                      }
                    >
                      <Button
                        onPress={() => {
                          const u = originUrl();
                          if (u) void openUrl(u);
                        }}
                        hoverStyle={{ opacity: 0.78 }}
                        style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}
                      >
                        <Text
                          style={{
                            fontSize: FONT.xs,
                            color: themeColor("text-primary", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {formatSkillOriginLabel(props.skill().origin)}
                        </Text>
                      </Button>
                    </If>
                  </View>
                  <If when={Boolean(props.skill().origin?.source_path || (!originUrl() && props.skill().origin?.source_url))}>
                    <Text
                      style={{
                        fontSize: FONT["11"],
                        color: themeColor("text-tertiary", tokens().textTertiary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {props.skill().origin?.source_path || props.skill().origin?.source_url || ""}
                    </Text>
                  </If>
                </PropRow>

                {/* 创建者 */}
                <PropRow label={tr("team.skills.detail.creator")}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                    <TeamAvatarBadge name={creatorName()} kind={creatorKind()} size="sm" />
                    <Text
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: FONT.xs,
                        color: themeColor("text-primary", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {creatorName()}
                    </Text>
                  </View>
                </PropRow>

                {/* 版本 (clickable -> History Modal) */}
                <PropRow label={tr("team.skills.detail.version")}>
                  <Button
                    testID="team-skill-props-version"
                    onPress={props.onOpenHistory}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: SPACE["1"],
                      marginHorizontal: -6,
                      paddingHorizontal: 6,
                      paddingVertical: 3,
                      borderRadius: RADIUS.sm,
                    }}
                  >
                    <Text
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: FONT.xs,
                        color: themeColor("text-primary", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {`${trVars("team.skills.detail.historyVersion", {
                        version: String(props.skill().version ?? 1),
                      })}${
                        updatedText()
                          ? ` · ${trVars("team.skills.detail.updatedShort", { when: updatedText() })}`
                          : ""
                      }`}
                    </Text>
                    <Icon name="chevron-right" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </Button>
                </PropRow>

                {/* 文件 */}
                <PropRow label={tr("team.skills.detail.files")}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {trVars("team.skills.detail.fileCount", { count: String(totalFilesCount()) })}
                  </Text>
                </PropRow>

                {/* 创建于 */}
                <PropRow label={tr("team.skills.detail.createdOn")}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {formatSkillDateSlash(props.skill().created_at)}
                  </Text>
                </PropRow>

                {/* 标签 */}
                <PropRow label={tr("team.skills.detail.labels")} alignTop>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1"], paddingTop: 2 }}>
                    <If when={(props.skill().labels ?? []).length === 0}>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.skills.detail.noLabels")}
                      </Text>
                    </If>
                    <Each of={props.skill().labels ?? []} key={(l) => l.id}>
                      {(lbl) => (
                        <View
                          testID={`team-skill-label-chip-${lbl().id}`}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 4,
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: RADIUS.full,
                            borderWidth: 1,
                            borderColor: themeColor("border-default", tokens().borderDefault),
                          }}
                        >
                          <View
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: RADIUS.full,
                              backgroundColor: lbl().color || "#3b82f6",
                            }}
                          />
                          <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
                            {lbl().name}
                          </Text>
                          <If when={canManage()}>
                            <Button
                              testID={`team-skill-label-remove-${lbl().id}`}
                              onPress={() => void handleToggleLabel(lbl().id, lbl().name, lbl().color)}
                              style={{ padding: 1 }}
                            >
                              <Icon name="x" size={10} color={themeColor("text-tertiary", tokens().textTertiary)} />
                            </Button>
                          </If>
                        </View>
                      )}
                    </Each>
                    <If when={canManage()}>
                      <AppPopover
                        open={labelPopoverOpen()}
                        onOpenChange={({ open }) => {
                          labelPopoverOpen.set(open);
                          if (!open) labelQuery.set("");
                        }}
                        align="end"
                        popupStyle={{ padding: 0 }}
                        trigger={
                          <Button
                            testID="team-skill-label-picker-btn"
                            accessibilityLabel={tr("team.skills.detail.addLabel")}
                            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: RADIUS.sm,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Icon name="tag" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                          </Button>
                        }
                      >
                        <View style={{ width: 220, padding: SPACE["2"], gap: SPACE["1.5"] }}>
                          <Input
                            autoCorrect={false}
                            testID="team-skill-label-search"
                            value={labelQuery()}
                            placeholder={tr("team.skills.detail.addLabel")}
                            onChange={({ value }) => labelQuery.set(value)}
                            style={{
                              height: 28,
                              paddingHorizontal: SPACE["2"],
                              borderRadius: RADIUS.md,
                              borderWidth: 1,
                              borderColor: themeColor("border-default", tokens().borderDefault),
                              backgroundColor: themeColor("content-area", tokens().surface),
                              fontSize: FONT.xs,
                              color: themeColor("text-primary", tokens().textPrimary),
                              placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                            }}
                          />
                          <Each of={availableSkillLabels()} key={(l) => l.id}>
                            {(opt) => {
                              const checked = () => (props.skill().labels ?? []).some((x) => x.id === opt().id);
                              return (
                                <Button
                                  testID={`team-skill-label-opt-${opt().id}`}
                                  onPress={() => void handleToggleLabel(opt().id, opt().name, opt().color)}
                                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: SPACE["2"],
                                    paddingHorizontal: SPACE["2"],
                                    paddingVertical: SPACE["1.5"],
                                    borderRadius: RADIUS.md,
                                  }}
                                >
                                  <View
                                    style={{
                                      width: 8,
                                      height: 8,
                                      borderRadius: RADIUS.full,
                                      backgroundColor: opt().color || "#3b82f6",
                                    }}
                                  />
                                  <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                                    {opt().name}
                                  </Text>
                                  <If when={checked()}>
                                    <Icon name="check" size={12} color={themeColor("text-primary", tokens().textPrimary)} />
                                  </If>
                                </Button>
                              );
                            }}
                          </Each>
                          <If when={canCreateInlineLabel()}>
                            <Button
                              testID="team-skill-label-create-btn"
                              onPress={() => void handleCreateAndAttachLabel()}
                              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: SPACE["1.5"],
                                paddingHorizontal: SPACE["2"],
                                paddingVertical: SPACE["1.5"],
                                borderTopWidth: 1,
                                borderColor: themeColor("border-default", tokens().borderDefault),
                                borderRadius: RADIUS.sm,
                              }}
                            >
                              <Icon name="plus" size={12} color={themeColor("text-primary", tokens().textPrimary)} />
                              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                                {trVars("team.skills.detail.createLabel", { name: labelQuery().trim() })}
                              </Text>
                            </Button>
                          </If>
                        </View>
                      </AppPopover>
                    </If>
                  </View>
                </PropRow>
              </View>
            </If>
          </View>

          {/* 数字员工 (N) Section */}
          <View testID="team-skill-bound-employees-panel" style={{ gap: SPACE["2.5"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
              <Button
                onPress={() => employeesOpen.set(!employeesOpen())}
                style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}
              >
                <Text
                  style={{
                    fontSize: FONT["13"],
                    fontWeight: WEIGHT.medium,
                    color: themeColor("text-primary", tokens().textPrimary),
                  }}
                >
                  {trVars("team.skills.detail.employeesCount", { count: String(boundEmployees().length) })}
                </Text>
                <Icon
                  name={employeesOpen() ? "chevron-down" : "chevron-right"}
                  size={12}
                  color={themeColor("text-tertiary", tokens().textTertiary)}
                />
              </Button>

              <If when={!props.isGuest() && attachableEmployees().length > 0}>
                <AppPopover
                  open={attachPopoverOpen()}
                  onOpenChange={({ open }) => {
                    attachPopoverOpen.set(open);
                    if (!open) attachQuery.set("");
                  }}
                  align="end"
                  popupStyle={{ padding: 0 }}
                  trigger={
                    <Button
                      testID="team-skill-attach-btn"
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 26,
                        paddingHorizontal: SPACE["2.5"],
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.skills.detail.attach")}
                      </Text>
                    </Button>
                  }
                >
                  <View style={{ width: 240, padding: SPACE["2"], gap: SPACE["1.5"] }}>
                    <Input
                      autoCorrect={false}
                      testID="team-skill-attach-search"
                      value={attachQuery()}
                      placeholder={tr("team.org.skills.attachPick")}
                      onChange={({ value }) => attachQuery.set(value)}
                      style={{
                        height: 28,
                        paddingHorizontal: SPACE["2"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        backgroundColor: themeColor("content-area", tokens().surface),
                        fontSize: FONT.xs,
                        color: themeColor("text-primary", tokens().textPrimary),
                        placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                      }}
                    />
                    <Each of={attachableEmployees()} key={(e) => e.id}>
                      {(emp) => (
                        <Button
                          testID={`team-skill-bind-emp-${emp().id}`}
                          disabled={busy()}
                          onPress={() => void handleAttachEmployee(emp().id, emp().display_name)}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE["2"],
                            paddingHorizontal: SPACE["2"],
                            paddingVertical: SPACE["1.5"],
                            borderRadius: RADIUS.md,
                          }}
                        >
                          <TeamAvatarBadge name={emp().display_name} avatar={emp().avatar} kind="employee" size="sm" />
                          <Text
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontSize: FONT.xs,
                              color: themeColor("text-primary", tokens().textPrimary),
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                          >
                            {emp().display_name}
                          </Text>
                        </Button>
                      )}
                    </Each>
                  </View>
                </AppPopover>
              </If>
            </View>

            <If when={employeesOpen()}>
              <If
                when={boundEmployees().length > 0}
                else={
                  <View
                    style={{
                      paddingVertical: SPACE["3.5"],
                      paddingHorizontal: SPACE["3"],
                      borderRadius: RADIUS.lg,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), textAlign: "center" }}>
                      {tr("team.skills.detail.noBoundEmployees")}
                    </Text>
                  </View>
                }
              >
                <View style={{ gap: SPACE["1"] }}>
                  <Each of={boundEmployees()} key={(b) => b.id}>
                    {(emp) => {
                      const catalogEmp = () => spaceEmployees().find((x) => x.id === emp().id);
                      return (
                        <View
                          testID={`team-skill-bound-emp-${emp().id}`}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE["2"],
                            paddingHorizontal: SPACE["2"],
                            paddingVertical: SPACE["1.5"],
                            borderRadius: RADIUS.md,
                          }}
                        >
                          <Button
                            onPress={() => {
                              selectedEmployeeId.set(emp().id);
                              activeTeamNav.set("employees");
                            }}
                            hoverStyle={{ opacity: 0.8 }}
                            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"], alignSelf: "stretch" }}
                          >
                            <TeamAvatarBadge
                              name={emp().name}
                              avatar={catalogEmp()?.avatar}
                              kind="employee"
                              size="md"
                            />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text
                                style={{
                                  fontSize: FONT.xs,
                                  fontWeight: WEIGHT.medium,
                                  color: themeColor("text-primary", tokens().textPrimary),
                                  numberOfLines: 1,
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {emp().name}
                              </Text>
                              <If when={Boolean(catalogEmp()?.description)}>
                                <Text
                                  style={{
                                    fontSize: FONT["11"],
                                    color: themeColor("text-tertiary", tokens().textTertiary),
                                    numberOfLines: 1,
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {catalogEmp()?.description ?? ""}
                                </Text>
                              </If>
                            </View>
                          </Button>
                          <AppSwitch
                            checked={emp().enabled}
                            disabled={busy() || props.isGuest() || !emp().can_manage}
                            onChange={(next) => void handleToggleEmployeeEnabled(emp(), next)}
                            accessibilityLabel={emp().name}
                          />
                          <If when={!props.isGuest() && emp().can_manage}>
                            <Button
                              testID={`team-skill-unbind-emp-${emp().id}`}
                              accessibilityLabel={tr("team.skills.detail.detach")}
                              disabled={busy()}
                              onPress={() => void handleDetachEmployee(emp())}
                              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: RADIUS.sm,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Icon name="x" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                            </Button>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </If>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
