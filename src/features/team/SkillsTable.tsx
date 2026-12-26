/**
 * [INPUT]:  The skills shown, who has them, what is chosen and what the menu of a skill offers.
 * [OUTPUT]: The table: name, labels and description, the digital employees that have it, where it comes from, who made it and when.
 *           The menu stands behind "…" and on a right click.
 * [POS]:    `src/features/team/`, for `TeamSkillsView.tsx`. Upstream: `pages/SkillsPage.tsx`.
 */
import { Text, View, openUrl, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppContextMenu, AppMenu } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamEmployeeDetail, TeamSkillItem } from "../../transport/types";
import { Hint, paint } from "../settings/SettingsKit";
import { ColumnHead, SelectMark } from "./ListTools";
import { TeamAvatarBadge } from "./TeamNavBits";
import { nameOf } from "./employees/employeeDraft";
import type { SkillColumnKey, SkillSortField } from "./orgPagesModel";
import { formatSkillOriginLabel, formatSkillTableDate, skillOriginExternalUrl, skillOriginIconName } from "./skillTreeModel";

/** Below this there is no room for where a skill comes from and who made it. */
const FITS_ALL = 800;
const WIDTH = { usedBy: 132, source: 150, createdBy: 110, updated: 90, created: 90, menu: 28 };

export function SkillsTable(props: {
  rows: readonly TeamSkillItem[];
  holders: ReadonlyMap<string, readonly TeamEmployeeDetail[]>;
  hidden: readonly SkillColumnKey[];
  sort: SkillSortField;
  dir: "asc" | "desc";
  chosen: readonly string[];
  onSort: (field: SkillSortField) => void;
  onChoose: (id: string) => void;
  onChooseAll: () => void;
  onOpen: (skill: TeamSkillItem) => void;
  menu: (skill: () => TeamSkillItem) => JSX.Element;
}): JSX.Element {
  const width = signal(0);
  const pointed = signal(false);
  const shows = (column: SkillColumnKey) => !props.hidden.includes(column) && ((column !== "source" && column !== "createdBy") || width() === 0 || width() >= FITS_ALL);
  const all = () => props.rows.length > 0 && props.rows.every((skill) => props.chosen.includes(skill.id));
  const head = (column: SkillColumnKey | "name"): JSX.Element => {
    const sorts = column !== "source" && column !== "createdBy";
    return <ColumnHead testID={`team-skill-th-${column}`} width={column === "name" ? undefined : WIDTH[column]} label={tr(`teamSkills.table.${column}`)} dir={props.sort === column ? props.dir : null} onPress={sorts ? () => props.onSort(column) : undefined} />;
  };
  return (
    <View
      testID="team-skills-table"
      onLayout={({ bounds }) => bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1 && width.set(bounds.size.width)}
      style={{ borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.card(), overflow: "hidden" }}
    >
      <View
        testID="team-skills-table-header"
        onMouseEnter={() => pointed.set(true)}
        onMouseLeave={() => pointed.set(false)}
        style={{ height: 36, flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingLeft: SPACE["4"], paddingRight: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border() }}
      >
        <SelectMark testID="team-skill-select-all" label={tr("teamSkills.table.selectAll")} on={all()} shown={pointed() || props.chosen.length > 0} onPress={props.onChooseAll} />
        {head("name")}
        <Each of={(["usedBy", "source", "createdBy", "updated", "created"] as const).filter(shows)} key={(column) => column}>
          {(column) => head(column())}
        </Each>
        <View style={{ width: WIDTH.menu, flexShrink: 0 }} />
      </View>
      <Each of={props.rows} key={(skill) => skill.id}>
        {(skill, index) => (
          <SkillRow
            skill={skill()}
            first={index() === 0}
            holders={props.holders.get(skill().id) ?? []}
            shows={shows}
            chosen={props.chosen.includes(skill().id)}
            choosing={props.chosen.length > 0}
            onChoose={() => props.onChoose(skill().id)}
            onOpen={() => props.onOpen(skill())}
            menu={() => props.menu(skill)}
          />
        )}
      </Each>
    </View>
  );
}

