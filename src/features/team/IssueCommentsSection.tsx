/**
 * [INPUT]:  An issue with its comments, what happened to it, and its runs.
 * [OUTPUT]: "Activity": what was done and said, in the order of time. A discussion is a card: who began it, the answers, the runs it set off, and
 *           a line to answer in. A settled one is a line, or what it came to. `anchorOf` tells where each thing is, for whoever jumps there.
 * [POS]:    `src/features/team/`, in `IssueDetailPane.tsx`. One comment is `IssueCommentCard.tsx`, a run `IssueInlineRunBlock.tsx`, what was done
 *           `IssueActivityBlock.tsx`. Upstream: `issues/detail/Timeline.tsx`.
 */
import { Text, View, computed, effect, signal, type Accessor, type JSX, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { SendButton } from "../../components/new-chat/SendButton";
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpaceId, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { issueTimelineByIssue, issueTimelineCursorByIssue, loadOlderIssueTimelineAction } from "../../state/teamP1Store";
import { spaceLabels, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { runsByIssue, spaceProjects } from "../../state/teamStore";
import { isSettledOpen, isThreadFolded, setThreads, toggleSettled } from "../../state/threadFoldStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { TeamCommentEntry, TeamIssueDetail, TeamIssueRunItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import { IssueActivityBlock } from "./IssueActivityBlock";
import { IconButton, IssueCommentCard, authorOf, oneLine } from "./IssueCommentCard";
import { IssueCommentComposer, hasCommentAttachments } from "./IssueCommentComposer";
import type { CommentAnnotation } from "./commentAnnotations";
import { IssueInlineRunBlock, isInlineDisplayableRun } from "./IssueInlineRunBlock";
import { IssueSubscribeButton } from "./IssueSubscribeButton";
import { TeamAvatarBadge } from "./TeamNavBits";
import { coalesceActivities, formatIssueActivity, type FormattedActivityLine } from "./issueActivityFormat";
import { commentDraftKeys, getCommentAnnotations, getCommentDraft, mergeRepeatedRunErrors, mergeTimelineHandoffs } from "./issueDetailModel";
import { createNow } from "./teamTime";

export { IssueCommentComposer };

interface Discussion {
  root: TeamCommentEntry;
  replies: TeamCommentEntry[];
  repeat: number;
  runs: TeamIssueRunItem[];
}
type Entry = { key: string; at: number } & ({ kind: "activities"; lines: FormattedActivityLine[] } | { kind: "discussion"; id: string } | { kind: "run"; id: string });

/** Takes down where the parts of the page are. One that has gone has no measures any more. */
export type Anchors = (id: string) => (node: ViewRef) => void;

/** Whose comments these are, each with its answers. A deleted one stays as long as it has some. */
function discussionsOf(comments: readonly TeamCommentEntry[], runs: readonly TeamIssueRunItem[]): Discussion[] {
  const { entries, repeats } = mergeRepeatedRunErrors(
    comments.map((comment) => ({ type: "comment", id: comment.id, content: comment.content, author_type: comment.author_type, comment_type: comment.kind, thread_root_id: comment.thread_root_id ?? comment.id, deleted_at: comment.deleted_at, created_at: comment.created_at })),
  );
  const kept = new Set(entries.map((entry) => entry.id));
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const rootOf = (comment: TeamCommentEntry): string => [comment.thread_root_id, comment.parent_id].find((id) => id && byId.has(id)) ?? comment.id;
  const found = new Map<string, Discussion>();
  for (const comment of comments) if (kept.has(comment.id) && rootOf(comment) === comment.id) found.set(comment.id, { root: comment, replies: [], repeat: repeats.get(comment.id) ?? 1, runs: [] });
  for (const comment of comments) if (!comment.deleted_at && rootOf(comment) !== comment.id) found.get(rootOf(comment))?.replies.push(comment);
  for (const run of runs) {
    const from = [run.trigger_comment_id, ...(run.coalesced_comment_ids ?? [])].find((id) => id && byId.has(id));
    if (from) found.get(rootOf(byId.get(from)!))?.runs.push(run);
  }
  return [...found.values()].filter(({ root, replies }) => !root.deleted_at || replies.length > 0);
}

/** What is under way; a failed one until its report is there, or its employee has begun anew; the output of an ended one nobody wrote down. */
function shownRuns(runs: readonly TeamIssueRunItem[], comments: readonly TeamCommentEntry[]): TeamIssueRunItem[] {
  const reported = new Set(comments.map((comment) => comment.source_run_id).filter(Boolean));
  const newest = new Map<string, string>();
  for (const run of runs) if (run.started_at > (newest.get(run.employee_id ?? "") ?? "")) newest.set(run.employee_id ?? "", run.started_at);
  return runs
    .filter((run) => isInlineDisplayableRun(run) && (run.status === "completed" ? !reported.has(run.id) : run.status !== "failed" || (!reported.has(run.id) && newest.get(run.employee_id ?? "") === run.started_at)))
    .sort((a, b) => a.started_at.localeCompare(b.started_at));
}

export function IssueCommentsThread(props: { issue: () => TeamIssueDetail; anchors: Anchors; highlighted: () => string | null; findQuery?: () => string; onRevealAnnotation?: (annotation: CommentAnnotation) => void }): JSX.Element {
  const now = createNow(30_000);
  const loadingOlder = signal(false);
  const issueId = computed(() => props.issue().id);
  const runs = computed(() => shownRuns(runsByIssue()[issueId()] ?? [], props.issue().comments));
  const discussions = computed(() => discussionsOf(props.issue().comments, runs()));
  const discussionOf = (id: string): Discussion | undefined => discussions().find(({ root }) => root.id === id);

  // What the search folds and unfolds.
  effect(() => {
    const id = issueId();
    const roots = discussions().map(({ root }) => root);
    setThreads(id, { all: roots.map((root) => root.id), settled: roots.filter((root) => root.resolved_at).map((root) => root.id) });
  });
  effect(() => {
    const id = issueId();
    return () => setThreads(id, null);
  });

  const activities = computed((): FormattedActivityLine[] => {
    const issue = props.issue();
    const from = { spaceId: issue.space_id || activeSpaceId(), statuses: spaceStatuses(), projects: spaceProjects(), labels: spaceLabels(), currentUserId: credentials()?.userId, currentDisplayName: credentials()?.displayName };
    const known = mergeTimelineHandoffs(issueTimelineByIssue()[issue.id] ?? []).filter((entry) => entry.type === "activity");
    if (known.length > 0) return coalesceActivities(known).map(({ entry, count }) => ({ ...formatIssueActivity({ ...from, entry }), count }));
    if (!issue.creator_id) return [];
    return [formatIssueActivity({ ...from, entry: { type: "activity", id: `created-${issue.id}`, action: "created", actor_type: issue.creator_type ?? "member", actor_id: issue.creator_id, created_at: issue.created_at || issue.updated_at } })];
  });

  const feed = computed((): Entry[] => {
    const at = (iso: string): number => Date.parse(iso) || 0;
    const attached = new Set(discussions().flatMap((discussion) => discussion.runs.map((run) => run.id)));
    const items = [
      ...activities().map((line) => ({ at: at(line.createdAt), line })),
      ...discussions().map(({ root }) => ({ at: at(root.created_at), discussion: root.id })),
      ...runs().filter((run) => !attached.has(run.id)).map((run) => ({ at: at(run.started_at), run: run.id })),
    ].sort((a, b) => a.at - b.at);
    const entries: Entry[] = [];
    for (const item of items) {
      const last = entries.at(-1);
      if ("line" in item && last?.kind === "activities") last.lines.push(item.line);
      else if ("line" in item) entries.push({ kind: "activities", key: `activities:${item.line.id}`, at: item.at, lines: [item.line] });
      else if ("discussion" in item) entries.push({ kind: "discussion", key: `discussion:${item.discussion}`, at: item.at, id: item.discussion });
      else entries.push({ kind: "run", key: `run:${item.run}`, at: item.at, id: item.run });
    }
    return entries;
  });

  async function loadOlder(): Promise<void> {
    const creds = credentials();
    if (!creds || loadingOlder()) return;
    loadingOlder.set(true);
    try {
      await loadOlderIssueTimelineAction(creds, issueId(), refreshCurrentCredentials);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      loadingOlder.set(false);
    }
  }

  return (
    <View style={{ marginTop: SPACE["8"], gap: SPACE["2"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("team.detail.activity")}</Text>
        <IssueSubscribeButton issue={props.issue} />
      </View>
      <If when={issueTimelineCursorByIssue()[issueId()]}>
        <Button testID="team-timeline-load-older" disabled={loadingOlder()} onPress={() => void loadOlder()} hoverStyle={{ backgroundColor: paint.hover() }} style={{ alignSelf: "flex-start", height: 28, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.full, justifyContent: "center", backgroundColor: paint.chip() }}>
          <Text style={{ fontSize: FONT.xs, color: paint.primary() }}>{tr(loadingOlder() ? "team.detail.loadingOlder" : "team.detail.loadOlder")}</Text>
        </Button>
      </If>
      <View style={{ gap: SPACE["3"] }}>
        <Each of={feed()} key={(entry) => entry.key}>
          {(entry, index) => {
            const { kind } = entry();
            if (kind === "activities") {
              const lines = () => (entry() as Extract<Entry, { kind: "activities" }>).lines;
              return <IssueActivityBlock lines={lines()} trailing={index() === feed().length - 1} now={now} />;
            }
            const id = (entry() as Extract<Entry, { id: string }>).id;
            if (kind === "run") return <If when={runs().find((run) => run.id === id)}>{(run) => <IssueInlineRunBlock issueId={issueId} run={run} place={props.anchors(`run:${id}`)} />}</If>;
            return <If when={discussionOf(id)}>{(discussion) => <DiscussionCard issue={props.issue()} discussion={discussion()} now={now} anchors={props.anchors} highlighted={props.highlighted()} findQuery={props.findQuery} onRevealAnnotation={props.onRevealAnnotation} />}</If>;
          }}
        </Each>
      </View>
    </View>
  );
}

function DiscussionCard(props: { issue: TeamIssueDetail; discussion: Discussion; now: Accessor<number>; anchors: Anchors; highlighted: string | null; findQuery?: () => string; onRevealAnnotation?: (annotation: CommentAnnotation) => void }): JSX.Element {
  const root = () => props.discussion.root;
  const replies = () => props.discussion.replies;
  const rootId = root().id;
  const asked = signal(0);
  const settled = () => Boolean(root().resolved_at);
  /** Someone was sent to a comment in it. */
  const wanted = () => props.highlighted !== null && (props.highlighted === rootId || replies().some((reply) => reply.id === props.highlighted));
  const opened = () => !settled() || isSettledOpen(props.issue.id, rootId) || wanted();
  const folded = () => isThreadFolded(props.issue.id, rootId) && !wanted();
  const conclusion = () => replies().find((reply) => reply.id === root().conclusion_comment_id);
  const shown = () => (opened() ? replies() : conclusion() ? [conclusion()!] : []);
  const settledBy = () => trVars("teamIssues.comment.resolvedBy", { who: authorOf(props.issue, root().resolved_by_type, root().resolved_by_id).name });
  const line = { paddingHorizontal: SPACE["4"], borderTopWidth: 1 };

  const card = (comment: () => TeamCommentEntry): JSX.Element => (
    <IssueCommentCard
      issue={props.issue}
      comment={comment()}
      root={root()}
      replies={comment().id === rootId ? replies().length : 0}
      repeat={comment().id === rootId ? props.discussion.repeat : undefined}
      highlighted={props.highlighted === comment().id}
      findQuery={props.findQuery?.()}
      now={props.now}
      place={props.anchors(comment().id)}
      onAnnotated={() => asked.set(asked() + 1)}
    />
  );
  const more = (testID: string, icon: "chevron-right" | "chevron-down", label: () => string): JSX.Element => (
    <Button testID={testID} onPress={() => toggleSettled(props.issue.id, rootId)} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["1"] }}>
      <Icon name={icon} size={12} color={paint.secondary()} />
      <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{label()}</Text>
    </Button>
  );

  return (
    <View
      style={{
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: themeColor("msg-user-border", paint.border()),
        backgroundColor: withBackdropAlpha(themeColor("msg-user-bg", paint.elevated()), wallpaperMode(), "f2"),
        paddingVertical: SPACE["1"],
        overflow: "hidden",
      }}
    >
      <If
        when={opened() || conclusion()}
        else={
          <Button
            testID={`team-comment-expand-resolved-${rootId}`}
            accessibilityLabel={tr("teamIssues.comment.expandThread")}
            onPress={() => toggleSettled(props.issue.id, rootId)}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2"] }}
          >
            <Icon name="circle-check" size={16} color={themeColor("diff-add-fg", paint.success())} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <Text style={{ flexShrink: 0, maxWidth: "50%", fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{authorOf(props.issue, root().author_type, root().author_id, root().author_name).name}</Text>
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{oneLine(root().content)}</Text>
              </View>
              <Text testID={`team-comment-resolved-banner-${rootId}`} style={{ fontSize: FONT.xs, color: paint.tertiary() }}>
                {[settledBy(), replies().length > 0 ? trVars("teamIssues.comment.replyCount", { count: replies().length }) : ""].filter(Boolean).join(" · ")}
              </Text>
            </View>
            <Icon name="chevron-down" size={14} color={paint.secondary()} />
          </Button>
        }
      >
        <View testID={`team-comment-thread-${rootId}`}>
          <If when={settled()}>
            <View testID={`team-comment-resolved-banner-${rootId}`} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["4"], paddingTop: SPACE["1"] }}>
              <Icon name="circle-check" size={14} color={paint.secondary()} />
              <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{settledBy()}</Text>
            </View>
          </If>
          <View style={{ paddingHorizontal: SPACE["4"] }}>{card(root)}</View>
          <If when={!folded()}>
            <Each of={shown()} key={(reply) => reply.id}>{(reply) => <View style={{ ...line, borderColor: paint.border() }}>{card(reply)}</View>}</Each>
            <If when={replies().length > shown().length}>{more(`team-comment-expand-resolved-${rootId}`, "chevron-right", () => trVars("teamIssues.comment.showReplies", { count: replies().length - shown().length }))}</If>
            <If when={settled() && isSettledOpen(props.issue.id, rootId)}>{more(`team-comment-collapse-resolved-${rootId}`, "chevron-down", () => tr("teamIssues.comment.collapse"))}</If>
            <If when={props.discussion.runs.length > 0}>
              <View style={{ paddingHorizontal: SPACE["4"] }}>
                <Each of={props.discussion.runs} key={(run) => run.id}>{(run) => <IssueInlineRunBlock issueId={() => props.issue.id} run={run} place={props.anchors(`run:${run().id}`)} />}</Each>
              </View>
            </If>
            <If when={!root().deleted_at}>
              <View style={{ ...line, borderColor: paint.border(), paddingVertical: SPACE["1.5"] }}>
                <ReplyLine issue={() => props.issue} rootId={rootId} asked={asked()} onRevealAnnotation={props.onRevealAnnotation} />
              </View>
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}

/**
 * The line to answer in. An editor is made only for one that is used, or that has a draft: a page may have many discussions. What is typed on
 * the line before goes along.
 */
function ReplyLine(props: { issue: () => TeamIssueDetail; rootId: string; /** Each new number brings the caret here. */ asked: number; onRevealAnnotation?: (annotation: CommentAnnotation) => void }): JSX.Element {
  const { rootId } = props;
  const woken = signal<{ typed?: string; picking?: boolean } | null>(null);
  const pressed = signal(0);
  const draftKey = () => commentDraftKeys.reply(props.issue().space_id || activeSpaceId(), props.issue().id, rootId);
  const hasDraft = () => Boolean(getCommentDraft(draftKey()).trim()) || getCommentAnnotations(draftKey()).length > 0 || hasCommentAttachments(draftKey());
  // Once there it stays: it says what the answer that was sent has set off.
  effect(() => {
    if (!woken() && (props.asked > 0 || hasDraft())) woken.set({});
  });
  const wake = (more: { typed?: string; picking?: boolean } = {}): void => {
    pressed.set(pressed() + 1);
    woken.set(more);
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"] }}>
      <View style={{ height: 28, justifyContent: "center" }}>
        <TeamAvatarBadge name={credentials()?.displayName || "?"} id={credentials()?.userId} kind="member" size="md" />
      </View>
      <If
        when={woken()}
        else={
          <View style={{ flex: 1, minWidth: 0, minHeight: 28, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
            <View
              testID={`team-comment-inline-reply-${rootId}`}
              accessibilityLabel={tr("teamIssues.comment.replyPlaceholder")}
              focusable
              onPress={() => wake()}
              onKeyDown={(event) => {
                const { control, alt, platform } = event.modifiers;
                if (event.key === "Enter" || event.key === " ") wake();
                else if (event.key.length === 1 && !control && !alt && !platform) wake({ typed: event.key });
              }}
              style={{ flex: 1, minWidth: 0, height: 28, justifyContent: "center", cursor: "text", alignItems: "flex-start" }}
            >
              <Text style={{ fontSize: FONT["15"], color: paint.tertiary() }}>{tr("teamIssues.comment.replyPlaceholder")}</Text>
            </View>
            <IconButton testID={`team-comment-inline-attach-${rootId}`} label={tr("teamIssues.attachment.add")} icon="paperclip" onPress={() => wake({ picking: true })} />
            <SendButton ariaLabel={tr("teamIssues.comment.send")} disabled onPress={() => {}} />
          </View>
        }
      >
        {(more) => <IssueCommentComposer issue={props.issue} parentId={rootId} focusNonce={pressed() + props.asked} typed={more().typed} picking={more().picking} onRevealAnnotation={props.onRevealAnnotation} />}
      </If>
    </View>
  );
}
