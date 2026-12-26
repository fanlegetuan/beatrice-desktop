/**
 * [INPUT]:  The people of a Team space and its share link.
 * [OUTPUT]: The page "members": roles, guests and the projects they see, and a link others can join with.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `MembersSettings.tsx`.
 */
import { Scroll, Text, View, cleanup, computed, effect, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../../components/Icon";
import { AppMenu, AppMenuSeparator, AppSelect, beatriceTooltip, requestConfirm, showToast } from "../../../components/ui";
import { currentLocale, tr, trCount, trVars } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "../../../state/authEpoch";
import {
  addSpaceMemberAction,
  changeSpaceMemberRoleAction,
  clearSpaceInviteUrlOnRevoke,
  refreshSpaceMembersAction,
  removeSpaceMemberAction,
  setSpaceInviteUrlForSpace,
  spaceMembers,
} from "../../../state/teamSpaceSettingsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { createSpaceShareLink } from "../../../transport/team/spacesApi";
import { fetchSpaceGuestGrants, fetchSpaceMemberCandidates, type TeamMemberCandidate } from "../../../transport/teamClient";
import { updateSpaceGuestProjects } from "../../../transport/teamP1Client";
import { fetchSpaceGuestProjectsCatalog, fetchSpaceShareLinks, revokeSpaceShareLink, type SpaceShareLinkItem } from "../../../transport/teamP2/orgSpaceApi";
import type { TeamSpaceMember } from "../../../transport/types";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Checkbox, Chip, Field, FullDivider, Hint, PillButton, RoundIconButton, SearchField, paint } from "../../settings/SettingsKit";
import { ROLE_ICON } from "../memberRoles";
import { TeamAvatarBadge } from "../TeamNavBits";
import { SHARE_LINK_EXPIRY_HOURS, type ShareLinkExpiry } from "../spaceSettingsModel";
import { Anchored, EmptyLine, canManage, forSpace, isOwner, said, setPageActions, showSpaceError, spaceId } from "./parts";
import { matchesText } from "../../../utils/pinyin";

type Role = TeamSpaceMember["role"];

const ROLES: readonly Role[] = ["owner", "admin", "member", "guest"];
const roleName = (role: string): string => tr(`teamSpaces.roles.${role}`);
const roleOption = <R extends Role>(role: R) => ({ value: role, label: roleName(role), description: tr(`teamSpaces.members.roleDesc.${role}`) });
const day = (iso: string): string => new Date(iso).toLocaleDateString(currentLocale());

/** The projects a guest may see. */
function GuestProjects(props: { value: readonly string[]; onChange: (ids: string[]) => void }): JSX.Element {
  const projects = signal<Array<{ id: string; title: string }>>([]);
  const failed = signal(false);
  async function load(): Promise<void> {
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) return projects.set([{ id: "proj-nsh", title: "NSH Native Desktop Migration" }]);
    failed.set(false);
    try {
      projects.set(await fetchSpaceGuestProjectsCatalog(creds, spaceId(), refreshCurrentCredentials));
    } catch {
      failed.set(true);
    }
  }
  void load();
  return (
    <Field label={tr("teamSpaces.guest.projects")}>
      <Scroll style={{ maxHeight: 160, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border() }} contentStyle={{ padding: SPACE["2"], gap: SPACE["1"] }}>
        <If when={failed()}>
          <PillButton size="xs" label={tr("teamSpaces.guest.loadFailed")} onPress={() => void load()} />
        </If>
        <Each of={projects()} key={(project) => project.id}>
          {(project) => {
            const on = () => props.value.includes(project().id);
            return (
              <Checkbox
                testID={`team-guest-project-${project().id}`}
                label={project().title}
                checked={on()}
                disabled={!on() && props.value.length >= 100}
                onChange={(next) => props.onChange(next ? [...props.value, project().id] : props.value.filter((id) => id !== project().id))}
              />
            );
          }}
        </Each>
      </Scroll>
    </Field>
  );
}

