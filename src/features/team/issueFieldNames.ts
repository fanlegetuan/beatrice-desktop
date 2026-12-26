/**
 * [INPUT]:  What a view of issues is sorted or grouped by, or shows in a column: a field, or a custom property of the space.
 * [OUTPUT]: What it is called.
 * [POS]:    `src/features/team/`, no parts of the interface.
 */
import { tr } from "../../i18n";
import { spaceCustomProperties } from "../../state/teamP1Store";
import type { SpaceCustomProperty } from "../../transport/teamP1Client";
import { propertyIdOf } from "./issuePropertyViews";
import type { BoardGrouping, IssueSortField, IssueTableColumn, TableGrouping } from "./issueViewsModel";

/** Those in use. */
export const usedProperties = (): SpaceCustomProperty[] => spaceCustomProperties().filter((property) => !property.archived && !property.archived_at);
export const propertyNamed = (key: string): SpaceCustomProperty | undefined => usedProperties().find((property) => property.id === propertyIdOf(key));

const named = (key: string, else_: () => string): string => (propertyIdOf(key) === null ? else_() : (propertyNamed(key)?.name ?? key));
export const sortLabel = (sort: IssueSortField): string => named(sort, () => tr(`team.issues.sort.${sort}`));
export const groupingLabel = (grouping: BoardGrouping | TableGrouping): string => named(grouping, () => tr(`team.issues.group.${grouping}`));
export const columnLabel = (column: IssueTableColumn): string => named(column, () => (column === "pull_requests" ? tr("teamVcs.pr.title") : column === "creator" ? tr("teamIssueViews.column.creator") : tr(`team.issues.col.${column}`)));
