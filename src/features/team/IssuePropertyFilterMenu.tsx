/**
 * [INPUT]:  The custom properties of the space, and what issues must have in them.
 * [OUTPUT]: The part of the filter menu that changes it: the choices of each property, or for texts, numbers and days a comparison with something
 *           that is written; `propertyFilterText`: it in words.
 * [POS]:    `src/features/team/`, in `IssueFilterMenu.tsx`. Upstream: `PropertyFilterMenu`, `ScalarFilter` in `issue-views/FilterExtras.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { activeSpaceId } from "../../state/appStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { SpaceCustomProperty } from "../../transport/teamP1Client";
import { matchesText } from "../../utils/pinyin";
import { paint } from "../settings/SettingsKit";
import { customPropertyText } from "./CopyParentFields";
import { TeamAvatarBadge } from "./TeamNavBits";
import { usedProperties } from "./issueFieldNames";
import { NO_PROPERTY_VALUE, OPS_OF, OP_SIGNS, type PropertyFilterOp, type PropertyFilterValue, type PropertyFilters } from "./issuePropertyViews";

/** Lists of people get a search from here on. */
const MANY = 8;

const memberName = (ref: string): string => resolveActorName(activeSpaceId(), "member", ref.split(":")[1] ?? "", ref);

interface Choice {
  value: string;
  label: string;
  color?: string;
  person?: string;
}

function choicesOf(property: SpaceCustomProperty): Choice[] {
  if (property.type === "select" || property.type === "multi_select") return (property.config?.options ?? []).filter((option) => option.name?.trim()).map((option) => ({ value: option.id ?? option.name, label: option.name, color: option.color }));
  if (property.type === "checkbox") return [{ value: "true", label: "✓" }, { value: "false", label: "✗" }];
  if (property.type !== "actor" && property.type !== "multi_actor") return [];
  return Object.values(getSpaceCatalog(activeSpaceId()).members).map((member) => ({ value: `member:${member.id}`, label: member.display_name || member.name, person: member.id }));
}

const opText = (op: PropertyFilterOp, value: string): string => (OP_SIGNS[op] ? `${OP_SIGNS[op]} ${value}` : trVars(`teamIssueViews.filter.chip.${op}`, { value }));

export function propertyFilterText(property: SpaceCustomProperty, values: readonly PropertyFilterValue[]): string {
  return values
    .map((value) => {
      if (typeof value === "object") return opText(value.op, value.value);
      if (value === NO_PROPERTY_VALUE) return tr("teamIssueViews.filter.noValue");
      return property.type === "checkbox" ? (value === "true" ? "✓" : "✗") : customPropertyText(property, value, memberName) || value;
    })
    .join(", ");
}

export function IssuePropertyFilterMenu(props: { value: PropertyFilters | undefined; onChange: (value: PropertyFilters) => void }): JSX.Element {
  const set = (id: string, values: PropertyFilterValue[]): void => {
    const { [id]: _before, ...others } = props.value ?? {};
    props.onChange(values.length > 0 ? { ...others, [id]: values } : others);
  };
  return (
    <If when={usedProperties().length > 0} else={<Text style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["2"], fontSize: FONT.xs, color: paint.tertiary() }}>{tr("team.issues.filter.noOptions")}</Text>}>
      <Each of={usedProperties()} key={(property) => property.id}>
        {(property) => <OneProperty property={property()} selected={props.value?.[property().id] ?? []} onSet={(values) => set(property().id, values)} />}
      </Each>
    </If>
  );
}

