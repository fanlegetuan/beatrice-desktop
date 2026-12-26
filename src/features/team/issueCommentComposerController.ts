/**
 * [INPUT]:  `IssueCommentComposerProps` (issue getter, optional parentId/editing comment/focusNonce/typed/picking).
 * [OUTPUT]: `createIssueCommentComposerController` managing draft lifecycle, trigger-preview debouncing,
 *           IME-safe keymaps, slash/mention/file-drop handling, and delegating submission to `issueCommentSubmit.ts`.
 * [POS]:    `src/features/team/`, controller for `IssueCommentComposer.tsx`.
 */
import { cleanup, computed, effect, keymap, linkedSignal, signal, untracked, type Signal } from "nsh";
import { showToast } from "../../components/ui";
import { pushModalEscape } from "../../components/ui/modalEscapeRegistry";
import { activeSpaceId, connectionMode, credentials, teamCommentComposing } from "../../state/app/coreShellSignals";
import { refreshCurrentCredentials } from "../../state/app/coreSignals";
import { issueOfNumber } from "../../state/issueRefs";
import { composerSendKey } from "../../state/m3Store";
import { runsByIssue } from "../../state/teamStore";
import {
  fetchCommentTriggerPreview,
  renderIssueQuickAction,
  type CommentTriggerPreviewResult,
} from "../../transport/teamClient";
import type {
  TeamCommentEntry,
  TeamCommentTriggerOutcome,
  TeamIssueDetail,
  TeamIssueRunItem,
} from "../../transport/types";
import { reportSilentError } from "../../utils/diagnostics";
import { messageOf } from "../../utils/errors";
import type { LocalFile } from "../../utils/localFiles";
import { annotationSubmitRequest } from "./CommentAnnotationViews";
import { composeAnnotatedReply, hasReplyIntent, type CommentAnnotation } from "./commentAnnotations";
import {
  commentEditorFor,
  richCommentEditor,
  type IssueFinder,
  type RichCommentEditor,
  type SourceCommentEditor,
} from "./commentEditors";
import { createFileDrop } from "./fileDrop";
import {
  buildCommentSlashCandidates,
  computeDemoCommentTriggerPreview,
  type SlashMenuCandidate,
} from "./IssueCommentComposerParts";
import {
  attachmentsByDraft,
  buildCommentComposerTestId,
  commentBoxFocused,
  findActiveRunningRun,
  hasCommentAttachments,
  saveEditedComment,
  submitNewComment,
  updateDraftAttachments,
  type CommentSubmitContext,
  type DraftFile,
} from "./issueCommentSubmit";
import {
  EDITOR_DEBOUNCE_MS,
  TRIGGER_PREVIEW_DEBOUNCE_MS,
  commentDraftKeys,
  getCommentAnnotations,
  getCommentDraft,
  isCommentNote,
  mentionMarkdown,
  resolveCommentSteering,
  setCommentAnnotations,
  setCommentDraft,
  teamComposerPrefs,
  type SteerActionMode,
} from "./issueDetailModel";
import { createMentionPicker } from "./mentionPicker";
import { createTrayUploads, stillIn, takeFiles } from "./teamAttachmentUpload";

export { commentBoxFocused, hasCommentAttachments };

export interface IssueCommentComposerProps {
  issue: () => TeamIssueDetail;
  /** The comment that begins the discussion to answer in; else a new one. */
  parentId?: string;
  editing?: TeamCommentEntry;
  /** The change was saved or given up. */
  onClose?: () => void;
  /** Each new number brings the caret here. */
  focusNonce?: number;
  /** Typed before it was there. */
  typed?: string;
  /** Begins with choosing files. */
  picking?: boolean;
  compact?: boolean;
  /** Jumps to an annotation's quoted source (description or comment). */
  onRevealAnnotation?: (annotation: CommentAnnotation) => void;
}

