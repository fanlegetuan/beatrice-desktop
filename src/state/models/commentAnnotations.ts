/**
 * [INPUT]:  Text quoted from a comment or description, with the user's remark on it.
 * [OUTPUT]: Annotation type and limits, `normalizeAnnotations` (stored drafts), `hasReplyIntent`,
 *           `isAnnotationSourceChanged`, and `composeAnnotatedReply` — the Markdown sent for a comment with annotations.
 * [POS]:    Pure model of comment annotations (upstream `comments/annotations.ts`) (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export interface CommentAnnotation {
  id: string;
  /** The annotated comment, or `description:<issueId>`. */
  sourceId: string;
  sourceName: string;
  quote: string;
  note: string;
}

export const MAX_ANNOTATIONS = 20;
export const MAX_ANNOTATION_QUOTE_LENGTH = 4000;

export function normalizeAnnotations(raw: unknown): CommentAnnotation[] {
  if (!Array.isArray(raw)) return [];
  const isText = (v: unknown): v is string => typeof v === "string";
  return (raw as Array<Partial<CommentAnnotation> | null>)
    .filter(
      (a): a is CommentAnnotation =>
        Boolean(a) &&
        isText(a!.id) &&
        isText(a!.sourceId) &&
        isText(a!.sourceName) &&
        isText(a!.quote) &&
        Boolean(a!.quote.trim()) &&
        a!.quote.length <= MAX_ANNOTATION_QUOTE_LENGTH &&
        isText(a!.note) &&
        Boolean(a!.note.trim()),
    )
    .map(({ id, sourceId, sourceName, quote, note }) => ({ id, sourceId, sourceName, quote, note }))
    .slice(0, MAX_ANNOTATIONS);
}

/** A quote alone is no message: there has to be text or a remark. */
export function hasReplyIntent(content: string, annotations: readonly CommentAnnotation[]): boolean {
  return Boolean(content.trim()) || annotations.some((a) => Boolean(a.note.trim()));
}

/**
 * Punctuation becomes character entities: it reads the same, while a quoted `mention://` link no longer
 * reaches the server as a mention, so quoting somebody does not call them.
 */
function quoteLine(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/[<>\\`*_[\]{}()#!|~:$+.=-]/g, (char) => `&#${char.charCodeAt(0)};`)
    .replace(/^[ \t]+/, (indent) => {
      let columns = 0;
      for (const char of indent) columns += char === "\t" ? 4 - (columns % 4) : 1;
      return "&nbsp;".repeat(columns);
    });
}

/** Each annotation as a quote and its remark, then the reply itself. A leading `/note` stays first, or it would not count. */
export function composeAnnotatedReply(content: string, annotations: readonly CommentAnnotation[]): string {
  const body = content.trim();
  const noted = annotations.filter((a) => a.note.trim());
  if (noted.length === 0) return body;
  const command = /^\/note(?=\s|$)/i.exec(body)?.[0] ?? "";
  const reply = body.slice(command.length).trim();
  const quotes = noted
    .map((a) => {
      const quoted = a.quote.split(/\r?\n/).map((line) => `> ${quoteLine(line)}`);
      return `${quoted.join("\n")}\n\n${a.note.trim()}`;
    })
    .join("\n\n&nbsp;\n\n");
  const message = [quotes, reply].filter(Boolean).join("\n\n---\n\n");
  return command ? `${command}\n\n${message}` : message;
}

function normalizeQuoteHaystack(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)\n]+\)/g, "$1")
    .replace(/[*_`~=#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Returns true when an annotation's source comment was deleted/missing or its quoted passage no longer appears in the
 * current description/comment text (matching upstream `ReplyAnnotations.tsx` `annotation.sourceChanged`).
 */
export function isAnnotationSourceChanged(
  annotation: Pick<CommentAnnotation, "sourceId" | "quote">,
  issue: {
    id: string;
    description?: string | null;
    comments: readonly { id: string; content: string; deleted_at?: string | null }[];
  },
): boolean {
  const quote = annotation.quote.trim();
  if (!quote) return false;
  let sourceText: string | null = null;
  if (annotation.sourceId === `description:${issue.id}`) {
    sourceText = issue.description ?? "";
  } else {
    const comment = issue.comments.find((c) => c.id === annotation.sourceId);
    if (!comment || Boolean(comment.deleted_at)) return true;
    sourceText = comment.content;
  }
  if (sourceText.includes(quote)) return false;
  if (sourceText.toLowerCase().includes(quote.toLowerCase())) return false;
  const normQuote = normalizeQuoteHaystack(quote);
  if (!normQuote) return true;
  return !normalizeQuoteHaystack(sourceText).includes(normQuote);
}
