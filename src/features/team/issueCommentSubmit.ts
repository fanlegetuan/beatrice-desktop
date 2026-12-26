/**
 * [INPUT]:  Composer submission context (`CommentSubmitContext`), active runs, and draft attachment updates.
 * [OUTPUT]: Shared draft attachment store (`attachmentsByDraft`, `commentBoxFocused`, `hasCommentAttachments`,
 *           `updateDraftAttachments`), pure helpers (`buildCommentComposerTestId`, `findActiveRunningRun`),
 *           and idempotent comment submission/edit actions (`saveEditedComment`, `submitNewComment`).
 * [POS]:    `src/features/team/`, submission & draft-attachment module for `IssueCommentComposer.tsx`.
 */
import { signal, type Signal } from "nsh";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials } from "../../state/app/coreShellSignals";
import { refreshCurrentCredentials, registerAccountResetHook } from "../../state/app/coreSignals";
import { loadIssueDetail, postTeamComment } from "../../state/app/teamIssueShellActions";
import { mutateCommentP2Action } from "../../state/teamP2Store";
import { cancelIssueRunAction } from "../../state/teamStore";
import type { CommentTriggerPreviewResult } from "../../transport/teamClient";
import type {
  TeamCommentEntry,
  TeamCommentTriggerOutcome,
  TeamIssueDetail,
  TeamIssueRunItem,
} from "../../transport/types";
import { reportSilentError } from "../../utils/diagnostics";
import { messageOf } from "../../utils/errors";
import { composeAnnotatedReply, hasReplyIntent, type CommentAnnotation } from "./commentAnnotations";
import type { RichCommentEditor, SourceCommentEditor } from "./commentEditors";
import {
  clearCommentRequestId,
  getCommentAnnotations,
  getOrCreateCommentSubmission,
  resolveCommentSteering,
  setCommentAnnotations,
  setCommentDraft,
  type SteerActionMode,
} from "./issueDetailModel";
import type { createMentionPicker } from "./mentionPicker";
import type { UploadedTeamAttachment } from "./teamAttachmentUpload";

/** Uploaded files by draft: they never move to another comment, and are there again when the issue is opened again. */
export type DraftFile = UploadedTeamAttachment & { /** In the text. */ embedded?: true };

export const attachmentsByDraft = signal<Record<string, DraftFile[]>>({});
registerAccountResetHook(() => attachmentsByDraft.set({}));

/** Somebody writes in one of these boxes. */
export const commentBoxFocused = signal(false);

export const hasCommentAttachments = (draftKey: string): boolean =>
  attachmentsByDraft()[draftKey]?.some((file) => !file.embedded) ?? false;

export function updateDraftAttachments(
  draftKey: string,
  update: (files: DraftFile[]) => DraftFile[],
): void {
  attachmentsByDraft.set({
    ...attachmentsByDraft(),
    [draftKey]: update(attachmentsByDraft()[draftKey] ?? []),
  });
}

/** Build a stable per-composer testID suffix distinguishing top-level, reply, and edit instances. */
export function buildCommentComposerTestId(
  name: string,
  editingId?: string,
  parentId?: string,
): string {
  if (editingId) return `${name}-edit-${editingId}`;
  if (parentId) return `${name}-${parentId}`;
  return name;
}

/**
 * Upstream `CommentComposer.tsx`: match active `running`/`dispatched` runs by `employee_id`
 * (exact-name fallback only if id is absent), excluding suppressed employees.
 */
export function findActiveRunningRun(
  runs: readonly TeamIssueRunItem[],
  preview: CommentTriggerPreviewResult | null,
  suppressedEmpIds: readonly string[],
): TeamIssueRunItem | null {
  const active = runs.filter((r) => r.status === "running" || r.status === "dispatched");
  if (active.length === 0 || !preview || preview.employees.length === 0) return null;
  const activeEmps = preview.employees.filter((e) => !suppressedEmpIds.includes(e.id));
  for (const emp of activeEmps) {
    const byId = active.find((r) => r.employee_id && r.employee_id === emp.id);
    if (byId) return byId;
    const byExactName = active.find(
      (r) => !r.employee_id && r.employee_name.trim().toLowerCase() === emp.name.trim().toLowerCase(),
    );
    if (byExactName) return byExactName;
  }
  return null;
}

