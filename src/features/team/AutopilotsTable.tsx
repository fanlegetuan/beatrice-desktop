/**
 * [INPUT]:  The automations shown, what is chosen, the order and what the menu of one offers.
 * [OUTPUT]: The table: name, who does it, what starts it, mode, a switch with the status, the last run (failed ones say why when pointed at),
 *           the next one, who made it and when. The menu stands behind "…" and on a right click. In a narrow window there are the name (who
 *           and when below it), the switch and the next run.
 * [POS]:    `src/features/team/`, for `TeamAutopilotsView.tsx`. Upstream: `pages/AutopilotsPage.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppContextMenu, AppMenu, AppSwitch, beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamAutopilotItem } from "../../transport/types";
import { SpinningIcon } from "../../components/ui/SettingsPrimitives";
import { paint } from "../settings/SettingsKit";
import { describeSchedule } from "./autopilotScheduleModel";
import { ColumnHead, SelectMark, TableCard, rowWidth } from "./ListTools";
import { autopilotStatusOf, autopilotTriggerKinds, formatShortDateTime, formatTeamFailureReason, type AutopilotColumnKey, type AutopilotSortField } from "./orgPagesModel";
import { TeamAvatarBadge } from "./TeamNavBits";

type Column = AutopilotColumnKey | "status";

const COLUMNS: readonly Column[] = ["assignee", "trigger", "mode", "status", "lastRun", "nextRun", "creator", "created"];
const NARROW: readonly Column[] = ["status", "nextRun"];
/** Below 960px content width (e.g. narrow window or collapsed sidebar <=1080px), collapse the 9-column table to 3 columns. */
const FITS_ALL = 960;
/** Wide enough for "2027年1月1日 09:00". */
const WIDTH: Record<Column, number> = { assignee: 140, trigger: 190, mode: 64, status: 96, lastRun: 160, nextRun: 124, creator: 88, created: 124 };
const NARROW_STATUS = 44;
const [SELECT, MENU, ROW] = [16, 28, 56];

const SORTS: ReadonlySet<Column> = new Set<Column>(["lastRun", "nextRun", "created"]);
const sorts = (column: Column): column is Column & AutopilotSortField => SORTS.has(column);

const time = (at: string | null | undefined, autopilot: TeamAutopilotItem): string => (at ? formatShortDateTime(at, { timezone: autopilot.timezone }) : "--");

const failed = (autopilot: TeamAutopilotItem): boolean => autopilot.last_run_status === "failed";

/** What starts it: by kind, and when, if it is a schedule. */
function triggerOf(autopilot: TeamAutopilotItem): { kinds: string; summary: string } {
  const kinds = autopilotTriggerKinds(autopilot);
  const cron = autopilot.triggers?.find((trigger) => trigger.kind === "schedule")?.cron_expression ?? autopilot.schedule;
  return { kinds: kinds.map((kind) => tr(`teamAutopilots.triggerKind.${kind}`)).join(" · "), summary: kinds.includes("schedule") ? (describeSchedule(cron) ?? cron) : "" };
}

export function AutopilotsTable(props: {
  rows: readonly TeamAutopilotItem[];
  hidden: readonly AutopilotColumnKey[];
  sort: AutopilotSortField;
  dir: "asc" | "desc";
  chosen: readonly string[];
  canWrite: (autopilot: TeamAutopilotItem) => boolean;
  onSort: (field: AutopilotSortField) => void;
  onChoose: (id: string) => void;
  onChooseAll: () => void;
  onOpen: (autopilot: TeamAutopilotItem) => void;
  onOpenLastRun: (autopilot: TeamAutopilotItem) => void;
  onSwitch: (autopilot: TeamAutopilotItem, on: boolean) => void;
  menu: (autopilot: () => TeamAutopilotItem) => JSX.Element;
}): JSX.Element {
  const width = signal(0);
  const pointed = signal(false);
  const narrow = () => width() > 0 && width() < FITS_ALL;
  const columns = () => (narrow() ? NARROW : COLUMNS).filter((column) => column === "status" || !props.hidden.includes(column));
  const widthOf = (column: Column) => (narrow() && column === "status" ? NARROW_STATUS : WIDTH[column]);
  const all = () => props.rows.length > 0 && props.rows.every((autopilot) => props.chosen.includes(autopilot.id));
  const minWidth = () => rowWidth([SELECT, narrow() ? 200 : 150, ...columns().map(widthOf), MENU]);
  return (
    <TableCard testID="team-autopilots-table" width={width} minWidth={minWidth()}>
      <View
        onMouseEnter={() => pointed.set(true)}
        onMouseLeave={() => pointed.set(false)}
        style={{ height: 36, flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], borderBottomWidth: 1, borderColor: paint.cardBorder() }}
      >
        <SelectMark testID="team-ap-select-all" label={tr("team.list.selectAll")} on={all()} shown={pointed() || props.chosen.length > 0} onPress={props.onChooseAll} />
        <ColumnHead testID="team-ap-th-name" label={tr("teamAutopilots.table.name")} dir={props.sort === "name" ? props.dir : null} onPress={() => props.onSort("name")} />
        <Each of={columns()} key={(column) => column}>
          {(column) => {
            const own = column();
            return (
              <ColumnHead
                testID={`team-ap-th-${own}`}
                width={widthOf(own)}
                label={tr(`teamAutopilots.table.${own}`)}
                dir={props.sort === own ? props.dir : null}
                onPress={sorts(own) ? () => props.onSort(own) : undefined}
              />
            );
          }}
        </Each>
        <View style={{ width: MENU, flexShrink: 0 }} />
      </View>
      <Each of={props.rows} key={(autopilot) => autopilot.id}>
        {(autopilot, index) => (
          <AutopilotRow
            autopilot={autopilot()}
            last={index() === props.rows.length - 1}
            narrow={narrow()}
            columns={columns()}
            widthOf={widthOf}
            chosen={props.chosen.includes(autopilot().id)}
            choosing={props.chosen.length > 0}
            canWrite={props.canWrite(autopilot())}
            onChoose={() => props.onChoose(autopilot().id)}
            onOpen={() => props.onOpen(autopilot())}
            onOpenLastRun={() => props.onOpenLastRun(autopilot())}
            onSwitch={(on) => props.onSwitch(autopilot(), on)}
            menu={() => props.menu(autopilot)}
          />
        )}
      </Each>
    </TableCard>
  );
}

