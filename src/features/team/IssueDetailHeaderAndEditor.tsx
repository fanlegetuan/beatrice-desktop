/**
 * INPUT:  Active `TeamIssueDetail`, space catalog, inbox/nav context, and aside toggle callbacks.
 * OUTPUT:
 *   - Re-exports `IssueDetailTopBar` from `./IssueDetailTopBar`.
 *   - `IssueDetailHeaderAndEditor`: the title (`IssueTitleField`), the line of properties, where the issue came from, its parent,
 *     banners, the description, reactions and attachments, and its sub-issues with `+ 添加子任务`.
 * POS:    Team Issue Detail top bar & description editor (`src/features/team/`).
 */
import { Text, View, cleanup, computed, linkedSignal, signal, untracked, type JSX, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSpace,
  activeSpaceId,
  connectionMode,
  credentials,
  issuesById,
  openIssue,
  loadIssueDetail,
  patchIssue,
  refreshCurrentCredentials,
  saveIssueText,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { teamDevicePrefs } from "../../state/teamP1Store";
import {
  issueReactedByMeByIssue,
  issueReactionsByIssue,
  toggleIssueReactionAction,
} from "../../state/teamP2Store";
import {
  retryIssueRunAction,
  runsByIssue,
  spaceIssues,
} from "../../state/teamStore";
import { createSubIssueAction } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { TeamIssueDetail, TeamIssueSummary } from "../../transport/types";
import { SourceContextBadge } from "./SourceContextViews";
import { AnnotatableText, createRemark } from "./CommentAnnotationViews";
import { commentBoxFocused } from "./IssueCommentComposer";
import { subIssueMaker } from "./subIssueMaker";
import { EmojiPopover } from "./EmojiPopover";
import { IssuePropertyStrip } from "./IssuePropertiesSection";
import { IssueTitleField } from "./IssueTitleField";
import { changeIssue } from "./issueChangeActions";
import { unblockText } from "./issueActivityFormat";
import { groupSubIssues, isIssueClosed, lastStageOf } from "./issueStages";
import { IssueChildProgress, IssuePrioritySvgIcon, IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { commentDraftKeys, getCommentAnnotations } from "./issueDetailModel";
import { HighlightedInlineText } from "./IssueHeaderOverlays";
import {
  TeamAttachmentChipTray,
  TeamMessageAttachmentChips,
  createTrayUploads,
  type UploadedTeamAttachment,
} from "./teamAttachmentUpload";
import type { LocalFile } from "../../utils/localFiles";
import { AutosavedText } from "./AutosavedText";
import { paint } from "../settings/SettingsKit";
import { createFileDrop } from "./fileDrop";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";

export { IssueDetailTopBar } from "./IssueDetailTopBar";

/**
 * What stands above the comments, as the header of this file says.
 */
export function IssueDetailHeaderAndEditor(props: {
  issue: () => TeamIssueDetail;
  placeSubIssues?: (node: ViewRef) => void;
  asideOpen?: () => boolean;
  /** A preview: the line below the title has all there is. */
  peek?: boolean;
  findQuery?: () => string;
  /** A remark on the description goes to a new comment, so a reply in progress has to make room. */
  onAnnotated?: () => void;
  renameTriggerNonce?: () => number;
}) {
  const tokens = () => activeTheme().tokens;
  const uploads = createTrayUploads();
  /** Only another issue closes the field, not the same one read again. */
  const shownId = computed(() => props.issue().id);
  const addingSubIssue = linkedSignal(() => {
    void shownId();
    return false;
  });
  const subIssuesCollapsed = signal(false);
  const subIssueDraft = signal("");

  const subIssues = () => spaceIssues().filter((it) => it.parent_issue_id === props.issue().id);
  const subIssueGroups = () => groupSubIssues(subIssues());
  /** Stage headings appear once any sub-issue has a stage. */
  const showStages = () => subIssueGroups().some((g) => g.stage !== null);
  const subIssuesClosedCount = () => subIssues().filter(isIssueClosed).length;
  const runs = () => runsByIssue()[props.issue().id] ?? [];
  const latestFailedRun = () => {
    const first = runs()[0];
    return first && (first.status === "failed" || first.status === "error") ? first : null;
  };
  const reactions = () => issueReactionsByIssue()[props.issue().id] ?? props.issue().reactions ?? {};
  const activeReactionEntries = () => Object.entries(reactions()).filter(([, count]) => count > 0);
  const showCompactStrip = () => (props.asideOpen ? !props.asideOpen() : false);

  const uploadPlace = () => ({
    mode: connectionMode(),
    creds: credentials(),
    spaceId: props.issue().space_id || activeSpaceId(),
    refreshToken: refreshCurrentCredentials,
  });
  /** Beside the text, on the issue itself. */
  async function attach(files?: readonly LocalFile[]): Promise<void> {
    const { id } = props.issue();
    const deliver = async (file: UploadedTeamAttachment): Promise<void> => {
      await patchIssue(id, { attachment_ids: [file.id] });
      if (connectionMode() === "real") await loadIssueDetail(id);
    };
    await (files ? uploads.add(files, uploadPlace(), deliver) : uploads.pick(uploadPlace(), deliver));
  }
  const fileDrop = createFileDrop((files) => attach(files), () => activeSpace()?.role !== "guest");

  const parentIssue = () => {
    const id = props.issue().parent_issue_id;
    return id ? (spaceIssues().find((it) => it.id === id) ?? null) : null;
  };

  let savingSubIssue = false;

  async function addSubIssue(): Promise<void> {
    const parent = props.issue();
    const spaceId = parent.space_id || resolveActiveSpaceId();
    if (savingSubIssue || !spaceId || !subIssueDraft().trim()) return;
    savingSubIssue = true;
    try {
      const created = await createSubIssueAction({
        mode: connectionMode(),
        creds: credentials(),
        spaceId,
        parentIssueId: parent.id,
        projectId: parent.project_id,
        stage: lastStageOf(subIssues()),
        title: subIssueDraft(),
        refreshToken: refreshCurrentCredentials,
      });
      if (created) {
        subIssueDraft.set("");
        addingSubIssue.set(false);
      }
    } catch (err) {
      reportSilentError("team.issueDetail.addSubIssue", err);
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      savingSubIssue = false;
    }
  }

  return (
    <View style={{ gap: SPACE["3"], width: "100%", minWidth: 0 }}>
      {/* One for each issue, as with the description. */}
      <Each of={[props.issue().id]} key={(id) => id}>
        {() => (
          <IssueTitleField
            issue={props.issue()}
            renames={props.renameTriggerNonce?.() ?? 0}
            findQuery={props.findQuery?.()}
          />
        )}
      </Each>

      {/* Where the properties are not beside the page. */}
      <If when={showCompactStrip()}>
        <IssuePropertyStrip issue={props.issue()} runs={runs()} full={props.peek} />
      </If>

      <If when={props.issue().source_context}>
        {(context) => <SourceContextBadge context={context} parent={parentIssue} />}
      </If>

      <If when={props.issue().source_context ? null : parentIssue()}>
        {(parent) => <ParentLine parent={parent()} />}
      </If>

      {/* Status Banners */}
      <If when={Boolean(props.issue().archived_at)}>
        <View
          testID="team-issue-archived-banner"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["2"],
            paddingHorizontal: SPACE["2.5"],
            paddingVertical: SPACE["1.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("warning-bg-soft", tokens().surfaceElevated),
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1, minWidth: 0 }}>
            <Icon name="archive" size={13} color={themeColor("warning-fg", tokens().warning)} />
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), flex: 1 }}>
              {tr("team.detail.archivedNote")}
            </Text>
          </View>
          <Button
            testID="team-issue-unarchive-btn"
            onPress={() => void changeIssue(props.issue().id, { archived: false })}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: SPACE["0.5"],
              borderRadius: RADIUS.sm,
              backgroundColor: themeColor("surface-card-ivory", tokens().surfaceCard),
            }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.detail.unarchive")}
            </Text>
          </Button>
        </View>
      </If>

      <If when={Boolean(props.issue().unblock)}>
        <View
          testID="team-issue-blocked-banner"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
            paddingHorizontal: SPACE["2.5"],
            paddingVertical: SPACE["1.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("warning-fg", tokens().warning),
            backgroundColor: themeColor("warning-bg-soft", tokens().surfaceElevated),
          }}
        >
          <Icon name="hand" size={13} color={themeColor("warning-fg", tokens().warning)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), flex: 1 }}>
            {unblockText(props.issue().unblock) || tr("team.detail.sidebar.waiting")}
          </Text>
        </View>
      </If>

      <If when={latestFailedRun()}>
        {(run) => (
          <View
            testID="team-issue-failed-run-banner"
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["2"],
              paddingHorizontal: SPACE["2.5"],
              paddingVertical: SPACE["1.5"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("error-border", tokens().destructive),
              backgroundColor: themeColor("error-bg", tokens().surfaceElevated),
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flex: 1, minWidth: 0 }}>
              <Icon name="circle-alert" size={13} color={themeColor("error-fg", tokens().destructive)} />
              <Text
                style={{
                  fontSize: FONT.xs,
                  color: themeColor("error-fg", tokens().destructive),
                  flex: 1,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {`${tr("team.detail.runFailedBanner")}: ${run().summary || run().employee_name}`}
              </Text>
            </View>
            <Button
              testID="team-issue-failed-run-retry"
              onPress={() => {
                void retryIssueRunAction({
                  mode: connectionMode(),
                  creds: credentials(),
                  issueId: props.issue().id,
                  runId: run().id,
                  fresh: false,
                  refreshToken: refreshCurrentCredentials,
                });
              }}
              style={{
                paddingHorizontal: SPACE["2"],
                paddingVertical: SPACE["0.5"],
                borderRadius: RADIUS.sm,
                backgroundColor: themeColor("surface-card-ivory", tokens().surfaceCard),
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.replay")}
              </Text>
            </Button>
          </View>
        )}
      </If>

      {/* The description, below it what others say to it with a sign, and files. */}
      <View style={{ gap: SPACE["2"] }}>
        <View
          testID="team-issue-desc-card"
          {...fileDrop.listen}
          style={{
            position: "relative",
            marginHorizontal: -SPACE["1.5"],
            paddingHorizontal: SPACE["1.5"],
            paddingVertical: SPACE["1"],
            borderRadius: RADIUS.md,
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover-soft", tokens().surfaceHover) }}
        >
          {fileDrop.frame()}
          {/* One for each issue: it saves to that also after another is shown. */}
          <Each of={[props.issue().id]} key={(id) => id}>
            {() => (
              <Description
                issue={props.issue()}
                findQuery={props.findQuery}
                attach={(files) => void attach(files)}
                onAnnotated={props.onAnnotated}
              />
            )}
          </Each>
        </View>

        <TeamMessageAttachmentChips
          testIDPrefix="team-issue-desc"
          attachments={() => props.issue().attachments}
          onRemoved={() => void loadIssueDetail(props.issue().id)}
        />

        {/* Description bottom action strip (`#54`): active reactions + emoji toggle + paperclip */}
        <View
          testID="team-issue-reactions-bar"
          style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"] }}
        >
          <Each of={activeReactionEntries()} key={([em]) => em}>
            {(pair) => {
              const reactedByMe = () =>
                (issueReactedByMeByIssue()[props.issue().id] ?? props.issue().reacted_emojis ?? []).includes(
                  pair()[0],
                );
              return (
                <Button
                  testID={`team-issue-reaction-chip-${pair()[0]}`}
                  onPress={() =>
                    void toggleIssueReactionAction(
                      connectionMode(),
                      credentials(),
                      props.issue().id,
                      pair()[0],
                      refreshCurrentCredentials,
                    )
                  }
                  style={{
                    height: 24,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.full,
                    borderWidth: 1,
                    borderColor: reactedByMe()
                      ? themeColor("accent-cta-bg", tokens().accentBg)
                      : themeColor("border-default", tokens().borderDefault),
                    backgroundColor: reactedByMe()
                      ? themeColor("surface-chip", tokens().accentSoft)
                      : themeColor("surface-chip", tokens().surfaceChip),
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.xs,
                      color: reactedByMe()
                        ? themeColor("accent-cta-bg", tokens().accentBg)
                        : themeColor("text-primary", tokens().textPrimary),
                    }}
                  >
                    {`${pair()[0]} ${pair()[1]}`}
                  </Text>
                </Button>
              );
            }}
          </Each>
          <EmojiPopover
            testID="team-issue-react-pick"
            align="start"
            onPick={(emoji) =>
              void toggleIssueReactionAction(
                connectionMode(),
                credentials(),
                props.issue().id,
                emoji,
                refreshCurrentCredentials,
              )
            }
            trigger={
              <Button
                testID="team-issue-react-toggle-btn"
                accessibilityLabel={tr("team.detail.reactIssue")}
                tooltip={beatriceTooltip(tr("team.detail.reactIssue"))}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{ width: 26, height: 26, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="smile-plus" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
              </Button>
            }
          />
          <Button
            testID="team-issue-attach-btn"
            accessibilityLabel={tr("team.create.attach")}
            tooltip={beatriceTooltip(tr("team.create.attach"))}
            onPress={() => void attach()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{ width: 26, height: 26, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="paperclip" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
          <TeamAttachmentChipTray testIDPrefix="team-issue" items={() => []} uploads={uploads} onRemove={() => {}} />
        </View>
      </View>

      {/* Sub-issues section (Electron `SubIssues.tsx`: collapsible `⌄ 子任务 [○ 已完成 done/total] + 新建子任务` + card rows) */}
      <View ref={props.placeSubIssues} testID="team-issue-subissues-section" style={{ gap: SPACE["2"] }}>
        <If when={subIssues().length > 0}>
          <View style={{ gap: SPACE["2"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <Button
                  testID="team-subissues-collapse-btn"
                  onPress={() => subIssuesCollapsed.set(!subIssuesCollapsed())}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 26,
                    paddingHorizontal: SPACE["1"],
                    borderRadius: RADIUS.sm,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <Icon
                    name={subIssuesCollapsed() ? "chevron-right" : "chevron-down"}
                    size={13}
                    color={themeColor("text-tertiary", tokens().textTertiary)}
                  />
                  <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.detail.subIssuesTitle")}
                  </Text>
                </Button>
                <View
                  style={{
                    height: 22,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("surface-hover-soft", tokens().surfaceElevated),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1"],
                  }}
                >
                  <Icon name="circle" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {trVars("team.detail.subIssuesProgress", {
                      closed: subIssuesClosedCount(),
                      total: subIssues().length,
                    })}
                  </Text>
                </View>
              </View>
              <Button
                testID="team-subissue-toggle-btn"
                onPress={() => {
                  subIssuesCollapsed.set(false);
                  addingSubIssue.set(true);
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 26,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.md,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1"],
                }}
              >
                <Icon name="plus" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.detail.newSubIssue")}
                </Text>
              </Button>
            </View>

            <If when={!subIssuesCollapsed()}>
              <View style={{ gap: SPACE["1.5"] }}>
                <Each of={subIssueGroups()} key={(group) => String(group.stage)}>
                  {(group) => (
                    <View style={{ gap: SPACE["1.5"] }}>
                      <If when={showStages()}>
                        <Text
                          testID={`team-subissue-stage-${group().stage ?? "none"}`}
                          style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}
                        >
                          {`${group().stage === null ? tr("team.issues.stage.unstaged") : trVars("team.issues.stage.label", { n: group().stage! })} ${group().closed}/${group().issues.length}`}
                        </Text>
                      </If>
                      <Each of={group().issues} key={(sub) => sub.id}>
                        {(sub) => (
                          <Button
                            testID={`team-subissue-row-${sub().id}`}
                            onPress={() => void openIssue(sub().id)}
                            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                            style={{
                              height: 36,
                              paddingHorizontal: SPACE["3"],
                              borderRadius: RADIUS.lg,
                              borderWidth: 1,
                              borderColor: themeColor("border-default", tokens().borderSubtle),
                              backgroundColor: withBackdropAlpha(
                                themeColor("surface-card-ivory", tokens().surfaceCard),
                                wallpaperMode(),
                                "f2",
                              ),
                              flexDirection: "row",
                              alignItems: "center",
                              gap: SPACE["2"],
                            }}
                          >
                            <IssuePrioritySvgIcon priority={sub().priority} size={13} />
                            <IssueStatusSvgIcon
                              statusKey={sub().status_key}
                              statusCategory={sub().status_category}
                              size={14}
                            />
                            <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                              {sub().identifier}
                            </Text>
                            <HighlightedInlineText
                              text={sub().title}
                              query={props.findQuery?.()}
                              style={{
                                flex: 1,
                                fontSize: FONT["13"],
                                color: themeColor("text-primary", tokens().textPrimary),
                                numberOfLines: 1,
                                textOverflow: "ellipsis",
                              }}
                            />
                          </Button>
                        )}
                      </Each>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>

        <If when={subIssues().length === 0 && !addingSubIssue()}>
          <Button
            testID="team-subissue-toggle-btn"
            onPress={() => addingSubIssue.set(true)}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["1.5"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
              alignSelf: "flex-start",
            }}
          >
            <Icon name="plus" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("team.detail.addSubIssue")}
            </Text>
          </Button>
        </If>

        <If when={addingSubIssue()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
            <View style={{ flex: 1 }}>
              <Input
                autoCorrect={false}
                testID="team-subissue-input"
                value={subIssueDraft()}
                placeholder={tr("team.subIssuePlaceholder")}
                onChange={({ value }) => subIssueDraft.set(value)}
                onSubmit={() => void addSubIssue()}
                style={{
                  height: 30,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: themeColor("chat-input-border", tokens().chatInputBorder),
                  backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
                  fontSize: FONT["13"],
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              />
            </View>
            <Button
              testID="team-subissue-add-btn"
              onPress={() => void addSubIssue()}
              style={{
                height: 30,
                paddingHorizontal: SPACE["3"],
                borderRadius: RADIUS.md,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                {tr("team.subIssueAdd")}
              </Text>
            </Button>
            <Button
              onPress={() => {
                addingSubIssue.set(false);
                subIssueDraft.set("");
              }}
              style={{ height: 30, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center" }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("common.cancel")}
              </Text>
            </Button>
          </View>
        </If>
      </View>
    </View>
  );
}

/** The issue it is a part of, and how far that is. */
function ParentLine(props: { parent: TeamIssueSummary }): JSX.Element {
  const parts = () => spaceIssues().filter((one) => one.parent_issue_id === props.parent.id);
  return (
    <Button
      testID="team-issue-parent-line"
      role="link"
      onPress={() => void openIssue(props.parent.id)}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{
        alignSelf: "flex-start",
        maxWidth: "100%",
        minHeight: 24,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        borderRadius: RADIUS.md,
      }}
    >
      <Text style={{ flexShrink: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>
        {tr("teamIssues.sourceContext.subIssueOf")}
      </Text>
      <IssueStatusSvgIcon statusKey={props.parent.status_key} statusCategory={props.parent.status_category} size={14} />
      <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: paint.secondary() }}>{props.parent.identifier}</Text>
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
        {props.parent.title}
      </Text>
      <IssueChildProgress progress={{ done: parts().filter(isIssueClosed).length, total: parts().length }} />
    </Button>
  );
}

/** Always there to be changed; for guests, and where find/annotations highlight the prose or the editor cannot round-trip, shown read-first with Edit. */
function Description(props: {
  issue: TeamIssueDetail;
  findQuery?: () => string;
  attach: (files: LocalFile[]) => void;
  onAnnotated?: () => void;
}): JSX.Element {
  const { id, space_id: space, identifier } = untracked(() => props.issue);
  const place = {
    sourceId: `description:${id}`,
    sourceName: identifier,
    draftKey: () => commentDraftKeys.new(space || activeSpaceId() || "space-eng", id),
    onAdded: props.onAnnotated,
  };
  const guest = () => activeSpace()?.role === "guest";
  const editingDesc = signal(false);
  const remark = createRemark(place);
  let writing = false;
  const write = (on: boolean): void => {
    writing = on;
    editingDesc.set(on);
    commentBoxFocused.set(on);
  };
  cleanup(() => writing && write(false));
  const descAnnotations = () => getCommentAnnotations(place.draftKey()).filter((a) => a.sourceId === place.sourceId);
  const showReadOverlay = () => !editingDesc() && (Boolean(props.findQuery?.()?.trim()) || descAnnotations().length > 0);
  const reading = (): JSX.Element => (
    <AnnotatableText
      content={props.issue.description ?? ""}
      imageLayout={teamDevicePrefs().imageLayout}
      highlightQuery={props.findQuery?.()}
      addLabel={tr("team.annotation.addComment")}
      enabled={!guest()}
      {...place}
    />
  );
  const readWithEdit = (begin: () => void): JSX.Element => (
    <View testID="team-issue-desc-view" style={{ gap: SPACE["1"] }}>
      {reading()}
      <Button
        testID="team-issue-desc-edit-btn"
        onPress={begin}
        hoverStyle={{ backgroundColor: paint.hover() }}
        style={{
          alignSelf: "flex-end",
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1"],
          paddingHorizontal: SPACE["2"],
          paddingVertical: 3,
          borderRadius: RADIUS.md,
        }}
      >
        <Icon name="pencil" size={11} color={paint.secondary()} />
        <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>{tr("team.p2.edit")}</Text>
      </Button>
    </View>
  );
  return (
    <If when={!guest()} else={<View testID="team-issue-desc-view">{reading()}</View>}>
      <If when={!showReadOverlay()} else={readWithEdit(() => editingDesc.set(true))}>
        <View style={{ gap: SPACE["1.5"] }}>
          <AutosavedText
            testID="team-issue-desc-input"
            value={props.issue.description ?? ""}
            placeholder={tr("team.detail.descPlaceholder")}
            issueId={() => id}
            minHeight={72}
            autoFocus={editingDesc()}
            onFocus={() => write(true)}
            onBlur={() => write(false)}
            tools={{
              subIssue: subIssueMaker(() => props.issue),
              remark: { label: tr("team.annotation.addComment"), run: remark.begin },
            }}
            reading={readWithEdit}
            save={async (text, base) => {
              const done = await saveIssueText(id, "description", text, base);
              return done?.conflict ? (done.issue.description ?? "") : null;
            }}
            files={{
              place: () => ({
                mode: connectionMode(),
                creds: credentials(),
                spaceId: issuesById()[id]?.space_id || activeSpaceId(),
                refreshToken: refreshCurrentCredentials,
              }),
              embedded: (file) => patchIssue(id, { inline_attachment_ids: [file.id] }),
              beside: props.attach,
            }}
          />
          {remark.view()}
        </View>
      </If>
    </If>
  );
}
