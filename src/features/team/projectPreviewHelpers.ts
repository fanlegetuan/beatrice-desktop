/**
 * [INPUT]:  Project progress (`TeamProjectProgress`), due date, filenames, and raw delimited file contents.
 * [OUTPUT]: Pure B9 helper utilities for:
 *           - `detectProjectFilePreviewKind` & `imageMimeFromFileName`
 *           - `parseDelimitedTable` (RFC-4180 CSV/TSV parser with delimiter sniff, BOM strip, row cap)
 *           - `buildProjectProgressChartSvgDataUri` (SVG trend chart with scope / started / completed / forecast / deadline)
 *           - `computeProjectEtaSummary` (projected completion date & days early/late vs due_date)
 * [POS]:    Pure helpers for Team Project Overview & File Preview (`src/features/team/projectPreviewHelpers.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import type { TeamProjectProgress } from "../../transport/types";

export const PROJECT_PREVIEW_MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const PROJECT_PREVIEW_MAX_IMAGE_BYTES = 30 * 1024 * 1024;
export const PROJECT_CSV_MAX_ROWS = 500;

export type ProjectFilePreviewKind = "image" | "markdown" | "csv" | "text";

const IMAGE_EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  ico: "image/x-icon",
};

function fileExtension(fileName: string): string {
  const base = fileName.split("/").pop() || fileName;
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  return base.slice(idx + 1).toLowerCase();
}

export function detectProjectFilePreviewKind(fileName: string): ProjectFilePreviewKind {
  const ext = fileExtension(fileName);
  if (ext in IMAGE_EXT_TO_MIME) return "image";
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "markdown";
  if (ext === "csv" || ext === "tsv") return "csv";
  return "text";
}

const TEXT_FILE_EXTENSIONS = new Set(
  (
    "txt log json jsonl ndjson xml yml yaml toml ini conf cfg properties dockerfile makefile gitignore env sh bash zsh " +
    "ps1 bat cmd py rb go rs ts tsx js jsx mjs cjs vue svelte css scss sass less sql java kt kts swift c cc cpp h hpp cs " +
    "php lua vim diff patch html htm gradle graphql proto tf r m dart scala pl tex rst srt vtt"
  ).split(" "),
);

const TEXT_CONTENT_TYPE =
  /^(text\/|application\/(json|x-ndjson|javascript|xml|x-yaml|yaml|toml|x-sh)$)/;

/** What an attachment can be shown as in the app; `null` when it can only be downloaded (PDF, video, archives…). */
export function detectAttachmentPreviewKind(
  fileName: string,
  contentType: string | undefined,
): ProjectFilePreviewKind | null {
  const type = (contentType ?? "").toLowerCase().split(";")[0].trim();
  const byName = detectProjectFilePreviewKind(fileName);
  if (byName !== "text") return byName;
  if (type.startsWith("image/")) return "image";
  if (type === "text/markdown") return "markdown";
  if (type === "text/csv" || type === "text/tab-separated-values") return "csv";
  const base = (fileName.split("/").pop() ?? "").toLowerCase();
  const ext = base.slice(base.lastIndexOf(".") + 1);
  return TEXT_FILE_EXTENSIONS.has(ext) || TEXT_CONTENT_TYPE.test(type) ? "text" : null;
}

export function imageMimeFromFileName(fileName: string): string {
  const ext = fileExtension(fileName);
  return IMAGE_EXT_TO_MIME[ext] ?? "application/octet-stream";
}

export interface ParsedDelimitedTable {
  headers: string[];
  rows: string[][];
  delimiter: string;
  totalRows: number;
  truncated: boolean;
}

function sniffDelimiter(sample: string, fileName?: string): string {
  if (fileName && fileExtension(fileName) === "tsv") return "\t";
  const firstLine = sample.split(/\r?\n/, 1)[0] ?? "";
  let commas = 0;
  let tabs = 0;
  let semis = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ",") commas += 1;
      else if (ch === "\t") tabs += 1;
      else if (ch === ";") semis += 1;
    }
  }
  if (tabs >= commas && tabs >= semis && tabs > 0) return "\t";
  if (semis > commas && semis > 0) return ";";
  return ",";
}

