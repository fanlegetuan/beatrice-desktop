/**
 * [INPUT]:  A picture that went with a message to an agent, by its path in the project's folder.
 * [OUTPUT]: `SentPicture`: it, once it has been read. What was drawn on it can be changed and sent again.
 * [POS]:    `src/components/chat/`, for `UserMessageBubble.tsx`. Upstream: `ChatImageView.tsx` (`user-attached`).
 */
import { computed, type JSX } from "nsh";
import { sentPictureNow, sentPictureUri } from "../../state/app/attachedPictures";
import type { SoloAttachedFile } from "../../transport/types";
import { ChatImageView } from "./ChatMediaViews";

export function SentPicture(props: { testID: string; sessionId: string; file: SoloAttachedFile; name: string; /** While it is read, or when it cannot be. */ instead: JSX.Element }): JSX.Element {
  const known = computed(() => sentPictureNow(props.sessionId, props.file.remotePath));
  const read = computed(async () => {
    if (known()) return null;
    try {
      return await sentPictureUri(props.sessionId, props.file.remotePath);
    } catch {
      // It was deleted, or there is no connection: its name is shown.
      return null;
    }
  });
  const drawn = () => {
    const { sessionId, file } = props;
    return file.drawn && { strokes: file.drawn.strokes, stored: file.drawn.before, load: () => sentPictureUri(sessionId, file.drawn!.before) };
  };
  return (
    <If when={known() ?? read()} else={props.instead}>
      {(src) => <ChatImageView testID={props.testID} src={src()} filename={props.name} variant="user-attached" drawn={drawn()} />}
    </If>
  );
}
