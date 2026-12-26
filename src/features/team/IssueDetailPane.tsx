/**
 * [INPUT]:  The issue that is open, in the main window or one of its own.
 * [OUTPUT]: The page of an issue: its title bar; in the middle the description, sub-issues, what was done and said, and at the bottom the box to
 *           write in; at the right its properties, or the private chat with a digital employee. Whoever comes for a comment is taken there.
 * [POS]:    `src/features/team/`. Upstream: `pages/IssueDetailPage.tsx`, `components/TeamPage.tsx`.
 */
import { Clipboard, batch, cleanup, computed, effect, keymap, linkedSignal, platform, Scroll, signal, Text, untracked, View, type JSX, type ScrollRef, type Signal, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeIssue,
  activeIssueId,
  archiveTeamInbox,
  connectionMode,
  credentials,
  issuesById,
  loadingIssueIds,
  refreshCurrentCredentials,
  teamInbox,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import {
  teamDetailAsideOpen,
  isIssueDockIn,
  teamIssueFindNonce,
  teamIssueSnoozeMenuNonce,
} from "../../state/teamChatWindowStore";
import {
  activePrDiffPreview,
  activeRunTranscript,
  issueSnoozeByIssue,
  clearPendingIssueLanding,
  pendingIssueLanding,
  snoozeIssueInboxAction,
  snoozedInboxItems,
} from "../../state/teamP2Store";
import { spaceIssues } from "../../state/teamStore";
import { showThread } from "../../state/threadFoldStore";
import { HostWindow, isFrontWindow, shownHere } from "../../state/frontWindow";
import { themeShadow } from "../../theme/elevation";
import { CHROME, FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { TeamInboxEntry } from "../../transport/types";
import {
  IssueCommentComposer,
  IssueCommentsThread,
  type Anchors,
} from "./IssueCommentsSection";
import type { CommentAnnotation } from "./commentAnnotations";
import {
  IssueDetailHeaderAndEditor,
  IssueDetailTopBar,
} from "./IssueDetailHeaderAndEditor";
import { IssueMoreMenu, IssueSnoozeMenu } from "./IssueFloatingMenus";
import { IssueSidebarSections } from "./IssueSidebarSections";
import { IssueThreadMinimap } from "./IssueThreadMinimap";
import { RunTranscriptDialog } from "./RunTranscriptDialog";
import { TeamDockedChatPanel } from "./TeamChatWindowPanels";
import { TeamDialogShell } from "./TeamDialogShell";
import { isIssueClosed } from "./issueStages";
import { IssueFindBar } from "./IssueHeaderOverlays";
import { ASIDE_WIDTH, asideWidthIn, findMatchesInIssue, issueAsideWidth, setIssueAsideWidth, teamComposerPrefs } from "./issueDetailModel";

/** Upstream `TeamPage.tsx`: narrower pages have the properties over them. */
const ASIDE_MIN_PAGE = 760;
/** Upstream `issueChatLayout`: with less than both of these the chat does not fit beside. */
const DETAIL_MIN = 480;
const DOCK_WIDTH = 420;
/** Upstream `HEADER_TIGHT_WIDTH`. */
const HEADER_TIGHT = 720;
const HIGHLIGHT_MS = 2_500;
const GO_TRIES = 30;

export function IssueDetailPane(props: {
  onInboxArchive?: (issueId: string) => void;
  canUnsubscribeArchive?: (issueId: string) => boolean;
  onInboxUnsubscribeArchive?: (issueId: string) => void;
  onInboxSnooze?: (issueId: string, until: string | null) => Promise<void>;
  inboxEntryForIssue?: (issueId: string) => TeamInboxEntry | undefined;
  isArchivedInbox?: () => boolean;
  /** The inbox lists what it was opened from beside it. */
  besideList?: boolean;
  /** Previewed beside the list: what stands at both ends of its bar. */
  peek?: { leading: () => JSX.Element; trailing: () => JSX.Element };
  /** In a window of its own; else the issue the main window is at. */
  issueId?: () => string;
} = {}) {
  const ownWindow = HostWindow();
  const inFront = isFrontWindow();
  const shownIssue = () => (props.issueId ? (issuesById()[props.issueId()] ?? null) : activeIssue());
  const shownIssueId = computed(() => shownIssue()?.id ?? "");
  const loading = () => loadingIssueIds().has(props.issueId ? props.issueId() : activeIssueId());
  const docked = () => !props.peek && isIssueDockIn(ownWindow);
  const prDiff = shownHere(activePrDiffPreview);
  const tokens = () => activeTheme().tokens;
  const asideOpen = teamDetailAsideOpen;
  let lastFindNonce = untracked(teamIssueFindNonce);
  let lastFindIssueId = untracked(shownIssueId);
  const findOpen: Signal<boolean> = linkedSignal<boolean>(() => {
    const id = shownIssueId();
    const n = teamIssueFindNonce();
    if (id !== lastFindIssueId) {
      lastFindIssueId = id;
      lastFindNonce = n;
      return false;
    }
    if (n !== lastFindNonce) {
      lastFindNonce = n;
      return Boolean(untracked(shownIssue)) && untracked(inFront) ? true : untracked(findOpen);
    }
    return false;
  });
  const findQuery = linkedSignal(() => {
    void shownIssueId();
    return "";
  });
  const findAt = linkedSignal(() => {
    void shownIssueId();
    return 0;
  });
  let lastMoreSnoozeNonce = untracked(teamIssueSnoozeMenuNonce);
  let lastMoreIssueId = untracked(shownIssueId);
  const moreMenuOpen: Signal<boolean> = linkedSignal<boolean>(() => {
    const id = shownIssueId();
    const n = teamIssueSnoozeMenuNonce();
    if (id !== lastMoreIssueId) {
      lastMoreIssueId = id;
      lastMoreSnoozeNonce = n;
      return false;
    }
    if (n !== lastMoreSnoozeNonce) {
      lastMoreSnoozeNonce = n;
      return Boolean(untracked(shownIssue)) && untracked(inFront) ? false : untracked(moreMenuOpen);
    }
    return false;
  });
  let lastSnoozeNonce = untracked(teamIssueSnoozeMenuNonce);
  let lastSnoozeIssueId = untracked(shownIssueId);
  const snoozeMenuOpen: Signal<boolean> = linkedSignal<boolean>(() => {
    const id = shownIssueId();
    const n = teamIssueSnoozeMenuNonce();
    if (id !== lastSnoozeIssueId) {
      lastSnoozeIssueId = id;
      lastSnoozeNonce = n;
      return false;
    }
    if (n !== lastSnoozeNonce) {
      lastSnoozeNonce = n;
      return Boolean(untracked(shownIssue)) && untracked(inFront) ? !untracked(snoozeMenuOpen) : untracked(snoozeMenuOpen);
    }
    return false;
  });
  const renameTriggerNonce = signal(0);
  /** A remark on the description has joined the new comment. */
  const written = signal(0);
  const mainScrollRef = signal<ScrollRef | null>(null);
  const detailWidth = signal(0);
  const scrollY = linkedSignal(() => {
    void shownIssueId();
    return 0;
  });
  const contentHeight = linkedSignal(() => {
    void shownIssueId();
    return 0;
  });
  const viewportHeight = signal(0);
  const highlighted = linkedSignal<string | null>(() => {
    void shownIssueId();
    return null;
  });
  /** The properties lie over the page where there is no room beside it. */
  const asideOver = linkedSignal(() => {
    void shownIssueId();
    return false;
  });
  const nodes = new Map<string, ViewRef>();
  const anchors: Anchors = (id) => (node) => void nodes.set(id, node);

  let mounted = true;
  let highlightTimer: ReturnType<typeof setTimeout> | null = null;
  let goToTimer: ReturnType<typeof setTimeout> | null = null;
  let goToSeq = 0;

  cleanup(() => {
    mounted = false;
    goToSeq += 1;
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    if (goToTimer !== null) {
      clearTimeout(goToTimer);
      goToTimer = null;
    }
    nodes.clear();
  });

  let prevIssueId = "";
  effect(() => {
    const id = shownIssueId();
    if (id === prevIssueId) return;
    const hadPrev = prevIssueId !== "";
    prevIssueId = id;
    if (!hadPrev) return;
    // Preserve persistent mounted `"sub-issues"` anchor across Issue A -> B switches while clearing per-issue comment/run nodes.
    const subIssuesAnchor = nodes.get("sub-issues");
    nodes.clear();
    if (id && subIssuesAnchor) nodes.set("sub-issues", subIssuesAnchor);
    goToSeq += 1;
    if (highlightTimer !== null) {
      clearTimeout(highlightTimer);
      highlightTimer = null;
    }
    if (goToTimer !== null) {
      clearTimeout(goToTimer);
      goToTimer = null;
    }
    queueMicrotask(() => {
      if (!mounted) return;
      batch(() => {
        if (untracked(activePrDiffPreview) !== null) activePrDiffPreview.set(null);
        if (untracked(activeRunTranscript) !== null) activeRunTranscript.set(null);
      });
    });
  });

  // Someone came for a certain comment or run, also of the issue that is open already.
  effect(() => {
    const landing = pendingIssueLanding();
    const issue = shownIssue();
    if (!landing || !issue || landing.issueId !== issue.id) return;
    const issueId = issue.id;
    let alive = true;
    queueMicrotask(() => {
      if (!alive || !mounted) return;
      untracked(() => {
        const curLanding = pendingIssueLanding();
        if (!curLanding || curLanding.issueId !== issueId || shownIssue()?.id !== issueId) return;
        clearPendingIssueLanding(issueId);
        if (curLanding.kind === "comment") locate(curLanding.id);
        else void goTo(`run:${curLanding.id}`, issueId);
      });
    });
    return () => {
      alive = false;
    };
  });

  /** Goes to a comment and marks it for a moment. */
  function locate(id: string): void {
    const issue = shownIssue();
    if (!issue) return;
    const comment = issue.comments.find((entry) => entry.id === id);
    showThread(issue.id, comment?.thread_root_id || comment?.parent_id || id);
    highlighted.set(id);
    if (highlightTimer !== null) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      highlightTimer = null;
      if (mounted && highlighted() === id) highlighted.set(null);
    }, HIGHLIGHT_MS);
    asideOver.set(false);
    void goTo(id, issue.id);
  }

  /** Jumps to an annotation's quoted source (overview for description, or comment card). */
  function revealAnnotation(annotation: CommentAnnotation): void {
    const issue = shownIssue();
    if (!issue) return;
    if (annotation.sourceId === `description:${issue.id}`) {
      void goTo("overview", issue.id);
      return;
    }
    if (issue.comments.some((c) => c.id === annotation.sourceId && !c.deleted_at)) {
      locate(annotation.sourceId);
    }
  }

  /** Goes to a part of the page, which may only be on its way; `false` if it does not come. */
  async function goTo(id: string, issueId: string): Promise<boolean> {
    if (!mounted) return false;
    if (id === "overview") {
      mainScrollRef()?.scrollTo({ y: 0, animated: true });
      return true;
    }
    const seq = ++goToSeq;
    for (let attempt = 0; attempt < GO_TRIES; attempt += 1) {
      if (!mounted || seq !== goToSeq || shownIssue()?.id !== issueId) return false;
      const [place, around] = await Promise.all([nodes.get(id)?.measure(), mainScrollRef()?.measure()]);
      if (!mounted || seq !== goToSeq || shownIssue()?.id !== issueId) return false;
      if (place && around) {
        mainScrollRef()?.scrollTo({ y: Math.max(0, scrollY() + place.pagePosition.y - around.pagePosition.y - SPACE["4"]), animated: true });
        return true;
      }
      await new Promise<void>((resolve) => {
        if (goToTimer !== null) clearTimeout(goToTimer);
        goToTimer = setTimeout(() => {
          goToTimer = null;
          resolve();
        }, 100);
      });
    }
    return false;
  }

  /** Else the chat lies over the page. */
  const dockBeside = () => detailWidth() === 0 || detailWidth() >= DETAIL_MIN + DOCK_WIDTH;
  const pageWidth = () => detailWidth() - (docked() && dockBeside() ? DOCK_WIDTH : 0);
  const fitsAside = () => detailWidth() === 0 || pageWidth() >= ASIDE_MIN_PAGE;
  const showAside = () => !props.peek && asideOpen() && !docked() && fitsAside();
  const asideShown = () => showAside() || asideOver();
  const asideWidth = () => asideWidthIn(detailWidth() === 0 ? 0 : pageWidth(), issueAsideWidth());
  function toggleAside(): void {
    if (docked() || !fitsAside()) asideOver.set(!asideOver());
    else asideOpen.set(!asideOpen());
  }
  const subIssues = () => spaceIssues().filter((entry) => entry.parent_issue_id === shownIssue()?.id);
  const found = computed(() => (findOpen() && shownIssue() ? findMatchesInIssue(shownIssue()!, subIssues(), findQuery()) : []));
  const shownHit = () => {
    const total = found().length;
    if (total === 0) return null;
    const index = ((findAt() % total) + total) % total;
    return { hit: found()[index]!, index, total };
  };
  function closeFind(): void {
    findOpen.set(false);
    findQuery.set("");
    findAt.set(0);
  }
  /** To the one that is shown, once nothing was typed for a moment. */
  effect(() => {
    const at = shownHit();
    if (!at) return;
    const { section, id } = at.hit;
    const timer = setTimeout(() => {
      if (section === "comment") locate(id);
      else void goTo(section === "subIssue" ? "sub-issues" : "overview", untracked(shownIssue)?.id ?? "");
    }, 200);
    return () => clearTimeout(timer);
  });
  effect(() => {
    if (!findOpen()) return;
    return keymap.bind("escape", closeFind, { when: "always", overFocused: true });
  });
  const distFromBottom = () => Math.max(0, contentHeight() - (scrollY() + viewportHeight()));
  const showJumpToLatest = () => {
    const iss = shownIssue();
    if (!iss) return false;
    if (contentHeight() > 0 && viewportHeight() > 0) {
      return distFromBottom() > 48;
    }
    // Before first scroll event fires, show pill when issue has both long description and comments (matching #55/#58).
    return (iss.description?.length ?? 0) > 120 && iss.comments.length > 0;
  };

  function scrollToLatest(): void {
    const ref = mainScrollRef();
    if (!ref) return;
    const targetY = Math.max(0, contentHeight() - viewportHeight() + 1200);
    ref.scrollTo({ y: targetY, animated: true });
    scrollY.set(targetY);
  }

  function copyIdentifier(identifier: string): void {
    void Clipboard.writeText(identifier).catch((err) => reportSilentError("team.issueDetail.copyId", err));
    showToast({ title: trVars("team.detail.identifierCopied", { identifier }), tone: "info" });
  }

  function handleInboxArchive(issueId: string): void {
    if (props.onInboxArchive) {
      props.onInboxArchive(issueId);
      return;
    }
    const entries = teamInbox();
    const match = props.inboxEntryForIssue?.(issueId) ?? entries.find((r) => r.issue_id === issueId);
    if (!match) {
      showToast({ title: tr("team.inbox.toast.archived"), tone: "info" });
      return;
    }
    const idx = entries.findIndex((r) => r.id === match.id);
    archiveTeamInbox(match.id);
    const remaining = entries.filter((r) => r.id !== match.id);
    const next = remaining[idx] ?? remaining[idx - 1] ?? null;
    if (activeIssueId() === issueId) {
      activeIssueId.set(next?.issue_id ?? "");
    }
    showToast({ title: tr("team.inbox.toast.archived"), tone: "info" });
  }

  async function handleSnoozeSelect(issueId: string, until: string | null): Promise<void> {
    if (props.onInboxSnooze) {
      await props.onInboxSnooze(issueId, until);
      return;
    }
    try {
      await snoozeIssueInboxAction(
        connectionMode(),
        credentials(),
        issueId,
        until,
        refreshCurrentCredentials,
      );
      if (until) {
        const entry = props.inboxEntryForIssue?.(issueId) ?? teamInbox().find((r) => r.issue_id === issueId);
        if (entry) {
          teamInbox.set(teamInbox().filter((r) => r.id !== entry.id));
        }
      } else {
        snoozedInboxItems.set(snoozedInboxItems().filter((s) => String(s.issue_id ?? "") !== issueId));
      }
      showToast({
        title: until ? tr("team.inbox.snooze.snoozed") : tr("team.inbox.snooze.returned"),
        tone: "info",
      });
    } catch (err) {
      reportSilentError("team.issueDetail.snooze", err);
      showToast({ title: tr("team.inbox.snooze.failed"), tone: "error" });
    }
  }

  function currentSnoozedUntil(issueId: string): string | null {
    const storeVal = issueSnoozeByIssue()[issueId]?.until;
    if (storeVal) return storeVal;
    const fromEntry = props.inboxEntryForIssue?.(issueId)?.snoozed_until;
    if (fromEntry) return fromEntry;
    const fromSnoozed = snoozedInboxItems().find((s) => String(s.issue_id ?? "") === issueId)?.snoozed_until;
    return typeof fromSnoozed === "string" && fromSnoozed ? fromSnoozed : null;
  }

  const reserveCaption = () => platform.os !== "macos" && !props.peek && !(docked() && dockBeside());
  const menuRightOffset = () => (reserveCaption() ? 148 : SPACE["3"]);

  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 260,
        overflow: "hidden",
      }}
    >
      <If
        when={shownIssue()}
        else={
          <View
            testID="team-issue-detail-empty"
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              gap: SPACE["2"],
              padding: SPACE["6"],
            }}
          >
            <Icon name="inbox" size={24} color={themeColor("text-tertiary", tokens().textTertiary)} />
            <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {loading() ? tr("common.loading") : tr("team.detail.notFound")}
            </Text>
          </View>
        }
      >
        {(issue) => (
          <View
            testID="team-issue-detail"
            onLayout={({ bounds }) => {
              if (bounds.size.width > 0 && Math.abs(bounds.size.width - detailWidth()) >= 0.5) {
                detailWidth.set(bounds.size.width);
              }
            }}
            style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row", overflow: "hidden", position: "relative" }}
          >
            {/* The chat stands beside all of the page, its title bar too. */}
            <View style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative" }}>
            <IssueDetailTopBar
              issue={issue}
              isArchivedInbox={props.isArchivedInbox}
              ownWindow={Boolean(props.issueId)}
              docked={docked}
              peek={props.peek}
              windowInset={() => !props.peek && !(docked() && dockBeside())}
              tight={() => Boolean(props.peek) || (detailWidth() > 0 && pageWidth() < HEADER_TIGHT)}
              besideList={() => props.besideList === true}
              asideOpen={asideShown}
              onToggleAside={toggleAside}
              onOpenRun={(run) => void goTo(`run:${run.id}`, issue().id)}
              moreMenuOpen={moreMenuOpen}
              onToggleMore={() => {
                snoozeMenuOpen.set(false);
                moreMenuOpen.set(!moreMenuOpen());
              }}
              snoozeMenuOpen={snoozeMenuOpen}
              onToggleSnooze={() => {
                moreMenuOpen.set(false);
                snoozeMenuOpen.set(!snoozeMenuOpen());
              }}
              snoozed={() => Boolean(currentSnoozedUntil(issue().id))}
              canUnsubscribeArchive={() => Boolean(props.canUnsubscribeArchive?.(issue().id))}
              onInboxUnsubscribeArchive={() => props.onInboxUnsubscribeArchive?.(issue().id)}
              onInboxArchive={() => handleInboxArchive(issue().id)}
              onCopyIdentifier={() => copyIdentifier(issue().identifier)}
            />

            {/* 2-Column Body: Main Reading Column + Collapsible Right `属性` Inspector / Docked Chat */}
            <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row", overflow: "hidden", position: "relative" }}>
              {/* Main Reading & Comments Column */}
              <View style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative", overflow: "hidden" }}>
                <Scroll
                  ref={(node) => mainScrollRef.set(node)}
                  testID="team-issue-main-scroll"
                  onScroll={(e) => {
                    scrollY.set(Math.max(0, e.offset.y));
                    if (e.contentSize.height > 0) contentHeight.set(e.contentSize.height);
                    if (e.size.height > 0) viewportHeight.set(e.size.height);
                  }}
                  style={{ flex: 1, minHeight: 0 }}
                  contentStyle={{
                    paddingHorizontal: SPACE["6"],
                    paddingTop: SPACE["4"],
                    paddingBottom: SPACE["8"],
                    alignItems: "center",
                  }}
                >
                  <View style={{ gap: SPACE["4"], width: "100%", minWidth: 0, maxWidth: 720 }}>
                    <IssueDetailHeaderAndEditor
                      issue={issue}
                      placeSubIssues={anchors("sub-issues")}
                      peek={Boolean(props.peek)}
                      asideOpen={showAside}
                      findQuery={() => (findOpen() ? findQuery().trim() : "")}
                      renameTriggerNonce={renameTriggerNonce}
                      onAnnotated={() => written.set(written() + 1)}
                    />

                    <IssueCommentsThread
                      issue={issue}
                      anchors={anchors}
                      highlighted={highlighted}
                      findQuery={() => (findOpen() ? findQuery().trim() : "")}
                      onRevealAnnotation={revealAnnotation}
                    />

                    <If when={!teamComposerPrefs().sticky}>
                      <IssueCommentComposer issue={issue} focusNonce={written()} onRevealAnnotation={revealAnnotation} />
                    </If>
                  </View>
                </Scroll>

                {/* Over the page: it stays in sight wherever that is scrolled to. */}
                <If when={findOpen()}>
                  <View style={{ position: "absolute", top: SPACE["2"], right: SPACE["6"], width: 360, maxWidth: "90%", zIndex: 14 }}>
                    <IssueFindBar
                      query={findQuery}
                      activeHit={shownHit}
                      onChangeQuery={(query) => {
                        findQuery.set(query);
                        findAt.set(0);
                      }}
                      onPrev={() => findAt.set(findAt() - 1)}
                      onNext={() => findAt.set(findAt() + 1)}
                      onClose={closeFind}
                    />
                  </View>
                </If>

                <If when={!props.peek}>
                <IssueThreadMinimap
                  issue={issue()}
                  subIssues={{ done: subIssues().filter(isIssueClosed).length, total: subIssues().length }}
                  nodeOf={(id) => nodes.get(id)}
                  scroller={mainScrollRef}
                  moved={() => [scrollY(), contentHeight(), viewportHeight()]}
                  onJump={(id) => void goTo(id, issue().id)}
                />
                </If>

                {/* Floating `↓ 跳到最新` Pill (`#55`, `#58`) */}
                <If when={!props.peek && showJumpToLatest() && teamComposerPrefs().sticky}>
                  <View
                    style={{
                      position: "absolute",
                      right: SPACE["9"],
                      bottom: 118,
                      zIndex: 12,
                      pointerEvents: "box-none",
                    }}
                  >
                    <Button
                      testID="team-issue-jump-latest-btn"
                      onPress={scrollToLatest}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 30,
                        paddingHorizontal: SPACE["3"],
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                        boxShadow: themeShadow("chipRaised"),
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE["1.5"],
                        pointerEvents: "auto",
                      }}
                    >
                      <Icon name="arrow-down" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
                      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {tr("team.detail.jumpToLatest")}
                      </Text>
                    </Button>
                  </View>
                </If>

                {/* Sticky Bottom Comment Composer (`#54`, `#55`, `#58`) */}
                <If when={teamComposerPrefs().sticky}>
                  <View
                    testID="team-comment-sticky-footer"
                    style={{
                      paddingHorizontal: SPACE["6"],
                      paddingTop: SPACE["2"],
                      paddingBottom: SPACE["3.5"],
                      backgroundColor: withBackdropAlpha(
                        themeColor("content-area", tokens().surface),
                        wallpaperMode(),
                        "d8",
                      ),
                      alignItems: "center",
                    }}
                  >
                    <View style={{ width: "100%", maxWidth: 720 }}>
                      <IssueCommentComposer issue={issue} focusNonce={written()} compact onRevealAnnotation={revealAnnotation} />
                    </View>
                  </View>
                </If>
              </View>

              <If when={asideOver()}>
                <Button accessibilityLabel={tr("common.close")} onPress={() => asideOver.set(false)} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 20, backgroundColor: "#00000033" }} />
              </If>
              <If when={asideShown()}>
                <View
                  testID="team-issue-aside"
                  style={{
                    width: asideOver() ? ASIDE_WIDTH.usual : asideWidth(),
                    flexShrink: 0,
                    minHeight: 0,
                    ...(asideOver() ? { position: "absolute" as const, top: 0, right: 0, bottom: 0, zIndex: 21, boxShadow: themeShadow("menu") } : {}),
                    borderLeftWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    backgroundColor: asideOver() ? themeColor("surface", tokens().surface) : withBackdropAlpha(themeColor("content-area", tokens().surface), wallpaperMode(), "d8"),
                  }}
                >
                  <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingLeft: SPACE["3"], paddingRight: SPACE["3"], paddingVertical: SPACE["4"] }}>
                    <IssueSidebarSections issue={issue} onLocate={locate} />
                  </Scroll>
                  <If when={!asideOver()}>
                    <AsideEdge width={asideWidth} />
                  </If>
                </View>
              </If>

            </View>

            {/* Floating Backdrop + Anchored `...` Overflow Menu & `🕒` Snooze Menu (outside scroll clip) */}
            <If when={moreMenuOpen() || snoozeMenuOpen()}>
              <View
                style={{
                  position: "absolute",
                  top: CHROME.headerHeight,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: 50,
                }}
              >
                <Button
                  testID="team-issue-menu-backdrop"
                  onPress={() => {
                    moreMenuOpen.set(false);
                    snoozeMenuOpen.set(false);
                  }}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: "transparent",
                  }}
                />
                <If when={moreMenuOpen()}>
                  <View
                    style={{
                      position: "absolute",
                      top: 4,
                      right: menuRightOffset(),
                      zIndex: 55,
                    }}
                  >
                    <IssueMoreMenu
                      issue={issue}
                      flyoutSide="left"
                      onCopyIdentifier={() => copyIdentifier(issue().identifier)}
                      onStartRename={() => {
                        mainScrollRef()?.scrollTo({ y: 0, animated: true });
                        renameTriggerNonce.set(renameTriggerNonce() + 1);
                      }}
                      onClose={() => moreMenuOpen.set(false)}
                    />
                  </View>
                </If>
                <If when={snoozeMenuOpen()}>
                  <View
                    style={{
                      position: "absolute",
                      top: 4,
                      right: menuRightOffset(),
                      zIndex: 55,
                    }}
                  >
                    <IssueSnoozeMenu
                      snoozedUntil={() => currentSnoozedUntil(issue().id)}
                      onSelect={(until) => void handleSnoozeSelect(issue().id, until)}
                      onClose={() => snoozeMenuOpen.set(false)}
                    />
                  </View>
                </If>
              </View>
            </If>

            {/* PR / Merge Request Diff Modal */}
            <If when={prDiff()}>
              {(pr) => (
                <TeamDialogShell
                  testID="team-pr-diff-modal"
                  escapeId="team-pr-diff-modal"
                  onClose={() => activePrDiffPreview.set(null)}
                  cardStyle={() => ({
                    width: "86%",
                    maxWidth: 820,
                    maxHeight: "82%",
                    padding: SPACE["4"],
                    gap: SPACE["3"],
                  })}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1, minWidth: 0 }}>
                      <Icon name="git-pull-request" size={16} color={themeColor("info-700", tokens().info)} />
                      <Text
                        style={{
                          fontSize: FONT.sm,
                          fontWeight: WEIGHT.semibold,
                          color: themeColor("text-primary", tokens().textPrimary),
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {`${tr("team.p2.prDiffTitle")} #${pr().prId} (${pr().diff.files.length})`}
                      </Text>
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                      <If when={Boolean(pr().diff.web_url)}>
                        <Button
                          testID="team-pr-diff-copy-url-btn"
                          onPress={() => {
                            void Clipboard.writeText(pr().diff.web_url)
                              .then(() => showToast({ title: tr("common.copied"), tone: "success" }))
                              .catch((err) => reportSilentError("team.prDiff.copyUrl", err));
                          }}
                          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                          style={{
                            paddingHorizontal: SPACE["2.5"],
                            paddingVertical: SPACE["1"],
                            borderRadius: RADIUS.md,
                            borderWidth: 1,
                            borderColor: themeColor("border-default", tokens().borderDefault),
                          }}
                        >
                          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                            {tr("team.p2.copyUrl")}
                          </Text>
                        </Button>
                      </If>
                      <Button
                        testID="team-pr-diff-close-btn"
                        accessibilityLabel={tr("common.close")}
                        onPress={() => activePrDiffPreview.set(null)}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
                      >
                        <Icon name="x" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                      </Button>
                    </View>
                  </View>

                  <If when={pr().diff.truncated}>
                    <View
                      style={{
                        paddingHorizontal: SPACE["2.5"],
                        paddingVertical: SPACE["1.5"],
                        borderRadius: RADIUS.md,
                        backgroundColor: themeColor("warning-bg-soft", tokens().accentSoft),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("warning-fg", tokens().warning) }}>
                        {tr("team.p2.prDiffTruncated")}
                      </Text>
                    </View>
                  </If>

                  <Scroll style={{ flex: 1, minHeight: 160, maxHeight: 520 }} contentStyle={{ gap: SPACE["2.5"] }}>
                    <If
                      when={pr().diff.files.length > 0}
                      else={
                        <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {tr("team.p2.prDiffEmpty")}
                        </Text>
                      }
                    >
                      <Each of={pr().diff.files} key={(f, idx) => `${f.new_path || f.old_path}:${idx}`}>
                        {(f) => (
                          <View
                            style={{
                              borderRadius: RADIUS.lg,
                              borderWidth: 1,
                              borderColor: themeColor("border-default", tokens().borderSubtle),
                              backgroundColor: themeColor("content-area", tokens().surface),
                              overflow: "hidden",
                            }}
                          >
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: SPACE["2"],
                                paddingHorizontal: SPACE["2.5"],
                                paddingVertical: SPACE["1.5"],
                                borderBottomWidth: 1,
                                borderColor: themeColor("border-default", tokens().borderSubtle),
                                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: FONT["11"],
                                  fontWeight: WEIGHT.semibold,
                                  color:
                                    f().status === "added"
                                      ? themeColor("card-status-done", tokens().success)
                                      : f().status === "deleted"
                                        ? themeColor("error-fg", tokens().destructive)
                                        : themeColor("info-700", tokens().info),
                                }}
                              >
                                {`[${f().status}]`}
                              </Text>
                              <Text
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  fontSize: FONT.xs,
                                  color: themeColor("text-primary", tokens().textPrimary),
                                  numberOfLines: 1,
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {f().new_path || f().old_path}
                              </Text>
                            </View>
                            <View style={{ padding: SPACE["2.5"] }}>
                              <If
                                when={!f().too_large && Boolean(f().diff)}
                                else={
                                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                                    {f().too_large ? tr("team.p2.prDiffTooLarge") : tr("team.p2.prDiffEmpty")}
                                  </Text>
                                }
                              >
                                <Text
                                  style={{
                                    fontSize: FONT["11"],
                                    lineHeight: 16,
                                    color: themeColor("text-secondary", tokens().textSecondary),
                                  }}
                                >
                                  {f().diff}
                                </Text>
                              </If>
                            </View>
                          </View>
                        )}
                      </Each>
                    </If>
                  </Scroll>
                </TeamDialogShell>
              )}
            </If>

            {/* The main window has one for all its pages. */}
            <If when={props.issueId}>
              <RunTranscriptDialog />
            </If>
            </View>
            <If when={docked()}>
              <View style={dockBeside() ? { flexShrink: 0, minHeight: 0 } : { position: "absolute", top: 0, right: 0, bottom: 0, zIndex: 60, boxShadow: themeShadow("menu") }}>
                <TeamDockedChatPanel issue={issue} width={dockBeside() ? DOCK_WIDTH : Math.max(320, Math.min(560, detailWidth() - 48))} windowInset />
              </View>
            </If>
          </View>
        )}
      </If>
    </View>
  );
}

