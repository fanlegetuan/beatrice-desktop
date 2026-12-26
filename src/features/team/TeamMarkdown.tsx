/**
 * [INPUT]:  Team text (descriptions, comments, chat, source snapshots) as Markdown.
 * [OUTPUT]: `TeamMarkdown` — `MarkdownRenderer` that also shows images and files placed in the text as
 *           `attachment://<blob_id>`; pressing one opens the attachment preview. Mentions and the numbers of issues are links, `==text==` is highlighted. HTML in a fenced block is shown as the page it is.
 * [POS]:    Markdown surface of the Team views (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Image, openUrl, signal, Text, View } from "nsh";
import { Button, type TextViewCodeBlock, type TextViewSelectionEvent } from "nsh/base";
import type { AnswerHost } from "../../components/chat/AnswerText";
import { PathImage } from "../../components/chat/ToolImages";
import type { ToolHost } from "../../components/chat/toolHost";
import { handleChatDeepLinkPress } from "../../components/chat/InlineLinkChips";
import { MarkdownRenderer, type MarkdownRendererProps } from "../../components/chat/MarkdownRenderer";
import { Icon } from "../../components/Icon";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { isTeamMention, openTeamMention, teamTextLinks } from "../../state/issueRefs";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { WebLinkCard, mentionChip } from "./MentionChip";
import { HtmlBlock } from "./HtmlBlock";
import { openAttachmentReference } from "./TeamAttachmentPreview";
import { fenceTitle } from "./htmlBlockModel";
import { markAnnotatedQuotes, markSearchMatches, withMarks } from "./keptPieces";
import { attachmentBlobId, hasAttachmentReference, loadBlobImageUri } from "./teamBlobImages";

type ImageLayout = "thumbnails" | "full";

const IMAGE_BOX: Record<ImageLayout, { width: number; height: number }> = {
  thumbnails: { width: 260, height: 200 },
  full: { width: 680, height: 520 },
};

const teamText = (
  text: string,
  highlightQuery?: string,
  annotations?: readonly { index: number; quote: string }[],
): string =>
  teamTextLinks(
    withMarks(
      markSearchMatches(
        annotations && annotations.length > 0 ? markAnnotatedQuotes(text, annotations) : text,
        highlightQuery ?? "",
      ),
    ),
  );

const WEB = /^https?:\/\//i;

/** Everyone and everything mentioned leads to its page, an address to the browser. */
const LINKS: MarkdownRendererProps["ownLinks"] = {
  is: (url) => (isTeamMention(url) ? "whole" : WEB.test(url)),
  chip: (url, label, type) =>
    mentionChip(url, label, type) ?? (
      <View copyText={label}>
        <WebLinkCard
          url={url}
          onOpen={() => openReference(url)}
          trigger={
            <Button testID="markdown-own-link" role="link" onPress={() => openReference(url)} hoverStyle={{ opacity: 0.78 }}>
              <Text style={{ fontSize: type.bodySize, lineHeight: type.bodyLineHeight, color: themeColor("msg-assistant-text", activeTheme().tokens.textPrimary), textDecorationLine: "underline" }}>{label}</Text>
            </Button>
          }
        />
      </View>
    ),
  menu: () => {},
};

function openReference(url: string, label = ""): void {
  if (isTeamMention(url)) return openTeamMention(url);
  const blobId = attachmentBlobId(url);
  if (blobId) void openAttachmentReference(blobId, label);
  else if (WEB.test(url)) {
    void openUrl(url).catch((err) => reportSilentError("team.markdown.openUrl", err));
  }
}

