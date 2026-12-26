/**
 * [INPUT]:  The pictures a tool gave back (`SoloToolCall.images`): data in memory, an address, or a path.
 * [OUTPUT]: `ToolImages` shows them; a press enlarges one. `PathImage` shows the picture at a path, once it has been read.
 * [POS]:    `src/components/chat/`: below a step of the work, and in the reply where a picture is what was asked for.
 */
import { View, effect, linkedSignal, untracked, type JSX } from "nsh";
import { chatImageUri } from "../../state/app/chatFiles";
import { reportSilentError } from "../../state/diagnosticsStore";
import { isKeptImage, toolImageData } from "../../state/toolImageStore";
import { SPACE } from "../../theme/scale";
import type { SoloToolCall } from "../../transport/types";
import { ChatImageView } from "./ChatMediaViews";
import type { ToolHost } from "./toolHost";

const nameOf = (src: string): string => (src.startsWith("data:") || isKeptImage(src) ? "image" : (src.split(/[/\\]/).pop() ?? src));

export function PathImage(props: { src: string; name?: string; call?: SoloToolCall; host?: ToolHost; /** While it is read, or when it cannot be. */ instead?: () => JSX.Element }): JSX.Element {
  const uri = linkedSignal(() => {
    const { src } = props;
    if (isKeptImage(src)) return toolImageData(src) ?? "";
    if (/^(?:data|https?):/i.test(src)) return src;
    return "";
  });
  let last = "";
  effect(() => {
    const { src } = props;
    // It may be known only later where it is; once it is there nothing is asked again.
    if (src === last && untracked(uri)) return;
    last = src;
    if (isKeptImage(src) || /^(?:data|https?):/i.test(src)) return;
    const { call, host } = untracked(() => ({ call: props.call, host: props.host }));
    let wanted = true;
    void (host ? host.loadImage(src, call) : chatImageUri(src)).then(
      (loaded) => {
        if (wanted) uri.set(loaded);
      },
      (err) => reportSilentError("chat.toolImage", err),
    );
    return () => {
      wanted = false;
    };
  });
  return (
    <If when={uri()} else={props.instead?.()}>
      {(src) => <ChatImageView src={src()} filename={props.name || nameOf(props.src)} variant="tool-output" />}
    </If>
  );
}

export function ToolImages(props: { call: SoloToolCall; delivered: boolean; host?: ToolHost; indent?: number }): JSX.Element {
  const images = () => (props.call.images ?? []).filter((image) => Boolean(image.delivered) === props.delivered);
  return (
    <If when={images().length > 0}>
      <View testID={`tool-images-${props.call.id}`} style={{ minWidth: 0, gap: SPACE["3"], paddingVertical: SPACE["2"], paddingLeft: props.indent ?? 0 }}>
        <Each of={images()} key={(image) => image.src}>
          {(image) => <PathImage src={image().src} call={props.call} host={props.host} />}
        </Each>
      </View>
    </If>
  );
}