export interface CommentSubmitContext {
  issue: () => TeamIssueDetail;
  parentId?: string;
  commentEditor: RichCommentEditor | SourceCommentEditor;
  mentions: ReturnType<typeof createMentionPicker>;
  currentDraftKey: () => string;
  pendingAttachments: () => DraftFile[];
  inlineIds: (text: string) => string[];
  uploading: () => boolean;
  annotations: () => CommentAnnotation[];
  activeRunningRun: () => TeamIssueRunItem | null;
  steering: () => ReturnType<typeof resolveCommentSteering>;
  suppressedEmpIds: Signal<string[]>;
  steerOverride: Signal<SteerActionMode | null>;
  submitting: Signal<boolean>;
  postError: Signal<string | null>;
  lastTriggerOutcomes: Signal<TeamCommentTriggerOutcome[]>;
  liveDraft: Signal<string>;
  draftRestored: Signal<boolean>;
  preview: Signal<CommentTriggerPreviewResult | null>;
  clearTimers: () => void;
  close: () => void;
  getOriginal: () => string | null;
}

/** Save edits to an existing team comment with optimistic revision checks. */
export async function saveEditedComment(
  ctx: CommentSubmitContext,
  comment: TeamCommentEntry,
): Promise<void> {
  const text = ctx.commentEditor.getMarkdown().trim() || ctx.commentEditor.getText().trim();
  const files = ctx.pendingAttachments().map((file) => file.id);
  if (!text) return;
  if (ctx.uploading()) return ctx.postError.set(tr("team.comment.uploadBlocked"));
  if (text === ctx.getOriginal() && files.length === 0) return ctx.close();
  ctx.postError.set(null);
  ctx.submitting.set(true);
  try {
    await mutateCommentP2Action(
      connectionMode(),
      credentials(),
      {
        kind: "edit",
        commentId: comment.id,
        content: text,
        expectedRevision: comment.revision ?? 1,
        attachmentIds: files,
        inlineAttachmentIds: ctx.inlineIds(text),
        suppressEmployeeIds: [...ctx.suppressedEmpIds()],
      },
      refreshCurrentCredentials,
    );
    ctx.close();
    await loadIssueDetail(ctx.issue().id);
  } catch (err) {
    ctx.postError.set(messageOf(err));
  } finally {
    ctx.submitting.set(false);
  }
}