/** RFC-4180 delimiter-aware CSV/TSV parser handling quoted fields, `""` escapes, embedded newlines, and UTF-8 BOM. */
export function parseDelimitedTable(
  rawText: string,
  fileName?: string,
  maxRows = PROJECT_CSV_MAX_ROWS,
): ParsedDelimitedTable {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const delimiter = sniffDelimiter(text, fileName);
  const allRows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.length > 1 || (row.length === 1 && row[0] !== "")) {
        allRows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || (row.length === 1 && row[0] !== "")) {
      allRows.push(row);
    }
  }

  if (allRows.length === 0) {
    return { headers: [], rows: [], delimiter, totalRows: 0, truncated: false };
  }
  const headers = allRows[0] ?? [];
  const dataRows = allRows.slice(1);
  const colCount = Math.max(headers.length, ...dataRows.slice(0, maxRows).map((r) => r.length));
  const paddedHeaders = Array.from({ length: colCount }, (_, idx) => headers[idx] || `Col ${idx + 1}`);
  const truncated = dataRows.length > maxRows;
  const normalizedRows = dataRows.slice(0, maxRows).map((r) =>
    Array.from({ length: colCount }, (_, idx) => r[idx] ?? ""),
  );
  return {
    headers: paddedHeaders,
    rows: normalizedRows,
    delimiter,
    totalRows: dataRows.length,
    truncated,
  };
}

export interface ProjectEtaSummary {
  completionDate: string;
  deltaDays: number | null;
  status: "early" | "on_track" | "late" | "no_due";
}

