/**
 * [INPUT]:  Issues that passed the filters, and how much time a screen shows.
 * [OUTPUT]: `IssueGanttCanvas`: those with a date as bars on a time line, the others in a list below it.
 * [POS]:    `src/features/team/`, in `IssueViewBody.tsx`. Upstream: `issue-views/IssueGanttView.tsx`.
 */
import { Scroll, Text, View, computed } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamIssueSummary } from "../../transport/types";
import {
  buildGanttBars,
  buildGanttTicks,
  clampGanttDay,
  GANTT_DAY_MS,
  GANTT_DAY_WIDTH,
  GANTT_LABEL_COL_WIDTH,
  GANTT_PAD_DAYS,
  GANTT_ZOOMS,
  ganttIsoOfDay,
  type GanttZoom,
} from "./issueViewsModel";
import { issueStatusVisual } from "./issueBoardStyleHelpers";
import { peekReserve, pointsAt } from "../../state/issuePeekStore";

export interface IssueGanttCanvasProps {
  issues: readonly TeamIssueSummary[];
  zoom: GanttZoom;
  onChangeZoom: (zoom: GanttZoom) => void;
  onOpenIssue: (issueId: string, shift: boolean) => void;
}

export function IssueGanttCanvas(props: IssueGanttCanvasProps) {
  const tokens = () => activeTheme().tokens;
  const ganttData = computed(() => buildGanttBars(props.issues));
  const todayDay = Math.floor(Date.now() / GANTT_DAY_MS);

  const bounds = computed(() => {
    const { bars } = ganttData();
    const pad = GANTT_PAD_DAYS[props.zoom];
    let minStart = todayDay;
    let maxEnd = bars.length > 0 ? todayDay : todayDay + 14;
    for (let i = 0; i < bars.length; i += 1) {
      const b = bars[i];
      if (b.start < minStart) minStart = b.start;
      if (b.end > maxEnd) maxEnd = b.end;
    }
    const from = clampGanttDay(minStart - pad);
    const to = clampGanttDay(maxEnd + pad);
    const dw = GANTT_DAY_WIDTH[props.zoom];
    return { from, to, dw, width: Math.max(360, (to - from + 1) * dw) };
  });

  const axisTicks = computed(() => buildGanttTicks(bounds().from, bounds().to, props.zoom));

  return (
    <View testID="team-issues-gantt-view" style={{ flex: 1, minHeight: 0 }}>
      {/* Zoom bar (upstream IssueGanttView.tsx:130-152) */}
      <View
        style={{
          paddingHorizontal: SPACE["4"],
          paddingVertical: SPACE["1.5"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1"],
        }}
      >
        <Each of={GANTT_ZOOMS} key={(z) => z}>
          {(z) => {
            const active = () => props.zoom === z();
            return (
              <Button
                testID={`team-gantt-zoom-${z()}`}
                onPress={() => props.onChangeZoom(z())}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 24,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.md,
                  backgroundColor: active() ? themeColor("surface-chip", tokens().accentSoft) : "transparent",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: active() ? WEIGHT.medium : WEIGHT.normal,
                    color: active()
                      ? themeColor("text-primary", tokens().textPrimary)
                      : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {tr(`team.issues.gantt.${z()}`)}
                </Text>
              </Button>
            );
          }}
        </Each>
      </View>

      <Scroll style={{ flex: 1, minHeight: 0 }}>
        {/* Dated Gantt timeline */}
        <If when={ganttData().bars.length > 0}>
          <Scroll horizontal contentStyle={{ paddingRight: peekReserve() }}>
            <View style={{ width: GANTT_LABEL_COL_WIDTH + bounds().width }}>
              {/* Axis header (h-7 = 28px) */}
              <View
                style={{
                  height: 28,
                  flexDirection: "row",
                  alignItems: "center",
                  borderBottomWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface", tokens().surfaceElevated),
                }}
              >
                <View style={{ width: GANTT_LABEL_COL_WIDTH, paddingHorizontal: SPACE["4"] }}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {tr("team.issues.gantt.issue")}
                  </Text>
                </View>
                <View style={{ width: bounds().width, height: 28, position: "relative" }}>
                  <Each of={axisTicks()} key={(t) => String(t.day)}>
                    {(tick) => (
                      <View
                        style={{
                          position: "absolute",
                          top: 0,
                          bottom: 0,
                          left: (tick().day - bounds().from) * bounds().dw,
                          borderLeftWidth: 1,
                          borderColor: themeColor("border-default", tokens().borderDefault),
                          paddingLeft: 4,
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {tick().label}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </View>

              {/* Today vertical accent marker + rows */}
              <View style={{ position: "relative" }}>
                <If when={todayDay >= bounds().from && todayDay <= bounds().to}>
                  <View
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: GANTT_LABEL_COL_WIDTH + (todayDay - bounds().from) * bounds().dw + Math.floor(bounds().dw / 2),
                      width: 1,
                      backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                    }}
                  />
                </If>
                <Each of={ganttData().bars} key={(b) => b.issue.id}>
                  {(bar) => {
                    const isDone = () => {
                      const cat = (bar().issue.status_category ?? "").toLowerCase();
                      return cat === "done" || cat === "closed" || cat === "completed";
                    };
                    const vis = () => issueStatusVisual(bar().issue.status_name, bar().issue.status_category);
                    const leftPx = () => Math.max(0, (bar().start - bounds().from) * bounds().dw);
                    const widthPx = () => Math.max(8, (bar().end - bar().start + 1) * bounds().dw);
                    return (
                      <View
                        style={{
                          height: 32,
                          flexDirection: "row",
                          alignItems: "center",
                          borderBottomWidth: 1,
                          borderColor: themeColor("border-default", tokens().borderDefault),
                        }}
                      >
                        <View
                          role="button"
                          testID={`team-gantt-row-${bar().issue.id}`}
                          {...pointsAt(bar().issue.id)}
                          onPress={(press) => props.onOpenIssue(bar().issue.id, press.modifiers.shift)}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{
                            width: GANTT_LABEL_COL_WIDTH,
                            height: 32,
                            paddingHorizontal: SPACE["4"],
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE["1.5"],
                          }}
                        >
                          <Icon name={vis().icon} size={12} color={themeColor(vis().colorKey, tokens().textTertiary)} />
                          <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                            {bar().issue.identifier}
                          </Text>
                          <Text
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontSize: FONT["13"],
                              color: themeColor("text-primary", tokens().textPrimary),
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                          >
                            {bar().issue.title}
                          </Text>
                        </View>
                        <View style={{ width: bounds().width, height: 32, position: "relative" }}>
                          <View
                            role="button"
                            tooltip={beatriceTooltip(`${bar().issue.title} · ${ganttIsoOfDay(bar().start)} → ${ganttIsoOfDay(bar().end)}`)}
                            {...pointsAt(bar().issue.id)}
                            onPress={(press) => props.onOpenIssue(bar().issue.id, press.modifiers.shift)}
                            style={{
                              position: "absolute",
                              top: 6,
                              left: leftPx(),
                              width: widthPx(),
                              height: 20,
                              borderRadius: RADIUS.sm,
                              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                              opacity: isDone() ? 0.4 : 1,
                            }}
                          />
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </View>
          </Scroll>
        </If>

        {/* Undated issues bucket (upstream IssueGanttView.tsx:225-235) */}
        <If when={ganttData().undated.length > 0}>
          <View testID="team-gantt-undated" style={{ paddingTop: SPACE["2"], paddingBottom: SPACE["4"] }}>
            <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["1.5"], flexDirection: "row", gap: SPACE["1.5"] }}>
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.issues.gantt.undated")}
              </Text>
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {String(ganttData().undated.length)}
              </Text>
            </View>
            <Each of={ganttData().undated} key={(it) => it.id}>
              {(it) => {
                const vis = () => issueStatusVisual(it().status_name, it().status_category);
                return (
                  <View
                    role="button"
                    testID={`team-gantt-row-${it().id}`}
                    {...pointsAt(it().id)}
                    onPress={(press) => props.onOpenIssue(it().id, press.modifiers.shift)}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 36,
                      marginHorizontal: SPACE["2"],
                      paddingHorizontal: SPACE["3"],
                      borderRadius: RADIUS.lg,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <Icon name={vis().icon} size={13} color={themeColor(vis().colorKey, tokens().textTertiary)} />
                    <Text style={{ width: 64, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                      {it().identifier}
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: FONT.sm,
                        color: themeColor("text-primary", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {it().title}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
