/**
 * [INPUT]:  Comment composer slash candidates, formatting toolbar callbacks, trigger outcomes, and demo trigger preview inputs.
 * [OUTPUT]: Cohesive leaf subcomponents & helpers (`SlashMenuCandidate`, `computeDemoCommentTriggerPreview`, `buildCommentSlashCandidates`, `CommentFormatToolbar`, `CommentSlashMenu`, `CommentTriggerOutcomesBar`) for `IssueCommentComposer.tsx`.
 * [POS]:    `src/features/team/` (deferred `TeamWorkspace` chunk).
 */
import { Scroll, Text, View } from "nsh";
import { Button, toggleList, toggleMark, toggleWrap } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { spaceQuickActions } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceSkills } from "../../state/teamStore";
import { resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { CommentTriggerPreviewResult } from "../../transport/teamClient";
import type { TeamCommentTriggerOutcome, TeamIssueDetail } from "../../transport/types";
import { isCommentNote } from "./issueDetailModel";
import type { RichCommentEditor, SourceCommentEditor } from "./commentEditors";
import { matchesText } from "../../utils/pinyin";

export type SlashMenuCandidate =
  | { kind: "quick_action"; id: string; label: string; description: string; fallbackPrompt: string }
  | { kind: "skill"; id: string; label: string; description: string }
  | { kind: "note"; id: "note"; label: "/note"; description: string };

export function computeDemoCommentTriggerPreview(
  text: string,
  issue: TeamIssueDetail,
): CommentTriggerPreviewResult {
  if (!text.trim() || isCommentNote(text)) return { employees: [], blocked: [] };
  const found: CommentTriggerPreviewResult["employees"] = [];
  const seen = new Set<string>();
  const low = text.toLowerCase();
  for (const emp of spaceEmployees()) {
    if (emp.status === "archived") continue;
    const mentioned =
      low.includes(`@${emp.name.toLowerCase()}`) ||
      low.includes(`@${emp.display_name.toLowerCase()}`) ||
      low.includes(`mention://employee/${emp.id.toLowerCase()}`);
    if (mentioned && !seen.has(emp.id)) {
      seen.add(emp.id);
      found.push({ id: emp.id, name: emp.display_name || emp.name, source: "mention", reason: "@mention" });
    }
  }
  if (found.length === 0 && issue.assignee_type === "employee" && issue.assignee_id && !seen.has(issue.assignee_id)) {
    const assigned = spaceEmployees().find((e) => e.id === issue.assignee_id);
    if (assigned && assigned.status !== "archived") {
      found.push({
        id: assigned.id,
        name: assigned.display_name || assigned.name,
        source: "assignee",
        reason: "assignee",
      });
    }
  }
  return { employees: found, blocked: [] };
}

export function buildCommentSlashCandidates(query: string): SlashMenuCandidate[] {
  const q = query.trim().toLowerCase();
  const out: SlashMenuCandidate[] = [];
  for (const qa of spaceQuickActions()) {
    if ((qa as { status?: string }).status === "archived") continue;
    if (!q || matchesText(qa.name, q) || (qa.description ?? "").toLowerCase().includes(q)) {
      out.push({
        kind: "quick_action",
        id: qa.id,
        label: qa.name,
        description: qa.description || tr("team.comment.slashQuickAction"),
        fallbackPrompt: qa.prompt || qa.name,
      });
    }
  }
  for (const sk of spaceSkills()) {
    if (!q || matchesText(sk.name, q) || (sk.description ?? "").toLowerCase().includes(q)) {
      out.push({
        kind: "skill",
        id: sk.id,
        label: sk.name,
        description: sk.description || tr("team.comment.slashSkill"),
      });
    }
  }
  if (!q || "note".includes(q)) {
    out.push({
      kind: "note",
      id: "note",
      label: "/note",
      description: tr("team.comment.slashNoteDesc"),
    });
  }
  return out.slice(0, 20);
}

export function CommentFormatToolbar(props: { editor: RichCommentEditor | SourceCommentEditor }) {
  const tokens = () => activeTheme().tokens;
  const fmtBtnStyle = () => ({
    height: 22,
    paddingHorizontal: SPACE["1.5"],
    borderRadius: RADIUS.sm,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: "transparent",
  });
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: SPACE["1.5"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"], alignItems: "center" }}>
        <Button testID="team-rich-bold" onPress={() => props.editor.rich?.run(toggleMark("bold"))} style={fmtBtnStyle()}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>B</Text>
        </Button>
        <Button testID="team-rich-italic" onPress={() => props.editor.rich?.run(toggleMark("italic"))} style={fmtBtnStyle()}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>I</Text>
        </Button>
        <Button testID="team-rich-strike" tooltip={beatriceTooltip(tr("team.comment.strike"))} onPress={() => props.editor.rich?.run(toggleMark("strike"))} style={fmtBtnStyle()}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>S</Text>
        </Button>
        <Button testID="team-rich-code" onPress={() => props.editor.rich?.run(toggleMark("code"))} style={fmtBtnStyle()}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>{"</>"}</Text>
        </Button>
        <Button testID="team-rich-list" onPress={() => props.editor.rich?.run(toggleList("bulletList", "listItem"))} style={fmtBtnStyle()}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>List</Text>
        </Button>
        <Button testID="team-rich-ol" tooltip={beatriceTooltip(tr("team.comment.orderedList"))} onPress={() => props.editor.rich?.run(toggleList("orderedList", "listItem"))} style={fmtBtnStyle()}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>1.</Text>
        </Button>
        <Button testID="team-rich-quote" tooltip={beatriceTooltip(tr("team.comment.quote"))} onPress={() => props.editor.rich?.run(toggleWrap("blockquote"))} style={fmtBtnStyle()}>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>“</Text>
        </Button>
      </View>
    </View>
  );
}

export function CommentSlashMenu(props: {
  testID: string;
  candidates: () => SlashMenuCandidate[];
  selectedIndex: () => number;
  disabled: () => boolean;
  onApply: (cand: SlashMenuCandidate) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID={props.testID}
      style={{
        padding: SPACE["1.5"],
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
        gap: 2,
      }}
    >
      <Text style={{ paddingHorizontal: SPACE["2"], paddingVertical: 2, fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
        {tr("team.comment.slashMenuTitle")}
      </Text>
      <Scroll style={{ maxHeight: 160 }} contentStyle={{ gap: 2 }}>
        <Each of={props.candidates()} key={(c) => `${c.kind}:${c.id}`}>
          {(cand, index) => (
            <Button
              testID={`team-comment-slash-item-${cand().kind}-${cand().id}`}
              disabled={props.disabled()}
              onPress={() => props.onApply(cand())}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                backgroundColor: index() === props.selectedIndex() ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
                paddingHorizontal: SPACE["2"],
                paddingVertical: SPACE["1.5"],
                borderRadius: RADIUS.md,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: SPACE["2"],
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                <Icon
                  name={cand().kind === "quick_action" ? "zap" : cand().kind === "skill" ? "sparkles" : "file-text"}
                  size={12}
                  color={themeColor("text-secondary", tokens().textSecondary)}
                />
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {cand().label}
                </Text>
              </View>
              <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary), numberOfLines: 1 }}>
                {cand().description}
              </Text>
            </Button>
          )}
        </Each>
      </Scroll>
    </View>
  );
}