function AddMemberDialog(props: { onClose: () => void }): JSX.Element {
  const words = signal("");
  const role = signal<Exclude<Role, "owner">>("member");
  const projects = signal<string[]>([]);
  const found = signal<TeamMemberCandidate[]>([]);
  const adding = signal<string | null>(null);
  effect(() => {
    const q = words();
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) return;
    const abort = new AbortController();
    const timer = setTimeout(
      () => {
        fetchSpaceMemberCandidates(creds, spaceId(), { q, signal: abort.signal }, refreshCurrentCredentials)
          .then((people) => found.set(people))
          .catch((err) => showSpaceError("candidates", err));
      },
      q ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  });
  async function add(person: TeamMemberCandidate): Promise<void> {
    const { creds, ...space } = forSpace();
    adding.set(person.user_id);
    try {
      const chosen = role();
      if (chosen === "guest") {
        if (creds) await updateSpaceGuestProjects(creds, space.spaceId, person.user_id, projects(), space.refreshToken);
        await refreshSpaceMembersAction({ creds, ...space });
      } else {
        await addSpaceMemberAction({ creds, ...space, userIdOrName: person.user_id, role: chosen });
      }
      found.set(found().filter((other) => other.user_id !== person.user_id));
      showToast({ title: trVars("teamSpaces.members.added", { name: person.display_name }), tone: "success" });
    } catch (err) {
      showSpaceError("addMember", err);
    } finally {
      adding.set(null);
    }
  }
  return (
    <SettingsDialog
      testID="team-member-add-modal"
      title={tr("teamSpaces.members.addTitle")}
      onClose={props.onClose}
      actions={<PillButton testID="team-member-add-done" size="lg" label={tr("teamSpaces.members.done")} onPress={props.onClose} />}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <SearchField testID="team-member-user-input" autoFocus value={words()} placeholder={tr("teamSpaces.members.searchPlaceholder")} onChange={(value) => words.set(value)} />
        </View>
        <AppSelect
          testID="team-member-role-select"
          optionTestIDPrefix="team-member-role-"
          accessibilityLabel={tr("teamSpaces.members.roleLabel")}
          align="end"
          minWidth={120}
          value={role()}
          options={[roleOption("member"), roleOption("admin"), roleOption("guest")]}
          onChange={(next) => role.set(next)}
        />
      </View>
      <If when={role() === "guest"}>
        <GuestProjects value={projects()} onChange={(ids) => projects.set(ids)} />
      </If>
      <View style={{ minHeight: 40, gap: 2 }}>
        <Each of={found()} key={(person) => person.user_id}>
          {(person) => (
            <View testID={`team-member-candidate-${person().user_id}`} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], paddingVertical: 6 }}>
              <TeamAvatarBadge size="md" kind="member" name={person().display_name} avatar={person().avatar} />
              <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{person().display_name}</Text>
              <PillButton
                testID={`team-member-add-${person().user_id}`}
                size="xs"
                label={tr("teamSpaces.members.add")}
                loading={adding() === person().user_id}
                disabled={adding() !== null || (role() === "guest" && projects().length === 0)}
                onPress={() => void add(person())}
              />
            </View>
          )}
        </Each>
        <If when={found().length === 0}>
          <Hint size={FONT["13"]} text={tr("teamSpaces.members.noCandidates")} color={paint.tertiary()} />
        </If>
      </View>
    </SettingsDialog>
  );
}

