/**
 * composerEditorCommands — high-level chip insertion commands that target the
 * mounted `ComposerRichInput` RichEditor bridge of a task (the open one unless named) and fall back
 * cleanly to its draft as text when unmounted.
 */
import { appendQuoteToTextDraft, type ChatQuote } from "../chat/chatQuotesModel";
import { openTaskComposer, type ComposerTask } from "./composerTask";
import {
  formatMentionRef,
  serializeProjectChipText,
  serializeSessionChipText,
  type MentionChipAttrs,
} from "./composerEditorNodesModel";

/** Inserts an atomic MentionChipNode into the live composer (or falls back to serialized text draft). */
export function insertComposerMentionChip(
  attrs: MentionChipAttrs,
  replaceTrigger?: "@" | "/",
  task: ComposerTask = openTaskComposer,
): void {
  const { draft: composerDraft } = task;
  const bridge = task.bridge();
  if (bridge) {
    bridge.insertMentionChip(attrs, replaceTrigger);
    return;
  }
  const cur = composerDraft();
  const wireToken =
    attrs.kind === "slash"
      ? `/${attrs.path}`
      : attrs.kind === "session"
        ? serializeSessionChipText(attrs)
        : attrs.kind === "project"
          ? serializeProjectChipText(attrs)
          : attrs.kind === "dir"
            ? `@${formatMentionRef(`${attrs.path.replace(/\/+$/, "")}/`)}`
            : attrs.kind === "agent"
              ? `@${formatMentionRef(attrs.path.includes("/") ? attrs.path : attrs.path.replace(/\.md$/, ""))}`
              : `@${formatMentionRef(attrs.path)}`;

  if (replaceTrigger === "@") {
    const cleaned = cur.replace(/@[^\s@]*$/, "");
    composerDraft.set(`${cleaned}${wireToken} `);
    return;
  }
  if (replaceTrigger === "/") {
    const existing = cur.trimStart();
    composerDraft.set(
      existing.startsWith("/") ? `${wireToken} ` : `${wireToken} ${existing}`.trimEnd() + " ",
    );
    return;
  }
  const sep = cur && !/\s$/.test(cur) ? " " : "";
  composerDraft.set(`${cur}${sep}${wireToken} `);
}

/** Consumes a leading `/command` token from the live composer (or serialized draft fallback). */
export function consumeComposerSlashTrigger(task: ComposerTask = openTaskComposer): void {
  const bridge = task.bridge();
  if (bridge) {
    bridge.consumeSlashTrigger();
    return;
  }
  const cur = task.draft();
  const cleaned = cur.replace(/^\s*\/[^\s]*\s*/, "");
  task.draft.set(cleaned);
}

/** Appends an atomic ComposerQuoteNode into the live composer (or falls back to encoded quote text). */
export function appendComposerQuoteChip(quote: ChatQuote, task: ComposerTask = openTaskComposer): void {
  const { draft: composerDraft } = task;
  const bridge = task.bridge();
  if (bridge) {
    bridge.appendQuoteChip(quote);
    return;
  }
  composerDraft.set(appendQuoteToTextDraft(composerDraft(), quote));
}

