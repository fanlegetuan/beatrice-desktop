/**
 * [INPUT]:  Issues with values of custom properties, and what a view asks of one: a filter, an order, groups.
 * [OUTPUT]: `fitsProperties`: whether an issue passes the filters; `compareByProperty` for sorting; `propertyGroups`: its values as groups;
 *           `propertyIdOf`, `propertyKey`: how a view names a property among its own fields (`property:<id>`).
 * [POS]:    `src/features/team/`, no parts of the interface. The rules are those of the server (`issues.py`: `_operator_matches`,
 *           `property_value_matches`, `_property_sort_key`), since lists are narrowed and sorted here. Upstream: `issue-views/viewConfig.ts`.
 */
import type { SpaceCustomProperty } from "../../transport/teamP1Client";
import type { TeamIssueSummary } from "../../transport/types";

export type PropertyKey = `property:${string}`;
export const propertyKey = (id: string): PropertyKey => `property:${id}`;
export const propertyIdOf = (key: string): string | null => (key.startsWith("property:") ? key.slice("property:".length) : null);
export const isPropertyKey = (key: unknown): key is PropertyKey => typeof key === "string" && key.length > "property:".length && key.startsWith("property:");

export const PROPERTY_OPS = ["contains", "gt", "gte", "lt", "lte", "before", "after"] as const;
export type PropertyFilterOp = (typeof PROPERTY_OPS)[number];
export type PropertyFilterValue = string | { op: PropertyFilterOp; value: string };
/** By property; any of its values will do, and every property must fit. */
export type PropertyFilters = Record<string, PropertyFilterValue[]>;

/** Stands for a property nothing is written in. */
export const NO_PROPERTY_VALUE = "__none__";

/** What can be asked of the values of a kind beside being the same. */
export const OPS_OF: Partial<Record<SpaceCustomProperty["type"], readonly PropertyFilterOp[]>> = {
  text: ["contains"],
  url: ["contains"],
  number: ["gt", "gte", "lt", "lte"],
  date: ["before", "after"],
};
export const OP_SIGNS: Partial<Record<PropertyFilterOp, string>> = { gt: ">", gte: "≥", lt: "<", lte: "≤" };

export function propertyFiltersOf(raw: unknown): PropertyFilters {
  const filters: PropertyFilters = {};
  const add = (id: string, value: unknown): void => {
    const { op, value: bound } = (value && typeof value === "object" ? value : {}) as { op?: unknown; value?: unknown };
    const known = PROPERTY_OPS.find((one) => one === op);
    if (known && bound !== undefined && bound !== "") (filters[id] ??= []).push({ op: known, value: String(bound) });
    else if (typeof value === "string" && value) (filters[id] ??= []).push(value);
  };
  // As this client kept them before: `<id>:<value>`.
  if (Array.isArray(raw)) for (const token of raw.map(String)) add(token.split(":", 1)[0]!, token.includes(":") ? token.slice(token.indexOf(":") + 1) : "");
  else if (raw && typeof raw === "object") for (const [id, values] of Object.entries(raw)) if (Array.isArray(values)) values.forEach((value) => add(id, value));
  return filters;
}

const written = (value: unknown): boolean => value !== undefined && value !== null && value !== "";

export function valueFits(value: unknown, wanted: PropertyFilterValue): boolean {
  if (typeof wanted === "object") {
    if (wanted.op === "contains") return typeof value === "string" && value.toLowerCase().includes(wanted.value.toLowerCase());
    if (wanted.op === "before") return typeof value === "string" && value < wanted.value;
    if (wanted.op === "after") return typeof value === "string" && value > wanted.value;
    const bound = Number(wanted.value);
    if (typeof value !== "number" || !Number.isFinite(bound)) return false;
    return wanted.op === "gt" ? value > bound : wanted.op === "gte" ? value >= bound : wanted.op === "lt" ? value < bound : value <= bound;
  }
  if (Array.isArray(value)) return value.map(String).includes(wanted);
  if (typeof value === "number") return wanted.trim() !== "" && Number(wanted) === value;
  return String(value) === wanted;
}

export const valueOfProperty = (issue: Pick<TeamIssueSummary, "properties">, id: string): unknown => issue.properties?.[id];

export function fitsProperties(issue: Pick<TeamIssueSummary, "properties">, filters: PropertyFilters): boolean {
  return Object.entries(filters).every(([id, wanted]) => {
    if (wanted.length === 0) return true;
    const value = valueOfProperty(issue, id);
    return written(value) ? wanted.some((one) => valueFits(value, one)) : wanted.includes(NO_PROPERTY_VALUE);
  });
}

/** Those without a value come last in both directions. */
export function compareByProperty(property: SpaceCustomProperty | undefined, a: TeamIssueSummary, b: TeamIssueSummary, direction: 1 | -1): number {
  if (!property) return 0;
  const [x, y] = [valueOfProperty(a, property.id), valueOfProperty(b, property.id)];
  if (!written(x) || !written(y)) return Number(!written(x)) - Number(!written(y));
  if (property.type === "number") return (Number(x) - Number(y)) * direction;
  if (property.type === "checkbox") return (Number(x === true) - Number(y === true)) * direction;
  if (property.type === "select") {
    const rank = (value: unknown): number => (property.config?.options ?? []).findIndex((option) => (option.id ?? option.name) === value);
    return (rank(x) - rank(y)) * direction;
  }
  return String(x).localeCompare(String(y)) * direction;
}

export interface PropertyGroup {
  key: string;
  label: string;
  color?: string;
  issues: TeamIssueSummary[];
}

/** The options in their order, or no and yes, and at last those with nothing. A value that is no option any more is nothing. */
export function propertyGroups(issues: readonly TeamIssueSummary[], property: SpaceCustomProperty, noValue: string): PropertyGroup[] {
  const groups: PropertyGroup[] =
    property.type === "checkbox"
      ? [{ key: "false", label: "✗", issues: [] }, { key: "true", label: "✓", issues: [] }]
      : (property.config?.options ?? []).map((option) => ({ key: option.id ?? option.name, label: option.name, color: option.color, issues: [] }));
  const nothing: PropertyGroup = { key: "none", label: noValue, issues: [] };
  for (const issue of issues) {
    const value = valueOfProperty(issue, property.id);
    (groups.find((group) => (typeof value === "string" || typeof value === "boolean") && group.key === String(value)) ?? nothing).issues.push(issue);
  }
  return [...groups, nothing];
}
