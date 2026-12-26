/**
 * [INPUT]:  The squad that is open (`selectedSquadId`).
 * [OUTPUT]: Its page over the whole width: at the left who it is and by what rules it works, at the right who is in it and what
 *           it does now. The two stand below each other in a narrow window.
 * [POS]:    `src/features/team/squads/`. Upstream: `pages/SquadDetailPage.tsx`.
 */
import { Scroll, Text, View, cleanup, effect, linkedSignal, signal, untracked, type JSX, type Signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { AppMenu, AppMenuItem } from "../../../components/ui";
import { tr } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { orNothing } from "../../../state/orNothing";
import { selectedSquadId } from "../../../state/teamSpaceSettingsStore";
import { spaceActiveRuns, spaceSquads } from "../../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { fetchSquadMembers } from "../../../transport/team/orgApi";
import { fetchSquadMembersStatus, type SquadMemberStatusEntry } from "../../../transport/teamP2/orgSpaceApi";
import type { TeamSquadDetail, TeamSquadMemberDetail } from "../../../transport/types";
import { FullDivider, Hint, PillButton, paint } from "../../settings/SettingsKit";
import { CopyToSpaceDialog } from "../CopyToSpaceDialog";
import { PageBar, pageStyle } from "../PageBar";
import { formatCreatedDate } from "../EmployeeListControls";
import { FormInput } from "../employees/FormField";
import { EditInPlace } from "./EditInPlace";
import { SquadAvatarControl } from "./SquadAvatarControl";
import { ActorFace, SquadFace } from "./SquadFace";
import { SquadInstructions } from "./SquadInstructions";
import { SquadMembers } from "./SquadMembers";
import { SquadRecentWork } from "./SquadRecentWork";
import { copySquadTo, dropSquad, knownMembers, loadSquad, mayManageSquad, saveSquad } from "./squadActions";

/** Below this the two columns stand below each other. */
const TWO_COLUMNS = 760;
const closeSquad = (): void => selectedSquadId.set(null);

export function SquadPage(): JSX.Element {
  // Another squad is another page: nothing of the first one stays in its fields.
  return (
    <Each of={[selectedSquadId()].filter((id): id is string => Boolean(id))} key={(id) => id}>
      {(id) => <SquadLoader squadId={id()} />}
    </Each>
  );
}

function SquadLoader(props: { squadId: string }): JSX.Element {
  const { squadId } = props;
  const state = signal<Awaited<ReturnType<typeof loadSquad>> | "loading">("loading");
  const load = (): void => {
    state.set("loading");
    void loadSquad(squadId).then((answer) => state.set(answer));
  };
  untracked(load);
  const squad = () => (state() === "missing" ? undefined : spaceSquads().find((other) => other.id === squadId));
  const problem = () => {
    const now = state();
    return typeof now === "object" ? now.error : null;
  };
  return (
    <If
      when={squad()}
      else={
        <View testID="team-squad-missing" style={pageStyle()}>
          <PageBar backTestID="team-squad-back" back={tr("teamSquads.page.title")} onBack={closeSquad} title="" />
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE["3"], padding: SPACE["6"] }}>
            <If when={state() !== "loading"} else={<Hint size={FONT["13"]} text={tr("teamEmployees.common.loading")} />}>
              <Icon name="circle-alert" size={24} color={paint.tertiary()} />
              <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamSquads.detail.${problem() ? "loadFailedTitle" : "notFoundTitle"}`)}</Text>
              <Hint size={FONT["13"]} text={problem() ?? tr("teamSquads.detail.notFound")} />
              <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                <If when={problem()}>
                  <PillButton size="sm" label={tr("team.state.retry")} onPress={load} />
                </If>
                <PillButton size="sm" tone="quiet" label={tr("teamSquads.detail.backToList")} onPress={closeSquad} />
              </View>
            </If>
          </View>
        </View>
      }
    >
      {(found) => <SquadDetail squad={found()} />}
    </If>
  );
}

function SquadDetail(props: { squad: TeamSquadDetail }): JSX.Element {
  const { id } = props.squad;
  const archived = () => Boolean(props.squad.archived_at);
  const canManage = () => mayManageSquad(props.squad) && !archived();
  const membersReady = signal(false);
  const members: Signal<TeamSquadMemberDetail[]> = linkedSignal<TeamSquadMemberDetail[]>((): TeamSquadMemberDetail[] => {
    const { squad } = props;
    const creds = connectionMode() === "real" ? credentials() : null;
    if (!creds) return knownMembers(squad);
    return untracked(membersReady) ? untracked(members) : knownMembers(squad);
  });
  const statuses = signal<SquadMemberStatusEntry[]>([]);
  const copying = signal(false);
  const menu = signal(false);
  const width = signal(0);
  const narrow = () => width() > 0 && width() < TWO_COLUMNS;

  // Read anew whenever the squad or what runs in the space has changed.
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    void props.squad;
    void spaceActiveRuns();
    const creds = connectionMode() === "real" ? credentials() : null;
    if (!creds) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const mine = ++turn;
      void Promise.all([orNothing(fetchSquadMembers(creds, id, refreshCurrentCredentials), "team.squadMembers"), orNothing(fetchSquadMembersStatus(creds, id, refreshCurrentCredentials), "team.squadStatus")]).then(([who, what]) => {
        if (mine !== turn) return;
        if (who) {
          membersReady.set(true);
          members.set(who);
        }
        if (what) statuses.set(what);
      });
    }, turn === 0 ? 0 : 300);
  });
  cleanup(() => {
    clearTimeout(timer);
    turn = -1;
  });

  const card = () => ({ borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.card() });
  const rules = (): JSX.Element => (
    <>
      <Identity squad={props.squad} canManage={canManage()} />
      <FullDivider />
      <Facts squad={props.squad} />
      <FullDivider />
      <Collaboration squad={props.squad} canManage={canManage()} />
      <FullDivider />
      <SquadInstructions value={props.squad.instructions ?? ""} canManage={canManage()} narrow={narrow()} onSave={(instructions) => saveSquad(props.squad, { instructions }, tr("teamSquads.toasts.instructionsSaved"))} />
    </>
  );
  const work = (): JSX.Element => (
    <>
      <SquadMembers squad={props.squad} members={members()} statuses={statuses()} canManage={canManage()} />
      <FullDivider />
      <SquadRecentWork squad={props.squad} />
    </>
  );
  const inside = { padding: SPACE["5"], gap: SPACE["5"] };

  return (
    <View
      testID="team-squad-page"
      onLayout={({ bounds }) => bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1 && width.set(bounds.size.width)}
      style={pageStyle()}
    >
      <PageBar backTestID="team-squad-back" back={tr("teamSquads.page.title")} onBack={closeSquad} title={props.squad.name}>
        <If when={archived()}>
          <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: RADIUS.sm, backgroundColor: paint.chip() }}>
            <Hint size={FONT["11"]} text={tr("teamSquads.detail.archived")} />
          </View>
        </If>
        <If when={mayManageSquad(props.squad) || !archived()}>
          <AppMenu
            open={menu()}
            onOpenChange={({ open }) => menu.set(open)}
            trigger={
              <Button testID="team-squad-menu" accessibilityLabel={tr("teamSquads.detail.menu")} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}>
                <Icon name="more-horizontal" size={16} color={paint.secondary()} />
              </Button>
            }
          >
            <If when={!archived()}>
              <AppMenuItem testID="team-squad-menu-copy" label={tr("teamSquads.detail.copyToSpace")} onSelect={() => copying.set(true)} />
            </If>
            <If when={canManage()}>
              <AppMenuItem testID="team-squad-menu-archive" destructive label={tr("teamSquads.detail.archiveSquad")} onSelect={() => void dropSquad(props.squad, "archive")} />
            </If>
            <If when={mayManageSquad(props.squad)}>
              <AppMenuItem testID="team-squad-menu-delete" destructive label={tr("teamSquads.delete.action")} onSelect={() => void dropSquad(props.squad, "delete")} />
            </If>
          </AppMenu>
        </If>
      </PageBar>
      <If
        when={narrow()}
        else={
          <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: SPACE["4"], padding: SPACE["6"] }}>
            <Scroll testID="team-squad-rules" style={{ ...card(), width: 300, flexShrink: 0, minHeight: 0 }}>{rules()}</Scroll>
            <Scroll testID="team-squad-now" style={{ ...card(), flex: 1, minWidth: 0, minHeight: 0 }} contentStyle={inside}>{work()}</Scroll>
          </View>
        }
      >
        <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: SPACE["4"], padding: SPACE["4"] }}>
          <View testID="team-squad-rules" style={card()}>{rules()}</View>
          <View testID="team-squad-now" style={{ ...card(), ...inside }}>{work()}</View>
        </Scroll>
      </If>
      <If when={copying()}>
        <CopyToSpaceDialog testID="team-squad-copy" name={props.squad.name} about={tr("teamSpaces.copyTo.squadDesc")} onCopy={(spaceId, done) => copySquadTo(props.squad, spaceId, done)} onClose={() => copying.set(false)} />
      </If>
    </View>
  );
}

function Identity(props: { squad: TeamSquadDetail; canManage: boolean }): JSX.Element {
  const draft = signal<string | null>(null);
  const saving = signal(false);
  async function save(): Promise<void> {
    const text = draft();
    if (text === null || saving()) return;
    if (text !== props.squad.description) {
      saving.set(true);
      const ok = await saveSquad(props.squad, { description: text });
      saving.set(false);
      if (!ok) return;
    }
    draft.set(null);
  }
  return (
    <View style={{ gap: SPACE["3"], padding: SPACE["5"] }}>
      <If when={props.canManage} else={<SquadFace squad={props.squad} size={56} />}>
        <SquadAvatarControl testID="team-squad-avatar" label={tr("teamSquads.detail.changeAvatar")} squad={props.squad} size={56} onChange={(avatar) => void saveSquad(props.squad, { avatar })} />
      </If>
      <View style={{ gap: SPACE["1"] }}>
        <EditInPlace testID="team-squad-name" title value={props.squad.name} editable={props.canManage} maxLength={128} label={tr("teamSquads.detail.rename")} onSave={(name) => void saveSquad(props.squad, { name })} />
        <If
          when={draft() !== null}
          else={
            <If when={props.squad.description || props.canManage}>
              <Button
                testID="team-squad-description"
                accessibilityLabel={props.canManage ? tr("teamSquads.detail.description") : undefined}
                disabled={!props.canManage}
                onPress={() => draft.set(props.squad.description)}
                hoverStyle={props.canManage ? { backgroundColor: paint.hover() } : undefined}
                style={{ alignSelf: "flex-start", maxWidth: "100%", marginLeft: -4, paddingHorizontal: 4, borderRadius: RADIUS.sm, alignItems: "flex-start" }}
              >
                <Hint size={FONT["13"]} text={props.squad.description || tr("teamSquads.detail.descriptionEmpty")} color={props.squad.description ? paint.secondary() : paint.tertiary()} />
              </Button>
            </If>
          }
        >
          <View style={{ gap: SPACE["2"] }}>
            <FormInput testID="team-squad-description-input" autoFocus height={88} label={tr("teamSquads.detail.description")} placeholder={tr("teamSquads.detail.descriptionPlaceholder")} value={draft() ?? ""} onChange={(text) => draft.set(text)} />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
              <PillButton testID="team-squad-description-cancel" size="xs" label={tr("teamSquads.common.cancel")} disabled={saving()} onPress={() => draft.set(null)} />
              <PillButton testID="team-squad-description-save" size="xs" tone="cta" label={tr("teamSquads.common.save")} loading={saving()} onPress={() => void save()} />
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}

function Facts(props: { squad: TeamSquadDetail }): JSX.Element {
  const row = (label: string, value: () => string, face?: () => JSX.Element): JSX.Element => (
    <View style={{ minHeight: 28, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
      <Text style={{ width: 80, flexShrink: 0, fontSize: FONT["13"], color: paint.secondary() }}>{tr(`teamSquads.detail.${label}`)}</Text>
      {face?.()}
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{value()}</Text>
    </View>
  );
  const person = (type: string, id: () => string | undefined, name: () => string) => () => (
    <If when={id()}>{(who) => <ActorFace type={type} id={who()} name={name()} size={20} />}</If>
  );
  const leader = () => props.squad.leader_name ?? "";
  const creator = () => props.squad.creator_name ?? "";
  return (
    <View testID="team-squad-facts" style={{ paddingHorizontal: SPACE["5"], paddingVertical: SPACE["4"] }}>
      <Text style={{ marginBottom: SPACE["1"], fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: paint.tertiary() }}>{tr("teamSquads.detail.details")}</Text>
      {row("leader", leader, person("employee", () => props.squad.leader_id, leader))}
      {row("members", () => String(props.squad.member_count ?? props.squad.member_ids.length))}
      {row("creator", creator, person("member", () => props.squad.creator_id, creator))}
      {row("created", () => formatCreatedDate(props.squad.created_at))}
      {row("updated", () => formatCreatedDate(props.squad.updated_at))}
    </View>
  );
}

function Collaboration(props: { squad: TeamSquadDetail; canManage: boolean }): JSX.Element {
  return (
    <View role="radiogroup" accessibilityLabel={tr("teamSquads.handoff.mode")} style={{ gap: SPACE["2"], paddingHorizontal: SPACE["5"], paddingVertical: SPACE["4"] }}>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamSquads.handoff.mode")}</Text>
      <Each of={["leader", "direct"] as const} key={(mode) => mode}>
        {(mode) => {
          const on = () => (props.squad.collaboration_mode ?? "leader") === mode();
          return (
            <Button
              testID={`team-squad-mode-${mode()}`}
              role="radio"
              accessibilityState={{ checked: on() }}
              disabled={!props.canManage}
              onPress={() => !on() && void saveSquad(props.squad, { collaboration_mode: mode() }, tr("teamSquads.handoff.saved"))}
              hoverStyle={props.canManage ? { backgroundColor: paint.hover() } : undefined}
              style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2.5"], padding: SPACE["2.5"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: on() ? paint.primary() : paint.cardBorder(), opacity: props.canManage ? 1 : 0.6 }}
            >
              <View style={{ width: 16, height: 16, marginTop: 1, flexShrink: 0, borderRadius: 8, borderWidth: 1.5, borderColor: on() ? paint.primary() : paint.secondary(), alignItems: "center", justifyContent: "center" }}>
                <If when={on()}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: paint.primary() }} />
                </If>
              </View>
              <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamSquads.handoff.${mode()}`)}</Text>
                <Hint text={tr(`teamSquads.handoff.${mode()}Description`)} />
              </View>
            </Button>
          );
        }}
      </Each>
    </View>
  );
}
