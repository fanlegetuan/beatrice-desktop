/**
 * Dynamic, message-scoped geometry extractor for NSH Solo chat snapshots (Round 20 §3 / v6).
 *
 * Eliminates hardcoded reply text and `"1." / "2." / "3."` marker lookups:
 *   - Discovers intro paragraph, ordered/unordered lists (including 2-/3-digit markers `10.`, `99.`, `100.`,
 *     nested depth 0/1/2+, and multi-paragraph replies), and code blocks directly from each visible
 *     assistant message's parsed rendered segments.
 *   - Separates semantic `textStartX` (content start X), `markerBox` / `markerRightX` (NSH marker widget),
 *     and `indentFromIntroPt` (`textStartX - introParagraphBox.x`) so both Electron and NSH compare
 *     the exact same semantic objects.
 */

export interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RenderedSegmentLike {
  kind?: string;
  text?: string;
  excerpt?: string;
  marker?: string;
  ordered?: boolean;
  depth?: number;
}

export interface DynamicOrderedListItem {
  index: number;
  marker: string;
  depth: number;
  ordered: boolean;
  topY: number | null;
  textStartX: number | null;
  markerRightX: number | null;
  markerBox: (BoxRect & { rightX: number }) | null;
  markerBoxExposed: boolean;
}

export type IntroParagraphStatus = "present" | "scrolled_offscreen" | "structurally_absent";

export interface DynamicSoloGeometryMeta {
  rawMessageLines?: readonly (readonly string[])[];
  headingTexts?: readonly (readonly string[])[];
  taskTexts?: readonly (readonly string[])[];
  codeTexts?: readonly (readonly string[])[];
}

export interface DynamicSoloGeometry {
  introParagraphBox?: BoxRect;
  introParagraphStatus?: IntroParagraphStatus;
  introParagraphReason?: string;
  firstHeadingBox?: BoxRect;
  orderedList?: {
    listStartX: number;
    indentFromIntroPt?: number;
    markerBoxExposed: boolean;
    items: DynamicOrderedListItem[];
  };
  codeBlockBox?: BoxRect;
  codeBlockWrappedLineCount?: number;
}

function r3(n: number): number {
  return Number(n.toFixed(3));
}