/** Post a new comment or thread reply with idempotent `request_id`, steer/restart handling, and draft cleanup. */
export async function submitNewComment(ctx: CommentSubmitContext): Promise<void> {
  const editorMarkdown = () => ctx.commentEditor.getMarkdown().trim() || ctx.commentEditor.getText().trim();
  const md = editorMarkdown();
  const attachmentIds = ctx.pendingAttachments().map((a) => a.id);
  const sentAnnotations = ctx.annotations();
  if (!hasReplyIntent(md, sentAnnotations)) {
    // The Control Plane rejects a comment without text (`comments.py:_content`).
    if (attachmentIds.length > 0) ctx.postError.set(tr("team.comment.textRequired"));
    return;
  }
  if (ctx.uploading()) {
    ctx.postError.set(tr("team.comment.uploadBlocked"));
    return;
  }
  const targetIssueId = ctx.issue().id;
  const inlineSent = ctx.inlineIds(md);
  ctx.postError.set(null);
  ctx.submitting.set(true);
  try {
    const running = ctx.activeRunningRun();
    const { action } = ctx.steering();
    const parentId = ctx.parentId ?? null;
    const suppressed = [...ctx.suppressedEmpIds()];
    const steerRunIds = running && action === "steer" ? [running.id] : [];
    const draftKey = ctx.currentDraftKey();
    // Routing is left out: runs change between attempts, and a retry must keep its request_id.
    const signature = JSON.stringify([
      md,
      attachmentIds,
      parentId,
      ...(sentAnnotations.length > 0 ? [sentAnnotations] : []),
    ]);
    const { requestId, routing, isRetry } = await getOrCreateCommentSubmission(draftKey, signature, md, {
      suppress_employee_ids: suppressed,
      steer_run_ids: steerRunIds,
    });
    if (ctx.issue().id !== targetIssueId) return;

    if (running && action === "restart" && !isRetry) {
      try {
        await cancelIssueRunAction({
          mode: connectionMode(),
          creds: credentials(),
          issueId: targetIssueId,
          runId: running.id,
          refreshToken: refreshCurrentCredentials,
        });
      } catch (err) {
        reportSilentError("team.comment.restartRun", err);
        await clearCommentRequestId(draftKey);
        if (ctx.issue().id === targetIssueId) ctx.postError.set(tr("team.comment.restartFailed"));
        return;
      }
      if (ctx.issue().id !== targetIssueId) return;
    }

    let capturedError: unknown = null;
    let capturedOutcomes: TeamCommentTriggerOutcome[] = [];
    const ok = await postTeamComment(composeAnnotatedReply(md, sentAnnotations), {
      issueId: targetIssueId,
      parent_id: parentId,
      attachment_ids: attachmentIds.length > 0 ? attachmentIds : undefined,
      inline_attachment_ids: inlineSent,
      ...routing,
      request_id: requestId,
      onOutcomes: (outcomes) => {
        capturedOutcomes = outcomes;
      },
      onError: (err) => {
        capturedError = err;
      },
    });
    if (!ok) {
      const status =
        capturedError && typeof capturedError === "object" && "status" in capturedError
          ? Number((capturedError as { status?: unknown }).status)
          : 0;
      if (status >= 400 && status < 500 && status !== 408) {
        await clearCommentRequestId(draftKey);
      }
      const msg = capturedError instanceof Error ? capturedError.message : tr("team.comment.postFailed");
      if (ctx.issue().id === targetIssueId) ctx.postError.set(msg);
      showToast({ title: msg, tone: "error" });
      return;
    }

    const sentIds = new Set([...attachmentIds, ...inlineSent]);
    updateDraftAttachments(draftKey, (files) => files.filter((f) => !sentIds.has(f.id)));
    if (sentAnnotations.length > 0) {
      // A remark added or reworded while sending was not part of this comment.
      const wasSent = (a: CommentAnnotation) => sentAnnotations.some((s) => s.id === a.id && s.note === a.note);
      await setCommentAnnotations(draftKey, getCommentAnnotations(draftKey).filter((a) => !wasSent(a)));
    }
    if (ctx.issue().id === targetIssueId) ctx.lastTriggerOutcomes.set(capturedOutcomes);
    const stillOpen = ctx.currentDraftKey() === draftKey;
    if (stillOpen && editorMarkdown() !== md) {
      // Text typed while the request was in flight is a new draft: keep it, drop only the sent request.
      await clearCommentRequestId(draftKey);
      await setCommentDraft(draftKey, editorMarkdown());
      return;
    }
    if (stillOpen) ctx.clearTimers();
    await clearCommentRequestId(draftKey);
    await setCommentDraft(draftKey, "");
    if (stillOpen && ctx.currentDraftKey() === draftKey) {
      ctx.commentEditor.setContent("");
      ctx.commentEditor.blur();
      ctx.liveDraft.set("");
      ctx.draftRestored.set(false);
      ctx.preview.set(null);
      ctx.suppressedEmpIds.set([]);
      ctx.steerOverride.set(null);
      ctx.mentions.close();
    }
  } catch (err) {
    const msg = messageOf(err);
    if (ctx.issue().id === targetIssueId) ctx.postError.set(msg);
    showToast({ title: msg, tone: "error" });
  } finally {
    ctx.submitting.set(false);
  }
}