function SkillRow(props: {
  skill: TeamSkillItem;
  first: boolean;
  holders: readonly TeamEmployeeDetail[];
  shows: (column: SkillColumnKey) => boolean;
  chosen: boolean;
  choosing: boolean;
  onChoose: () => void;
  onOpen: () => void;
  menu: () => JSX.Element;
}): JSX.Element {
  const open = signal(false);
  const over = signal(false);
  const id = () => props.skill.id;
  const cell = (width: number, text: () => string): JSX.Element => (
    <Text style={{ width, flexShrink: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text()}</Text>
  );
  const row = (): JSX.Element => (
    <View
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["3"],
        paddingLeft: SPACE["4"],
        paddingRight: SPACE["2"],
        borderTopWidth: props.first ? 0 : 1,
        borderColor: paint.border(),
        backgroundColor: over() || open() || props.chosen ? paint.hover() : "transparent",
      }}
    >
      <SelectMark testID={`team-skill-select-${id()}`} label={trVars("teamSkills.table.select", { name: props.skill.name })} on={props.chosen} shown={over() || props.choosing} onPress={props.onChoose} />
      <Button testID={`team-skill-${id()}`} accessibilityLabel={props.skill.name} onPress={props.onOpen} style={{ flex: 1, minWidth: 0, minHeight: 53, paddingVertical: SPACE["2"], flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2, alignItems: "flex-start" }}>
          <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["2"], overflow: "hidden" }}>
            <Text style={{ flexShrink: 1, minWidth: 60, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.skill.name}</Text>
            <Each of={props.skill.labels ?? []} key={(label) => label.id}>
              {(label) => (
                <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingVertical: 1, borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border() }}>
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: label().color || "#3b82f6" }} />
                  <Hint size={FONT["11"]} text={label().name} />
                </View>
              )}
            </Each>
          </View>
          <If when={props.skill.description}>
            <Text style={{ maxWidth: "100%", fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.skill.description}</Text>
          </If>
        </View>
        <If when={props.shows("usedBy")}>
          <Holders testID={`team-skill-holders-${id()}`} employees={props.holders} count={props.skill.employee_count ?? 0} />
        </If>
        <If when={props.shows("source")}>
          {(() => {
            const url = () => skillOriginExternalUrl(props.skill.origin);
            return (
              <View style={{ width: WIDTH.source, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                <Icon name={skillOriginIconName(props.skill.origin)} size={12} color={paint.secondary()} />
                <If
                  when={Boolean(url())}
                  else={
                    <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                      {formatSkillOriginLabel(props.skill.origin)}
                    </Text>
                  }
                >
                  <Button
                    role="link"
                    onPress={() => {
                      void openUrl(url()!);
                    }}
                    style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}
                  >
                    <Text style={{ fontSize: FONT.xs, color: paint.focus(), numberOfLines: 1, textOverflow: "ellipsis" }}>
                      {formatSkillOriginLabel(props.skill.origin)}
                    </Text>
                  </Button>
                </If>
              </View>
            );
          })()}
        </If>
        <If when={props.shows("createdBy")}>{cell(WIDTH.createdBy, () => props.skill.created_by_name || "—")}</If>
        <If when={props.shows("updated")}>{cell(WIDTH.updated, () => formatSkillTableDate(props.skill.updated_at))}</If>
        <If when={props.shows("created")}>{cell(WIDTH.created, () => formatSkillTableDate(props.skill.created_at))}</If>
      </Button>
      <AppMenu
        open={open()}
        onOpenChange={({ open: next }) => open.set(next)}
        popupStyle={{ minWidth: 176 }}
        trigger={
          <Button
            testID={`team-skill-row-menu-${id()}`}
            accessibilityLabel={trVars("teamSkills.table.rowMenu", { name: props.skill.name })}
            hoverStyle={{ backgroundColor: paint.chip() }}
            style={{ width: WIDTH.menu, height: 28, flexShrink: 0, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="more-horizontal" size={15} color={paint.secondary()} />
          </Button>
        }
      >
        {props.menu()}
      </AppMenu>
    </View>
  );
  return <AppContextMenu row={row()}>{props.menu()}</AppContextMenu>;
}

/** One with its name, up to three faces, or the bare number while they are not known. */
function Holders(props: { testID: string; employees: readonly TeamEmployeeDetail[]; count: number }): JSX.Element {
  const face = (employee: TeamEmployeeDetail): JSX.Element => <TeamAvatarBadge kind="employee" size={20} name={nameOf(employee)} avatar={employee.avatar} />;
  return (
    <View testID={props.testID} style={{ width: WIDTH.usedBy, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
      <If when={props.employees[0]} else={<Hint text={String(props.count)} color={paint.tertiary()} />}>
        {(only) => (
          <If
            when={props.employees.length === 1}
            else={
              <>
                <View style={{ flexDirection: "row" }}>
                  <Each of={props.employees.slice(0, 3)} key={(employee) => employee.id}>
                    {(employee, index) => <View style={{ marginLeft: index() === 0 ? 0 : -6, padding: 1, borderRadius: 6, backgroundColor: paint.card() }}>{face(employee())}</View>}
                  </Each>
                </View>
                <If when={props.employees.length > 3}>
                  <Hint text={`+${props.employees.length - 3}`} />
                </If>
              </>
            }
          >
            {face(only())}
            <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{nameOf(only())}</Text>
          </If>
        )}
      </If>
    </View>
  );
}
