/**
 * [INPUT]:  A source preview (create dialog) or an issue's `source_context` (issue detail).
 * [OUTPUT]: `SourceContextPreviewCard` — the context a new sub-issue will carry, expandable;
 *           `SourceContextBadge` — "sub-issue of X" with the state of the source and the snapshot viewer.
 * [POS]:    Views for issues created from a comment (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { openIssue } from "../../state/appStore";
import { setPendingIssueLanding } from "../../state/teamP2Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SourceContextPreview, TeamIssueSourceContext, TeamIssueSummary } from "../../transport/types";
import { DialogTitle } from "./DialogControls";
import { preserveCommentLineBreaks } from "./issueActivityFormat";
import { formatTeamTimestamp } from "./orgPagesModel";
import {
  describeSourceFailure,
  sourceAuthorLabel,
  sourceChangeLines,
  sourceCommentRows,
  sourceStateLabel,
  type SourceCommentChange,
} from "./sourceContextModel";
import { TeamDialogShell } from "./TeamDialogShell";
import { TeamMarkdown } from "./TeamMarkdown";
import { TeamMessageAttachmentChips } from "./teamAttachmentUpload";

const CHANGE_BACKGROUND: Record<SourceCommentChange, "diff-add-bg" | "warning-bg-soft" | "error-bg"> = {
  added: "diff-add-bg",
  changed: "warning-bg-soft",
  deleted: "error-bg",
};

/** The source issue and the captured thread; with `context`, also what changed since. */
function SourceContextContent(props: {
  snapshot: Omit<SourceContextPreview, "capture_token">;
  context?: TeamIssueSourceContext;
}) {
  const tokens = () => activeTheme().tokens;
  const source = () => props.snapshot.source_issue;
  const renamed = () => {
    const current = props.context?.current_source?.identifier;
    return current && current !== source().identifier
      ? ` · ${trVars("team.sourceContext.identifierNow", { identifier: current })}`
      : "";
  };
  return (
    <View style={{ gap: SPACE["4"] }}>
      <View style={{ gap: SPACE["2"] }}>
        <DialogTitle text={`${source().identifier} · ${source().title}${renamed()}`} />
        <If when={Boolean(source().description)}>
          <TeamMarkdown content={source().description ?? ""} />
        </If>
        <TeamMessageAttachmentChips testIDPrefix="team-source-issue" attachments={() => source().attachments} />
      </View>
      <Each of={sourceCommentRows(props.snapshot, props.context?.change_details)} key={(row) => row.comment.id}>
        {(row) => (
          <View
            testID={`team-source-comment-${row().comment.id}`}
            style={{
              gap: SPACE["1"],
              paddingHorizontal: SPACE["3"],
              paddingVertical: SPACE["1.5"],
              borderLeftWidth: 2,
              borderColor: themeColor("border-default", tokens().borderDefault),
              borderRadius: row().change ? RADIUS.md : 0,
              backgroundColor: row().change
                ? themeColor(CHANGE_BACKGROUND[row().change!], tokens().surfaceCard)
                : "transparent",
            }}
          >
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {sourceAuthorLabel(row(), props.context)}
              </Text>
              <If when={row().isAnchor}>
                <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.sourceContext.sourceComment")}
                </Text>
              </If>
              <If when={Boolean(row().change)}>
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr(`team.sourceContext.commentChange.${row().change ?? "changed"}`)}
                </Text>
              </If>
            </View>
            <If
              when={!row().comment.deleted}
              else={
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.guest.commentDeleted")}
                </Text>
              }
            >
              <TeamMarkdown content={preserveCommentLineBreaks(row().comment.content)} />
            </If>
            <TeamMessageAttachmentChips
              testIDPrefix={`team-source-comment-${row().comment.id}`}
              attachments={() => row().comment.attachments}
            />
          </View>
        )}
      </Each>
    </View>
  );
}

export interface SourcePreviewState {
  preview: SourceContextPreview | null;
  loading: boolean;
  error: unknown;
}

