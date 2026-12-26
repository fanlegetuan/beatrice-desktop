/**
 * [INPUT]:  The work folder's changes, a commit's, the branch's or the latest reply's (`reviewStore`).
 * [OUTPUT]: The "review" tab: what is compared, view options, commit and push, and the files with their patches.
 * [POS]:    `src/features/right-sidebar/review/`. Upstream: `plugins/review/ReviewTabBody.tsx`.
 */
import { Scroll, Text, View, computed, effect, linkedSignal, platform, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../../components/Icon";
import { ErrorNotice } from "../../../components/chat/ErrorNotice";
import { AppPopover, beatriceTooltip, showToast } from "../../../components/ui";
import { tr, trCount, trVars } from "../../../i18n";
import {
  activeSession,
  activeWorkspace,
  connectionMode,
  credentials,
  followWorkFolder,
  refreshCurrentCredentials,
  refreshReviewEvidence,
  reviewEvidence,
  reviewLoading,
  reviewRepoState,
  sessions,
  workFolder,
} from "../../../state/appStore";
import { recordGitWorkspaceVisit } from "../../../state/gitCommitDraftStore";
import { bindWindow } from "../../../state/windowState";
import { diffIgnoreWhitespace, diffViewMode, setDiffViewMode } from "../../../state/gitReviewActions";
import { probeOrRestoreWorktreeAction, removeManagedWorktreeAction } from "../../../state/p2NodeStore";
import {
  branchBases,
  branchUnrelated,
  chooseReviewSource,
  followReviewFolder,
  forgetWorktreePatches,
  patchOf,
  reviewFiles,
  reviewSource,
  reviewWriteBlocks,
} from "../../../state/reviewStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { CenteredState } from "../CenteredState";
import { ChangeCounts, IconButton, Line, MenuRow, SearchBox, ink, menuPopupStyle } from "../PanelKit";
import { BranchSwitcher } from "./BranchSwitcher";
import { ReviewFileList, type FileJumpRequest } from "./ReviewFileList";
import { CommitMenu, FileJump, ListButtons, MoreMenu, SourceMenu, type ListToggles, type MenuAction } from "./ReviewToolbar";
import type { ReviewFileDiff } from "./reviewDiffModel";
import { gitApplyCommand, type ReviewFile } from "./reviewFiles";
import { reviewError } from "./reviewOperations";
import { messageOf } from "../../../utils/errors";

/** Widths at which the top row gives up its texts, then its less used buttons. */
const COMPACT_WIDTH = 560;
const MINIMAL_WIDTH = 420;
const TREE_MIN_WIDTH = 620;
const BASE_LABEL_WIDTH = 520;

const KNOWN_DISABLED = new Set([
  "remote-session",
  "no-session",
  "no-workdir",
  "non-git",
  "git-unavailable",
  "invalid-worktree",
  "unknown",
]);

export function ReviewPanel(): JSX.Element {
  const own = bindWindow();
  const width = signal(0);
  const treeWanted = signal(false);
  const richPreview = signal(true);

  const source = () => reviewSource();
  const files = () => reviewFiles().value;
  const writable = () => source().kind === "unstaged" || source().kind === "staged";
  const blockedText = () =>
    reviewWriteBlocks()
      .map((reason) => tr(`rightSidebar.review.writeDisabledReasons.${reason}`))
      .join("、");
  const additions = () => files().reduce((sum, file) => sum + file.additions, 0);
  const deletions = () => files().reduce((sum, file) => sum + file.deletions, 0);
  // The folder's record is made anew by many things that do not change which folder it is.
  const folderId = computed(() => workFolder()?.id ?? "");
  const folderUri = computed(() => workFolder()?.rootUri ?? "");
  const shownList = computed(() => JSON.stringify([folderUri(), source()]));

  /** Every file is closed at first: opening one may have to read its patch from the server. */
  const allOpen = linkedSignal(() => {
    void shownList();
    return false;
  });
  const exceptions = linkedSignal<ReadonlySet<string>>(() => {
    void shownList();
    return new Set();
  });
  const jump = linkedSignal<FileJumpRequest | null>(() => {
    void shownList();
    return null;
  });

  const isOpen = (key: string) => allOpen() !== exceptions().has(key);
  const minimal = () => width() > 0 && width() < MINIMAL_WIDTH;
  const wide = () => width() === 0 || width() >= COMPACT_WIDTH;
  const treeFits = () => width() >= TREE_MIN_WIDTH;
  const disabled = () => {
    const reason = (reviewEvidence().disabledReason ?? "").trim();
    return !reason ? null : KNOWN_DISABLED.has(reason) ? reason : "default";
  };

  effect(() => {
    const uri = folderUri();
    const id = folderId();
    recordGitWorkspaceVisit(id);
    let alive = true;
    queueMicrotask(
      own(() => {
        if (alive && untracked(folderUri) === uri) followReviewFolder();
      }),
    );
    return () => {
      alive = false;
    };
  });

  let evidenceSeen = false;
  effect(() => {
    void reviewEvidence();
    if (evidenceSeen) {
      queueMicrotask(own(() => forgetWorktreePatches()));
    }
    evidenceSeen = true;
  });

  // Clear review error whenever the shown diff list changes (open/exceptions/jump reset via linkedSignal above).
  effect(() => {
    const key = shownList();
    if (untracked(reviewError) !== null) {
      queueMicrotask(
        own(() => {
          if (untracked(shownList) === key && untracked(reviewError) !== null) reviewError.set(null);
        }),
      );
    }
  });

  function toggle(key: string): void {
    const next = new Set(exceptions());
    if (!next.delete(key)) next.add(key);
    exceptions.set(next);
  }

  function jumpTo(file: ReviewFile): void {
    if (!isOpen(file.key)) toggle(file.key);
    jump.set({ key: file.key, nonce: (jump()?.nonce ?? 0) + 1 });
  }

  const list = (): ListToggles => ({
    canExpand: files().length > 0,
    expanded: allOpen(),
    onToggleExpanded: () => {
      exceptions.set(new Set());
      allOpen.set(!allOpen());
    },
    treeWanted: treeWanted(),
    treeHidden: !treeFits(),
    onToggleTree: () => treeWanted.set(!treeWanted()),
  });

  const loadedDiffs = () => files().map((file) => patchOf(file).value).filter((diff): diff is ReviewFileDiff => diff !== null);
  const applyCommand = () => gitApplyCommand(loadedDiffs(), platform.os === "windows");
  const copyBlocked = () => {
    if (diffIgnoreWhitespace()) return tr("rightSidebar.review.moreMenu.copyGitApplyDisabledWhitespace");
    return applyCommand() ? null : tr("rightSidebar.review.moreMenu.copyGitApplyDisabledEmpty");
  };

  async function copyApply(): Promise<void> {
    const command = applyCommand();
    const copied = command !== null && (await copyTextToClipboard(command)).ok;
    showToast({
      title: tr(`rightSidebar.review.moreMenu.copyGitApply${copied ? "Success" : "Failed"}`),
      tone: copied ? "success" : "error",
    });
  }

  return (
    <View
      style={{ flex: 1, minHeight: 0 }}
      onLayout={({ bounds }) => {
        // A tab that is not shown has no width.
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1) width.set(bounds.size.width);
      }}
    >
      <If
        when={!disabled()}
        else={
          <CenteredState
            testID="right-sidebar-diff-empty"
            icon="triangle-alert"
            label={tr(`rightSidebar.review.disabled.${disabled() ?? "default"}.title`)}
            detail={
              disabled() === "default" && reviewEvidence().disabledMessage
                ? (reviewEvidence().disabledMessage ?? "")
                : tr(`rightSidebar.review.disabled.${disabled() ?? "default"}.desc`)
            }
            actionLabel={tr("rightSidebar.review.refresh")}
            onAction={() => void refreshReviewEvidence()}
          />
        }
      >
        <View
          style={{
            flexShrink: 0,
            borderBottomWidth: 1,
            borderColor: ink.border(),
            paddingVertical: SPACE["2"],
            paddingHorizontal: minimal() ? SPACE["2"] : SPACE["3"],
            gap: SPACE["2"],
          }}
        >
          <View style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: minimal() ? SPACE["1"] : SPACE["1.5"] }}>
            <SourceMenu />
            <ChangeCounts additions={additions()} deletions={deletions()} />
            <If when={wide()}>
              <View style={{ width: 1, height: 16, flexShrink: 0, marginHorizontal: 2, backgroundColor: ink.border() }} />
              <BranchSwitcher />
              <If when={reviewRepoState()?.upstream}>
                {(upstream) => (
                  <View
                    tooltip={beatriceTooltip(
                      trVars("rightSidebar.review.aheadBehindTooltip", {
                        upstream: upstream(),
                        ahead: reviewRepoState()?.ahead ?? 0,
                        behind: reviewRepoState()?.behind ?? 0,
                      }),
                    )}
                    style={{ flexShrink: 0, borderRadius: RADIUS.full, backgroundColor: ink.chip(), paddingHorizontal: 6, paddingVertical: 2 }}
                  >
                    <Text style={{ fontSize: FONT["10"], color: ink.secondary() }}>
                      {`↑${reviewRepoState()?.ahead ?? 0} ↓${reviewRepoState()?.behind ?? 0}`}
                    </Text>
                  </View>
                )}
              </If>
            </If>
            <View style={{ flex: 1 }} />
            <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: minimal() ? 2 : SPACE["1"] }}>
              <MoreMenu
                list={minimal() ? list() : null}
                copyBlocked={copyBlocked()}
                onCopyApply={() => void copyApply()}
                extra={worktreeActions()}
              />
              <FileJump onJump={jumpTo} />
              <If when={!minimal()}>
                <ListButtons list={list()} />
              </If>
              <CommitMenu iconOnly={!wide()} blockedText={blockedText()} additions={additions()} deletions={deletions()} />
            </View>
          </View>
          <If when={Boolean(blockedText())}>
            <Notice testID="rsb-diff-read-only" text={trVars("rightSidebar.review.writeDisabledNotice", { reasons: blockedText() })} />
          </If>
          <If when={reviewError()}>
            {(error) => (
              <ErrorNotice
                testID="rsb-diff-error"
                compactPadding
                message={() => error().split("\n")[0] ?? ""}
                details={() => error().split("\n").slice(1).join("\n").trim() || undefined}
                onDismiss={() => reviewError.set(null)}
              />
            )}
          </If>
        </View>

        <If when={(reviewEvidence().sensitiveFilesOmitted ?? 0) > 0 && writable()}>
          <View testID="rsb-diff-sensitive-omitted" style={{ paddingHorizontal: SPACE["3"], paddingTop: SPACE["2"] }}>
            <Notice text={trVars("rsb.diff.sensitiveOmitted", { count: reviewEvidence().sensitiveFilesOmitted ?? 0 })} />
          </View>
        </If>

        <If when={files().length > 0} else={<NothingToShow />}>
          <ListHeader
            count={files().length}
            width={width()}
            richPreview={richPreview()}
            onRichPreviewChange={(on) => richPreview.set(on)}
          />
          <ReviewFileList
            files={files()}
            isOpen={isOpen}
            onToggle={toggle}
            jump={jump()}
            onJump={jumpTo}
            richPreview={richPreview()}
            width={width()}
            showTree={treeWanted() && treeFits()}
            blockedText={blockedText()}
            writable={writable()}
          />
        </If>
      </If>
    </View>
  );
}

