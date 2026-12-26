/**
 * [INPUT]:  `spaceIssues`, `spaceEmployees`, `createIssueWakeup`, optional `fixedIssue`,
 *           optional custom `trigger`, and `onCreatedPayload` / `onDemoCreated` / `onRefresh` callbacks.
 * [OUTPUT]: Standardized Wakeup creation popover supporting both 2-step workspace creation (`TeamWakeupsTab`)
 *           and 1-step issue-bound creation (`IssueSidebarSections`), delegating Step 1 to
 *           `WakeupIssuePickerStep.tsx` and condition sub-forms to `WakeupConditionFields.tsx`.
 * [POS]:    Wakeup creation popover (`src/features/team/WakeupCreatePopover.tsx`).
 */
import { Scroll, signal, Text, View, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { spaceCustomProperties } from "../../state/teamP1Store";
import { bumpWakeupsRefreshRev, spaceEmployees, spaceIssues } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  createIssueWakeup,
  type CreateIssueWakeupPayload,
  type TeamSpaceWakeupRow,
} from "../../transport/teamClient";
import { messageOf } from "../../utils/errors";
import { matchesText } from "../../utils/pinyin";
import { localDay } from "./dateTimeValue";
import { TeamAvatarBadge } from "./TeamNavBits";
import { WakeupConditionFields } from "./WakeupConditionFields";
import { WakeupIssuePickerStep } from "./WakeupIssuePickerStep";
import {
  WAKEUP_COND_GROUPS,
  WAKEUP_INSTRUCTION_MAX_BYTES,
  buildTeamWakeupPayload,
  defaultCustomWakeupAt,
  defaultWakeupUntilDate,
  parseCustomWakeupAt,
  utf8ByteLength,
  type AtPresetKey,
  type RecurrenceKey,
  type WakeupConditionKey,
  type WakeupEventMode,
  type WakeupFieldTarget,
  type WakeupOtherIssueState,
  type WakeupPrEvent,
} from "./wakeupCreateModel";

