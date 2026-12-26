/**
 * [INPUT]:  One comment of a discussion under an issue.
 * [OUTPUT]: Whose it is, when, its text, files and reactions. At its right an emoji to give and "…" with what else can be done, which a right click offers too. A long one is
 *           shown in two lines until it is opened, the report of a failed run behind "show log".
 * [POS]:    `src/features/team/`, in `IssueCommentsSection.tsx`. Upstream: `CommentCard` in `issues/detail/Timeline.tsx`.
 */
import { Clipboard, Text, View, computed, signal, type Accessor, type JSX, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { AppContextMenu, AppMenu, AppMenuItem, AppMenuSeparator, SelectableMenu, beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpace, connectionMode, credentials, loadIssueDetail, refreshCurrentCredentials } from "../../state/appStore";
import { openCreateSubIssueDialog } from "../../state/createIssueDialogStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { teamDevicePrefs } from "../../state/teamP1Store";
import { inspectTeamRunAction } from "../../state/teamP2Store";
import { retryIssueRunAction } from "../../state/teamStore";
import { isThreadFolded, toggleThread } from "../../state/threadFoldStore";
import { fade } from "../../theme/blend";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamCommentEntry, TeamIssueDetail } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import { AnnotatableText } from "./CommentAnnotationViews";
import { EmojiPopover } from "./EmojiPopover";
import { TeamAvatarBadge } from "./TeamNavBits";
import { deleteComment, settleThread, toggleReaction } from "./commentActions";
import { preserveCommentLineBreaks, resolveActorWithMe } from "./issueActivityFormat";
import { commentDraftKeys, displayMentions } from "./issueDetailModel";
import { IssueCommentComposer } from "./IssueCommentComposer";
import { TeamMessageAttachmentChips } from "./teamAttachmentUpload";
import { fullTime, timeLabel } from "./teamTime";

const LONG_CHARS = 1500;
const LONG_LINES = 24;
export const isLongComment = (text: string): boolean => text.length > LONG_CHARS || text.split("\n").length > LONG_LINES;

/** A comment as one line. */
export const oneLine = (text: string): string => displayMentions(text).replace(/[#*>`_~|]/g, "").replace(/\s+/g, " ").trim();

export const authorOf = (issue: TeamIssueDetail, type: string | null | undefined, id: string | null | undefined, name?: string) =>
  resolveActorWithMe({ spaceId: issue.space_id || activeSpace()?.id, actorType: type, actorId: id, fallbackName: name, currentUserId: credentials()?.userId, currentDisplayName: credentials()?.displayName });

export function openRunLog(runId: string): void {
  inspectTeamRunAction(connectionMode(), credentials(), { kind: "open", runId }, refreshCurrentCredentials).catch((err) => showToast({ title: messageOf(err), tone: "error" }));
}

/** A small button of an icon alone. */
export function IconButton(props: { testID?: string; label: string; icon: IconName; size?: number; disabled?: boolean; onPress?: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={beatriceTooltip(props.label)}
      disabled={props.disabled}
      onPress={() => props.onPress?.()}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ flexShrink: 0, padding: SPACE["1"], borderRadius: RADIUS.sm, opacity: props.disabled ? 0.5 : 1 }}
    >
      <Icon name={props.icon} size={props.size ?? 14} color={paint.secondary()} />
    </Button>
  );
}

interface Action {
  id: string;
  icon: IconName;
  label: string;
  destructive?: boolean;
  onSelect: () => void;
}