function Notice(props: { testID?: string; text: string }): JSX.Element {
  return (
    <View
      testID={props.testID}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: SPACE["2"],
        paddingHorizontal: SPACE["2.5"],
        paddingVertical: SPACE["2"],
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: ink.border(),
        backgroundColor: ink.warningSoft(),
      }}
    >
      <View style={{ marginTop: 2 }}>
        <Icon name="triangle-alert" size={13} color={ink.warning()} />
      </View>
      <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["11"], lineHeight: 18, color: ink.secondary() }}>{props.text}</Text>
    </View>
  );
}

/** The state of a source without files to list, in the words of that source. */
function NothingToShow(): JSX.Element {
  const kind = () => reviewSource().kind;
  const reading = () => reviewFiles().status === "loading" || (reviewLoading() && !reviewEvidence().isGitRepo);
  const state = (): { icon: IconName; title: string; desc: string; spinning?: boolean; action?: string; onAction?: () => void } => {
    const t = (key: string) => tr(`rightSidebar.review.${key}`);
    if (reading()) {
      const base = kind() === "branch" ? "branch." : "";
      return { icon: "refresh-cw", spinning: true, title: t(`${base}loadingTitle`), desc: t(`${base}loadingDesc`) };
    }
    const failed = reviewFiles();
    const retry = { action: t("refresh"), onAction: () => chooseReviewSource(reviewSource()) };
    if (failed.status === "error") {
      return {
        icon: "triangle-alert",
        title: t(kind() === "branch" ? "branch.errorTitle" : "commitDiffErrorTitle"),
        desc: failed.error,
        ...retry,
      };
    }
    if (kind() === "last-turn") {
      return {
        icon: "file-diff",
        title: t("lastTurnEmpty.title"),
        desc: t("lastTurnEmpty.desc"),
        action: t("lastTurnEmpty.action"),
        onAction: () => chooseReviewSource({ kind: "branch", base: null }),
      };
    }
    if (kind() === "branch") {
      if (branchUnrelated()) return { icon: "triangle-alert", title: t("branch.warningTitle"), desc: t("branch.mergeBaseMissing"), ...retry };
      if (branchBases().value.length === 0) {
        return { icon: "git-branch", title: t("branch.noCandidatesTitle"), desc: t("branch.noCandidatesDesc") };
      }
      return { icon: "file-diff", title: t("branch.emptyTitle"), desc: t("branch.emptyDesc") };
    }
    if (kind() === "commit") return { icon: "file-diff", title: t("commitDiffEmptyTitle"), desc: t("commitDiffEmptyDesc") };
    const evidence = reviewEvidence();
    const filtered = diffIgnoreWhitespace() && (kind() === "staged" ? evidence.stagedFiles : evidence.unstagedFiles).length > 0;
    if (filtered) return { icon: "file-diff", title: t("filterEmptyTitle"), desc: t("filterEmptyDesc") };
    if (kind() === "staged") return { icon: "file-diff", title: t("stagedEmptyTitle"), desc: t("stagedEmptyDesc") };
    return { icon: "file-diff", title: t("emptyTitle"), desc: t("emptyDescGit"), ...refreshAction() };
  };
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <If when={kind() === "branch" && branchBases().value.length > 0}>
        <View style={{ height: 36, flexShrink: 0, flexDirection: "row", alignItems: "center", paddingHorizontal: SPACE["3"], borderBottomWidth: 1, borderColor: ink.border() }}>
          <BaseMenu />
        </View>
      </If>
      <CenteredState
        testID="right-sidebar-diff-empty"
        icon={state().icon}
        spinning={state().spinning}
        label={state().title}
        detail={state().desc}
        actionLabel={state().action}
        onAction={() => state().onAction?.()}
      />
    </View>
  );
}

