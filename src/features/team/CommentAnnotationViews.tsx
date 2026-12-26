/**
 * [INPUT]:  Rendered comment / description text, and the draft its annotations belong to.
 * [OUTPUT]: `AnnotatableText` — select text, write a remark, and it joins the draft; `createRemark` — the remark by itself, for text selected
 *           elsewhere; `AnnotationList` —
 *           the draft's annotations above the comment box, to edit or remove; `annotationSubmitRequest` —
 *           the draft the comment box should send right away.
 * [POS]:    Annotation UI of the issue discussion (`src/features/team/`).
 *           Upstream floats its toolbar over the selection; here it opens under the text.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, signal, Text, View, type JSX, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { SelectableMenu } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  MAX_ANNOTATION_QUOTE_LENGTH,
  MAX_ANNOTATIONS,
  type CommentAnnotation,
} from "./commentAnnotations";
import { DialogButton } from "./DialogControls";
import { getCommentAnnotations, setCommentAnnotations } from "./issueDetailModel";
import { TeamMarkdown } from "./TeamMarkdown";

export const annotationSubmitRequest = signal<string | null>(null);

/** Pressing the button drops the selection first; the button must still be there to take the press. */
const SELECTION_LINGER_MS = 300;

function noteInputStyle() {
  const tokens = activeTheme().tokens;
  return {
    minHeight: 52,
    paddingHorizontal: SPACE["2"],
    paddingVertical: SPACE["1.5"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: themeColor("chat-input-border", tokens.chatInputBorder),
    backgroundColor: themeColor("chat-input-bg", tokens.chatInputBg),
    fontSize: FONT["13"],
    color: themeColor("text-primary", tokens.textPrimary),
  };
}

function Quote(props: { text: string }) {
  const tokens = () => activeTheme().tokens;
  return (
    <View style={{ borderLeftWidth: 2, borderColor: themeColor("border-default", tokens().borderDefault), paddingLeft: SPACE["2"] }}>
      <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 4, textOverflow: "ellipsis" }}>
        {props.text}
      </Text>
    </View>
  );
}

interface RemarkPlace {
  sourceId: string;
  sourceName: string;
  draftKey: () => string;
  /** Brings the comment box to the draft the annotation went to. */
  onAdded?: () => void;
}

