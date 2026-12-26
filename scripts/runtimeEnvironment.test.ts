/**
 * Unit tests for `scripts/runtimeEnvironment.ts` (Round 22 §4).
 *
 * Covers Windows 100%, Windows 150%, Linux headless, and unknown source without
 * touching real system DPI or relying on `scaleFactor > 1` heuristics.
 */
import { expect, test } from "nsh/test";
import { resolveRuntimeEnvironment } from "./runtimeEnvironment";

test("R22 §4 runtime env: Windows 100% is classified as windows graphical (NOT headless linux)", () => {
  const info = resolveRuntimeEnvironment({
    hostProcessPlatform: "windows",
    headlessProbeSupported: false,
    scaleFactor: 1.0,
  });
  expect(info.platform).toBe("windows");
  expect(info.rendererMode).toBe("graphical");
  expect(info.scaleFactor).toBe(1);
  expect(info.dpiLabel).toBe("100%");
  expect(info.environment).toBe("windows-graphical-100pct");
  expect(info.source).toBe("host-process-platform+nsh-graphical-probe");
});

test("R22 §4 runtime env: Windows 150% records platform, rendererMode, and scale separately", () => {
  const info = resolveRuntimeEnvironment({
    hostProcessPlatform: "win32",
    headlessProbeSupported: false,
    scaleFactor: 1.5,
  });
  expect(info.platform).toBe("windows");
  expect(info.rendererMode).toBe("graphical");
  expect(info.scaleFactor).toBe(1.5);
  expect(info.dpiLabel).toBe("150%");
  expect(info.environment).toBe("windows-graphical-150pct");
});

test("R22 §4 runtime env: Linux headless stays linux headless even if scaleFactor varies", () => {
  const info100 = resolveRuntimeEnvironment({
    hostProcessPlatform: "linux",
    headlessProbeSupported: true,
    scaleFactor: 1.0,
  });
  expect(info100.platform).toBe("linux");
  expect(info100.rendererMode).toBe("headless");
  expect(info100.scaleFactor).toBe(1);
  expect(info100.dpiLabel).toBe("100%");
  expect(info100.environment).toBe("linux-headless-100pct");

  // Guard against scale > 1 misclassifying headless Linux as Windows!
  const info200 = resolveRuntimeEnvironment({
    hostProcessPlatform: "linux",
    headlessProbeSupported: true,
    scaleFactor: 2.0,
  });
  expect(info200.platform).toBe("linux");
  expect(info200.rendererMode).toBe("headless");
  expect(info200.scaleFactor).toBe(2);
  expect(info200.dpiLabel).toBe("200%");
});

test("R22 §4 runtime env: unknown source returns explicit unknown fields without fabricating defaults", () => {
  const info = resolveRuntimeEnvironment({});
  expect(info.platform).toBe("unknown");
  expect(info.rendererMode).toBe("unknown");
  expect(info.scaleFactor).toBeNull();
  expect(info.dpiLabel).toBe("unknown");
  expect(info.environment).toBe("unknown-unknown-unknown");
  expect(info.source).toBe("unknown");
});

test("R22 §4 runtime env: explicit target parameter resolves Windows 100% even when probe is absent", () => {
  const info = resolveRuntimeEnvironment({
    explicitRenderer: "windows",
    scaleFactor: 1.0,
  });
  expect(info.platform).toBe("windows");
  expect(info.rendererMode).toBe("graphical");
  expect(info.scaleFactor).toBe(1);
  expect(info.dpiLabel).toBe("100%");
  expect(info.source).toBe("explicit-target+explicit-renderer");
});