function OneProperty(props: { property: SpaceCustomProperty; selected: readonly PropertyFilterValue[]; onSet: (values: PropertyFilterValue[]) => void }): JSX.Element {
  const query = signal("");
  const all = () => choicesOf(props.property);
  const shown = () => (query().trim() ? all().filter((choice) => matchesText(choice.label, query().trim())) : all());
  const toggle = (value: string): void => props.onSet(props.selected.includes(value) ? props.selected.filter((other) => other !== value) : [...props.selected, value]);
  const row = (value: string, label: string, mark?: () => JSX.Element, quiet = false): JSX.Element => (
    <Button
      testID={`team-filter-prop-${props.property.id}-${value === NO_PROPERTY_VALUE ? "none" : value}`}
      role="checkbox"
      accessibilityState={{ checked: props.selected.includes(value) }}
      onPress={() => toggle(value)}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ minHeight: 28, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md }}
    >
      {mark?.()}
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: quiet ? paint.tertiary() : paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{label}</Text>
      <If when={props.selected.includes(value)}>
        <Icon name="check" size={13} color={paint.primary()} />
      </If>
    </Button>
  );
  return (
    <View style={{ paddingBottom: SPACE["1"] }}>
      <Text style={{ paddingHorizontal: SPACE["2.5"], paddingTop: SPACE["1.5"], paddingBottom: 2, fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: paint.tertiary() }}>{props.property.name}</Text>
      <If when={all().length > MANY && props.property.type.endsWith("actor")}>
        <Input autoCorrect={false} value={query()} placeholder={tr("teamIssues.picker.search")} onChange={({ value }) => query.set(value)} style={field()} />
      </If>
      <Each of={shown()} key={(choice) => choice.value}>
        {(choice) =>
          row(
            choice().value,
            choice().label,
            choice().person
              ? () => <TeamAvatarBadge name={choice().label} id={choice().person} kind="member" size={16} />
              : choice().color
                ? () => <View style={{ width: 8, height: 8, flexShrink: 0, borderRadius: 4, backgroundColor: choice().color }} />
                : undefined,
          )
        }
      </Each>
      <If when={all().length === 0 && !props.property.type.startsWith("multi_")}>
        <Written property={props.property} selected={props.selected} onSet={props.onSet} />
      </If>
      {row(NO_PROPERTY_VALUE, tr("teamIssueViews.filter.noValue"), undefined, true)}
    </View>
  );
}

const field = () => ({ height: 28, marginHorizontal: SPACE["2.5"], marginVertical: 2, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), fontSize: FONT["13"], color: paint.primary(), placeholderColor: paint.tertiary() });

/** Of texts, numbers and days: how it is compared, and with what. */
function Written(props: { property: SpaceCustomProperty; selected: readonly PropertyFilterValue[]; onSet: (values: PropertyFilterValue[]) => void }): JSX.Element {
  const given = props.selected.find((value) => value !== NO_PROPERTY_VALUE);
  const op = signal<PropertyFilterOp | "is">(typeof given === "object" ? given.op : "is");
  const draft = signal(typeof given === "object" ? given.value : (given ?? ""));
  const ops = (): (PropertyFilterOp | "is")[] => ["is", ...(OPS_OF[props.property.type] ?? [])];
  const wrong = signal(false);
  const label = (one: PropertyFilterOp | "is"): string => (one === "is" ? (props.property.type === "number" ? "=" : tr("teamIssueViews.filter.op.is")) : (OP_SIGNS[one] ?? tr(`teamIssueViews.filter.op.${one}`)));
  function settle(): void {
    const text = draft().trim();
    const fits = !text || (props.property.type === "number" ? Number.isFinite(Number(text)) : props.property.type !== "date" || /^\d{4}-\d{2}-\d{2}$/.test(text));
    wrong.set(!fits);
    if (!fits || text === NO_PROPERTY_VALUE) return;
    const how = op();
    const value: PropertyFilterValue[] = !text ? [] : [how === "is" ? text : { op: how, value: text }];
    props.onSet([...value, ...(props.selected.includes(NO_PROPERTY_VALUE) ? [NO_PROPERTY_VALUE] : [])]);
  }
  return (
    <>
      <View accessibilityLabel={tr("teamIssueViews.filter.operator")} style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"], paddingHorizontal: SPACE["2.5"] }}>
        <Each of={ops()} key={(one) => one}>
          {(one) => (
            <Button
              testID={`team-filter-prop-${props.property.id}-op-${one()}`}
              role="radio"
              accessibilityState={{ checked: op() === one() }}
              onPress={() => {
                op.set(one());
                settle();
              }}
              hoverStyle={{ backgroundColor: paint.hover() }}
              style={{ height: 24, paddingHorizontal: 6, borderRadius: RADIUS.md, justifyContent: "center", backgroundColor: op() === one() ? paint.chip() : "transparent" }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: op() === one() ? WEIGHT.medium : WEIGHT.normal, color: op() === one() ? paint.primary() : paint.secondary() }}>{label(one())}</Text>
            </Button>
          )}
        </Each>
      </View>
      <Input
        autoCorrect={false}
        testID={`team-filter-prop-${props.property.id}-value`}
        accessibilityLabel={trVars("teamIssueViews.filter.propertyValue", { name: props.property.name })}
        value={draft()}
        placeholder={props.property.type === "date" ? "YYYY-MM-DD" : tr("teamIssueViews.filter.propertyValuePlaceholder")}
        onChange={({ value }) => {
          draft.set(value);
          if (wrong()) wrong.set(false);
        }}
        onSubmit={settle}
        onBlur={settle}
        style={{ ...field(), ...(wrong() ? { borderColor: paint.error() } : {}) }}
      />
    </>
  );
}
