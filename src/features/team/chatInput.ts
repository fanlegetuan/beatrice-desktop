/**
 * [INPUT]:  The box a chat message is written in, and what sends it.
 * [OUTPUT]: `createChatInput`: Return sends it or, if so chosen in the settings, Return with Ctrl does and Return alone begins a line; files that are
 *           pasted are handed over, and so is a very long text, as a file.
 * [POS]:    `src/features/team/`, for `EmployeeChatView.tsx` and `TeamChatWindowPanels.tsx`. Upstream: `onKeyDown`, `onFiles` in `chat/ChatComposer.tsx`.
 */
import { effect, keymap, signal, type InputRef, type PasteEvent, type SubmitBehavior } from "nsh";
import { showToast } from "../../components/ui";
import { composerSendKey } from "../../state/m3Store";
import { messageOf } from "../../utils/errors";
import { pastedFiles, pastedText, type LocalFile } from "../../utils/localFiles";

/** As upstream (`PASTE_AS_FILE_THRESHOLD`). */
const LONGEST_TEXT = 4000;

export function createChatInput(to: { send: () => void; composing: () => boolean; /** Whether they went along. */ files: (files: LocalFile[]) => Promise<boolean> }) {
  const focused = signal(false);
  let input: InputRef | null = null;
  effect(() => (focused() ? keymap.bind("mod+enter", () => void (to.composing() || to.send()), { when: "always", overFocused: true }) : undefined));
  return {
    focus: (on: boolean): void => focused.set(on),
    submitBehavior: (): SubmitBehavior => (composerSendKey() === "enter" ? "submit" : "newline"),
    ref: (node: InputRef | null): void => void (input = node),
    /** For `pasteBehavior`: what is pasted goes in here, not by itself. */
    pasteBehavior: "report" as const,
    onPaste: (paste: PasteEvent): void => {
      if (paste.files.length + paste.tooLarge.length + paste.uris.length > 0) {
        pastedFiles(paste).then(
          (files) => files.length > 0 && void to.files(files),
          (err) => showToast({ title: messageOf(err), tone: "error" }),
        );
        return;
      }
      const { text } = paste;
      if (text.length <= LONGEST_TEXT) return input?.insertText(text);
      // It is nowhere else: what cannot be sent stays here.
      void to.files([pastedText(text)]).then((sent) => sent || input?.insertText(text));
    },
  };
}
