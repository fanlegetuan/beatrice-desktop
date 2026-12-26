/**
 * ComposerRichInput — ProseMirror/Tiptap-backed RichEditor input for `BeatriceComposer`, of the open task or of a side chat
 * (`composerTask.ts`).
 *
 * Integrates:
 *   - `MentionChipNode` (`mentionChip` inline atom)
 *   - `PastedTextChipNode` (`pastedTextChip` inline atom with editable `ToolPayloadLightbox`)
 *   - `ComposerQuoteNode` (`composerQuote` inline atom rendering `QuoteChip`)
 *   - Unified paste pipeline (`handlePaste`: own-chip guard -> long-paste collapse -> deep-link/path chips)
 *   - `onPasteFiles` -> `composerAttachments`
 *   - Palette keyboard navigation (`ArrowUp` / `ArrowDown` captured via `RichEditorPlugin`, `Enter` accept)
 *   - Send key preference (`enter` vs `mod+enter`), `Shift+Enter` / `Alt+Enter` list continuation / hardBreak
 *   - Bidirectional sync with the draft of its task
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/components/new-chat/ChatInput.tsx:2140-2380`
 */
import { Clipboard, Text, View, batch, cleanup, computed, effect, keymap, signal, untracked } from "nsh";
import { Menu } from "nsh/desktop";
import {
  Button,
  RichEditor,
  RichEditorPlugin,
  StarterKit,
  createRichEditor,
  focus as focusAt,
  liftListItem,
  selectAll,
  splitListItem,
  type RichEditorPastedFiles,
  type RichNodeJSON,
} from "nsh/base";
import { handleGlobalEscape } from "../../state/escapeBridge";
import { copyTextToClipboard } from "../../utils/clipboard";
import { reportSilentError } from "../../state/diagnosticsStore";
import { tr, trVars } from "../../i18n";
import { showToast } from "../ui";
import {
  captureComposerAttachmentUploadScope,
  deliverComposerAttachmentForScope,
  filesEntries,
  isComposerAttachmentUploadScopeValid,
  messagesBySession,
  sessions,
  steerQueuedMessageAction,
} from "../../state/appStore";
import { browserCommentsOf } from "../../state/browserCommentStore";
import { isFrontWindow } from "../../state/frontWindow";
import { composerSendKey } from "../../state/m3Store";
import {
  followUpBehavior,
  queueEditingIdBySession,
  queuedMessagesBySession,
  steeringQueuedIdsBySession,
} from "../../state/soloInteractionStore";
import { cancelQueueEdit } from "../../state/app/queueEdit";
import { alternateFollowUpMode, resolveSoleSteerableQueuedMessage } from "./worktreeQueueModel";
import { FONT, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  hasExplicitQuoteMarkers,
  parseChatQuoteSegments,
  type ChatQuote,
} from "../chat/chatQuotesModel";
import { parseSessionDeepLinkHref } from "../chat/inlineChipsModel";
import { projectDraftSessionTitle } from "../chat/chatErrorsModel";
import { ComposerTaskOf } from "./composerTask";
import { createComposerQuoteExtension } from "./ComposerQuoteNode";
import {
  sanitizeSessionChipTitle,
  summarizeSessionMessageChipLabel,
} from "./composerPasteListModel";
import { createMentionChipExtension } from "./MentionChipNode";
import {
  createPastedTextChipExtension,
  formatPastedTextChipDisplay,
} from "./PastedTextChipNode";
import {
  composerFocusRequestSeq,
  composerInputFocused,
  consumePendingComposerFocus,
  hasPendingComposerFocus,
  homeSuggestionPreview,
  markComposerInputBlurred,
} from "./composerEditorBus";
import {
  MENTION_CHIP_NODE_TYPE,
  PASTED_TEXT_CHIP_NODE_TYPE,
  appendQuoteToComposerDocJson,
  buildPlainTextInlineNodes,
  chatQuoteToComposerQuoteNode,
  computeListContinuation,
  detectComposerTriggers,
  docJsonContainsAtomChip,
  hasUserVisibleText,
  htmlCarriesOwnChipMarkup,
  insertMentionChipInDocJson,
  removeSlashTriggerInDocJson,
  isLongPasteText,
  pastedProjectChipAttrs,
  pastedSessionChipAttrs,
  plainTextToComposerDocJson,
  scanBlockCaretLine,
  segmentPastedContent,
  serializeComposerDocJson,
  toWorkdirRelativePath,
  type MentionChipAttrs,
} from "./composerEditorNodesModel";
import { dropNextPrompt, guessNextPrompt, isNextPromptOffered, nextPromptOf } from "../../state/app/nextPrompt";
import { bindWindow } from "../../state/windowState";
import { messageOf } from "../../utils/errors";
import { pastedFiles } from "../../utils/localFiles";
import { fileToSend } from "../../state/app/attachedPictures";

