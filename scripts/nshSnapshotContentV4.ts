/**
 * Pure, runtime-agnostic SHA-256 + v4 content canonicalizers for `scripts/nshSnapshotV2.ts`.
 *
 * Mirrors `visual-regression/scripts/collector-parsers.mjs` and the Electron DOM v4 collector
 * (`visual-regression/scripts/r7-matched-state-electron.py`) byte-for-byte so natural prose
 * line-wrapping yields identical SHA-256 hashes while ANY mid-paragraph substitution, block
 * reorder, duplicate/dropped block, list-item reorder, task checkbox flip, or code/diff
 * indentation change produces a distinct hash.
 */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8Bytes(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const lo = str.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (lo - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

/** Standard synchronous FIPS-180-4 SHA-256 hex digest (works identically in QuickJS, Node, and browsers). */
export function sha256Hex(input: string): string {
  const data = utf8Bytes(input);
  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;
  const paddedLen = (((data.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, "0"))
    .join("");
}

export interface RawBlockInput {
  type:
    | "heading"
    | "paragraph"
    | "blockquote"
    | "list_item"
    | "task_item"
    | "code"
    | "table"
    | "diff"
    | "mermaid"
    | "image";
  ordered?: boolean;
  depth?: number;
  checked?: boolean;
  text: string;
}

export interface RenderedBlockV4 {
  type: RawBlockInput["type"];
  ordered?: boolean;
  depth?: number;
  checked?: boolean;
  length: number;
  sha256: string;
  excerpt: string;
}

export function mergeInlineCodePlaceholders(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    let cur = String(lines[i] ?? "");
    if (cur.includes("\uFFFC")) {
      cur = cur.replace(/\uFFFC+/g, (run) => {
        const parts: string[] = [];
        for (let k = 0; k < run.length && i + 1 < lines.length; k += 1) {
          i += 1;
          parts.push(String(lines[i] ?? "").trim());
        }
        return parts.join(" ");
      });
    }
    out.push(cur);
  }
  return out;
}

export function canonicalizeProseText(linesOrText: string | readonly string[]): string {
  const rawLines = Array.isArray(linesOrText)
    ? mergeInlineCodePlaceholders(linesOrText)
    : String(linesOrText ?? "").split(/\r?\n/);
  const filtered = rawLines
    .flatMap((l) => String(l ?? "").split(/\r?\n/))
    .map((l) => l.replace(/[\u200B-\u200D\uFEFF\uFFFC]/g, "").trim())
    .filter((l) => Boolean(l) && !/^(刚刚|\d+\s*(秒前|分钟前|小时前)|[1-9]\d*\.|[•◦▪✓☑☐])$/.test(l));
  let s = filtered.join(" ").replace(/\s+/g, " ").trim();
  s = s
    .replace(/\s+([。，、；：！？）】》」』])/g, "$1")
    .replace(/([。，、；：！？）】》」』])\s+/g, "$1")
    .replace(/([（【《「『])\s+/g, "$1")
    .replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "$1");
  return s;
}

export function canonicalizeCodeText(rawCode: string): string {
  const normalized = String(rawCode ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\u200B-\u200D\uFEFF]/g, "");
  const lines = normalized.split("\n");
  while (lines.length > 0 && lines[0].trim() === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  return lines.join("\n");
}

export function buildRenderedBlock(raw: RawBlockInput): RenderedBlockV4 {
  const preserveWs = raw.type === "code" || raw.type === "diff";
  const canonical = preserveWs ? canonicalizeCodeText(raw.text) : canonicalizeProseText(raw.text);
  const entry: RenderedBlockV4 = {
    type: raw.type,
    length: canonical.length,
    sha256: sha256Hex(canonical),
    excerpt: canonical.replace(/\n/g, "\\n").slice(0, 40),
  };
  if (raw.type === "list_item") {
    entry.ordered = Boolean(raw.ordered);
    entry.depth = typeof raw.depth === "number" ? raw.depth : 0;
  } else if (raw.type === "task_item") {
    entry.depth = typeof raw.depth === "number" ? raw.depth : 0;
    entry.checked = Boolean(raw.checked);
  }
  return entry;
}

export function buildRenderedBlocksSummary(rawBlocks: readonly RawBlockInput[]) {
  const renderedBlocks = rawBlocks.map((b) => buildRenderedBlock(b));
  const signaturePayload = renderedBlocks.map((b) => ({
    type: b.type,
    ...(b.ordered !== undefined ? { ordered: b.ordered } : {}),
    ...(b.depth !== undefined ? { depth: b.depth } : {}),
    ...(b.checked !== undefined ? { checked: b.checked } : {}),
    length: b.length,
    sha256: b.sha256,
  }));
  const fullContentSha256 = sha256Hex(JSON.stringify(signaturePayload));
  const visibleBlockOrder = renderedBlocks.map((b) => b.type);
  return { renderedBlocks, fullContentSha256, visibleBlockOrder };
}

export interface MessageContentSegmentInput {
  kind: "prose" | "list_item" | "task_item" | "code";
  text: string;
  marker?: string;
  ordered?: boolean;
  depth?: number;
  checked?: boolean;
}

export interface MessageContentSegmentV5 {
  kind: "prose" | "list_item" | "task_item" | "code";
  marker?: string;
  ordered?: boolean;
  depth?: number;
  checked?: boolean;
  length: number;
  sha256: string;
  excerpt: string;
}

export interface MessageContentRecordOptions {
  codeBlocks?: readonly string[];
  taskChecks?: readonly { label: string; checked: boolean }[];
}

const STANDALONE_ORDERED_MARKER_RE = /^([1-9]\d*)\.$/;
const STANDALONE_BULLET_DEPTH: Record<string, number> = { "•": 0, "◦": 1, "▪": 2 };
const STANDALONE_CODE_LINE_RE =
  /^\s*(?:export\s+|import\s+|const\s+|let\s+|var\s+|function\s+|async\s+function\s+|class\s+|interface\s+|type\s+\w+\s*=|return\b|pub\s+(?:fn|struct|enum|const)\b|fn\s+\w+\(|def\s+\w+\(|from\s+\S+\s+import\b|#include\b)/;

function looksLikeStandaloneCodeLine(rawLine: string): boolean {
  const s = String(rawLine ?? "");
  if (!s.trim()) return false;
  if (/[\u4e00-\u9fff]/.test(s) && !s.includes("\n")) return false;
  if (STANDALONE_CODE_LINE_RE.test(s)) return true;
  if (s.includes("\n") && /[{}();=]/.test(s)) return true;
  return false;
}

export function buildMessageRecordFromSegments(rawSegments: readonly MessageContentSegmentInput[]) {
  const coalesced: MessageContentSegmentInput[] = [];
  const pushProse = (text: string) => {
    const clean = canonicalizeProseText(text);
    if (!clean) return;
    if (coalesced.length > 0 && coalesced[coalesced.length - 1].kind === "prose") {
      coalesced[coalesced.length - 1].text = canonicalizeProseText([
        coalesced[coalesced.length - 1].text,
        clean,
      ]);
    } else {
      coalesced.push({ kind: "prose", text: clean });
    }
  };

  for (const seg of rawSegments) {
    if (!seg) continue;
    if (seg.kind === "code") {
      const code = canonicalizeCodeText(seg.text ?? "");
      if (code) coalesced.push({ kind: "code", text: code });
    } else if (seg.kind === "list_item") {
      const text = canonicalizeProseText(seg.text ?? "");
      const marker = String(seg.marker ?? "").trim();
      const depth = typeof seg.depth === "number" ? seg.depth : 0;
      if (text || marker) {
        coalesced.push({
          kind: "list_item",
          marker,
          ordered: Boolean(seg.ordered ?? STANDALONE_ORDERED_MARKER_RE.test(marker)),
          depth,
          text,
        });
      }
    } else if (seg.kind === "task_item") {
      const text = canonicalizeProseText(seg.text ?? "");
      const depth = typeof seg.depth === "number" ? seg.depth : 0;
      if (text) {
        coalesced.push({ kind: "task_item", checked: Boolean(seg.checked), depth, text });
      }
    } else {
      pushProse(seg.text ?? "");
    }
  }

  const lines = coalesced.map((seg) => {
    if (seg.kind === "code") return `C:${seg.text}`;
    if (seg.kind === "list_item") return `L${seg.depth ?? 0}:${seg.marker ?? ""} ${seg.text}`;
    if (seg.kind === "task_item") return `T${seg.depth ?? 0}:${seg.checked ? "1" : "0"} ${seg.text}`;
    return `P:${seg.text}`;
  });
  const canonical = lines.join("\n");
  const plainForDigest = coalesced.map((seg) => seg.text).join(" ");
  const segments: MessageContentSegmentV5[] = coalesced.map((seg) => ({
    kind: seg.kind,
    ...(seg.marker !== undefined ? { marker: seg.marker } : {}),
    ...(seg.ordered !== undefined ? { ordered: seg.ordered } : {}),
    ...(seg.depth !== undefined ? { depth: seg.depth } : {}),
    ...(seg.checked !== undefined ? { checked: seg.checked } : {}),
    length: seg.text.length,
    sha256: sha256Hex(seg.text),
    excerpt: seg.text.replace(/\n/g, "\\n").slice(0, 40),
  }));

  return {
    canonical,
    length: canonical.length,
    sha256: sha256Hex(canonical),
    digest: plainForDigest.replace(/\s+/g, "").slice(0, 24),
    segments,
  };
}

export function buildMessageContentRecord(
  rawLinesOrSegments: string | readonly string[] | readonly MessageContentSegmentInput[],
  options: MessageContentRecordOptions = {},
) {
  if (
    Array.isArray(rawLinesOrSegments) &&
    rawLinesOrSegments.length > 0 &&
    typeof rawLinesOrSegments[0] === "object" &&
    rawLinesOrSegments[0] !== null &&
    "kind" in rawLinesOrSegments[0]
  ) {
    return buildMessageRecordFromSegments(rawLinesOrSegments as readonly MessageContentSegmentInput[]);
  }

  const rawLines = Array.isArray(rawLinesOrSegments)
    ? mergeInlineCodePlaceholders(rawLinesOrSegments as readonly string[])
    : String(rawLinesOrSegments ?? "").split(/\r?\n/);
  const codeBlocks = options.codeBlocks ?? null;
  const taskChecks = options.taskChecks ?? null;

  const segments: MessageContentSegmentInput[] = [];
  let codeCursor = 0;
  let taskCursor = 0;
  let pendingMarker: { marker: string; ordered: boolean; depth: number } | null = null;

  for (const raw of rawLines) {
    const lineStr = String(raw ?? "");
    const trimmed = lineStr.replace(/[\u200B-\u200D\uFEFF\uFFFC]/g, "").trim();
    if (!trimmed) continue;
    if (/^(刚刚|\d+\s*(秒前|分钟前|小时前))$/.test(trimmed)) continue;
    if (trimmed === "✓" || trimmed === "☑" || trimmed === "☐") continue;

    if (STANDALONE_ORDERED_MARKER_RE.test(trimmed)) {
      pendingMarker = { marker: trimmed, ordered: true, depth: 0 };
      continue;
    }
    if (trimmed in STANDALONE_BULLET_DEPTH) {
      pendingMarker = { marker: trimmed, ordered: false, depth: STANDALONE_BULLET_DEPTH[trimmed] };
      continue;
    }

    if (codeBlocks && codeCursor < codeBlocks.length) {
      const expectedCode = canonicalizeCodeText(codeBlocks[codeCursor]);
      const rawStripped = canonicalizeCodeText(lineStr).replace(/\n/g, "");
      const expStripped = expectedCode.replace(/\n/g, "");
      if (expectedCode && (canonicalizeCodeText(lineStr) === expectedCode || rawStripped === expStripped)) {
        pendingMarker = null;
        segments.push({ kind: "code", text: expectedCode });
        codeCursor += 1;
        continue;
      }
    } else if (!codeBlocks && !pendingMarker && looksLikeStandaloneCodeLine(lineStr)) {
      segments.push({ kind: "code", text: canonicalizeCodeText(lineStr) });
      continue;
    }

    if (taskChecks && taskCursor < taskChecks.length) {
      const canon = canonicalizeProseText(trimmed);
      if (canon === taskChecks[taskCursor].label) {
        pendingMarker = null;
        segments.push({
          kind: "task_item",
          depth: 0,
          checked: Boolean(taskChecks[taskCursor].checked),
          text: trimmed,
        });
        taskCursor += 1;
        continue;
      }
    }

    if (pendingMarker) {
      segments.push({
        kind: "list_item",
        marker: pendingMarker.marker,
        ordered: pendingMarker.ordered,
        depth: pendingMarker.depth,
        text: trimmed,
      });
      pendingMarker = null;
      continue;
    }

    segments.push({ kind: "prose", text: trimmed });
  }

  return buildMessageRecordFromSegments(segments);
}

export interface ScreenKeyInfo {
  theme: "cindy-light" | "cindy-dark";
  themeFolder: "light" | "dark";
  cleanName: string;
  screen: string;
}

export function screenKeyFromPath(shotPath: string): ScreenKeyInfo {
  const base = shotPath.split("/").pop() ?? shotPath;
  const isDark = base.includes("-cindy-dark.") || shotPath.includes("/dark/");
  const theme = isDark ? "cindy-dark" : "cindy-light";
  const themeFolder = isDark ? "dark" : "light";
  const cleanName = base
    .replace("-cindy-light.png", "")
    .replace("-cindy-dark.png", "")
    .replace(/\.png$/i, "");
  return { theme, themeFolder, cleanName, screen: `${themeFolder}/${cleanName}.png` };
}

const MSG_TS_RE = /^(刚刚|\d+\s*(秒前|分钟前|小时前))$/;

const SIDEBAR_FOOTER_VERSION_RE = /(?:CN|EN)\s*·\s*v?\d+\.\d+\.\d+|\bv?0\.1\.0\b/;

/** Splits live main-chat stream texts into per-message text slices between rendered timestamps. */
export function splitMainMessagesFromTexts(allTexts: readonly string[]): string[][] {
  const footerIdx = allTexts.findIndex((t) => SIDEBAR_FOOTER_VERSION_RE.test(t));
  const afterFooter = footerIdx >= 0 ? allTexts.slice(footerIdx + 1) : [...allTexts];
  const composerIdx = afterFooter.findIndex(
    (t, idx) =>
      t.includes("继续聊一聊") ||
      (t === "计划模式" && (afterFooter[idx + 1] ?? "").includes("Agent")),
  );
  const stream = afterFooter.slice(1, composerIdx > 0 ? composerIdx : undefined);
  const chunks: string[][] = [];
  let cur: string[] = [];
  for (const t of stream) {
    if (MSG_TS_RE.test(t)) {
      if (cur.length > 0) chunks.push(cur);
      cur = [];
    } else {
      cur.push(t);
    }
  }
  return chunks;
}

/** Reconstructs rendered text for a TextView node embedding U+FFFC inline custom children. */
export function reconstructTextWithInlineChildren(rawName: string, allTexts: readonly string[]): string {
  if (!rawName.includes("\uFFFC")) return rawName;
  const lines = rawName.split(/\r?\n/);
  const rebuiltLines = lines.map((line) => {
    if (!line.includes("\uFFFC")) return line;
    const idx = allTexts.findIndex((t) => t.length >= 2 && t.includes("\uFFFC") && (line.includes(t) || t.includes(line)));
    if (idx < 0) return line.replace(/\uFFFC/g, "");
    let cursor = idx;
    const matched = allTexts[idx];
    const replaced = matched.replace(/\uFFFC+/g, (run) => {
      const parts: string[] = [];
      for (let k = 0; k < run.length && cursor + 1 < allTexts.length; k += 1) {
        cursor += 1;
        parts.push(allTexts[cursor].trim());
      }
      return parts.join(" ");
    });
    return line.includes(matched) ? line.replace(matched, replaced) : replaced;
  });
  return rebuiltLines.join("\n").replace(/\uFFFC/g, "");
}

export function parseUsageRangeDaysLocal(texts: readonly string[]): number | undefined {
  for (const raw of texts) {
    const t = raw.trim();
    const zh = /^(\d+)\s*天$/.exec(t);
    if (zh) return Number.parseInt(zh[1], 10);
    const en = /^(\d+)\s*d$/i.exec(t);
    if (en) return Number.parseInt(en[1], 10);
    const kpiZh = /·\s*(\d+)\s*天$/.exec(t);
    if (kpiZh) return Number.parseInt(kpiZh[1], 10);
    const kpiEn = /·\s*(\d+)\s*d$/i.exec(t);
    if (kpiEn) return Number.parseInt(kpiEn[1], 10);
  }
  return undefined;
}

export function parseUsageRunCountLocal(texts: readonly string[]): number | undefined {
  for (let i = 0; i < texts.length; i += 1) {
    const t = texts[i].trim();
    const mZh = /^([\d,]+)\s*次运行$/.exec(t);
    if (mZh) return Number.parseInt(mZh[1].replace(/,/g, ""), 10);
    const mEn = /^([\d,]+)\s*runs?$/i.exec(t);
    if (mEn) return Number.parseInt(mEn[1].replace(/,/g, ""), 10);
    if (/^(运行|Runs)\s*·\s*\d+\s*(天|d)$/i.test(t) && i > 0) {
      const prev = texts[i - 1].trim();
      if (/^[\d,]+$/.test(prev)) return Number.parseInt(prev.replace(/,/g, ""), 10);
    }
  }
  return undefined;
}

export function parsePermissionFromControl(controlName: string): string | undefined {
  const t = controlName.trim();
  if (!t) return undefined;
  if (/允许编辑|自动编辑/.test(t)) return "允许编辑";
  if (/完全访问/.test(t)) return "完全访问";
  if (/计划模式/.test(t)) return "计划模式";
  if (/默认权限/.test(t)) return "默认权限";
  return undefined;
}

export function parseModelFromControl(controlName: string): string | undefined {
  const t = controlName.trim();
  if (!t) return undefined;
  if (/Opus\s*4\.6/i.test(t)) return "Claude Opus 4.6";
  if (/GPT-5\.4/i.test(t)) return "GPT-5.4";
  if (/Sonnet\s*4\.6/i.test(t)) return "Claude Sonnet 4.6";
  return t;
}

export function summarizeLines(lines: readonly string[]) {
  const norm = lines
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter((s) => Boolean(s) && !/^(刚刚|\d+\s*(分钟前|小时前|秒前)|[1-9]\d*\.|[•◦✓☑☐。])$/.test(s));
  if (norm.length === 0) {
    return { normalizedTextDigest: "", lastVisibleChars: "", lineCount: 0 };
  }
  const compactAll = norm.join("").replace(/[\s✓☑☐•◦\uFFFC]+/g, "");
  const head = compactAll.slice(0, 32);
  const tail = compactAll.slice(-24);
  return {
    normalizedTextDigest: `${head}...${tail}`,
    lastVisibleChars: compactAll.slice(-16),
    lineCount: norm.length,
  };
}