function GuestDialog(props: { member: TeamSpaceMember; onClose: () => void }): JSX.Element {
  const { member } = props;
  const isGuest = member.role === "guest";
  /** `null` until it is known what the guest sees now. */
  const projects = signal<string[] | null>(isGuest ? null : []);
  const busy = signal(false);
  const creds = credentials();
  if (isGuest && connectionMode() === "real" && creds) {
    fetchSpaceGuestGrants(creds, spaceId(), member.user_id, refreshCurrentCredentials)
      .then((grants) => projects.set(grants.project_ids))
      .catch((err) => showSpaceError("guestGrants", err));
  }
  async function save(): Promise<void> {
    const chosen = projects();
    if (!chosen || busy()) return;
    const space = forSpace();
    busy.set(true);
    try {
      if (space.creds) await updateSpaceGuestProjects(space.creds, space.spaceId, member.user_id, chosen, space.refreshToken);
      await refreshSpaceMembersAction(space);
      props.onClose();
    } catch (err) {
      showSpaceError("guestProjects", err);
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-guest-projects-dialog"
      title={tr("teamSpaces.guest.manageProjects")}
      desc={isGuest ? member.display_name : trVars("teamSpaces.guest.demote", { name: member.display_name })}
      busy={busy()}
      onClose={props.onClose}
      actions={
        <DialogActions
          testID="team-guest-projects"
          cancel={tr("teamSpaces.common.cancel")}
          submit={tr("teamSpaces.guest.save")}
          busy={busy()}
          disabled={projects() === null || (!isGuest && projects()?.length === 0)}
          onCancel={props.onClose}
          onSubmit={() => void save()}
        />
      }
    >
      <GuestProjects value={projects() ?? []} onChange={(ids) => projects.set(ids)} />
    </SettingsDialog>
  );
}

function ShareLinkDialog(props: { replaces: boolean; onClose: () => void; onDone: (targetSpaceId: string) => void }): JSX.Element {
  const role = signal<"member" | "admin">("member");
  const expiry = signal<ShareLinkExpiry>("168");
  const busy = signal(false);
  let alive = true;
  cleanup(() => {
    alive = false;
  });
  async function create(): Promise<void> {
    const creds = credentials();
    if (busy()) return;
    const targetSpaceId = spaceId();
    const owner = creds ? captureAccountOwnership(creds) : null;
    busy.set(true);
    try {
      if (connectionMode() === "real" && creds) {
        const created = await createSpaceShareLink(creds, targetSpaceId, role(), expiry() === "" ? null : Number(expiry()), refreshCurrentCredentials);
        if (!alive || spaceId() !== targetSpaceId || (owner && !isAccountOwnershipCurrent(owner))) return;
        setSpaceInviteUrlForSpace(created.url ?? "", targetSpaceId, owner ?? undefined, created.id);
      }
      if (!alive || spaceId() !== targetSpaceId || (owner && !isAccountOwnershipCurrent(owner))) return;
      said("teamSpaces.shareLinks.created");
      props.onDone(targetSpaceId);
      props.onClose();
    } catch (err) {
      if (!alive || spaceId() !== targetSpaceId || (owner && !isAccountOwnershipCurrent(owner))) return;
      showSpaceError("shareLink", err);
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-share-link-dialog"
      width={400}
      title={tr(`teamSpaces.shareLinks.${props.replaces ? "regenerateTitle" : "createTitle"}`)}
      desc={props.replaces ? tr("teamSpaces.shareLinks.regenerateDesc") : undefined}
      busy={busy()}
      onClose={props.onClose}
      actions={
        <DialogActions
          testID="team-share-link"
          cancel={tr("teamSpaces.common.cancel")}
          submit={tr("teamSpaces.shareLinks.generate")}
          busy={busy()}
          onCancel={props.onClose}
          onSubmit={() => void create()}
        />
      }
    >
      <Field label={tr("teamSpaces.members.roleLabel")}>
        <AppSelect
          testID="team-share-link-role"
          accessibilityLabel={tr("teamSpaces.members.roleLabel")}
          triggerStyle={{ width: "100%" }}
          value={role()}
          options={[roleOption("member"), roleOption("admin")]}
          onChange={(next) => role.set(next)}
        />
      </Field>
      <Field label={tr("teamSpaces.shareLinks.expiryLabel")}>
        <AppSelect
          testID="team-share-link-expiry"
          accessibilityLabel={tr("teamSpaces.shareLinks.expiryLabel")}
          triggerStyle={{ width: "100%" }}
          value={expiry()}
          options={SHARE_LINK_EXPIRY_HOURS.map((hours) => ({ value: hours, label: tr(`teamSpaces.shareLinks.expiry.${hours || "never"}`) }))}
          onChange={(next) => expiry.set(next)}
        />
      </Field>
    </SettingsDialog>
  );
}

function ShareLink(props: { link: SpaceShareLinkItem | undefined; onChanged: (targetSpaceId: string) => void }): JSX.Element {
  const busy = signal(false);
  let alive = true;
  cleanup(() => {
    alive = false;
  });
  async function revoke(id: string): Promise<void> {
    const creds = credentials();
    const targetSpaceId = spaceId();
    const owner = creds ? captureAccountOwnership(creds) : null;
    const revokedLink = props.link;
    busy.set(true);
    try {
      if (connectionMode() === "real" && creds) await revokeSpaceShareLink(creds, targetSpaceId, id, refreshCurrentCredentials);
      if (!alive || spaceId() !== targetSpaceId || (owner && !isAccountOwnershipCurrent(owner))) return;
      clearSpaceInviteUrlOnRevoke({
        spaceId: targetSpaceId,
        linkId: id,
        revokedUrl: revokedLink?.url,
        revokedCode: revokedLink?.code,
        ownership: owner ?? undefined,
      });
      said("teamSpaces.shareLinks.revoked");
      props.onChanged(targetSpaceId);
    } catch (err) {
      if (!alive || spaceId() !== targetSpaceId || (owner && !isAccountOwnershipCurrent(owner))) return;
      showSpaceError("revokeLink", err);
    } finally {
      if (alive) busy.set(false);
    }
  }
  async function copy(url: string): Promise<void> {
    const copied = await copyTextToClipboard(url);
    showToast({ title: tr(`teamSpaces.shareLinks.${copied.ok ? "copied" : "copyFailed"}`), tone: copied.ok ? "success" : "error" });
  }
  const summary = (link: SpaceShareLinkItem) =>
    [
      roleName(link.role),
      trCount("teamSpaces.shareLinks.uses", link.use_count ?? 0),
      link.expires_at ? trVars("teamSpaces.shareLinks.expires", { date: day(link.expires_at) }) : tr("teamSpaces.shareLinks.neverExpires"),
    ].join(" · ");
  return (
    <View style={{ gap: SPACE["3"] }}>
      <Hint text={tr("teamSpaces.shareLinks.description")} />
      <Card>
        <If when={props.link} else={<EmptyLine testID="team-share-links-empty" text={tr("teamSpaces.shareLinks.empty")} />}>
          {(link) => (
            <View testID={`team-share-link-row-${link().id}`} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
              <View style={{ width: 32, height: 32, flexShrink: 0, borderRadius: RADIUS.full, backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
                <Icon name="link" size={15} color={paint.tertiary()} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{summary(link())}</Text>
                <Text style={{ fontSize: FONT.xs, color: paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{link().url ?? link().code}</Text>
              </View>
              <RoundIconButton testID={`team-share-link-copy-${link().id}`} icon="copy" label={tr("teamSpaces.shareLinks.copy")} onPress={() => void copy(link().url ?? link().code)} />
              <RoundIconButton testID={`team-share-link-revoke-${link().id}`} icon="trash-2" label={tr("teamSpaces.shareLinks.revoke")} disabled={busy()} onPress={() => void revoke(link().id)} />
            </View>
          )}
        </If>
      </Card>
    </View>
  );
}

function MemberRow(props: { member: TeamSpaceMember; onGuest: () => void }): JSX.Element {
  const member = () => props.member;
  const open = signal(false);
  const self = () => member().user_id === (credentials()?.userId ?? "usr-demo-1");
  // Only an owner may touch owners; one's own role is not changed here.
  const editable = () => canManage() && !self() && (member().role !== "owner" || isOwner());
  const choices = () => ROLES.filter((role) => role === member().role || role !== "owner" || isOwner());

  async function setRole(role: Role): Promise<void> {
    open.set(false);
    if (role === "guest") return props.onGuest();
    if (role === member().role) return;
    try {
      await changeSpaceMemberRoleAction({ ...forSpace(), userId: member().user_id, role });
      said("teamSpaces.members.roleUpdated");
    } catch (err) {
      showSpaceError("memberRole", err);
    }
  }
  async function remove(): Promise<void> {
    open.set(false);
    const { display_name: name, user_id: userId } = member();
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("teamSpaces.members.removeConfirmTitle", { name }),
      description: trVars("teamSpaces.members.removeConfirmDesc", { name }),
      confirmLabel: tr("teamSpaces.members.remove"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await removeSpaceMemberAction({ ...forSpace(), userId });
      said("teamSpaces.members.removed");
    } catch (err) {
      showSpaceError("removeMember", err);
    }
  }
  const item = (testID: string, icon: IconName | null, title: string, desc: string | null, current: boolean, onPress: () => void): JSX.Element => (
    <Button
      testID={testID}
      onPress={onPress}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: 6, borderRadius: RADIUS.md }}
    >
      <If when={icon}>{(name) => <Icon name={name()} size={14} color={paint.secondary()} />}</If>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: FONT["13"], color: desc === null ? paint.error() : paint.primary() }}>{title}</Text>
        <If when={desc}>{(text) => <Hint text={text()} color={paint.tertiary()} />}</If>
      </View>
      <If when={current}>
        <Icon name="check" size={14} color={paint.primary()} />
      </If>
    </Button>
  );
  return (
    <View testID={`team-member-row-${member().user_id}`} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
      <TeamAvatarBadge size="lg" kind="member" name={member().display_name || member().username} avatar={member().avatar} />
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
          {member().display_name || member().username}
        </Text>
        <If when={self()}>
          <Chip text={tr("teamSpaces.members.you")} />
        </If>
      </View>
      <View style={{ width: 128, flexShrink: 1 }}>
        <If when={member().created_at}>{(at) => <Hint text={trVars("teamSpaces.members.joined", { date: day(at()) })} color={paint.tertiary()} />}</If>
      </View>
      <View style={{ width: 96, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name={ROLE_ICON[member().role]} size={14} color={paint.secondary()} />
        <Text style={{ fontSize: FONT["13"], color: paint.primary() }}>{roleName(member().role)}</Text>
      </View>
      <View style={{ width: 28, flexShrink: 0 }}>
        <If when={editable()}>
          <AppMenu
            open={open()}
            onOpenChange={({ open: next }) => open.set(next)}
            placement="bottom"
            align="end"
            popupStyle={{ width: 256 }}
            trigger={
              <Button
                testID={`team-member-menu-${member().user_id}`}
                accessibilityLabel={trVars("teamSpaces.members.actions", { name: member().display_name })}
                tooltip={beatriceTooltip(trVars("teamSpaces.members.actions", { name: member().display_name }))}
                hoverStyle={{ backgroundColor: paint.hover() }}
                style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="more-horizontal" size={14} color={paint.tertiary()} />
              </Button>
            }
          >
            <View style={{ gap: 2 }}>
              <View style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"] }}>
                <Hint text={tr("teamSpaces.members.changeRole")} color={paint.tertiary()} />
              </View>
              <Each of={choices()} key={(role) => role}>
                {(role) => {
                  const current = role() === member().role;
                  return item(
                    `team-member-role-${role()}-${member().user_id}`,
                    ROLE_ICON[role()],
                    current && role() === "guest" ? tr("teamSpaces.guest.manageProjects") : roleName(role()),
                    tr(`teamSpaces.members.roleDesc.${role()}`),
                    current,
                    () => void setRole(role()),
                  );
                }}
              </Each>
              <AppMenuSeparator />
              {item(`team-member-remove-${member().user_id}`, null, tr("teamSpaces.members.remove"), null, false, () => void remove())}
            </View>
          </AppMenu>
        </If>
      </View>
    </View>
  );
}

export function MembersPage(): JSX.Element {
  const view = signal<"members" | "links">("members");
  const filter = signal("");
  const adding = signal(false);
  const generating = signal(false);
  const guest = signal<TeamSpaceMember | null>(null);
  const linkEntry = signal<{ spaceId: string; item: SpaceShareLinkItem } | null>(null);
  const link = (): SpaceShareLinkItem | undefined => {
    const cur = linkEntry();
    return cur && cur.spaceId === spaceId() ? cur.item : undefined;
  };
  const shown = () => (canManage() ? view() : "members");
  let linkReqSeq = 0;
  let alive = true;
  cleanup(() => {
    alive = false;
    linkReqSeq += 1;
  });

  async function loadLink(targetSpaceId = spaceId()): Promise<void> {
    const creds = credentials();
    const seq = ++linkReqSeq;
    linkEntry.set(null);
    if (!canManage() || connectionMode() !== "real" || !creds) return;
    const owner = captureAccountOwnership(creds);
    try {
      const links = await fetchSpaceShareLinks(creds, targetSpaceId, refreshCurrentCredentials);
      if (!alive || seq !== linkReqSeq || spaceId() !== targetSpaceId || !isAccountOwnershipCurrent(owner)) return;
      const first = links[0];
      linkEntry.set(first ? { spaceId: targetSpaceId, item: first } : null);
      setSpaceInviteUrlForSpace(first?.url ?? "", targetSpaceId, owner, first?.id);
    } catch (err) {
      if (!alive || seq !== linkReqSeq || spaceId() !== targetSpaceId || !isAccountOwnershipCurrent(owner)) return;
      showSpaceError("shareLinks", err);
    }
  }
  // Track only `(spaceId, canManage)` via `computed` so resolving `spaceDetailSnapshot`
  // with the same role never fires a duplicate `GET /share-links` request.
  const linkScope = computed(() => (canManage() ? spaceId() : ""));
  effect(() => {
    const sp = linkScope();
    queueMicrotask(() => {
      if (!alive) return;
      if (sp) void loadLink(sp);
      else {
        linkReqSeq += 1;
        linkEntry.set(null);
      }
    });
  });

  const people = () => {
    const words = filter().trim().toLowerCase();
    return words ? spaceMembers().filter((member) => matchesText(member.display_name, words) || (member.username ?? "").toLowerCase().includes(words)) : spaceMembers();
  };
  setPageActions(() => (
    <If when={canManage()}>
      <Anchored id="add">
        <PillButton testID="team-member-open-add-btn" size="sm" icon="plus" label={tr("teamSpaces.members.addTitle")} onPress={() => adding.set(true)} />
      </Anchored>
    </If>
  ));
  const tab = (value: "members" | "links", label: string, count: number): JSX.Element => (
    <Button
      testID={`team-members-subtab-${value}`}
      role="tab"
      accessibilityState={{ selected: shown() === value }}
      onPress={() => view.set(value)}
      hoverStyle={shown() === value ? undefined : { backgroundColor: paint.hover() }}
      style={{ height: 28, paddingHorizontal: SPACE["3"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: shown() === value ? paint.chip() : "transparent" }}
    >
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: shown() === value ? paint.primary() : paint.secondary() }}>{label}</Text>
      <Text style={{ fontSize: FONT["13"], color: paint.tertiary() }}>{String(count)}</Text>
    </Button>
  );

  return (
    <View testID="team-settings-members" style={{ gap: SPACE["3"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
        <View role="tablist" style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
          {tab("members", tr("teamSpaces.members.tab"), spaceMembers().length)}
          <If when={canManage()}>{tab("links", tr("teamSpaces.shareLinks.title"), link() ? 1 : 0)}</If>
        </View>
        <If
          when={shown() === "members"}
          else={
            <PillButton testID="team-share-link-generate-btn" size="sm" label={tr(`teamSpaces.shareLinks.${link() ? "regenerate" : "create"}`)} onPress={() => generating.set(true)} />
          }
        >
          <View style={{ width: 224 }}>
            <SearchField testID="team-members-filter-input" value={filter()} placeholder={tr("teamSpaces.members.filterPlaceholder")} onChange={(value) => filter.set(value)} />
          </View>
        </If>
      </View>
      <If when={shown() === "members"} else={<ShareLink link={link()} onChanged={(sp) => void loadLink(sp)} />}>
        <Card>
          <Each of={people()} key={(member) => member.user_id}>
            {(member, index) => (
              <>
                <If when={index() > 0}>
                  <FullDivider />
                </If>
                <MemberRow member={member()} onGuest={() => guest.set(member())} />
              </>
            )}
          </Each>
          <If when={people().length === 0}>
            <EmptyLine text={tr("teamSpaces.members.noMatches")} />
          </If>
        </Card>
      </If>
      <If when={adding()}>
        <AddMemberDialog onClose={() => adding.set(false)} />
      </If>
      <If when={generating()}>
        <ShareLinkDialog replaces={link() !== undefined} onClose={() => generating.set(false)} onDone={(sp) => void loadLink(sp)} />
      </If>
      <If when={guest()}>{(member) => <GuestDialog member={member()} onClose={() => guest.set(null)} />}</If>
    </View>
  );
}
