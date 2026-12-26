/**
 * [INPUT]:  `SkillDetailController` from `./skillDetailController`, `skillDetailLoading`.
 * [OUTPUT]: `SkillDetailEditorPane` (40px file header bar + preview/raw body) and
 *           `SkillDetailUnsavedDialog` (3-choice Save/Discard/Keep modal).
 * [POS]:    Center viewer/editor & unsaved prompt for Team Skill Detail (`src/features/team/SkillDetailEditorPane.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { MarkdownRenderer } from "../../components/chat/MarkdownRenderer";
import { tr, trVars } from "../../i18n";
import { skillDetailLoading } from "../../state/teamWaveCStore";
import { codeFontSize, resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { TeamDialogShell } from "./TeamDialogShell";
import type { SkillDetailController } from "./skillDetailController";
import { SKILL_MAIN_FILE } from "./skillTreeModel";

export function SkillDetailEditorPane(props: { ctrl: SkillDetailController }) {
  const tokens = () => activeTheme().tokens;

  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      {/* 40px File Header Bar (`SKILL.md` | Save | `预览 | 原文`) */}
      <View
        style={{
          height: 40,
          paddingHorizontal: SPACE["5"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["3"],
          flexShrink: 0,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1, minWidth: 0 }}>
          <Text
            testID="team-skill-active-file-path"
            style={{
              fontFamily: resolvedCodeFontFamily(),
              fontSize: FONT.xs,
              color: themeColor("text-secondary", tokens().textSecondary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.ctrl.activePath()}
          </Text>
          <If when={props.ctrl.isDirty()}>
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("warning-fg", tokens().warning),
              }}
            />
          </If>
          <If when={skillDetailLoading()}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("common.loading")}
            </Text>
          </If>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexShrink: 0 }}>
          <If when={props.ctrl.canManage() && props.ctrl.isDirty()}>
            <Button
              testID="team-skill-detail-save-btn"
              disabled={props.ctrl.busy()}
              onPress={() => void props.ctrl.handleSaveActiveFile()}
              style={{
                height: 26,
                paddingHorizontal: SPACE["3"],
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: FONT.xs,
                  fontWeight: WEIGHT.semibold,
                  color: themeColor("accent-pure-cta-fg", tokens().accentFg),
                }}
              >
                {tr("team.skills.detail.saveChanges")}
              </Text>
            </Button>
          </If>
          <If when={props.ctrl.canManage() && props.ctrl.activePath() !== SKILL_MAIN_FILE}>
            <Button
              testID="team-skill-active-file-delete-btn"
              accessibilityLabel={tr("common.delete")}
              disabled={props.ctrl.busy()}
              onPress={() => {
                const fileObj = props.ctrl.detail().files.find((f) => f.path === props.ctrl.activePath());
                if (fileObj) void props.ctrl.handleDeleteFile(fileObj);
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ width: 26, height: 26, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="trash-2" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          </If>
          <If when={!props.ctrl.isDirty() && props.ctrl.justSaved()}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.skills.detail.saved")}
            </Text>
          </If>

          <If when={props.ctrl.showPreviewToggle()}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                padding: 2,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
              }}
            >
              <Button
                testID="team-skill-mode-preview"
                onPress={() => props.ctrl.viewMode.set("preview")}
                style={{
                  height: 24,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  backgroundColor:
                    props.ctrl.effectiveMode() === "preview"
                      ? themeColor("surface-elevated", tokens().surfaceElevated)
                      : "transparent",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: props.ctrl.effectiveMode() === "preview" ? WEIGHT.medium : WEIGHT.normal,
                    color:
                      props.ctrl.effectiveMode() === "preview"
                        ? themeColor("text-primary", tokens().textPrimary)
                        : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {tr("team.skills.detail.preview")}
                </Text>
              </Button>
              <Button
                testID="team-skill-mode-raw"
                onPress={() => props.ctrl.viewMode.set("raw")}
                style={{
                  height: 24,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  backgroundColor:
                    props.ctrl.effectiveMode() === "raw"
                      ? themeColor("surface-elevated", tokens().surfaceElevated)
                      : "transparent",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: props.ctrl.effectiveMode() === "raw" ? WEIGHT.medium : WEIGHT.normal,
                    color:
                      props.ctrl.effectiveMode() === "raw"
                        ? themeColor("text-primary", tokens().textPrimary)
                        : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {tr("team.skills.detail.raw")}
                </Text>
              </Button>
            </View>
          </If>
        </View>
      </View>

      {/* Viewer / Editor Body */}
      <If
        when={props.ctrl.effectiveMode() === "preview"}
        else={
          <View
            testID="team-skill-raw-editor"
            style={{
              flex: 1,
              minHeight: 0,
              paddingHorizontal: SPACE["5"],
              paddingVertical: SPACE["4"],
            }}
          >
            <Input
              autoCorrect={false}
              testID="team-skill-edit-content"
              multiline
              disabled={!props.ctrl.canManage()}
              value={props.ctrl.draftContent()}
              placeholder={tr("team.org.skills.bodyPlaceholder")}
              onChange={({ value }) => {
                props.ctrl.changeDraft(value);
                props.ctrl.justSaved.set(false);
              }}
              onKeyDown={(e) => {
                if ((e.modifiers?.platform || e.modifiers?.control) && e.key.toLowerCase() === "s") {
                  void props.ctrl.handleSaveActiveFile();
                }
              }}
              style={{
                flex: 1,
                minHeight: 320,
                padding: SPACE["3"],
                borderRadius: RADIUS.lg,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                fontFamily: resolvedCodeFontFamily(),
                fontSize: Math.max(10, codeFontSize() - 1),
                lineHeight: 21,
                color: themeColor("text-primary", tokens().textPrimary),
                placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                caretColor: tokens().accentBg,
              }}
            />
          </View>
        }
      >
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View
            testID="team-skill-preview-body"
            style={{
              paddingHorizontal: SPACE["8"],
              paddingVertical: SPACE["6"],
              maxWidth: 860,
              width: "100%",
            }}
          >
            <If
              when={Boolean(props.ctrl.previewMarkdown().trim())}
              else={
                <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.skills.detail.emptyPreview")}
                </Text>
              }
            >
              <MarkdownRenderer
                testID="team-skill-markdown-preview"
                content={props.ctrl.previewMarkdown()}
                selectable
                onLinkPress={props.ctrl.handleMarkdownLinkPress}
              />
            </If>
          </View>
        </Scroll>
      </If>
    </View>
  );
}

export function SkillDetailUnsavedDialog(props: { ctrl: SkillDetailController }) {
  const tokens = () => activeTheme().tokens;

  return (
    <If when={Boolean(props.ctrl.pendingUnsavedResolve())}>
      <TeamDialogShell
        testID="confirm-dialog"
        escapeId="team-skill-unsaved-dialog"
        onClose={() => props.ctrl.resolveUnsavedPrompt(false)}
        cardStyle={() => ({ width: 420, maxWidth: "92%", padding: SPACE["5"], gap: SPACE["3"] })}
      >
        <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
          {trVars("team.skills.detail.unsavedTitle", { path: props.ctrl.activePath() })}
        </Text>
        <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {tr("team.skills.detail.unsavedDesc")}
        </Text>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"], flexWrap: "wrap" }}>
          <Button
            testID="team-skill-unsaved-keep"
            onPress={() => props.ctrl.resolveUnsavedPrompt(false)}
            style={{
              height: 30,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.skills.detail.unsavedKeep")}
            </Text>
          </Button>
          <Button
            testID="team-skill-unsaved-discard"
            onPress={() => props.ctrl.resolveUnsavedPrompt(true)}
            style={{
              height: 30,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("error-border", tokens().destructive),
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
              {tr("team.skills.detail.unsavedDiscard")}
            </Text>
          </Button>
          <If when={props.ctrl.canManage()}>
            <Button
              testID="team-skill-unsaved-save"
              onPress={() => {
                void props.ctrl.handleSaveActiveFile().then(() => {
                  if (!props.ctrl.isDirty()) props.ctrl.resolveUnsavedPrompt(true);
                });
              }}
              style={{
                height: 30,
                paddingHorizontal: SPACE["3.5"],
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.skills.detail.unsavedSave")}
              </Text>
            </Button>
          </If>
        </View>
      </TeamDialogShell>
    </If>
  );
}
