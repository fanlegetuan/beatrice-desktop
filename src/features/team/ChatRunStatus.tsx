/**
 * [INPUT]:  The run of a team chat that is under way, and its reply so far.
 * [OUTPUT]: `ChatRunStatus`: the line right above the message field: who is at work, at what, and for how long.
 * [POS]:    `src/features/team/`, in `ChatMessageStream.tsx`. Upstream: `LiveStatus` in `chat/ChatRunSteps.tsx`.
 */
import { Text, View, createMotion, effect, reduceMotion, untracked, type JSX } from "nsh";
import { Spinner } from "../../components/Spinner";
import { replyStatus } from "../../components/chat/runStatus";
import { tr } from "../../i18n";
import { FONT, SPACE, WEIGHT } from "../../theme/scale";
import type { SoloMessage } from "../../transport/types";
import type { ChatPendingRun } from "../../transport/teamP2/chatApi";
import { useSharedClock } from "../../utils/sharedClock";
import { paint } from "../settings/SettingsKit";
import type { ChatRunStage } from "./employeesChatModel";
import { TeamAvatarBadge } from "./TeamNavBits";

/** Upstream lets a gleam run over the words; here they fade and return in the same time. */
const GLEAM = { keyframes: { opacity: [1, 0.5, 1] }, duration: 2500, iterations: "infinite" as const, frameRate: 24 };

export function runStatusText(stage: ChatRunStage, waitReason: string | null | undefined, reply: SoloMessage | undefined): string {
  if (stage === "agent" || stage === "starting") return replyStatus(reply) ?? tr("teamChat.stage.starting");
  if (stage === "queued" && waitReason === "node_busy") return tr("teamChat.stage.nodeBusy");
  if (stage === "queued" && waitReason === "employee_busy") return tr("teamChat.stage.employeeBusy");
  return `${tr(`teamChat.stage.${stage}`)}${stage === "waiting" && waitReason ? ` · ${waitReason}` : ""}`;
}

export function ChatRunStatus(props: {
  testID: string;
  stage: ChatRunStage;
  pending: ChatPendingRun | null;
  reply: SoloMessage | undefined;
  name: string;
  avatar?: string | null;
  employeeId?: string;
  maxWidth: number;
  /** What can be done about it, where the message field has no button to stop. */
  trailing?: JSX.Element;
}): JSX.Element {
  const shownAt = Date.now();
  const now = useSharedClock(1000);
  const seconds = (): number => {
    const began = Date.parse(props.pending?.created_at ?? props.pending?.started_at ?? "");
    // The clock of the server may be ahead.
    return Math.max(0, Math.floor((now() - (Number.isNaN(began) ? shownAt : Math.min(began, shownAt))) / 1000));
  };
  const motion = createMotion();
  effect(() => {
    if (props.stage === "waiting" || reduceMotion()) return untracked(() => motion.reset());
    void motion.play(GLEAM);
    return () => motion.stop();
  });
  return (
    <View
      testID={props.testID}
      accessibilityLabel={tr("teamChat.status.label")}
      style={{ width: "100%", maxWidth: props.maxWidth, alignSelf: "center", flexShrink: 0, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: SPACE["3"], paddingVertical: SPACE["1.5"] }}
    >
      <If when={props.name}>
        <>
          <TeamAvatarBadge kind="employee" size="sm" name={props.name} avatar={props.avatar} id={props.employeeId} />
          <Text style={{ flexShrink: 1, minWidth: 0, maxWidth: 200, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.name}</Text>
        </>
      </If>
      <Spinner size={14} color={paint.secondary()} />
      <View style={{ flexShrink: 1, minWidth: 0, opacity: motion.opacity }}>
        <Text testID={`${props.testID}-text`} style={{ fontSize: FONT.sm, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
          {runStatusText(props.stage, props.pending?.wait_reason, props.reply)}
        </Text>
      </View>
      <Text style={{ flexShrink: 0, fontSize: FONT.sm, color: paint.secondary() }}>{`· ${seconds()}s`}</Text>
      <View style={{ flex: 1 }} />
      {props.trailing}
    </View>
  );
}