const KEY_STEP = 16;

/** The left edge of the properties: drawn it sets their width, pressed twice they have the usual one again. */
function AsideEdge(props: { width: () => number }): JSX.Element {
  let from: { x: number; width: number } | null = null;
  let moved = false;
  const over = signal(false);
  const end = (): void => {
    if (from && moved) void setIssueAsideWidth(issueAsideWidth());
    from = null;
  };
  return (
    <View
      testID="team-issue-aside-resize"
      focusable
      accessibilityLabel={tr("team.settings.resizeAside")}
      tooltip={beatriceTooltip(tr("team.settings.resizeAside"))}
      onPress={({ clickCount }) => {
        if (clickCount === 2 && !moved) void setIssueAsideWidth(ASIDE_WIDTH.usual);
      }}
      onTouchStart={(event) => {
        from = { x: event.pageX, width: props.width() };
        moved = false;
      }}
      onTouchMove={(event) => {
        if (!from || (!moved && Math.abs(event.pageX - from.x) < 2)) return;
        moved = true;
        void setIssueAsideWidth(from.width - (event.pageX - from.x), false);
      }}
      onTouchEnd={end}
      onTouchCancel={end}
      onKeyDown={(event) => {
        const step = { ArrowLeft: KEY_STEP, ArrowRight: -KEY_STEP }[event.key];
        if (step) void setIssueAsideWidth(props.width() + step);
      }}
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      style={{ position: "absolute", left: -3, top: 0, bottom: 0, width: 7, zIndex: 10, cursor: "col-resize", alignItems: "center" }}
    >
      <View style={{ width: 2, height: "100%", backgroundColor: over() ? themeColor("focus-ring", activeTheme().tokens.accentBg) : "transparent" }} />
    </View>
  );
}
