/**
 * [INPUT]:  The open task, or a side chat beside it.
 * [OUTPUT]: `ComposerTask`: whose message a composer writes: its draft, its open menus, its editor and how it is sent.
 *           `ComposerTaskOf` reads it in a component of the composer (once, while it renders); without a provider it is the open task's.
 *           `sideComposer`: that of a side chat, the same one for as long as it is asked for.
 * [POS]:    `src/components/new-chat/`. Upstream shows the whole conversation view again for a side chat (`plugins/side-chat/index.tsx`).
 */
import { context, signal, type Signal } from "nsh";
import type { RichNodeJSON } from "nsh/base";
import {
  activeSession,
  activeSessionId,
  activeStreamingSessionIds,
  activeWorkspace,
  composerComposing,
  isStreaming,
  sendSoloMessage,
  sessions,
  workspaces,
} from "../../state/appStore";
import { composerAttachments, composerDocJson, composerDraft, composerHasAtomChips, draftOfTask } from "../../state/composerDraftStore";
import { composerExtraDirsOpen, composerMentionOpen, composerPaletteFocusIndex, composerSlashOpen } from "../../state/m3Store";
import { queueEditOf } from "../../state/soloInteractionStore";
import { registerAccountResetHook } from "../../state/app/coreSignals";
import type { ComposerAttachment, SoloSessionItem, SoloWorkspaceItem } from "../../transport/types";
import { getActiveComposerEditorBridge, registerComposerEditorBridge, type ComposerEditorBridge } from "./composerEditorBus";

export type FollowUpDelivery = "queue" | "steer";

export interface ComposerTask {
  /** The open task's: it takes part in what goes on around it (focus asked for from elsewhere, shortcuts). */
  main: boolean;
  id: () => string;
  session: () => SoloSessionItem | null;
  workspace: () => SoloWorkspaceItem | null;
  running: () => boolean;
  /** A queued message is changed here, rather than a new one written; `send` saves it. */
  editing: () => boolean;
  draft: Signal<string>;
  docJson: Signal<RichNodeJSON | null>;
  hasAtomChips: Signal<boolean>;
  attachments: Signal<ComposerAttachment[]>;
  slashOpen: Signal<boolean>;
  mentionOpen: Signal<boolean>;
  plusOpen: Signal<boolean>;
  focusIndex: Signal<number>;
  /** An input method is at work. */
  composing: Signal<boolean>;
  /** Without a text: what the draft holds. */
  send: (text?: string, delivery?: FollowUpDelivery) => void;
  /** The mounted editor; what it returns takes it back. */
  mount: (bridge: ComposerEditorBridge) => () => void;
  bridge: () => ComposerEditorBridge | null;
}

export const openTaskComposer: ComposerTask = {
  main: true,
  id: activeSessionId,
  session: activeSession,
  workspace: activeWorkspace,
  running: isStreaming,
  editing: () => queueEditOf(activeSessionId()) !== null,
  draft: composerDraft,
  docJson: composerDocJson,
  hasAtomChips: composerHasAtomChips,
  attachments: composerAttachments,
  slashOpen: composerSlashOpen,
  mentionOpen: composerMentionOpen,
  plusOpen: composerExtraDirsOpen,
  focusIndex: composerPaletteFocusIndex,
  composing: composerComposing,
  send: (text, delivery) => void sendSoloMessage(text, { fromComposer: true, ...(delivery ? { delivery } : {}) }),
  mount: registerComposerEditorBridge,
  bridge: getActiveComposerEditorBridge,
};

export const ComposerTaskOf = context<ComposerTask>(openTaskComposer);

const side = new Map<string, ComposerTask>();
registerAccountResetHook(() => side.clear());

export function sideComposer(chatId: string, send: (chatId: string, text?: string, delivery?: FollowUpDelivery) => void): ComposerTask {
  const known = side.get(chatId);
  if (known) return known;
  let editor: ComposerEditorBridge | null = null;
  const session = () => sessions().find((other) => other.id === chatId) ?? null;
  const made: ComposerTask = {
    main: false,
    id: () => chatId,
    session,
    workspace: () => workspaces().find((folder) => folder.id === session()?.workspaceId) ?? null,
    running: () => Boolean(activeStreamingSessionIds()[chatId]),
    editing: () => queueEditOf(chatId) !== null,
    ...draftOfTask(() => chatId),
    slashOpen: signal(false),
    mentionOpen: signal(false),
    plusOpen: signal(false),
    focusIndex: signal(0),
    composing: signal(false),
    send: (text, delivery) => send(chatId, text, delivery),
    mount(bridge) {
      editor = bridge;
      return () => {
        if (editor === bridge) editor = null;
      };
    },
    bridge: () => editor,
  };
  side.set(chatId, made);
  return made;
}

export const forgetSideComposer = (chatId: string): void => void side.delete(chatId);