function normMatch(s: string): string {
  return s.replace(/[\u200B\uFFFC\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
}

export function extractDynamicSoloGeometry(
  layoutOf: (selector: string) => BoxRect | null,
  visibleMessageRoles: readonly string[],
  visibleMessageSegments: readonly unknown[],
  isRailCompact: boolean,
  meta?: DynamicSoloGeometryMeta,
): DynamicSoloGeometry {
  const out: DynamicSoloGeometry = {};

  // Walk visible assistant messages in render order to locate the first real <p> intro,
  // first heading (kept distinct from <p> so heading-only messages never fabricate introParagraphBox),
  // and list items dynamically.
  let introBox: BoxRect | null = null;
  let introStatus: IntroParagraphStatus | undefined;
  let introReason: string | undefined;
  let firstHeadingBox: BoxRect | null = null;
  const collectedItems: DynamicOrderedListItem[] = [];

  for (let mIdx = 0; mIdx < visibleMessageRoles.length; mIdx += 1) {
    if (visibleMessageRoles[mIdx] !== "assistant") continue;
    const rawSegs = visibleMessageSegments[mIdx];
    if (!Array.isArray(rawSegs)) continue;
    const segs = rawSegs as RenderedSegmentLike[];

    const msgHeadings = (meta?.headingTexts?.[mIdx] ?? []).map((h) => h.trim()).filter(Boolean);
    const headingNormSet = new Set(msgHeadings.map(normMatch));
    const taskNormSet = new Set((meta?.taskTexts?.[mIdx] ?? []).map(normMatch).filter(Boolean));
    const codeNormSet = new Set((meta?.codeTexts?.[mIdx] ?? []).map(normMatch).filter(Boolean));
    const listItemNormSet = new Set(
      segs
        .filter((s) => s.kind === "list_item" || s.kind === "task_item")
        .map((s) => normMatch(String(s.text ?? s.excerpt ?? "")))
        .filter(Boolean),
    );

    if (!firstHeadingBox && msgHeadings.length > 0) {
      for (const h of msgHeadings) {
        const hb = layoutOf(h) ?? layoutOf(`text:${h}`);
        if (hb) {
          firstHeadingBox = hb;
          break;
        }
      }
    }

    if (!introBox && introStatus === undefined) {
      const rawLines = meta?.rawMessageLines?.[mIdx];
      if (Array.isArray(rawLines) && rawLines.length > 0) {
        // Inspect rendered lines of this assistant message in order, skipping headings, checkboxes,
        // task items, list markers/items, and code blocks to locate the first true <p> paragraph.
        let foundParagraphCandidate = false;
        for (const rawLine of rawLines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (/^[✓✔☐☑•◦▪-]$/.test(line) || /^\d+\.$/.test(line)) continue;
          const norm = normMatch(line);
          if (headingNormSet.has(norm)) continue;
          if (taskNormSet.has(norm)) continue;
          if (codeNormSet.has(norm)) continue;
          if (listItemNormSet.has(norm)) continue;
          // Stop scanning once a code block or task list starts if no paragraph preceded it
          foundParagraphCandidate = true;
          const candidate = layoutOf(line) ?? layoutOf(`text:${line}`);
          if (candidate) {
            introBox = candidate;
            introStatus = "present";
            break;
          }
        }
        if (!introBox) {
          if (!foundParagraphCandidate) {
            introStatus = "structurally_absent";
            introReason = "First visible assistant message contains zero <p> paragraph blocks (only heading/task/list/code blocks)";
          } else {
            introStatus = "scrolled_offscreen";
            introReason = "Paragraph candidate exists in assistant message but did not resolve to a rendered layout box";
          }
        }
      } else {
        for (const seg of segs) {
          const segText =
            typeof seg.text === "string" && seg.text.trim().length > 0
              ? seg.text.trim()
              : typeof seg.excerpt === "string" && seg.excerpt.trim().length > 0
                ? seg.excerpt.trim()
                : "";
          if (seg.kind === "prose" && segText && !headingNormSet.has(normMatch(segText))) {
            const candidate = layoutOf(segText) ?? layoutOf(`text:${segText}`);
            if (candidate) {
              introBox = candidate;
              introStatus = "present";
              break;
            }
          }
        }
      }
    }

    if (collectedItems.length === 0) {
      const listSegs = segs.filter((s) => s.kind === "list_item" && typeof s.marker === "string" && s.marker.trim());
      // Prefer top-level ordered list items first when an ordered list exists; include nested items in order.
      const hasOrdered = listSegs.some((s) => s.ordered === true);
      const targetSegs = hasOrdered
        ? listSegs.filter((s) => s.ordered === true || (typeof s.depth === "number" && s.depth > 0))
        : listSegs;

      const seenMarkers = new Set<string>();
      for (let i = 0; i < targetSegs.length; i += 1) {
        const seg = targetSegs[i];
        const marker = String(seg.marker ?? "").trim();
        const depth = typeof seg.depth === "number" ? seg.depth : 0;
        const ordered = Boolean(seg.ordered);

        // If a marker string repeats (e.g. multiple "•" bullets), avoid ambiguous single-string selector;
        // fall back to item text node layout when available.
        const markerUnique = !seenMarkers.has(marker) && targetSegs.filter((t) => String(t.marker ?? "").trim() === marker).length === 1;
        seenMarkers.add(marker);

        const mBox = markerUnique ? layoutOf(marker) : null;
        const textPrefix =
          typeof seg.text === "string" && seg.text.trim()
            ? seg.text.trim()
            : typeof seg.excerpt === "string"
              ? seg.excerpt.trim()
              : "";
        const tBox = textPrefix ? (layoutOf(textPrefix) ?? layoutOf(`text:${textPrefix}`)) : null;

        const markerRight = mBox ? r3(mBox.x + mBox.width) : null;
        const textStartX = tBox ? r3(tBox.x) : markerRight;
        const topY = mBox ? r3(mBox.y) : tBox ? r3(tBox.y) : null;

        if (topY !== null || textStartX !== null) {
          collectedItems.push({
            index: i + 1,
            marker,
            depth,
            ordered,
            topY,
            textStartX,
            markerRightX: markerRight,
            markerBox: mBox ? { ...mBox, rightX: markerRight as number } : null,
            markerBoxExposed: Boolean(mBox),
          });
        }
      }
    }
  }

  if (introBox) {
    out.introParagraphBox = introBox;
  }
  if (introStatus) {
    out.introParagraphStatus = introStatus;
  }
  if (introReason) {
    out.introParagraphReason = introReason;
  }
  if (firstHeadingBox) {
    out.firstHeadingBox = firstHeadingBox;
  }

  if (collectedItems.length > 0) {
    const firstWithX = collectedItems.find((it) => typeof it.textStartX === "number");
    if (firstWithX && typeof firstWithX.textStartX === "number") {
      const listStartX = firstWithX.textStartX;
      out.orderedList = {
        listStartX,
        ...(introBox ? { indentFromIntroPt: r3(listStartX - introBox.x) } : {}),
        markerBoxExposed: collectedItems.every((it) => it.markerBoxExposed),
        items: collectedItems,
      };
    }
  }

  const cbBox = layoutOf("id:markdown-code-block");
  const cbTextBox = layoutOf("id:markdown-code-block-text");
  if (cbBox) {
    out.codeBlockBox = cbBox;
    if (cbTextBox) {
      const lineH = isRailCompact ? 19.5 : 21;
      out.codeBlockWrappedLineCount = Math.max(1, Math.round(cbTextBox.height / lineH));
    }
  }

  return out;
}
