/**
 * [INPUT]:  A task and the pull requests that belong to it (`state/pullRequestStore.ts`).
 * [OUTPUT]: `PullRequestChips`: up to three beside its title, each with a card: its name, how it stands, its link, and once all are
 *           merged the way to archive the task. `pullRequestBranch`: the branch of the newest one.
 * [POS]:    `src/features/solo/`, in `SoloHeaderActions.tsx`. Upstream: `cc-agent/{GitContextBadge.tsx,gitContextPrVisuals.ts}`.
 */
import { Text, View, computed, effect, openUrl, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { AppPopover, showToast } from "../../components/ui";
import { tr, trCount, trVars } from "../../i18n";
import { pullRequestKey, pullRequestNumber } from "../../protocol/pullRequestLink";
import { archiveSoloSession, connectionMode, messagesBySession } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { frontWindow } from "../../state/frontWindow";
import {
  PULL_REQUEST_REFRESH_MS,
  SHOWN_PULL_REQUESTS,
  allMerged,
  linkPullRequest,
  pullRequestStatuses,
  pullRequestsOf,
  readMergeRequest,
  refreshPullRequests,
  type TaskPullRequest,
} from "../../state/pullRequestStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { PullRequestState } from "../../transport/forgeApi";
import type { SoloSessionItem } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { PillButton } from "../settings/SettingsKit";

const LOOK: Record<PullRequestState, { icon: IconName; color: () => string }> = {
  open: { icon: "git-pull-request", color: () => themeColor("diff-add-fg", activeTheme().tokens.success) },
  draft: { icon: "git-pull-request-draft", color: () => themeColor("text-tertiary", activeTheme().tokens.textTertiary) },
  merged: { icon: "git-merge", color: () => themeColor("focus-ring", activeTheme().tokens.info) },
  closed: { icon: "git-pull-request-closed", color: () => themeColor("error-fg", activeTheme().tokens.destructive) },
};
const secondary = () => themeColor("text-secondary", activeTheme().tokens.textSecondary);
const primary = () => themeColor("text-primary", activeTheme().tokens.textPrimary);

const linksOf = (task: SoloSessionItem) => pullRequestsOf(task.id, messagesBySession()[task.id] ?? []);

/** Where the work goes on when the folder itself has no branch to show. */
export function pullRequestBranch(task: SoloSessionItem): string {
  const [newest] = linksOf(task);
  const status = newest && pullRequestStatuses().get(pullRequestKey(newest));
  return status?.ok ? status.branch : "";
}

export function PullRequestChips(props: { task: SoloSessionItem }): JSX.Element {
  const links = computed(() => linksOf(props.task));
  // By name: with every word of a reply there is a new list of the same ones.
  const names = computed(() => links().map(pullRequestKey).join("\n"));
  effect(() => {
    if (!names() || connectionMode() !== "real") return;
    frontWindow();
    const ask = () => void refreshPullRequests(untracked(links)).catch((err) => reportSilentError("solo.pullRequests", err));
    ask();
    const timer = setInterval(ask, PULL_REQUEST_REFRESH_MS);
    return () => clearInterval(timer);
  });
  return (
    <Each of={links().slice(0, SHOWN_PULL_REQUESTS)} key={pullRequestKey}>
      {(link) => <Chip task={props.task} link={link()} all={links()} />}
    </Each>
  );
}

function Chip(props: { task: SoloSessionItem; link: TaskPullRequest; all: readonly TaskPullRequest[] }): JSX.Element {
  const open = signal(false);
  const reading = signal(false);
  const canArchive = signal(false);
  const status = () => pullRequestStatuses().get(pullRequestKey(props.link));
  const known = () => {
    const now = status();
    return now?.ok ? now : null;
  };
  const number = () => pullRequestNumber(props.link);
  const place = () => `${props.link.owner}/${props.link.repo} ${number()}`;
  const look = () => {
    const now = known();
    return now ? LOOK[now.state] : { icon: "git-pull-request" as const, color: LOOK.draft.color };
  };
  const unresolved = () => known()?.unresolved ?? 0;
  const standing = () => {
    const now = status();
    if (reading()) return tr("ccAgent.gitContext.pr.loadingDetails");
    if (now?.ok) return tr(`ccAgent.gitContext.pr.status.${now.state}`);
    return tr(props.link.provider === "github" && now?.reason === "no-token" ? "ccAgent.gitContext.pr.needsToken" : "ccAgent.gitContext.pr.statusUnknown");
  };

  function setOpen(next: boolean): void {
    open.set(next);
    canArchive.set(false);
    if (!next || connectionMode() !== "real") return;
    const all = props.all;
    const same = () => open() && all.map(pullRequestKey).join() === props.all.map(pullRequestKey).join();
    if (props.link.provider === "gitlab") {
      reading.set(true);
      void readMergeRequest(props.link).finally(() => reading.set(false));
    }
    if (!props.task.archived) void allMerged(all).then((merged) => same() && canArchive.set(merged));
  }

  function openLink(): void {
    void openUrl(props.link.url).catch((err) => {
      reportSilentError("solo.pullRequests.open", err);
      showToast({ title: tr("chat.markdownRenderer.openLinkFailed"), tone: "error" });
    });
  }
  async function copyLink(): Promise<void> {
    const { ok } = await copyTextToClipboard(props.link.url);
    showToast({ title: tr(ok ? "chat.markdownRenderer.linkCopied" : "chat.media.copyFailed"), tone: ok ? "success" : "error" });
  }

  return (
    <AppPopover
      open={open()}
      onOpenChange={({ open: next, reason }) => {
        setOpen(next);
        // Pressed again while its card is there.
        if (!next && reason === "triggerPress") openLink();
      }}
      placement="bottom"
      align="start"
      popupStyle={{ width: 288, padding: SPACE["3"], gap: SPACE["2"] }}
      trigger={
        <Button
          testID={`solo-header-pr-${props.link.number}`}
          desktop={WINDOW_NO_DRAG_DESKTOP}
          accessibilityLabel={trVars("ccAgent.gitContext.pr.detailsAria", { number: number() })}
          hoverStyle={{ backgroundColor: themeColor("titlebar-button-hover", activeTheme().tokens.surfaceHover) }}
          style={{ flexShrink: 0, height: 22, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.md }}
        >
          <Icon name={look().icon} size={12} color={look().color()} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", activeTheme().tokens.textTertiary) }}>{number()}</Text>
          <If when={unresolved() > 0}>
            <View accessibilityLabel={trCount("ccAgent.gitContext.pr.unresolved", unresolved())} style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
              <Icon name="message-square" size={9} color={themeColor("status-bar-accent", activeTheme().tokens.warning)} />
              <Text style={{ fontSize: FONT["10"], fontWeight: WEIGHT.medium, color: themeColor("status-bar-accent", activeTheme().tokens.warning) }}>{unresolved() > 99 ? "99+" : String(unresolved())}</Text>
            </View>
          </If>
        </Button>
      }
    >
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: primary() }}>{known()?.title || place()}</Text>
      <If when={known()}>{(now) => <Text style={{ fontSize: FONT.xs, color: secondary() }}>{now().branch ? `${place()} · ${now().branch}` : place()}</Text>}</If>
      <Text testID="solo-header-pr-status" style={{ fontSize: FONT.xs, color: secondary() }}>{standing()}</Text>
      <If when={unresolved() > 0}>
        <Text style={{ fontSize: FONT.xs, color: primary() }}>{trCount("ccAgent.gitContext.pr.unresolved", unresolved())}</Text>
      </If>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1"] }}>
        <PillButton testID="solo-header-pr-open" size="sm" label={tr("chat.markdownRenderer.openInDefaultBrowser")} onPress={openLink} />
        <PillButton testID="solo-header-pr-copy" size="sm" tone="quiet" label={tr("chat.markdownRenderer.copyLink")} onPress={() => void copyLink()} />
        <If when={props.link.manual}>
          <PillButton testID="solo-header-pr-remove" size="sm" tone="quiet" label={tr("ccAgent.gitContext.pr.removeFromHeader")} onPress={() => linkPullRequest(props.task.id, props.link, false)} />
        </If>
        <If when={canArchive()}>
          <PillButton
            testID="solo-header-pr-archive"
            size="sm" tone="quiet"
            label={tr("ccAgent.sidebar.confirmArchive.confirm")}
            onPress={() => {
              const { id, title } = props.task;
              open.set(false);
              if (archiveSoloSession(id, true)) showToast({ title: tr("toast.sessionArchived"), description: title, tone: "info" });
            }}
          />
        </If>
      </View>
    </AppPopover>
  );
}
