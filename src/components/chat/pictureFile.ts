/**
 * [INPUT]:  `src/state/models/pictureFileModel.ts` (canonical L4 home) plus React context for `PictureReceiver`.
 * [OUTPUT]: `PictureReceiver` context and compatibility re-exports of picture IO helpers.
 * [POS]:    `src/components/chat/`.
 */
import { context } from "nsh";
import type { SendPicture } from "../../state/models/pictureFileModel";

export * from "../../state/models/pictureFileModel";

/** Around the messages of a conversation that takes pictures; `null` elsewhere, and while nothing can be sent there. */
export const PictureReceiver = context<() => SendPicture | null>(() => null);
