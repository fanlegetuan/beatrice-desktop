/**
 * Contract & lifecycle tests for Solo `RunningStatusBar` cadenced breathing, turn-end
 * linger/fade-out with frozen snapshot, and immediate cross-session reset.
 */
import { describe, expect, open, test } from "nsh/test";
import {
  STATUS_BAR_FADE_MS,
  STATUS_BAR_LINGER_MS,
  STATUS_BAR_SHIMMER_MS,
} from "../features/solo/RunningStatusBar";

const HARNESS = "./fixtures/runningStatusFadeHarness.tsx";

describe("RunningStatusBar breathing and turn-end fade lifecycle", () => {
  test("exports upstream-matched shimmer, linger, and fade durations", () => {
    expect(STATUS_BAR_SHIMMER_MS).toBe(1500);
    expect(STATUS_BAR_LINGER_MS).toBe(1000);
    expect(STATUS_BAR_FADE_MS).toBe(400);
  });

  test("lingers with frozen snapshot on turn end, then unmounts cleanly after fade", async () => {
    await using app = await open(HARNESS, { width: 480, height: 160, platform: "windows", reducedMotion: false });
    expect(app.layout("id:solo-running-token-pill")).toBeNull();

    await app.host.send("start", { sid: "s1", elapsedMs: 8200, tokens: 2 });
    await app.waitFor("id:solo-running-token-pill");
    expect(app.layout("id:solo-running-status-indicator")).not.toBeNull();
    const liveElapsed = app.texts("id:solo-running-elapsed-text").join("");
    expect(/^(8|9|1\d)s$/.test(liveElapsed)).toBe(true);
    expect(app.texts("id:solo-running-token-count").join("")).toContain("2");

    const liveLabel = app.texts("id:solo-running-status-text").join("");
    expect(liveLabel.length).toBeGreaterThan(0);

    // End streaming: store clears startedAt/phase/tokens immediately, but bar must keep frozen snapshot during 1s linger.
    await app.host.send("stop");
    await app.wait(120);
    expect(app.layout("id:solo-running-token-pill")).not.toBeNull();
    expect(app.texts("id:solo-running-status-text").join("")).toBe(liveLabel);
    expect(app.texts("id:solo-running-elapsed-text").join("")).toBe(liveElapsed);
    expect(app.texts("id:solo-running-token-count").join("")).toContain("2");

    // After 1000ms linger + 400ms fade, bar unmounts cleanly.
    await app.waitUntil(() => app.layout("id:solo-running-token-pill") === null, { timeout: 2500 });
    expect(app.layout("id:solo-running-token-pill")).toBeNull();
  });

  test("resets immediately without bleeding into another session when switched mid-linger", async () => {
    await using app = await open(HARNESS, { width: 480, height: 160, platform: "windows", reducedMotion: true });
    await app.host.send("start", { sid: "s1", elapsedMs: 5200, tokens: 12 });
    await app.waitFor("id:solo-running-token-pill");

    await app.host.send("stop");
    await app.wait(80);
    expect(app.layout("id:solo-running-token-pill")).not.toBeNull();

    // Switching session mid-linger must immediately hide session s1's bar.
    await app.host.send("switch", { sid: "s2" });
    await app.waitUntil(() => app.layout("id:solo-running-token-pill") === null, { timeout: 500 });
    expect(app.layout("id:solo-running-token-pill")).toBeNull();
  });
});
