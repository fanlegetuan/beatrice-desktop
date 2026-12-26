/**
 * Team Chat Contextual Wakeups & Queued-Turns Panel.
 * Aligned 1:1 with upstream `client/apps/desktop/src/renderer/features/team/chat/ChatWakeupsPanel.tsx`
 * & `ChatWindow.tsx:1083-1129`:
 *   - Renders ONLY when active wakeups, queued runs, or pending interactions actually exist.
 *   - Returns completely empty when count is 0 (no permanent P2 debug toolbar).
 */
import { Text, View, effect, linkedSignal, signal, untracked } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { currentLocale, tr, trVars } from "../../i18n";
import {
  connectionMode,
  credentials,
  refreshCurrentCredentials,
} from "../../state/appStore";
import {
  activeChatInteractions,
  activeChatPending,
  activeChatWakeups,
  chatInteractionsOf,
  chatPendingOf,
  chatWakeupsOf,
  markChatInteractionReplied,
  manageChatQueueAction,
  mutateChatWakeupAction,
  runChatCommandAction,
} from "../../state/teamP2Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { formatTeamReplyTime } from "./employeesChatModel";
import { messageOf } from "../../utils/errors";

export function buildChatInteractionReplyCommand(params: {
  interaction: { id: string; kind: string; request: Record<string, unknown> };
  decision: "allow" | "deny" | "answer";
  revision: number;
  answerText?: string;
  requestId?: string;
}): Record<string, unknown> {
  const { interaction: it, decision, revision } = params;
  const reqId =
    params.requestId ?? `reply-${it.id}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
  let responsePayload: Record<string, unknown>;
  if (it.kind === "plan_review") {
    responsePayload = {
      kind: "plan_review",
      behavior: decision === "deny" ? "deny" : "allow",
    };
  } else if (it.kind === "ask_user_question") {
    const answer = (params.answerText ?? "").trim();
    const questions = Array.isArray(it.request?.questions)
      ? (it.request.questions as Array<Record<string, unknown>>)
      : [];
    const qKey = String(
      questions[0]?.header ??
        questions[0]?.question ??
        it.request?.question ??
        "answer",
    );
    responsePayload = {
      kind: "ask_user_question",
      answers: { [qKey]: answer },
    };
  } else {
    responsePayload = {
      behavior: decision === "deny" ? "deny" : "allow",
    };
  }
  return {
    request_id: reqId,
    expected_revision: revision,
    type: "reply",
    interaction_id: it.id,
    response: responsePayload,
  };
}

export function EmployeeChatP2Controls(props: {
  chatId: string;
  employeeId: string;
  archived?: boolean;
}) {
  const tokens = () => activeTheme().tokens;
  const wakeupsExpanded = linkedSignal(() => {
    void props.chatId;
    return false;
  });
  const answerDraftByIntId = signal<Record<string, string>>({});
  let lastChatId = props.chatId;
  effect(() => {
    const cur = props.chatId;
    if (cur !== lastChatId) {
      lastChatId = cur;
      queueMicrotask(() => {
        if (props.chatId !== cur) return;
        if (untracked(activeChatWakeups).length > 0) activeChatWakeups.set([]);
        if (untracked(activeChatPending) !== null) activeChatPending.set(null);
        if (untracked(activeChatInteractions).interactions.length > 0) {
          activeChatInteractions.set({ interactions: [], generation: "", revision: 0 });
        }
      });
    }
  });

  const wakeups = () => chatWakeupsOf(props.chatId);
  const activeWakeupCount = () => wakeups().filter((w) => w.status === "active").length;
  const queued = () => chatPendingOf(props.chatId)?.queued ?? [];
  const interactions = () => chatInteractionsOf(props.chatId).interactions.filter((it) => it.status === "pending");

  const hasContent = () =>
    wakeups().length > 0 || queued().length > 0 || interactions().length > 0;

  const wakeupStatusLabel = (status: string): string => {
    const key = `team.chat.wakeups.${status}`;
    const resolved = tr(key);
    return resolved === key ? status : resolved;
  };

  async function replyToInteraction(
    it: { id: string; kind: string; request: Record<string, unknown> },
    decision: "allow" | "deny" | "answer",
  ): Promise<void> {
    const targetChatId = props.chatId;
    const intId = it.id;
    const body = buildChatInteractionReplyCommand({
      interaction: it,
      decision,
      revision: chatInteractionsOf(targetChatId).revision,
      answerText: answerDraftByIntId()[intId],
    });
    try {
      const res = await runChatCommandAction(
        connectionMode(),
        credentials(),
        targetChatId,
        body,
        refreshCurrentCredentials,
      );
      markChatInteractionReplied(targetChatId, intId, typeof res.revision === "number" ? res.revision : undefined);
      showToast({ title: tr("common.save"), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  return (
    <If when={hasContent()}>
      <View
        testID="team-chat-p2-controls"
        style={{
          maxWidth: 900,
          width: "100%",
          alignSelf: "center",
          paddingHorizontal: SPACE["4"],
          paddingBottom: SPACE["1.5"],
          gap: SPACE["1.5"],
        }}
      >
        {/* Upstream ChatWakeupsPanel.tsx: collapsible section ONLY when wakeups exist */}
        <If when={wakeups().length > 0}>
          <View
            testID="team-chat-wakeups-panel"
            style={{
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            }}
          >
            <Button
              testID="chat-p2-expand-btn"
              onPress={() => wakeupsExpanded.set(!wakeupsExpanded())}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
                paddingHorizontal: SPACE["3"],
                paddingVertical: SPACE["2"],
              }}
            >
              <Icon name="clock" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), flex: 1 }}>
                {trVars("team.chat.wakeups.heading", { count: activeWakeupCount() })}
              </Text>
              <Icon
                name={wakeupsExpanded() ? "chevron-down" : "chevron-right"}
                size={14}
                color={themeColor("text-tertiary", tokens().textTertiary)}
              />
            </Button>

            <If when={wakeupsExpanded()}>
              <View
                testID="chat-p2-expanded-drawer"
                style={{
                  borderTopWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  paddingHorizontal: SPACE["3"],
                  paddingVertical: SPACE["1.5"],
                  gap: SPACE["1.5"],
                }}
              >
                <Each of={wakeups()} key={(w) => w.id}>
                  {(wk) => (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: SPACE["2"],
                        paddingVertical: SPACE["1"],
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                          {wk().title}
                        </Text>
                        <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {`${wakeupStatusLabel(wk().status)}${wk().next_eval_at ? ` · ${formatTeamReplyTime(wk().next_eval_at, currentLocale())}` : ""}`}
                        </Text>
                      </View>
                      <If when={!props.archived}>
                        <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                          <Button
                            testID={`chat-p2-wakeup-retry-${wk().id}`}
                            onPress={() => {
                              const targetChatId = props.chatId;
                              const wakeupId = wk().id;
                              void mutateChatWakeupAction(connectionMode(), credentials(), targetChatId, wakeupId, "retry", refreshCurrentCredentials)
                                .then(() => showToast({ title: tr("team.chat.wakeups.retry"), tone: "info" }))
                                .catch((err) => showToast({ title: messageOf(err), tone: "error" }));
                            }}
                            style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: SPACE["0.5"] }}
                          >
                            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {tr("team.chat.wakeups.retry")}
                            </Text>
                          </Button>
                          <Button
                            testID={`chat-p2-wakeup-cancel-${wk().id}`}
                            onPress={() => {
                              const targetChatId = props.chatId;
                              const wakeupId = wk().id;
                              void mutateChatWakeupAction(connectionMode(), credentials(), targetChatId, wakeupId, "cancel", refreshCurrentCredentials)
                                .then(() => showToast({ title: tr("team.chat.wakeups.cancel"), tone: "info" }))
                                .catch((err) => showToast({ title: messageOf(err), tone: "error" }));
                            }}
                            style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: SPACE["0.5"] }}
                          >
                            <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
                              {tr("common.cancel")}
                            </Text>
                          </Button>
                        </View>
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>

        {/* Upstream queued follow-up strip: ONLY shown when queued items exist */}
        <If when={queued().length > 0}>
          <View
            testID="team-chat-queued-strip"
            style={{
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              paddingHorizontal: SPACE["3"],
              paddingVertical: SPACE["2"],
              gap: SPACE["1.5"],
            }}
          >
            <Each of={queued()} key={(q) => q.run_id}>
              {(q) => (
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), flex: 1, numberOfLines: 1, textOverflow: "ellipsis" }}>
                    {q().content}
                  </Text>
                  <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
                    <Button
                      testID={`chat-p2-steer-${q().run_id}`}
                      onPress={() => {
                        const targetChatId = props.chatId;
                        const runId = q().run_id;
                        void manageChatQueueAction(connectionMode(), credentials(), targetChatId, { kind: "prioritize", runId }, refreshCurrentCredentials)
                          .then(() => showToast({ title: tr("team.chat.queue.steer"), tone: "info" }))
                          .catch((err) => showToast({ title: messageOf(err), tone: "error" }));
                      }}
                      style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: SPACE["0.5"], borderRadius: RADIUS.sm, backgroundColor: tokens().accentSoft }}
                    >
                      <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.chat.queue.steer")}
                      </Text>
                    </Button>
                    <Button
                      testID={`chat-p2-cancel-q-${q().run_id}`}
                      onPress={() => {
                        const targetChatId = props.chatId;
                        const runId = q().run_id;
                        void manageChatQueueAction(connectionMode(), credentials(), targetChatId, { kind: "cancel", runId }, refreshCurrentCredentials)
                          .then(() => showToast({ title: tr("team.chat.queue.remove"), tone: "info" }))
                          .catch((err) => showToast({ title: messageOf(err), tone: "error" }));
                      }}
                      style={{ paddingHorizontal: SPACE["1.5"], paddingVertical: SPACE["0.5"] }}
                    >
                      <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
                        {tr("common.cancel")}
                      </Text>
                    </Button>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>

        {/* Pending employee interactions */}
        <If when={interactions().length > 0}>
          <View
            testID="team-chat-interactions-strip"
            style={{
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              paddingHorizontal: SPACE["3"],
              paddingVertical: SPACE["2"],
              gap: SPACE["1.5"],
            }}
          >
            <Each of={interactions()} key={(it) => it.id}>
              {(it) => {
                const label = () => {
                  const req = it().request;
                  const msg = typeof req?.prompt === "string"
                    ? req.prompt
                    : typeof req?.question === "string"
                      ? req.question
                      : typeof req?.message === "string"
                        ? req.message
                        : it().kind;
                  return msg || tr("team.chat.list.awaiting");
                };
                const isQuestion = () => it().kind === "ask_user_question";
                const answerVal = () => answerDraftByIntId()[it().id] ?? "";
                return (
                  <View style={{ gap: SPACE["1.5"] }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), flex: 1 }}>
                        {label()}
                      </Text>
                      <If when={!isQuestion()}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                          <Button
                            testID={`chat-p2-deny-int-${it().id}`}
                            onPress={() => void replyToInteraction(it(), "deny")}
                            style={{
                              paddingHorizontal: SPACE["2"],
                              paddingVertical: SPACE["1"],
                              borderRadius: RADIUS.md,
                              borderWidth: 1,
                              borderColor: themeColor("border-default", tokens().borderDefault),
                            }}
                          >
                            <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {tr("team.chat.interactionDeny")}
                            </Text>
                          </Button>
                          <Button
                            testID={`chat-p2-respond-int-${it().id}`}
                            onPress={() => void replyToInteraction(it(), "allow")}
                            style={{
                              paddingHorizontal: SPACE["2"],
                              paddingVertical: SPACE["1"],
                              borderRadius: RADIUS.md,
                              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                            }}
                          >
                            <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                              {tr("common.confirm")}
                            </Text>
                          </Button>
                        </View>
                      </If>
                    </View>
                    <If when={isQuestion()}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                        <View style={{ flex: 1 }}>
                          <Input
                            autoCorrect={false}
                            testID={`chat-p2-answer-int-${it().id}`}
                            value={answerVal()}
                            placeholder={tr("team.chat.interactionAnswerPlaceholder")}
                            onChange={({ value }) =>
                              answerDraftByIntId.update((prev) => ({ ...prev, [it().id]: value }))
                            }
                            style={{
                              paddingHorizontal: SPACE["2"],
                              paddingVertical: SPACE["1"],
                              borderRadius: RADIUS.md,
                              borderWidth: 1,
                              borderColor: themeColor("border-default", tokens().borderDefault),
                              fontSize: FONT.xs,
                              color: themeColor("text-primary", tokens().textPrimary),
                            }}
                          />
                        </View>
                        <Button
                          testID={`chat-p2-respond-int-${it().id}`}
                          disabled={!answerVal().trim()}
                          onPress={() => void replyToInteraction(it(), "answer")}
                          style={{
                            paddingHorizontal: SPACE["2.5"],
                            paddingVertical: SPACE["1"],
                            borderRadius: RADIUS.md,
                            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                            opacity: answerVal().trim() ? 1 : 0.45,
                          }}
                        >
                          <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                            {tr("common.confirm")}
                          </Text>
                        </Button>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );
}