function AutopilotRow(props: {
  autopilot: TeamAutopilotItem;
  last: boolean;
  narrow: boolean;
  columns: readonly Column[];
  widthOf: (column: Column) => number;
  chosen: boolean;
  choosing: boolean;
  canWrite: boolean;
  onChoose: () => void;
  onOpen: () => void;
  onOpenLastRun: () => void;
  onSwitch: (on: boolean) => void;
  menu: () => JSX.Element;
}): JSX.Element {
  const open = signal(false);
  const over = signal(false);
  const id = () => props.autopilot.id;
  const squad = () => (props.autopilot.assignee_type === "squad" ? tr("teamAutopilots.page.squadTag") : "");
  const status = () => autopilotStatusOf(props.autopilot);
  const words = (text: () => string, testID?: string, size: number = FONT.xs): JSX.Element => (
    <Text testID={testID} style={{ flexShrink: 1, minWidth: 0, fontSize: size, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
      {text()}
    </Text>
  );
  const cells: Record<Column, () => JSX.Element> = {
    assignee: () => (
      <>
        <TeamAvatarBadge size={20} kind={props.autopilot.assignee_type === "squad" ? "squad" : "employee"} id={props.autopilot.assignee_id} name={props.autopilot.employee_name} />
        <Text testID={`team-ap-assignee-${id()}`} style={{ flexShrink: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
          {`${props.autopilot.employee_name}${squad()}`}
        </Text>
      </>
    ),
    trigger: () => (
      <If when={triggerOf(props.autopilot).kinds} else={words(() => tr("teamAutopilots.page.noTrigger"), undefined, FONT["13"])}>
        {(kinds) => (
          <>
            <Text style={{ flexShrink: 0, fontSize: FONT["13"], color: paint.primary() }}>{kinds()}</Text>
            {words(() => triggerOf(props.autopilot).summary, `team-ap-trigger-${id()}`, FONT["13"])}
          </>
        )}
      </If>
    ),
    mode: () => words(() => tr(`teamAutopilots.mode.${props.autopilot.execution_mode ?? "create_issue"}`), `team-ap-mode-badge-${id()}`),
    status: () => (
      <>
        <If when={status() !== "archived"}>
          <AppSwitch
            testID={`autopilot-switch-${id()}`}
            accessibilityLabel={trVars("teamAutopilots.page.toggleStatus", { title: props.autopilot.name })}
            checked={status() === "active"}
            disabled={!props.canWrite}
            onChange={props.onSwitch}
          />
        </If>
        <If when={!props.narrow || status() === "archived"}>
          <Text
            testID={`team-ap-status-label-${id()}`}
            style={{ fontSize: FONT["13"], color: status() === "active" ? themeColor("diff-add-fg", activeTheme().tokens.success) : status() === "paused" ? paint.warning() : paint.secondary(), numberOfLines: 1 }}
          >
            {tr(`teamAutopilots.status.${status()}`)}
          </Text>
        </If>
      </>
    ),
    lastRun: () => <LastRun autopilot={props.autopilot} onPress={props.onOpenLastRun} />,
    nextRun: () => words(() => time(props.autopilot.next_run_at, props.autopilot), props.narrow ? `team-ap-narrow-nextrun-${id()}` : `team-ap-nextrun-${id()}`),
    creator: () => words(() => props.autopilot.creator_name ?? "", `team-ap-creator-${id()}`),
    created: () => words(() => time(props.autopilot.created_at, props.autopilot), `team-ap-created-${id()}`),
  };
  const row = (): JSX.Element => (
    <View
      testID={`team-autopilot-${id()}`}
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      style={{
        height: ROW,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["3"],
        paddingHorizontal: SPACE["4"],
        borderBottomWidth: props.last ? 0 : 1,
        borderColor: paint.cardBorder(),
        backgroundColor: over() || open() || props.chosen ? paint.hover() : "transparent",
      }}
    >
      <SelectMark testID={`team-ap-select-${id()}`} label={trVars("team.list.select", { name: props.autopilot.name })} on={props.chosen} shown={over() || props.choosing} onPress={props.onChoose} />
      <Button testID={`team-ap-open-detail-${id()}`} accessibilityLabel={props.autopilot.name} onPress={props.onOpen} style={{ flex: 1, minWidth: 0, alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
          <Text style={{ maxWidth: "100%", fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.autopilot.name}</Text>
          <If when={props.narrow}>
            <View style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
              {words(() => `${props.autopilot.employee_name}${squad()} · ${triggerOf(props.autopilot).summary || triggerOf(props.autopilot).kinds || tr("teamAutopilots.page.noTrigger")}`, `team-ap-narrow-sub-${id()}`)}
              {/* There is no column for it: at the end, where a long schedule does not push it out. */}
              <If when={failed(props.autopilot)}>
                <LastRun autopilot={props.autopilot} onPress={props.onOpenLastRun} />
              </If>
            </View>
          </If>
        </View>
        <Each of={props.columns} key={(column) => column}>
          {(column) => <View style={{ width: props.widthOf(column()), flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], overflow: "hidden" }}>{cells[column()]()}</View>}
        </Each>
      </Button>
      <If when={props.canWrite} else={<View style={{ width: MENU, flexShrink: 0 }} />}>
        <AppMenu
          open={open()}
          onOpenChange={({ open: next }) => open.set(next)}
          trigger={
            <Button
              testID={`team-ap-row-menu-${id()}`}
              accessibilityLabel={trVars("teamAutopilots.page.rowMenu", { title: props.autopilot.name })}
              hoverStyle={{ backgroundColor: paint.chip() }}
              style={{ width: MENU, height: 28, flexShrink: 0, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", opacity: over() || open() ? 1 : 0 }}
            >
              <Icon name="more-horizontal" size={16} color={paint.secondary()} />
            </Button>
          }
        >
          {props.menu()}
        </AppMenu>
      </If>
    </View>
  );
  return (
    <AppContextMenu row={row()} disabled={!props.canWrite}>
      {props.menu()}
    </AppContextMenu>
  );
}

/** A dot and when; pressed, it leads to the issue that was made, or to the runs. */
function LastRun(props: { autopilot: TeamAutopilotItem; onPress: () => void }): JSX.Element {
  const running = () => Boolean(props.autopilot.last_run_active);
  const stateOf = () => {
    const status = props.autopilot.last_run_status;
    return tr(`teamAutopilots.runStatus.${running() ? "running" : status === "succeeded" ? "completed" : status}`, status);
  };
  const why = () => {
    if (running() || !failed(props.autopilot)) return stateOf();
    const { last_run_failure_code: code, last_run_failure_reason: reason } = props.autopilot;
    if (code) return [tr(`teamRuns.failure.${code}`, code), tr(`teamRuns.failureHint.${code}`, "")].filter(Boolean).join(": ");
    return reason ? formatTeamFailureReason(reason, tr) : stateOf();
  };
  const busyColor = () => themeColor("msg-link", activeTheme().tokens.info);
  const color = () => (failed(props.autopilot) && !running() ? paint.error() : running() ? busyColor() : paint.secondary());
  const dot = () => {
    const status = props.autopilot.last_run_status;
    return status === "completed" || status === "succeeded" ? themeColor("diff-add-fg", activeTheme().tokens.success) : status === "failed" ? paint.error() : status === "skipped" ? paint.tertiary() : paint.secondary();
  };
  const when = () => time(props.autopilot.last_run_at, props.autopilot);
  return (
    <If when={props.autopilot.last_run_at} else={<Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>--</Text>}>
      <Button testID={`team-ap-lastrun-${props.autopilot.id}`} tooltip={beatriceTooltip(why())} onPress={props.onPress} hoverStyle={{ opacity: 0.75 }} style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
        <If when={running()} else={<View style={{ width: 8, height: 8, flexShrink: 0, borderRadius: 4, backgroundColor: dot() }} />}>
          <SpinningIcon size={10} spinning color={busyColor()} />
        </If>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: color(), numberOfLines: 1, textOverflow: "ellipsis" }}>{running() || failed(props.autopilot) ? `${stateOf()} · ${when()}` : when()}</Text>
      </Button>
    </If>
  );
}