function parseIsoDayUtc(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function computeProjectEtaSummary(
  completionDate: string | null | undefined,
  dueDate: string | null | undefined,
): ProjectEtaSummary | null {
  if (!completionDate || !completionDate.trim()) return null;
  const etaMs = parseIsoDayUtc(completionDate);
  if (etaMs === null) return null;
  const dueMs = dueDate ? parseIsoDayUtc(dueDate) : null;
  if (dueMs === null) {
    return { completionDate: completionDate.slice(0, 10), deltaDays: null, status: "no_due" };
  }
  const deltaDays = Math.round((etaMs - dueMs) / 86_400_000);
  const status = deltaDays > 0 ? "late" : deltaDays < 0 ? "early" : "on_track";
  return { completionDate: completionDate.slice(0, 10), deltaDays, status };
}

/** Builds an inline SVG trend chart (`data:image/svg+xml;utf8,...`) for Project Overview Progress. */
export function buildProjectProgressChartSvgDataUri(
  prog: TeamProjectProgress,
  dueDate: string | null | undefined,
  opts: { isDark: boolean },
): string | null {
  const hist = prog.history ?? [];
  if (hist.length < 2) return null;

  const width = 560;
  const height = 132;
  const padL = 28;
  const padR = 14;
  const padT = 12;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxY = Math.max(
    1,
    ...hist.map((h) => Math.max(h.scope, h.completed + h.started, h.completed)),
  );
  const lastHist = hist[hist.length - 1]!;
  const hasForecast =
    Boolean(prog.completion_date) &&
    lastHist.completed < lastHist.scope &&
    parseIsoDayUtc(prog.completion_date!) !== null;

  const extraSteps = hasForecast ? 1 : 0;
  const denomX = Math.max(1, hist.length - 1 + extraSteps);
  const xAt = (idx: number) => padL + (idx / denomX) * plotW;
  const yAt = (val: number) => padT + plotH - (Math.max(0, val) / maxY) * plotH;

  const linePath = (vals: number[]) =>
    vals
      .map((v, idx) => `${idx === 0 ? "M" : "L"}${xAt(idx).toFixed(1)},${yAt(v).toFixed(1)}`)
      .join(" ");

  const areaPath = (vals: number[]) => {
    if (vals.length === 0) return "";
    const top = linePath(vals);
    const xEnd = xAt(vals.length - 1).toFixed(1);
    const xStart = xAt(0).toFixed(1);
    const yBase = (padT + plotH).toFixed(1);
    return `${top} L${xEnd},${yBase} L${xStart},${yBase} Z`;
  };

  const scopeVals = hist.map((h) => h.scope);
  const activeVals = hist.map((h) => Math.min(h.scope, h.completed + h.started));
  const doneVals = hist.map((h) => h.completed);

  const gridStroke = opts.isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";
  const labelFill = opts.isDark ? "#9CA3AF" : "#6B7280";
  const scopeStroke = opts.isDark ? "#9CA3AF" : "#78716C";
  const activeStroke = "#F59E0B";
  const doneStroke = opts.isDark ? "#34D399" : "#10B981";
  const doneFill = opts.isDark ? "rgba(52,211,153,0.16)" : "rgba(16,185,129,0.14)";
  const dueStroke = "#EF4444";

  const firstLabel = hist[0]!.date.slice(5, 10);
  const lastLabel = hasForecast ? prog.completion_date!.slice(5, 10) : lastHist.date.slice(5, 10);

  let forecastSvg = "";
  if (hasForecast) {
    const fx0 = xAt(hist.length - 1).toFixed(1);
    const fy0 = yAt(lastHist.completed).toFixed(1);
    const fx1 = xAt(hist.length).toFixed(1);
    const fy1 = yAt(lastHist.scope).toFixed(1);
    forecastSvg = `<line x1="${fx0}" y1="${fy0}" x2="${fx1}" y2="${fy1}" stroke="${doneStroke}" stroke-width="1.75" stroke-dasharray="4 3" />`;
  }

  let dueSvg = "";
  if (dueDate) {
    const startMs = parseIsoDayUtc(hist[0]!.date);
    const endMs = parseIsoDayUtc(hasForecast ? prog.completion_date! : lastHist.date);
    const dueMs = parseIsoDayUtc(dueDate);
    if (startMs !== null && endMs !== null && dueMs !== null && endMs > startMs) {
      const ratio = (dueMs - startMs) / (endMs - startMs);
      if (ratio >= 0 && ratio <= 1) {
        const dx = (padL + ratio * plotW).toFixed(1);
        dueSvg = `<line x1="${dx}" y1="${padT}" x2="${dx}" y2="${padT + plotH}" stroke="${dueStroke}" stroke-width="1.25" stroke-dasharray="3 3" />`;
      }
    }
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<line x1="${padL}" y1="${padT}" x2="${width - padR}" y2="${padT}" stroke="${gridStroke}" stroke-width="1" />` +
    `<line x1="${padL}" y1="${(padT + plotH / 2).toFixed(1)}" x2="${width - padR}" y2="${(padT + plotH / 2).toFixed(1)}" stroke="${gridStroke}" stroke-width="1" />` +
    `<line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="${gridStroke}" stroke-width="1" />` +
    `<path d="${areaPath(doneVals)}" fill="${doneFill}" />` +
    `<path d="${linePath(scopeVals)}" fill="none" stroke="${scopeStroke}" stroke-width="1.5" stroke-dasharray="3 2" />` +
    `<path d="${linePath(activeVals)}" fill="none" stroke="${activeStroke}" stroke-width="1.75" />` +
    `<path d="${linePath(doneVals)}" fill="none" stroke="${doneStroke}" stroke-width="2" />` +
    forecastSvg +
    dueSvg +
    `<text x="4" y="${padT + 4}" font-size="9" fill="${labelFill}" font-family="sans-serif">${maxY}</text>` +
    `<text x="4" y="${padT + plotH}" font-size="9" fill="${labelFill}" font-family="sans-serif">0</text>` +
    `<text x="${padL}" y="${height - 5}" font-size="9" fill="${labelFill}" font-family="sans-serif">${firstLabel}</text>` +
    `<text x="${width - padR}" y="${height - 5}" text-anchor="end" font-size="9" fill="${labelFill}" font-family="sans-serif">${lastLabel}</text>` +
    `</svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
