/**
 * [INPUT]:  One stretch of text of a reply.
 * [OUTPUT]: The text with its components, links, pictures and files. Files open from here (`state/app/chatFiles.ts`).
 * [POS]:    `src/components/chat/`, placed by `AssistantMessageRow.tsx`, also between the work of a reply.
 */
import { View, computed, type JSX } from "nsh";
import type { TextViewSelectionEvent } from "nsh/base";
import { isShownAsFile, openChatFile, popupChatFileMenu } from "../../state/app/chatFiles";
import { sendSoloMessage } from "../../state/appStore";
import type { MentionProps } from "../../features/team/MentionChip";
import { isTeamMention, openTeamMention, soloTextLinks, teamMention } from "../../state/issueRefs";
import { openImageLightbox } from "../../state/lightboxStore";
import { SPACE } from "../../theme/scale";
import { parsePullRequestLink } from "../../protocol/pullRequestLink";
import { createLazyComponent } from "../LazyMount";
import { handleChatDeepLinkPress, openWebLinkIn, popupWebLinkMenu } from "./InlineLinkChips";

const LazyMentionChip = createLazyComponent<MentionProps>("MentionChip", async () => {
  const mod = await import("../../features/team/MentionChip");
  return mod.MentionChip;
});

function lazyMentionChip(url: string, label: string, type: { bodySize: number; bodyLineHeight: number }): JSX.Element | null {
  const named = teamMention(url);
  return named && <LazyMentionChip url={url} kind={named.kind} id={named.id} label={label} fontSize={type.bodySize} lineHeight={type.bodyLineHeight} />;
}
import { PathImage } from "./ToolImages";
import { MarkdownRenderer, type MarkdownRendererProps } from "./MarkdownRenderer";
import { RichAnswer } from "./RichAnswer";
import { pathIn } from "./fileTypes";
import { splitRichAnswer } from "./richAnswerModel";

const FILES: MarkdownRendererProps["files"] = {
  find(text) {
    const found = pathIn(text);
    return found && isShownAsFile(found) ? found : null;
  },
  open: (file) => void openChatFile(file.path, file.line),
  menu: popupChatFileMenu,
};

/** Where the text belongs: what its links, pictures and files open, and to whom its components write. */
export interface AnswerHost {
  /** The text as it is read. */
  shown?: (text: string) => string;
  files?: MarkdownRendererProps["files"];
  ownLinks?: MarkdownRendererProps["ownLinks"];
  openIn?: MarkdownRendererProps["openIn"];
  onLink: (url: string) => void;
  renderImage?: (text: string) => MarkdownRendererProps["renderImage"];
  send: (text: string) => Promise<unknown>;
}

/** A picture in the folder of the task has to be read first. */
const LOCAL_PICTURE = /!\[[^\]]*\]\((?!https?:|data:)/i;
const picture = (image: { src: string; alt?: string }): JSX.Element => <PathImage src={image.src} name={image.alt} />;

const TASK: AnswerHost = {
  shown: soloTextLinks,
  files: FILES,
  ownLinks: {
    is: (url) => (isTeamMention(url) ? "whole" : parsePullRequestLink(url) !== null),
    chip: lazyMentionChip,
    menu: (url, position) => {
      if (!isTeamMention(url)) popupWebLinkMenu(url, position);
    },
  },
  openIn: openWebLinkIn,
  renderImage: (text) => (LOCAL_PICTURE.test(text) ? picture : undefined),
  onLink: (url) => (isTeamMention(url) ? openTeamMention(url) : handleChatDeepLinkPress(url)),
  send: (text) => sendSoloMessage(text, { literalText: true, independent: true }),
};

export function AnswerText(props: {
  text: string;
  testID?: string;
  /** Names this stretch; what is entered in its components is kept by it. */
  scope: string;
  streaming: boolean;
  railCompact: boolean;
  shortTableFitContent: boolean;
  onSelectionChange?: (event: TextViewSelectionEvent) => void;
  /** Else the open task. */
  host?: AnswerHost;
}): JSX.Element {
  const host = () => props.host ?? TASK;
  const text = computed(() => host().shown?.(props.text) ?? props.text);
  const parts = computed(() => splitRichAnswer(text()).map((part, index) => ({ part, index })));

  // Asked and not given: a value read here would make a new view with every word that comes in.
  const markdown = (content: () => string, first: () => boolean): JSX.Element => (
    <MarkdownRenderer
      testID={first() ? props.testID : undefined}
      content={content()}
      isStreaming={props.streaming}
      railCompact={props.railCompact}
      shortTableFitContent={props.shortTableFitContent}
      files={host().files}
      ownLinks={host().ownLinks}
      openIn={host().openIn}
      onLinkPress={({ url }) => host().onLink(url)}
      renderImage={host().renderImage?.(content())}
      picture={picture}
      onImagePress={({ image }) => openImageLightbox(image.src, image.alt || "Image")}
      onSelectionChange={props.onSelectionChange}
    />
  );

  return (
    <If when={parts().some(({ part }) => part.kind === "rich")} else={markdown(text, () => true)}>
      <View style={{ width: "100%", minWidth: 0, gap: SPACE["3"] }}>
        <Each of={parts()} key={({ part }) => part.key}>
          {(entry) => (
            <If when={entry().part.kind === "rich"} else={markdown(() => entry().part.source, () => entry().index === 0)}>
              <RichAnswer
                testID={`solo-rich-answer-${props.scope}-${entry().part.key}`}
                source={entry().part.source}
                complete={entry().part.complete || !props.streaming}
                stateKey={`${props.scope}:${entry().part.key}`}
                host={host()}
                onSendMessage={(message) =>
                  host().send(message).then(
                    () => true,
                    () => false,
                  )
                }
              />
            </If>
          )}
        </Each>
      </View>
    </If>
  );
}
