/**
 * [INPUT]:  The squads of the space, the archived ones too.
 * [OUTPUT]: The list: mine, all or archived, narrowed by leader and creator, in the chosen order and with the chosen columns.
 *           A row opens the page of the squad (`squads/SquadPage.tsx`); archiving and deleting stand behind "…".
 * [POS]:    `src/features/team/`. Upstream: `pages/SquadsPage.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppContextMenu, AppMenu, AppMenuItem } from "../../components/ui";
import { tr, trCount, trVars } from "../../i18n";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { credentials, refreshCurrentCredentials } from "../../state/appStore";
import { selectedSquadId } from "../../state/teamSpaceSettingsStore";
import { loadRealTeamDomain, isAwaited, spaceSquads, teamSquadsError } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamSquadDetail } from "../../transport/types";
import { Hint, PillButton, paint } from "../settings/SettingsKit";
import { SettingsSegmentedControl } from "../settings/settingsRowStyles";
import { CreateSquadDialog } from "./CreateSquadDialog";
import { formatCreatedDate } from "./EmployeeListControls";
import { ColumnHead, ListDisplayButton, ListFilterButton, type FilterDimension } from "./ListTools";
import { TeamEmptyState, TeamLoadErrorBanner, TeamNoMatches } from "./TeamNavBits";
import {
  SQUAD_COLUMNS,
  SQUAD_PROPERTIES,
  SQUAD_SCOPES,
  SQUAD_SORTS,
  SQUAD_SORT_DEFAULT_DIR,
  countValues,
  filterAndSortSquads,
  getSquadListView,
  saveSquadListView,
  squadScopeCounts,
  toggleFilter,
  type SquadColumnKey,
  type SquadListViewPrefs,
  type SquadScope,
  type SquadSortField,
} from "./orgPagesModel";
import { dropSquad, mayManageSquad, myUserId } from "./squads/squadActions";
import { ActorFace, SquadFace, squadFaces } from "./squads/SquadFace";
import { SkeletonRows } from "./LoadStates";

/** Below this there is no room for who made a squad and when. */
const FITS_ALL = 720;
const WIDTH = { leader: 160, members: 150, creator: 150, created: 110, menu: 32 };

/** Kept while a squad is open. */
const scope = signal<SquadScope>("all");

