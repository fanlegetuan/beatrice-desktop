/**
 * [INPUT]:  A text of something that is kept elsewhere, and how it is saved.
 * [OUTPUT]: `AutosavedText`: a `RichTextField` that saves by itself: once nothing was typed for a while, on Return with Ctrl, and as it goes. What
 *           is on the server is taken in while nothing here waits to be saved; if both changed, the user chooses.
 * [POS]:    `src/features/team/`, for the descriptions of issues and projects. Make a new one for another thing: it saves to the one it was made
 *           for, also after the page went on. Upstream: the saving in `issues/detail/IssueDescription.tsx`, `projects/ProjectDescription.tsx`.
 */
import { View, cleanup, linkedSignal, signal, untracked, type JSX, type Signal } from "nsh";
import { tr } from "../../i18n";
import { showToast } from "../../components/ui";
import { reportSilentError } from "../../state/diagnosticsStore";
import { SPACE } from "../../theme/scale";
import { messageOf } from "../../utils/errors";
import { RevisionConflictCompare } from "./IssueHeaderOverlays";
import { RichTextField, type RichTextFieldProps } from "./RichTextField";

/** As upstream. */
const PAUSE_MS = 1500;

export function AutosavedText(
  props: Omit<RichTextFieldProps, "onChange" | "onSubmit"> & {
    /** `base`: what it was when the change began. Answers with the text on the server if that is another one by now. */
    save: (text: string, base: string) => Promise<string | null>;
  },
): JSX.Element {
  let base = untracked(() => props.value);
  let textInit = false;
  const text: Signal<string> = linkedSignal<string>(() => {
    const { value } = props;
    if (!textInit) {
      textInit = true;
      base = value;
      return value;
    }
    if (value === base || untracked(text) !== base) return untracked(text);
    base = value;
    return value;
  });
  const conflict = signal<string | null>(null);
  const { save: send } = props;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let gone = false;
  let turn: Promise<void> = Promise.resolve();

  function save(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    turn = turn.then(async () => {
      const next = untracked(text);
      if (next === base || untracked(conflict) !== null) return;
      try {
        const other = await send(next, base);
        if (other === null) base = next;
        else if (gone) showToast({ title: tr("team.detail.saveFailed"), tone: "error" });
        else conflict.set(other);
      } catch (err) {
        reportSilentError("team.autosave", err);
        showToast({ title: `${tr("team.detail.saveFailed")}: ${messageOf(err)}`, tone: "error" });
      }
    });
  }
  function change(next: string): void {
    text.set(next);
    if (timer !== null) clearTimeout(timer);
    // The field tells its last words as it goes.
    if (gone) save();
    else timer = setTimeout(save, PAUSE_MS);
  }
  cleanup(() => {
    gone = true;
    if (timer !== null) save();
  });

  return (
    <View style={{ gap: SPACE["2"] }}>
      <RichTextField
        testID={props.testID}
        value={text()}
        onChange={change}
        onSubmit={save}
        placeholder={props.placeholder}
        issueId={props.issueId}
        files={props.files}
        autoFocus={props.autoFocus}
        minHeight={props.minHeight}
        maxHeight={props.maxHeight}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
        tools={props.tools}
        reading={props.reading}
        style={props.style}
      />
      <If when={conflict()}>
        {(server) => (
          <RevisionConflictCompare
            field="description"
            serverValue={server()}
            localValue={text()}
            onUseServer={() => {
              base = server();
              text.set(base);
              conflict.set(null);
            }}
            onKeepLocal={() => {
              base = server();
              conflict.set(null);
              save();
            }}
          />
        )}
      </If>
    </View>
  );
}
