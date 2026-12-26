/**
 * INPUT:  `open`, `onOpenChange`, `onCreated`, active space employees & squads, and `createGoalInSpace`.
 * OUTPUT: Centered 640px `CreateGoalDialog` matching Electron 2.2.1 (`#63` collapsed boundaries,
 *         `#64` expanded 3-textarea boundaries, searchable Employee/Squad owner picker,
 *         6-week calendar due-date picker, inline token budget pill, and `pushModalEscape` layering).
 * POS:    Team Create Goal modal (`src/features/team/CreateGoalDialog.tsx`).
 */
import { Scroll, signal, Text, View, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, beatriceTooltip, DigitsInput } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, createGoalInSpace } from "../../state/appStore";
import { spaceEmployees, spaceSquads } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamGoalItem } from "../../transport/types";
import { CreateDatePicker } from "./CreateIssuePickers";
import { TeamDialogShell } from "./TeamDialogShell";
import { TeamAvatarBadge } from "./TeamNavBits";
import { matchesText } from "../../utils/pinyin";
import { messageOf } from "../../utils/errors";
import { parseGoalBudget } from "./goalBudget";

export interface CreateGoalOwnerValue {
  type: "employee" | "squad";
  id: string;
  name: string;
}

export function CreateGoalDialog(props: {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (goal: TeamGoalItem) => void;
}) {
  return (
    <If when={props.open()}>
      <CreateGoalDialogInner onOpenChange={props.onOpenChange} onCreated={props.onCreated} />
    </If>
  );
}