function refreshAction() {
  return { action: tr("rightSidebar.review.refresh"), onAction: () => void refreshReviewEvidence() };
}

function ListHeader(props: {
  count: number;
  width: number;
  richPreview: boolean;
  onRichPreviewChange: (on: boolean) => void;
}): JSX.Element {
  return (
    <View
      style={{
        height: 36,
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        borderBottomWidth: 1,
        borderColor: ink.border(),
        paddingHorizontal: SPACE["3"],
      }}
    >
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <If when={reviewSource().kind === "branch"}>
          <If when={props.width >= BASE_LABEL_WIDTH}>
            <Text style={{ flexShrink: 0, fontSize: FONT["11"], color: ink.tertiary() }}>{tr("rightSidebar.review.branch.baseLabel")}</Text>
          </If>
          <BaseMenu />
        </If>
        <Text testID="rsb-diff-file-count" style={{ flexShrink: 0, fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: ink.primary() }}>
          {trCount("rightSidebar.review.fileCount", props.count)}
        </Text>
      </View>
      <IconButton
        testID="rsb-diff-refresh-btn"
        icon="refresh-cw"
        label={tr("rightSidebar.review.refreshGitData")}
        spinning={reviewLoading() || reviewFiles().status === "loading"}
        onPress={() => void refreshReviewEvidence()}
      />
      <IconButton
        testID="rsb-diff-rich-toggle"
        icon={props.richPreview ? "image" : "image-off"}
        label={tr(`rightSidebar.review.moreMenu.richPreview${props.richPreview ? "Disable" : "Enable"}`)}
        active={props.richPreview}
        onPress={() => props.onRichPreviewChange(!props.richPreview)}
      />
      <View
        style={{
          height: 24,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          padding: 2,
          borderRadius: RADIUS.full,
          borderWidth: 1,
          borderColor: ink.border(),
          backgroundColor: ink.surface(),
        }}
      >
        <View style={{ marginHorizontal: SPACE["1"] }}>
          <Icon name="sliders-horizontal" size={11} color={ink.tertiary()} />
        </View>
        <ViewModeButton mode="unified" />
        <ViewModeButton mode="split" />
      </View>
    </View>
  );
}

