/**
 * INPUT:  `buildSoloSyntheticSession` and `buildTeamSyntheticData` from `batch8Dataset.ts`.
 * OUTPUT: Minimal vanilla NSH `<Scroll>` control fixture for Phase 2 Batch 9 (`DIFF-023`)
 *         scroll-displacement & relayout benchmarking against production `SoloMessageStream`
 *         and `ChatMessageStream` under identical theme, viewport, and content.
 * POS:    DIFF-023 control fixture (`scripts/`).
 */
import { host, mount, Scroll, signal, Text, View, type ScrollEvent, type ScrollRef, type WheelEvent } from "nsh";
import { initI18n } from "../src/i18n";
import { activeTheme, initThemeSystem, themeColor } from "../src/theme/themeStore";
import { buildSoloSyntheticSession, buildTeamSyntheticData } from "../src/protocol/fixtures/batch8Dataset";

initI18n();
initThemeSystem();

interface MinimalRow {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface WheelLogItem {
  ts: number;
  dx: number;
  dy: number;
  mode: "points" | "lines";
}

interface ScrollLogItem {
  ts: number;
  y: number;
  contentH: number;
  viewportH: number;
}

const STREAM_CONTENT_MAX_WIDTH = 768;
const INITIAL_WINDOW = 60;

const rows = signal<MinimalRow[]>([]);
const telemetryText = signal<string>("{}");

let scrollRef: ScrollRef | null = null;
let wheelLog: WheelLogItem[] = [];
let scrollLog: ScrollLogItem[] = [];
let lastScrollY = 0;
let lastContentH = 0;
let lastViewportH = 0;

function publishTelemetry(): void {
  const firstWheelTs = wheelLog[0]?.ts ?? null;
  const lastWheelTs = wheelLog[wheelLog.length - 1]?.ts ?? null;
  const lastScrollTs = scrollLog[scrollLog.length - 1]?.ts ?? null;
  telemetryText.set(
    JSON.stringify({
      lastScrollY: Math.round(lastScrollY * 100) / 100,
      contentHeight: Math.round(lastContentH * 100) / 100,
      viewportHeight: Math.round(lastViewportH * 100) / 100,
      wheelCount: wheelLog.length,
      scrollCount: scrollLog.length,
      wheelEvents: wheelLog.slice(-16),
      scrollEvents: scrollLog.slice(-16),
      lastInputToSettleMs:
        lastWheelTs !== null && lastScrollTs !== null ? Math.max(0, lastScrollTs - lastWheelTs) : null,
      totalSpanMs:
        firstWheelTs !== null && lastScrollTs !== null ? Math.max(0, lastScrollTs - firstWheelTs) : null,
    }),
  );
}

function resetLogs(): void {
  wheelLog = [];
  scrollLog = [];
  publishTelemetry();
}

function seedSoloControl(): void {
  const built = buildSoloSyntheticSession("sess-b8-a", "Minimal Control Solo", "sa", 160);
  const tail = built.messages.slice(-INITIAL_WINDOW).map((m) => ({
    id: m.id,
    role: m.role === "user" ? ("user" as const) : ("assistant" as const),
    content: m.content,
  }));
  rows.set(tail);
  resetLogs();
}

function seedTeamControl(): void {
  const built = buildTeamSyntheticData("space-b8");
  const list = (built.messagesById["chat-b8-a"] ?? []).map((m) => ({
    id: m.id,
    role: m.role === "user" ? ("user" as const) : ("assistant" as const),
    content: m.content,
  }));
  rows.set(list);
  resetLogs();
}

seedSoloControl();

host.on("seedSolo", () => {
  seedSoloControl();
});

host.on("seedTeam", () => {
  seedTeamControl();
});

host.on("resetLogs", () => {
  resetLogs();
});

host.on("flushTelemetry", () => {
  publishTelemetry();
});

host.on("scrollToBottom", () => {
  try {
    const target = Math.max(0, lastContentH - (lastViewportH || 820));
    scrollRef?.scrollTo({ y: target, animated: false });
  } catch {
    // Ignore when unmounted
  }
});

host.on("scrollToY", (data) => {
  const y = (data as { y?: number } | null)?.y ?? 0;
  try {
    scrollRef?.scrollTo({ y: Math.max(0, y), animated: false });
  } catch {
    // Ignore when unmounted
  }
});

function Diff023MinScrollFixture() {
  const tokens = () => activeTheme().tokens;

  function handleWheel(e: WheelEvent): void {
    wheelLog.push({
      ts: Date.now(),
      dx: Math.round(e.delta.x * 100) / 100,
      dy: Math.round(e.delta.y * 100) / 100,
      mode: e.deltaMode,
    });
  }

  function handleScroll(e: ScrollEvent): void {
    lastScrollY = e.offset.y;
    lastContentH = e.contentSize.height;
    lastViewportH = e.size.height;
    scrollLog.push({
      ts: Date.now(),
      y: Math.round(e.offset.y * 100) / 100,
      contentH: Math.round(e.contentSize.height * 100) / 100,
      viewportH: Math.round(e.size.height * 100) / 100,
    });
  }

  return (
    <View
      testID="diff023-min-root"
      accessibilityLabel={telemetryText()}
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor: themeColor("content-area", tokens().surface),
      }}
    >
      <Scroll
        testID="diff023-min-scroll"
        ref={(node) => {
          scrollRef = node;
        }}
        onWheel={handleWheel}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        style={{ flex: 1, minHeight: 0, minWidth: 0 }}
        contentStyle={{
          paddingHorizontal: 24,
          paddingTop: 28,
          paddingBottom: 4,
        }}
      >
        <View
          onLayout={({ bounds }) => {
            lastContentH = bounds.size.height + 32;
          }}
          style={{
            width: "100%",
            maxWidth: STREAM_CONTENT_MAX_WIDTH,
            minWidth: 0,
            alignSelf: "center",
            gap: 14,
          }}
        >
          <Each of={rows()} key={(row) => row.id}>
            {(row) => (
              <View
                testID={`min-msg-row-${row().id}`}
                style={{
                  width: "100%",
                  minWidth: 0,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  borderRadius: 10,
                  backgroundColor:
                    row().role === "user" ? tokens().surfaceCard : "transparent",
                }}
              >
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 22,
                    color: tokens().textPrimary,
                  }}
                >
                  {row().content}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}

mount(() => <Diff023MinScrollFixture />);
