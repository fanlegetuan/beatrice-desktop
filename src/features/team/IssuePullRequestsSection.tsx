/**
 * [INPUT]:  The merge requests of an issue, and what merging them does to it.
 * [OUTPUT]: `IssuePullRequestsSection`: in its properties, each with how it stands on GitLab; pressed it opens there, its menu shows its changes
 *           or takes it away, which can be undone. One is linked by its address. Without any it is one line.
 * [POS]:    `src/features/team/`, in `IssueSidebarSections.tsx`. Upstream: `vcs/PullRequestsSection.tsx`.
 */
import { Text, View, openUrl, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppMenu, AppMenuItem, AppMenuSeparator, AppPopover, beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpace, activeSpaceId, connectionMode, credentials, openTeamSpaceSettings, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { loadPrDiffAction } from "../../state/teamP2Store";
import { linkIssuePrAction, prAutoCompleteByIssue, prsByIssue, setIssuePrAutoCompleteAction, unlinkIssuePrAction } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { TeamIssueDetail, TeamIssuePullRequest } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import { DialogButton } from "./DialogControls";
import { SidebarSectionHeader } from "./SidebarSectionHeader";

/** Merging changes nothing any more: the issue is where it would go, or over. */
const SETTLED = new Set(["terminal", "at_target"]);
const LINK_MS = 6_000;
const WEB = /^https?:\/\//i;

const states = (): Record<string, { fill: string; text: string }> => ({
  open: { fill: paint.chip(), text: paint.primary() },
  draft: { fill: paint.chip(), text: paint.tertiary() },
  merged: { fill: themeColor("accent-cta-bg", paint.primary()), text: themeColor("accent-pure-cta-fg", paint.elevated()) },
  closed: { fill: themeColor("error-bg", paint.chip()), text: paint.error() },
});
const checks = (): Record<string, string> => ({ passed: themeColor("accent-cta-bg", paint.primary()), failed: paint.error(), pending: paint.warning() });
const merging = (): Record<string, string> => ({ mergeable: paint.success(), conflict: paint.error() });

const open = (url: string | undefined): void => {
  if (url && WEB.test(url)) void openUrl(url).catch((err) => reportSilentError("team.pr.openUrl", err));
};
const small = (text: string, color = paint.tertiary()): JSX.Element => <Text style={{ flexShrink: 0, fontSize: FONT.xs, lineHeight: 18, color }}>{text}</Text>;

function iconButton(testID: string, icon: "plus" | "more-horizontal", label: string): JSX.Element {
  return (
    <Button testID={testID} accessibilityLabel={label} tooltip={beatriceTooltip(label)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ width: 24, height: 24, flexShrink: 0, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}>
      <Icon name={icon} size={14} color={paint.tertiary()} />
    </Button>
  );
}

export function IssuePullRequestsSection(props: { issue: TeamIssueDetail }): JSX.Element {
  const id = () => props.issue.id;
  const unfolded = signal(true);
  const requests = () => prsByIssue()[id()] ?? [];
  const merges = () => prAutoCompleteByIssue()[id()];
  const session = () => ({ mode: connectionMode(), creds: credentials(), refreshToken: refreshCurrentCredentials });
  const spansRepos = () => new Set(requests().map((request) => request.repo)).size > 1;
  const leaving = new Set<string>();

  async function unlink(request: TeamIssuePullRequest): Promise<void> {
    if (leaving.has(request.id)) return;
    leaving.add(request.id);
    const issueId = id();
    const before = merges()?.state;
    try {
      await unlinkIssuePrAction({ ...session(), issueId, prId: request.id });
    } catch (err) {
      reportSilentError("team.pr.unlink", err);
      return void showToast({ title: tr("teamVcs.pr.unlinkFailed"), tone: "error" });
    } finally {
      leaving.delete(request.id);
    }
    const now = prAutoCompleteByIssue()[issueId];
    const name = request.number ? `!${request.number}` : request.title;
    // With all others merged the issue has gone on: taking it back would not take that back.
    if (before && !SETTLED.has(before) && SETTLED.has(now?.state ?? "")) return void showToast({ title: trVars("teamVcs.pr.unlinkedMoved", { pr: name, status: now?.target_status_name ?? "" }), tone: "info", durationMs: LINK_MS });
    showToast({
      title: trVars("teamVcs.pr.unlinked", { pr: name }),
      tone: "info",
      durationMs: LINK_MS,
      action: {
        label: tr("teamVcs.pr.undo"),
        onPress: () =>
          void linkIssuePrAction({ ...session(), issueId, which: { again: request } }).catch((err) => {
            reportSilentError("team.pr.undo", err);
            showToast({ title: tr("teamVcs.pr.undoFailed"), tone: "error" });
          }),
      },
    });
  }
  const setStays = (disabled: boolean): void =>
    void setIssuePrAutoCompleteAction({ ...session(), issueId: id(), disabled }).catch((err) => {
      reportSilentError("team.pr.autoComplete", err);
      showToast({ title: tr("teamVcs.pr.updateFailed"), tone: "error" });
    });

  const link = (compact: boolean): JSX.Element => <LinkPopover compact={compact} link={(url) => linkIssuePrAction({ ...session(), issueId: id(), which: { url } })} />;
  const menu = (): JSX.Element => (
    <AppMenu testID="team-issue-mr-menu" trigger={iconButton("team-issue-mr-menu-btn", "more-horizontal", tr("teamVcs.pr.sectionMenu"))}>
      <If when={merges()?.workspace_enabled}>
        <AppMenuItem testID="team-issue-mr-toggle-auto-complete" icon={merges()?.issue_disabled ? "rotate-ccw" : "circle-slash"} label={tr(merges()?.issue_disabled ? "teamVcs.pr.enable" : "teamVcs.pr.disable")} onSelect={() => setStays(!merges()?.issue_disabled)} />
        <AppMenuSeparator />
      </If>
      <AppMenuItem testID="team-issue-mr-settings-btn" icon="settings" label={tr("teamVcs.pr.settings")} onSelect={() => openTeamSpaceSettings(props.issue.space_id || activeSpaceId(), "code")} />
    </AppMenu>
  );
  /** What merging them does to the issue. */
  const outcome = (): string => {
    const now = merges();
    const words = { prs: now?.pull_requests ?? "", status: now?.target_status_name ?? "" };
    if (now?.state === "waiting") return trVars("teamVcs.pr.waiting", words);
    if (now?.state === "not_merged") return trVars("teamVcs.pr.notMerged", words);
    return now?.state === "all_merged" ? trVars("teamVcs.pr.allMerged", words) : "";
  };

  return (
    <If when={activeSpace()?.settings?.vcs_pr_sidebar !== false}>
      <View testID="team-issue-prs-section">
        <If
          when={requests().length > 0}
          else={
            <View style={{ minHeight: 28, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: SPACE["1"] }}>
              {link(true)}
              {menu()}
            </View>
          }
        >
          <SidebarSectionHeader
            testID="team-issue-section-hdr-prs"
            title={tr("teamVcs.pr.title")}
            count={requests().length}
            expanded={unfolded()}
            onToggle={() => unfolded.set(!unfolded())}
            trailing={
              <>
                {link(false)}
                {menu()}
              </>
            }
          />
          <If when={unfolded()}>
            <View style={{ gap: 2 }}>
              <Each of={requests()} key={(request) => request.id}>
                {(request) => <RequestRow request={request()} issue={props.issue} showRepo={spansRepos()} onUnlink={() => void unlink(request())} />}
              </Each>
              <If when={outcome() || merges()?.state === "issue_disabled"}>
                <View testID="team-issue-pr-auto-disabled-line" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1"], marginTop: SPACE["2"], marginLeft: SPACE["2"], paddingTop: SPACE["2"], borderTopWidth: 1, borderColor: paint.border() }}>
                  <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: paint.tertiary() }}>{outcome() || `${tr("teamVcs.pr.issueDisabled")} ·`}</Text>
                  <If when={!outcome()}>
                    <Button testID="team-issue-pr-auto-reenable-btn" onPress={() => setStays(false)}>
                      <Text style={{ fontSize: FONT.xs, lineHeight: 18, fontWeight: WEIGHT.medium, color: paint.primary(), textDecorationLine: "underline" }}>{tr("teamVcs.pr.issueDisabledAction")}</Text>
                    </Button>
                  </If>
                </View>
              </If>
            </View>
          </If>
        </If>
      </View>
    </If>
  );
}

