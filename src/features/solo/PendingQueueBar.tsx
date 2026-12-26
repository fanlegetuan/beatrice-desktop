/**
 * [INPUT]:  What waits in a task for the running turn: of the open one unless `sessionId` names another.
 * [OUTPUT]: `PendingQueueBar`: `PendingQueuePanel` with it. Nothing while the task asks something, as then there is no composer either.
 * [POS]:    `src/features/solo/`: at the end of the conversation (`SoloMessageStream`, `SideChatStream`), or above the composer while
 *           that end is not shown (`TaskView`).
 */
import { signal, type JSX } from "nsh";
import { PendingQueuePanel } from "../../components/new-chat/PendingQueuePanel";
import { activeSession, activeStreamingSessionIds, resumeQueuedDrain, steerQueuedMessageAction } from "../../state/appStore";
import { beginQueueEdit } from "../../state/app/queueEdit";
import {
  moveQueuedMessage,
  pendingAskBySession,
  pendingPlanBySession,
  queueEditOf,
  queuePausedBySession,
  queuedMessagesBySession,
  removeQueuedMessage,
  steeringQueuedIdsBySession,
} from "../../state/soloInteractionStore";

const NONE: readonly never[] = [];

export function PendingQueueBar(props: { sessionId?: () => string; inConversation?: boolean; railCompact?: boolean; maxWidth?: () => number } = {}): JSX.Element {
  const id = () => props.sessionId?.() ?? activeSession()?.id ?? "";
  const expanded = signal(false);
  return (
    <PendingQueuePanel
      sessionId={id}
      items={() => (pendingAskBySession()[id()] || pendingPlanBySession()[id()] ? NONE : (queuedMessagesBySession()[id()] ?? NONE))}
      paused={() => Boolean(queuePausedBySession()[id()])}
      turnRunning={() => Boolean(activeStreamingSessionIds()[id()])}
      editingId={() => queueEditOf(id())?.id ?? null}
      steeringIds={() => steeringQueuedIdsBySession()[id()] ?? NONE}
      expanded={expanded}
      onToggleExpanded={() => expanded.set(!expanded())}
      onEdit={(itemId) => beginQueueEdit(id(), itemId)}
      onSteer={(itemId) => void steerQueuedMessageAction(id(), itemId)}
      onRemove={(itemId) => removeQueuedMessage(id(), itemId)}
      onMove={(itemId, before) => moveQueuedMessage(id(), itemId, before)}
      onResume={() => resumeQueuedDrain(id())}
      inConversation={props.inConversation}
      railCompact={props.railCompact}
      maxWidth={props.maxWidth}
    />
  );
}
