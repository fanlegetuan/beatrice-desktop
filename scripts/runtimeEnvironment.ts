/**
 * Pure runtime environment classifier for NSH interactive & performance tests (Round 22 §4).
 *
 * Strictly separates OS platform, renderer mode (`graphical` | `headless` | `unknown`),
 * and display `scaleFactor` — NEVER infers platform or graphical mode from `scaleFactor > 1`,
 * so Windows 100% scaling (`scaleFactor === 1.0`) is never misclassified as Linux headless.
 */

export type RuntimePlatform = "windows" | "linux" | "macos" | "unknown";
export type RendererMode = "graphical" | "headless" | "unknown";

export interface RuntimeEnvironmentInput {
  /** Explicit override from launch flag / env (e.g. `BEATRICE_TEST_PLATFORM`). */
  explicitPlatform?: string | null;
  /** Explicit override from launch flag / env (e.g. `BEATRICE_TEST_RENDERER` or `NSH_TEST_TARGET`). */
  explicitRenderer?: string | null;
  /** Host runtime `process.platform` (e.g. `"windows"`, `"win32"`, `"linux"`, `"macos"`, `"darwin"`). */
  hostProcessPlatform?: string | null;
  /**
   * Result of probing a headless-only `nsh/test` API such as `app.workCounts()`:
   * - `true`: headless runner confirmed
   * - `false`: graphical target confirmed (`ERR_NSH_TEST_UNSUPPORTED`)
   * - `null`/`undefined`: probe unavailable / unknown
   */
  headlessProbeSupported?: boolean | null;
  /** Reported window `scaleFactor` (recorded independently, never used to infer OS/renderer). */
  scaleFactor?: number | null;
}

export interface RuntimeEnvironmentInfo {
  platform: RuntimePlatform;
  rendererMode: RendererMode;
  scaleFactor: number | null;
  dpiLabel: string;
  environment: string;
  source: string;
}

function normalizePlatform(raw?: string | null): RuntimePlatform {
  if (!raw || typeof raw !== "string") return "unknown";
  const v = raw.trim().toLowerCase();
  if (v === "windows" || v === "win32" || v === "win") return "windows";
  if (v === "linux") return "linux";
  if (v === "macos" || v === "darwin" || v === "osx") return "macos";
  return "unknown";
}

function normalizeExplicitRenderer(raw?: string | null): { renderer: RendererMode; impliedPlatform: RuntimePlatform } {
  if (!raw || typeof raw !== "string") return { renderer: "unknown", impliedPlatform: "unknown" };
  const v = raw.trim().toLowerCase();
  if (v === "headless") return { renderer: "headless", impliedPlatform: "unknown" };
  if (v === "graphical" || v === "native" || v === "desktop") {
    return { renderer: "graphical", impliedPlatform: "unknown" };
  }
  if (v === "windows" || v === "win32") return { renderer: "graphical", impliedPlatform: "windows" };
  if (v === "macos" || v === "darwin") return { renderer: "graphical", impliedPlatform: "macos" };
  if (v === "linux") return { renderer: "graphical", impliedPlatform: "linux" };
  return { renderer: "unknown", impliedPlatform: "unknown" };
}

export function resolveRuntimeEnvironment(input: RuntimeEnvironmentInput): RuntimeEnvironmentInfo {
  const sources: string[] = [];

  const explicitParsed = normalizeExplicitRenderer(input.explicitRenderer);
  let platform = normalizePlatform(input.explicitPlatform);
  if (platform !== "unknown") {
    sources.push("explicit-platform");
  } else if (explicitParsed.impliedPlatform !== "unknown") {
    platform = explicitParsed.impliedPlatform;
    sources.push("explicit-target");
  } else {
    platform = normalizePlatform(input.hostProcessPlatform);
    if (platform !== "unknown") {
      sources.push("host-process-platform");
    }
  }

  let rendererMode: RendererMode = "unknown";
  if (explicitParsed.renderer !== "unknown") {
    rendererMode = explicitParsed.renderer;
    sources.push("explicit-renderer");
  } else if (input.headlessProbeSupported === true) {
    rendererMode = "headless";
    sources.push("nsh-headless-probe");
  } else if (input.headlessProbeSupported === false) {
    rendererMode = "graphical";
    sources.push("nsh-graphical-probe");
  }

  const validScale =
    typeof input.scaleFactor === "number" && Number.isFinite(input.scaleFactor) && input.scaleFactor > 0
      ? Math.round(input.scaleFactor * 1000) / 1000
      : null;

  const dpiLabel = validScale !== null ? `${Math.round(validScale * 100)}%` : "unknown";
  const dpiSlug = validScale !== null ? `${Math.round(validScale * 100)}pct` : "unknown";
  const environment = `${platform}-${rendererMode}-${dpiSlug}`;
  const source = sources.length > 0 ? sources.join("+") : "unknown";

  return {
    platform,
    rendererMode,
    scaleFactor: validScale,
    dpiLabel,
    environment,
    source,
  };
}