export interface IssueCommentComposerController {
  props: IssueCommentComposerProps;
  commentEditor: RichCommentEditor | SourceCommentEditor;
  mentions: ReturnType<typeof createMentionPicker>;
  uploads: ReturnType<typeof createTrayUploads>;
  drop: ReturnType<typeof createFileDrop>;
  slashMenuOpen: Signal<boolean>;
  slashAt: Signal<number>;
  renderingQuickAction: Signal<boolean>;
  currentDraftKey: () => string;
  liveDraft: Signal<string>;
  draftRestored: Signal<boolean>;
  preview: Signal<CommentTriggerPreviewResult | null>;
  suppressedEmpIds: Signal<string[]>;
  steerOverride: Signal<SteerActionMode | null>;
  submitting: Signal<boolean>;
  postError: Signal<string | null>;
  lastTriggerOutcomes: Signal<TeamCommentTriggerOutcome[]>;
  pendingAttachments: () => DraftFile[];
  slashCandidates: () => SlashMenuCandidate[];
  running: () => TeamIssueRunItem | null;
  steering: () => ReturnType<typeof resolveCommentSteering>;
  tid: (name: string) => string;
  reply: () => boolean;
  oneLine: () => boolean;
  idle: () => boolean;
  insertText: (snippet: string) => void;
  applySlashCandidate: (cand: SlashMenuCandidate) => Promise<void>;
  handleAttachCommentFiles: () => Promise<void>;
  takeCommentFiles: (files: LocalFile[], at?: { x: number; y: number }) => void;
  removeAttachment: (id: string) => void;
  toggleSuppressedEmployee: (id: string) => void;
  discardRestoredDraft: () => void;
  handleFocus: () => void;
  handleBlur: () => void;
  handleComposing: (on: boolean) => void;
  close: () => void;
  handlePostComment: () => Promise<void>;
}

/** Bind IME-safe Enter/Mod+Enter, slash-menu arrow/enter, and edit-mode Escape keymaps for the composer. */
function bindCommentComposerKeymaps(args: {
  focused: Signal<boolean>;
  inBlock: Signal<boolean>;
  opens: Signal<boolean>;
  commentEditor: RichCommentEditor | SourceCommentEditor;
  mentions: ReturnType<typeof createMentionPicker>;
  slashMenuOpen: Signal<boolean>;
  slashQuery: Signal<string>;
  slashAt: Signal<number>;
  slashCandidates: () => SlashMenuCandidate[];
  editing?: TeamCommentEntry;
  onPost: () => Promise<void>;
  onApplySlash: (cand: SlashMenuCandidate) => Promise<void>;
  onCloseEdit: () => void;
}): () => void {
  let unbindEnter: (() => void) | null = null;
  let unbindModEnter: (() => void) | null = null;

  function clearBindings(): void {
    unbindEnter?.();
    unbindEnter = null;
    unbindModEnter?.();
    unbindModEnter = null;
  }

  effect(() => {
    clearBindings();
    if (!args.focused()) return;
    unbindModEnter = keymap.bind(
      "mod+enter",
      () => {
        if (teamCommentComposing() || args.commentEditor.composing) return;
        void args.onPost();
      },
      { when: "always", overFocused: true },
    );
    if (args.mentions.open()) return;
    if (args.opens()) {
      unbindEnter = keymap.bind(
        "enter",
        () => {
          if (!teamCommentComposing() && !args.commentEditor.composing) args.commentEditor.open();
        },
        { when: "always", overFocused: true },
      );
    } else if (
      composerSendKey() === "enter" &&
      !args.inBlock() &&
      !(args.slashMenuOpen() && args.slashCandidates().length > 0)
    ) {
      unbindEnter = keymap.bind(
        "enter",
        () => {
          if (teamCommentComposing() || args.commentEditor.composing) return;
          void args.onPost();
        },
        { when: "always", overFocused: true },
      );
    }
  });

  // While the slash menu is open, its keys come before sending.
  effect(() => {
    if (!args.focused() || !args.slashMenuOpen() || args.slashCandidates().length === 0) return;
    void args.slashQuery();
    untracked(() => args.slashAt.set(0));
    const take = (run: () => void) => () => {
      if (!teamCommentComposing() && !args.commentEditor.composing) run();
    };
    const step = (by: number) =>
      args.slashAt.set((args.slashAt() + by + args.slashCandidates().length) % args.slashCandidates().length);
    const over = { when: "always", overFocused: true } as const;
    const unbind = [
      keymap.bind(
        "enter",
        take(() => void args.onApplySlash(args.slashCandidates()[args.slashAt()] ?? args.slashCandidates()[0]!)),
        over,
      ),
      keymap.bind("up", take(() => step(-1)), over),
      keymap.bind("down", take(() => step(1)), over),
    ];
    return () => unbind.forEach((off) => off());
  });

  if (args.editing) {
    const editingId = args.editing.id;
    effect(() =>
      pushModalEscape(`team-comment-edit-${editingId}`, () => {
        if (!args.focused()) return false;
        if (args.mentions.open() || args.slashMenuOpen()) {
          args.mentions.close();
          args.slashMenuOpen.set(false);
        } else {
          args.onCloseEdit();
        }
        return true;
      }),
    );
  }

  return clearBindings;
}