export function TeamSquadsView(): JSX.Element {
  const creating = signal(false);
  const width = signal(0);
  const view = () => getSquadListView(resolveActiveSpaceId());
  const change = (patch: Partial<SquadListViewPrefs>): void => void saveSquadListView(resolveActiveSpaceId(), { ...view(), ...patch });
  const sortBy = (sort: SquadSortField): void => change({ sort, dir: SQUAD_SORT_DEFAULT_DIR[sort] });
  const sortByHead = (sort: SquadSortField): void => (view().sort === sort ? change({ dir: view().dir === "asc" ? "desc" : "asc" }) : sortBy(sort));

  const none = () => spaceSquads().length === 0;
  const counts = () => squadScopeCounts(spaceSquads(), myUserId());
  /** Of this scope, before the filters. */
  const inScope = () => filterAndSortSquads(spaceSquads(), scope(), { ...view(), filters: {} }, myUserId());
  const rows = () => filterAndSortSquads(spaceSquads(), scope(), view(), myUserId());
  const narrowed = () => Object.values(view().filters).some((ids) => ids.length > 0);
  const shows = (column: SquadColumnKey) => !view().hidden.includes(column) && (column === "members" || width() === 0 || width() >= FITS_ALL);
  const label = (column: string) => tr(`teamSquads.table.${column}`);

  const dimensions = (): FilterDimension[] =>
    (["leader", "creator"] as const).map((key) => {
      const nameOf = (id: string) => inScope().find((squad) => squad[`${key}_id`] === id)?.[`${key}_name`] || id;
      const type = key === "leader" ? "employee" : "member";
      const options = [...countValues(inScope(), SQUAD_PROPERTIES[key])].map(([value, count]) => ({ value, count, label: nameOf(value), icon: () => <ActorFace type={type} id={value} name={nameOf(value)} size={20} /> }));
      return { key, label: label(key), options };
    });

  const newButton = (size: "sm" | "md"): JSX.Element => <PillButton testID="team-squad-new-toggle" tone="cta" size={size} icon="plus" label={tr("teamSquads.page.new")} onPress={() => creating.set(true)} />;
  const head = (column: SquadSortField, size?: number): JSX.Element => (
    <ColumnHead testID={`team-squad-head-${column}`} width={size} label={label(column)} dir={view().sort === column ? view().dir : null} onPress={() => sortByHead(column)} />
  );
  const nothing = (): JSX.Element => (
    <If
      when={narrowed() && inScope().length > 0}
      else={<TeamEmptyState compact testID="team-squads-scope-empty" icon={scope() === "archived" ? "archive" : "users"} title={tr(`teamSquads.page.${scope() === "archived" ? "archivedEmpty" : "mineEmpty"}`)} />}
    >
      <TeamNoMatches testID="team-squads-no-matches" title={tr("teamSquads.page.noMatch")} hasFilters onReset={() => change({ filters: {} })} />
    </If>
  );

  return (
    <View style={{ width: "100%" }}>
      <View
        style={{
          minHeight: 68,
          // Its line reaches both edges of the page.
          marginHorizontal: -SPACE["6"],
          paddingHorizontal: SPACE["6"],
          paddingVertical: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: paint.border(),
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["3"],
        }}
      >
        <Icon name="users" size={18} color={paint.desc()} />
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: SPACE["2.5"] }}>
          <Text style={{ fontSize: FONT.lg, lineHeight: 20, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamSquads.page.title")}</Text>
          <Hint testID="team-squads-header-count" text={isAwaited("squads") ? "" : trCount("teamSquads.page.count", counts()[scope()])} color={paint.tertiary()} />
        </View>
        <If when={!none()}>{newButton("md")}</If>
      </View>

      <View style={{ gap: SPACE["3"], paddingVertical: SPACE["4"] }}>
        <TeamLoadErrorBanner
          testID="team-squads-error"
          error={teamSquadsError()}
          onRetry={() => {
            const creds = credentials();
            if (creds) void loadRealTeamDomain(creds, resolveActiveSpaceId(), refreshCurrentCredentials);
          }}
        />
        <If
          when={!none()}
          else={
            <If when={!teamSquadsError()}>
              <If when={!isAwaited("squads")} else={<SkeletonRows testID="team-squads-loading" rows={5} />}>
                <TeamEmptyState testID="team-squads-empty" icon="users" title={tr("teamSquads.page.empty")} hint={tr("teamSquads.page.emptyDescription")} action={newButton("sm")} />
              </If>
            </If>
          }
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
            <SettingsSegmentedControl
              ariaLabel={tr("teamSquads.page.scope")}
              value={scope()}
              options={SQUAD_SCOPES.map((value) => ({ value, label: `${tr(`teamSquads.scope.${value}`)} ${counts()[value]}`, testID: `team-squad-scope-${value}` }))}
              onValueChange={(next) => scope.set(next)}
            />
            <If when={narrowed()}>
              <Hint testID="team-squads-shown" text={`${rows().length} / ${inScope().length}`} />
            </If>
            <View style={{ flex: 1 }} />
            <ListFilterButton
              testID="team-squad-filter"
              dimensions={dimensions()}
              chosen={view().filters}
              onToggle={(key, value) => change({ filters: toggleFilter(view().filters, key, value) })}
              onClear={() => change({ filters: {} })}
            />
            <ListDisplayButton
              testID="team-squad-display"
              sorts={SQUAD_SORTS.map((value) => ({ value, label: label(value) }))}
              sort={view().sort}
              dir={view().dir}
              onSort={sortBy}
              onDir={(dir) => change({ dir })}
              columns={SQUAD_COLUMNS.map((value) => ({ value, label: label(value) }))}
              hidden={view().hidden}
              onToggleColumn={(column) => change({ hidden: view().hidden.includes(column) ? view().hidden.filter((other) => other !== column) : [...view().hidden, column] })}
            />
          </View>
          <View
            testID="team-squads-list"
            onLayout={({ bounds }) => bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1 && width.set(bounds.size.width)}
            style={{ borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.card(), overflow: "hidden" }}
          >
            <If when={rows().length > 0} else={nothing()}>
              <View style={{ height: 36, flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingLeft: SPACE["4"], paddingRight: SPACE["2"], borderBottomWidth: 1, borderColor: paint.cardBorder() }}>
                {head("name")}
                <ColumnHead width={WIDTH.leader} label={label("leader")} />
                <If when={shows("members")}>{head("members", WIDTH.members)}</If>
                <If when={shows("creator")}>
                  <ColumnHead width={WIDTH.creator} label={label("creator")} />
                </If>
                <If when={shows("created")}>{head("created", WIDTH.created)}</If>
                <View style={{ width: WIDTH.menu }} />
              </View>
              <Each of={rows()} key={(squad) => squad.id}>
                {(squad, index) => <SquadRow squad={squad()} first={index() === 0} shows={shows} />}
              </Each>
            </If>
          </View>
        </If>
      </View>
      <CreateSquadDialog open={creating} onOpenChange={(open) => creating.set(open)} />
    </View>
  );
}