export function IssueCommentCard(props: {
  issue: TeamIssueDetail;
  comment: TeamCommentEntry;
  /** Of the discussion; the comment itself if it begins it. */
  root: TeamCommentEntry;
  /** How many answers the one that begins a discussion has. */
  replies: number;
  highlighted: boolean;
  /** How often the same was reported; the earlier ones are left out. */
  repeat?: number;
  findQuery?: string;
  now: Accessor<number>;
  place: (node: ViewRef) => void;
  /** A remark on its text has joined the answer being written under the discussion. */
  onAnnotated: () => void;
}): JSX.Element {
  const editing = signal(false);
  const expanded = signal(false);
  const log = signal(false);
  const id = () => props.comment.id;
  const isRoot = () => id() === props.root.id;
  const author = computed(() => authorOf(props.issue, props.comment.author_type, props.comment.author_id, props.comment.author_name));
  const folded = () => isRoot() && isThreadFolded(props.issue.id, id());
  const foldLabel = () => tr(folded() ? "teamIssues.comment.expandThread" : "teamIssues.comment.collapseThread");
  /** What a run failed with, written down in the name of who ran it. */
  const isReport = () => props.comment.kind === "system" && props.comment.author_type !== "system";
  const isLong = () => props.comment.kind !== "system" && isLongComment(props.comment.content);
  const sourceRun = () => (props.comment.kind !== "system" ? props.comment.source_run_id : null);
  const isGuest = () => activeSpace()?.role === "guest";
  const isAdmin = () => activeSpace()?.role === "owner" || activeSpace()?.role === "admin";
  const isMine = () => props.comment.author_type === "member" && (props.comment.author_id ? props.comment.author_id === credentials()?.userId : connectionMode() === "demo");
  const canEdit = () => isMine() || (isAdmin() && props.comment.author_type !== "employee");
  const reactions = () => Object.entries(props.comment.reactions ?? {}).filter(([, count]) => count > 0);

  function copy(): void {
    Clipboard.writeText(props.comment.content).then(
      () => showToast({ title: tr("teamIssues.comment.copied"), tone: "success" }),
      (err) => {
        reportSilentError("team.comment.copy", err);
        showToast({ title: tr("teamIssues.comment.copyFailed"), tone: "error" });
      },
    );
  }

  /** By group: how the discussion goes on, what is done with the text, and at last its deletion. */
  const actions = computed((): Action[][] => {
    const guest = isGuest();
    const settled = Boolean(props.root.resolved_at);
    return [
      [
        !guest && isRoot() && { id: "resolve-toggle", icon: settled ? "rotate-ccw" : "circle-check", label: tr(settled ? "teamIssues.comment.reopen" : "teamIssues.comment.resolve"), onSelect: () => void settleThread(props.root, { reopen: settled }) },
        !guest && !isRoot() && props.root.conclusion_comment_id !== id() && { id: "set-conclusion", icon: "circle-check", label: tr("teamIssues.comment.markConclusion"), onSelect: () => void settleThread(props.root, { conclusion: id() }) },
        canEdit() && { id: "edit", icon: "pencil", label: tr("teamIssues.action.edit"), onSelect: () => editing.set(true) },
      ],
      [
        { id: "copy", icon: "copy", label: tr("teamIssues.comment.copy"), onSelect: copy },
        !guest && props.comment.kind !== "system" && { id: "subissue", icon: "message-square-plus", label: tr("teamIssues.sourceContext.createAction"), onSelect: () => openCreateSubIssueDialog(props.issue, { anchorCommentId: id() }) },
      ],
      [(isMine() || isAdmin()) && { id: "del", icon: "trash-2", label: tr("teamIssues.action.delete"), destructive: true, onSelect: () => void deleteComment(props.comment, isRoot() && props.replies > 0) }],
    ]
      .map((group) => group.filter(Boolean) as Action[])
      .filter((group) => group.length > 0);
  });
  const items = (testID: string): JSX.Element => (
    <Each of={actions()} key={(group) => group[0]!.id}>
      {(group, at) => (
        <>
          <If when={at() > 0}>
            <AppMenuSeparator />
          </If>
          <Each of={group()} key={(action) => action.id}>
            {(action) => <AppMenuItem testID={`${testID}-${action().id}-${id()}`} icon={action().icon} destructive={action().destructive} label={action().label} onSelect={() => action().onSelect()} />}
          </Each>
        </>
      )}
    </Each>
  );
  const menu = (): JSX.Element => (
    <AppMenu
      trigger={
        <Button testID={`team-comment-more-${id()}`} accessibilityLabel={tr("teamIssues.comment.more")} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flexShrink: 0, padding: SPACE["1"], borderRadius: RADIUS.sm }}>
          <Icon name="more-horizontal" size={16} color={paint.secondary()} />
        </Button>
      }
    >
      {items("team-comment")}
    </AppMenu>
  );

  const quiet = (testID: string, label: () => string, icon: () => IconName, onPress: () => void, before = false): JSX.Element => (
    <Button testID={testID} onPress={onPress} hoverStyle={{ backgroundColor: paint.hover() }} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 2, marginLeft: -6, paddingHorizontal: SPACE["1.5"], paddingVertical: 2, borderRadius: RADIUS.md }}>
      <If when={before}>
        <Icon name={icon()} size={12} color={paint.secondary()} />
      </If>
      <Text style={{ fontSize: FONT.xs, fontWeight: before ? WEIGHT.normal : WEIGHT.medium, color: paint.secondary() }}>{label()}</Text>
      <If when={!before}>
        <Icon name={icon()} size={14} color={paint.secondary()} />
      </If>
    </Button>
  );

  const findMatch = () => {
    const q = (props.findQuery ?? "").trim().toLowerCase();
    return Boolean(q) && props.comment.content.toLowerCase().includes(q);
  };
  const body = (): JSX.Element => (
    <If
      when={isReport()}
      else={
        <If
          when={isLong() && !expanded() && !props.highlighted && !findMatch()}
          else={
            <View style={{ gap: SPACE["1"] }}>
              <AnnotatableText
                content={preserveCommentLineBreaks(props.comment.content)}
                imageLayout={teamDevicePrefs().imageLayout}
                highlightQuery={props.findQuery}
                sourceId={id()}
                sourceName={author().name}
                draftKey={() => commentDraftKeys.reply(props.issue.space_id || activeSpace()?.id || "", props.issue.id, props.root.id)}
                addLabel={tr("team.annotation.add")}
                enabled={!isGuest()}
                onAdded={props.onAnnotated}
                menu={() => items("team-comment-text")}
              />
              <If when={isLong()}>{quiet(`team-comment-collapse-${id()}`, () => tr("teamIssues.comment.collapseComment"), () => "chevron-up", () => expanded.set(false))}</If>
            </View>
          }
        >
          <View style={{ gap: SPACE["1"] }}>
            <Text style={{ fontSize: FONT["15"], lineHeight: 24, color: paint.secondary(), numberOfLines: 2, textOverflow: "ellipsis" }}>{oneLine(props.comment.content)}</Text>
            {quiet(`team-comment-expand-${id()}`, () => tr("teamIssues.comment.expandFull"), () => "chevron-down", () => expanded.set(true))}
          </View>
        </If>
      }
    >
      <View style={{ gap: SPACE["1"] }}>
        <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
          {quiet(`team-comment-log-${id()}`, () => tr(log() ? "teamIssues.comment.hideLog" : "teamIssues.comment.showLog"), () => (log() ? "chevron-down" : "chevron-right"), () => log.set(!log()), true)}
          <If when={props.comment.source_run_id}>
            {(run) =>
              quiet(
                `team-comment-retry-${id()}`,
                () => tr("teamIssues.comment.retryRun"),
                () => "rotate-ccw",
                () =>
                  void retryIssueRunAction({ mode: connectionMode(), creds: credentials(), issueId: props.issue.id, runId: run(), fresh: false, refreshToken: refreshCurrentCredentials }).catch((err) =>
                    showToast({ title: messageOf(err), tone: "error" }),
                  ),
                true,
              )
            }
          </If>
        </View>
        <If when={log()}>
          <SelectableMenu testID={`team-comment-log-menu-${id()}`} menu={() => items("team-comment-log-menu")} style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1.5"], borderRadius: RADIUS.md, backgroundColor: paint.chip() }}>
            <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, lineHeight: 18, color: paint.secondary() }}>{props.comment.content}</Text>
          </SelectableMenu>
        </If>
      </View>
    </If>
  );

  const accent = () => themeColor("accent-cta-bg", activeTheme().tokens.accentBg);
  return (
    <If
      when={!props.comment.deleted_at}
      else={
        <View testID={`team-comment-${id()}`} style={{ paddingVertical: SPACE["1.5"] }}>
          <Text style={{ fontSize: FONT.sm, fontStyle: "italic", color: paint.tertiary() }}>{tr("teamIssues.comment.deleted")}</Text>
        </View>
      }
    >
      <AppContextMenu
        row={
          <View ref={props.place} testID={`team-comment-${id()}`} style={{ paddingVertical: SPACE["2"], borderRadius: RADIUS.md, backgroundColor: props.highlighted ? fade(accent(), 0.1) : "transparent" }}>
            <View style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <TeamAvatarBadge name={author().name} avatar={author().avatar} kind={author().kind} size="md" />
              <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{author().name}</Text>
              <If when={isReport() || props.comment.kind === "progress_update"}>
                <View style={{ flexShrink: 0, paddingHorizontal: SPACE["1"], borderRadius: RADIUS.sm, backgroundColor: isReport() ? themeColor("error-bg", paint.chip()) : paint.chip() }}>
                  <Text style={{ fontSize: FONT.xs, color: isReport() ? paint.error() : paint.secondary() }}>{tr(isReport() ? "teamIssues.comment.systemTag" : "teamIssues.comment.progress")}</Text>
                </View>
              </If>
              <If when={(props.repeat ?? 1) > 1}>
                <View tooltip={beatriceTooltip(trVars("teamIssues.comment.repeated", { count: props.repeat ?? 1 }))} style={{ flexShrink: 0 }}>
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.error() }}>{`×${props.repeat}`}</Text>
                </View>
              </If>
              <If when={props.root.conclusion_comment_id === id()}>
                <View testID={`team-comment-conclusion-badge-${id()}`} style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 2 }}>
                  <Icon name="star" size={12} color={themeColor("diff-add-fg", paint.success())} />
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("diff-add-fg", paint.success()) }}>{tr("teamIssues.comment.conclusion")}</Text>
                </View>
              </If>
              <View tooltip={beatriceTooltip(fullTime(props.comment.created_at))} style={{ flexShrink: 0 }}>
                <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{timeLabel(props.comment.created_at, props.now())}</Text>
              </View>
              <If when={(props.comment.revision ?? 1) > 1 && props.comment.updated_at && props.comment.updated_at !== props.comment.created_at}>
                <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamIssues.comment.edited")}</Text>
              </If>
              <If when={sourceRun()}>{(run) => <IconButton testID={`team-comment-run-log-${id()}`} label={tr("teamRuns.inline.fullLog")} icon="scroll-text" onPress={() => openRunLog(run())} />}</If>
              <If when={folded()} else={<View style={{ flex: 1 }} />}>
                <Text testID={`team-comment-folded-${id()}`} style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{oneLine(props.comment.content)}</Text>
                <If when={props.replies > 0}>
                  <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{trVars("teamIssues.comment.replyCount", { count: props.replies })}</Text>
                </If>
              </If>
              <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 2 }}>
                <If when={isRoot()}>
                  <IconButton testID={`team-comment-fold-${id()}`} label={foldLabel()} icon={folded() ? "chevron-right" : "chevron-down"} size={16} onPress={() => toggleThread(props.issue.id, id())} />
                </If>
                <If when={!folded()}>
                  <EmojiPopover
                    testID={`team-comment-react-pick-${id()}`}
                    onPick={(emoji) => void toggleReaction(props.comment, emoji)}
                    trigger={
                      <Button testID={`team-comment-add-react-${id()}`} accessibilityLabel={tr("teamIssues.comment.react")} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flexShrink: 0, padding: SPACE["1"], borderRadius: RADIUS.sm }}>
                        <Icon name="smile-plus" size={14} color={paint.secondary()} />
                      </Button>
                    }
                  />
                  {menu()}
                </If>
              </View>
            </View>

            <If when={!folded()}>
              <View style={{ paddingLeft: SPACE["8"], minWidth: 0 }}>
                <If when={editing()} else={<View style={{ paddingTop: 2 }}>{body()}</View>}>
                  <View style={{ paddingTop: SPACE["1"] }}>
                    <IssueCommentComposer issue={() => props.issue} editing={props.comment} focusNonce={1} compact onClose={() => editing.set(false)} />
                  </View>
                </If>
                <TeamMessageAttachmentChips testIDPrefix={`team-comment-${id()}`} attachments={() => props.comment.attachments} onRemoved={() => void loadIssueDetail(props.issue.id)} />
                <If when={reactions().length > 0}>
                  <View style={{ marginTop: SPACE["1.5"], flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"] }}>
                    <Each of={reactions()} key={([emoji]) => emoji}>
                      {(entry) => {
                        const mine = () => Boolean(props.comment.reacted_emojis?.includes(entry()[0]));
                        return (
                          <Button
                            testID={`team-comment-react-${id()}-${entry()[0]}`}
                            accessibilityState={{ selected: mine() }}
                            onPress={() => void toggleReaction(props.comment, entry()[0])}
                            hoverStyle={{ backgroundColor: fade(accent(), 0.15) }}
                            style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, borderWidth: 1, borderColor: fade(accent(), mine() ? 0.3 : 0.1), backgroundColor: fade(accent(), mine() ? 0.08 : 0.04) }}
                          >
                            <Text style={{ fontSize: FONT.xs, color: mine() ? accent() : paint.secondary() }}>{`${entry()[0]} ${entry()[1]}`}</Text>
                          </Button>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </View>
            </If>
          </View>
        }
      >
        {items("team-comment-menu")}
      </AppContextMenu>
    </If>
  );
}