function RequestRow(props: { request: TeamIssuePullRequest; issue: TeamIssueDetail; showRepo: boolean; onUnlink: () => void }): JSX.Element {
  const request = () => props.request;
  const hovered = signal(false);
  const menuOpen = signal(false);
  const isOpen = () => request().state === "open" || request().state === "draft";
  const look = () => states()[request().state] ?? states().open!;
  const name = () => (request().number ? `${props.showRepo ? (request().repo_name ?? "") : ""}!${request().number}` : "");
  const changes = (): void =>
    void loadPrDiffAction(connectionMode(), credentials(), props.issue.id, request().id, refreshCurrentCredentials).catch((err) => showToast({ title: messageOf(err) || tr("team.p2.prDiffLoadFailed"), tone: "error" }));
  return (
    <View testID={`team-pr-row-${request().id}`} onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)} style={{ position: "relative", paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, backgroundColor: hovered() || menuOpen() ? paint.hover() : "transparent" }}>
      <Button testID={`team-pr-open-${request().id}`} role="link" accessibilityLabel={request().title} tooltip={beatriceTooltip([request().repo, name()].filter(Boolean).join(" ") || request().url)} onPress={() => open(request().url)} style={{ width: "100%", alignItems: "stretch", paddingRight: 24 }}>
        <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: hovered() ? paint.primary() : paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{request().title}</Text>
        <View style={{ marginTop: 2, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <If when={name()}>{(text) => small(text())}</If>
          <If when={request().line_stats}>
            {(stats) => (
              <View accessibilityLabel={trVars("teamVcs.pr.lineStats", { additions: stats().additions, deletions: stats().deletions })} style={{ flexDirection: "row", gap: SPACE["1"] }}>
                {small(`+${stats().additions}`, paint.success())}
                {small(`−${stats().deletions}`, paint.error())}
              </View>
            )}
          </If>
          <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, lineHeight: 18, color: paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{request().author_login ?? ""}</Text>
          <View style={{ flexShrink: 0, paddingHorizontal: 6, borderRadius: RADIUS.sm, backgroundColor: look().fill }}>
            <Text style={{ fontSize: FONT["11"], lineHeight: 18, fontWeight: WEIGHT.medium, color: look().text }}>{tr(`teamVcs.pr.state.${request().state}`, request().state)}</Text>
          </View>
        </View>
        <If when={isOpen() && (request().changed_files || request().merge_status)}>
          <View style={{ marginTop: 2, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <If when={request().changed_files}>{(count) => small(trVars("teamVcs.pr.files", { n: count() }))}</If>
            <If when={request().changed_files && request().merge_status}>{small("·")}</If>
            <If when={request().merge_status}>{(status) => small(tr(`teamVcs.pr.merge.${status()}`), merging()[status()] ?? paint.secondary())}</If>
          </View>
        </If>
      </Button>
      <If when={isOpen() ? request().ci_state : null}>
        {(state) => (
          <Button testID={`team-pr-ci-${request().id}`} onPress={() => open(request().ci_url)} style={{ width: "100%", marginTop: SPACE["1"], flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ flex: 1, height: 6, borderRadius: RADIUS.full, backgroundColor: checks()[state()] }} />
            {small(tr(`teamVcs.pr.ci.${state()}`), paint.secondary())}
          </Button>
        )}
      </If>
      <View style={{ position: "absolute", top: 2, right: SPACE["1"], opacity: hovered() || menuOpen() ? 1 : 0 }}>
        <AppMenu testID={`team-pr-menu-${request().id}`} open={menuOpen()} onOpenChange={({ open: next }) => menuOpen.set(next)} trigger={iconButton(`team-pr-menu-btn-${request().id}`, "more-horizontal", tr("teamVcs.pr.rowMenu"))}>
          <Text style={{ maxWidth: 240, paddingHorizontal: 10, paddingVertical: 6, fontSize: FONT.xs, color: paint.tertiary() }}>{trVars(`teamVcs.pr.source.${request().link_source ?? "auto"}`, { identifier: props.issue.identifier })}</Text>
          <AppMenuItem testID={`team-pr-diff-${request().id}`} icon="file-diff" label={tr("teamVcs.pr.viewDiff")} onSelect={changes} />
          <AppMenuItem testID={`team-pr-unlink-${request().id}`} icon="unlink" label={tr("teamVcs.pr.unlink")} onSelect={props.onUnlink} />
        </AppMenu>
      </View>
    </View>
  );
}

function LinkPopover(props: { compact: boolean; link: (url: string) => Promise<void> }): JSX.Element {
  const shown = signal(false);
  const url = signal("");
  const error = signal("");
  const busy = signal(false);
  async function submit(): Promise<void> {
    const text = url().trim();
    if (!text || busy()) return;
    busy.set(true);
    try {
      await props.link(text);
      toggle(false);
    } catch (err) {
      reportSilentError("team.pr.link", err);
      error.set(tr((err as { status?: unknown } | null)?.status === 404 ? "teamVcs.pr.linkNotFound" : "teamVcs.pr.linkFailed"));
    } finally {
      busy.set(false);
    }
  }
  function toggle(on: boolean): void {
    shown.set(on);
    if (on) return;
    url.set("");
    error.set("");
  }
  return (
    <AppPopover
      open={shown()}
      onOpenChange={({ open: next }) => toggle(next)}
      placement="bottom"
      align={props.compact ? "start" : "end"}
      popupStyle={{ width: 320, padding: SPACE["3"], gap: SPACE["2"] }}
      trigger={
        props.compact ? (
          <Button testID="team-issue-link-mr-btn" hoverStyle={{ backgroundColor: paint.hover() }} style={{ height: 26, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["1"], borderRadius: RADIUS.sm }}>
            <Icon name="plus" size={14} color={paint.secondary()} />
            <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{tr("teamVcs.pr.link")}</Text>
          </Button>
        ) : (
          iconButton("team-issue-link-mr-btn", "plus", tr("teamVcs.pr.link"))
        )
      }
    >
      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamVcs.pr.link")}</Text>
      <Input
        autoCorrect={false}
        autoFocus
        testID="team-pr-url-input"
        accessibilityLabel={tr("teamVcs.pr.link")}
        value={url()}
        placeholder={tr("teamVcs.pr.linkPlaceholder")}
        onChange={({ value }) => {
          url.set(value);
          error.set("");
        }}
        onSubmit={() => void submit()}
        style={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: error() ? paint.error() : paint.border(), fontSize: FONT.sm, color: paint.primary(), placeholderColor: paint.tertiary() }}
      />
      <If when={error()}>{(words) => <Text testID="team-pr-link-error" style={{ fontSize: FONT.xs, color: paint.error() }}>{words()}</Text>}</If>
      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
        <DialogButton small testID="team-pr-link-btn" primary disabled={!url().trim() || busy()} label={tr("teamVcs.pr.linkSubmit")} onPress={() => void submit()} />
      </View>
    </AppPopover>
  );
}
