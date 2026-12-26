/**
 * [INPUT]:  One file of a skill before and after a change.
 * [OUTPUT]: Its lines, with those that came and those that went.
 * [POS]:    `src/features/team/`, in the history of a skill of the space and for a skill learned in Solo.
 */
import { Text, View, type JSX } from "nsh";
import { tr } from "../../i18n";
import { resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { computeSkillLineDiff } from "../../state/models/skillTreeModel";

export interface SkillFileVersions {
  path: string;
  kind: "added" | "removed" | "changed";
  before: string;
  after: string;
}

export function SkillFileDiff(props: { file: SkillFileVersions }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const label = () =>
    tr(
      props.file.kind === "added" ? "team.skills.detail.historyKindAdded" : props.file.kind === "removed" ? "team.skills.detail.historyKindRemoved" : "team.skills.detail.historyKindChanged",
    );
  return (
    <View style={{ borderRadius: RADIUS.lg, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault), overflow: "hidden" }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: SPACE["3"],
          paddingVertical: SPACE["1.5"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
        }}
      >
        <Text style={{ flex: 1, minWidth: 0, fontFamily: resolvedCodeFontFamily(), fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>{props.file.path}</Text>
        <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>{label()}</Text>
      </View>
      <View style={{ padding: SPACE["2"], gap: 1 }}>
        {computeSkillLineDiff(props.file.before, props.file.after).map((line) => (
          <View
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: 1,
              borderRadius: 3,
              backgroundColor:
                line.kind === "add" ? themeColor("diff-add-bg", "rgba(34,197,94,0.14)") : line.kind === "del" ? themeColor("diff-del-bg", "rgba(239,68,68,0.14)") : "transparent",
            }}
          >
            <Text
              style={{
                fontFamily: resolvedCodeFontFamily(),
                fontSize: FONT["11"],
                color:
                  line.kind === "add" ? themeColor("diff-add-fg", "#16a34a") : line.kind === "del" ? themeColor("diff-del-fg", tokens().destructive) : themeColor("text-secondary", tokens().textSecondary),
              }}
            >
              {`${line.kind === "add" ? "+ " : line.kind === "del" ? "- " : "  "}${line.text}`}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
