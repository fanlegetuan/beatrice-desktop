/**
 * [INPUT]:  Where the pointer was over a picture.
 * [OUTPUT]: The strokes drawn on a picture: `pointIn`, `extended`, `drawStrokes`. Their points are fractions of the picture's own size, so
 *           they fit it at any zoom and in the copy that is sent.
 * [POS]:    `src/state/models/`, canonical L4 home re-exported by `src/components/chat/pictureStrokes.ts`. Upstream: `lightboxAnnotations.ts`.
 */
export interface StrokePoint {
  x: number;
  y: number;
}
export type Stroke = readonly StrokePoint[];

/** A picture as it was before anything was drawn on it, and what was. */
export interface Drawing {
  source: string;
  strokes: readonly Stroke[];
  /** Where that picture is already: a path below the project's folder, or an address. */
  stored?: string;
}

export const STROKE_COLOR = "#FF3B30";
const OUTLINE = "rgba(255,255,255,0.9)";
const OUTLINE_RATIO = 1.8;
/** Closer points are left out: a pointer tells far more than a line needs. */
const MIN_DISTANCE = 0.002;

const within = (value: number): number => Math.min(1, Math.max(0, value));

/** Outside the picture it is the nearest point of its edge. */
export function pointIn(at: StrokePoint, box: { x: number; y: number; width: number; height: number }): StrokePoint | null {
  if (box.width <= 0 || box.height <= 0) return null;
  return { x: within((at.x - box.x) / box.width), y: within((at.y - box.y) / box.height) };
}

export function extended(stroke: Stroke, point: StrokePoint): Stroke {
  const last = stroke[stroke.length - 1];
  return last && Math.hypot(point.x - last.x, point.y - last.y) < MIN_DISTANCE ? stroke : [...stroke, point];
}

/** Half a percent of the shorter side, for a picture of its own size. */
export const strokeWidth = (width: number, height: number): number => Math.min(24, Math.max(4, Math.round(Math.min(width, height) * 0.005)));

export interface StrokeContext {
  lineCap: unknown;
  lineJoin: unknown;
  strokeStyle: unknown;
  lineWidth: unknown;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
}

/** Every outline first: where lines cross none cuts through another. `line` is the width of the red. */
export function drawStrokes(cx: StrokeContext, strokes: readonly Stroke[], width: number, height: number, line: number): void {
  cx.lineCap = "round";
  cx.lineJoin = "round";
  for (const [color, thickness] of [[OUTLINE, line * OUTLINE_RATIO], [STROKE_COLOR, line]] as const) {
    cx.strokeStyle = color;
    cx.lineWidth = thickness;
    for (const [first, ...rest] of strokes) {
      if (!first) continue;
      cx.beginPath();
      cx.moveTo(first.x * width, first.y * height);
      // A press without a move is a dot.
      if (rest.length === 0) cx.lineTo(first.x * width + 0.1, first.y * height);
      for (const point of rest) cx.lineTo(point.x * width, point.y * height);
      cx.stroke();
    }
  }
}