export interface ComposerRichInputProps {
  variant: "home" | "chat";
  disabled?: boolean | (() => boolean);
  onStepPalette: (delta: 1 | -1) => boolean;
  onAcceptPalette: () => boolean;
  onFocusChange?: (focused: boolean) => void;
}

function fileBasename(pathValue: string): string {
  const parts = pathValue.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || pathValue;
}

function normalizeRelPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+|\/+$/g, "");
}

function resolveKnownWorkspacePathKind(relPath: string, absPath: string): "file" | "dir" | null {
  const normRel = normalizeRelPath(relPath);
  const normAbs = normalizeRelPath(absPath);
  for (const entry of filesEntries()) {
    const entryNorm = normalizeRelPath(entry.path);
    if (entryNorm === normRel || entryNorm === normAbs) {
      return entry.type === "dir" ? "dir" : "file";
    }
  }
  return null;
}

function scanRichEditorCaretLine(ed: ReturnType<typeof createRichEditor>) {
  const sel = ed.selection;
  if (
    sel.type !== "text" ||
    typeof sel.anchor !== "number" ||
    typeof sel.head !== "number" ||
    sel.anchor !== sel.head
  ) {
    return null;
  }
  const caretPos = sel.anchor;
  try {
    const resolved = ed.resolve(caretPos) as {
      parentOffset?: number;
      start?: number;
    } | null;
    const parentInfo = ed.findParentNode("paragraph", caretPos) as {
      start?: number;
      node?: RichNodeJSON;
    } | null;
    if (
      !resolved ||
      typeof resolved.parentOffset !== "number" ||
      !parentInfo?.node ||
      typeof parentInfo.start !== "number"
    ) {
      return null;
    }
    return {
      caretPos,
      ...scanBlockCaretLine(parentInfo.node, resolved.parentOffset, parentInfo.start),
    };
  } catch {
    // Document may have mutated mid-keystroke leaving caretPos temporarily out of range.
    return null;
  }
}