/** `begin` a remark on some words; `view` is where it is written. */
export function createRemark(props: RemarkPlace) {
  const tokens = () => activeTheme().tokens;
  const quote = signal<string | null>(null);
  const note = signal("");
  const error = signal("");
  const noteRef = signal<ViewRef | null>(null);

  function begin(text: string): void {
    error.set("");
    if (!text) return;
    const existing = getCommentAnnotations(props.draftKey());
    if (text.length > MAX_ANNOTATION_QUOTE_LENGTH) {
      error.set(trVars("team.annotation.quoteLimit", { count: MAX_ANNOTATION_QUOTE_LENGTH }));
      return;
    }
    const same = existing.find((a) => a.sourceId === props.sourceId && a.quote === text);
    if (!same && existing.length >= MAX_ANNOTATIONS) {
      error.set(trVars("team.annotation.countLimit", { count: MAX_ANNOTATIONS }));
      return;
    }
    quote.set(text);
    note.set(same?.note ?? "");
    setTimeout(() => noteRef()?.focus(), 0);
  }

  function close(): void {
    quote.set(null);
    note.set("");
  }

  function save(sendDraft: boolean): void {
    const text = quote();
    const remark = note().trim();
    if (!text || !remark) return;
    const key = props.draftKey();
    const existing = getCommentAnnotations(key);
    const same = existing.find((a) => a.sourceId === props.sourceId && a.quote === text);
    const added: CommentAnnotation = {
      id: `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      sourceId: props.sourceId,
      sourceName: props.sourceName,
      quote: text,
      note: remark,
    };
    void setCommentAnnotations(
      key,
      same ? existing.map((a) => (a === same ? { ...a, note: remark } : a)) : [...existing, added],
    );
    close();
    props.onAdded?.();
    if (sendDraft) annotationSubmitRequest.set(key);
  }

  const view = (): JSX.Element => (
    <>
      <If when={Boolean(error())}>
        <Text testID="team-annotation-error" style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
          {error()}
        </Text>
      </If>
      <If when={quote()}>
        {(text) => (
          <View
            testID="team-annotation-editor"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.modifiers?.control || e.modifiers?.platform)) save(true);
              else if (e.key === "Escape") close();
            }}
            style={{
              gap: SPACE["1.5"],
              padding: SPACE["2.5"],
              borderRadius: RADIUS.lg,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            }}
          >
            <Quote text={text()} />
            <Input
              autoCorrect={false}
              ref={(node) => noteRef.set(node)}
              testID="team-annotation-note"
              multiline
              value={note()}
              placeholder={tr("team.annotation.notePlaceholder")}
              onChange={({ value }) => note.set(value)}
              style={noteInputStyle()}
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: SPACE["1.5"] }}>
              <DialogButton testID="team-annotation-cancel" label={tr("common.cancel")} onPress={close} />
              <DialogButton testID="team-annotation-send" disabled={!note().trim()} label={tr("team.annotation.sendDraft")} onPress={() => save(true)} />
              <DialogButton testID="team-annotation-save" primary disabled={!note().trim()} label={tr("team.annotation.confirmAdd")} onPress={() => save(false)} />
            </View>
          </View>
        )}
      </If>
    </>
  );
  return { begin, view, writing: () => quote() !== null, clear: () => error.set("") };
}

export function AnnotatableText(props: RemarkPlace & {
  content: string;
  imageLayout?: "thumbnails" | "full";
  addLabel: string;
  enabled: boolean;
  highlightQuery?: string;
  /** What a right click offers, beside copying what is selected; without it the system's menu. */
  menu?: () => JSX.Element;
}) {
  const tokens = () => activeTheme().tokens;
  const selected = signal("");
  const remark = createRemark(props);
  let clearTimer: ReturnType<typeof setTimeout> | null = null;
  const sourceAnnotations = () =>
    getCommentAnnotations(props.draftKey())
      .map((a, idx) => ({ a, index: idx + 1 }))
      .filter(({ a }) => a.sourceId === props.sourceId)
      .map(({ a, index }) => ({ index, quote: a.quote }));
  const stopClearing = () => {
    if (clearTimer !== null) clearTimeout(clearTimer);
    clearTimer = null;
  };
  cleanup(stopClearing);

  function handleSelection({ text, dragging }: { text: string; dragging: boolean }): void {
    if (dragging || !props.enabled) return;
    stopClearing();
    if (text.trim()) {
      selected.set(text.trim());
      remark.clear();
    } else {
      clearTimer = setTimeout(() => {
        clearTimer = null;
        selected.set("");
        remark.clear();
      }, SELECTION_LINGER_MS);
    }
  }

  function start(): void {
    stopClearing();
    remark.begin(selected());
    if (remark.writing()) selected.set("");
  }

  return (
    <View style={{ gap: SPACE["1.5"], width: "100%", minWidth: 0 }}>
      <If
        when={props.menu}
        else={
          <TeamMarkdown
            content={props.content}
            imageLayout={props.imageLayout}
            highlightQuery={props.highlightQuery}
            annotations={sourceAnnotations()}
            onSelectionChange={handleSelection}
          />
        }
      >
        {(menu) => (
          <SelectableMenu testID={`team-text-menu-${props.sourceId}`} menu={menu()} onSelectionChange={handleSelection} style={{ width: "100%", minWidth: 0 }}>
            <TeamMarkdown
              content={props.content}
              imageLayout={props.imageLayout}
              highlightQuery={props.highlightQuery}
              annotations={sourceAnnotations()}
            />
          </SelectableMenu>
        )}
      </If>
      <If when={Boolean(selected()) && !remark.writing()}>
        <Button
          testID={`team-annotation-add-${props.sourceId}`}
          onPress={start}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            alignSelf: "flex-start",
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1"],
            height: 26,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          }}
        >
          <Icon name="message-square-plus" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>{props.addLabel}</Text>
        </Button>
      </If>
      {remark.view()}
    </View>
  );
}

export function AnnotationList(props: {
  draftKey: () => string;
  disabled: boolean;
  isSourceChanged?: (annotation: CommentAnnotation) => boolean;
  onRevealSource?: (annotation: CommentAnnotation) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);
  const editingId = signal<string | null>(null);
  const note = signal("");
  const list = () => getCommentAnnotations(props.draftKey());
  const save = () => {
    const remark = note().trim();
    if (!remark) return;
    void setCommentAnnotations(
      props.draftKey(),
      list().map((a) => (a.id === editingId() ? { ...a, note: remark } : a)),
    );
    editingId.set(null);
  };
  return (
    <If when={list().length > 0}>
      <View testID="team-annotation-list" style={{ gap: SPACE["1.5"] }}>
        <Button
          testID="team-annotation-count"
          accessibilityState={{ expanded: open() }}
          onPress={() => open.set(!open())}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: SPACE["1"], height: 24, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md }}
        >
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {trVars("team.annotation.count", { count: list().length })}
          </Text>
        </Button>
        <If when={open()}>
          <Each of={list()} key={(a) => a.id}>
            {(a, index) => {
              const changed = () => Boolean(props.isSourceChanged?.(a()));
              return (
                <View testID={`team-annotation-item-${index()}`} style={{ flexDirection: "row", gap: SPACE["1.5"], paddingHorizontal: SPACE["2"] }}>
                  <Button
                    testID={`team-annotation-reveal-badge-${index()}`}
                    accessibilityLabel={a().sourceName}
                    disabled={!props.onRevealSource}
                    onPress={() => props.onRevealSource?.(a())}
                    hoverStyle={props.onRevealSource ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) } : undefined}
                    style={{ minWidth: 20, height: 18, paddingHorizontal: 4, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", backgroundColor: themeColor("surface-chip", tokens().surfaceChip), flexShrink: 0 }}
                  >
                    <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {`#${index() + 1}`}
                    </Text>
                  </Button>
                  <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
                    <If when={Boolean(props.onRevealSource)} else={<Quote text={a().quote} />}>
                      <Button
                        testID={`team-annotation-reveal-${index()}`}
                        accessibilityLabel={a().sourceName}
                        onPress={() => props.onRevealSource?.(a())}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{ width: "100%", alignItems: "stretch", borderRadius: RADIUS.sm, paddingVertical: 1 }}
                      >
                        <Quote text={a().quote} />
                      </Button>
                    </If>
                    <If when={changed()}>
                      <Text testID={`team-annotation-source-changed-${index()}`} style={{ fontSize: FONT["11"], color: themeColor("warning-fg", tokens().warning) }}>
                        {tr("team.annotation.sourceChanged")}
                      </Text>
                    </If>
                    <If
                      when={editingId() === a().id}
                      else={
                        <Button
                          testID={`team-annotation-edit-${index()}`}
                          accessibilityLabel={trVars("team.annotation.edit", { number: index() + 1 })}
                          disabled={props.disabled}
                          onPress={() => {
                            note.set(a().note);
                            editingId.set(a().id);
                          }}
                          style={{ alignItems: "flex-start" }}
                        >
                          <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-primary", tokens().textPrimary) }}>{a().note}</Text>
                        </Button>
                      }
                    >
                      <Input autoCorrect={false} testID="team-annotation-edit-note" multiline value={note()} onChange={({ value }) => note.set(value)} style={noteInputStyle()} />
                      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["1.5"] }}>
                        <DialogButton testID="team-annotation-edit-cancel" label={tr("common.cancel")} onPress={() => editingId.set(null)} />
                        <DialogButton testID="team-annotation-edit-save" primary disabled={!note().trim()} label={tr("team.annotation.save")} onPress={save} />
                      </View>
                    </If>
                  </View>
                  <Button
                    testID={`team-annotation-remove-${index()}`}
                    accessibilityLabel={trVars("team.annotation.remove", { number: index() + 1 })}
                    disabled={props.disabled}
                    onPress={() => void setCommentAnnotations(props.draftKey(), list().filter((x) => x.id !== a().id))}
                    style={{ alignSelf: "flex-start", padding: SPACE["1"] }}
                  >
                    <Icon name="x" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </Button>
                </View>
              );
            }}
          </Each>
        </If>
      </View>
    </If>
  );
}