export function SourceContextPreviewCard(props: { state: SourcePreviewState; onRetry: () => void }) {
  const tokens = () => activeTheme().tokens;
  const expanded = signal(false);
  const failure = () => describeSourceFailure(props.state.error);
  const summary = () => {
    const preview = props.state.preview;
    if (!preview) return "";
    const author = preview.comment_thread.find((c) => c.id === preview.anchor_comment_id)?.author.name;
    const text = trVars("team.sourceContext.previewSummary", {
      identifier: preview.source_issue.identifier,
      count: preview.comment_thread.length,
    });
    return author ? `${text} · ${author}` : text;
  };
  const line = (color: string) => ({ flex: 1, minWidth: 0, fontSize: FONT.xs, color });
  return (
    <View
      testID="team-create-source-preview"
      style={{
        marginHorizontal: SPACE["6"],
        marginBottom: SPACE["2"],
        borderRadius: RADIUS.md,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        flexShrink: 0,
      }}
    >
      <If
        when={props.state.preview}
        else={
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}>
            <Text
              testID="team-create-source-state"
              style={line(
                props.state.loading
                  ? themeColor("text-secondary", tokens().textSecondary)
                  : themeColor("error-fg", tokens().destructive),
              )}
            >
              {props.state.loading ? tr("team.sourceContext.previewLoading") : failure().message}
            </Text>
            <If when={!props.state.loading && failure().retry}>
              <Button testID="team-create-source-refresh" onPress={props.onRetry} style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: 2 }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.sourceContext.refresh")}
                </Text>
              </Button>
            </If>
          </View>
        }
      >
        {(preview) => (
          <View>
            <Button
              testID="team-create-source-toggle"
              accessibilityState={{ expanded: expanded() }}
              onPress={() => expanded.set(!expanded())}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}
            >
              <Icon name={expanded() ? "chevron-down" : "chevron-right"} size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ ...line(themeColor("text-primary", tokens().textPrimary)), numberOfLines: 1, textOverflow: "ellipsis" }}>
                {summary()}
              </Text>
            </Button>
            <If when={expanded()}>
              <Scroll style={{ maxHeight: 220 }} contentStyle={{ paddingHorizontal: SPACE["3"], paddingBottom: SPACE["3"] }}>
                <SourceContextContent snapshot={preview()} />
              </Scroll>
            </If>
          </View>
        )}
      </If>
    </View>
  );
}

export function SourceContextBadge(props: { context: () => TeamIssueSourceContext; parent: () => TeamIssueSummary | null }) {
  const tokens = () => activeTheme().tokens;
  const viewing = signal(false);
  const origin = () => {
    const parent = props.parent();
    const source = props.context().snapshot.source_issue;
    return parent ? `${parent.identifier} ${parent.title}` : `${source.identifier} ${source.title}`;
  };
  const deleted = () => props.context().source_issue_state === "deleted";
  const stateLabel = () => sourceStateLabel(props.context());
  const current = () => {
    const context = props.context();
    return context.anchor_comment_state === "available" && context.can_open_current_source ? context.current_source : null;
  };
  return (
    <View>
      <View
        testID="team-issue-source-context"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: SPACE["2"],
          paddingHorizontal: SPACE["2.5"],
          paddingVertical: SPACE["1.5"],
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
        }}
      >
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {tr(props.parent() ? "team.sourceContext.subIssueOf" : "team.sourceContext.createdFrom")}
        </Text>
        <Button
          testID="team-issue-source-open-parent"
          disabled={!props.parent()}
          onPress={() => {
            const parent = props.parent();
            if (parent) void openIssue(parent.id);
          }}
          style={{ flex: 1, minWidth: 80, alignItems: "flex-start" }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
            {origin()}
          </Text>
        </Button>
        <If when={Boolean(stateLabel())}>
          <Text
            testID="team-issue-source-state"
            style={{
              fontSize: FONT.xs,
              fontWeight: WEIGHT.medium,
              color: deleted() ? themeColor("error-fg", tokens().destructive) : themeColor("warning-fg", tokens().warning),
            }}
          >
            {stateLabel()}
          </Text>
        </If>
        <Button
          testID="team-issue-source-view"
          onPress={() => viewing.set(true)}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: SPACE["1.5"], paddingVertical: 2, borderRadius: RADIUS.md }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.sourceContext.contextSnapshot")}
          </Text>
          <Icon name="chevron-right" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
        </Button>
      </View>
      <If when={viewing()}>
        <TeamDialogShell
          testID="team-source-context-viewer"
          escapeId="team-source-context-viewer"
          onClose={() => viewing.set(false)}
          cardStyle={() => ({ width: 860, maxWidth: "96%", height: "82%", padding: SPACE["5"], gap: SPACE["3"] })}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <DialogTitle text={tr("team.sourceContext.viewerTitle")} />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {`${tr("team.sourceContext.agentReceived")} · ${formatTeamTimestamp(props.context().captured_at)}`}
              </Text>
            </View>
            <If when={current()}>
              {(target) => (
                <Button
                  testID="team-source-context-open-current"
                  onPress={() => {
                    viewing.set(false);
                    setPendingIssueLanding(target().issue_id, { kind: "comment", id: target().anchor_comment_id });
                    void openIssue(target().issue_id);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.sourceContext.openCurrent")}
                  </Text>
                </Button>
              )}
            </If>
            <Button testID="team-source-context-close" accessibilityLabel={tr("common.close")} onPress={() => viewing.set(false)} style={{ padding: SPACE["1.5"] }}>
              <Icon name="x" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          </View>
          <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: SPACE["4"], paddingBottom: SPACE["4"] }}>
            <If when={sourceChangeLines(props.context()).length > 0}>
              <View
                testID="team-source-context-changes"
                style={{ gap: SPACE["1"], padding: SPACE["3"], borderRadius: RADIUS.md, backgroundColor: themeColor("warning-bg-soft", tokens().surfaceCard) }}
              >
                <Each of={sourceChangeLines(props.context())} key={(text) => text}>
                  {(text) => (
                    <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-primary", tokens().textPrimary) }}>{text()}</Text>
                  )}
                </Each>
              </View>
            </If>
            <SourceContextContent snapshot={props.context().snapshot} context={props.context()} />
          </Scroll>
        </TeamDialogShell>
      </If>
    </View>
  );
}
