/**
 * [INPUT]:  `IssueCommentComposerProps` (issue getter, optional parentId/editing comment/focusNonce/typed/picking).
 * [OUTPUT]: `IssueCommentComposer` shell rendering draft banner, annotations, formatting toolbar, slash & mention
 *           menus, rich editor, trigger preview & steer controls, and attachment/action bar; re-exports
 *           `commentBoxFocused` and `hasCommentAttachments`.
 * [POS]:    `src/features/team/`, aligned with upstream `CommentEditor.tsx` and `CommentComposer.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { SendButton } from "../../components/new-chat/SendButton";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { activeSpaceId, connectionMode } from "../../state/app/coreShellSignals";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import { AnnotationList } from "./CommentAnnotationViews";
import { isAnnotationSourceChanged } from "./commentAnnotations";
import { CommentEditorView } from "./commentEditors";
import { CommentSteerChoice, CommentTriggerPreview } from "./CommentTriggerPreview";
import { DialogButton } from "./DialogControls";
import {
  commentBoxFocused,
  createIssueCommentComposerController,
  hasCommentAttachments,
  type IssueCommentComposerProps,
} from "./issueCommentComposerController";
import {
  CommentFormatToolbar,
  CommentSlashMenu,
  CommentTriggerOutcomesBar,
} from "./IssueCommentComposerParts";
import { isCommentNote } from "./issueDetailModel";
import { subIssueMaker } from "./subIssueMaker";
import { TeamAttachmentChipTray } from "./teamAttachmentUpload";

export { commentBoxFocused, hasCommentAttachments };

export function IssueCommentComposer(props: IssueCommentComposerProps) {
  const tokens = () => activeTheme().tokens;
  const ctrl = createIssueCommentComposerController(props);

  const attachButton = (): JSX.Element => (
    <Button
      testID={ctrl.tid("team-comment-attach-btn")}
      accessibilityLabel={tr("team.create.attach")}
      tooltip={beatriceTooltip(tr("team.create.attach"))}
      onPress={() => void ctrl.handleAttachCommentFiles()}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
    >
      <Icon name="paperclip" size={ctrl.reply() ? 14 : 15} color={themeColor("text-secondary", tokens().textSecondary)} />
    </Button>
  );

  const sendButton = (): JSX.Element => (
    <If
      when={ctrl.steering().action === "restart"}
      else={
        <SendButton
          testID={ctrl.tid("team-comment-submit-btn")}
          ariaLabel={tr("teamIssues.comment.send")}
          disabled={ctrl.idle()}
          onPress={() => void ctrl.handlePostComment()}
        />
      }
    >
      <Button
        testID={ctrl.tid("team-comment-restart-send")}
        disabled={ctrl.idle()}
        onPress={() => void ctrl.handlePostComment()}
        style={{
          height: 28,
          paddingHorizontal: SPACE["3"],
          borderRadius: RADIUS.full,
          justifyContent: "center",
          backgroundColor: themeColor("destructive", tokens().destructive),
          opacity: ctrl.idle() ? 0.5 : 1,
        }}
      >
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: "#ffffff" }}>
          {tr("teamIssues.steer.restartSend")}
        </Text>
      </Button>
    </If>
  );

  return (
    <View
      testID={ctrl.tid("team-comment-composer")}
      {...ctrl.drop.listen}
      style={
        ctrl.reply()
          ? { position: "relative", flex: 1, minWidth: 0, gap: SPACE["1.5"] }
          : {
              position: "relative",
              paddingHorizontal: SPACE["3.5"],
              paddingVertical: SPACE["2.5"],
              borderRadius: RADIUS.xl,
              borderWidth: 1,
              borderColor: themeColor("chat-input-border", tokens().chatInputBorder),
              backgroundColor: withBackdropAlpha(themeColor("surface-elevated", tokens().surfaceElevated), wallpaperMode(), "f4"),
              gap: SPACE["1.5"],
            }
      }
    >
      <If when={!ctrl.reply() && !props.editing && ctrl.draftRestored()}>
        <View testID="team-comment-draft-banner" style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("team.comment.draftRestored")}
          </Text>
          <Button
            testID="team-comment-discard-draft"
            onPress={() => ctrl.discardRestoredDraft()}
            style={{
              paddingHorizontal: SPACE["1.5"],
              paddingVertical: SPACE.px,
              borderRadius: RADIUS.sm,
              backgroundColor: themeColor("surface-card-ivory", tokens().surfaceCard),
            }}
          >
            <Text style={{ fontSize: FONT["11"], color: themeColor("destructive", tokens().destructive) }}>
              {tr("team.comment.discardDraft")}
            </Text>
          </Button>
        </View>
      </If>

      {ctrl.drop.frame()}
      <AnnotationList
        draftKey={ctrl.currentDraftKey}
        disabled={ctrl.submitting()}
        isSourceChanged={(a) => isAnnotationSourceChanged(a, props.issue())}
        onRevealSource={props.onRevealAnnotation}
      />

      {/* Rich formatting toolbar — shown in non-compact mode or when actively composing */}
      <If when={!props.compact && !ctrl.reply()}>
        <CommentFormatToolbar editor={ctrl.commentEditor} />
      </If>

      <If when={ctrl.slashMenuOpen() && ctrl.slashCandidates().length > 0}>
        <CommentSlashMenu
          testID={ctrl.tid("team-comment-slash-menu")}
          candidates={ctrl.slashCandidates}
          selectedIndex={ctrl.slashAt}
          disabled={ctrl.renderingQuickAction}
          onApply={(cand) => void ctrl.applySlashCandidate(cand)}
        />
      </If>

      {ctrl.mentions.popup()}

      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <View
          style={
            ctrl.reply()
              ? { flex: 1, minWidth: 0 }
              : {
                  flex: 1,
                  minWidth: 0,
                  minHeight: props.compact ? 42 : 76,
                  paddingHorizontal: props.compact ? 2 : SPACE["2"],
                  paddingVertical: props.compact ? 2 : SPACE["1.5"],
                  borderRadius: props.compact ? 0 : RADIUS.lg,
                  borderWidth: props.compact ? 0 : 1,
                  borderColor: themeColor("border", tokens().borderSubtle),
                  backgroundColor: props.compact ? "transparent" : themeColor("surface", tokens().surfaceCard),
                }
          }
        >
          <CommentEditorView
            testID={ctrl.tid("team-comment-editor")}
            editor={ctrl.commentEditor}
            autoFocus={Boolean(props.focusNonce)}
            onFiles={ctrl.takeCommentFiles}
            tools={{ subIssue: subIssueMaker(props.issue) }}
            placeholder={tr(ctrl.reply() ? "teamIssues.comment.replyPlaceholder" : "team.detail.commentPlaceholder")}
            onFocus={() => ctrl.handleFocus()}
            onBlur={() => ctrl.handleBlur()}
            onComposing={(on) => ctrl.handleComposing(on)}
            style={ctrl.reply() ? { minHeight: 24, maxHeight: 320 } : { minHeight: props.compact ? 38 : 64 }}
          />
        </View>
        <If when={ctrl.oneLine()}>
          {attachButton()}
          {sendButton()}
        </If>
      </View>

      <If when={isCommentNote(ctrl.liveDraft())}>
        <Text testID={ctrl.tid("team-comment-note-hint")} style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {tr("team.comment.noteHint")}
        </Text>
      </If>

      <If when={isCommentNote(ctrl.liveDraft()) ? null : ctrl.preview()}>
        {(shown) => (
          <CommentTriggerPreview
            spaceId={props.issue().space_id || activeSpaceId()}
            preview={shown()}
            suppressed={ctrl.suppressedEmpIds()}
            onToggle={(id) => ctrl.toggleSuppressedEmployee(id)}
          />
        )}
      </If>

      <If when={ctrl.running()}>
        {(run) => (
          <CommentSteerChoice
            name={run().employee_name}
            steering={ctrl.steering()}
            onChoose={(mode) => ctrl.steerOverride.set(mode)}
          />
        )}
      </If>

      <If when={Boolean(ctrl.postError())}>
        <Text testID={ctrl.tid("team-comment-post-error")} style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
          {ctrl.postError() ?? ""}
        </Text>
      </If>

      <If when={ctrl.lastTriggerOutcomes().length > 0}>
        <CommentTriggerOutcomesBar
          testID={ctrl.tid("team-comment-trigger-outcomes")}
          spaceId={() => props.issue().space_id || activeSpaceId()}
          outcomes={ctrl.lastTriggerOutcomes}
        />
      </If>

      <If when={!ctrl.oneLine()}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: SPACE["2"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], flex: 1, minWidth: 0, overflow: "hidden" }}>
            {attachButton()}
            <TeamAttachmentChipTray
              testIDPrefix={ctrl.tid("team-comment")}
              uploads={ctrl.uploads}
              items={ctrl.pendingAttachments}
              onRemove={(id) => ctrl.removeAttachment(id)}
            />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexShrink: 0 }}>
            <If when={connectionMode() === "demo" && !ctrl.reply() && !props.editing}>
              <Button
                testID="team-comment-seed-btn"
                onPress={() => ctrl.insertText("确认 Windows IME 与 RichEditor 验证通过")}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 28,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.comment.insertSample")}
                </Text>
              </Button>
            </If>
            <If when={props.editing} else={sendButton()}>
              <DialogButton testID={ctrl.tid("team-comment-cancel")} label={tr("teamIssues.action.cancel")} onPress={() => ctrl.close()} />
              <DialogButton testID={ctrl.tid("team-comment-save")} primary disabled={ctrl.idle()} label={tr("teamIssues.action.save")} onPress={() => void ctrl.handlePostComment()} />
            </If>
          </View>
        </View>
      </If>
    </View>
  );
}