/** For the replies of a team chat. `fill` puts a text into the message being written; `tools` knows the files its paths stand for. */
export const teamAnswerHost = (fill: (text: string) => void, tools: ToolHost): AnswerHost => {
  // The same one for as long as the reply is there: another one would make every picture anew with each word that comes in.
  const picture = (image: { src: string; alt?: string }) =>
    attachmentBlobId(image.src) ? (
      <TextImage src={image.src} alt={image.alt ?? ""} layout="full" />
    ) : (
      <PathImage src={image.src} name={image.alt} host={tools} instead={() => <NamedImage name={image.alt || image.src} />} />
    );
  return {
    shown: teamText,
    ownLinks: LINKS,
    onLink: (url) => (attachmentBlobId(url) || isTeamMention(url) || /^https?:/i.test(url) ? openReference(url) : handleChatDeepLinkPress(url)),
    renderImage: (text) => (/!\[|<img|attachment/i.test(text) ? picture : undefined),
    send: (text) => Promise.resolve(fill(text)),
  };
};

const pageOf = (block: TextViewCodeBlock) =>
  block.language?.toLowerCase() === "html" ? <HtmlBlock html={block.code} title={fenceTitle(block.meta)} /> : null;

export function TeamMarkdown(props: {
  content: string;
  testID?: string;
  railCompact?: boolean;
  imageLayout?: ImageLayout;
  highlightQuery?: string;
  annotations?: readonly { index: number; quote: string }[];
  onSelectionChange?: (event: TextViewSelectionEvent) => void;
}) {
  return (
    <MarkdownRenderer
      testID={props.testID}
      content={teamText(props.content, props.highlightQuery, props.annotations)}
      ownLinks={LINKS}
      railCompact={props.railCompact}
      imageLayout={props.imageLayout}
      onSelectionChange={props.onSelectionChange}
      onLinkPress={({ url }) => openReference(url)}
      codeBlock={pageOf}
      renderImage={
        hasAttachmentReference(props.content)
          ? (image) => <TextImage src={image.src} alt={image.alt ?? ""} layout={props.imageLayout ?? "thumbnails"} />
          : undefined
      }
    />
  );
}

/** For a picture that is not there. */
function NamedImage(props: { name: string }) {
  const tokens = () => activeTheme().tokens;
  return (
    <View style={{ alignSelf: "flex-start", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}>
      <Icon name="image" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
      <Text style={{ flexShrink: 1, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>{props.name}</Text>
    </View>
  );
}

export function TextImage(props: { src: string; alt: string; layout: ImageLayout; /** Else it opens by itself. */ onPress?: () => void }) {
  const blobId = attachmentBlobId(props.src);
  const uri = signal(blobId ? "" : props.src);
  const natural = signal<{ width: number; height: number } | null>(null);
  const creds = credentials();
  if (blobId && connectionMode() === "real" && creds) {
    void loadBlobImageUri(creds, blobId, refreshCurrentCredentials)
      .then((loaded) => uri.set(loaded))
      .catch((err) => reportSilentError("team.markdown.loadImage", err));
  }
  /** Fits the picture in its box without enlarging it. */
  const size = () => {
    const box = IMAGE_BOX[props.layout];
    const n = natural();
    if (!n || n.width <= 0 || n.height <= 0) return box;
    const scale = Math.min(1, box.width / n.width, box.height / n.height);
    return { width: Math.round(n.width * scale), height: Math.round(n.height * scale) };
  };
  return (
    <Button
      testID={`team-inline-image-${blobId ?? "external"}`}
      accessibilityLabel={props.alt || props.src}
      onPress={() => (props.onPress ? props.onPress() : openReference(props.src, props.alt))}
      style={{ alignSelf: "flex-start", maxWidth: "100%" }}
    >
      <If
        when={Boolean(uri())}
        else={<NamedImage name={props.alt || (blobId ?? "")} />}
      >
        <Image
          src={uri()}
          onLoad={({ size: loaded }) => natural.set({ width: loaded.width, height: loaded.height })}
          style={{ ...size(), maxWidth: "100%", borderRadius: RADIUS.md, objectFit: "contain" }}
        />
      </If>
    </Button>
  );
}