export function WakeupCreatePopover(props: {
  fixedIssue?: () => { id: string; identifier: string; title: string } | null;
  defaultEmployeeId?: () => string;
  trigger?: () => ReturnType<typeof Button>;
  onDemoCreated?: (row: TeamSpaceWakeupRow) => void;
  onCreatedPayload?: (issueId: string, payload: CreateIssueWakeupPayload) => Promise<void> | void;
  onRefresh: () => void;
}) {
  const tokens = () => activeTheme().tokens;

  const createOpen = signal(false);
  const pickedIssue = signal<{ id: string; identifier: string; title: string } | null>(null);
  const issueQuery = signal("");
  const issueSearchRef = signal<ViewRef | null>(null);
  const cond = signal<WakeupConditionKey>("");
  const atPreset = signal<AtPresetKey>("1h");
  const customAtDraft = signal(defaultCustomWakeupAt());
  const recurrence = signal<RecurrenceKey>("daily");
  const untilDraft = signal(defaultWakeupUntilDate());
  const eventMode = signal<WakeupEventMode>("once");
  const maxFires = signal<number>(20);
  const waitDays = signal<number>(7);
  const onTimeout = signal<"wake" | "end">("wake");
  const fieldTarget = signal<WakeupFieldTarget>("status");
  const fieldStatusVal = signal("done");
  const fieldAssigneeType = signal<"member" | "employee">("employee");
  const fieldPropertyId = signal("");
  const fieldPropertyVal = signal("");
  const childrenStage = signal<number | null>(null);
  const filterActorType = signal<"member" | "employee" | "">("");
  const filterActorId = signal("");
  const prEvent = signal<WakeupPrEvent>("checks_finished");
  const otherIssueId = signal("");
  const otherIssueState = signal<WakeupOtherIssueState>("done");
  const customEventTypes = signal<string[]>(["comment.created"]);
  const filterEmployeeId = signal("");
  const wakeEmpId = signal("");
  const wakeEmpQuery = signal("");
  const wakePrompt = signal("");
  const createSubMenu = signal<"cond" | "at" | "freq" | "emp" | null>(null);
  const creating = signal(false);

  const effectiveIssue = () => props.fixedIssue?.() ?? pickedIssue();

  function resetCreatePopover(): void {
    pickedIssue.set(props.fixedIssue?.() ?? null);
    issueQuery.set("");
    cond.set("");
    atPreset.set("1h");
    customAtDraft.set(defaultCustomWakeupAt());
    recurrence.set("daily");
    untilDraft.set(defaultWakeupUntilDate());
    eventMode.set("once");
    maxFires.set(20);
    waitDays.set(7);
    onTimeout.set("wake");
    fieldTarget.set("status");
    fieldStatusVal.set("done");
    fieldAssigneeType.set("employee");
    fieldPropertyId.set("");
    fieldPropertyVal.set("");
    childrenStage.set(null);
    filterActorType.set("");
    filterActorId.set("");
    prEvent.set("checks_finished");
    otherIssueId.set("");
    otherIssueState.set("done");
    customEventTypes.set(["comment.created"]);
    filterEmployeeId.set("");
    wakeEmpId.set(props.defaultEmployeeId?.() ?? "");
    wakeEmpQuery.set("");
    wakePrompt.set("");
    createSubMenu.set(null);
  }

  const liveEmployees = () =>
    spaceEmployees().filter((e) => !e.archived_at && e.status !== "archived" && e.can_invoke !== false);
  const filteredPickIssues = () => {
    const q = issueQuery().trim().toLowerCase();
    const all = spaceIssues();
    if (!q) return all.slice(0, 12);
    return all
      .filter((it) => it.identifier.toLowerCase().includes(q) || it.title.toLowerCase().includes(q))
      .slice(0, 12);
  };
  const otherIssueCandidates = () =>
    spaceIssues()
      .filter((it) => it.id !== effectiveIssue()?.id)
      .slice(0, 10);
  const filteredWakeEmployees = () => {
    const q = wakeEmpQuery().trim().toLowerCase();
    const all = liveEmployees();
    if (!q) return all;
    return all.filter((e) => matchesText(e.display_name || e.name, q));
  };

  const condLabel = (k: WakeupConditionKey) => {
    if (k === "at") return tr("team.wakeups.condAt");
    if (k === "recurring") return tr("team.wakeups.condRecurring");
    if (k === "reply") return tr("team.wakeups.condReply");
    if (k === "field") return tr("team.wakeups.condField");
    if (k === "run_end") return tr("team.wakeups.condRunEnd");
    if (k === "children") return tr("team.wakeups.condChildren");
    if (k === "pull_request") return tr("team.wakeups.condPullRequest");
    if (k === "other_issue") return tr("team.wakeups.condOtherIssue");
    if (k === "custom") return tr("team.wakeups.condCustom");
    return tr("team.wakeups.chooseCondition");
  };
  const selectedWakeEmp = () => liveEmployees().find((e) => e.id === wakeEmpId()) ?? null;
  const customAtInvalid = () =>
    cond() === "at" && atPreset() === "custom" && !((parseCustomWakeupAt(customAtDraft())?.getTime() ?? 0) > Date.now());
  const untilWrong = () => {
    if (cond() !== "recurring") return null;
    if (!untilDraft()) return "teamWakeups.create.until_missing";
    return untilDraft() < localDay(new Date()) ? "teamWakeups.create.until_future" : null;
  };
  const instructionTooLong = () => utf8ByteLength(wakePrompt().trim()) > WAKEUP_INSTRUCTION_MAX_BYTES;
  const otherIssueMissing = () => cond() === "other_issue" && !otherIssueId().trim();
  const canCreateWakeup = () =>
    Boolean(effectiveIssue() && cond() && wakeEmpId() && wakePrompt().trim()) &&
    !customAtInvalid() &&
    !untilWrong() &&
    !instructionTooLong() &&
    !otherIssueMissing() &&
    !creating();

  async function handleCreateWakeup(): Promise<void> {
    const iss = effectiveIssue();
    if (!iss || !canCreateWakeup()) return;
    const payload = buildTeamWakeupPayload({
      condition: cond(),
      atPreset: atPreset(),
      customAt: atPreset() === "custom" ? customAtDraft() : undefined,
      recurrence: recurrence(),
      until: untilDraft(),
      employeeId: wakeEmpId(),
      instruction: wakePrompt(),
      eventMode: eventMode(),
      maxFires: maxFires(),
      waitDays: waitDays(),
      onTimeout: onTimeout(),
      fieldTarget: fieldTarget(),
      fieldValue: fieldTarget() === "property" ? fieldPropertyVal() : fieldStatusVal(),
      fieldAssigneeType: fieldAssigneeType(),
      fieldPropertyId: fieldTarget() === "property" ? fieldPropertyId() : undefined,
      fieldPropertyType:
        fieldTarget() === "property"
          ? spaceCustomProperties().find((p) => p.id === fieldPropertyId())?.type
          : undefined,
      childrenStage: cond() === "children" ? childrenStage() : undefined,
      filterActorType: cond() === "reply" && filterActorType() ? (filterActorType() as "member" | "employee") : undefined,
      filterActorId: cond() === "reply" && filterActorId() ? filterActorId() : undefined,
      prEvent: prEvent(),
      otherIssueId: otherIssueId(),
      otherIssueState: otherIssueState(),
      customEventTypes: cond() === "custom" ? customEventTypes() : undefined,
      filterEmployeeId: cond() === "run_end" && filterEmployeeId() ? filterEmployeeId() : undefined,
    });
    if (!payload) return;
    creating.set(true);
    try {
      if (props.onCreatedPayload) {
        await props.onCreatedPayload(iss.id, payload);
      } else if (connectionMode() === "real" && credentials()) {
        await createIssueWakeup(credentials()!, iss.id, payload, refreshCurrentCredentials);
        bumpWakeupsRefreshRev();
      } else {
        props.onDemoCreated?.({
          id: `wk-${Date.now()}`,
          issue_id: iss.id,
          issue_identifier: iss.identifier,
          issue_title: iss.title,
          employee_id: wakeEmpId(),
          employee_name: selectedWakeEmp()?.display_name || selectedWakeEmp()?.name || "",
          kind: payload.kind ?? "cron",
          source: "member",
          group: "active",
          enabled: true,
          instruction: wakePrompt().trim(),
        });
      }
      createOpen.set(false);
      resetCreatePopover();
      props.onRefresh();
    } catch (err) {
      const msg = messageOf(err);
      const isCap = /wakeup_capacity_exceeded/i.test(msg) || /capacity/i.test(String((err as { code?: string })?.code ?? ""));
      showToast({ title: isCap ? tr("team.wakeups.capacityExceeded") : msg, tone: "error" });
    } finally {
      creating.set(false);
    }
  }

  const formSelectPillStyle = (focused: boolean) => ({
    flex: 1,
    height: 34,
    paddingHorizontal: SPACE["3.5"],
    borderRadius: RADIUS.full,
    borderWidth: focused ? 1.5 : 1,
    borderColor: focused
      ? "#93B4E8"
      : themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "space-between" as const,
    gap: SPACE["2"],
  });

  return (
    <AppPopover
      open={createOpen()}
      onOpenChange={({ open }) => {
        createOpen.set(open);
        if (open) {
          resetCreatePopover();
          if (!props.fixedIssue?.()) setTimeout(() => issueSearchRef()?.focus(), 0);
        } else {
          createSubMenu.set(null);
        }
      }}
      placement="bottom"
      align="end"
      popupStyle={{ width: 420, padding: 0, overflow: "visible" }}
      trigger={
        props.trigger ? (
          props.trigger()
        ) : (
          <Button
            testID="team-wakeups-new-btn"
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 30,
              paddingHorizontal: SPACE["4"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="plus" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.wakeups.newBtn")}
            </Text>
          </Button>
        )
      }
    >
      <If
        when={effectiveIssue()}
        else={
          <WakeupIssuePickerStep
            query={issueQuery()}
            issues={filteredPickIssues()}
            onQueryChange={(v) => issueQuery.set(v)}
            onSearchRef={(n) => issueSearchRef.set(n)}
            onPickIssue={(it) => {
              pickedIssue.set({ id: it.id, identifier: it.identifier, title: it.title });
              if (!wakeEmpId() && it.assignee_type === "employee" && it.assignee_id) {
                wakeEmpId.set(it.assignee_id);
              }
            }}
          />
        }
      >
        {(iss) => (
          <View
            testID="team-wakeup-step2-form"
            onKeyDown={(e) => {
              if ((e.modifiers?.control || e.modifiers?.platform) && e.key === "Enter") void handleCreateWakeup();
            }}
            style={{ padding: SPACE["4"], gap: SPACE["3"] }}
          >
            {/* Header */}
            <View style={{ gap: SPACE["1.5"] }}>
              <If when={!props.fixedIssue?.()}>
                <Button
                  testID="team-wakeup-step2-back"
                  onPress={() => {
                    pickedIssue.set(null);
                    createSubMenu.set(null);
                  }}
                  hoverStyle={{ opacity: 0.78 }}
                  style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], alignSelf: "flex-start" }}
                >
                  <Icon name="chevron-left" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
                    {`${iss().identifier}  ${iss().title}`}
                  </Text>
                </Button>
              </If>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.wakeups.createTitle")}
              </Text>
            </View>

            <Scroll style={{ maxHeight: 300 }} contentStyle={{ gap: SPACE["2.5"], overflow: "visible" }}>
              {/* Condition Picker */}
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
                <Text style={{ width: 64, fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.wakeups.whenLabel")}
                </Text>
                <AppPopover
                  open={createSubMenu() === "cond"}
                  onOpenChange={({ open }) => createSubMenu.set(open ? "cond" : null)}
                  placement="top"
                  align="start"
                  popupStyle={{ width: 292, padding: SPACE["1.5"] }}
                  trigger={
                    <Button
                      testID="team-wakeup-cond-trigger"
                      style={formSelectPillStyle(createSubMenu() === "cond" || cond() === "recurring")}
                    >
                      <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {condLabel(cond())}
                      </Text>
                      <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    </Button>
                  }
                >
                  <Scroll testID="team-wakeup-cond-menu" style={{ maxHeight: 280 }} contentStyle={{ gap: 2 }}>
                    <Button
                      testID="team-wakeup-cond-opt-none"
                      onPress={() => {
                        cond.set("");
                        createSubMenu.set(null);
                      }}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 30,
                        paddingHorizontal: SPACE["2.5"],
                        borderRadius: RADIUS.md,
                        backgroundColor: cond() === "" ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.wakeups.chooseCondition")}
                      </Text>
                      <If when={cond() === ""}>
                        <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                      </If>
                    </Button>

                    {WAKEUP_COND_GROUPS.map((sec) => (
                      <View style={{ paddingTop: SPACE["1"], gap: 2 }}>
                        <Text style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: 2, fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {tr(sec.groupKey)}
                        </Text>
                        {sec.items.map((opt) => (
                          <Button
                            testID={`team-wakeup-cond-opt-${opt.id}`}
                            onPress={() => {
                              cond.set(opt.id);
                              createSubMenu.set(null);
                            }}
                            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                            style={{
                              height: 30,
                              paddingHorizontal: SPACE["2.5"],
                              borderRadius: RADIUS.md,
                              backgroundColor: cond() === opt.id ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                            }}
                          >
                            <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                              {tr(opt.labelKey)}
                            </Text>
                            <If when={cond() === opt.id}>
                              <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                            </If>
                          </Button>
                        ))}
                      </View>
                    ))}
                  </Scroll>
                </AppPopover>
              </View>

              <WakeupConditionFields
                cond={cond}
                createSubMenu={createSubMenu}
                atPreset={atPreset}
                customAtDraft={customAtDraft}
                customAtInvalid={customAtInvalid}
                recurrence={recurrence}
                untilDraft={untilDraft}
                untilWrong={untilWrong}
                eventMode={eventMode}
                maxFires={maxFires}
                waitDays={waitDays}
                onTimeout={onTimeout}
                fieldTarget={fieldTarget}
                fieldStatusVal={fieldStatusVal}
                fieldAssigneeType={fieldAssigneeType}
                fieldPropertyId={fieldPropertyId}
                fieldPropertyVal={fieldPropertyVal}
                childrenStage={childrenStage}
                filterActorType={filterActorType}
                filterActorId={filterActorId}
                prEvent={prEvent}
                otherIssueId={otherIssueId}
                otherIssueState={otherIssueState}
                customEventTypes={customEventTypes}
                filterEmployeeId={filterEmployeeId}
                liveEmployees={liveEmployees}
                otherIssueCandidates={otherIssueCandidates}
                formSelectPillStyle={formSelectPillStyle}
              />

              {/* Employee picker */}
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
                <Text style={{ width: 64, fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.wakeups.wakeLabel")}
                </Text>
                <AppPopover
                  open={createSubMenu() === "emp"}
                  onOpenChange={({ open }) => {
                    createSubMenu.set(open ? "emp" : null);
                    if (!open) wakeEmpQuery.set("");
                  }}
                  placement="bottom"
                  align="start"
                  popupStyle={{ width: 292, padding: SPACE["2"] }}
                  trigger={
                    <Button testID="team-wakeup-emp-trigger" style={formSelectPillStyle(createSubMenu() === "emp")}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                        <If when={Boolean(selectedWakeEmp())}>
                          <TeamAvatarBadge
                            name={selectedWakeEmp()!.display_name || selectedWakeEmp()!.name}
                            avatar={selectedWakeEmp()!.avatar}
                            kind="employee"
                            size="sm"
                          />
                        </If>
                        <Text
                          style={{
                            fontSize: FONT["13"],
                            color: selectedWakeEmp()
                              ? themeColor("text-primary", tokens().textPrimary)
                              : themeColor("text-tertiary", tokens().textTertiary),
                          }}
                        >
                          {selectedWakeEmp()
                            ? selectedWakeEmp()!.display_name || selectedWakeEmp()!.name
                            : tr("team.wakeups.chooseEmployee")}
                        </Text>
                      </View>
                      <Icon name="chevron-down" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    </Button>
                  }
                >
                  <View testID="team-wakeup-emp-menu" style={{ gap: SPACE["1.5"] }}>
                    <Input
                      autoCorrect={false}
                      testID="team-wakeup-emp-search"
                      value={wakeEmpQuery()}
                      placeholder={tr("team.chat.list.searchEmployee")}
                      onChange={({ value }) => wakeEmpQuery.set(value)}
                      style={{
                        height: 30,
                        paddingHorizontal: SPACE["2.5"],
                        borderRadius: RADIUS.md,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                        fontSize: FONT.xs,
                        color: themeColor("text-primary", tokens().textPrimary),
                      }}
                    />
                    <Scroll style={{ maxHeight: 180 }} contentStyle={{ gap: 2 }}>
                      <Each of={filteredWakeEmployees()} key={(e) => e.id}>
                        {(emp) => (
                          <Button
                            testID={`team-wakeup-emp-opt-${emp().id}`}
                            onPress={() => {
                              wakeEmpId.set(emp().id);
                              createSubMenu.set(null);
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
                            <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                              {emp().display_name || emp().name}
                            </Text>
                            <If when={wakeEmpId() === emp().id}>
                              <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                            </If>
                          </Button>
                        )}
                      </Each>
                    </Scroll>
                  </View>
                </AppPopover>
              </View>

              {/* Instruction textarea */}
              <Input
                autoCorrect={false}
                testID="team-wakeup-prompt-input"
                multiline
                value={wakePrompt()}
                placeholder={tr("team.wakeups.promptPlaceholder")}
                onChange={({ value }) => wakePrompt.set(value)}
                style={{
                  minHeight: 72,
                  paddingHorizontal: SPACE["3"],
                  paddingVertical: SPACE["2"],
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderSubtle),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  fontSize: FONT["13"],
                  lineHeight: 20,
                  color: themeColor("text-primary", tokens().textPrimary),
                  placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                }}
              />
            </Scroll>

            {/* Pinned Footer */}
            <View style={{ gap: SPACE["2"] }}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.wakeups.onBehalfHint")}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.wakeups.shortcutHint")}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                  <Button
                    testID="team-wakeup-create-cancel"
                    onPress={() => {
                      createOpen.set(false);
                      resetCreatePopover();
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["4"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("dialog.cancel")}
                    </Text>
                  </Button>
                  <Button
                    testID="team-wakeup-create-submit"
                    disabled={!canCreateWakeup()}
                    onPress={() => void handleCreateWakeup()}
                    hoverStyle={canCreateWakeup() ? { opacity: 0.9 } : undefined}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["4"],
                      borderRadius: RADIUS.full,
                      backgroundColor: canCreateWakeup()
                        ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                        : themeColor("surface-chip", tokens().surfaceChip),
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: FONT.xs,
                        fontWeight: WEIGHT.medium,
                        color: canCreateWakeup()
                          ? themeColor("accent-pure-cta-fg", tokens().accentFg)
                          : themeColor("text-secondary", tokens().textSecondary),
                      }}
                    >
                      {tr("team.wakeups.submit")}
                    </Text>
                  </Button>
                </View>
              </View>
            </View>
          </View>
        )}
      </If>
    </AppPopover>
  );
}
