/**
 * [INPUT]:  `scripts/visual-parity-app.tsx` (`fixture: "populated"`, fixed clock, deterministic
 *           `cindy-light` / `cindy-dark` themes) rendered at BOTH `820x768` (narrow) and `1440x900`
 *           (desktop) via explicit `setViewport` on the exact same dataset.
 * [OUTPUT]: Batch 13 `U01` layout, overflow, reachability, focus, and return-navigation audit across
 *           Files, Fullscreen Browse, Terminal (bottom & sidebar), Git Diff, and Plugins & Skills.
 *           Logs exact `U01_METRICS={...}` layout geometry and optionally saves graphical PNG frames
 *           when `BEATRICE_B13_U01_FRAMES_DIR` is set (no-op in default headless runs).
 * [POS]:    Permanent Batch 13 usability & layout regression suite
 *           (`src/protocol/batch13UsabilityLayout.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { expect, open, test } from "nsh/test";

const FIXED_CLOCK_MS = 1_797_218_760_000;
const FRAMES_DIR =
  typeof process !== "undefined" ? process.env?.BEATRICE_B13_U01_FRAMES_DIR?.trim() || "" : "";

function expectInsideViewport(
  rect: { x: number; y: number; width: number; height: number } | null | undefined,
  vw: number,
  vh: number,
  label: string,
) {
  if (!rect) {
    throw new Error(`${label} must have a layout rect`);
  }
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.height).toBeGreaterThan(0);
  expect(rect.x).toBeGreaterThanOrEqual(-1);
  expect(rect.x + rect.width).toBeLessThanOrEqual(vw + 2);
  expect(rect.y + rect.height).toBeLessThanOrEqual(vh + 2);
}

async function maybeCapture(
  app: Awaited<ReturnType<typeof open>>,
  fileName: string,
): Promise<void> {
  if (!FRAMES_DIR) return;
  try {
    const bytes = await app.screenshot(`${FRAMES_DIR}/${fileName}`);
    expect(bytes.length).toBeGreaterThan(1024);
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    const msg = err instanceof Error ? err.message : String(err);
    if (
      code === "ERR_NSH_TEST_UNSUPPORTED" ||
      /needs a real platform|--target|headless|unsupported/i.test(msg)
    ) {
      return;
    }
    throw err;
  }
}

for (const cfg of [
  { label: "820x768-light", width: 820, height: 768, scheme: "light" as const, theme: "cindy-light" as const },
  { label: "820x768-dark", width: 820, height: 768, scheme: "dark" as const, theme: "cindy-dark" as const },
  { label: "1440x900-light", width: 1440, height: 900, scheme: "light" as const, theme: "cindy-light" as const },
  { label: "1440x900-dark", width: 1440, height: 900, scheme: "dark" as const, theme: "cindy-dark" as const },
]) {
  test(`U01 (${cfg.label}): Files, Fullscreen Browse, Terminal, Diff, and Plugins stay zero-overflow, reachable, and cleanly navigable`, async () => {
    await using app = await open("../../scripts/visual-parity-app.tsx", {
      width: cfg.width,
      height: cfg.height,
      colorScheme: cfg.scheme,
      reducedMotion: true,
      clock: { time: FIXED_CLOCK_MS },
      host: {
        params: {
          fixture: "populated",
          theme: cfg.theme,
          windowWidth: cfg.width,
          windowHeight: cfg.height,
        },
      },
    });

    await app.waitFor("id:solo-workspace");
    await app.setViewport(cfg.width, cfg.height);
    if (app.shows("id:solo-resume-dismiss-btn")) {
      await app.press("id:solo-resume-dismiss-btn");
    }
    if (!app.shows("id:rsb-tab-diff")) {
      await app.waitFor("id:toggle-right-sidebar-btn");
      await app.press("id:toggle-right-sidebar-btn");
    }

    // 1) Diff tab + Bottom Terminal -> diff controls, terminal dock & sidebar move inside viewport
    await app.waitFor("id:rsb-tab-diff");
    await app.press("id:rsb-tab-diff");
    await app.waitFor("id:rsb-diff-source-btn");
    await app.waitFor("id:rsb-diff-commit-trigger");
    const diffSourceRect = app.layout("id:rsb-diff-source-btn");
    const diffCommitRect = app.layout("id:rsb-diff-commit-trigger");
    expectInsideViewport(diffSourceRect, cfg.width, cfg.height, `${cfg.label} diff source btn`);
    expectInsideViewport(diffCommitRect, cfg.width, cfg.height, `${cfg.label} diff commit trigger`);

    await app.waitFor("id:solo-terminal-toggle-btn");
    await app.press("id:solo-terminal-toggle-btn");
    await app.waitFor("id:bottom-dock-terminal");
    const termRect = app.layout("id:bottom-dock-terminal");
    expectInsideViewport(termRect, cfg.width, cfg.height, `${cfg.label} bottom terminal`);
    await maybeCapture(app, `b13-u01-${cfg.label}-diff-term.png`);

    await app.press("id:terminal-dock-move-sidebar");
    await app.waitFor("id:rsb-terminal-dock");
    const rsbTermRect = app.layout("id:rsb-terminal-dock");
    expectInsideViewport(rsbTermRect, cfg.width, cfg.height, `${cfg.label} sidebar terminal`);
    await app.press("id:solo-terminal-toggle-btn");
    await app.wait(80);

    // 2) Files tab -> open file & launch Fullscreen Browse -> center editor MUST have >= 240px usable width at 820x768
    await app.press("id:rsb-tab-files");
    await app.waitFor("id:right-sidebar-files");
    await app.press("id:rsb-files-open-browse");
    await app.waitFor("id:solo-workdir-browse-view");
    await app.waitFor("id:browse-code-editor");
    const browseEditorRect = app.layout("id:browse-code-editor");
    expectInsideViewport(browseEditorRect, cfg.width, cfg.height, `${cfg.label} browse editor`);
    expect(browseEditorRect!.width).toBeGreaterThanOrEqual(cfg.width < 1000 ? 240 : 400);
    // Narrow 820x768 auto-collapses chat rail so center editor isn't squished; 1440x900 keeps rail open!
    expect(app.shows("id:browse-chat-rail")).toBe(cfg.width >= 1200);
    await maybeCapture(app, `b13-u01-${cfg.label}-browse.png`);

    // Return to chat cleanly
    await app.press("id:browse-back-chat-btn");
    await app.waitFor("id:right-sidebar-files");

    // 3) Plugins & Skills -> header tabs & search input inside viewport, detail/skills switch works
    if (!app.shows("id:solo-nav-plugins") && app.shows("id:sidebar-toggle-btn")) {
      await app.press("id:sidebar-toggle-btn");
    }
    await app.waitFor("id:solo-nav-plugins");
    await app.press("id:solo-nav-plugins");
    await app.waitFor("id:solo-plugins-view");
    await app.waitFor("id:plugins-top-tab-plugins");
    await app.waitFor("id:plugins-search-input");
    const pluginsTabRect = app.layout("id:plugins-top-tab-plugins");
    const pluginsSearchRect = app.layout("id:plugins-search-input");
    expectInsideViewport(pluginsTabRect, cfg.width, cfg.height, `${cfg.label} plugins tab`);
    expectInsideViewport(pluginsSearchRect, cfg.width, cfg.height, `${cfg.label} plugins search`);
    await maybeCapture(app, `b13-u01-${cfg.label}-plugins.png`);

    await app.press("id:plugins-tab-skills");
    await app.waitFor("id:skills-tab-section");
    const skillsRect = app.layout("id:skills-tab-section");
    expectInsideViewport(skillsRect, cfg.width, cfg.height, `${cfg.label} skills section`);

    console.log(
      "U01_METRICS=" +
        JSON.stringify({
          label: cfg.label,
          browseEditorW: Math.round(browseEditorRect!.width),
          browseRailOpen: cfg.width >= 1200,
          bottomTermH: Math.round(termRect!.height),
          pluginsSearchRight: Math.round(pluginsSearchRect!.x + pluginsSearchRect!.width),
          viewportW: cfg.width,
        }),
    );
  }, 45_000);
}
