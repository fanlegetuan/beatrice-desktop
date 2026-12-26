/**
 * [INPUT]:  `listFeedbackIssues`, `fetchFeedbackIssueDetail`, `createFeedbackIssue` from `nodeP2Client.ts`,
 *           `feedbackUpdatesList` + `loadAndAckFeedbackUpdatesAction` from `teamP2Store.ts`.
 * [OUTPUT]: Dedicated "My Feedback" full page (`soloView === "feedback"`, `B14.3`) with issue list,
 *           unread reply badges & auto-ack, direct submission modal, `/issue` chat prefill, detail view,
 *           and strictly server-provided internal tracker links (ZERO public GitHub URLs).
 * [POS]:    Solo feedback tracker page (`src/features/solo/FeedbackPage.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View, effect, openUrl, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { MarkdownRenderer } from "../../components/chat/MarkdownRenderer";
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  composerDraft,
  connectionMode,
  createSoloSession,
  credentials,
  getAuthEpoch,
  isAuthEpochCurrent,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { soloView } from "../../state/m3Store";
import { feedbackUpdatesList, loadAndAckFeedbackUpdatesAction } from "../../state/teamP2Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  createFeedbackIssue,
  fetchFeedbackIssueDetail,
  listFeedbackIssues,
  type FeedbackIssueDetail,
  type FeedbackIssueSummary,
} from "../../transport/nodeP2Client";
import { TeamDialogShell } from "../team/TeamDialogShell";
import { messageOf } from "../../utils/errors";
import { reportSilentError } from "../../utils/diagnostics";

const DEMO_FEEDBACK_ITEMS: FeedbackIssueSummary[] = [
  {
    number: 101,
    url: "",
    title: "示例反馈：团队任务看板支持自定义筛选保存",
    type: "feature",
    state: "open",
    createdAt: "2026-12-18T09:30:00Z",
    updatedAt: "2026-12-20T14:20:00Z",
    commentCount: 1,
    sources: ["cindy-tool"],
  },
];

export function FeedbackPage() {
  const tokens = () => activeTheme().tokens;
  const loading = signal(false);
  const configured = signal(true);
  const errorMsg = signal<string | null>(null);
  const items = signal<FeedbackIssueSummary[]>([]);
  const selectedNumber = signal<number | null>(null);
  const detailData = signal<FeedbackIssueDetail | null>(null);
  const submitModalOpen = signal(false);
  const submitType = signal<"bug" | "feature">("bug");
  const submitTitle = signal("");
  const submitBody = signal("");
  const submitting = signal(false);

  let loadSeq = 0;
  let detailSeq = 0;

  const unreadByNumber = () => {
    const map = new Map<number, string[]>();
    for (const ev of feedbackUpdatesList()) {
      if (typeof ev.number === "number") {
        const arr = map.get(ev.number) ?? [];
        arr.push(ev.id);
        map.set(ev.number, arr);
      }
    }
    return map;
  };

  async function refreshList(): Promise<void> {
    const seq = ++loadSeq;
    const epoch = getAuthEpoch();
    loading.set(true);
    errorMsg.set(null);
    try {
      const mode = connectionMode();
      const creds = credentials();
      if (mode === "demo" || !creds) {
        configured.set(true);
        if (items().length === 0) items.set([...DEMO_FEEDBACK_ITEMS]);
        return;
      }
      const res = await listFeedbackIssues(creds, refreshCurrentCredentials);
      if (seq !== loadSeq || !isAuthEpochCurrent(epoch)) return;
      configured.set(res.configured);
      items.set(res.items);
      void loadAndAckFeedbackUpdatesAction("real", creds, undefined, refreshCurrentCredentials);
    } catch (err) {
      if (seq !== loadSeq || !isAuthEpochCurrent(epoch)) return;
      errorMsg.set(messageOf(err));
    } finally {
      if (seq === loadSeq) loading.set(false);
    }
  }

  async function openDetail(num: number): Promise<void> {
    const seq = ++detailSeq;
    const epoch = getAuthEpoch();
    selectedNumber.set(num);
    detailData.set(null);

    // Auto-ack matching unread feedback-updates for this issue (`B14.3`).
    const ackIds = unreadByNumber().get(num);
    if (ackIds && ackIds.length > 0) {
      void loadAndAckFeedbackUpdatesAction(
        connectionMode(),
        credentials(),
        ackIds,
        refreshCurrentCredentials,
      );
    }

    try {
      const mode = connectionMode();
      const creds = credentials();
      if (mode === "demo" || !creds) {
        const match = items().find((it) => it.number === num) ?? DEMO_FEEDBACK_ITEMS[0];
        detailData.set({
          item: {
            ...match,
            description: "希望在看板视图中保留常用的筛选组合，便于日常站会快速切换。",
          },
          comments: [
            {
              id: 1,
              author: "Beatrice Maintainer",
              createdAt: "2026-12-20T14:20:00Z",
              body: "感谢反馈！该能力已纳入当前版本，可直接点击筛选条旁的「保存视图」体验。",
            },
          ],
        });
        return;
      }
      const res = await fetchFeedbackIssueDetail(creds, num, refreshCurrentCredentials);
      if (seq !== detailSeq || !isAuthEpochCurrent(epoch)) return;
      detailData.set(res);
    } catch (err) {
      if (seq !== detailSeq || !isAuthEpochCurrent(epoch)) return;
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleDirectSubmit(): Promise<void> {
    if (submitting()) return;
    const title = submitTitle().trim().slice(0, 200);
    const body = submitBody().trim().slice(0, 5000);
    if (!title) return;
    submitting.set(true);
    try {
      const mode = connectionMode();
      const creds = credentials();
      if (mode === "real" && creds) {
        const created = await createFeedbackIssue(
          creds,
          { title, body, type: submitType() },
          refreshCurrentCredentials,
        );
        submitModalOpen.set(false);
        submitTitle.set("");
        submitBody.set("");
        showToast({
          title: trVars("feedback.submitted", { number: String(created.number) }),
          tone: "success",
        });
        await refreshList();
        await openDetail(created.number);
      } else {
        const nextNum = Math.max(101, ...items().map((i) => i.number)) + 1;
        const createdItem: FeedbackIssueSummary = {
          number: nextNum,
          url: "",
          title,
          type: submitType(),
          state: "open",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          commentCount: 0,
          sources: ["cindy-tool"],
        };
        items.set([createdItem, ...items()]);
        submitModalOpen.set(false);
        submitTitle.set("");
        submitBody.set("");
        showToast({
          title: trVars("feedback.submitted", { number: String(nextNum) }),
          tone: "success",
        });
      }
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      submitting.set(false);
    }
  }

  function startIssueInChat(): void {
    createSoloSession();
    composerDraft.set("/issue ");
    soloView.set("chat");
  }

  effect(() => {
    if (soloView() === "feedback") {
      void refreshList();
    }
  });

  return (
    <View testID="solo-feedback-page" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      {/* Header */}
      <View
        style={{
          minHeight: 68,
          flexShrink: 0,
          paddingHorizontal: SPACE["6"],
          paddingVertical: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["3"],
          flexWrap: "wrap",
        }}
      >
        <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
          <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("feedback.title")}
          </Text>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("feedback.subtitle")}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexShrink: 0 }}>
          <Button
            testID="feedback-refresh-btn"
            onPress={() => void refreshList()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="refresh-cw" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("feedback.refresh")}
            </Text>
          </Button>
          <Button
            testID="feedback-chat-issue-btn"
            onPress={startIssueInChat}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="message-square-plus" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("feedback.newViaChat")}
            </Text>
          </Button>
          <Button
            testID="feedback-new-direct-btn"
            onPress={() => submitModalOpen.set(true)}
            hoverStyle={{ opacity: 0.9 }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["3.5"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="plus" size={13} color={themeColor("accent-pure-cta-fg", tokens().accentFg)} />
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
              {tr("feedback.newDirect")}
            </Text>
          </Button>
        </View>
      </View>

      {/* Main Content */}
      <If
        when={selectedNumber() !== null}
        else={
          <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE["6"], gap: SPACE["3"] }}>
            <If when={!configured()}>
              <View
                testID="feedback-not-configured"
                style={{
                  padding: SPACE["5"],
                  borderRadius: RADIUS.xl,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
                  alignItems: "center",
                }}
              >
                <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("feedback.notConfigured")}
                </Text>
              </View>
            </If>
            <If when={Boolean(errorMsg())}>
              <Text style={{ fontSize: FONT.xs, color: tokens().destructive }}>{errorMsg() ?? ""}</Text>
            </If>
            <If
              when={items().length > 0}
              else={
                <If when={!loading() && configured()}>
                  <View
                    testID="feedback-empty-state"
                    style={{
                      padding: SPACE["8"],
                      borderRadius: RADIUS.xl,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      alignItems: "center",
                      gap: SPACE["2"],
                    }}
                  >
                    <Icon name="inbox" size={24} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {tr("feedback.empty")}
                    </Text>
                  </View>
                </If>
              }
            >
              <View testID="feedback-issue-list" style={{ gap: SPACE["2"] }}>
                <Each of={items()} key={(it) => String(it.number)}>
                  {(it) => {
                    const hasUnread = () => (unreadByNumber().get(it().number)?.length ?? 0) > 0;
                    return (
                      <Button
                        testID={`feedback-item-${it().number}`}
                        onPress={() => void openDetail(it().number)}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{
                          paddingHorizontal: SPACE["4"],
                          paddingVertical: SPACE["3"],
                          borderRadius: RADIUS.xl,
                          borderWidth: 1,
                          borderColor: themeColor("border-default", tokens().borderDefault),
                          backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: SPACE["3"],
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                              {`#${it().number}`}
                            </Text>
                            <Text
                              style={{
                                flex: 1,
                                minWidth: 0,
                                fontSize: FONT.sm,
                                fontWeight: WEIGHT.medium,
                                color: themeColor("text-primary", tokens().textPrimary),
                                numberOfLines: 1,
                                textOverflow: "ellipsis",
                              }}
                            >
                              {it().title}
                            </Text>
                          </View>
                          <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                            {`${it().type === "feature" ? tr("feedback.typeFeature") : tr("feedback.typeBug")} · ${it().state}${typeof it().commentCount === "number" ? ` · ${it().commentCount}` : ""}`}
                          </Text>
                        </View>
                        <If when={hasUnread()}>
                          <View
                            testID={`feedback-unread-badge-${it().number}`}
                            style={{
                              paddingHorizontal: SPACE["2"],
                              paddingVertical: 2,
                              borderRadius: RADIUS.full,
                              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                            }}
                          >
                            <Text style={{ fontSize: FONT["10"], fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                              {tr("feedback.newReplyBadge")}
                            </Text>
                          </View>
                        </If>
                      </Button>
                    );
                  }}
                </Each>
              </View>
            </If>
          </Scroll>
        }
      >
        {/* Issue Detail View */}
        <Scroll testID="feedback-issue-detail" style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE["6"], gap: SPACE["4"] }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
            <Button
              testID="feedback-detail-back-btn"
              onPress={() => {
                selectedNumber.set(null);
                detailData.set(null);
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 30,
                paddingHorizontal: SPACE["3"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
              }}
            >
              <Icon name="arrow-left" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("feedback.back")}
              </Text>
            </Button>
            <If when={Boolean(detailData()?.web_url || detailData()?.item?.url)}>
              <Button
                testID="feedback-detail-open-external"
                onPress={() => {
                  const targetUrl = detailData()?.web_url || detailData()?.item?.url;
                  if (targetUrl) {
                    void Promise.resolve(openUrl(targetUrl)).catch((err) => {
                      reportSilentError("feedback.openExternal", err);
                      showToast({ title: tr("chat.markdownRenderer.openLinkFailed"), tone: "error" });
                    });
                  }
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 30,
                  paddingHorizontal: SPACE["3"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Icon name="external-link" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("feedback.openExternal")}
                </Text>
              </Button>
            </If>
          </View>

          <If when={detailData()}>
            {(d) => (
              <View style={{ gap: SPACE["4"] }}>
                <View style={{ gap: SPACE["1.5"] }}>
                  <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {`#${d().item.number} ${d().item.title}`}
                  </Text>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {`${d().item.state} · ${d().item.createdAt}`}
                  </Text>
                </View>

                <If when={Boolean(d().item.description)}>
                  <View
                    style={{
                      padding: SPACE["4"],
                      borderRadius: RADIUS.xl,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
                    }}
                  >
                    <MarkdownRenderer content={d().item.description ?? ""} />
                  </View>
                </If>

                <View style={{ gap: SPACE["2.5"] }}>
                  <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("feedback.commentsTitle")}
                  </Text>
                  <If
                    when={(d().comments?.length ?? 0) > 0}
                    else={
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {tr("feedback.noComments")}
                      </Text>
                    }
                  >
                    <Each of={d().comments ?? []} key={(c, i) => String(c.id ?? i)}>
                      {(c) => (
                        <View
                          style={{
                            padding: SPACE["3.5"],
                            borderRadius: RADIUS.lg,
                            borderWidth: 1,
                            borderColor: themeColor("border-default", tokens().borderDefault),
                            backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
                            gap: SPACE["1.5"],
                          }}
                        >
                          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
                            {`${c().author || "Maintainer"}${c().createdAt ? ` · ${c().createdAt}` : ""}`}
                          </Text>
                          <MarkdownRenderer content={c().body ?? ""} />
                        </View>
                      )}
                    </Each>
                  </If>
                </View>
              </View>
            )}
          </If>
        </Scroll>
      </If>

      {/* Direct Submit Feedback Dialog */}
      <If when={submitModalOpen()}>
        <TeamDialogShell
          testID="feedback-submit-dialog"
          escapeId="feedback-submit-dialog"
          onClose={() => submitModalOpen.set(false)}
          canDismiss={() => !submitting()}
          cardStyle={() => ({
            width: 500,
            maxWidth: "94%",
            padding: SPACE["5"],
            borderRadius: RADIUS.xl,
            gap: SPACE["3"],
          })}
        >
          <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("feedback.submitTitle")}
          </Text>
          <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
            {(["bug", "feature"] as const).map((t) => {
              const active = () => submitType() === t;
              return (
                <Button
                  testID={`feedback-type-${t}`}
                  onPress={() => submitType.set(t)}
                  style={{
                    flex: 1,
                    height: 30,
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: active()
                      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                      : themeColor("border-default", tokens().borderDefault),
                    backgroundColor: active()
                      ? themeColor("surface-chip", tokens().accentSoft)
                      : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {t === "bug" ? tr("feedback.typeBug") : tr("feedback.typeFeature")}
                  </Text>
                </Button>
              );
            })}
          </View>
          <Input
            autoCorrect={false}
            testID="feedback-submit-title-input"
            value={submitTitle()}
            placeholder={tr("feedback.titlePlaceholder")}
            onChange={({ value }) => submitTitle.set(value.slice(0, 200))}
            style={{
              height: 34,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              fontSize: FONT.xs,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          />
          <Input
            autoCorrect={false}
            testID="feedback-submit-body-input"
            multiline
            value={submitBody()}
            placeholder={tr("feedback.bodyPlaceholder")}
            onChange={({ value }) => submitBody.set(value.slice(0, 5000))}
            style={{
              minHeight: 110,
              paddingHorizontal: SPACE["3"],
              paddingVertical: SPACE["2"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              fontSize: FONT.xs,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          />
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
            <Button
              testID="feedback-submit-cancel"
              disabled={submitting()}
              onPress={() => submitModalOpen.set(false)}
              style={{
                height: 32,
                paddingHorizontal: SPACE["3.5"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("dialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="feedback-submit-confirm"
              disabled={submitting() || !submitTitle().trim()}
              onPress={() => void handleDirectSubmit()}
              style={{
                height: 32,
                paddingHorizontal: SPACE["4"],
                borderRadius: RADIUS.md,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                opacity: submitting() || !submitTitle().trim() ? 0.5 : 1,
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("feedback.submitBtn")}
              </Text>
            </Button>
          </View>
        </TeamDialogShell>
      </If>
    </View>
  );
}