function SquadRow(props: { squad: TeamSquadDetail; first: boolean; shows: (column: SquadColumnKey) => boolean }): JSX.Element {
  const open = signal(false);
  const over = signal(false);
  const id = () => props.squad.id;
  const manage = () => mayManageSquad(props.squad);
  const count = () => props.squad.member_count ?? props.squad.member_ids.length;
  const actor = (type: string, who: string | undefined, name: string | undefined, width: number): JSX.Element => (
    <View style={{ width, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
      <If when={who} else={<Hint text="—" color={paint.tertiary()} />}>
        {(actorId) => <ActorFace type={type} id={actorId()} name={name ?? ""} size={20} />}
      </If>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{name ?? ""}</Text>
    </View>
  );
  const items = (): JSX.Element => (
    <>
      <If when={!props.squad.archived_at}>
        <AppMenuItem testID={`team-squad-archive-${id()}`} destructive label={tr("teamSquads.archive.action")} onSelect={() => void dropSquad(props.squad, "archive")} />
      </If>
      <AppMenuItem testID={`team-squad-delete-${id()}`} destructive label={tr("teamSquads.delete.action")} onSelect={() => void dropSquad(props.squad, "delete")} />
    </>
  );
  const row = (): JSX.Element => (
    <View
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingRight: SPACE["2"], borderTopWidth: props.first ? 0 : 1, borderColor: paint.cardBorder(), backgroundColor: over() || open() ? paint.hover() : "transparent" }}
    >
      <Button
        testID={`team-squad-${id()}`}
        accessibilityLabel={props.squad.name}
        onPress={() => selectedSquadId.set(id())}
        style={{ flex: 1, minWidth: 0, minHeight: 53, flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingLeft: SPACE["4"], paddingVertical: SPACE["2"] }}
      >
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2.5"] }}>
          <SquadFace squad={props.squad} size={32} />
          <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
            <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.squad.name}</Text>
              <If when={props.squad.archived_at}>
                <View style={{ flexShrink: 0, paddingHorizontal: 4, borderRadius: RADIUS.sm, backgroundColor: paint.chip() }}>
                  <Text style={{ fontSize: FONT["10"], color: paint.tertiary() }}>{tr("teamSquads.detail.archived")}</Text>
                </View>
              </If>
            </View>
            <If when={props.squad.description}>
              <Text style={{ maxWidth: "100%", fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.squad.description}</Text>
            </If>
          </View>
        </View>
        {actor("employee", props.squad.leader_id, props.squad.leader_name, WIDTH.leader)}
        <If when={props.shows("members")}>
          <View style={{ width: WIDTH.members, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
            <View style={{ flexDirection: "row" }}>
              <Each of={squadFaces(props.squad)} key={(face) => `${face.member_type}:${face.member_id}`}>
                {(face, index) => (
                  <View style={{ marginLeft: index() === 0 ? 0 : -6, padding: 1, borderRadius: 6, backgroundColor: paint.card() }}>
                    <ActorFace type={face().member_type} id={face().member_id} name={face().name} size={22} />
                  </View>
                )}
              </Each>
              <If when={count() > squadFaces(props.squad).length}>
                <View style={{ marginLeft: -6, width: 24, height: 24, borderRadius: 6, backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ fontSize: FONT["10"], color: paint.secondary() }}>{`+${count() - squadFaces(props.squad).length}`}</Text>
                </View>
              </If>
            </View>
            <Hint text={trCount("teamSquads.table.memberCount", count())} />
          </View>
        </If>
        <If when={props.shows("creator")}>{actor("member", props.squad.creator_id, props.squad.creator_name, WIDTH.creator)}</If>
        <If when={props.shows("created")}>
          <Text style={{ width: WIDTH.created, flexShrink: 0, fontSize: FONT["13"], color: paint.secondary(), numberOfLines: 1 }}>{formatCreatedDate(props.squad.created_at)}</Text>
        </If>
      </Button>
      <View style={{ width: WIDTH.menu, flexShrink: 0, alignItems: "flex-end" }}>
        <If when={manage()}>
          <AppMenu
            open={open()}
            onOpenChange={({ open: next }) => open.set(next)}
            trigger={
              <Button
                testID={`team-squad-more-${id()}`}
                accessibilityLabel={trVars("teamSquads.page.rowMenu", { name: props.squad.name })}
                hoverStyle={{ backgroundColor: paint.chip() }}
                style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="more-horizontal" size={15} color={paint.secondary()} />
              </Button>
            }
          >
            {items()}
          </AppMenu>
        </If>
      </View>
    </View>
  );
  return (
    <AppContextMenu disabled={!manage()} row={row()}>
      {items()}
    </AppContextMenu>
  );
}
