/**
 * INPUT:  `open`, `onOpenChange`, active space members & digital employees, and `createSquadInSpace`.
 * OUTPUT: Centered 520px `CreateSquadDialog` matching Electron 2.2.1 (`#73`: squad avatar + pill
 *         name input, description textarea, searchable leader employee picker, multi-select
 *         grouped member/employee picker, and `pushModalEscape` global Escape layering).
 * POS:    Team Create Squad modal (`src/features/team/CreateSquadDialog.tsx`).
 */
import { Scroll, signal, Text, View, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, createSquadInSpace, credentials } from "../../state/appStore";
import { selectedSquadId, spaceMembers } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees } from "../../state/teamStore";
import { getSpaceCatalog } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { TeamDialogShell } from "./TeamDialogShell";
import { TeamAvatarBadge } from "./TeamNavBits";
import { SquadAvatarControl } from "./squads/SquadAvatarControl";
import { squadProblem } from "./squads/squadActions";
import type { TeamSquadDetail } from "../../transport/types";
import { matchesText } from "../../utils/pinyin";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";

interface PickedSquadMember {
  member_type: "member" | "employee";
  member_id: string;
  label: string;
}

export function CreateSquadDialog(props: {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <If when={props.open()}>
      <CreateSquadDialogInner onOpenChange={props.onOpenChange} />
    </If>
  );
}