export function ComposerRichInput(props: ComposerRichInputProps) {
  const tokens = () => activeTheme().tokens;
  const own = bindWindow();
  const task = ComposerTaskOf();
  const {
    draft: composerDraft,
    docJson: composerDocJson,
    hasAtomChips: composerHasAtomChips,
    attachments: composerAttachments,
    slashOpen: composerSlashOpen,
    mentionOpen: composerMentionOpen,
    focusIndex: composerPaletteFocusIndex,
    composing: composerComposing,
  } = task;
  const focused = signal(false);
  const canExitEmptyListOnBackspace = signal(false);

  const composerPlugin = new RichEditorPlugin("beatrice-composer");

  let editorRef: ReturnType<typeof createRichEditor> | null = null;
  let disposed = false;
  let pendingFocusTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSyncedSerialized = composerDraft();
  let lastSyncedDocRef: RichNodeJSON | null = composerDocJson();
  let syncingFromEditor = false;
  /** The same draft may be open in another window: its menus open only where it is typed. */
  const inFront = isFrontWindow();

  function refreshBackspaceExitFlag(): void {
    if (!editorRef) {
      if (canExitEmptyListOnBackspace()) canExitEmptyListOnBackspace.set(false);
      return;
    }
    const scan = scanRichEditorCaretLine(editorRef);
    const canExit = Boolean(
      scan &&
        scan.atLineEnd &&
        computeListContinuation(scan.lineBeforeCaret, scan.lineAfterCaret)?.action === "exit",
    );
    if (canExit !== canExitEmptyListOnBackspace()) {
      canExitEmptyListOnBackspace.set(canExit);
    }
  }

  function syncEditorToSignals(): void {
    if (!editorRef) return;
    const json = editorRef.getJSON();
    // What another window typed, coming back.
    if (!inFront() && JSON.stringify(json) === JSON.stringify(composerDocJson())) return;
    const serialized = serializeComposerDocJson(json);
    const triggers = detectComposerTriggers(json);
    syncingFromEditor = true;
    try {
      lastSyncedSerialized = serialized.text;
      lastSyncedDocRef = json;
      batch(() => {
        composerDocJson.set(json);
        composerHasAtomChips.set(docJsonContainsAtomChip(json));
        composerDraft.set(serialized.text);
        composerPaletteFocusIndex.set(0);
        composerSlashOpen.set(triggers.slashOpen && inFront());
        composerMentionOpen.set(triggers.mentionOpen && inFront());
      });
      refreshBackspaceExitFlag();
    } finally {
      syncingFromEditor = false;
    }
  }

  composerPlugin.handlePaste((_slice, clipboard) => {
    if (!editorRef) return false;
    const html = clipboard.html ?? "";
    // 0. Own-chip HTML round-trip: let ProseMirror parse native chip markup intact.
    if (html && htmlCarriesOwnChipMarkup(html)) return false;

    const text = clipboard.text ?? "";
    if (!text) return false;

    // 1. Long paste (>= 24 lines or >= 4000 chars, <= 2M chars) -> collapse into PastedTextChipNode.
    if (isLongPasteText(text)) {
      editorRef.insertContent(
        {
          type: PASTED_TEXT_CHIP_NODE_TYPE,
          attrs: {
            text,
            display: formatPastedTextChipDisplay(text),
          },
        },
        "json",
      );
      syncEditorToSignals();
      return true;
    }

    // 1.5 Explicitly marked composer quote block -> lift into inline ComposerQuoteNode chips.
    if (hasExplicitQuoteMarkers(text)) {
      const segs = parseChatQuoteSegments(text);
      const quoteNodes: RichNodeJSON[] = [];
      for (const seg of segs) {
        if (seg.kind === "quote") {
          quoteNodes.push(chatQuoteToComposerQuoteNode(seg.quote));
        } else if (seg.text) {
          quoteNodes.push(...buildPlainTextInlineNodes(seg.text));
        }
      }
      if (quoteNodes.length > 0) {
        editorRef.insertContent(quoteNodes, "json");
        syncEditorToSignals();
        return true;
      }
    }

    // 2. Deep links (session / project) or single workspace-contained absolute path -> inline chips.
    const workingDir = task.workspace()?.rootUri ?? null;
    const segments = segmentPastedContent(text, { workingDir });
    if (!segments) {
      // Upstream `ChatInput.tsx:2446-2457`: when clipboard carries both HTML and plain text
      // (e.g. copied links from Feishu/Slack/Notion), default HTML parsing strips `<a>` tags
      // and drops the URL; force plain text so URLs survive intact.
      if (html && text) {
        editorRef.pasteText(text);
        syncEditorToSignals();
        return true;
      }
      return false;
    }

    const nodes: RichNodeJSON[] = [];
    for (const seg of segments) {
      if (seg.kind === "text") {
        nodes.push(...buildPlainTextInlineNodes(seg.text));
      } else if (seg.kind === "session") {
        const baseAttrs = pastedSessionChipAttrs(seg);
        let resolvedAttrs = baseAttrs;
        if (!baseAttrs.titled) {
          const target = parseSessionDeepLinkHref(seg.href);
          if (target) {
            const foundSess =
              sessions().find((s) => s.id === target.sessionId || s.serverSessionId === target.sessionId) ?? null;
            if (target.messageClientId) {
              const localSessionId = foundSess?.id ?? target.sessionId;
              const foundMsg = (messagesBySession()[localSessionId] ?? []).find(
                (m) => m.id === target.messageClientId,
              );
              const content = foundMsg?.content?.trim();
              if (content) {
                resolvedAttrs = {
                  ...baseAttrs,
                  label: summarizeSessionMessageChipLabel(content),
                  titled: true,
                  agentText: content,
                };
              }
            } else if (foundSess?.title?.trim()) {
              const projected = projectDraftSessionTitle(
                foundSess.title.trim(),
                tr("chat.common.unnamedSession"),
              );
              const cleanTitle = sanitizeSessionChipTitle(projected);
              if (cleanTitle) {
                resolvedAttrs = {
                  ...baseAttrs,
                  label: cleanTitle,
                  titled: true,
                };
              }
            }
          }
        }
        nodes.push({
          type: MENTION_CHIP_NODE_TYPE,
          attrs: { ...resolvedAttrs },
        });
      } else if (seg.kind === "project") {
        nodes.push({
          type: MENTION_CHIP_NODE_TYPE,
          attrs: { ...pastedProjectChipAttrs(seg) },
        });
      } else if (seg.kind === "path" && workingDir) {
        const relPath = toWorkdirRelativePath(seg.path, workingDir);
        const confirmedKind = relPath ? resolveKnownWorkspacePathKind(relPath, seg.path) : null;
        if (relPath && confirmedKind) {
          nodes.push({
            type: MENTION_CHIP_NODE_TYPE,
            attrs: {
              kind: confirmedKind,
              label: fileBasename(relPath),
              path: relPath,
            },
          });
        } else {
          nodes.push({ type: "text", text: seg.path });
        }
      }
    }

    if (nodes.length === 0) return false;
    editorRef.insertContent(nodes, "json");
    syncEditorToSignals();
    return true;
  });

  composerPlugin.captureKeys(["ArrowUp", "ArrowDown"], (key) => {
    if (composerComposing()) return;
    if (key === "ArrowDown") {
      props.onStepPalette(1);
    } else if (key === "ArrowUp") {
      props.onStepPalette(-1);
    }
  });

  const initialDoc: RichNodeJSON = (() => {
    const cached = composerDocJson();
    if (cached) {
      const cachedText = serializeComposerDocJson(cached).text;
      if (cachedText === composerDraft()) return cached;
    }
    return plainTextToComposerDocJson(composerDraft());
  })();

  const starterExt = StarterKit.configure({
    heading: false,
    blockquote: false,
    codeBlock: false,
    horizontalRule: false,
    bold: false,
    italic: false,
    strike: false,
    code: false,
    underline: false,
    highlight: false,
    subscript: false,
    superscript: false,
    link: false,
    image: false,
    taskList: false,
    taskItem: false,
    typography: false,
    trailingNode: false,
  });
  const mentionExt = createMentionChipExtension();
  const pastedExt = createPastedTextChipExtension();
  const quoteExt = createComposerQuoteExtension();

  const editor = createRichEditor({
    content: initialDoc,
    format: "json",
    extensions: [starterExt, mentionExt, pastedExt, quoteExt],
    plugins: [composerPlugin],
  });
  editorRef = editor;

  const unsubUpdate = editor.on("update", own(syncEditorToSignals));
  const unsubSelection = editor.on("selectionUpdate", () => {
    refreshBackspaceExitFlag();
  });

  // Register imperative chip insertion bridge for ComposerPalettes, ExtraDirsButton, and Quote actions.
  const unregisterBridge = task.mount({
    insertMentionChip: (attrs: MentionChipAttrs, replaceTrigger?: "@" | "/") => {
      const nextDoc = insertMentionChipInDocJson(editor.getJSON(), attrs, replaceTrigger);
      editor.setContent(nextDoc, "json");
      syncEditorToSignals();
      editor.focus();
    },
    consumeSlashTrigger: () => {
      const nextDoc = removeSlashTriggerInDocJson(editor.getJSON());
      editor.setContent(nextDoc, "json");
      syncEditorToSignals();
      editor.focus();
    },
    appendQuoteChip: (quote: ChatQuote) => {
      const nextDoc = appendQuoteToComposerDocJson(editor.getJSON(), quote);
      editor.setContent(nextDoc, "json");
      syncEditorToSignals();
      editor.focus();
    },
    insertPastedTextChip: (text: string) => {
      editor.insertContent(
        {
          type: PASTED_TEXT_CHIP_NODE_TYPE,
          attrs: {
            text,
            display: formatPastedTextChipDisplay(text),
          },
        },
        "json",
      );
      syncEditorToSignals();
      editor.focus();
    },
    focus: () => editor.focus(),
  });

  // Sync external `composerDraft` changes (session switch, fork, send clear, home suggestions, retry restore) into RichEditor.
  effect(() => {
    const external = composerDraft();
    const cached = composerDocJson();
    if (syncingFromEditor) return;
    if (external === lastSyncedSerialized && cached === lastSyncedDocRef) return;
    lastSyncedSerialized = external;
    const nextDoc =
      cached && serializeComposerDocJson(cached).text === external
        ? cached
        : plainTextToComposerDocJson(external);
    editor.setContent(nextDoc, "json");
    const hasChips = docJsonContainsAtomChip(nextDoc);
    const storedDoc = external || hasChips ? nextDoc : null;
    lastSyncedDocRef = storedDoc;
    const triggers = detectComposerTriggers(nextDoc);
    const nextSlash = triggers.slashOpen && untracked(inFront);
    const nextMention = triggers.mentionOpen && untracked(inFront);
    queueMicrotask(
      own(() => {
        if (disposed || lastSyncedDocRef !== storedDoc) return;
        refreshBackspaceExitFlag();
        if (untracked(composerDocJson) !== storedDoc) composerDocJson.set(storedDoc);
        if (untracked(composerHasAtomChips) !== hasChips) composerHasAtomChips.set(hasChips);
        if (untracked(composerSlashOpen) !== nextSlash) composerSlashOpen.set(nextSlash);
        if (untracked(composerMentionOpen) !== nextMention) composerMentionOpen.set(nextMention);
      }),
    );
  });

  // Focus newly mounted or active composer when user initiates New Session (DIFF-002).
  // Deferred to next macrotask (`setTimeout(..., 0)`) so an unmounting `variant="chat"` instance
  // never steals the token and a freshly mounted `variant="home"` `<RichEditor>` is committed
  // into the native focus tree before `editor.focus()` runs.
  effect(() => {
    if (!task.main) return;
    const seq = composerFocusRequestSeq();
    if (!hasPendingComposerFocus(seq)) return;
    if (pendingFocusTimer !== null) {
      clearTimeout(pendingFocusTimer);
    }
    pendingFocusTimer = setTimeout(own(() => {
      pendingFocusTimer = null;
      if (disposed || editorRef !== editor) return;
      if (!consumePendingComposerFocus(seq)) return;
      try {
        editor.focus();
      } catch {
        // Headless / unfocused environment
      }
    }), 0);
  });

  // A queued message was put in here: go on at its end, once it is in the editor.
  const editsQueued = computed(() => task.editing());
  effect(() => {
    if (!editsQueued() || !untracked(inFront)) return;
    setTimeout(own(() => {
      if (disposed || !editsQueued()) return;
      try {
        editor.run(focusAt("end"));
      } catch {
        // Headless / unfocused environment
      }
    }), 0);
  });

  // Capture ArrowUp/ArrowDown in RichEditorPlugin ONLY while `/` or `@` palette is open.
  effect(() => {
    composerPlugin.capturing = (composerSlashOpen() || composerMentionOpen()) && !composerComposing();
  });

  function insertLineBreakOrContinueList(): void {
    const scan = scanRichEditorCaretLine(editor);
    if (scan) {
      // Structured `StarterKit` bullet/ordered list item: split to continue or lift to exit empty item.
      const inListItem = (() => {
        try {
          return Boolean(editor.findParentNode("listItem", scan.caretPos));
        } catch {
          // Caret position may be temporarily stale during editor update.
          return false;
        }
      })();
      if (inListItem) {
        const emptyItem =
          !hasUserVisibleText(scan.lineBeforeCaret) &&
          !hasUserVisibleText(scan.lineAfterCaret) &&
          !scan.lineBeforeCaret.includes("\uFFFC") &&
          !scan.lineAfterCaret.includes("\uFFFC");
        const handled = emptyItem
          ? editor.run(liftListItem("listItem"))
          : editor.run(splitListItem("listItem"));
        if (handled) {
          syncEditorToSignals();
          return;
        }
      }
      const cont = computeListContinuation(scan.lineBeforeCaret, scan.lineAfterCaret);
      if (cont?.action === "exit") {
        // Upstream `composerListContinuation.ts`: delete ONLY the current empty list prefix
        // at the caret line so earlier/later paragraphs and hardBreak lines stay intact.
        editor.dispatch({
          steps: [{ stepType: "replace", from: scan.lineStartAbsPos, to: scan.caretPos }],
        });
        syncEditorToSignals();
        return;
      }
      if (cont?.action === "continue") {
        editor.insertContent([{ type: "hardBreak" }, { type: "text", text: cont.insert }], "json");
        syncEditorToSignals();
        return;
      }
    }
    editor.insertContent({ type: "hardBreak" }, "json");
    syncEditorToSignals();
  }

  const isDisabled = () =>
    typeof props.disabled === "function" ? props.disabled() : Boolean(props.disabled);
  const isEmpty = () => !composerDraft().trim() && !composerHasAtomChips() && composerAttachments().length === 0 && browserCommentsOf(task.id()).length === 0;
  const mayGuess = () => props.variant === "chat" && !isDisabled() && !task.running() && !task.editing() && isEmpty();
  /** What the user may want to write next. */
  const guess = computed(() => (mayGuess() ? nextPromptOf(task.id()) : ""));
  effect(() => {
    const id = task.id();
    if (!mayGuess() || !isNextPromptOffered(id)) return;
    let alive = true;
    queueMicrotask(
      own(() => {
        if (!alive || disposed) return;
        untracked(() => {
          if (task.id() === id && mayGuess() && isNextPromptOffered(id)) {
            void guessNextPrompt(id);
          }
        });
      }),
    );
    return () => {
      alive = false;
    };
  });
  function takeGuess(): void {
    const text = guess();
    if (!text) return;
    dropNextPrompt(task.id());
    editor.insertContent([{ type: "text", text }], "json");
    syncEditorToSignals();
    editor.focus();
  }

  let unbindEnter: (() => void) | null = null;
  let unbindModEnter: (() => void) | null = null;
  let unbindShiftEnter: (() => void) | null = null;
  let unbindAltEnter: (() => void) | null = null;
  let unbindBackspace: (() => void) | null = null;
  let unbindEscape: (() => void) | null = null;
  let unbindTab: (() => void) | null = null;

  function clearKeyBindings(): void {
    unbindEnter?.();
    unbindEnter = null;
    unbindModEnter?.();
    unbindModEnter = null;
    unbindShiftEnter?.();
    unbindShiftEnter = null;
    unbindAltEnter?.();
    unbindAltEnter = null;
    unbindBackspace?.();
    unbindBackspace = null;
    unbindEscape?.();
    unbindEscape = null;
    unbindTab?.();
    unbindTab = null;
  }

  effect(() => {
    clearKeyBindings();
    if (!focused()) return;

    // Keep `enter` / `mod+enter` / `shift+enter` / `alt+enter` bound while focused and guard
    // synchronously on `composerComposing() || editor.composing` (zero fixed-delay hacks):
    // native OS IME handles composition keys before GPUI keymap dispatch, while any leaked or
    // synthetic `Enter` during active composition is cleanly ignored with 0 sends AND 0 stray `\n`.
    unbindEnter = keymap.bind(
      "enter",
      () => {
        if (composerComposing() || editor.composing) return;
        if (props.onAcceptPalette()) return;
        if (composerSendKey() === "enter") {
          composerSlashOpen.set(false);
          composerMentionOpen.set(false);
          const text = serializeComposerDocJson(editor.getJSON()).text;
          task.send(text);
          return;
        }
        insertLineBreakOrContinueList();
      },
      { when: "always", overFocused: true },
    );

    if (composerSendKey() === "mod+enter" || task.running()) {
      unbindModEnter = keymap.bind(
        "mod+enter",
        () => {
          if (composerComposing() || editor.composing) return;
          const text = serializeComposerDocJson(editor.getJSON()).text;
          const hasDraft =
            text.trim().length > 0 ||
            composerHasAtomChips() ||
            composerAttachments().length > 0 ||
            browserCommentsOf(task.id()).length > 0;
          if (composerSendKey() === "mod+enter") {
            if (!hasDraft) return;
            composerSlashOpen.set(false);
            composerMentionOpen.set(false);
            task.send(text);
            return;
          }
          if (!task.running()) return;
          if (hasDraft) {
            composerSlashOpen.set(false);
            composerMentionOpen.set(false);
            task.send(text, alternateFollowUpMode(followUpBehavior()));
            return;
          }
          const sid = task.session()?.id;
          if (!sid) return;
          const soleId = resolveSoleSteerableQueuedMessage(queuedMessagesBySession()[sid] ?? [], {
            editingItemId: queueEditingIdBySession()[sid] ?? null,
            steeringIds: steeringQueuedIdsBySession()[sid] ?? [],
          });
          if (soleId) {
            void steerQueuedMessageAction(sid, soleId);
          }
        },
        { when: "always", overFocused: true },
      );
    }

    unbindShiftEnter = keymap.bind(
      "shift+enter",
      () => {
        if (composerComposing() || editor.composing) return;
        insertLineBreakOrContinueList();
      },
      { when: "always", overFocused: true },
    );

    unbindAltEnter = keymap.bind(
      "alt+enter",
      () => {
        if (composerComposing() || editor.composing) return;
        insertLineBreakOrContinueList();
      },
      { when: "always", overFocused: true },
    );

    if (!composerComposing() && canExitEmptyListOnBackspace()) {
      unbindBackspace = keymap.bind(
        "backspace",
        () => {
          if (composerComposing() || editor.composing) return;
          const scan = scanRichEditorCaretLine(editor);
          if (
            scan &&
            scan.atLineEnd &&
            computeListContinuation(scan.lineBeforeCaret, scan.lineAfterCaret)?.action === "exit"
          ) {
            editor.dispatch({
              steps: [{ stepType: "replace", from: scan.lineStartAbsPos, to: scan.caretPos }],
            });
            syncEditorToSignals();
          }
        },
        { when: "always", overFocused: true },
      );
    }

    if (guess() && !composerComposing()) unbindTab = keymap.bind("tab", takeGuess, { when: "always", overFocused: true });

    if (!composerComposing()) {
      unbindEscape = keymap.bind(
        "escape",
        () => {
          if (composerComposing() || editor.composing) return;
          // The open task's menus are among what Escape closes everywhere.
          const menu = task.main ? undefined : [composerSlashOpen, composerMentionOpen].find((open) => open());
          if (menu) menu.set(false);
          else if (!task.main && task.editing()) cancelQueueEdit(task.id());
          else handleGlobalEscape();
        },
        { when: "always", overFocused: true },
      );
    }
  });

  cleanup(own(() => {
    disposed = true;
    if (pendingFocusTimer !== null) {
      clearTimeout(pendingFocusTimer);
      pendingFocusTimer = null;
    }
    composerComposing.set(false);
    if (task.main) composerInputFocused.set(false);
    clearKeyBindings();
    unregisterBridge();
    unsubUpdate();
    unsubSelection();
    editorRef = null;
    for (const handle of [editor, composerPlugin, starterExt, mentionExt, pastedExt, quoteExt]) {
      try {
        handle.dispose();
      } catch {
        // Ignore already-disposed native handle during teardown.
      }
    }
  }));


  /** Files are read once the clipboard gave them: the message they are for is noted before. */
  function handlePasteFiles(paste: RichEditorPastedFiles): void {
    const scope = captureComposerAttachmentUploadScope(task.main ? undefined : task.id());
    if (!scope) return;
    const place = { mode: scope.mode, creds: scope.creds, rootUri: scope.workspaceRootUri };
    void (async () => {
      for (const { name, type, file } of await pastedFiles(paste)) {
        if (!isComposerAttachmentUploadScopeValid(scope)) return;
        try {
          if (!file) throw new Error(`${name}: ${tr("addPkg.tooLarge")}`);
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (!isComposerAttachmentUploadScopeValid(scope)) return;
          deliverComposerAttachmentForScope(scope, fileToSend({ name, mime: type, bytes }, place));
        } catch (err) {
          if (!isComposerAttachmentUploadScopeValid(scope)) continue;
          showToast({ title: messageOf(err), tone: "error" });
        }
      }
    })();
  }

  function openEditorContextMenu(at?: { x: number; y: number }): void {
    const sel = editor.selection;
    const from =
      sel.type === "text" && typeof sel.anchor === "number" && typeof sel.head === "number"
        ? Math.min(sel.anchor, sel.head)
        : 0;
    const to =
      sel.type === "text" && typeof sel.anchor === "number" && typeof sel.head === "number"
        ? Math.max(sel.anchor, sel.head)
        : 0;
    const hasSelection = to > from;
    const selectedText = hasSelection ? editor.textBetween(from, to) : "";

    void Menu.popup(
      [
        {
          label: tr("editor.context.cut"),
          disabled: !hasSelection,
          onSelect: () => {
            if (!hasSelection) return;
            void copyTextToClipboard(selectedText);
            editor.dispatch({ steps: [{ stepType: "replace", from, to }] });
            syncEditorToSignals();
            editor.focus();
          },
        },
        {
          label: tr("editor.context.copy"),
          disabled: !hasSelection,
          onSelect: () => {
            if (!hasSelection) return;
            void copyTextToClipboard(selectedText);
            editor.focus();
          },
        },
        {
          label: tr("editor.context.paste"),
          onSelect: () => {
            void Clipboard.readText()
              .then((clip) => {
                if (disposed || !clip) return;
                editor.pasteText(clip);
                syncEditorToSignals();
                editor.focus();
              })
              .catch((err) => reportSilentError("composer.contextMenu.paste", err));
          },
        },
        { type: "separator" },
        {
          label: tr("editor.context.selectAll"),
          disabled: editor.isEmpty,
          onSelect: () => {
            editor.run(selectAll());
            editor.focus();
          },
        },
      ],
      at,
    ).catch((err) => reportSilentError("composer.contextMenu", err));
  }

  effect(() => {
    editor.setEditable(!isDisabled());
  });

  return (
    <View
      onContextMenu={(e) => {
        if (!isDisabled()) openEditorContextMenu(e.pagePosition);
      }}
      style={{ width: "100%" }}
    >
      <RichEditor
        testID={task.main ? "solo-composer-input" : "sidechat-input"}
        editor={editor}
        editable={!isDisabled()}
        placeholder={
          props.variant === "home"
            ? (homeSuggestionPreview() ?? trVars("solo.homePlaceholder", { appTitle: tr("app.title") }))
            : guess()
              ? ""
              : tr("solo.composerContinuePlaceholder")
        }
        showOnlyWhenEditable
        showOnlyCurrent={false}
        onFocus={own(() => {
          focused.set(true);
          if (task.main) composerInputFocused.set(true);
          props.onFocusChange?.(true);
          refreshBackspaceExitFlag();
        })}
        onBlur={own(() => {
          focused.set(false);
          composerComposing.set(false);
          if (task.main) {
            composerInputFocused.set(false);
            markComposerInputBlurred();
          }
          props.onFocusChange?.(false);
          clearKeyBindings();
        })}
        onCompositionChange={own(({ composing }: { composing: boolean }) => composerComposing.set(composing))}
        onPasteFiles={({ paste }) => handlePasteFiles(paste)}
        styles={{
          root: {
            width: "100%",
            minHeight: props.variant === "home" ? 56 : 22,
            maxHeight: 186,
            backgroundColor: "transparent",
            borderWidth: 0,
            // Upstream `.ProseMirror` starts flush with the card's `px-[11px]` padding (`padding-left: 0`).
            paddingHorizontal: 0,
            paddingVertical: 0,
          },
          content: {
            fontSize: FONT["15"],
            lineHeight: 22,
            fontWeight: WEIGHT.normal,
            fontVariant: ["tabular-nums"],
            color: themeColor("chat-input-text", tokens().textPrimary),
            paddingHorizontal: 0,
            paddingVertical: 0,
          },
          placeholder: {
            fontSize: FONT["15"],
            lineHeight: 22,
            color: themeColor("chat-input-placeholder-subtle", tokens().textTertiary),
          },
          caret: {
            color: themeColor("caret-accent", tokens().accentBg),
          },
        }}
      />
      <If when={guess()}>
        {(text) => (
          <View testID="composer-next-prompt" style={{ position: "absolute", left: 0, right: 0, top: 0, height: 22, flexDirection: "row", alignItems: "center", gap: 4, pointerEvents: "box-none" }}>
            <Text style={{ flexShrink: 1, minWidth: 0, pointerEvents: "none", fontSize: FONT["15"], lineHeight: 22, color: themeColor("chat-input-placeholder-subtle", tokens().textTertiary), numberOfLines: 1, textOverflow: "ellipsis" }}>{text()}</Text>
            <Button
              testID="composer-next-prompt-take"
              accessibilityLabel={`${tr("newChat.chatInput.recommendationShortcut")}: ${text()}`}
              onPress={own(takeGuess)}
              style={{ flexShrink: 0, height: 16, minWidth: 22, alignItems: "center", justifyContent: "center", paddingHorizontal: 2, borderRadius: 4, borderWidth: 1, borderColor: themeColor("chat-input-placeholder-subtle", tokens().textTertiary) }}
            >
              <Text style={{ fontSize: FONT["11"], lineHeight: 12, color: themeColor("chat-input-placeholder-subtle", tokens().textTertiary) }}>{tr("newChat.chatInput.recommendationShortcut")}</Text>
            </Button>
          </View>
        )}
      </If>
    </View>
  );
}
