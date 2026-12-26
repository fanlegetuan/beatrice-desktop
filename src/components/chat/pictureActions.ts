/**
 * [INPUT]:  A picture shown in a conversation and what the user wants done with it.
 * [OUTPUT]: `copyShownPicture`, `saveShownPicture`, `saveShownVideo`, `sendShownPicture`, `revealShownPicture`, `openShownPicture`, each
 *           saying how it went; `pictureMenu`: the right click on one in a message, `largePictureMenu`: on the large view of it.
 * [POS]:    `src/components/chat/`, for the pictures of messages and the large view of one. Upstream: `ChatImageView.tsx`,
 *           `useImageClipboard.ts`, `DownloadImageMenuItem.tsx`, `ImageLightbox.tsx`.
 */
import { openUrl } from "nsh";
import { showToast, type MenuAction } from "../ui";
import { tr } from "../../i18n";
import { openPictureHere, revealPicture } from "../../state/app/chatFiles";
import { reportSilentError } from "../../state/diagnosticsStore";
import { copyPicture, drawPicture, pictureAsFile, pictureToSend, savePicture, type SendPicture } from "./pictureFile";
import type { Stroke } from "./pictureStrokes";

/** `work` says what to tell the user, if anything. */
async function told(work: Promise<string | null>, failure: string): Promise<boolean> {
  try {
    const title = await work;
    if (title) showToast({ title, tone: "success" });
    return true;
  } catch (err) {
    reportSilentError(failure, err);
    showToast({ title: tr(failure), tone: "error" });
    return false;
  }
}

/** One of the web has no place on this computer. */
export const isWebPicture = (src: string): boolean => /^https?:/i.test(src);

export const copyShownPicture = (src: string, strokes: readonly Stroke[] = []): Promise<boolean> =>
  told(drawPicture(src, { strokes }).then((png) => copyPicture(png)).then(() => tr("chat.media.imageCopied")), "chat.media.copyFailed");

export const saveShownPicture = (src: string, title: string, strokes: readonly Stroke[] = []): Promise<boolean> =>
  told(savePicture(src, title, strokes).then((saved) => (saved ? tr("chat.media.imageSaved") : null)), "chat.media.saveFailed");

export const saveShownVideo = (src: string, title: string): Promise<boolean> => told(savePicture(src, title).then(() => null), "chat.media.saveFailed");

export const revealShownPicture = (src: string, title: string): Promise<boolean> =>
  told(pictureAsFile(src, title).then(revealPicture).then(() => null), "chat.media.openFolderFailed");

export const openShownPicture = (src: string, title: string): Promise<boolean> =>
  told(pictureAsFile(src, title).then(openPictureHere).then(() => null), "chat.media.openWithAppFailed");

export const sendShownPicture = (src: string, send: SendPicture, strokes: readonly Stroke[] = [], stored?: string): Promise<boolean> =>
  told(pictureToSend(src, strokes, stored).then(send).then(() => tr("chat.media.sentToChat")), "chat.media.sendToChatFailed");

export function openPictureInBrowser(src: string): void {
  void openUrl(src).catch((err) => {
    reportSilentError("chat.media.openInBrowser", err);
    showToast({ title: tr("chat.markdownRenderer.openLinkFailed"), tone: "error" });
  });
}

const copyIt = (src: string, strokes?: readonly Stroke[]): MenuAction => ({ id: "copy", icon: "copy", label: tr("chat.media.copyImage"), onSelect: () => void copyShownPicture(src, strokes) });
const revealIt = (src: string, title: string): MenuAction => ({ id: "reveal", icon: "folder-open", label: tr("chat.media.revealImage"), onSelect: () => void revealShownPicture(src, title) });

export const pictureMenu = (src: string, title: string): MenuAction[] => [
  { id: "download", icon: "download", label: tr("chat.shareImage.download"), onSelect: () => void saveShownPicture(src, title) },
  copyIt(src),
  ...(isWebPicture(src) ? [] : [revealIt(src, title)]),
];

export const largePictureMenu = (src: string, title: string, strokes: readonly Stroke[], able: { annotate?: () => void; send?: () => void }): MenuAction[] => [
  ...(able.annotate ? [{ id: "annotate", icon: "pen", label: tr("chat.media.annotate"), onSelect: able.annotate } as const] : []),
  copyIt(src, strokes),
  ...(isWebPicture(src)
    ? [{ id: "browser", icon: "globe", label: tr("chat.media.openInBrowser"), onSelect: () => openPictureInBrowser(src) } as const]
    : [revealIt(src, title), { id: "open", icon: "external-link", label: tr("chat.media.openWithApp"), onSelect: () => void openShownPicture(src, title) } as const]),
  { id: "save", icon: "download", label: tr("chat.media.saveAs"), onSelect: () => void saveShownPicture(src, title, strokes) },
  ...(able.send ? [{ id: "send", icon: "message-square-plus", label: tr("chat.media.sendToChat"), onSelect: able.send } as const] : []),
];
