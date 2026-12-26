/**
 * [INPUT]:  What is under review, how it is shown, and the commit draft.
 * [OUTPUT]: The menus of the review panel's top row: source, view options, jump to a file, commit and push.
 * [POS]:    `src/features/right-sidebar/review/`. Upstream: `ReviewTabBody.tsx` (`SourceDropdown`, `ReviewMoreMenu`,
 *           `FileJumpPopover`, `CommitOrPushDropdown`).
 */
import { Scroll, Text, View, computed, effect, platform, signal, untracked, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { formatRelativeTime } from "../../../components/chat/messageActionBarModel";
import { Icon } from "../../../components/Icon";
import { AppPopover, beatriceTooltip } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import { reviewEvidence, reviewRepoState, workFolder } from "../../../state/appStore";
import { diffIgnoreWhitespace, diffWordDiff, diffWordWrap } from "../../../state/gitReviewActions";
import { getGitCommitDraft, setGitCommitIncludeUnstaged, setGitCommitMessageDraft } from "../../../state/gitCommitDraftStore";
import {
  branchCommits,
  chooseReviewSource,
  loadBranchCommits,
  reviewFiles,
  reviewSource,
  type ReviewSource,
} from "../../../state/reviewStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { COMMIT_LIST_LIMIT } from "../../../transport/nodeM3/gitReviewApi";
import {
  ChangeCounts,
  CountChip,
  IconButton,
  Line,
  MenuDivider,
  MenuRow,
  SearchBox,
  Spinner,
  ink,
  menuPopupStyle,
  translate,
} from "../PanelKit";
import { branchLabel } from "./BranchSwitcher";
import { filterFiles, type ReviewFile } from "./reviewFiles";
import { commitOrPush, isReviewBusy, reviewOwner, reviewPending, reviewSuggesting, suggestMessage } from "./reviewOperations";

const SOURCE_KEYS: Record<ReviewSource["kind"], string> = {
  unstaged: "rightSidebar.review.source.unstaged",
  staged: "rightSidebar.review.source.staged",
  commit: "rightSidebar.review.source.commit",
  branch: "rightSidebar.review.source.branch",
  "last-turn": "rightSidebar.review.source.lastTurn",
};

const JUMP_LIMIT = 50;

function sourceCount(kind: ReviewSource["kind"]): number | undefined {
  const evidence = reviewEvidence();
  if (kind === "unstaged") return evidence.unstagedCount ?? evidence.unstagedFiles.length;
  if (kind === "staged") return evidence.stagedCount ?? evidence.stagedFiles.length;
  return undefined;
}

export function SourceMenu(): JSX.Element {
  const open = signal(false);
  const picksCommit = signal(false);
  const kind = () => reviewSource().kind;

  function setOpen(next: boolean): void {
    open.set(next);
    picksCommit.set(false);
  }

  function choose(source: ReviewSource): void {
    setOpen(false);
    chooseReviewSource(source);
  }

  const sourceRow = (source: ReviewSource) => (
    <MenuRow
      testID={`rsb-diff-source-${source.kind}`}
      label={tr(SOURCE_KEYS[source.kind])}
      count={sourceCount(source.kind)}
      checked={kind() === source.kind}
      onPress={() => choose(source)}
    />
  );

  return (
    <AppPopover
      testID="rsb-diff-source-popover"
      open={open()}
      onOpenChange={({ open: next }) => setOpen(next)}
      placement="bottom"
      align="start"
      offset={4}
      popupStyle={menuPopupStyle(picksCommit() ? 320 : 192)}
      trigger={
        <Button
          testID="rsb-diff-source-btn"
          accessibilityLabel={tr("rightSidebar.review.sourceDropdownAria")}
          tooltip={beatriceTooltip(tr("rightSidebar.review.sourceDropdownAria"))}
          hoverStyle={{ backgroundColor: ink.hover() }}
          style={{
            height: 28,
            flexShrink: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1.5"],
            paddingHorizontal: SPACE["1.5"],
            borderRadius: RADIUS.full,
          }}
        >
          <Text testID="rsb-diff-source-label" style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: ink.primary() }}>
            {tr(SOURCE_KEYS[kind()])}
          </Text>
          <If when={Boolean(sourceCount(kind()))}>
            <CountChip count={sourceCount(kind()) ?? 0} />
          </If>
          <Icon name="chevron-down" size={13} color={ink.tertiary()} />
        </Button>
      }
    >
      <If
        when={picksCommit()}
        else={
          <View>
            {sourceRow({ kind: "unstaged" })}
            {sourceRow({ kind: "staged" })}
            <MenuRow
              testID="rsb-diff-source-commit"
              label={tr(SOURCE_KEYS.commit)}
              checked={kind() === "commit"}
              opens
              onPress={() => {
                picksCommit.set(true);
                void loadBranchCommits();
              }}
            />
            {sourceRow({ kind: "branch", base: null })}
            {sourceRow({ kind: "last-turn" })}
          </View>
        }
      >
        <CommitChoice onBack={() => picksCommit.set(false)} onChoose={(oid) => choose({ kind: "commit", oid })} />
      </If>
    </AppPopover>
  );
}

