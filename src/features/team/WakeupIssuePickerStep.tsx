/**
 * [INPUT]:  Filtered `TeamIssueSummary` list, search query signal, and issue selection callback.
 * [OUTPUT]: `WakeupIssuePickerStep` rendering Step 1 of `WakeupCreatePopover` (`team-wakeup-step1-picker`).
 * [POS]:    `src/features/team/`, extracted from `WakeupCreatePopover.tsx`.
 */
import { Scroll, Text, View, type JSX, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueSummary } from "../../transport/types";
import { IssueStatusSvgIcon } from "./issueBoardStyleHelpers";

export interface WakeupIssuePickerStepProps {
  query: string;
  issues: TeamIssueSummary[];
  onQueryChange: (value: string) => void;
  onSearchRef: (ref: ViewRef | null) => void;
  onPickIssue: (issue: TeamIssueSummary) => void;
}

export function WakeupIssuePickerStep(props: WakeupIssuePickerStepProps): JSX.Element {
  const tokens = () => activeTheme().tokens;
  return (
    <View testID="team-wakeup-step1-picker" style={{ padding: SPACE["4"], gap: SPACE["2.5"] }}>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
        {tr("team.wakeups.pickIssueTitle")}
      </Text>
      <Input
        autoCorrect={false}
        ref={props.onSearchRef}
        testID="team-wakeup-pick-issue-search"
        value={props.query}
        placeholder={tr("team.wakeups.pickIssuePlaceholder")}
        onChange={({ value }) => props.onQueryChange(value)}
        style={{
          height: 32,
          paddingHorizontal: SPACE["2.5"],
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          fontSize: FONT["13"],
          color: themeColor("text-primary", tokens().textPrimary),
          placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
        }}
      />
      <Scroll style={{ maxHeight: 220 }} contentStyle={{ gap: 2 }}>
        <Each of={props.issues} key={(it) => it.id}>
          {(it) => (
            <Button
              testID={`team-wakeup-pick-issue-${it().id}`}
              onPress={() => props.onPickIssue(it())}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 34,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.md,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
                justifyContent: "flex-start",
              }}
            >
              <IssueStatusSvgIcon
                statusKey={it().status_key ?? "backlog"}
                statusCategory={it().status_category ?? "unstarted"}
                size={14}
              />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                {it().identifier}
              </Text>
              <Text
                style={{
                  flex: 1,
                  fontSize: FONT["13"],
                  color: themeColor("text-primary", tokens().textPrimary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {it().title}
              </Text>
            </Button>
          )}
        </Each>
      </Scroll>
    </View>
  );
}
