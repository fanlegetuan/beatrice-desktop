/**
 * [INPUT]:  Single `TeamSpaceWakeupRow`, scope, selection/editing signals, and row mutation
 *           callbacks from `TeamWakeupsTab.tsx`.
 * [OUTPUT]: `TeamWakeupRowCard` (checkbox, issue jump, rule text, inline instruction popover,
 *           rearm, enable/disable toggle) and `TeamWakeupsPagination` footer.
 * [POS]:    Decomposed row card and pagination for `TeamWakeupsTab.tsx` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamSpaceWakeupRow, TeamWakeupScope } from "../../transport/teamClient";
import { formatShortDateTime } from "./orgPagesModel";

export function TeamWakeupRowCard(props: {
  row: () => TeamSpaceWakeupRow;
  scope: () => TeamWakeupScope;
  checked: () => boolean;
  cardStyle: () => Record<string, unknown>;
  ruleText: () => string;
  editingRowId: Signal<string | null>;
  editingDraft: Signal<string>;
  editingBusy: () => boolean;
  onToggleCheck: () => void;
  onOpenIssue: (issueId: string) => void;
  onOpenEditor: (w: TeamSpaceWakeupRow) => Promise<void>;
  onSaveInstruction: (w: TeamSpaceWakeupRow) => Promise<void>;
  onRearmEndedRule: (w: TeamSpaceWakeupRow) => Promise<void>;
  onToggleRule: (w: TeamSpaceWakeupRow, enable: boolean) => Promise<void>;
}) {
  const tokens = () => activeTheme().tokens;
  const w = () => props.row();

  return (
    <View
      testID={`team-wakeup-row-${w().id}`}
      style={{
        ...props.cardStyle(),
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2.5"],
      }}
    >
      <If when={props.scope() === "active"}>
        <Button
          testID={`team-wakeup-select-${w().id}`}
          onPress={props.onToggleCheck}
          style={{
            width: 16,
            height: 16,
            borderRadius: RADIUS.sm,
            borderWidth: 1,
            borderColor: props.checked()
              ? themeColor("accent-cta-bg-pure", tokens().accentBg)
              : themeColor("border-default", tokens().borderDefault),
            backgroundColor: props.checked()
              ? themeColor("accent-cta-bg-pure", tokens().accentBg)
              : "transparent",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <If when={props.checked()}>
            <Icon name="check" size={11} color="#ffffff" />
          </If>
        </Button>
      </If>

      <Button
        onPress={() => {
          if (w().issue_id) props.onOpenIssue(w().issue_id);
        }}
        style={{ flex: 1, minWidth: 0, alignItems: "flex-start", gap: 2 }}
      >
        <View style={{ width: "100%", flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: SPACE["2"] }}>
          <Text
            style={{
              fontSize: FONT["13"],
              fontWeight: WEIGHT.semibold,
              color: themeColor("text-primary", tokens().textPrimary),
              flex: 1,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {`${w().issue_identifier ? `${w().issue_identifier} · ` : ""}${w().issue_title || w().issue_id}`}
          </Text>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), flexShrink: 0 }}>
            {props.ruleText()}
          </Text>
        </View>
        <View style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexWrap: "wrap" }}>
          <If when={Boolean(w().employee_name)}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {w().employee_name!}
            </Text>
          </If>
          <If when={w().runs_7d !== undefined}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {trVars("team.org.usage.runsUnit", { count: w().runs_7d! })}
            </Text>
          </If>
          <If when={Boolean(w().next_fire_at)}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {formatShortDateTime(w().next_fire_at)}
            </Text>
          </If>
        </View>
      </Button>

      <If when={!w().system_rule}>
        <AppPopover
          open={props.editingRowId() === w().id}
          onOpenChange={({ open }) => {
            if (open) void props.onOpenEditor(w());
            else if (props.editingRowId() === w().id) props.editingRowId.set(null);
          }}
          placement="bottom"
          align="end"
          popupStyle={{ width: 280, padding: SPACE["2.5"] }}
          trigger={
            <Button
              testID={`team-wakeup-row-edit-${w().id}`}
              accessibilityLabel={tr("team.wakeups.editInstruction")}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                width: 26,
                height: 26,
                borderRadius: RADIUS.sm,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Icon name="pencil" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          }
        >
          <View style={{ gap: SPACE["2"] }}>
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.wakeups.editInstruction")}
            </Text>
            <Input
              autoCorrect={false}
              testID={`team-wakeup-row-edit-input-${w().id}`}
              multiline
              value={props.editingDraft()}
              onChange={({ value }) => props.editingDraft.set(value)}
              style={{
                minHeight: 64,
                padding: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["1.5"] }}>
              <Button onPress={() => props.editingRowId.set(null)} style={{ paddingHorizontal: SPACE["2"], paddingVertical: 4 }}>
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("common.cancel")}
                </Text>
              </Button>
              <Button
                testID={`team-wakeup-row-edit-save-${w().id}`}
                disabled={!props.editingDraft().trim() || props.editingBusy()}
                onPress={() => void props.onSaveInstruction(w())}
                style={{
                  paddingHorizontal: SPACE["2.5"],
                  paddingVertical: 4,
                  borderRadius: RADIUS.sm,
                  backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                }}
              >
                <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                  {tr("team.proj.res.save")}
                </Text>
              </Button>
            </View>
          </View>
        </AppPopover>
      </If>

      <If when={props.scope() === "ended" && w().mode === "once" && !w().system_rule}>
        <Button
          testID={`team-wakeup-row-rearm-${w().id}`}
          onPress={() => void props.onRearmEndedRule(w())}
          style={{
            paddingHorizontal: SPACE["2"],
            paddingVertical: 4,
            borderRadius: RADIUS.sm,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            flexShrink: 0,
          }}
        >
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.wakeups.rearm")}
          </Text>
        </Button>
      </If>

      <If when={props.scope() !== "ended"}>
        <Button
          testID={`team-wakeup-row-toggle-${w().id}`}
          onPress={() => void props.onToggleRule(w(), props.scope() === "paused")}
          style={{
            paddingHorizontal: SPACE["2"],
            paddingVertical: 4,
            borderRadius: RADIUS.sm,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            flexShrink: 0,
          }}
        >
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>
            {props.scope() === "paused" ? tr("team.wakeups.enable") : tr("team.wakeups.disable")}
          </Text>
        </Button>
      </If>
    </View>
  );
}

export function TeamWakeupsPagination(props: {
  offset: Signal<number>;
  pageSize: number;
  totalCount: () => number;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <If when={props.totalCount() > props.pageSize}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["2"], paddingTop: SPACE["2"] }}>
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {trVars("team.wakeups.pageInfo", {
            from: props.offset() + 1,
            to: Math.min(props.offset() + props.pageSize, props.totalCount()),
            total: props.totalCount(),
          })}
        </Text>
        <Button
          disabled={props.offset() === 0}
          onPress={() => props.offset.set(Math.max(0, props.offset() - props.pageSize))}
          style={{
            paddingHorizontal: SPACE["2.5"],
            paddingVertical: 4,
            borderRadius: RADIUS.sm,
            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            opacity: props.offset() === 0 ? 0.5 : 1,
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.wakeups.prevPage")}
          </Text>
        </Button>
        <Button
          disabled={props.offset() + props.pageSize >= props.totalCount()}
          onPress={() => props.offset.set(props.offset() + props.pageSize)}
          style={{
            paddingHorizontal: SPACE["2.5"],
            paddingVertical: 4,
            borderRadius: RADIUS.sm,
            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            opacity: props.offset() + props.pageSize >= props.totalCount() ? 0.5 : 1,
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.wakeups.nextPage")}
          </Text>
        </Button>
      </View>
    </If>
  );
}