function ViewModeButton(props: { mode: "unified" | "split" }): JSX.Element {
  const active = () => diffViewMode() === props.mode;
  return (
    <Button
      testID={`rsb-diff-layout-${props.mode}`}
      accessibilityState={{ selected: active() }}
      onPress={() => setDiffViewMode(props.mode)}
      style={{
        height: 18,
        justifyContent: "center",
        paddingHorizontal: SPACE["2"],
        borderRadius: RADIUS.full,
        backgroundColor: active() ? ink.elevated() : "transparent",
      }}
    >
      <Text style={{ fontSize: FONT["10"], fontWeight: WEIGHT.medium, color: active() ? ink.primary() : ink.secondary() }}>
        {tr(`rightSidebar.review.viewMode.${props.mode}`)}
      </Text>
    </Button>
  );
}

/** Which branch the current one is compared with. */
function BaseMenu(): JSX.Element {
  const open = signal(false);
  const query = signal("");
  const bases = () => branchBases().value;
  const current = () => {
    const source = reviewSource();
    const wanted = source.kind === "branch" ? source.base : null;
    return bases().find((base) => base.name === wanted)?.name ?? bases()[0]?.name ?? "";
  };
  const shown = () => bases().filter((base) => base.name.toLowerCase().includes(query().trim().toLowerCase()));
  const choose = (name: string) => {
    open.set(false);
    chooseReviewSource({ kind: "branch", base: name });
  };
  return (
    <AppPopover
      testID="rsb-diff-base-popover"
      open={open()}
      onOpenChange={({ open: next }) => {
        query.set("");
        open.set(next);
      }}
      placement="bottom"
      align="start"
      style={{ flexShrink: 1, minWidth: 0 }}
      popupStyle={{ ...menuPopupStyle(320), padding: SPACE["2"] }}
      trigger={
        <Button
          testID="rsb-diff-base-btn"
          tooltip={beatriceTooltip(trVars("rightSidebar.review.branch.baseTooltip", { base: current() }))}
          hoverStyle={{ backgroundColor: ink.hover() }}
          style={{
            height: 24,
            maxWidth: 136,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1"],
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: ink.border(),
            backgroundColor: ink.elevated(),
          }}
        >
          <Line text={current() || tr("rightSidebar.review.branch.basePlaceholder")} />
          <Icon name="chevron-down" size={13} color={ink.tertiary()} />
        </Button>
      }
    >
      <View style={{ gap: SPACE["1"] }}>
        <SearchBox
          testID="rsb-diff-base-search"
          autoFocus
          value={query()}
          placeholder={tr("rightSidebar.review.switcher.searchPlaceholder")}
          onChange={(value) => query.set(value)}
          onSubmit={() => {
            const [first] = shown();
            if (first) choose(first.name);
          }}
        />
        <Scroll style={{ maxHeight: 320 }}>
          <Each of={shown()} key={(base) => base.name}>
            {(base) => (
              <MenuRow
                testID={`rsb-diff-base-${base().name}`}
                label={base().name}
                checked={base().name === current()}
                onPress={() => choose(base().name)}
              />
            )}
          </Each>
          <If when={shown().length === 0}>
            <Text style={{ padding: SPACE["2"], fontSize: FONT["11"], color: ink.tertiary() }}>
              {tr("rightSidebar.review.switcher.empty")}
            </Text>
          </If>
        </Scroll>
      </View>
    </AppPopover>
  );
}

