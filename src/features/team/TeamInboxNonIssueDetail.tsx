/**
 * [INPUT]:  A non-issue `TeamInboxEntry` plus retry/recreate/archive/back callbacks from `TeamInboxPane.tsx`.
 * [OUTPUT]: `TeamInboxNonIssueDetail` supporting both wide split-pane card layout and narrow detail-only layout.
 * [POS]:    `src/features/team/`, deduplicating wide and narrow non-issue detail views out of `TeamInboxPane.tsx`.
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamInboxEntry } from "../../transport/types";

export function TeamInboxNonIssueDetail(props: {
  entry: TeamInboxEntry;
  narrow?: boolean;
  onBack?: () => void;
  onRetryWithSourceContext: (runId: string) => void;
  onRecreateByHand: (entry: TeamInboxEntry) => void;
  onArchive: (entry: TeamInboxEntry) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const notif = () => props.entry;

  const actions = (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"], justifyContent: "flex-end" }}>
      <If when={Boolean(notif().quick_create?.has_source_context && notif().quick_create?.run_id)}>
        <Button
          testID="team-inbox-retry-source-context-btn"
          onPress={() => props.onRetryWithSourceContext(notif().quick_create!.run_id)}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 30,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.inbox.retryWithContext")}
          </Text>
        </Button>
      </If>
      <If when={notif().type === "quick_create_failed"}>
        <Button
          testID="team-inbox-quick-create-retry-btn"
          onPress={() => props.onRecreateByHand(notif())}
          style={{
            height: 30,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
            {tr("team.inbox.quickCreateRetry")}
          </Text>
        </Button>
      </If>
      <Button
        testID="team-inbox-non-issue-archive-btn"
        onPress={() => props.onArchive(notif())}
        style={{
          height: 30,
          paddingHorizontal: SPACE["3"],
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("orca.archive")}
        </Text>
      </Button>
    </View>
  );

  const originalPrompt = (
    <If when={Boolean(notif().quick_create?.prompt)}>
      <View
        testID="team-inbox-quick-create-original"
        style={{ gap: SPACE["1"], padding: SPACE["3"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault) }}
      >
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {tr("team.inbox.originalInput")}
        </Text>
        <Text style={{ fontSize: FONT["13"], lineHeight: 20, color: themeColor("text-primary", tokens().textPrimary) }}>
          {notif().quick_create!.prompt}
        </Text>
      </View>
    </If>
  );

  if (props.narrow) {
    return (
      <View style={{ flex: 1, padding: SPACE["5"], gap: SPACE["3"] }}>
        <If when={Boolean(props.onBack)}>
          <Button
            testID="team-inbox-non-issue-back-btn"
            onPress={() => props.onBack?.()}
            style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingVertical: 4 }}
          >
            <Icon name="arrow-left" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.inbox.view.inbox")}
            </Text>
          </Button>
        </If>
        <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
          {notif().title}
        </Text>
        <If when={Boolean(notif().failure_text || notif().summary)}>
          <Text style={{ fontSize: FONT["13"], lineHeight: 20, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {notif().failure_text || notif().summary}
          </Text>
        </If>
        {originalPrompt}
        {actions}
      </View>
    );
  }

  return (
    <View
      testID="team-inbox-non-issue-detail"
      style={{ flex: 1, padding: SPACE["6"], gap: SPACE["4"], justifyContent: "center", alignItems: "center" }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 480,
          padding: SPACE["5"],
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
          gap: SPACE["3"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Icon
            name={notif().failed || notif().type === "quick_create_failed" ? "circle-alert" : "bell"}
            size={16}
            color={
              notif().failed || notif().type === "quick_create_failed"
                ? themeColor("error-fg", tokens().destructive)
                : themeColor("text-secondary", tokens().textSecondary)
            }
          />
          <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary), flex: 1 }}>
            {notif().title}
          </Text>
        </View>
        <If when={Boolean(notif().failure_text || notif().summary)}>
          <Text style={{ fontSize: FONT["13"], lineHeight: 20, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {notif().failure_text || notif().summary}
          </Text>
        </If>
        {originalPrompt}
        {actions}
      </View>
    </View>
  );
}
