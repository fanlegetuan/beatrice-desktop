/**
 * [INPUT]:  –
 * [OUTPUT]: `ToolHost`: what can be done with the files of a tool call where the work was done elsewhere than in the open task.
 * [POS]:    `src/components/chat/`, a type only. The chats of a team space bring one (`state/teamP2/chatFileStore.ts`).
 */
import type { SoloToolCall } from "../../transport/types";

export interface ToolHost {
  /** The file as the call left it can be shown. */
  canOpen: (call: SoloToolCall, path: string) => boolean;
  open: (call: SoloToolCall, path: string) => void;
  /** A picture as `data:`; "" while there is none. */
  loadImage: (path: string, call?: SoloToolCall) => Promise<string>;
}
