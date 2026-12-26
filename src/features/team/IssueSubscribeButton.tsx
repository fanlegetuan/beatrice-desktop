/**
 * [INPUT]:  An issue: who hears of what happens to it.
 * [OUTPUT]: The button that subscribes or stops it, also for the sub-issues; how much is told; the faces of those who follow it.
 * [POS]:    `src/features/team/`, right of "Activity" in `IssueCommentsSection.tsx`. Upstream: `inbox/SubscribeButton.tsx`.
 */
import { Text, View, computed, effect, linkedSignal, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { activeSpaceId, connectionMode, credentials, openTeamSpaceSettings, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { spaceMembers } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceIssues } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { fetchIssueSubscribers, subscribeTeamIssue, unsubscribeTeamIssue, unsubscribeTeamIssueSubtree } from "../../transport/teamP2Client";
import type { TeamIssueDetail } from "../../transport/types";
import { matchesText } from "../../utils/pinyin";
import { TeamAvatarBadge } from "./TeamNavBits";
import { resolveActorWithMe } from "./issueActivityFormat";

export function IssueSubscribeButton(props: { issue: () => TeamIssueDetail }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const subKey = computed(() => `${props.issue().id}:${connectionMode()}:${credentials()?.userId ?? ""}`);
  const subscribed = linkedSignal(() => {
    void subKey();
    return true;
  });
  const myDeliveryLevel = linkedSignal<"all" | "key_updates" | "delegated" | null>(() => {
    void subKey();
    return connectionMode() !== "real" || !credentials() ? "all" : null;
  });
  const myReason = linkedSignal<string | null>(() => {
    void subKey();
    return null;
  });
  const fetchedSubscribers = linkedSignal<Array<{ user_id: string; user_type: "member" | "employee"; name?: string }>>(() => {
    void subKey();
    return [];
  });
  const deliveryMenuOpen = signal(false);
  const unsubMenuOpen = signal(false);
  const pickerOpen = signal(false);
  const pickerQuery = signal("");
  const subscribePending = signal(false);
  const subIssues = () => spaceIssues().filter((it) => it.parent_issue_id === props.issue().id);

  const subscriberCandidates = () => {
    const q = pickerQuery().trim().toLowerCase();
    const list: Array<{ user_id: string; user_type: "member" | "employee"; name: string; avatar?: string | null }> = [];
    const seen = new Set<string>();
    for (const m of spaceMembers()) {
      if (seen.has(m.user_id)) continue;
      seen.add(m.user_id);
      list.push({ user_id: m.user_id, user_type: "member", name: m.display_name || m.user_id, avatar: m.avatar });
    }
    for (const e of spaceEmployees()) {
      if (e.archived_at || seen.has(e.id)) continue;
      seen.add(e.id);
      list.push({ user_id: e.id, user_type: "employee", name: e.display_name || e.name, avatar: e.avatar });
    }
    if (!q) return list;
    return list.filter((it) => matchesText(it.name, q));
  };

  async function toggleOtherSubscriber(target: { user_id: string; user_type: "member" | "employee"; name: string }): Promise<void> {
    if (subscribePending()) return;
    const issId = props.issue().id;
    const has = fetchedSubscribers().some((s) => s.user_id === target.user_id);
    const prev = fetchedSubscribers();
    fetchedSubscribers.set(
      has
        ? prev.filter((s) => s.user_id !== target.user_id)
        : [...prev, { user_id: target.user_id, user_type: target.user_type, name: target.name }],
    );
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) return;
    subscribePending.set(true);
    try {
      if (has) {
        await unsubscribeTeamIssue(creds, issId, refreshCurrentCredentials, target.user_id);
      } else {
        await subscribeTeamIssue(creds, issId, refreshCurrentCredentials, target.user_id);
      }
      if (target.user_id === creds.userId && props.issue().id === issId) {
        subscribed.set(!has);
      }
    } catch (err) {
      if (props.issue().id === issId) fetchedSubscribers.set(prev);
      showToast({ title: err instanceof Error ? err.message : tr("team.detail.subscribeFailed"), tone: "error" });
    } finally {
      subscribePending.set(false);
    }
  }

  let lastSubKey = "";
  effect(() => {
    const issId = props.issue().id;
    const mode = connectionMode();
    const creds = credentials();
    const key = subKey();
    if (!issId || key === lastSubKey) return;
    lastSubKey = key;
    if (mode !== "real" || !creds) return;
    void fetchIssueSubscribers(creds, issId, refreshCurrentCredentials)
      .then((list) => {
        if (props.issue().id !== issId) return;
        fetchedSubscribers.set(
          list.map((s) => ({
            user_id: s.user_id,
            user_type: s.user_type === "employee" ? "employee" : "member",
            name: s.name,
          })),
        );
        const mine = list.find((s) => s.user_id === creds.userId);
        subscribed.set(Boolean(mine));
        myDeliveryLevel.set(mine?.delivery ?? (mine ? "all" : null));
        myReason.set(mine?.reason ?? null);
      })
      .catch((err) => reportSilentError("team.issue.loadSubscribers", err));
  });

  async function handleToggleIssueSubscription(subtree = false): Promise<void> {
    if (subscribePending()) return;
    const issId = props.issue().id;
    const prev = subscribed();
    const prevDelivery = myDeliveryLevel();
    const next = subtree ? false : !prev;
    subscribed.set(next);
    if (next) myDeliveryLevel.set("all");
    else myDeliveryLevel.set(null);
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) return;
    subscribePending.set(true);
    try {
      const res = next
        ? await subscribeTeamIssue(creds, issId, refreshCurrentCredentials)
        : subtree
          ? await unsubscribeTeamIssueSubtree(creds, issId, refreshCurrentCredentials)
          : await unsubscribeTeamIssue(creds, issId, refreshCurrentCredentials);
      if (props.issue().id === issId) {
        subscribed.set(res.subscribed);
        myDeliveryLevel.set(res.subscribed ? "all" : null);
      }
    } catch (err) {
      if (props.issue().id === issId) {
        subscribed.set(prev);
        myDeliveryLevel.set(prevDelivery);
      }
      reportSilentError("team.issue.toggleSubscription", err);
      showToast({
        title: err instanceof Error ? err.message : tr("team.detail.subscribeFailed"),
        tone: "error",
      });
    } finally {
      subscribePending.set(false);
    }
  }

  async function handleUpgradeToAllActivity(): Promise<void> {
    if (subscribePending()) return;
    const issId = props.issue().id;
    const prevDelivery = myDeliveryLevel();
    deliveryMenuOpen.set(false);
    myDeliveryLevel.set("all");
    subscribed.set(true);
    const creds = credentials();
    if (connectionMode() !== "real" || !creds) return;
    subscribePending.set(true);
    try {
      await subscribeTeamIssue(creds, issId, refreshCurrentCredentials);
    } catch (err) {
      if (props.issue().id === issId) myDeliveryLevel.set(prevDelivery);
      showToast({ title: err instanceof Error ? err.message : tr("team.detail.subscribeFailed"), tone: "error" });
    } finally {
      subscribePending.set(false);
    }
  }

  const subscriberAvatars = () => {
    const iss = props.issue();
    const sp = iss.space_id || activeSpaceId();
    const curUserId = credentials()?.userId;
    const curDisplayName = credentials()?.displayName;
    const out: Array<{ name: string; kind: "member" | "employee"; avatar?: string | null }> = [];
    const seen = new Set<string>();
    const add = (name: string | undefined, kind: "member" | "employee", avatar?: string | null) => {
      const clean = (name ?? "").trim();
      if (!clean || clean === "Unassigned" || seen.has(clean)) return;
      seen.add(clean);
      out.push({ name: clean, kind, avatar });
    };
    const realSubs = fetchedSubscribers();
    if (realSubs.length > 0) {
      for (const s of realSubs) {
        const a = resolveActorWithMe({
          spaceId: sp,
          actorType: s.user_type,
          actorId: s.user_id,
          fallbackName: s.name,
          currentUserId: curUserId,
          currentDisplayName: curDisplayName,
        });
        add(a.name, s.user_type, a.avatar);
      }
      return out.slice(0, 3);
    }
    if (connectionMode() === "real") return [];
    if (curDisplayName) {
      add(curDisplayName, "member");
    }
    if (iss.creator_id) {
      const c = resolveActorWithMe({
        spaceId: sp,
        actorType: iss.creator_type === "employee" ? "employee" : "member",
        actorId: iss.creator_id,
        currentUserId: curUserId,
        currentDisplayName: curDisplayName,
      });
      add(c.name, c.kind === "employee" ? "employee" : "member", c.avatar);
    }
    for (const c of props.issue().comments.filter((comment) => !comment.deleted_at)) {
      const a = resolveActorWithMe({
        spaceId: sp,
        actorType: c.author_type,
        actorId: c.author_id,
        fallbackName: c.author_name,
        currentUserId: curUserId,
        currentDisplayName: curDisplayName,
      });
      add(a.name, a.kind === "employee" ? "employee" : "member", a.avatar);
    }
    return out.slice(0, 3);
  };

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
      {/* B8: Per-issue "仅关键更新 -> 接收全部动态" toggle when delivery === "key_updates" */}
      <If when={subscribed() && myDeliveryLevel() === "key_updates"}>
        <AppPopover
          open={deliveryMenuOpen()}
          onOpenChange={({ open }) => deliveryMenuOpen.set(open)}
          placement="bottom"
          align="end"
          popupStyle={{ width: 224, padding: SPACE["2"] }}
          trigger={
            <Button
              testID="team-issue-sub-delivery-btn"
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 26,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("warning-accent", tokens().warning),
                backgroundColor: themeColor("warning-bg-soft", tokens().surfaceElevated),
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Text style={{ fontSize: FONT["11"], color: themeColor("warning-fg", tokens().warning) }}>
                {tr("team.detail.deliveryKeyUpdates")}
              </Text>
              <Icon name="chevron-down" size={11} color={themeColor("warning-fg", tokens().warning)} />
            </Button>
          }
        >
          <View style={{ gap: SPACE["1.5"] }}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.detail.deliveryKeyUpdatesHint")}
            </Text>
            <Button
              testID="team-issue-delivery-all-btn"
              onPress={() => void handleUpgradeToAllActivity()}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center" }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.detail.deliveryReceiveAll")}
              </Text>
            </Button>
            <Button
              testID="team-issue-delivery-settings-btn"
              onPress={() => {
                deliveryMenuOpen.set(false);
                openTeamSpaceSettings(activeSpaceId(), "notifications");
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center" }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.detail.deliveryChangeDefault")}
              </Text>
            </Button>
          </View>
        </AppPopover>
      </If>

      <If
        when={subscribed() && subIssues().length > 0}
        else={
          <Button
            testID="team-issue-subscribe-btn"
            disabled={subscribePending()}
            onPress={() => void handleToggleIssueSubscription(false)}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 26,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("surface-hover-soft", tokens().surfaceElevated),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon
              name={subscribed() ? "bell-off" : "bell"}
              size={13}
              color={themeColor("text-secondary", tokens().textSecondary)}
            />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {subscribed() ? tr("team.detail.unsubscribe") : tr("team.detail.subscribe")}
            </Text>
          </Button>
        }
      >
        <AppPopover
          open={unsubMenuOpen()}
          onOpenChange={({ open }) => unsubMenuOpen.set(open)}
          placement="bottom"
          align="end"
          popupStyle={{ width: 204, padding: SPACE["1"] }}
          trigger={
            <Button
              testID="team-issue-subscribe-btn"
              disabled={subscribePending()}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 26,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("surface-hover-soft", tokens().surfaceElevated),
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
              }}
            >
              <Icon name="bell-off" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.detail.unsubscribe")}
              </Text>
              <Icon name="chevron-down" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
            </Button>
          }
        >
          <View style={{ gap: 2 }}>
            <Button
              testID="team-issue-unsub-only-btn"
              onPress={() => {
                unsubMenuOpen.set(false);
                void handleToggleIssueSubscription(false);
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center" }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.detail.unsubscribeIssueOnly")}
              </Text>
            </Button>
            <Button
              testID="team-issue-unsub-subtree-btn"
              onPress={() => {
                unsubMenuOpen.set(false);
                void handleToggleIssueSubscription(true);
              }}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{ height: 28, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center" }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("warning-fg", tokens().warning) }}>
                {tr("team.detail.unsubscribeSubtree")}
              </Text>
            </Button>
          </View>
        </AppPopover>
      </If>
      <If when={subscribed() && myReason() === "project"}>
        <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {tr("team.detail.subscribedViaProject", "通过项目订阅")}
        </Text>
      </If>
      <AppPopover
        open={pickerOpen()}
        onOpenChange={({ open }) => {
          pickerOpen.set(open);
          if (!open) pickerQuery.set("");
        }}
        placement="bottom"
        align="end"
        popupStyle={{ width: 248, padding: SPACE["2"] }}
        trigger={
          <Button
            testID="team-issue-subscribers-picker-btn"
            accessibilityLabel={tr("team.detail.subscribersTitle")}
            hoverStyle={{ opacity: 0.85 }}
            style={{ flexDirection: "row", alignItems: "center", gap: 3, minHeight: 24, paddingHorizontal: 2 }}
          >
            <Each of={subscriberAvatars()} key={(a) => a.name}>
              {(a) => <TeamAvatarBadge name={a().name} avatar={a().avatar} kind={a().kind} size="sm" />}
            </Each>
            <If when={subscriberAvatars().length === 0}>
              <Icon name="user-plus" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
            </If>
          </Button>
        }
      >
        <View testID="team-issue-subscribers-popover" style={{ gap: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.detail.subscribersTitle")}
          </Text>
          <Input
            autoCorrect={false}
            testID="team-issue-subscribers-search"
            value={pickerQuery()}
            placeholder={tr("team.detail.subscribersSearch")}
            onChange={({ value }) => pickerQuery.set(value)}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              fontSize: FONT.xs,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          />
          <View style={{ gap: 2, maxHeight: 220 }}>
            <Each of={subscriberCandidates().slice(0, 16)} key={(c) => c.user_id}>
              {(cand) => {
                const isSub = () => fetchedSubscribers().some((s) => s.user_id === cand().user_id);
                return (
                  <Button
                    testID={`team-issue-subscriber-opt-${cand().user_id}`}
                    onPress={() => void toggleOtherSubscriber(cand())}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 28,
                      paddingHorizontal: SPACE["2"],
                      borderRadius: RADIUS.md,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: SPACE["2"],
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1, minWidth: 0 }}>
                      <TeamAvatarBadge name={cand().name} avatar={cand().avatar} kind={cand().user_type} size="sm" />
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                        {cand().name}
                      </Text>
                    </View>
                    <If when={isSub()}>
                      <Icon name="check" size={13} color={themeColor("accent-cta-bg-pure", tokens().accentBg)} />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </View>
        </View>
      </AppPopover>
    </View>
  );
}
