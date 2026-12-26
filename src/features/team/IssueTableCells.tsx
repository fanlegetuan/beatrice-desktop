/**
 * [INPUT]:  An issue and a column of the table.
 * [OUTPUT]: `IssueTableCell`: what the issue has there; pressed, it is changed in place. The picker is made for the one cell that is open.
 *           `Choice`: a list to choose one from, as the cells have it.
 * [POS]:    `src/features/team/`, in `IssueTableViewCanvas.tsx` and, `onPage`, among the properties of an issue. Upstream: `cell` in `issue-views/IssueTableView.tsx`, `PropertyEditor` in
 *           `issues/pickers.tsx`.
 */
import { Scroll, Text, View, openUrl, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, OptionList, OptionsPicker, showToast, type PickerOption } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpace, activeSpaceId } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { spaceProjects } from "../../state/teamStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import type { SpaceCustomProperty } from "../../transport/teamP1Client";
import type { TeamIssueSummary } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { customPropertyText } from "./CopyParentFields";
import { CreateDatePicker } from "./CreateIssuePickers";
import { assigneeName } from "./IssueBoardCard";
import { MergeRequestChips } from "./IssueCardExtras";
import { normalizeCustomPropertyWireValue } from "./issuePropertyValue";
import { ProjectIcon } from "./ProjectIcon";
import { TeamAvatarBadge } from "./TeamNavBits";
import { IssueChildProgress, IssuePrioritySvgIcon, IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { PRIORITY_VALUES, priorityLabel } from "./issueFieldChoices";
import { propertyNamed } from "./issueFieldNames";
import { changeListedIssue, projectStatuses } from "./issueListActions";
import { assigneeKey, assigneeOptions, assigneePatch } from "./issuePeople";
import { valueOfProperty } from "./issuePropertyViews";
import { isIssueOverdue, localizeSystemStatusLabel, type IssueTableColumn } from "./issueViewsModel";

const NO_PROJECT = "none";
const day = (iso: string | undefined | null): string => {
  const at = new Date(iso ?? "");
  return Number.isNaN(at.getTime()) ? "" : `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
};
const dot = (color: string | undefined) => (): JSX.Element => <View style={{ width: 8, height: 8, flexShrink: 0, borderRadius: 4, backgroundColor: color || paint.tertiary() }} />;

interface CellProps {
  issue: TeamIssueSummary;
  /** On the page of the issue: all labels are shown, a project has its sign, and the names for tests are others than in the table. */
  onPage?: boolean;
  /** Being changed. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const plain = (text: string, quiet = false): JSX.Element => <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: quiet ? paint.tertiary() : paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text}</Text>;
const nothing = (): JSX.Element => plain("—", true);

/** What is shown, as a button if it can be changed. */
function Shown(props: { testID: string; label: string; wraps?: boolean; onPress?: () => void; children?: JSX.Element }): JSX.Element {
  return (
    <Button testID={props.testID} accessibilityLabel={props.label} onPress={() => props.onPress?.()} hoverStyle={{ backgroundColor: paint.hover() }} style={{ alignSelf: "flex-start", maxWidth: "100%", minHeight: 26, flexDirection: "row", flexWrap: props.wraps ? "wrap" : "nowrap", alignItems: "center", gap: 6, paddingHorizontal: 6, marginLeft: -6, borderRadius: RADIUS.md }}>
      {props.children}
    </Button>
  );
}

/** A list to choose one from. */
export function Choice(props: CellProps & { testID: string; label: string; options: () => PickerOption[]; selected: string; onChoose: (value: string) => void; children?: JSX.Element }): JSX.Element {
  const shown = (press?: () => void): JSX.Element => <Shown testID={props.testID} label={props.label} onPress={press}>{props.children}</Shown>;
  return (
    <If when={props.open} else={shown(() => props.onOpenChange(true))}>
      <OptionsPicker testID={`${props.testID}-picker`} open onOpenChange={props.onOpenChange} width={240} options={props.options()} selected={props.selected} onSelect={props.onChoose} trigger={shown()} />
    </If>
  );
}

/** A list to choose several from; it stays open. */
function Choices(props: CellProps & { testID: string; label: string; options: () => PickerOption[]; selected: readonly string[]; onChange: (values: string[]) => void; children?: JSX.Element }): JSX.Element {
  const shown = (press?: () => void): JSX.Element => <Shown testID={props.testID} label={props.label} wraps={props.onPage} onPress={press}>{props.children}</Shown>;
  const options = () => props.options().map((option) => ({ ...option, note: props.selected.includes(option.value) ? "✓" : undefined }));
  return (
    <If when={props.open} else={shown(() => props.onOpenChange(true))}>
      <AppPopover open onOpenChange={({ open }) => props.onOpenChange(open)} align="start" popupStyle={{ width: 240, padding: SPACE["1.5"] }} trigger={shown()}>
        <OptionList testID={`${props.testID}-picker`} options={options()} selected="" onSelect={(value) => props.onChange(props.selected.includes(value) ? props.selected.filter((other) => other !== value) : [...props.selected, value])} />
      </AppPopover>
    </If>
  );
}

function Day(props: CellProps & { testID: string; label: string; value: string | null; late?: boolean; onChoose: (value: string | null) => void }): JSX.Element {
  const shown = (press?: () => void): JSX.Element => (
    <Shown testID={props.testID} label={props.label} onPress={press}>
      <If when={props.value} else={nothing()}>
        {(value) => (
          <>
            <Icon name="calendar" size={12} color={props.late ? paint.error() : paint.tertiary()} />
            <Text style={{ fontSize: FONT.xs, color: props.late ? paint.error() : paint.primary() }}>{value()}</Text>
          </>
        )}
      </If>
    </Shown>
  );
  return (
    <If when={props.open} else={shown(() => props.onOpenChange(true))}>
      <CreateDatePicker testIDPrefix={`${props.testID}-picker`} icon="calendar" placeholder="" below open onOpenChange={props.onOpenChange} value={props.value} onSelect={props.onChoose} trigger={shown()} />
    </If>
  );
}

export function IssueTableCell(props: CellProps & { column: IssueTableColumn }): JSX.Element {
  const { column } = props;
  const issue = () => props.issue;
  const spaceId = () => issue().space_id || activeSpaceId();
  const mayChange = activeSpace()?.role !== "guest";
  const change = (patch: Parameters<typeof changeListedIssue>[1]): void => void changeListedIssue(issue(), patch);
  const cell = { ...props, onOpenChange: (open: boolean) => props.onOpenChange(open && mayChange) };
  const testID = props.onPage ? `team-issue-prop-${column}` : `team-table-cell-${column}-${props.issue.id}`;

  if (column === "identifier") return <>{plain(issue().identifier, true)}</>;
  if (column === "created_at" || column === "updated_at") return <>{plain(day(issue()[column]), true)}</>;
  if (column === "child_progress") return <IssueChildProgress progress={issue().child_progress} />;
  if (column === "pull_requests") return <If when={(issue().merge_requests?.length ?? 0) > 0} else={nothing()}><MergeRequestChips issue={issue()} /></If>;
  if (column === "creator") {
    const name = () => (issue().creator_id ? resolveActorName(spaceId(), issue().creator_type, issue().creator_id) : "");
    return (
      <If when={name()} else={nothing()}>
        <View style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <TeamAvatarBadge name={name()} id={issue().creator_id} kind={issue().creator_type} size={18} />
          {plain(name())}
        </View>
      </If>
    );
  }
  if (column === "status") {
    const statuses = () => projectStatuses(issue().project_id);
    const now = () => statuses().find((status) => status.key === issue().status_key);
    return (
      <Choice
        {...cell}
        issue={issue()}
        open={props.open}
        testID={testID}
        label={tr("teamIssues.field.status")}
        options={() => statuses().map((status) => ({ value: status.key ?? status.id, label: localizeSystemStatusLabel(status), icon: () => <IssueStatusSvgIcon statusKey={status.key} statusCategory={status.category} color={status.color} size={14} /> }))}
        selected={issue().status_key ?? ""}
        onChoose={(status) => status !== issue().status_key && change({ status })}
      >
        <IssueStatusSvgIcon statusKey={issue().status_key} statusCategory={issue().status_category} color={now()?.color} size={14} />
        {plain(now() ? localizeSystemStatusLabel(now()!) : issue().status_name)}
      </Choice>
    );
  }
  if (column === "priority") {
    return (
      <Choice
        {...cell}
        issue={issue()}
        open={props.open}
        testID={testID}
        label={tr("teamIssues.field.priority")}
        options={() => PRIORITY_VALUES.map((priority) => ({ value: priority, label: priorityLabel(priority), icon: () => <IssuePrioritySvgIcon priority={priority} size={14} /> }))}
        selected={issue().priority}
        onChoose={(priority) => priority !== issue().priority && change({ priority })}
      >
        <IssuePrioritySvgIcon priority={issue().priority} size={14} />
        {plain(priorityLabel(issue().priority))}
      </Choice>
    );
  }
  if (column === "assignee") {
    return (
      <Choice {...cell} issue={issue()} open={props.open} testID={testID} label={tr("teamIssues.field.assignee")} options={assigneeOptions} selected={assigneeKey(issue())} onChoose={(value) => value !== assigneeKey(issue()) && change(assigneePatch(value))}>
        <If when={assigneeName(issue())} else={plain(tr("teamIssueViews.card.unassigned"), true)}>
          {(name) => (
            <>
              <TeamAvatarBadge name={name()} id={issue().assignee_id} kind={issue().assignee_type} size={18} />
              {plain(name())}
            </>
          )}
        </If>
      </Choice>
    );
  }
  if (column === "project") {
    const title = () => (issue().project_id ? (getSpaceCatalog(spaceId()).projects[issue().project_id!]?.name ?? issue().project_id!) : "");
    return (
      <Choice
        {...cell}
        issue={issue()}
        open={props.open}
        testID={testID}
        label={tr("teamIssues.field.project")}
        options={() => [{ value: NO_PROJECT, label: tr("team.issues.filter.noProject") }, ...spaceProjects().filter((project) => !project.archived_at || project.id === issue().project_id).map((project) => ({ value: project.id, label: project.name }))]}
        selected={issue().project_id ?? NO_PROJECT}
        onChoose={(value) => value !== (issue().project_id ?? NO_PROJECT) && change({ project_id: value === NO_PROJECT ? null : value })}
      >
        <If when={props.onPage}>
          <ProjectIcon value={spaceProjects().find((project) => project.id === issue().project_id)?.icon} size={14} color={paint.tertiary()} />
        </If>
        {title() ? plain(title()) : props.onPage ? plain(tr("team.issues.filter.noProject"), true) : nothing()}
      </Choice>
    );
  }
  if (column === "labels") {
    const labels = () => getSpaceCatalog(spaceId()).labels;
    const own = () => (issue().label_ids ?? []).flatMap((id) => labels()[id] ?? []);
    const most = props.onPage ? 50 : 2;
    return (
      <Choices {...cell} issue={issue()} open={props.open} testID={testID} label={tr("teamIssues.field.labels")} options={() => Object.values(labels()).map((label) => ({ value: label.id, label: label.name, icon: dot(label.color) }))} selected={issue().label_ids ?? []} onChange={(label_ids) => change({ label_ids })}>
        <If when={own().length > 0} else={nothing()}>
          <Each of={own().slice(0, most)} key={(label) => label.id}>
            {(label) => (
              <View style={{ minWidth: 0, flexShrink: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                {dot(label().color)()}
                {plain(label().name)}
              </View>
            )}
          </Each>
          <If when={own().length > most}>{plain(`+${own().length - most}`, true)}</If>
        </If>
      </Choices>
    );
  }
  if (column === "start_date" || column === "due_date") {
    return (
      <Day
        {...cell}
        issue={issue()}
        open={props.open}
        testID={testID}
        label={tr(column === "start_date" ? "teamIssues.field.startDate" : "teamIssues.field.dueDate")}
        value={issue()[column]?.slice(0, 10) ?? null}
        late={column === "due_date" && isIssueOverdue(issue().due_date, issue().status_category)}
        onChoose={(value) => change({ [column]: value })}
      />
    );
  }
  return (
    <If when={propertyNamed(column)}>
      {(property) => <PropertyCell issue={issue()} open={props.open} onOpenChange={cell.onOpenChange} testID={testID} property={property()} mayChange={mayChange} />}
    </If>
  );
}

function PropertyCell(props: CellProps & { testID: string; property: SpaceCustomProperty; mayChange: boolean }): JSX.Element {
  const { type, id } = props.property;
  const value = () => valueOfProperty(props.issue, id);
  const list = (): string[] => (Array.isArray(value()) ? (value() as unknown[]).map(String) : []);
  const set = (next: unknown): void => void changeListedIssue(props.issue, { properties: { [id]: normalizeCustomPropertyWireValue(type, next) } });
  const member = (ref: string): string => resolveActorName(props.issue.space_id || activeSpaceId(), "member", ref.split(":")[1] ?? "", ref);
  const text = () => {
    const now = value();
    return now === undefined || now === null || now === "" || (Array.isArray(now) && now.length === 0) ? "" : customPropertyText(props.property, now, member);
  };
  const shown = (): JSX.Element => <If when={text()} else={nothing()}>{(words) => plain(words())}</If>;
  const cell = () => ({ issue: props.issue, open: props.open, onOpenChange: props.onOpenChange, testID: props.testID, label: props.property.name });

  if (type === "checkbox") {
    const on = () => value() === true;
    return (
      <Button testID={props.testID} role="checkbox" accessibilityLabel={props.property.name} accessibilityState={{ checked: on() }} disabled={!props.mayChange} onPress={() => set(!on())} style={{ width: 26, height: 26, alignItems: "center", justifyContent: "center" }}>
        <Icon name={on() ? "check-square" : "square"} size={14} color={on() ? paint.focus() : paint.tertiary()} />
      </Button>
    );
  }
  if (type === "date") return <Day {...cell()} value={typeof value() === "string" ? (value() as string).slice(0, 10) : null} onChoose={set} />;
  const options = (): PickerOption[] =>
    type.endsWith("actor")
      ? Object.values(getSpaceCatalog(props.issue.space_id || activeSpaceId()).members).map((one) => ({ value: `member:${one.id}`, label: one.display_name || one.name, icon: () => <TeamAvatarBadge name={one.display_name || one.name} id={one.id} kind="member" size="sm" /> }))
      : (props.property.config?.options ?? []).map((option) => ({ value: option.id ?? option.name, label: option.name, icon: dot(option.color) }));
  // Chosen again, it is taken away.
  if (type === "select" || type === "actor") return <Choice {...cell()} options={options} selected={String(value() ?? "")} onChoose={(next) => set(next === value() ? null : next)}>{shown()}</Choice>;
  if (type === "multi_select" || type === "multi_actor") return <Choices {...cell()} options={options} selected={list()} onChange={set}>{shown()}</Choices>;
  if (type === "multi_text" || type === "multi_url") return <Entries {...cell()} links={type === "multi_url"} entries={list()} onChange={set}>{shown()}</Entries>;
  return (
    <If when={props.open} else={<Shown testID={props.testID} label={props.property.name} onPress={() => props.onOpenChange(true)}>{shown()}</Shown>}>
      <Written testID={props.testID} label={props.property.name} number={type === "number"} value={value() === undefined || value() === null ? "" : String(value())} onSettle={(next) => {
        props.onOpenChange(false);
        if (next !== null) set(next);
      }} />
    </If>
  );
}

/** Return and leaving it keep what was written, Escape does not. */
function Written(props: { testID: string; label: string; number: boolean; value: string; /** `null`: as it was. */ onSettle: (value: string | null) => void }): JSX.Element {
  const before = props.value;
  const draft = signal(before);
  let settled = false;
  const settle = (keep: boolean): void => {
    if (settled) return;
    settled = true;
    const text = draft().trim();
    props.onSettle(keep && text !== before && !(props.number && text && !Number.isFinite(Number(text))) ? text : null);
  };
  return (
    <View style={{ width: "100%" }} onKeyDown={(event) => event.key === "Escape" && settle(false)}>
      <Input
        autoCorrect={false}
        autoFocus
        testID={`${props.testID}-input`}
        accessibilityLabel={props.label}
        value={draft()}
        onChange={({ value }) => draft.set(value)}
        onSubmit={() => settle(true)}
        onBlur={() => settle(true)}
        style={{ height: 26, paddingHorizontal: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.focus(), fontSize: FONT.xs, color: paint.primary() }}
      />
    </View>
  );
}

/** Several texts or addresses, each on its own line. */
function Entries(props: CellProps & { testID: string; label: string; links: boolean; entries: readonly string[]; onChange: (entries: string[]) => void; children?: JSX.Element }): JSX.Element {
  const draft = signal("");
  const shown = (press?: () => void): JSX.Element => <Shown testID={props.testID} label={props.label} onPress={press}>{props.children}</Shown>;
  function add(): void {
    const text = draft().trim();
    if (!text) return;
    if (props.links && !/^https?:\/\//i.test(text)) return void showToast({ title: tr("teamIssues.property.urlScheme"), tone: "error" });
    if (!props.entries.includes(text)) props.onChange([...props.entries, text]);
    draft.set("");
  }
  return (
    <If when={props.open} else={shown(() => props.onOpenChange(true))}>
      <AppPopover open onOpenChange={({ open }) => props.onOpenChange(open)} align="start" popupStyle={{ width: 256, padding: SPACE["2"], gap: SPACE["1.5"] }} trigger={shown()}>
        <Scroll style={{ maxHeight: 192 }}>
          <Each of={props.entries} key={(entry) => entry}>
            {(entry) => (
              <View style={{ minHeight: 28, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{entry()}</Text>
                <If when={props.links}>
                  <Button accessibilityLabel={tr("teamIssues.property.openLink")} onPress={() => void openUrl(entry()).catch((err) => reportSilentError("team.property.openLink", err))} hoverStyle={{ backgroundColor: paint.hover() }} style={{ padding: SPACE["1"], borderRadius: RADIUS.sm }}>
                    <Icon name="external-link" size={13} color={paint.tertiary()} />
                  </Button>
                </If>
                <Button accessibilityLabel={trVars("teamIssues.property.removeItem", { value: entry() })} onPress={() => props.onChange(props.entries.filter((other) => other !== entry()))} hoverStyle={{ backgroundColor: paint.hover() }} style={{ padding: SPACE["1"], borderRadius: RADIUS.sm }}>
                  <Icon name="x" size={13} color={paint.tertiary()} />
                </Button>
              </View>
            )}
          </Each>
        </Scroll>
        <Input
          autoCorrect={false}
          autoFocus
          testID={`${props.testID}-input`}
          accessibilityLabel={props.label}
          value={draft()}
          placeholder={props.links ? "https://…" : tr("teamIssues.property.addPlaceholder")}
          onChange={({ value }) => draft.set(value)}
          onSubmit={add}
          style={{ height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), fontSize: FONT["13"], color: paint.primary(), placeholderColor: paint.tertiary() }}
        />
      </AppPopover>
    </If>
  );
}