function CommitChoice(props: { onBack: () => void; onChoose: (oid: string) => void }): JSX.Element {
  const list = () => branchCommits();
  const now = Date.now();
  const chosenOid = () => {
    const source = reviewSource();
    return source.kind === "commit" ? source.oid : "";
  };
  return (
    <View>
      <MenuRow
        testID="rsb-diff-commits-back"
        icon="chevron-left"
        label={tr("rightSidebar.review.source.commit")}
        onPress={props.onBack}
      />
      <MenuDivider />
      <Scroll style={{ maxHeight: 320 }}>
        <Each of={list().value.commits} key={(commit) => commit.oid}>
          {(commit) => (
            <MenuRow
              testID={`rsb-diff-commit-${commit().oid.slice(0, 7)}`}
              label={commit().title || tr("rightSidebar.review.untitledCommit")}
              trailing={formatRelativeTime(commit().at, now, translate)}
              checked={commit().oid === chosenOid()}
              onPress={() => props.onChoose(commit().oid)}
            />
          )}
        </Each>
        <If when={list().value.commits.length === 0}>
          <If
            when={list().status === "error"}
            else={
              <MenuRow
                disabled
                spinning={list().status === "loading"}
                label={tr(`rightSidebar.review.commitMenu.${list().status === "loading" ? "loading" : "empty"}`)}
              />
            }
          >
            <MenuRow disabled icon="triangle-alert" label={tr("rightSidebar.review.commitMenu.error")} />
            <MenuRow icon="refresh-cw" label={tr("rightSidebar.review.commitMenu.retry")} onPress={() => void loadBranchCommits()} />
          </If>
        </If>
        <If when={list().value.more}>
          <MenuRow disabled label={trVars("rightSidebar.review.commitMenu.truncated", { count: COMMIT_LIST_LIMIT })} />
        </If>
      </Scroll>
    </View>
  );
}

export interface ListToggles {
  canExpand: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  treeWanted: boolean;
  /** Wanted, but there is no room beside the list. */
  treeHidden: boolean;
  onToggleTree: () => void;
}

function expandLabel(list: ListToggles): string {
  return tr(`rightSidebar.review.diffExpansion.${!list.canExpand ? "disabled" : list.expanded ? "collapse" : "expand"}`);
}

function treeLabel(list: ListToggles): string {
  return tr(`rightSidebar.review.fileTree.${list.treeWanted && list.treeHidden ? "temporarilyHidden" : list.treeWanted ? "hide" : "show"}`);
}

export function ListButtons(props: { list: ListToggles }): JSX.Element {
  return (
    <>
      <IconButton
        testID="rsb-diff-expand-all"
        icon={props.list.expanded ? "fold-vertical" : "unfold-vertical"}
        label={expandLabel(props.list)}
        disabled={!props.list.canExpand}
        onPress={props.list.onToggleExpanded}
      />
      <IconButton
        testID="rsb-diff-files-trigger"
        icon={props.list.treeWanted ? "folder-open" : "folder"}
        label={treeLabel(props.list)}
        active={props.list.treeWanted}
        onPress={props.list.onToggleTree}
      />
    </>
  );
}

export interface MenuAction {
  testID: string;
  icon: "search" | "rotate-ccw" | "trash-2";
  label: string;
  onPress: () => void;
}

