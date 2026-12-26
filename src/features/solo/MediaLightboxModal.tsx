/**
 * [INPUT]:  `state/lightboxStore.ts`: the picture, diagram or video that is shown large, and what is drawn on it.
 * [OUTPUT]: `MediaLightboxModal`: it over the whole window. The wheel zooms at the pointer, a drag moves, a double click zooms or goes
 *           back, a press beside it closes. Below it what can be done: copy, save, send to the conversation, draw on it first.
 * [POS]:    `src/features/solo/`, once in every window. Upstream: `ImageLightbox.tsx`, `MermaidLightbox.tsx`, `VideoLightbox.tsx`,
 *           `lightboxGestures.ts`.
 */
import { Canvas, Image, Text, Video, View, computed, effect, keymap, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { ActionMenuAt, AppMenu, AppMenuItem, beatriceTooltip, showToast, type MenuAction } from "../../components/ui";
import { useCopied } from "../../components/chat/BlockTools";
import { annotate as drawOn } from "../../components/chat/MarkdownBlocks";
import { DIAGRAM_MARGIN } from "../../components/chat/MarkdownMermaidBlock";
import { diagramName, standaloneSvg } from "../../components/chat/diagramFile";
import { copyShownPicture, isWebPicture, largePictureMenu, openPictureInBrowser, openShownPicture, saveShownPicture, saveShownVideo, sendShownPicture } from "../../components/chat/pictureActions";
import { copyPicture, drawPicture, readDataUri } from "../../components/chat/pictureFile";
import { drawStrokes, extended, pointIn, strokeWidth, type Stroke, type StrokePoint } from "../../components/chat/pictureStrokes";
import { tr, trVars } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { shownHere } from "../../state/frontWindow";
import {
  closeMediaLightbox,
  discardAnnotation,
  lightboxAnnotating,
  lightboxStrokes,
  mediaLightboxState,
  registerMediaPlayback,
  resetMediaLightboxZoom,
  stepLightboxGallery,
  zoomMediaLightbox,
} from "../../state/lightboxStore";
import { lightboxOverlayColor, themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { saveBytesLocally } from "../../utils/desktopDownload";

const ZOOM_STEP = 1.2;
const DOUBLE_CLICK_ZOOM = 2;
const DOUBLE_CLICK_MS = 350;
/** A press that moved less is a click. */
const CLICK_SLOP = 4;
const LINE_HEIGHT = 16;
const MARGIN = 80;

/** Reads natural pixel size; falls back to Blob header sniffing when `Image.getSize(dataUri)` is unavailable (e.g. headless runs). */
async function readImageSize(src: string): Promise<{ width: number; height: number }> {
  try {
    return await Image.getSize(src);
  } catch (err) {
    const data = readDataUri(src);
    if (!data || data.bytes.byteLength === 0) throw err;
    const copy = new Uint8Array(data.bytes.byteLength);
    copy.set(data.bytes);
    const url = URL.createObjectURL(new Blob([copy], { type: data.mime || "application/octet-stream" }));
    try {
      return await Image.getSize(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
const CARD_PADDING = 24;

const ORIGIN: StrokePoint = { x: 0, y: 0 };

/** From the wheel, at most half as large again with one turn. */
const wheelFactor = (delta: number): number => Math.exp(-Math.min(40, Math.max(-40, delta)) * 0.01);

const bar = {
  fill: () => themeColor("lightbox-toolbar-bg", activeTheme().tokens.surfaceElevated),
  border: () => themeColor("lightbox-toolbar-border", activeTheme().tokens.borderDefault),
  text: () => themeColor("lightbox-toolbar-fg", activeTheme().tokens.textPrimary),
  hover: () => themeColor("lightbox-toolbar-hover-bg", activeTheme().tokens.surfaceHover),
};

function ToolButton(props: { testID: string; icon: IconName; label: string; onPress?: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={beatriceTooltip(props.label, undefined, "top")}
      onPress={() => props.onPress?.()}
      hoverStyle={{ backgroundColor: bar.hover() }}
      style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name={props.icon} size={16} color={bar.text()} />
    </Button>
  );
}

const Divider = (): JSX.Element => <View style={{ width: 1, height: 20, marginHorizontal: SPACE["1"], backgroundColor: bar.border() }} />;

export function MediaLightboxModal(): JSX.Element {
  const state = shownHere(mediaLightboxState);
  const isOpen = computed(() => Boolean(state()));
  const stage = signal({ width: 0, height: 0 });
  const natural = signal<{ src: string; width: number; height: number } | null>(null);
  /** How far its middle is from the middle of the window. */
  const offset = signal<StrokePoint>(ORIGIN);
  const drawing = signal<Stroke | null>(null);
  const exporting = signal(false);
  const videoPaused = signal(false);
  const { copied, done } = useCopied();

  const isDiagram = () => state()?.kind === "mermaid";
  const isVideo = () => state()?.kind === "video";
  const annotating = () => lightboxAnnotating();
  const send = () => state()?.send ?? null;
  const canDraw = () => send() !== null || Boolean(state()?.save);
  const several = () => (state()?.gallery?.length ?? 0) > 1;

  /** The picture at its size on the screen. A diagram lies on a card that fills the window. */
  const box = computed(() => {
    const st = state();
    const { width, height } = stage();
    if (!st || width <= 0) return null;
    let fitted: { width: number; height: number };
    if (st.kind === "mermaid") fitted = { width: Math.max(1, Math.min(width - MARGIN, 1800)), height: Math.max(1, height - 140) };
    else {
      const own = natural();
      if (!own || own.src !== st.src || own.width <= 0 || own.height <= 0) return null;
      const scale = Math.min(1, Math.max(1, width - MARGIN) / own.width, Math.max(1, height - MARGIN) / own.height);
      fitted = { width: own.width * scale, height: own.height * scale };
    }
    const size = { width: fitted.width * st.scale, height: fitted.height * st.scale };
    return { ...size, x: (width - size.width) / 2 + offset().x, y: (height - size.height) / 2 + offset().y };
  });

  // Not the whole state: zooming changes that too.
  const kind = computed(() => state()?.kind);
  const shownSrc = computed(() => state()?.src);
  const place = computed(() => state()?.galleryIndex);
  effect(() => {
    const src = shownSrc();
    place();
    const what = kind();
    untracked(() => {
      offset.set(ORIGIN);
      drawing.set(null);
      exporting.set(false);
      copied.set(false);
      videoPaused.set(false);
    });
    if (!src) return;
    if (what === "video") {
      const playing = registerMediaPlayback(() => videoPaused.set(true));
      playing.notifyStarted();
      return () => playing.dispose();
    }
    if (what === "image") {
      let wanted = true;
      void readImageSize(src).then(
        (size) => wanted && natural.set({ src, width: size.width, height: size.height }),
        () => wanted && missing(),
      );
      return () => {
        wanted = false;
      };
    }
  });

  function missing(): void {
    showToast({ title: tr("chat.imageMissing.unavailable"), tone: "warning" });
    closeMediaLightbox();
  }

  /** Keeps what is at `at` where it is. */
  function zoom(factor: number, at?: StrokePoint): void {
    const before = state()?.scale;
    if (!before) return;
    zoomMediaLightbox(factor);
    const after = state()?.scale ?? before;
    if (after === before) return;
    if (after === 1 && !isDiagram()) return offset.set(ORIGIN);
    if (!at) return;
    const ratio = after / before;
    const from = { x: at.x - stage().width / 2, y: at.y - stage().height / 2 };
    offset.set({ x: from.x - (from.x - offset().x) * ratio, y: from.y - (from.y - offset().y) * ratio });
  }
  function resetView(): void {
    resetMediaLightboxZoom();
    offset.set(ORIGIN);
  }

  effect(() => {
    if (!isOpen()) return;
    const bound: Array<() => void> = [];
    const bind = (combo: string, run: () => void) => {
      try {
        bound.push(keymap.bind(combo, run, { when: "notEditing" }));
      } catch {
        // A key this system does not know.
      }
    };
    bind("plus", () => zoom(ZOOM_STEP));
    bind("shift+plus", () => zoom(ZOOM_STEP));
    bind("minus", () => zoom(1 / ZOOM_STEP));
    bind("0", resetView);
    bind("left", () => several() && !annotating() && stepLightboxGallery(-1));
    bind("right", () => several() && !annotating() && stepLightboxGallery(1));
    for (const combo of ["ctrl+z", "cmd+z"]) bind(combo, undo);
    return () => bound.forEach((unbind) => unbind());
  });

  const undo = () => lightboxAnnotating() && lightboxStrokes.update((strokes) => strokes.slice(0, -1));

  // The button is asked for with every move: a release outside the window is never heard of.
  let from: StrokePoint | null = null;
  let moved = 0;
  let lastClick = 0;

  function endStroke(): void {
    const stroke = drawing();
    if (!stroke) return;
    drawing.set(null);
    lightboxStrokes.update((strokes) => [...strokes, stroke]);
  }
  const isOn = (at: StrokePoint, area: { x: number; y: number; width: number; height: number }) =>
    at.x >= area.x && at.y >= area.y && at.x <= area.x + area.width && at.y <= area.y + area.height;

  function moveTo(at: StrokePoint, pressed: boolean): void {
    const area = box();
    if (!pressed || !area) {
      endStroke();
      from = null;
      moved = 0;
      return;
    }
    if (annotating()) {
      const point = pointIn(at, area);
      if (point) drawing.set(extended(drawing() ?? [], point));
      return;
    }
    if (from) {
      moved += Math.hypot(at.x - from.x, at.y - from.y);
      if (isDiagram() || (state()?.scale ?? 1) > 1) offset.set({ x: offset().x + at.x - from.x, y: offset().y + at.y - from.y });
    }
    from = { x: at.x, y: at.y };
  }

  function release(at: StrokePoint): void {
    const wasDragged = moved > CLICK_SLOP;
    from = null;
    moved = 0;
    const area = box();
    if (annotating()) {
      // A press without a move makes a dot.
      const point = area && isOn(at, area) ? pointIn(at, area) : null;
      if (!drawing() && point) drawing.set([point]);
      return endStroke();
    }
    if (wasDragged || !state()) return;
    if (!area || !isOn(at, area)) return closeMediaLightbox();
    const now = Date.now();
    if (now - lastClick > DOUBLE_CLICK_MS) {
      lastClick = now;
      return;
    }
    lastClick = 0;
    if (isDiagram() || state()?.scale !== 1) resetView();
    else zoom(DOUBLE_CLICK_ZOOM, at);
  }

  const diagramBackground = () => themeColor("msg-code-block-bg", activeTheme().tokens.surfaceCard);
  const diagramPng = (uri: string) => drawPicture(uri, { background: diagramBackground(), margin: DIAGRAM_MARGIN });

  async function copy(): Promise<void> {
    const st = state();
    if (!st) return;
    if (st.kind === "image") return void (await copyShownPicture(st.src, lightboxStrokes()));
    try {
      await copyPicture(await diagramPng(st.src), st.mermaidSource);
      done();
    } catch (err) {
      reportSilentError("lightbox.copyDiagram", err);
      showToast({ title: tr("chat.media.copyFailed"), tone: "error" });
    }
  }

  async function exportDiagram(kind: "png" | "svg" | "mmd"): Promise<void> {
    exporting.set(false);
    const st = state();
    if (!st) return;
    const source = st.mermaidSource ?? "";
    const utf8 = (text: string) => new TextEncoder().encode(text);
    try {
      const svg = () => new TextDecoder().decode(readDataUri(st.src)?.bytes ?? new Uint8Array());
      const bytes = kind === "mmd" ? utf8(source) : kind === "svg" ? utf8(standaloneSvg(svg(), diagramBackground())) : await diagramPng(st.src);
      const { path } = await saveBytesLocally(`${diagramName(source)}.${kind}`, bytes);
      showToast({ title: trVars("team.proj.files.downloaded", { path }), tone: "success" });
    } catch (err) {
      reportSilentError("lightbox.exportDiagram", err);
      showToast({ title: tr("chat.media.saveFailed"), tone: "error" });
    }
  }

  async function sendIt(): Promise<void> {
    const st = state();
    const to = send();
    if (!st || !to) return;
    const strokes = lightboxStrokes();
    if ((await sendShownPicture(st.src, to, strokes, st.stored)) && state()?.src === st.src) closeMediaLightbox();
  }

  /** Gives what is drawn back to the message the picture waits in. */
  function saveIt(): void {
    state()?.save?.(lightboxStrokes());
    closeMediaLightbox();
  }

  /** A diagram is drawn on as a picture. */
  function annotate(): void {
    const st = state();
    if (!st) return;
    if (st.kind === "image") return lightboxAnnotating.set(true);
    if (st.send) drawOn(diagramPng(st.src), st.title, st.send);
  }

  const menuAt = signal<{ x: number; y: number } | null>(null);
  function menu(): MenuAction[] {
    const st = state();
    if (st?.kind === "mermaid") return [{ id: "copy", icon: "copy", label: tr("chat.media.copyImage"), onSelect: () => void copy() }];
    if (st?.kind !== "image") return [];
    return largePictureMenu(st.src, st.title, lightboxStrokes(), {
      ...(canDraw() ? { annotate: () => lightboxAnnotating.set(true) } : {}),
      ...(send() ? { send: () => void sendIt() } : {}),
    });
  }

  const imageTools = (): JSX.Element => (
    <>
      <ToolButton testID="lightbox-copy-btn" icon="copy" label={tr("chat.media.copyImage")} onPress={() => void copy()} />
      <If
        when={isWebPicture(state()?.src ?? "")}
        else={<ToolButton testID="lightbox-open-btn" icon="external-link" label={tr("chat.media.openWithApp")} onPress={() => void openShownPicture(state()?.src ?? "", state()?.title ?? "")} />}
      >
        <ToolButton testID="lightbox-browser-btn" icon="globe" label={tr("chat.media.openInBrowser")} onPress={() => openPictureInBrowser(state()?.src ?? "")} />
      </If>
      <ToolButton testID="lightbox-save-btn" icon="download" label={tr("chat.media.saveAs")} onPress={() => void saveShownPicture(state()?.src ?? "", state()?.title ?? "", lightboxStrokes())} />
      <If when={canDraw()}>
        <Divider />
        <ToolButton testID="lightbox-annotate-btn" icon="pen" label={tr("chat.media.annotate")} onPress={annotate} />
      </If>
      <If when={send() !== null}>
        <ToolButton testID="lightbox-send-chat-btn" icon="message-square-plus" label={tr("chat.media.sendToChat")} onPress={() => void sendIt()} />
      </If>
    </>
  );

  const drawingTools = (): JSX.Element => (
    <>
      <ToolButton testID="lightbox-annotate-discard" icon="x" label={tr("chat.media.annotateDiscard")} onPress={discardAnnotation} />
      <ToolButton testID="lightbox-annotate-undo" icon="undo-2" label={tr("chat.media.annotateUndo")} onPress={undo} />
      <Divider />
      <If when={Boolean(state()?.save)} else={<ToolButton testID="lightbox-send-chat-btn" icon="message-square-plus" label={tr("chat.media.sendToChat")} onPress={() => void sendIt()} />}>
        <ToolButton testID="lightbox-annotate-save" icon="check" label={tr("chat.media.annotateSave")} onPress={saveIt} />
      </If>
    </>
  );

  const diagramTools = (): JSX.Element => (
    <>
      <ToolButton testID="lightbox-zoom-out" icon="minus" label={tr("chat.mermaidLightbox.zoomOut")} onPress={() => zoom(1 / ZOOM_STEP)} />
      <Text style={{ minWidth: 48, textAlign: "center", fontSize: FONT.xs, color: bar.text() }}>{`${Math.round((state()?.scale ?? 1) * 100)}%`}</Text>
      <ToolButton testID="lightbox-zoom-in" icon="plus" label={tr("chat.mermaidLightbox.zoomIn")} onPress={() => zoom(ZOOM_STEP)} />
      <Divider />
      <If when={send() !== null}>
        <ToolButton testID="lightbox-annotate-btn" icon="pen" label={tr("chat.mermaid.annotate")} onPress={annotate} />
      </If>
      <ToolButton testID="lightbox-copy-btn" icon={copied() ? "check" : "copy"} label={tr(copied() ? "chat.mermaid.copied" : "chat.mermaid.copy")} onPress={() => void copy()} />
      <AppMenu
        open={exporting()}
        onOpenChange={({ open }) => exporting.set(open)}
        placement="top"
        align="center"
        trigger={
          <Button testID="lightbox-export-btn" accessibilityLabel={tr("chat.mermaidLightbox.export")} tooltip={beatriceTooltip(tr("chat.mermaidLightbox.export"), undefined, "top")} hoverStyle={{ backgroundColor: bar.hover() }} style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}>
            <Icon name="download" size={16} color={bar.text()} />
          </Button>
        }
      >
        <AppMenuItem testID="lightbox-export-png" icon="image" label={tr("chat.mermaidLightbox.exportPng")} onSelect={() => void exportDiagram("png")} />
        <AppMenuItem testID="lightbox-export-svg" icon="image" label={tr("chat.mermaidLightbox.exportSvg")} onSelect={() => void exportDiagram("svg")} />
        <AppMenuItem testID="lightbox-export-mmd" icon="code-2" label={tr("chat.mermaidLightbox.exportSource")} onSelect={() => void exportDiagram("mmd")} />
      </AppMenu>
      <ToolButton testID="lightbox-close-btn" icon="x" label={tr("chat.mermaidLightbox.close")} onPress={closeMediaLightbox} />
    </>
  );

  const videoTools = (): JSX.Element => (
    <>
      <If when={/^https?:/i.test(state()?.src ?? "")}>
        <ToolButton testID="lightbox-browser-btn" icon="globe" label={tr("chat.media.openInBrowser")} onPress={() => openPictureInBrowser(state()?.src ?? "")} />
      </If>
      <ToolButton testID="lightbox-save-btn" icon="download" label={tr("chat.media.saveAs")} onPress={() => void saveShownVideo(state()?.src ?? "", state()?.title ?? "")} />
      <ToolButton testID="lightbox-close-btn" icon="x" label={tr("chat.mermaidLightbox.close")} onPress={closeMediaLightbox} />
    </>
  );

  const turn = (side: "left" | "right"): JSX.Element => (
    <Button
      testID={side === "left" ? "lightbox-prev-btn" : "lightbox-next-btn"}
      accessibilityLabel={tr(side === "left" ? "chat.media.prevImage" : "chat.media.nextImage")}
      onPress={() => stepLightboxGallery(side === "left" ? -1 : 1)}
      style={{ position: "absolute", top: Math.max(0, stage().height / 2 - 24), [side]: 24, width: 48, height: 48, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.45)" }}
    >
      <Icon name={side === "left" ? "chevron-left" : "chevron-right"} size={28} color="#ffffff" />
    </Button>
  );

  return (
    <If when={isOpen()}>
      <View testID="media-lightbox-modal" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 80, overflow: "hidden", backgroundColor: lightboxOverlayColor() }}>
        <View
          testID="lightbox-stage"
          onLayout={({ bounds }) => stage.set({ width: bounds.size.width, height: bounds.size.height })}
          onMouseMove={({ position, pressedButton }) => moveTo(position, pressedButton === "left")}
          onMouseUp={({ position, button }) => button === "left" && release(position)}
          onContextMenu={({ position }) => !annotating() && !isVideo() && menuAt.set(position)}
          onWheel={({ position, delta, deltaMode, modifiers }) => {
            const size = deltaMode === "lines" ? LINE_HEIGHT : 1;
            if (!isDiagram() || modifiers.control || modifiers.platform) return zoom(wheelFactor(delta.y * size), position);
            if ((state()?.scale ?? 1) > 1) offset.set({ x: offset().x - delta.x * size, y: offset().y - delta.y * size });
          }}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, cursor: annotating() ? "crosshair" : isDiagram() || (state()?.scale ?? 1) > 1 ? "grab" : "default" }}
        >
          <If when={!isVideo() ? box() : null}>
            {(area) => (
              <View
                style={{
                  position: "absolute",
                  left: area().x,
                  top: area().y,
                  width: area().width,
                  height: area().height,
                  ...(isDiagram()
                    ? {
                        padding: CARD_PADDING * (state()?.scale ?? 1),
                        borderRadius: RADIUS.xl,
                        borderWidth: 1,
                        borderColor: themeColor("msg-code-block-border", activeTheme().tokens.borderDefault),
                        backgroundColor: diagramBackground(),
                        boxShadow: themeShadow("menu"),
                      }
                    : {}),
                }}
              >
                <Image testID="lightbox-preview-image" src={state()?.src ?? ""} onError={missing} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                <If when={lightboxStrokes().length > 0 || drawing() !== null}>
                  <Canvas
                    draw={(cx, size) => {
                      const own = natural();
                      // As thick beside the picture as in the copy that is sent.
                      const line = own ? (strokeWidth(own.width, own.height) * size.width) / own.width : 4;
                      const current = drawing();
                      drawStrokes(cx, current ? [...lightboxStrokes(), current] : lightboxStrokes(), size.width, size.height, line);
                    }}
                    style={{ pointerEvents: "none", position: "absolute", top: 0, left: 0, width: "100%", height: "100%" }}
                  />
                </If>
              </View>
            )}
          </If>
        </View>

        <If when={isVideo()}>
          <View style={{ pointerEvents: "box-none", position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", padding: SPACE["10"] }}>
            <Video
              testID="lightbox-preview-video"
              src={state()?.src ?? ""}
              controls
              repeat
              paused={videoPaused()}
              onError={() => {
                showToast({ title: tr("chat.media.videoUnavailable"), tone: "warning" });
                closeMediaLightbox();
              }}
              style={{ width: 720, height: 420, maxWidth: "100%", borderRadius: RADIUS.lg }}
            />
          </View>
        </If>

        <If when={several() && !annotating()}>
          {turn("left")}
          {turn("right")}
          <View style={{ pointerEvents: "none", position: "absolute", top: 24, left: 0, right: 0, alignItems: "center" }}>
            <View style={{ paddingHorizontal: SPACE["3"], paddingVertical: SPACE["1"], borderRadius: RADIUS.full, backgroundColor: "rgba(0,0,0,0.45)" }}>
              <Text testID="lightbox-counter" style={{ fontSize: FONT["13"], color: "#ffffff" }}>{`${(state()?.galleryIndex ?? 0) + 1} / ${state()?.gallery?.length ?? 1}`}</Text>
            </View>
          </View>
        </If>

        <View style={{ pointerEvents: "box-none", position: "absolute", bottom: SPACE["6"], left: 0, right: 0, alignItems: "center" }}>
          <View testID="lightbox-toolbar" style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: bar.border(), backgroundColor: bar.fill() }}>
            <If when={annotating()} else={<If when={isDiagram()} else={<If when={isVideo()} else={imageTools()}>{videoTools()}</If>}>{diagramTools()}</If>}>
              {drawingTools()}
            </If>
          </View>
        </View>
        <ActionMenuAt testID="lightbox-menu" at={menuAt()} actions={menu} onClose={() => menuAt.set(null)} />
      </View>
    </If>
  );
}
