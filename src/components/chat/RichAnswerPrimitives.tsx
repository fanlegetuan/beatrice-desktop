/**
 * [INPUT]:  Leaf `RichNode` definitions (`image`/`video`/`audio`, `markdown`/`code`/`math`/`diagram`, `svg`, `chart`, and `send` receipts) plus `RichNodeCtx`.
 * [OUTPUT]: Non-recursive `RichAnswer` leaf renderers (`RichSendActionView`, `RichAnswerMediaNode`, `RichAnswerMarkdownNode`, `RichAnswerSvgNode`, `RichAnswerChartNode`).
 * [POS]:    `src/components/chat/`.
 */
import { Image, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr } from "../../i18n";
import {
  richAnswerStateMap,
  richSendFailedMap,
  richSendPendingMap,
} from "../../state/richAnswerStore";
import { FONT, LINE_HEIGHT, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { ChatAudioCard } from "./ChatAudioCard";
import { ChatImageView, ChatVideoView, VideoSitePreview } from "./ChatMediaViews";
import { ds8CompactButtonAppearance } from "./ErrorNotice";
import type { AnswerHost } from "./AnswerText";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { youtubeVideo } from "./chatMediaModel";
import {
  buildRichLineChartSvgDataUri,
  buildRichVectorSvgDataUri,
  richChart,
  richColor,
  richLinePlot,
  richMarkdown,
  richMediaSource,
  richNumber,
  richSafeMediaUrl,
  richString,
  richVector,
  type RichDocument,
  type RichNode,
  type RichPalette,
  type RichValue,
  type RichValues,
} from "./richAnswerModel";

export interface RichNodeCtx {
  doc: () => RichDocument;
  values: () => RichValues;
  palette: () => RichPalette;
  complete: () => boolean;
  stateKey: () => string;
  onSetField: (bind: string, value: RichValue) => void;
  onApplyAction: (node: RichNode) => void;
  onSend: (receiptKey: string, text: string) => Promise<void>;
  hasSendHandler: () => boolean;
  host: () => Pick<AnswerHost, "files" | "ownLinks" | "openIn" | "onLink"> | undefined;
}

export function RichSendActionView(props: {
  nodeId: string;
  label: () => string;
  text: () => string | undefined;
  receiptKey: () => string;
  ready: () => boolean;
  ctx: RichNodeCtx;
}) {
  const status = () => {
    const rk = props.receiptKey();
    const txt = props.text();
    if (richSendPendingMap()[rk]) return "sending" as const;
    if (txt !== undefined && richAnswerStateMap()[rk]?.text === txt) return "sent" as const;
    return richSendFailedMap()[rk] ? ("failed" as const) : ("idle" as const);
  };
  const isDisabled = () =>
    !props.ready() ||
    !props.ctx.hasSendHandler() ||
    !props.text() ||
    status() === "sending" ||
    status() === "sent";
  const btn = () => ds8CompactButtonAppearance("secondary");

  return (
    <View testID={`rich-send-${props.nodeId}`} style={{ gap: SPACE["2"], minWidth: 0 }}>
      <If when={Boolean(props.text())}>
        <Text
          style={{
            fontSize: FONT.xs,
            lineHeight: LINE_HEIGHT.xs,
            color: props.ctx.palette().secondary,
          }}
        >
          {props.text() ?? ""}
        </Text>
      </If>
      <Button
        testID={`rich-send-btn-${props.nodeId}`}
        disabled={isDisabled()}
        onPress={() => {
          const txt = props.text();
          if (!isDisabled() && txt) void props.ctx.onSend(props.receiptKey(), txt);
        }}
        hoverStyle={btn().hoverStyle}
        activeStyle={btn().activeStyle}
        style={{
          ...btn().style,
          alignSelf: "flex-start",
          opacity: isDisabled() ? 0.55 : 1,
        }}
      >
        <Text style={btn().textStyle}>
          {status() === "sending"
            ? tr("richAnswer.sending")
            : status() === "sent"
              ? tr("richAnswer.sent")
              : props.label() || tr("richAnswer.send")}
        </Text>
      </Button>
      <If when={status() === "failed"}>
        <Text style={{ fontSize: FONT.xs, color: props.ctx.palette().danger }}>
          {tr("richAnswer.sendFailed")}
        </Text>
      </If>
    </View>
  );
}

export function RichAnswerMediaNode(props: {
  kind: () => string;
  node: () => RichNode | undefined;
  label: () => string;
  caption: () => string;
  palette: () => RichPalette;
}): JSX.Element {
  const safeSrc = () => {
    const n = props.node();
    return n ? richMediaSource(n) : null;
  };
  return (
    <If when={safeSrc()}>
      {(src) => (
        <View style={{ gap: SPACE["1.5"], minWidth: 0 }}>
          <If when={props.kind() === "image"}>
            <ChatImageView
              src={src()}
              filename={props.node() ? richString(props.node()!, "alt", props.label() || "image") : "image"}
              variant="tool-output"
            />
          </If>
          <If when={props.kind() === "video"}>
            <If
              when={Boolean(youtubeVideo(src()))}
              else={
                <ChatVideoView
                  src={src()}
                  filename={props.label() || "video"}
                  variant="tool-output"
                />
              }
            >
              <VideoSitePreview
                src={src()}
                title={props.label() || (props.node() ? richString(props.node()!, "alt", "video") : "video")}
              />
            </If>
          </If>
          <If when={props.kind() === "audio"}>
            <ChatAudioCard
              track={{
                audioUrl: src(),
                title: props.label() || undefined,
                tags: props.caption() || undefined,
                coverUrl:
                  (props.node() ? richSafeMediaUrl(richString(props.node()!, "cover")) : null) || undefined,
                durationSeconds: (props.node() ? richNumber(props.node()!, "duration", 0) : 0) || undefined,
              }}
            />
          </If>
          <If when={Boolean(props.caption()) && props.kind() !== "audio"}>
            <Text style={{ fontSize: FONT.xs, color: props.palette().secondary }}>{props.caption()}</Text>
          </If>
        </View>
      )}
    </If>
  );
}

export function RichAnswerMarkdownNode(props: {
  node: () => RichNode | undefined;
  caption: () => string;
  palette: () => RichPalette;
  ctx: RichNodeCtx;
}): JSX.Element {
  const markdownSource = () => {
    const n = props.node();
    return n ? richMarkdown(n) : null;
  };
  return (
    <View style={{ gap: SPACE["1.5"], minWidth: 0 }}>
      <MarkdownRenderer
        content={markdownSource() ?? ""}
        isStreaming={!props.ctx.complete()}
        files={props.ctx.host()?.files}
        ownLinks={props.ctx.host()?.ownLinks}
        openIn={props.ctx.host()?.openIn}
        onLinkPress={props.ctx.host() ? ({ url }) => props.ctx.host()?.onLink(url) : undefined}
      />
      <If when={Boolean(props.caption())}>
        <Text style={{ fontSize: FONT.xs, color: props.palette().secondary }}>{props.caption()}</Text>
      </If>
    </View>
  );
}

export function RichAnswerSvgNode(props: {
  id: string;
  node: () => RichNode | undefined;
  palette: () => RichPalette;
}): JSX.Element {
  const vec = () =>
    props.node()
      ? richVector(props.node()!, props.palette())
      : { viewBox: "0 0 320 180", width: 320, height: 180, shapes: [] };
  const uri = () => buildRichVectorSvgDataUri(vec(), props.palette().primary);
  const dims = () => {
    const v = vec();
    const w = Math.min(640, v.width);
    const aspect = v.width > 0 ? v.height / v.width : 0.5625;
    return { width: w, height: Math.max(80, Math.min(360, Math.round(w * aspect))) };
  };
  return (
    <Image
      testID={`rich-svg-${props.id}`}
      src={uri()}
      style={{
        width: dims().width,
        maxWidth: "100%",
        height: dims().height,
        objectFit: "contain",
      }}
    />
  );
}

export function RichAnswerChartNode(props: {
  id: string;
  node: () => RichNode | undefined;
  label: () => string;
  palette: () => RichPalette;
  ctx: RichNodeCtx;
}): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const isLine = () => (props.node() ? richString(props.node()!, "variant") === "line" : false);
  const data = () => (props.node() ? richChart(props.node()!, props.ctx.values()) : []);
  const linePlot = () => {
    const n = props.node();
    return richLinePlot(data(), 480, n?.props ?? {});
  };
  const lineUri = () => {
    const n = props.node();
    const p = props.palette();
    return buildRichLineChartSvgDataUri({
      ...linePlot(),
      showGrid: n?.props.showGrid !== false,
      showPoints: n?.props.showPoints !== false,
      strokeWidth: n ? richNumber(n, "strokeWidth", 2) : 2,
      pointRadius: n ? richNumber(n, "pointRadius", 3) : 3,
      lineColor: richColor(n?.props.color, p) ?? p.primary,
      gridColor: p.border,
      axisColor: p.secondary,
      valueColor: p.primary,
    });
  };
  const barBounds = () => {
    const d = data();
    const min = Math.min(0, ...d.map((item) => item.value));
    const max = Math.max(0, ...d.map((item) => item.value));
    const span = max - min || 1;
    return { min, span, zeroPct: ((0 - min) / span) * 100 };
  };
  const barColors = () => (Array.isArray(props.node()?.props.colors) ? (props.node()!.props.colors as unknown[]) : []);
  return (
    <If
      when={isLine()}
      else={
        <View testID={`rich-chart-bar-${props.id}`} style={{ gap: SPACE["3"], minWidth: 0 }}>
          <If when={Boolean(props.label())}>
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: props.palette().primary }}>
              {props.label()}
            </Text>
          </If>
          <Each of={data().map((item, idx) => ({ item, idx }))} key={(e) => `${e.idx}-${e.item.label}`}>
            {(entry) => {
              const geom = () => {
                const b = barBounds();
                const v = entry().item.value;
                const leftPct = v >= 0 ? b.zeroPct : Math.max(0, ((v - b.min) / b.span) * 100);
                const widthPct = Math.max(0, Math.min(100 - leftPct, (Math.abs(v) / b.span) * 100));
                return { leftPct, widthPct };
              };
              const barColor = () =>
                richColor(barColors()[entry().idx], props.palette()) ??
                richColor(props.node()?.props.color, props.palette()) ??
                props.palette().secondary;
              return (
                <View style={{ gap: SPACE["1.5"] }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", gap: SPACE["3"] }}>
                    <Text style={{ fontSize: FONT.xs, color: props.palette().primary }}>{entry().item.label}</Text>
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: props.palette().primary }}>
                      {String(entry().item.value)}
                    </Text>
                  </View>
                  <View
                    style={{
                      height: 8,
                      width: "100%",
                      borderRadius: 2,
                      backgroundColor: themeColor("slider-track", tokens().borderDefault),
                      overflow: "hidden",
                    }}
                  >
                    <View
                      style={{
                        height: "100%",
                        marginLeft: `${geom().leftPct}%`,
                        width: `${geom().widthPct}%`,
                        backgroundColor: barColor(),
                      }}
                    />
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      }
    >
      <View testID={`rich-chart-line-${props.id}`} style={{ gap: SPACE["2"], minWidth: 0 }}>
        <If when={Boolean(props.label())}>
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: props.palette().primary }}>
            {props.label()}
          </Text>
        </If>
        <Image
          src={lineUri()}
          style={{
            width: linePlot().width,
            maxWidth: "100%",
            height: linePlot().height,
            objectFit: "contain",
          }}
        />
      </View>
    </If>
  );
}
