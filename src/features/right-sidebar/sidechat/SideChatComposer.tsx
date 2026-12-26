/**
 * [INPUT]:  A side chat.
 * [OUTPUT]: The composer of the open task again, for this chat: with its questions and errors above it. Its draft, menus and
 *           editor are its own (`components/new-chat/composerTask.ts`).
 * [POS]:    `src/features/right-sidebar/sidechat/`. Upstream shows the whole conversation view here (`plugins/side-chat/index.tsx`).
 */
import { View, untracked, type JSX } from "nsh";
import { ErrorBanner } from "../../../components/chat/ErrorBanner";
import { ComposerTaskOf } from "../../../components/new-chat/composerTask";
import { dismissLiveSessionError, liveErrorBySession, retryLastFailedTurn } from "../../../state/appStore";
import { pendingAskBySession, pendingPlanBySession } from "../../../state/soloInteractionStore";
import { SPACE } from "../../../theme/scale";
import type { SoloSessionItem } from "../../../transport/types";
import { BeatriceComposer } from "../../solo/BeatriceComposer";
import { AskUserQuestionWizardCard, PlanViewerAndActionCard } from "../../solo/SoloInteractiveCards";
import { sideChatComposer } from "./sideChatActions";

export function SideChatComposer(props: { chat: SoloSessionItem }): JSX.Element {
  const id = () => props.chat.id;
  // The panel makes another one of these for another chat.
  const task = sideChatComposer(untracked(id));
  const waitsForAnswer = () => Boolean(pendingAskBySession()[id()] || pendingPlanBySession()[id()]);
  return (
    <View style={{ flexShrink: 0, paddingHorizontal: SPACE["2.5"], paddingBottom: SPACE["5"], gap: SPACE["2"] }}>
      <If when={liveErrorBySession()[id()]}>
        {(error) => (
          <ErrorBanner
            error={error().message}
            errorReason={error().reason}
            retryText={error().retryText}
            isRecoverable={error().recoverable}
            engine={props.chat.engine}
            modelId={props.chat.model}
            onRetry={() => retryLastFailedTurn(id())}
            onCancel={() => dismissLiveSessionError(id())}
          />
        )}
      </If>
      <AskUserQuestionWizardCard sessionId={id} />
      <PlanViewerAndActionCard sessionId={id} />
      <If when={!waitsForAnswer()}>
        <ComposerTaskOf.Provider value={task}>
          <BeatriceComposer variant="chat" railCompact={() => true} />
        </ComposerTaskOf.Provider>
      </If>
    </View>
  );
}