export function createIssueCommentComposerController(
  props: IssueCommentComposerProps,
): IssueCommentComposerController {
  const slashMenuOpen = signal(false);
  const slashQuery = signal("");
  const slashAt = signal(0);
  const renderingQuickAction = signal(false);

  // Follow draft key and issue id rather than whole issue object so reloads do not clear unsent state.
  const issueId = computed(() => props.issue().id);
  const currentDraftKey = computed(() => {
    const sp = props.issue().space_id || activeSpaceId() || "space-eng";
    if (props.editing) return commentDraftKeys.edit(sp, props.issue().id, props.editing.id);
    return props.parentId
      ? commentDraftKeys.reply(sp, props.issue().id, props.parentId)
      : commentDraftKeys.new(sp, props.issue().id);
  });
  const liveDraft = linkedSignal(() => {
    const key = currentDraftKey();
    return untracked(() => getCommentDraft(key) || (props.editing?.content ?? ""));
  });
  const draftRestored = linkedSignal(() => {
    const key = currentDraftKey();
    return untracked(() => !props.editing && Boolean(getCommentDraft(key)));
  });
  const preview = linkedSignal<CommentTriggerPreviewResult | null>(() => {
    void currentDraftKey();
    return null;
  });
  const suppressedEmpIds = linkedSignal<string[]>(() => {
    void currentDraftKey();
    return [];
  });
  const steerOverride = linkedSignal<SteerActionMode | null>(() => {
    void currentDraftKey();
    return null;
  });
  const submitting = signal(false);
  const uploads = createTrayUploads();
  const postError = linkedSignal<string | null>(() => {
    void currentDraftKey();
    return null;
  });
  const lastTriggerOutcomes = linkedSignal<TeamCommentTriggerOutcome[]>(() => {
    void issueId();
    return [];
  });
  const focused = signal(false);
  const inBlock = signal(false);
  const opens = signal(false);

  const tid = (name: string): string => buildCommentComposerTestId(name, props.editing?.id, props.parentId);
  const findIssue: IssueFinder = (number) =>
    issueOfNumber(untracked(() => props.issue().space_id) || activeSpaceId(), number);
  const commentEditor = props.editing
    ? commentEditorFor(props.editing.content, findIssue)
    : richCommentEditor(false, findIssue);

  const mentions = createMentionPicker({
    editor: commentEditor,
    testID: () => tid("team-comment-mention"),
    focused,
    issueId: () => props.issue().id,
    onChange: () => scheduleSyncFromEditor(),
  });

  function refreshInBlock(): void {
    const inside = commentEditor.inBlock();
    if (inside !== inBlock()) inBlock.set(inside);
    if (commentEditor.opens() !== opens()) opens.set(commentEditor.opens());
  }

  let draftTimer: ReturnType<typeof setTimeout> | null = null;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let previewGen = 0;
  let original: string | null = null;

  function clearTimers(): void {
    if (draftTimer !== null) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    if (previewTimer !== null) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
  }

  const keepDraft = (key: string, text: string): void => void setCommentDraft(key, text === original ? "" : text);

  function flushPendingDraft(targetKey: string): void {
    if (draftTimer === null || !targetKey) return;
    clearTimeout(draftTimer);
    draftTimer = null;
    const text = commentEditor.getMarkdown().trim() || commentEditor.getText().trim() || liveDraft();
    keepDraft(targetKey, text);
  }

  const draftFiles = () => attachmentsByDraft()[currentDraftKey()] ?? [];
  const pendingAttachments = () => draftFiles().filter((file) => !file.embedded);
  const inlineIds = (text: string): string[] => stillIn(text, draftFiles().filter((file) => file.embedded));
  const uploading = (): boolean => uploads.busy() || (commentEditor.rich !== null && commentEditor.embedding());
  const annotations = () => getCommentAnnotations(currentDraftKey());
  const slashCandidates = (): SlashMenuCandidate[] => buildCommentSlashCandidates(slashQuery());

  function schedulePreview(draftText: string): void {
    const text = composeAnnotatedReply(draftText, annotations());
    if (previewTimer !== null) clearTimeout(previewTimer);
    if (!text || isCommentNote(text)) {
      if (untracked(preview) !== null) preview.set(null);
      return;
    }
    const gen = ++previewGen;
    previewTimer = setTimeout(() => {
      previewTimer = null;
      const iss = props.issue();
      const parentId = (props.editing ? props.editing.parent_id : props.parentId) ?? null;
      const creds = credentials();
      if (connectionMode() === "real" && creds) {
        void fetchCommentTriggerPreview(
          creds,
          iss.id,
          { content: text, parent_id: parentId, ...(props.editing ? { editing_comment_id: props.editing.id } : {}) },
          refreshCurrentCredentials,
        )
          .then((res) => {
            if (gen === previewGen) preview.set(res);
          })
          .catch((err) => reportSilentError("team.comment.triggerPreview", err));
      } else {
        preview.set(computeDemoCommentTriggerPreview(text, iss));
      }
    }, TRIGGER_PREVIEW_DEBOUNCE_MS);
  }

  function scheduleSyncFromEditor(): void {
    const text = commentEditor.getMarkdown().trim() || commentEditor.getText().trim();
    liveDraft.set(text);
    if (postError()) postError.set(null);
    if (text && lastTriggerOutcomes().length > 0) lastTriggerOutcomes.set([]);

    mentions.look();
    const slashMatch = /(^|\s)\/(\S*)$/.exec(commentEditor.before() ?? "");
    if (slashMatch && !mentions.open()) {
      slashQuery.set(slashMatch[2] ?? "");
      if (!slashMenuOpen()) slashMenuOpen.set(true);
    } else if (slashMenuOpen()) {
      slashMenuOpen.set(false);
      slashQuery.set("");
    }

    const key = currentDraftKey();
    if (draftTimer !== null) clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      draftTimer = null;
      keepDraft(key, text);
    }, EDITOR_DEBOUNCE_MS);

    schedulePreview(text);
  }

  const unsubUpdate = commentEditor.onChange(() => {
    refreshInBlock();
    scheduleSyncFromEditor();
  });
  const unsubSelection = commentEditor.onCaret(() => {
    refreshInBlock();
    mentions.look();
  });

  const activeRunningRun = () =>
    props.editing
      ? null
      : findActiveRunningRun(runsByIssue()[props.issue().id] ?? [], preview(), suppressedEmpIds());

  const steering = () =>
    resolveCommentSteering({
      run: activeRunningRun(),
      parentId: props.parentId ?? null,
      comments: props.issue().comments,
      body: liveDraft(),
      attachmentCount: pendingAttachments().length,
      preferred: teamComposerPrefs().runningReply,
      choice: steerOverride(),
    });

  function insertText(snippet: string): void {
    commentEditor.insert(snippet);
    scheduleSyncFromEditor();
  }

  function replaceTrailingSlashWith(replacement: string): void {
    const typed = /\/\S*$/.exec(commentEditor.before() ?? "")?.[0] ?? "";
    slashMenuOpen.set(false);
    slashQuery.set("");
    commentEditor.replaceBefore(typed.length, replacement);
    scheduleSyncFromEditor();
  }

  async function applySlashCandidate(cand: SlashMenuCandidate): Promise<void> {
    if (cand.kind === "note") return replaceTrailingSlashWith("/note ");
    if (cand.kind === "skill") return replaceTrailingSlashWith(`${mentionMarkdown("skill", cand.id, cand.label)} `);
    if (renderingQuickAction()) return;
    renderingQuickAction.set(true);
    try {
      let rendered = cand.fallbackPrompt;
      if (connectionMode() === "real" && credentials()) {
        const remote = await renderIssueQuickAction(
          credentials()!,
          props.issue().id,
          cand.id,
          refreshCurrentCredentials,
        );
        if (remote.trim()) rendered = remote;
      }
      replaceTrailingSlashWith(`${rendered} `);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      renderingQuickAction.set(false);
    }
  }

  const uploadPlace = () => ({
    mode: connectionMode(),
    creds: credentials(),
    spaceId: props.issue().space_id || activeSpaceId(),
    refreshToken: refreshCurrentCredentials,
  });

  function handleAttachCommentFiles(): Promise<void> {
    const draftKey = currentDraftKey();
    return uploads.pick(uploadPlace(), (file) => updateDraftAttachments(draftKey, (files) => [...files, file]));
  }

  function takeCommentFiles(files: LocalFile[], at?: { x: number; y: number }): void {
    const draftKey = currentDraftKey();
    takeFiles(files, {
      place: uploadPlace(),
      editor: commentEditor.rich ? commentEditor : null,
      at,
      embedded: (file) => updateDraftAttachments(draftKey, (known) => [...known, { ...file, embedded: true }]),
      beside: (others) =>
        void uploads.add(others, uploadPlace(), (file) =>
          updateDraftAttachments(draftKey, (known) => [...known, file]),
        ),
    });
  }

  const drop = createFileDrop(takeCommentFiles, () => !submitting());

  function close(): void {
    clearTimers();
    const key = currentDraftKey();
    updateDraftAttachments(key, () => []);
    void setCommentDraft(key, "");
    props.onClose?.();
  }

  const submitCtx: CommentSubmitContext = {
    issue: props.issue,
    parentId: props.parentId,
    commentEditor,
    mentions,
    currentDraftKey,
    pendingAttachments,
    inlineIds,
    uploading,
    annotations,
    activeRunningRun,
    steering,
    suppressedEmpIds,
    steerOverride,
    submitting,
    postError,
    lastTriggerOutcomes,
    liveDraft,
    draftRestored,
    preview,
    clearTimers,
    close,
    getOriginal: () => original,
  };

  async function handlePostComment(): Promise<void> {
    if (submitting()) return;
    if (props.editing) return saveEditedComment(submitCtx, props.editing);
    return submitNewComment(submitCtx);
  }

  const clearCommentKeyBindings = bindCommentComposerKeymaps({
    focused,
    inBlock,
    opens,
    commentEditor,
    mentions,
    slashMenuOpen,
    slashQuery,
    slashAt,
    slashCandidates,
    editing: props.editing,
    onPost: handlePostComment,
    onApplySlash: applySlashCandidate,
    onCloseEdit: close,
  });

  let prevDraftKey = "";
  cleanup(() => {
    flushPendingDraft(prevDraftKey || currentDraftKey());
    clearTimers();
    clearCommentKeyBindings();
    teamCommentComposing.set(false);
    if (focused()) commentBoxFocused.set(false);
    unsubUpdate();
    unsubSelection();
    try {
      commentEditor.dispose();
    } catch {
      // Ignore already-disposed native editor handle during teardown.
    }
  });

  effect(() => {
    const key = currentDraftKey();
    if (key === prevDraftKey) return;
    if (prevDraftKey) flushPendingDraft(prevDraftKey);
    prevDraftKey = key;
    clearTimers();
    previewGen++;
    const saved = getCommentDraft(key);
    if (props.editing) {
      commentEditor.setContent(props.editing.content);
      original = commentEditor.getMarkdown().trim();
      if (saved) commentEditor.setContent(saved);
    } else if (saved) {
      commentEditor.setContent(saved);
      queueMicrotask(() => {
        if (prevDraftKey === key) scheduleSyncFromEditor();
      });
    } else {
      commentEditor.setContent("");
    }
  });

  let previewedAnnotations = "";
  effect(() => {
    const key = currentDraftKey();
    const list = annotations();
    const state = list.length > 0 ? JSON.stringify([key, list]) : "";
    if (state === previewedAnnotations) return;
    previewedAnnotations = state;
    queueMicrotask(() => {
      if (untracked(currentDraftKey) !== key) return;
      schedulePreview(commentEditor.getMarkdown().trim() || commentEditor.getText().trim());
    });
  });

  effect(() => {
    const wanted = annotationSubmitRequest();
    if (!wanted || wanted !== currentDraftKey()) return;
    setTimeout(() => {
      if (untracked(annotationSubmitRequest) === wanted) annotationSubmitRequest.set(null);
      if (untracked(currentDraftKey) === wanted) void handlePostComment();
    }, 0);
  });

  let focusedAt = 0;
  effect(() => {
    const nonce = props.focusNonce ?? 0;
    if (nonce === focusedAt) return;
    focusedAt = nonce;
    setTimeout(() => commentEditor.focus(), 0);
  });

  const { typed, picking } = props;
  if (typed) setTimeout(() => insertText(typed), 0);
  if (picking) void handleAttachCommentFiles();

  const reply = () => props.parentId !== undefined;
  const oneLine = () =>
    reply() &&
    !liveDraft().trim() &&
    annotations().length === 0 &&
    pendingAttachments().length === 0 &&
    !uploading() &&
    !postError() &&
    lastTriggerOutcomes().length === 0;
  const running = computed(() => activeRunningRun());
  const idle = () => submitting() || !hasReplyIntent(liveDraft(), annotations());

  return {
    props,
    commentEditor,
    mentions,
    uploads,
    drop,
    slashMenuOpen,
    slashAt,
    renderingQuickAction,
    currentDraftKey,
    liveDraft,
    draftRestored,
    preview,
    suppressedEmpIds,
    steerOverride,
    submitting,
    postError,
    lastTriggerOutcomes,
    pendingAttachments,
    slashCandidates,
    running,
    steering,
    tid,
    reply,
    oneLine,
    idle,
    insertText,
    applySlashCandidate,
    handleAttachCommentFiles,
    takeCommentFiles,
    removeAttachment: (id) => updateDraftAttachments(currentDraftKey(), (files) => files.filter((a) => a.id !== id)),
    toggleSuppressedEmployee: (id) =>
      suppressedEmpIds.set(
        suppressedEmpIds().includes(id)
          ? suppressedEmpIds().filter((other) => other !== id)
          : [...suppressedEmpIds(), id],
      ),
    discardRestoredDraft: () => {
      clearTimers();
      const key = currentDraftKey();
      void setCommentAnnotations(key, []).then(() => setCommentDraft(key, ""));
      commentEditor.setContent("");
      liveDraft.set("");
      draftRestored.set(false);
      preview.set(null);
    },
    handleFocus: () => {
      focused.set(true);
      commentBoxFocused.set(true);
      refreshInBlock();
    },
    handleBlur: () => {
      focused.set(false);
      commentBoxFocused.set(false);
      teamCommentComposing.set(false);
      clearCommentKeyBindings();
      flushPendingDraft(currentDraftKey());
    },
    handleComposing: (on) => teamCommentComposing.set(on),
    close,
    handlePostComment,
  };
}
