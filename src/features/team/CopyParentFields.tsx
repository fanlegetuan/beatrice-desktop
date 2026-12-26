/**
 * [INPUT]:  The parent issue of the issue being created, and the space's custom properties.
 * [OUTPUT]: `parentCopyFields` — which of its values can be copied, readable; `CopyParentFieldsButton` —
 *           the "copy fields from parent" picker of the create dialog.
 * [POS]:    Part of `CreateIssueDialog.tsx` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppPopover } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SpaceCustomProperty } from "../../transport/teamP1Client";
import type { TeamIssueDetail, TeamLabelEntry } from "../../transport/types";
import { DialogButton, DialogCheckRow } from "./DialogControls";
import { formatTeamPriorityLabel } from "./issueBoardStyleHelpers";

export interface CopiedParentFields {
  priority?: TeamIssueDetail["priority"];
  labelIds?: string[];
  startDate?: string;
  dueDate?: string;
  properties?: Record<string, unknown>;
}

export interface ParentCopyField {
  key: string;
  label: string;
  value: string;
  patch: CopiedParentFields;
}

/** `actorName` resolves `member:<id>`; `undefined` means the person is no longer in the space. */
export function customPropertyText(
  property: SpaceCustomProperty,
  value: unknown,
  actorName: (ref: string) => string | undefined,
): string {
  if (property.type === "checkbox") return tr(value === true ? "team.detail.propChecked" : "team.detail.propUnchecked");
  const options = property.config?.options ?? [];
  const one = (item: unknown): string => {
    const raw = String(item ?? "");
    if (property.type === "select" || property.type === "multi_select") {
      return options.find((o) => (o.id ?? o.name) === raw)?.name ?? raw;
    }
    return property.type === "actor" || property.type === "multi_actor" ? (actorName(raw) ?? raw) : raw;
  };
  return Array.isArray(value) ? value.map(one).join(", ") : one(value);
}

/** Values of people who left the space are not offered: the server would refuse them. */
export function parentCopyFields(
  parent: TeamIssueDetail,
  labels: readonly Pick<TeamLabelEntry, "id" | "name">[],
  properties: readonly SpaceCustomProperty[],
  actorName: (ref: string) => string | undefined,
): ParentCopyField[] {
  const labelIds = parent.label_ids ?? [];
  const labelNames = labelIds.map((id) => labels.find((l) => l.id === id)?.name ?? id).join(", ");
  const fields: ParentCopyField[] = [
    {
      key: "priority",
      label: tr("team.issues.filter.priority"),
      value: formatTeamPriorityLabel(parent.priority),
      patch: { priority: parent.priority },
    },
    {
      key: "labels",
      label: tr("team.issues.filter.labels"),
      value: labelNames || "—",
      patch: { labelIds: [...labelIds] },
    },
  ];
  if (parent.start_date) {
    fields.push({ key: "start_date", label: tr("team.create.startDate"), value: parent.start_date, patch: { startDate: parent.start_date } });
  }
  if (parent.due_date) {
    fields.push({ key: "due_date", label: tr("team.create.dueDate"), value: parent.due_date, patch: { dueDate: parent.due_date } });
  }
  for (const property of properties) {
    const value = parent.properties?.[property.id];
    if (property.archived || property.archived_at || value === undefined || value === null) continue;
    if (property.type === "actor" || property.type === "multi_actor") {
      const refs = Array.isArray(value) ? value : [value];
      if (!refs.every((ref) => actorName(String(ref)) !== undefined)) continue;
    }
    fields.push({
      key: `property:${property.id}`,
      label: property.name,
      value: customPropertyText(property, value, actorName),
      patch: { properties: { [property.id]: Array.isArray(value) ? [...value] : value } },
    });
  }
  return fields;
}

export function CopyParentFieldsButton(props: {
  parentIdentifier: string;
  fields: () => ParentCopyField[];
  disabled: boolean;
  onApply: (picked: ParentCopyField[]) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);
  const selected = signal<string[]>([]);
  const picked = () => props.fields().filter((f) => selected().includes(f.key));
  const hint = (text: string) => (
    <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>{text}</Text>
  );
  return (
    <AppPopover
      open={open()}
      onOpenChange={({ open: next }) => {
        if (next) selected.set([]);
        open.set(next);
      }}
      placement="bottom"
      align="end"
      popupStyle={{ width: 320, padding: SPACE["3"] }}
      trigger={
        <Button
          testID="team-new-issue-copy-parent-btn"
          disabled={props.disabled}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center" }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.create.copyParentFields")}
          </Text>
        </Button>
      }
    >
      <View style={{ gap: SPACE["2"] }}>
        {hint(trVars("team.create.copyParentDescription", { identifier: props.parentIdentifier }))}
        <Scroll style={{ maxHeight: 200 }} contentStyle={{ gap: 2 }}>
          <Each of={props.fields()} key={(f) => f.key}>
            {(f) => (
              <DialogCheckRow
                testID={`team-new-issue-copy-${f().key}`}
                label={f().label}
                detail={f().value}
                checked={selected().includes(f().key)}
                onToggle={() =>
                  selected.set(
                    selected().includes(f().key) ? selected().filter((k) => k !== f().key) : [...selected(), f().key],
                  )
                }
              />
            )}
          </Each>
        </Scroll>
        {hint(tr("team.create.copyParentManualOnly"))}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
          <DialogButton testID="team-new-issue-copy-cancel" label={tr("common.cancel")} onPress={() => open.set(false)} />
          <DialogButton
            testID="team-new-issue-copy-apply"
            primary
            disabled={picked().length === 0}
            label={trVars("team.create.applyParentFields", { count: picked().length })}
            onPress={() => {
              props.onApply(picked());
              open.set(false);
            }}
          />
        </View>
      </View>
    </AppPopover>
  );
}