export function MoreMenu(props: {
  /** The list's buttons, where the row has no room for them. */
  list: ListToggles | null;
  copyBlocked: string | null;
  onCopyApply: () => void;
  extra: readonly MenuAction[];
}): JSX.Element {
  const open = signal(false);
  const pick = (action: () => void) => () => {
    open.set(false);
    action();
  };
  return (
    <AppPopover
      testID="rsb-diff-more-popover"
      open={open()}
      onOpenChange={({ open: next }) => open.set(next)}
      placement="bottom"
      align="end"
      popupStyle={menuPopupStyle(224)}
      trigger={
        <IconButton testID="rsb-diff-more-btn" icon="more-horizontal" label={tr("rightSidebar.review.moreMenu.aria")} active={open()} />
      }
    >
      <If when={props.list}>
        {(list) => (
          <View>
            <MenuRow
              testID="rsb-diff-more-expand"
              icon={list().expanded ? "fold-vertical" : "unfold-vertical"}
              label={expandLabel(list())}
              disabled={!list().canExpand}
              onPress={pick(list().onToggleExpanded)}
            />
            <MenuRow
              testID="rsb-diff-more-tree"
              icon={list().treeWanted ? "folder-open" : "folder"}
              label={treeLabel(list())}
              onPress={pick(list().onToggleTree)}
            />
            <MenuDivider />
          </View>
        )}
      </If>
      <MenuRow
        testID="rsb-diff-wrap-btn"
        icon={diffWordWrap() ? "wrap-text" : "arrow-right"}
        label={tr(`rightSidebar.review.moreMenu.wordWrap${diffWordWrap() ? "Disable" : "Enable"}`)}
        onPress={pick(() => diffWordWrap.set(!diffWordWrap()))}
      />
      <MenuRow
        testID="rsb-diff-worddiff-btn"
        icon={diffWordDiff() ? "diff" : "square-split-horizontal"}
        label={tr(`rightSidebar.review.moreMenu.wordDiff${diffWordDiff() ? "Disable" : "Enable"}`)}
        onPress={pick(() => diffWordDiff.set(!diffWordDiff()))}
      />
      <MenuRow
        testID="rsb-diff-whitespace-btn"
        icon={diffIgnoreWhitespace() ? "eye-off" : "eye"}
        label={tr(`rightSidebar.review.moreMenu.${diffIgnoreWhitespace() ? "showWhitespace" : "hideWhitespace"}`)}
        onPress={pick(() => diffIgnoreWhitespace.set(!diffIgnoreWhitespace()))}
      />
      <MenuDivider />
      <MenuRow
        testID="rsb-diff-copy-apply"
        icon="clipboard"
        label={tr("rightSidebar.review.moreMenu.copyGitApply")}
        disabled={props.copyBlocked !== null}
        disabledReason={props.copyBlocked ?? undefined}
        onPress={pick(props.onCopyApply)}
      />
      <If when={props.extra.length > 0}>
        <MenuDivider />
        <Each of={props.extra} key={(action) => action.testID}>
          {(action) => (
            <MenuRow testID={action().testID} icon={action().icon} label={action().label} onPress={pick(action().onPress)} />
          )}
        </Each>
      </If>
    </AppPopover>
  );
}

export function FileJump(props: { onJump: (file: ReviewFile) => void }): JSX.Element {
  const open = signal(false);
  const query = signal("");
  const files = () => reviewFiles().value;
  const hits = () => filterFiles(files(), query());
  const jump = (file: ReviewFile | undefined) => {
    if (!file) return;
    open.set(false);
    props.onJump(file);
  };
  return (
    <AppPopover
      testID="rsb-diff-jump-popover"
      open={open()}
      onOpenChange={({ open: next }) => {
        query.set("");
        open.set(next && files().length > 0);
      }}
      placement="bottom"
      align="end"
      popupStyle={{ ...menuPopupStyle(280), padding: SPACE["2"] }}
      trigger={
        <IconButton
          testID="rsb-diff-jump-btn"
          icon="file-search"
          label={tr(`rightSidebar.review.fileJump.${files().length > 0 ? "tooltip" : "disabled"}`)}
          active={open()}
          disabled={files().length === 0}
        />
      }
    >
      <View style={{ gap: SPACE["2"] }}>
        <SearchBox
          testID="rsb-diff-jump-input"
          autoFocus
          value={query()}
          placeholder={tr("rightSidebar.review.fileJump.placeholder")}
          onChange={(value) => query.set(value)}
          onSubmit={() => jump(hits()[0])}
        />
        <Scroll style={{ maxHeight: 280 }}>
          <Each of={hits().slice(0, JUMP_LIMIT)} key={(file) => file.key}>
            {(file) => (
              <Button
                testID={`rsb-diff-jump-${file().path}`}
                onPress={() => jump(file())}
                hoverStyle={{ backgroundColor: themeColor("cmd-palette-item-hover", activeTheme().tokens.surfaceHover) }}
                style={{ width: "100%", minHeight: 36, justifyContent: "center", paddingHorizontal: SPACE["2"], borderRadius: RADIUS.lg }}
              >
                <Line text={file().path.split("/").at(-1) ?? ""} weight={WEIGHT.medium} />
                <If when={file().path.includes("/")}>
                  <Line text={file().path.split("/").slice(0, -1).join("/")} size={FONT["10"]} color={ink.tertiary()} />
                </If>
              </Button>
            )}
          </Each>
          <If when={hits().length === 0}>
            <Text style={{ padding: SPACE["2"], fontSize: FONT["11"], color: ink.tertiary() }}>
              {tr("rightSidebar.review.fileJump.empty")}
            </Text>
          </If>
          <If when={hits().length > JUMP_LIMIT}>
            <Text style={{ padding: SPACE["1.5"], fontSize: FONT["10"], color: ink.tertiary() }}>
              {trCount("rightSidebar.review.fileJump.more", hits().length - JUMP_LIMIT)}
            </Text>
          </If>
        </Scroll>
      </View>
    </AppPopover>
  );
}