export function CommentTriggerOutcomesBar(props: {
  testID: string;
  spaceId: () => string;
  outcomes: () => TeamCommentTriggerOutcome[];
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID={props.testID}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: SPACE["1.5"],
        paddingHorizontal: SPACE["2"],
        paddingVertical: SPACE["1"],
        borderRadius: RADIUS.md,
        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
      }}
    >
      <Each of={props.outcomes()} key={(o) => `${o.target_type}:${o.target_id}`}>
        {(item) => {
          const blocked = () => item().status === "blocked";
          const label = () => {
            const o = item();
            const name = resolveActorName(
              props.spaceId(),
              o.target_type === "squad" ? "squad" : "employee",
              o.target_id,
              o.target_name,
            );
            const reason =
              blocked() && o.reason_code
                ? ` · ${tr(`team.comment.outcomeReason.${o.reason_code}`, o.reason_code)}`
                : "";
            return `${name} · ${tr(`team.comment.outcomeStatus.${o.status}`)}${reason}`;
          };
          return (
            <Text
              testID={`team-comment-outcome-${item().status}`}
              style={{
                fontSize: FONT["11"],
                color: blocked() ? themeColor("error-fg", tokens().destructive) : themeColor("text-secondary", tokens().textSecondary),
              }}
            >
              {label()}
            </Text>
          );
        }}
      </Each>
    </View>
  );
}