function CreateGoalDialogInner(props: {
  onOpenChange: (open: boolean) => void;
  onCreated?: (goal: TeamGoalItem) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const titleDraft = signal("");
  const descDraft = signal("");
  const doneWhenDraft = signal("");
  const boundariesOpen = signal(false);
  const scopeDraft = signal("");
  const constraintsDraft = signal("");
  const stopIfDraft = signal("");
  const owner = signal<CreateGoalOwnerValue | null>(null);
  const dueDate = signal<string | null>(null);
  const budgetDraft = signal("");
  const activePicker = signal<"owner" | "dueDate" | null>(null);
  const ownerQuery = signal("");
  const submitting = signal(false);
  const errorText = signal<string | null>(null);
  const titleInputRef = signal<ViewRef | null>(null);
  setTimeout(() => titleInputRef()?.focus(), 0);

  const liveEmployees = () => spaceEmployees().filter((e) => e.status !== "archived" && !e.archived_at);
  const liveSquads = () => spaceSquads().filter((s) => !s.archived_at);
  const defaultGoalOwner = (): CreateGoalOwnerValue | null => {
    const firstEmp = liveEmployees()[0];
    if (firstEmp) return { type: "employee", id: firstEmp.id, name: firstEmp.display_name || firstEmp.name };
    const firstSquad = liveSquads()[0];
    if (firstSquad) return { type: "squad", id: firstSquad.id, name: firstSquad.name };
    return null;
  };
  const resolvedOwner = () => owner() ?? defaultGoalOwner();
  const filteredEmployees = () => {
    const q = ownerQuery().trim().toLowerCase();
    const list = liveEmployees();
    if (!q) return list;
    return list.filter(
      (e) =>
        matchesText(e.display_name || e.name, q) ||
        matchesText(e.name, q),
    );
  };
  const filteredSquads = () => {
    const q = ownerQuery().trim().toLowerCase();
    const list = liveSquads();
    if (!q) return list;
    return list.filter((s) => matchesText(s.name, q));
  };

  const parsedBudget = () => parseGoalBudget(budgetDraft());

  const canSubmit = () => {
    if (!titleDraft().trim() || !parsedBudget().valid || submitting()) return false;
    if (connectionMode() === "real") {
      return Boolean(doneWhenDraft().trim()) && resolvedOwner() !== null;
    }
    return true;
  };

  async function handleSubmit(): Promise<void> {
    const title = titleDraft().trim();
    if (!title || submitting() || !parsedBudget().valid) return;
    const picked = resolvedOwner();
    const doneWhen = doneWhenDraft().trim();
    if (connectionMode() === "real") {
      if (!doneWhen) {
        errorText.set(tr("team.goals.modal.doneWhenRequired"));
        return;
      }
      if (!picked) {
        errorText.set(tr("team.goals.modal.ownerRequired"));
        return;
      }
    }
    submitting.set(true);
    errorText.set(null);
    try {
      const created = await createGoalInSpace({
        title,
        description: descDraft().trim() || undefined,
        done_when: doneWhen || title,
        scope: scopeDraft().trim() || undefined,
        constraints: constraintsDraft().trim() || undefined,
        stop_if: stopIfDraft().trim() || undefined,
        owner_type: picked ? picked.type : "employee",
        owner_id: picked?.id,
        owner_name: picked?.name,
        due_date: dueDate(),
        token_budget: parsedBudget().value,
      });
      props.onOpenChange(false);
      if (created) props.onCreated?.(created);
    } catch (err) {
      errorText.set(messageOf(err));
    } finally {
      submitting.set(false);
    }
  }

  const textareaBoxStyle = () => ({
    paddingHorizontal: SPACE["3"],
    paddingVertical: SPACE["2.5"],
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
    fontSize: FONT["13"],
    lineHeight: 20,
    color: themeColor("text-primary", tokens().textPrimary),
    placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
  });

  return (
    <TeamDialogShell
      testID="team-new-goal-form"
      escapeId="team-create-goal-dialog"
      onClose={() => props.onOpenChange(false)}
      onEscape={() => {
        if (!activePicker()) return false;
        activePicker.set(null);
        return true;
      }}
      onSubmitShortcut={() => void handleSubmit()}
      cardStyle={() => ({
        width: 640,
        maxWidth: "96%",
        maxHeight: 656,
        overflow: "visible",
      })}
    >
          {/* Header (`#63`, `#64` — upstream `ProjectDialog` title without right X button) */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: SPACE["6"],
              paddingTop: SPACE["5"],
              paddingBottom: SPACE["1.5"],
            }}
          >
            <Text style={{ fontSize: 18, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.goals.modal.title")}
            </Text>
          </View>

          {/* Scrollable Body (`#63` collapsed, `#64` expanded 3 boundary boxes + bottom attributes row inside body) */}
          <Scroll
            style={{ flexShrink: 1, maxHeight: 544 }}
            contentStyle={{
              paddingHorizontal: SPACE["6"],
              paddingTop: SPACE["2"],
              paddingBottom: SPACE["3"],
              gap: SPACE["3"],
            }}
          >
            {/* Objective Title & Optional Context */}
            <View style={{ gap: SPACE["1.5"] }}>
              <Input
                autoCorrect={false}
                ref={(node) => titleInputRef.set(node)}
                testID="team-new-goal-title"
                value={titleDraft()}
                placeholder={tr("team.goals.modal.objectivePlaceholder")}
                onChange={({ value }) => titleDraft.set(value)}
                style={{
                  paddingHorizontal: 0,
                  paddingVertical: 2,
                  borderWidth: 0,
                  backgroundColor: "transparent",
                  fontSize: 18,
                  fontWeight: WEIGHT.medium,
                  color: themeColor("text-primary", tokens().textPrimary),
                  placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                }}
              />
              <Input
                autoCorrect={false}
                testID="team-new-goal-desc"
                value={descDraft()}
                placeholder={tr("team.goals.modal.descPlaceholder")}
                onChange={({ value }) => descDraft.set(value)}
                style={{
                  paddingHorizontal: 0,
                  paddingVertical: 2,
                  borderWidth: 0,
                  backgroundColor: "transparent",
                  fontSize: FONT.sm,
                  color: themeColor("text-secondary", tokens().textSecondary),
                  placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                }}
              />
            </View>

            {/* Required `怎样算达成 * ⓘ` section */}
            <View style={{ gap: SPACE["1.5"], paddingTop: SPACE["1"] }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.goals.modal.doneWhenLabel")}
                </Text>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("error-fg", tokens().destructive) }}>
                  *
                </Text>
                <View tooltip={beatriceTooltip(tr("team.goals.modal.doneWhenTooltip"))}>
                  <Icon name="info" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </View>
              </View>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.goals.modal.doneWhenHint")}
              </Text>
              <Input
                autoCorrect={false}
                testID="team-new-goal-done-when"
                multiline
                value={doneWhenDraft()}
                placeholder={tr("team.goals.modal.doneWhenPlaceholder")}
                onChange={({ value }) => doneWhenDraft.set(value)}
                style={{ ...textareaBoxStyle(), minHeight: 84 }}
              />
            </View>

            {/* Collapsible `> 边界（可选） 改动范围、约束、停止条件` (`#63` -> `#64`) */}
            <View style={{ gap: SPACE["3"], paddingTop: SPACE["1"] }}>
              <Button
                testID="team-new-goal-boundaries-toggle"
                onPress={() => boundariesOpen.set(!boundariesOpen())}
                style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], alignSelf: "flex-start" }}
              >
                <Icon
                  name={boundariesOpen() ? "chevron-down" : "chevron-right"}
                  size={14}
                  color={themeColor("text-secondary", tokens().textSecondary)}
                />
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.goals.modal.boundariesTitle")}
                </Text>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.goals.modal.boundariesSummary")}
                </Text>
              </Button>

              <If when={boundariesOpen()}>
                <View testID="team-new-goal-boundaries-body" style={{ gap: SPACE["3.5"], paddingLeft: SPACE["4"] }}>
                  <View style={{ gap: SPACE["1.5"] }}>
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"], flexWrap: "wrap" }}>
                      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.goals.modal.scopeLabel")}
                      </Text>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.goals.modal.scopeHint")}
                      </Text>
                    </View>
                    <Input
                      autoCorrect={false}
                      testID="team-new-goal-scope"
                      multiline
                      value={scopeDraft()}
                      placeholder={tr("team.goals.modal.scopePlaceholder")}
                      onChange={({ value }) => scopeDraft.set(value)}
                      style={{ ...textareaBoxStyle(), minHeight: 58 }}
                    />
                  </View>

                  <View style={{ gap: SPACE["1.5"] }}>
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"], flexWrap: "wrap" }}>
                      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.goals.modal.constraintsLabel")}
                      </Text>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.goals.modal.constraintsHint")}
                      </Text>
                    </View>
                    <Input
                      autoCorrect={false}
                      testID="team-new-goal-constraints"
                      multiline
                      value={constraintsDraft()}
                      placeholder={tr("team.goals.modal.constraintsPlaceholder")}
                      onChange={({ value }) => constraintsDraft.set(value)}
                      style={{ ...textareaBoxStyle(), minHeight: 58 }}
                    />
                  </View>

                  <View style={{ gap: SPACE["1.5"] }}>
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"], flexWrap: "wrap" }}>
                      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.goals.modal.stopIfLabel")}
                      </Text>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("team.goals.modal.stopIfHint")}
                      </Text>
                    </View>
                    <Input
                      autoCorrect={false}
                      testID="team-new-goal-stop-if"
                      multiline
                      value={stopIfDraft()}
                      placeholder={tr("team.goals.modal.stopIfPlaceholder")}
                      onChange={({ value }) => stopIfDraft.set(value)}
                      style={{ ...textareaBoxStyle(), minHeight: 58 }}
                    />
                  </View>
                </View>
              </If>
            </View>
            {/* Bottom Attributes Row inside scroll body matching upstream `CreateGoalDialog.tsx:99-119` */}
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                gap: SPACE["2"],
                marginTop: SPACE["1"],
                paddingTop: SPACE["2.5"],
                borderTopWidth: 1,
                borderColor: themeColor("border-default", tokens().borderSubtle),
              }}
            >
            {/* Owner Picker (`选择数字员工或小队`) */}
            <AppPopover
              open={activePicker() === "owner"}
              onOpenChange={({ open }) => {
                activePicker.set(open ? "owner" : null);
                if (!open) ownerQuery.set("");
              }}
              placement="top"
              align="start"
              popupStyle={{ width: 248, padding: 0, overflow: "hidden" }}
              trigger={
                <Button
                  testID="team-new-goal-owner-trigger"
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 30,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.md,
                    backgroundColor: activePicker() === "owner" ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <If
                    when={Boolean(owner())}
                    else={<Icon name="circle-user" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />}
                  >
                    <TeamAvatarBadge
                      name={owner()!.name}
                      kind={owner()!.type === "squad" ? "squad" : "employee"}
                      size="sm"
                    />
                  </If>
                  <Text
                    style={{
                      fontSize: FONT["13"],
                      color: owner()
                        ? themeColor("text-primary", tokens().textPrimary)
                        : themeColor("text-secondary", tokens().textSecondary),
                    }}
                  >
                    {owner() ? owner()!.name : tr("team.goals.modal.pickOwner")}
                  </Text>
                </Button>
              }
            >
              <View testID="team-new-goal-owner-popover" style={{ padding: SPACE["2"], gap: SPACE["1.5"] }}>
                <Input
                  autoCorrect={false}
                  testID="team-new-goal-owner-search"
                  value={ownerQuery()}
                  placeholder={tr("team.create.searchPlaceholder")}
                  onChange={({ value }) => ownerQuery.set(value)}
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
                <Scroll style={{ maxHeight: 240 }} contentStyle={{ gap: 2 }}>
                  <If when={filteredEmployees().length > 0}>
                    <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1"], fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {tr("team.create.groupEmployees")}
                    </Text>
                    <Each of={filteredEmployees()} key={(e) => e.id}>
                      {(emp) => {
                        const picked = () => owner()?.type === "employee" && owner()?.id === emp().id;
                        return (
                          <Button
                            testID={`team-new-goal-owner-emp-${emp().id}`}
                            onPress={() => {
                              owner.set({ type: "employee", id: emp().id, name: emp().display_name || emp().name });
                              activePicker.set(null);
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
                            <TeamAvatarBadge name={emp().display_name || emp().name} avatar={emp().avatar} kind="employee" size="sm" />
                            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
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
                  <If when={filteredSquads().length > 0}>
                    <Text style={{ paddingHorizontal: SPACE["2"], paddingTop: SPACE["1.5"], fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {tr("team.create.groupSquads")}
                    </Text>
                    <Each of={filteredSquads()} key={(s) => s.id}>
                      {(sq) => {
                        const picked = () => owner()?.type === "squad" && owner()?.id === sq().id;
                        return (
                          <Button
                            testID={`team-new-goal-owner-squad-${sq().id}`}
                            onPress={() => {
                              owner.set({ type: "squad", id: sq().id, name: sq().name });
                              activePicker.set(null);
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
                            <TeamAvatarBadge name={sq().name} kind="squad" size="sm" />
                            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1 }}>
                              {sq().name}
                            </Text>
                            <If when={picked()}>
                              <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                            </If>
                          </Button>
                        );
                      }}
                    </Each>
                  </If>
                  <If when={filteredEmployees().length === 0 && filteredSquads().length === 0}>
                    <Text style={{ padding: SPACE["2"], fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {tr("team.create.noMatches")}
                    </Text>
                  </If>
                </Scroll>
              </View>
            </AppPopover>

            {/* Due Date 6-week Calendar Picker */}
            <CreateDatePicker
              testIDPrefix="team-new-goal-due-date"
              icon="calendar"
              placeholder={tr("team.goals.modal.dueDate")}
              open={activePicker() === "dueDate"}
              onOpenChange={(open) => activePicker.set(open ? "dueDate" : null)}
              value={dueDate()}
              onSelect={(iso) => dueDate.set(iso)}
            />

            {/* Token Budget Inline Capsule (`[coins] 不限  tokens`) */}
            <View
              style={{
                height: 30,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.md,
                backgroundColor: themeColor("surface-hover-soft", tokens().surfaceChip),
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
              }}
            >
              <Icon name="coins" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
              <DigitsInput
                testID="team-new-goal-budget"
                label={tr("team.org.goals.budgetLabel")}
                value={budgetDraft()}
                placeholder={tr("team.goals.modal.budgetUnlimited")}
                onChange={(digits) => budgetDraft.set(digits)}
                style={{
                  width: 82,
                  height: 26,
                  paddingHorizontal: 0,
                  borderWidth: 0,
                  backgroundColor: "transparent",
                  fontSize: FONT["13"],
                  color: themeColor("text-primary", tokens().textPrimary),
                  placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                }}
              />
              <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.goals.modal.budgetUnit")}
              </Text>
            </View>
          </View>
          </Scroll>

          {/* Footer Action Row (`取消` + `创建`) */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: SPACE["2"],
              paddingHorizontal: SPACE["6"],
              paddingTop: SPACE["2"],
              paddingBottom: SPACE["4"],
            }}
          >
            <If when={Boolean(errorText())}>
              <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                {errorText() ?? ""}
              </Text>
            </If>
            <Button
              testID="team-new-goal-cancel"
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
              testID="team-new-goal-submit"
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
                {tr("team.org.goals.createAction")}
              </Text>
            </Button>
          </View>
    </TeamDialogShell>
  );
}