export function CommitMenu(props: { iconOnly: boolean; blockedText: string; additions: number; deletions: number }): JSX.Element {
  const open = signal(false);
  const folderId = computed(() => workFolder()?.id ?? "");
  const draft = () => getGitCommitDraft(reviewOwner(), folderId());
  const staged = () => sourceCount("staged") ?? 0;
  const unstaged = () => sourceCount("unstaged") ?? 0;
  const pending = () => reviewPending();
  const committing = () => pending() === "commit" || pending() === "commit-push" || pending() === "push";
  const nothingToDescribe = () => staged() + (draft().includeUnstaged ? unstaged() : 0) === 0;

  const commitBlocked = (): string => {
    if (!draft().message.trim()) return tr("rightSidebar.review.commit.disabledNoMessage");
    if (props.blockedText) return trVars("rightSidebar.review.topAction.disabledWriteGateWithReasons", { reasons: props.blockedText });
    if (nothingToDescribe()) {
      return tr(`rightSidebar.review.commit.${draft().includeUnstaged ? "disabledNoChanges" : "disabledNoStaged"}`);
    }
    return "";
  };
  const pushBlocked = (): string => {
    const repo = reviewRepoState();
    if (!reviewEvidence().branch || repo?.detached) return tr("rightSidebar.review.push.disabledNoBranch");
    if (props.blockedText) return trVars("rightSidebar.review.push.disabledWriteGateWithReasons", { reasons: props.blockedText });
    if (!repo?.upstream || repo.ahead > 0) return "";
    return repo.behind > 0
      ? trVars("rightSidebar.review.push.disabledBehindOnly", { count: repo.behind })
      : tr("rightSidebar.review.push.synced");
  };

  // The message on the screen would become another folder's.
  effect(() => {
    void folderId();
    untracked(() => open.set(false));
  });

  async function run(kind: "commit" | "commit-push" | "push"): Promise<void> {
    if (isReviewBusy() || (kind === "push" ? pushBlocked() : commitBlocked())) return;
    const startedFolderId = folderId();
    if (kind === "push") open.set(false);
    const result = await commitOrPush(kind);
    if (result.done && folderId() === startedFolderId) open.set(false);
  }

  return (
    <AppPopover
      testID="rsb-diff-commit-popover"
      open={open()}
      onOpenChange={({ open: next }) => open.set(next)}
      placement="bottom"
      align="end"
      popupStyle={{ ...menuPopupStyle(352), maxWidth: "94%", padding: SPACE["2"] }}
      trigger={
        <Button
          testID="rsb-diff-commit-trigger"
          accessibilityLabel={tr("rightSidebar.review.topAction.label")}
          tooltip={beatriceTooltip(
            props.blockedText
              ? trVars("rightSidebar.review.topAction.disabledWriteGateWithReasons", { reasons: props.blockedText })
              : tr("rightSidebar.review.topAction.label"),
          )}
          hoverStyle={{ backgroundColor: ink.hover() }}
          style={{
            height: 24,
            flexShrink: 0,
            minWidth: 24,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: SPACE["1"],
            paddingHorizontal: props.iconOnly ? 0 : SPACE["2.5"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: ink.border(),
            backgroundColor: ink.elevated(),
          }}
        >
          <Spinner icon={committing() ? "loader-circle" : "check"} size={12} spinning={committing()} color={ink.primary()} />
          <If when={!props.iconOnly}>
            <Text style={{ fontSize: FONT["10"], fontWeight: WEIGHT.medium, color: ink.primary() }}>
              {tr("rightSidebar.review.topAction.label")}
            </Text>
          </If>
        </Button>
      }
    >
      <View testID="rsb-diff-commit-box" style={{ gap: SPACE["1"] }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
            paddingHorizontal: SPACE["2.5"],
            paddingVertical: SPACE["2"],
            borderRadius: RADIUS.lg,
            backgroundColor: ink.chip(),
          }}
        >
          <Icon name="git-branch" size={13} color={ink.tertiary()} />
          <Line grow text={branchLabel()} weight={WEIGHT.medium} />
          <ChangeCounts additions={props.additions} deletions={props.deletions} />
        </View>
        <View
          style={{
            marginTop: SPACE["1"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: ink.border(),
            backgroundColor: ink.elevated(),
            position: "relative",
          }}
        >
          <Input
            autoCorrect={false}
            testID="rsb-diff-commit-msg"
            multiline
            autoFocus
            submitBehavior="newline"
            value={draft().message}
            placeholder={tr("rightSidebar.review.commit.placeholder")}
            onChange={({ value }) => setGitCommitMessageDraft(reviewOwner(), folderId(), value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.modifiers.control || event.modifiers.platform)) void run("commit");
            }}
            style={{
              height: 92,
              paddingVertical: SPACE["2"],
              paddingLeft: SPACE["2.5"],
              paddingRight: 36,
              borderWidth: 0,
              backgroundColor: "transparent",
              fontSize: FONT.xs,
              lineHeight: 18,
              color: ink.primary(),
              placeholderColor: ink.placeholder(),
            }}
          />
          <View style={{ position: "absolute", right: SPACE["2"], bottom: SPACE["2"] }}>
            <IconButton
              testID="rsb-diff-commit-suggest"
              icon="sparkles"
              iconSize={12}
              radius={RADIUS.md}
              label={tr("rightSidebar.review.commit.suggest")}
              spinning={reviewSuggesting()}
              disabled={reviewSuggesting() || nothingToDescribe()}
              disabledReason={
                nothingToDescribe()
                  ? tr(`rightSidebar.review.commit.${draft().includeUnstaged ? "disabledNoChanges" : "disabledNoStaged"}`)
                  : undefined
              }
              onPress={() => void suggestMessage()}
            />
          </View>
        </View>
        <MenuRow
          testID="rsb-diff-include-unstaged"
          icon={draft().includeUnstaged ? "check-square" : "square"}
          label={tr("rightSidebar.review.commit.includeUnstaged")}
          onPress={() => setGitCommitIncludeUnstaged(reviewOwner(), folderId(), !draft().includeUnstaged)}
        />
        <MenuDivider />
        <MenuRow
          testID="rsb-diff-commit-btn"
          icon="check"
          spinning={pending() === "commit"}
          label={tr("rightSidebar.review.commit.submit")}
          trailing={platform.os === "macos" ? "⌘↩" : "Ctrl↩"}
          disabled={Boolean(commitBlocked()) || isReviewBusy()}
          disabledReason={commitBlocked()}
          onPress={() => void run("commit")}
        />
        <MenuRow
          testID="rsb-diff-commit-push-btn"
          icon="upload"
          spinning={pending() === "commit-push"}
          label={tr("rightSidebar.review.commit.submitAndPush")}
          disabled={Boolean(commitBlocked()) || isReviewBusy()}
          disabledReason={commitBlocked()}
          onPress={() => void run("commit-push")}
        />
        <MenuRow
          testID="rsb-diff-push-btn"
          icon="upload"
          spinning={pending() === "push"}
          label={tr("rightSidebar.review.push.submit")}
          trailing={reviewRepoState()?.ahead ? `↑${reviewRepoState()!.ahead}` : undefined}
          disabled={Boolean(pushBlocked()) || isReviewBusy()}
          disabledReason={pushBlocked()}
          onPress={() => void run("push")}
        />
      </View>
    </AppPopover>
  );
}
