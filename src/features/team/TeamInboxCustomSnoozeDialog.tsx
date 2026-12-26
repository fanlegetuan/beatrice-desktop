/**
 * [INPUT]:  A `TeamInboxEntry` being snoozed and close/submit callbacks from `TeamInboxPane.tsx`.
 * [OUTPUT]: `TeamInboxCustomSnoozeDialog` with date/time validation via `validateCustomSnoozeUntil`.
 * [POS]:    `src/features/team/`, extracted from `TeamInboxPane.tsx` for modularity.
 */
import { Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { tr } from "../../i18n";
import { validateCustomSnoozeUntil } from "../../state/inboxModel";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamInboxEntry } from "../../transport/types";
import { pad2 } from "../../utils/values";
import { TeamDialogShell } from "./TeamDialogShell";

export function TeamInboxCustomSnoozeDialog(props: {
  entry: TeamInboxEntry;
  onClose: () => void;
  onSubmit: (iso: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
  const dateVal = signal(
    `${tomorrow.getFullYear()}-${pad2(tomorrow.getMonth() + 1)}-${pad2(tomorrow.getDate())}`,
  );
  const timeVal = signal("09:00");
  const errMsg = signal<string | null>(null);

  const submit = () => {
    const parsed = new Date(`${dateVal().trim()}T${timeVal().trim() || "09:00"}:00`);
    const check = validateCustomSnoozeUntil(parsed);
    if (!check.ok) {
      errMsg.set(
        check.reason === "too_soon"
          ? tr("team.inbox.snooze.errorTooSoon")
          : check.reason === "too_far"
            ? tr("team.inbox.snooze.errorTooFar")
            : tr("team.inbox.snooze.errorInvalid"),
      );
      return;
    }
    errMsg.set(null);
    props.onSubmit(check.iso);
  };

  return (
    <TeamDialogShell
      testID="team-inbox-custom-snooze-dialog"
      escapeId="team-inbox-custom-snooze"
      onClose={props.onClose}
      onSubmitShortcut={submit}
      cardStyle={() => ({
        width: 380,
        maxWidth: "92%",
        padding: SPACE["4"],
        borderRadius: RADIUS.xl,
        gap: SPACE["3"],
      })}
    >
      <View style={{ gap: SPACE["1"] }}>
        <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("team.inbox.snooze.customTitle")}
        </Text>
        <Text
          style={{
            fontSize: FONT.xs,
            color: themeColor("text-secondary", tokens().textSecondary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.entry.identifier ? `${props.entry.identifier} ${props.entry.title}` : props.entry.title}
        </Text>
      </View>

      <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
        <View style={{ flex: 1, gap: SPACE["1"] }}>
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.inbox.snooze.customDate")}
          </Text>
          <Input
            autoCorrect={false}
            testID="team-inbox-custom-snooze-date"
            value={dateVal()}
            placeholder="YYYY-MM-DD"
            onChange={({ value }) => {
              dateVal.set(value);
              errMsg.set(null);
            }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              fontSize: FONT.sm,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          />
        </View>
        <View style={{ width: 112, gap: SPACE["1"] }}>
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.inbox.snooze.customTime")}
          </Text>
          <Input
            autoCorrect={false}
            testID="team-inbox-custom-snooze-time"
            value={timeVal()}
            placeholder="09:00"
            onChange={({ value }) => {
              timeVal.set(value);
              errMsg.set(null);
            }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              fontSize: FONT.sm,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          />
        </View>
      </View>

      <If when={Boolean(errMsg())}>
        <Text testID="team-inbox-custom-snooze-error" style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
          {errMsg() ?? ""}
        </Text>
      </If>

      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
        <Button
          testID="team-inbox-custom-snooze-cancel"
          onPress={props.onClose}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 30,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("common.cancel")}
          </Text>
        </Button>
        <Button
          testID="team-inbox-custom-snooze-apply"
          onPress={submit}
          style={{
            height: 30,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.md,
            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
            {tr("team.inbox.snooze.customApply")}
          </Text>
        </Button>
      </View>
    </TeamDialogShell>
  );
}
