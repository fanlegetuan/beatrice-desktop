/**
 * INPUT:  Target node `ClipLayoutBox` (`x, y, width, height, hidden, clipped`) and its clipping
 *         ancestor containers (`window`, `<Scroll>`, etc.) from `nsh/test` `app.layout()`.
 * OUTPUT: Deterministic clip audit (`evaluateNodeClipStatus`) that preserves raw `clipped` telemetry
 *         and ONLY waives `clipped: true` when single-precision `Math.fround` intersection
 *         recomputation (mirroring NSH 0.10.0 `nsh-core/src/geometry/shapes.rs:463,609` and
 *         `nsh-testing/src/agent.rs:2529-2532`) reproduces a sub-0.001pt ULP rounding delta while
 *         the node is non-hidden and strictly inside every clipping container. Real overflows and
 *         unexplained `clipped: true` nodes ALWAYS fail (`effectiveClipped: true`).
 * POS:    Shared layout clip calibration utility (`src/protocol/`).
 */

export interface ClipLayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
  hidden: boolean;
  clipped: boolean;
}

export type ClipAuditReason =
  | "missing-or-hidden"
  | "outside-clip-container"
  | "unclipped"
  | "f32-intersection-roundoff"
  | "clipped-unexplained";

export interface ClipAuditResult {
  rawClipped: boolean;
  strictlyInsideAll: boolean;
  f32RoundoffFalsePositive: boolean;
  f32Width: number;
  f32Height: number;
  f32WidthDelta: number;
  f32HeightDelta: number;
  effectiveClipped: boolean;
  reason: ClipAuditReason;
}

const EDGE_CONTAINMENT_EPS = 1e-4;
const MAX_F32_ROUNDOFF_DELTA = 1e-3;

export function evaluateNodeClipStatus(args: {
  node: ClipLayoutBox | null | undefined;
  clipContainers: ReadonlyArray<ClipLayoutBox | null | undefined>;
}): ClipAuditResult {
  const { node, clipContainers } = args;
  if (!node || node.hidden || node.width <= 0 || node.height <= 0 || clipContainers.length === 0) {
    return {
      rawClipped: Boolean(node?.clipped),
      strictlyInsideAll: false,
      f32RoundoffFalsePositive: false,
      f32Width: 0,
      f32Height: 0,
      f32WidthDelta: 0,
      f32HeightDelta: 0,
      effectiveClipped: true,
      reason: "missing-or-hidden",
    };
  }

  const validContainers: ClipLayoutBox[] = [];
  for (const c of clipContainers) {
    if (!c || c.hidden || c.width <= 0 || c.height <= 0) {
      return {
        rawClipped: node.clipped,
        strictlyInsideAll: false,
        f32RoundoffFalsePositive: false,
        f32Width: 0,
        f32Height: 0,
        f32WidthDelta: 0,
        f32HeightDelta: 0,
        effectiveClipped: true,
        reason: "missing-or-hidden",
      };
    }
    validContainers.push(c);
  }

  const strictlyInsideAll = validContainers.every(
    (c) =>
      node.x >= c.x - EDGE_CONTAINMENT_EPS &&
      node.y >= c.y - EDGE_CONTAINMENT_EPS &&
      node.x + node.width <= c.x + c.width + EDGE_CONTAINMENT_EPS &&
      node.y + node.height <= c.y + c.height + EDGE_CONTAINMENT_EPS,
  );

  // Mirror NSH 0.10.0 f32 intersection rectangle recomputation (`shapes.rs:463,609` & `agent.rs:2529-2532`).
  const f = Math.fround;
  let rx0 = f(node.x);
  let ry0 = f(node.y);
  let rx1 = f(f(node.x) + f(node.width));
  let ry1 = f(f(node.y) + f(node.height));
  for (const c of validContainers) {
    const cx0 = f(c.x);
    const cy0 = f(c.y);
    const cx1 = f(f(c.x) + f(c.width));
    const cy1 = f(f(c.y) + f(c.height));
    rx0 = Math.max(rx0, cx0);
    ry0 = Math.max(ry0, cy0);
    rx1 = Math.min(rx1, cx1);
    ry1 = Math.min(ry1, cy1);
  }
  const f32Width = Math.max(0, f(rx1 - rx0));
  const f32Height = Math.max(0, f(ry1 - ry0));
  const origW = f(node.width);
  const origH = f(node.height);
  const f32WidthDelta = Math.abs(origW - f32Width);
  const f32HeightDelta = Math.abs(origH - f32Height);
  const f32Changed = f32Width !== origW || f32Height !== origH;

  if (!strictlyInsideAll) {
    return {
      rawClipped: node.clipped,
      strictlyInsideAll: false,
      f32RoundoffFalsePositive: false,
      f32Width,
      f32Height,
      f32WidthDelta,
      f32HeightDelta,
      effectiveClipped: true,
      reason: "outside-clip-container",
    };
  }

  if (!node.clipped) {
    return {
      rawClipped: false,
      strictlyInsideAll: true,
      f32RoundoffFalsePositive: false,
      f32Width,
      f32Height,
      f32WidthDelta,
      f32HeightDelta,
      effectiveClipped: false,
      reason: "unclipped",
    };
  }

  const f32RoundoffFalsePositive =
    f32Changed &&
    f32WidthDelta <= MAX_F32_ROUNDOFF_DELTA &&
    f32HeightDelta <= MAX_F32_ROUNDOFF_DELTA;

  if (f32RoundoffFalsePositive) {
    return {
      rawClipped: true,
      strictlyInsideAll: true,
      f32RoundoffFalsePositive: true,
      f32Width,
      f32Height,
      f32WidthDelta,
      f32HeightDelta,
      effectiveClipped: false,
      reason: "f32-intersection-roundoff",
    };
  }

  return {
    rawClipped: true,
    strictlyInsideAll: true,
    f32RoundoffFalsePositive: false,
    f32Width,
    f32Height,
    f32WidthDelta,
    f32HeightDelta,
    effectiveClipped: true,
    reason: "clipped-unexplained",
  };
}
