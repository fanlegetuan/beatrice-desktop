/**
 * [INPUT]:  Markdown to be changed in a form or on a page: the description of an issue or project, what a digital employee is told.
 * [OUTPUT]: `InstructionsField`: the latter in a frame. `RichTextField`: it as it will look, changed in place, with the editor of the comments: mentions, pictures and files that are pasted or
 *           dropped, formulas, HTML, the numbers of issues, tools over a selection. A text that changes elsewhere takes its place while nobody writes here.
 * [POS]:    `src/features/team/`. Upstream: `CommentEditor` with `lists` in `issues/detail/IssueDescription.tsx`, `issues/CreateIssueDialog.tsx`,
 *           `projects/ProjectDescription.tsx`, `components/InstructionsEditor.tsx`.
 */
import { Scroll, View, cleanup, effect, keymap, signal, untracked, type JSX, type ViewStyle } from "nsh";
import { activeSpaceId } from "../../state/appStore";
import { issueOfNumber } from "../../state/issueRefs";
import { RADIUS, SPACE } from "../../theme/scale";
import type { LocalFile } from "../../utils/localFiles";
import { paint } from "../settings/SettingsKit";
import type { SelectionTools } from "./SelectionMenu";
import { CommentEditorView, commentEditorFor, type IssueFinder } from "./commentEditors";
import { createFileDrop } from "./fileDrop";
import { keepsPieces } from "./keptPieces";
import { createMentionPicker } from "./mentionPicker";
import { takeFiles, type UploadPlace, type UploadedTeamAttachment } from "./teamAttachmentUpload";

/** Where files go. Without it none are taken. */
export interface FieldFiles {
  place: () => UploadPlace;
  /** One is in the text. */
  embedded: (file: UploadedTeamAttachment) => unknown;
  /** They are no pictures. */
  beside: (files: LocalFile[]) => void;
}

export interface RichTextFieldProps {
  testID: string;
  value: string;
  onChange: (markdown: string) => void;
  placeholder: string;
  /** Nobody is mentioned in what a digital employee is told. */
  mentions?: boolean;
  /** Left out of the issues to mention. */
  issueId?: () => string;
  files?: FieldFiles;
  /** Some files are on their way into the text. */
  onUploading?: (uploading: boolean) => void;
  /** Return with Ctrl. */
  onSubmit?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** More of them over a selection. */
  tools?: SelectionTools;
  /** Shows a text the editor could only give back as it is written, until the user begins to change it. */
  reading?: (begin: () => void) => JSX.Element;
  autoFocus?: boolean;
  minHeight?: number;
  maxHeight?: number;
  style?: ViewStyle;
}

/** By its number, in the open space. */
const findIssue: IssueFinder = (number) => issueOfNumber(untracked(activeSpaceId), number);

export function RichTextField(props: RichTextFieldProps): JSX.Element {
  /** Another text may need another editor. */
  const made = signal(0);
  return <Each of={[made()]} key={(n) => String(n)}>{(n) => <Field {...props} autoFocus={n() === 0 && Boolean(props.autoFocus)} renew={() => made.set(made() + 1)} />}</Each>;
}

function Field(props: RichTextFieldProps & { renew: () => void }): JSX.Element {
  const focused = signal(false);
  const begun = signal(false);
  /** What was told last, or shown: only another text from outside is taken in. */
  let known = untracked(() => props.value);
  const editor = commentEditorFor(known, untracked(() => props.mentions) === false ? undefined : findIssue);
  // The editor writes some things in another way: that is no change of the user.
  let written = editor.getMarkdown().trim();

  const picker = props.mentions === false ? null : createMentionPicker({ editor, testID: () => `${props.testID}-mention`, focused, issueId: props.issueId, onChange: tell });

  function tell(): void {
    const text = editor.getMarkdown().trim();
    if (text === written) return;
    written = text;
    known = text;
    props.onChange(text);
  }
  const stop = [
    editor.onChange(() => {
      picker?.look();
      tell();
    }),
    editor.onCaret(() => picker?.look()),
  ];
  effect(() => {
    const { value } = props;
    if (value === known) return;
    known = value;
    editor.setContent(value);
    written = editor.getMarkdown().trim();
    if (editor.rich === null || !keepsPieces(value, written)) untracked(() => props.renew());
  });
  effect(() => {
    const uploading = editor.rich !== null && editor.embedding();
    untracked(() => props.onUploading?.(uploading));
  });
  effect(() => {
    if (!focused() || !props.onSubmit) return;
    return keymap.bind(
      "mod+enter",
      () => {
        if (editor.composing) return;
        tell();
        props.onSubmit?.();
      },
      { when: "always", overFocused: true },
    );
  });
  // Return makes a formula of `$$` and code of three backticks.
  const opens = signal(false);
  const look = (): void => void (editor.opens() !== opens() && opens.set(editor.opens()));
  stop.push(editor.onChange(look), editor.onCaret(look));
  effect(() => (focused() && opens() ? keymap.bind("enter", () => void (editor.composing || editor.open()), { when: "always", overFocused: true }) : undefined));

  cleanup(() => {
    tell();
    stop.forEach((off) => off());
    try {
      editor.dispose();
    } catch {
      // Gone already with its view.
    }
  });

  const take = (files: LocalFile[], at?: { x: number; y: number }): void => {
    const to = props.files;
    if (to) takeFiles(files, { place: to.place(), editor: editor.rich ? editor : null, at, embedded: to.embedded, beside: to.beside });
  };
  const drop = createFileDrop(take, () => props.files !== undefined);

  const field = (): JSX.Element => (
    <View {...(props.files ? drop.listen : {})} style={{ position: "relative", minWidth: 0, ...props.style }}>
      {drop.frame()}
      <CommentEditorView
        testID={props.testID}
        editor={editor}
        placeholder={props.placeholder}
        autoFocus={begun() || Boolean(props.autoFocus)}
        tools={props.tools}
        onFocus={() => {
          focused.set(true);
          props.onFocus?.();
        }}
        onBlur={() => {
          focused.set(false);
          tell();
          props.onBlur?.();
        }}
        onComposing={() => {}}
        onFiles={props.files ? (files) => take(files) : undefined}
        style={{ minHeight: props.minHeight ?? 72, ...(props.maxHeight ? { maxHeight: props.maxHeight } : {}) }}
      />
      {picker?.popup()}
    </View>
  );
  return (
    <If when={editor.rich === null && !begun() ? props.reading : null} else={field()}>
      {(reading) => reading()(() => begun.set(true))}
    </If>
  );
}

/** What a digital employee, a squad or an automation is told: in a frame, as high as it needs from `height` on. */
export function InstructionsField(props: Pick<RichTextFieldProps, "testID" | "value" | "onChange" | "placeholder" | "mentions" | "autoFocus"> & { height: number }): JSX.Element {
  return (
    <Scroll style={{ width: "100%", maxHeight: Math.max(480, props.height), borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated() }} contentStyle={{ paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}>
      <RichTextField testID={props.testID} value={props.value} onChange={props.onChange} placeholder={props.placeholder} mentions={props.mentions ?? false} autoFocus={props.autoFocus} minHeight={props.height} />
    </Scroll>
  );
}