function CreateSquadDialogInner(props: {
  onOpenChange: (open: boolean) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const nameDraft = signal("");
  const descDraft = signal("");
  const avatar = signal("");
  const leaderId = signal("");
  const pickedMembers = signal<PickedSquadMember[]>([]);
  const activePicker = signal<"leader" | "members" | null>(null);
  const leaderQuery = signal("");
  const memberQuery = signal("");
  const nameFocused = signal(false);
  const submitting = signal(false);
  const errorText = signal<string | null>(null);
  const nameInputRef = signal<ViewRef | null>(null);
  setTimeout(() => nameInputRef()?.focus(), 0);

  const spId = resolveActiveSpaceId;
  const myId = () => credentials()?.userId ?? "";
  const eligibleLeaders = () =>
    spaceEmployees().filter((e) => e.status !== "archived" && !e.archived_at && e.can_invoke !== false);

  const selectedLeader = () => eligibleLeaders().find((e) => e.id === leaderId()) ?? null;

  const filteredMyLeaders = () => {
    const q = leaderQuery().trim().toLowerCase();
    return eligibleLeaders().filter((e) => {
      const mine = Boolean(e.is_owner || (myId() && e.owner_id === myId()));
      if (!mine) return false;
      if (!q) return true;
      return matchesText(e.display_name || e.name, q) || matchesText(e.name, q);
    });
  };
  const filteredSpaceLeaders = () => {
    const q = leaderQuery().trim().toLowerCase();
    return eligibleLeaders().filter((e) => {
      const mine = Boolean(e.is_owner || (myId() && e.owner_id === myId()));
      if (mine) return false;
      if (!q) return true;
      return matchesText(e.display_name || e.name, q) || matchesText(e.name, q);
    });
  };

  const humanMembers = () => {
    const direct = spaceMembers().filter((m) => m.kind !== "ai");
    if (direct.length > 0) {
      return direct.map((m) => ({ id: m.user_id, label: m.display_name || m.username }));
    }
    const cat = getSpaceCatalog(spId());
    return Object.values(cat.members).map((m) => ({ id: m.id, label: m.display_name || m.name }));
  };

  const filteredHumanMembers = () => {
    const q = memberQuery().trim().toLowerCase();
    return humanMembers().filter((m) => !q || matchesText(m.label, q));
  };
  const filteredEmployeeMembers = () => {
    const q = memberQuery().trim().toLowerCase();
    return eligibleLeaders().filter((e) => {
      if (e.id === leaderId()) return false;
      if (!q) return true;
      return matchesText(e.display_name || e.name, q) || matchesText(e.name, q);
    });
  };

  function togglePickedMember(item: PickedSquadMember): void {
    const exists = pickedMembers().some(
      (m) => m.member_type === item.member_type && m.member_id === item.member_id,
    );
    if (exists) {
      pickedMembers.set(
        pickedMembers().filter(
          (m) => !(m.member_type === item.member_type && m.member_id === item.member_id),
        ),
      );
    } else {
      pickedMembers.set([...pickedMembers(), item]);
    }
  }

  const resolvedLeaderId = () => leaderId() || eligibleLeaders()[0]?.id || "";
  /** For its picture: who is chosen so far. */
  const drafted = (): TeamSquadDetail => {
    const leader = selectedLeader();
    const first = leader ? [{ member_type: "employee" as const, member_id: leader.id, name: leader.display_name || leader.name }] : [];
    const others = pickedMembers().map((member) => ({ member_type: member.member_type, member_id: member.member_id, name: member.label }));
    return { id: "", name: nameDraft(), description: "", member_ids: [], avatar: avatar(), member_preview: [...first, ...others].slice(0, 3) };
  };
  const canSubmit = () => {
    if (!nameDraft().trim() || submitting()) return false;
    if (connectionMode() === "real") return Boolean(resolvedLeaderId());
    return true;
  };

  async function handleSubmit(): Promise<void> {
    const name = nameDraft().trim();
    if (!name || submitting()) return;
    const effectiveLeaderId = resolvedLeaderId();
    if (connectionMode() === "real" && !effectiveLeaderId) {
      errorText.set(tr("team.squads.modal.leaderRequired"));
      return;
    }
    submitting.set(true);
    errorText.set(null);
    try {
      const failed: string[] = [];
      const made = await createSquadInSpace(name, {
        description: descDraft().trim(),
        leader_id: effectiveLeaderId || undefined,
        avatar: avatar(),
        members: pickedMembers().map((m) => ({ member_type: m.member_type, member_id: m.member_id })),
        onMemberFailed: (id, err) => failed.push(trVars("teamSquads.create.memberFailed", { name: pickedMembers().find((m) => m.member_id === id)?.label ?? id, error: squadProblem(err) })),
      });
      for (const title of failed) showToast({ title, tone: "error" });
      if (failed.length === 0) showToast({ title: tr("teamSquads.create.created"), tone: "success" });
      if (made) selectedSquadId.set(made);
      props.onOpenChange(false);
    } catch (err) {
      errorText.set(squadProblem(err));
    } finally {
      submitting.set(false);
    }
  }

  return (
    <TeamDialogShell
      testID="team-new-squad-dialog"
      escapeId="team-create-squad-dialog"
      onClose={() => props.onOpenChange(false)}
      canDismiss={() => !submitting()}
      onEscape={() => {
        if (!activePicker()) return false;
        activePicker.set(null);
        return true;
      }}
      onSubmitShortcut={() => void handleSubmit()}
      cardStyle={() => ({
        width: 520,
        maxWidth: "96%",
        maxHeight: "88%",
        overflow: "visible",
      })}
    >
          {/* Header (`#73`) */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingLeft: SPACE["6"],
              paddingRight: SPACE["4"],
              paddingTop: SPACE["5"],
              paddingBottom: SPACE["3"],
            }}
          >
            <Text style={{ fontSize: 18, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.squads.modal.title")}
            </Text>
            <Button
              testID="team-new-squad-close"
              accessibilityLabel={tr("common.close")}
              onPress={() => props.onOpenChange(false)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ width: 30, height: 30, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="x" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          </View>

          {/* Form Body (`#73`) */}
          <View style={{ paddingHorizontal: SPACE["6"], gap: SPACE["4"], paddingBottom: SPACE["3"] }}>
            {/* 1. Name with squad icon badge + pill input */}
            <View style={{ gap: SPACE["1.5"] }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.squads.modal.nameLabel")}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
                <SquadAvatarControl testID="team-new-squad-avatar" label={tr("teamSquads.create.avatar")} squad={drafted()} size={40} onChange={(value) => avatar.set(value)} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Input
                    autoCorrect={false}
                    ref={(node) => nameInputRef.set(node)}
                    testID="team-new-squad-name"
                    value={nameDraft()}
                    placeholder={tr("team.squads.modal.namePlaceholder")}
                    onFocusIn={() => nameFocused.set(true)}
                    onFocusOut={() => nameFocused.set(false)}
                    onChange={({ value }) => nameDraft.set(value)}
                    onSubmit={() => void handleSubmit()}
                    style={{
                      height: 40,
                      paddingHorizontal: SPACE["4"],
                      borderRadius: RADIUS.full,
                      borderWidth: nameFocused() ? 2 : 1,
                      borderColor: nameFocused()
                        ? "#8aa6df"
                        : themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      fontSize: FONT.sm,
                      color: themeColor("text-primary", tokens().textPrimary),
                      placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                    }}
                  />
                </View>
              </View>
            </View>

            {/* 2. Description textarea */}
            <View style={{ gap: SPACE["1.5"] }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.squads.modal.descLabel")}
              </Text>
              <Input
                autoCorrect={false}
                testID="team-new-squad-desc"
                multiline
                value={descDraft()}
                placeholder={tr("team.squads.modal.descPlaceholder")}
                onChange={({ value }) => descDraft.set(value)}
                style={{
                  minHeight: 68,
                  paddingHorizontal: SPACE["3.5"],
                  paddingVertical: SPACE["2.5"],
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  fontSize: FONT["13"],
                  color: themeColor("text-primary", tokens().textPrimary),
                  placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                }}
              />
            </View>

            {/* 3. Leader searchable pill dropdown */}
            <View style={{ gap: SPACE["1.5"] }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.squads.modal.leaderLabel")}
              </Text>
              <If
                when={eligibleLeaders().length > 0}
                else={
                  <View
                    style={{
                      paddingHorizontal: SPACE["3"],
                      paddingVertical: SPACE["2.5"],
                      borderRadius: RADIUS.lg,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {tr("team.squads.modal.noEmployees")}
                    </Text>
                  </View>
                }
              >
                <AppPopover
                  open={activePicker() === "leader"}
                  onOpenChange={({ open }) => {
                    activePicker.set(open ? "leader" : null);
                    if (!open) leaderQuery.set("");
                  }}
                  placement="bottom"
                  align="start"
                  popupStyle={{ width: 472, padding: 0, overflow: "hidden" }}
                  trigger={
                    <Button
                      testID="team-new-squad-leader-trigger"
                      hoverStyle={{ borderColor: themeColor("text-tertiary", tokens().textTertiary) }}
                      style={{
                        minHeight: 40,
                        width: "100%",
                        paddingHorizontal: SPACE["3.5"],
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: SPACE["2"],
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1, minWidth: 0 }}>
                        <If
                          when={Boolean(selectedLeader())}
                          else={<Icon name="user-plus" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />}
                        >
                          <TeamAvatarBadge
                            name={selectedLeader()!.display_name || selectedLeader()!.name}
                            avatar={selectedLeader()!.avatar}
                            kind="employee"
                            size="sm"
                          />
                        </If>
                        <Text
                          style={{
                            fontSize: FONT["13"],
                            color: selectedLeader()
                              ? themeColor("text-primary", tokens().textPrimary)
                              : themeColor("text-tertiary", tokens().textTertiary),
                            numberOfLines: 1,
                          }}
                        >
                          {selectedLeader()
                            ? (selectedLeader()!.display_name || selectedLeader()!.name)
                            : tr("team.squads.modal.leaderPlaceholder")}
                        </Text>
                      </View>
                      <Icon name="chevron-down" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    </Button>
                  }
                >
                  <View testID="team-new-squad-leader-popover" style={{ padding: SPACE["2"], gap: SPACE["1.5"] }}>
                    <Input
                      autoCorrect={false}
                      testID="team-new-squad-leader-search"
                      value={leaderQuery()}
                      placeholder={tr("team.create.searchPlaceholder")}
                      onChange={({ value }) => leaderQuery.set(value)}
                      style={{
                        height: 30,
                        paddingHorizontal: SPACE["2.5"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        backgroundColor: themeColor("surface", tokens().surface),
                        fontSize: FONT.xs,
                        color: themeColor("text-primary", tokens().textPrimary),
                      }}
                    />
                    <Scroll style={{ maxHeight: 210 }} contentStyle={{ gap: 2 }}>
                      <If when={filteredMyLeaders().length > 0}>
                        <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1"], fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {tr("team.squads.modal.myEmployees")}
                        </Text>
                        <Each of={filteredMyLeaders()} key={(e) => e.id}>
                          {(emp) => (
                            <Button
                              testID={`team-new-squad-leader-opt-${emp().id}`}
                              onPress={() => {
                                leaderId.set(emp().id);
                                pickedMembers.set(
                                  pickedMembers().filter((m) => !(m.member_type === "employee" && m.member_id === emp().id)),
                                );
                                activePicker.set(null);
                              }}
                              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                              style={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                            >
                              <TeamAvatarBadge name={emp().display_name || emp().name} avatar={emp().avatar} kind="employee" size="sm" />
                              <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                                {emp().display_name || emp().name}
                              </Text>
                              <If when={leaderId() === emp().id}>
                                <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                              </If>
                            </Button>
                          )}
                        </Each>
                      </If>
                      <If when={filteredSpaceLeaders().length > 0}>
                        <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1"], fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {tr("team.squads.modal.spaceEmployees")}
                        </Text>
                        <Each of={filteredSpaceLeaders()} key={(e) => e.id}>
                          {(emp) => (
                            <Button
                              testID={`team-new-squad-leader-opt-${emp().id}`}
                              onPress={() => {
                                leaderId.set(emp().id);
                                pickedMembers.set(
                                  pickedMembers().filter((m) => !(m.member_type === "employee" && m.member_id === emp().id)),
                                );
                                activePicker.set(null);
                              }}
                              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                              style={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                            >
                              <TeamAvatarBadge name={emp().display_name || emp().name} avatar={emp().avatar} kind="employee" size="sm" />
                              <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                                {emp().display_name || emp().name}
                              </Text>
                              <If when={leaderId() === emp().id}>
                                <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                              </If>
                            </Button>
                          )}
                        </Each>
                      </If>
                    </Scroll>
                  </View>
                </AppPopover>
              </If>
            </View>

            {/* 4. Optional Members multi-select searchable pill dropdown */}
            <View style={{ gap: SPACE["1.5"] }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.squads.modal.membersLabel")}
              </Text>
              <AppPopover
                open={activePicker() === "members"}
                onOpenChange={({ open }) => {
                  activePicker.set(open ? "members" : null);
                  if (!open) memberQuery.set("");
                }}
                placement="top"
                align="start"
                popupStyle={{ width: 472, padding: 0, overflow: "hidden" }}
                trigger={
                  <Button
                    testID="team-new-squad-members-trigger"
                    hoverStyle={{ borderColor: themeColor("text-tertiary", tokens().textTertiary) }}
                    style={{
                      minHeight: 40,
                      width: "100%",
                      paddingHorizontal: SPACE["3.5"],
                      paddingVertical: SPACE["1.5"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: SPACE["2"],
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE["1.5"], flex: 1, minWidth: 0 }}>
                      <If
                        when={pickedMembers().length > 0}
                        else={
                          <>
                            <Icon name="user-plus" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                            <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                              {tr("team.squads.modal.membersPlaceholder")}
                            </Text>
                          </>
                        }
                      >
                        <Each of={pickedMembers()} key={(m) => `${m.member_type}:${m.member_id}`}>
                          {(m) => (
                            <View
                              style={{
                                height: 24,
                                paddingHorizontal: SPACE["2"],
                                borderRadius: RADIUS.full,
                                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                                flexDirection: "row",
                                alignItems: "center",
                                gap: SPACE["1"],
                              }}
                            >
                              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                                {m().label}
                              </Text>
                            </View>
                          )}
                        </Each>
                      </If>
                    </View>
                    <Icon name="chevron-down" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </Button>
                }
              >
                <View testID="team-new-squad-members-popover" style={{ padding: SPACE["2"], gap: SPACE["1.5"] }}>
                  <Input
                    autoCorrect={false}
                    testID="team-new-squad-members-search"
                    value={memberQuery()}
                    placeholder={tr("team.create.searchPlaceholder")}
                    onChange={({ value }) => memberQuery.set(value)}
                    style={{
                      height: 30,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface", tokens().surface),
                      fontSize: FONT.xs,
                      color: themeColor("text-primary", tokens().textPrimary),
                    }}
                  />
                  <Scroll style={{ maxHeight: 210 }} contentStyle={{ gap: 2 }}>
                    <If when={filteredHumanMembers().length > 0}>
                      <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1"], fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.create.groupMembers")}
                      </Text>
                      <Each of={filteredHumanMembers()} key={(m) => m.id}>
                        {(m) => {
                          const picked = () =>
                            pickedMembers().some((x) => x.member_type === "member" && x.member_id === m().id);
                          return (
                            <Button
                              testID={`team-new-squad-member-opt-member-${m().id}`}
                              onPress={() =>
                                togglePickedMember({ member_type: "member", member_id: m().id, label: m().label })
                              }
                              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                              style={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                            >
                              <TeamAvatarBadge name={m().label} kind="member" size="sm" />
                              <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                                {m().label}
                              </Text>
                              <If when={picked()}>
                                <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                              </If>
                            </Button>
                          );
                        }}
                      </Each>
                    </If>
                    <If when={filteredEmployeeMembers().length > 0}>
                      <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1"], fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.create.groupEmployees")}
                      </Text>
                      <Each of={filteredEmployeeMembers()} key={(e) => e.id}>
                        {(emp) => {
                          const picked = () =>
                            pickedMembers().some((x) => x.member_type === "employee" && x.member_id === emp().id);
                          return (
                            <Button
                              testID={`team-new-squad-member-opt-emp-${emp().id}`}
                              onPress={() =>
                                togglePickedMember({
                                  member_type: "employee",
                                  member_id: emp().id,
                                  label: emp().display_name || emp().name,
                                })
                              }
                              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                              style={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
                            >
                              <TeamAvatarBadge name={emp().display_name || emp().name} avatar={emp().avatar} kind="employee" size="sm" />
                              <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                                {emp().display_name || emp().name}
                              </Text>
                              <If when={picked()}>
                                <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                              </If>
                            </Button>
                          );
                        }}
                      </Each>
                    </If>
                  </Scroll>
                </View>
              </AppPopover>
            </View>
          </View>

          {/* Footer (`取消` + `创建小队`) */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: SPACE["2"],
              paddingHorizontal: SPACE["6"],
              paddingTop: SPACE["2"],
              paddingBottom: SPACE["5"],
            }}
          >
            <If when={Boolean(errorText()) || (connectionMode() === "real" && eligibleLeaders().length === 0)}>
              <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                {errorText() ?? tr("team.squads.modal.leaderRequired")}
              </Text>
            </If>
            <Button
              testID="team-new-squad-cancel"
              onPress={() => props.onOpenChange(false)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 34,
                paddingHorizontal: SPACE["4"],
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
              testID="team-new-squad-submit"
              disabled={!canSubmit()}
              onPress={() => void handleSubmit()}
              hoverStyle={canSubmit() ? { opacity: 0.92 } : undefined}
              style={{
                height: 34,
                paddingHorizontal: 18,
                borderRadius: RADIUS.full,
                backgroundColor: canSubmit()
                  ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                  : themeColor("text-tertiary", "#8C8C8A"),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: "#ffffff" }}>
                {tr("team.squads.modal.submit")}
              </Text>
            </Button>
          </View>
    </TeamDialogShell>
  );
}