/** A task with a worktree of its own can have it looked up, brought back or removed. Not in upstream's panel. */
function worktreeActions(): MenuAction[] {
  const session = activeSession();
  const branch = session?.worktreeBranch;
  if (!session || !branch) return [];
  const name = branch.replace(/^beatrice\//, "");
  const run = (work: () => Promise<{ title: string; tone: "info" | "success" }>) => () => {
    work().then(showToast, (err) => showToast({ title: messageOf(err), tone: "error" }));
  };
  const root = activeWorkspace()?.rootUri ?? "";
  const probe = (restore: boolean) =>
    probeOrRestoreWorktreeAction(connectionMode(), credentials(), root, name, restore, refreshCurrentCredentials);
  return [
    {
      testID: "rsb-wt-probe-btn",
      icon: "search",
      label: `${tr("rsb.diff.wtLabel")}: ${tr("rsb.diff.wtProbe")}`,
      onPress: run(async () => ({ title: `${tr("rsb.diff.wtLabel")}: ${(await probe(false)).state}`, tone: "info" })),
    },
    {
      testID: "rsb-wt-restore-btn",
      icon: "rotate-ccw",
      label: `${tr("rsb.diff.wtLabel")}: ${tr("rsb.diff.wtRestore")}`,
      onPress: run(async () => ({ title: `${tr("rsb.diff.wtRestore")}: ${(await probe(true)).state}`, tone: "success" })),
    },
    {
      testID: "rsb-wt-remove-btn",
      icon: "trash-2",
      label: `${tr("rsb.diff.wtLabel")}: ${tr("rsb.diff.wtRemove")}`,
      onPress: run(async () => {
        const before = workFolder()?.rootUri;
        const removed = await removeManagedWorktreeAction(connectionMode(), credentials(), root, name, refreshCurrentCredentials);
        if (removed) {
          sessions.set(
            sessions().map((s) => (s.id === session.id ? { ...s, worktreeBranch: undefined, worktreePath: undefined } : s)),
          );
          followWorkFolder(before);
        }
        return { title: tr(removed ? "rsb.diff.wtRemoved" : "rsb.diff.wtRemoveSkipped"), tone: "info" };
      }),
    },
  ];
}
