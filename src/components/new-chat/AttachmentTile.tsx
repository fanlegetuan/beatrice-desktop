/**
 * [INPUT]:  A file waiting above the input to be sent.
 * [OUTPUT]: `AttachmentTile`: a picture as itself, any other file as a card with its kind, name and size. Pressing it shows
 *           the picture, to be drawn on, or the text; other files open with their own program, as in a reply, except those that
 *           would run something. The cross that takes it back appears under the pointer.
 * [POS]:    `src/components/new-chat/`, for the input of a task and of a side chat. Upstream: `ChatInput.tsx`
 *           (`AttachmentItem`), `AttachmentTypeThumb.tsx`, `ui/file-type-tile.tsx`. The system's own thumbnails of files are
 *           not asked for.
 */
import { Image, Text, View, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { trVars } from "../../i18n";
import { recallAttachmentPicture, redrawn } from "../../state/app/attachedPictures";
import { openChatFile } from "../../state/app/chatFiles";
import { attachmentPicture } from "../../state/attachmentPreviews";
import { openImageLightbox, openTextLightbox } from "../../state/lightboxStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { ComposerAttachment } from "../../transport/types";
import { formatBytes } from "../chat/chatMediaModel";
import { isDangerousFile, isTextFile } from "../chat/fileTypes";
import { STROKE_COLOR } from "../chat/pictureStrokes";
import { Icon } from "../Icon";
import { beatriceTooltip } from "../ui";
import { FILE_VISUAL_LABEL, extensionLabel, fileVisualKind, type FileVisualKind } from "./fileVisual";

const SIZE = 56;
const MAX_WIDTH = 220;

const t = () => activeTheme().tokens;

function badgeFill(kind: FileVisualKind): string | null {
  switch (kind) {
    case "pdf":
      return themeColor("file-badge-pdf", t().destructive);
    case "document":
      return themeColor("file-badge-doc", t().info);
    case "sheet":
      return themeColor("file-badge-sheet", t().success);
    case "slide":
      return themeColor("file-badge-slide", t().warning);
    case "code":
      return themeColor("file-badge-code", t().info);
    default:
      return null;
  }
}

/** A sheet of paper with a folded corner; only the badge has the colour of the kind. */
function FileTypePicture(props: { name: string; mimeType: string }): JSX.Element {
  const kind = () => fileVisualKind(props.name, props.mimeType);
  const label = () => FILE_VISUAL_LABEL[kind()];
  const paper = () => {
    const line = themeColor("text-placeholder", t().textTertiary);
    const stroke = `stroke="${line}" stroke-width="1.4"`;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none">` +
      `<path d="M6.5 2.5h11.2L25.5 10.3V27a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 27V4a1.5 1.5 0 0 1 1.5-1.5Z" fill="${themeColor("surface-elevated", t().surfaceElevated)}" ${stroke} stroke-linejoin="round"/>` +
      `<path d="M17.5 2.6V9a1.5 1.5 0 0 0 1.5 1.5h6.2" ${stroke} stroke-linejoin="round"/>` +
      `<path d="M9 14h13M9 17.5h13M9 21h7.5" ${stroke} stroke-linecap="round" opacity="${badgeFill(kind()) ? 0.35 : 0.9}"/></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  };
  return (
    <View style={{ width: 32, height: 32, position: "relative" }}>
      <Image src={paper()} style={{ width: 32, height: 32 }} />
      <If when={label()}>
        <View
          style={{
            position: "absolute",
            left: 3,
            top: 18.5,
            width: 26,
            height: 13.5,
            borderRadius: 3,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: badgeFill(kind()) ?? themeColor("surface-chip", t().surfaceChip),
          }}
        >
          <Text
            style={{
              fontSize: FONT["10"],
              lineHeight: 13,
              fontWeight: WEIGHT.medium,
              letterSpacing: 0.3,
              numberOfLines: 1,
              color: badgeFill(kind()) ? themeColor("file-badge-fg", "#ffffff") : themeColor("text-primary", t().textPrimary),
            }}
          >
            {label()}
          </Text>
        </View>
      </If>
    </View>
  );
}

/** `folder`: where the file was sent to. `onDraw` takes the file with what the user has drawn on it since. */
export function AttachmentTile(props: { testID?: string; file: ComposerAttachment; folder?: string; onRemove: () => void; onDraw: (file: ComposerAttachment) => void }): JSX.Element {
  const hovered = signal(false);
  const picture = () => props.file.drawing?.source ?? attachmentPicture(props.file.id);
  const isText = () => isTextFile(props.file.name) || ["text", "code"].includes(fileVisualKind(props.file.name, props.file.mimeType));
  const opens = () => Boolean(picture()) || isText() || (props.file.remotePath !== "" && !isDangerousFile(props.file.name));
  // One of a message begun before the app was started again.
  effect(() => {
    const { file, folder } = props;
    if (!picture()) untracked(() => void recallAttachmentPicture(file, folder));
  });
  const meta = () => [extensionLabel(props.file.name), props.file.size > 0 ? formatBytes(props.file.size) : ""].filter(Boolean).join(" · ");

  function show(): void {
    const src = picture();
    if (src) {
      const { file, onDraw } = props;
      const { source, strokes, stored } = file.drawing ?? { source: src, strokes: [], stored: file.remotePath || undefined };
      openImageLightbox(source, file.name, undefined, 0, { strokes, save: (next) => onDraw(redrawn(file, { source, strokes: next, ...(stored ? { stored } : {}) })) });
    } else if (isText()) openTextLightbox({ filePath: props.file.remotePath, fileName: props.file.name });
    else void openChatFile(props.file.remotePath, undefined, props.folder);
  }

  return (
    <View
      testID={props.testID}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      style={{ position: "relative", height: SIZE, flexShrink: 0, ...(picture() ? { width: SIZE } : { maxWidth: MAX_WIDTH }) }}
    >
      <Button
        accessibilityLabel={props.file.name}
        tooltip={beatriceTooltip(props.file.remotePath || props.file.name, undefined, "top")}
        disabled={!opens()}
        onPress={show}
        style={{ height: SIZE, maxWidth: MAX_WIDTH }}
      >
        <If
          when={picture()}
          else={
            <View
              style={{
                height: SIZE,
                maxWidth: MAX_WIDTH,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.xl,
                backgroundColor: themeColor("surface-chip", t().surfaceChip),
              }}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  flexShrink: 0,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: RADIUS.lg,
                  backgroundColor: themeColor("surface-elevated", t().surfaceElevated),
                }}
              >
                <FileTypePicture name={props.file.name} mimeType={props.file.mimeType} />
              </View>
              <View style={{ flexShrink: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", t().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.file.name}</Text>
                <If when={meta()}>
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", t().textSecondary), numberOfLines: 1 }}>{meta()}</Text>
                </If>
              </View>
            </View>
          }
        >
          {(src) => (
            <View style={{ position: "relative", width: SIZE, height: SIZE }}>
              <Image src={src()} style={{ width: SIZE, height: SIZE, borderRadius: RADIUS.lg, objectFit: "cover" }} />
              <If when={props.file.drawing?.strokes.length}>
                <View style={{ position: "absolute", top: 2, right: 2, width: 16, height: 16, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center", backgroundColor: STROKE_COLOR }}>
                  <Icon name="pen" size={10} color="#ffffff" />
                </View>
              </If>
            </View>
          )}
        </If>
      </Button>
      <Button
        testID={props.testID ? `${props.testID}-remove` : undefined}
        accessibilityLabel={trVars("teamChat.input.removeAttachment", { name: props.file.name })}
        onPress={props.onRemove}
        focusVisibleStyle={{ opacity: 1 }}
        style={{
          position: "absolute",
          top: -6,
          right: -6,
          width: 16,
          height: 16,
          borderRadius: RADIUS.full,
          alignItems: "center",
          justifyContent: "center",
          opacity: hovered() ? 1 : 0,
          backgroundColor: themeColor("file-remove-bg", t().textPrimary),
        }}
      >
        <Text style={{ fontSize: FONT["10"], lineHeight: 12, color: "#ffffff" }}>×</Text>
      </Button>
    </View>
  );
}
