/**
 * [INPUT]:  Nothing, a digital employee to copy (`employeeToCopy`), or a draft that was not finished.
 * [OUTPUT]: The page for a new employee: at the left the AI that drafts it, at the right the form. The AI only changes what it
 *           means to; what was changed by hand goes along with the next sentence. A talk is kept on the server, a form filled
 *           by hand on this computer, until the employee is made.
 * [POS]:    `src/features/team/employees/`. Upstream: `pages/CreateEmployeePage.tsx`, `employees/EmployeeForm.tsx`.
 */
import { Scroll, Text, View, cleanup, effect, linkedSignal, signal, untracked, type InputRef, type JSX, type Signal } from "nsh";
import { requestConfirm, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { createEmployeeInSpace } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { employeeToCopy, loadEmployee, openEmployee, closeEmployeePages, squadOfNewEmployee } from "../../../state/employeePageStore";
import { openTeamPage, openTeamThing } from "../../../state/teamPlaces";
import { spaceEmployees, spaceSkills, spaceSquads } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { addSquadMember } from "../../../transport/team/orgApi";
import {
  cancelEmployeeDraftTurn,
  deleteEmployeeDraftSession,
  fetchEmployeeDraftSession,
  listEmployeeDraftSessions,
  saveEmployeeDraftSession,
  sendEmployeeDraftTurn,
  type EmployeeDraftSessionSummary,
} from "../../../transport/teamP2/employeesProjectsApi";
import { FullDivider, Hint, PillButton, paint } from "../../settings/SettingsKit";
import { DraftChat, type DraftLine } from "./DraftChat";
import { AccessFields, IdentityFields, RunFields, SkillChoice, StarterFields, ToolFields } from "./EmployeeFields";
import { PageBar, pageStyle } from "../PageBar";
import { FormField, FormSection } from "./FormField";
import { employeeError, session } from "./employeeActions";
import {
  EMPTY_DRAFT,
  agentEngine,
  copyOf,
  keepDraft,
  loadKeptDraft,
  missingFrom,
  nameOf,
  nameTaken,
  readDraft,
  sameName,
  withoutLostSkills,
  type EmployeeDraft,
} from "./employeeDraft";
import { resolveActiveSpaceId } from "../../../state/app/coreSignals";
import { codeOf, messageOf } from "../../../utils/errors";
import { InstructionsField } from "../RichTextField";

const linesOf = (messages: unknown): DraftLine[] =>
  (Array.isArray(messages) ? messages : [])
    .filter((line): line is Record<string, unknown> => Boolean(line && typeof line === "object"))
    .map((line) => ({ role: line.role === "user" ? "user" : "assistant", text: typeof line.text === "string" ? line.text : "" }));

export function CreateEmployeePage(): JSX.Element {
  const spaceId = untracked(resolveActiveSpaceId);
  const copied = untracked(employeeToCopy);
  const squadId = untracked(squadOfNewEmployee);
  const squad = () => spaceSquads().find((other) => other.id === squadId);
  /** To the squad it is made for, else to the list. */
  const leave = (): void => {
    closeEmployeePages();
    if (squadId) openTeamThing("squad", squadId);
  };
  const original = () => (copied ? spaceEmployees().find((other) => other.id === copied) : undefined);
  let draftInit = false;
  const draft: Signal<EmployeeDraft> = linkedSignal<EmployeeDraft>(() => {
    const existing = spaceSkills().map((skill) => skill.id);
    if (!draftInit) {
      draftInit = true;
      return EMPTY_DRAFT;
    }
    const cur = untracked(draft);
    return existing.length > 0 ? withoutLostSkills(cur, existing) : cur;
  });
  /** The form is not kept before what was kept has been read. */
  const ready = signal(false);
  const missing = signal(false);
  const busy = signal(false);
  const problem = signal<string | null>(null);
  /** The server knows employees this list does not show. */
  const refusedName = signal("");
  let nameField: InputRef | null = null;

  const talk = signal<string | null>(null);
  const lines = signal<DraftLine[]>([]);
  const sending = signal(false);
  const pending = signal("");
  const talkProblem = signal<string | null>(null);
  const unfinished = signal<EmployeeDraftSessionSummary[]>([]);
  let open = true;
  let turn: { id: string; stop: () => void } | null = null;
  let unsaved: { id: string; draft: EmployeeDraft } | null = null;

  const creds = () => {
    const now = session();
    return now.mode === "real" ? now.creds : null;
  };
  const refresh = () => session().refreshToken;
  const change = (patch: Partial<EmployeeDraft>): void => draft.set({ ...draft(), ...patch });
  const taken = () => nameTaken(spaceEmployees(), draft().name) || (Boolean(refusedName()) && sameName(refusedName(), draft().name));
  const lacks = () => missingFrom(draft(), taken());

  // ---- What the form starts with
  untracked(() => {
    if (!copied) {
      void loadKeptDraft(spaceId).then((kept) => {
        // Nothing that was typed meanwhile is lost.
        if (open && kept && talk() === null && !draft().name && !draft().instructions) draft.set(kept);
        ready.set(true);
      });
      return;
    }
    const start = (): boolean => {
      const source = original();
      if (source) draft.set(copyOf(source, tr("teamEmployees.create.duplicateSuffix")));
      return Boolean(source);
    };
    const known = start();
    ready.set(known);
    // The list may be older than the employee.
    void loadEmployee(session(), copied).then((answer) => {
      if (!open) return;
      if (answer === "ok" && !known) ready.set(start());
      if (answer !== "ok" && !known) missing.set(true);
    });
  });
  let pendingLocalDraft: EmployeeDraft | null = null;
  let localDraftTimer: ReturnType<typeof setTimeout> | null = null;
  function flushLocalDraft(): void {
    if (localDraftTimer !== null) {
      clearTimeout(localDraftTimer);
      localDraftTimer = null;
    }
    const waiting = pendingLocalDraft;
    pendingLocalDraft = null;
    if (waiting && !copied) {
      void keepDraft(spaceId, waiting);
    }
  }

  // ---- Keeping it
  effect(() => {
    const now = draft();
    const session_ = talk();
    const waits = sending();
    if (!ready()) return;
    if (!session_) {
      if (!copied) {
        pendingLocalDraft = now;
        if (localDraftTimer !== null) clearTimeout(localDraftTimer);
        localDraftTimer = setTimeout(flushLocalDraft, 300);
      }
      return;
    }
    if (waits) return;
    unsaved = { id: session_, draft: now };
    const timer = setTimeout(saveTalk, 800);
    return () => clearTimeout(timer);
  });
  function saveTalk(): void {
    const waiting = unsaved;
    unsaved = null;
    const account = creds();
    if (waiting && account) {
      void saveEmployeeDraftSession(account, waiting.id, { ...waiting.draft }, refresh()).catch((err) => reportSilentError("team.employeeDraft.saveTalk", err));
    }
  }
  function listUnfinished(): void {
    const account = creds();
    if (!account) return;
    void listEmployeeDraftSessions(account, spaceId, refresh()).then(
      (found) => open && unfinished.set(found),
      (err) => reportSilentError("team.employeeDraft.list", err),
    );
  }
  untracked(listUnfinished);
  cleanup(() => {
    open = false;
    stop();
    flushLocalDraft();
    saveTalk();
  });

  // ---- The talk
  function stop(): void {
    const waiting = turn;
    if (!waiting) return;
    turn = null;
    waiting.stop();
    const account = creds();
    if (account) void cancelEmployeeDraftTurn(account, spaceId, waiting.id, refresh()).catch((err) => reportSilentError("team.employeeDraft.stop", err));
  }
  async function resume(id: string): Promise<void> {
    const account = creds();
    if (!account) return;
    try {
      const found = await fetchEmployeeDraftSession(account, id, refresh());
      if (!open) return;
      lines.set(linesOf(found.messages));
      draft.set({ ...EMPTY_DRAFT, avatar: draft().avatar, engine: found.engine, ...readDraft(found.draft) });
      talk.set(found.id);
      talkProblem.set(null);
    } catch (err) {
      reportSilentError("team.employeeDraft.resume", err);
      showToast({ title: employeeError(codeOf(err)), tone: "error" });
      listUnfinished();
    }
  }
  async function send(message: string): Promise<boolean> {
    const account = creds();
    // The model chosen in the form writes the draft.
    if (!draft().model || !account) {
      talkProblem.set(tr(draft().model ? "teamEmployees.errors.generic" : "teamEmployees.create.chat.needModel"));
      return false;
    }
    const id = `turn-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    sending.set(true);
    pending.set(message);
    talkProblem.set(null);
    try {
      const given = draft();
      const answer = await Promise.race([
        sendEmployeeDraftTurn(
          account,
          spaceId,
          { message, engine: given.engine, model: given.model, session_id: talk() ?? undefined, turn_id: id, draft: { ...given } },
          refresh(),
        ),
        new Promise<null>((resolve) => {
          turn = { id, stop: () => resolve(null) };
        }),
      ]);
      if (!answer || !open) return false;
      lines.set(linesOf(answer.messages));
      draft.set({ ...draft(), ...readDraft(answer.patch) });
      talk.set(answer.session_id);
      return true;
    } catch (err) {
      reportSilentError("team.employeeDraft.send", err);
      talkProblem.set(employeeError(codeOf(err)));
      return false;
    } finally {
      if (turn?.id === id) turn = null;
      sending.set(false);
      pending.set("");
    }
  }
  async function forgetTalk(id: string): Promise<void> {
    unsaved = null;
    const account = creds();
    if (account) await deleteEmployeeDraftSession(account, id, refresh()).catch((err) => reportSilentError("team.employeeDraft.delete", err));
  }
  async function discard(): Promise<void> {
    const id = talk();
    if (!id) return;
    const yes = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamEmployees.create.chat.discardTitle"),
      description: tr("teamEmployees.create.chat.discardBody"),
      confirmLabel: tr("teamEmployees.create.chat.discard"),
      destructive: true,
    });
    if (!yes) return;
    talk.set(null);
    await forgetTalk(id);
    if (!open) return;
    lines.set([]);
    talkProblem.set(null);
    draft.set({ ...EMPTY_DRAFT, avatar: draft().avatar });
    listUnfinished();
  }

  // ---- Making it
  async function create(): Promise<void> {
    if (busy() || lacks()) return;
    busy.set(true);
    problem.set(null);
    const { engine, allow_manage_employees: _others, ...rest } = draft();
    try {
      const made = await createEmployeeInSpace({ ...rest, engine: agentEngine(engine), access_members: rest.access === "members" ? rest.access_members : [] });
      if (!made.ok) throw new Error(made.error);
      const id = talk();
      if (id) await forgetTalk(id);
      else if (!copied) await keepDraft(spaceId, null);
      ready.set(false);
      if (squadId) {
        const account = creds();
        try {
          if (account) await addSquadMember(account, squadId, "employee", made.employee.id, "", refresh());
        } catch (err) {
          reportSilentError("team.employee.joinSquad", err);
          showToast({ title: trVars("teamEmployees.create.squadJoinFailed", { error: messageOf(err) }), tone: "error" });
        }
        leave();
        return;
      }
      openEmployee(made.employee.id);
    } catch (err) {
      reportSilentError("team.employee.create", err);
      busy.set(false);
      if (codeOf(err) !== "team_employee_name_taken") {
        problem.set(employeeError(codeOf(err)));
        return;
      }
      refusedName.set(draft().name.trim());
      nameField?.reveal({ vertical: "center" });
      nameField?.focus();
    }
  }

  const fields = { testID: "team-new-emp", onChange: change };
  const title = () => {
    const source = original();
    return copied && source ? trVars("teamEmployees.create.duplicateTitle", { name: nameOf(source) }) : tr("teamEmployees.create.title");
  };
  const lackText = () => {
    const what = lacks();
    return what ? tr(`teamEmployees.create.${what}`) : "";
  };

  return (
    <View testID="team-new-emp-form" style={pageStyle()}>
      <PageBar back={tr(squadId ? "teamSquads.page.title" : "teamEmployees.title")} onBack={() => (squadId ? openTeamPage("squads") : closeEmployeePages())} between={squad() ? { label: squad()!.name, onPress: leave } : undefined} title={title()} />
      <If
        when={!missing()}
        else={
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE["3"] }}>
            <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamEmployees.detail.notFoundTitle")}</Text>
            <Hint size={FONT["13"]} text={tr("teamEmployees.detail.notFound")} />
            <PillButton size="sm" tone="quiet" label={tr("teamEmployees.detail.backToList")} onPress={closeEmployeePages} />
          </View>
        }
      >
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row" }}>
          <DraftChat
            lines={lines()}
            sending={sending()}
            pending={pending()}
            problem={talkProblem()}
            unfinished={unfinished()}
            onResume={(id) => void resume(id)}
            onSend={send}
            onStop={stop}
            talking={talk() !== null}
            onDiscard={() => void discard()}
          />
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <View style={{ height: 48, flexShrink: 0, justifyContent: "center", paddingHorizontal: SPACE["6"], borderBottomWidth: 1, borderColor: paint.cardBorder() }}>
              <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: paint.title() }}>{tr("teamEmployees.create.formTitle")}</Text>
            </View>
            <Scroll testID="team-emp-create-form-scroll" style={{ flex: 1, minHeight: 0 }} contentStyle={{ alignItems: "center", paddingHorizontal: SPACE["6"], paddingVertical: SPACE["6"] }}>
              <View style={{ width: "100%", maxWidth: 720, gap: SPACE["6"] }}>
                <If when={copied}>
                  <View style={{ paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.lg, backgroundColor: paint.chip() }}>
                    <Hint size={FONT["13"]} text={tr("teamEmployees.create.duplicateNotice")} />
                  </View>
                </If>
                <FormSection title={tr("teamEmployees.form.sectionIdentity")}>
                  <IdentityFields
                    {...fields}
                    value={draft()}
                    nameTaken={taken()}
                    mustChooseAvatar
                    nameRef={(node) => {
                      nameField = node;
                    }}
                  />
                </FormSection>
                <FormSection title={tr("teamEmployees.form.sectionBehavior")}>
                  <FormField label={tr("teamEmployees.form.instructions")} stack>
                    <InstructionsField
                      testID="team-new-emp-instructions"
                      height={240}
                      placeholder={tr("teamEmployees.form.instructionsPlaceholder")}
                      value={draft().instructions}
                      onChange={(instructions) => change({ instructions })}
                    />
                  </FormField>
                  <FullDivider />
                  <SkillChoice testID="team-new-emp" selected={draft().skill_ids} onChange={(ids) => change({ skill_ids: ids })} />
                  <FullDivider />
                  <StarterFields {...fields} value={draft()} />
                </FormSection>
                <FormSection title={tr("teamEmployees.form.sectionRuntime")}>
                  <RunFields {...fields} value={draft()} />
                  <FullDivider />
                  <ToolFields {...fields} value={draft()} />
                </FormSection>
                <FormSection title={tr("teamEmployees.form.access")}>
                  <AccessFields {...fields} value={draft()} />
                </FormSection>
              </View>
            </Scroll>
            <View
              style={{
                flexShrink: 0,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
                paddingLeft: SPACE["6"],
                // The round button of the floating chat stands in this corner.
                paddingRight: 72,
                paddingVertical: SPACE["3"],
                borderTopWidth: 1,
                borderColor: paint.cardBorder(),
                backgroundColor: paint.card(),
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <If when={problem()} else={<Hint testID="team-new-emp-lacks" text={lackText()} color={lacks() === "nameTaken" || lacks() === "fixLimits" ? paint.error() : paint.secondary()} />}>
                  {(why) => <Hint testID="team-new-emp-error" size={FONT["13"]} text={why()} color={paint.error()} />}
                </If>
              </View>
              <PillButton testID="team-new-emp-cancel" label={tr("teamEmployees.common.cancel")} disabled={busy()} onPress={leave} />
              <PillButton testID="team-new-emp-submit" tone="cta" label={tr("teamEmployees.create.submit")} disabled={Boolean(lacks())} loading={busy()} onPress={() => void create()} />
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
