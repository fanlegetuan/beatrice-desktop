/**
 * [INPUT]:  The open task.
 * [OUTPUT]: What stands beside its title: the `⋯` menu, the project's symbol (its name and symbol are changed there), the branch
 *           and its pull requests.
 * [POS]:    `src/features/solo/`. Upstream: `cc-agent/{SessionContentHeader,ProjectAppearance,GitContextBadge}.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { buildSessionDeepLink } from "../../components/chat/inlineChipsModel";
import { WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { AppMenu, AppMenuItem, AppMenuSeparator, beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSession,
  activeWorkspace,
  archiveSoloSession,
  isStreaming,
  messagesBySession,
  reviewEvidence,
  sendSoloMessage,
  sessions,
  togglePinSession,
} from "../../state/appStore";
import { getProjectDisplayName, projectAppearanceById, projectSymbol } from "../../state/projectPrefsStore";
import { branchTreeModalOpen, sessionLineageMap } from "../../state/soloInteractionStore";
import { openSoloSessionInNewWindow } from "../../state/soloWindowStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloWorkspaceItem } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { BranchSwitcher } from "../right-sidebar/review/BranchSwitcher";
import { PullRequestChips, pullRequestBranch } from "./PullRequestChips";
import { ProjectAppearanceDialog } from "./SoloProjectDialogs";

/** Shortens what the model has read of the conversation. */
function compactSession(): boolean {
  if (!activeSession() || isStreaming()) return false;
  showToast({ title: tr("solo.menu.compacting"), tone: "info" });
  void sendSoloMessage("/compact");
  return true;
}

/** The same from the ring that shows how full it is, which is pressed by accident more easily. */
export async function requestCompactActiveSession(): Promise<boolean> {
  if (!activeSession() || isStreaming()) return false;
  const ok = await requestConfirm({
    testID: "confirm-dialog",
    title: tr("solo.compact.confirmTitle"),
    description: tr("solo.compact.confirmDesc"),
    confirmLabel: tr("solo.compact.confirmBtn"),
  });
  return ok && compactSession();
}

/** A 28px button of the title bar; its icon darkens under the pointer. */
function HeaderButton(props: {
  testID: string;
  icon: IconName;
  label: string;
  tooltip: string;
  round?: boolean;
  /** Its menu is open. */
  open?: boolean;
  color: string;
  hoverColor: string;
  onPress?: () => void;
}): JSX.Element {
  const pointed = signal(false);
  return (
    <Button
      testID={props.testID}
      desktop={WINDOW_NO_DRAG_DESKTOP}
      accessibilityLabel={props.label}
      tooltip={beatriceTooltip(props.tooltip, undefined, "bottom")}
      onPress={props.onPress}
      onMouseEnter={() => pointed.set(true)}
      onMouseLeave={() => pointed.set(false)}
      hoverStyle={{ backgroundColor: props.hoverColor }}
      style={{
        width: 28,
        height: 28,
        flexShrink: 0,
        borderRadius: props.round ? RADIUS.full : RADIUS.md,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.open ? props.hoverColor : "transparent",
      }}
    >
      <Icon name={props.icon} size={15} color={pointed() || props.open ? themeColor("text-primary", activeTheme().tokens.textPrimary) : props.color} />
    </Button>
  );
}

export function SoloSessionMoreMenu(props: { onStartRename: () => void; onDeleteSession: () => void }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);
  const parentOf = (id: string, fork?: { parentSessionId?: string | null } | null) => sessionLineageMap()[id]?.parentSessionId ?? fork?.parentSessionId;
  const hasFamily = () => {
    const task = activeSession();
    if (!task) return false;
    return Boolean(parentOf(task.id, task.forkOrigin)) || sessions().some((other) => parentOf(other.id, other.forkOrigin) === task.id);
  };
  /** Nothing was said yet: there is nothing to pin, archive or open elsewhere. */
  const empty = () => Boolean(activeSession()?.ephemeralDraft) && !messagesBySession()[activeSession()!.id]?.length;
  const ordinary = () => !activeSession()?.archived && !empty();

  const item = (testID: string, label: () => string, onSelect: () => void, disabled?: () => boolean) => (
    <AppMenuItem
      testID={testID}
      label={label()}
      disabled={disabled?.()}
      itemStyle={{ height: 32, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.lg }}
      labelStyle={{ fontSize: FONT.sm, fontWeight: "400" }}
      onSelect={onSelect}
    />
  );

  function archive(id: string, title: string, archived: boolean): void {
    if (!archiveSoloSession(id, archived)) return;
    showToast({ title: tr(archived ? "toast.sessionArchived" : "toast.sessionRestored"), description: title, tone: "info" });
  }

  async function copyLink(id: string): Promise<void> {
    const copied = (await copyTextToClipboard(buildSessionDeepLink(id))).ok;
    showToast({ title: tr(`chat.messageActionBar.${copied ? "linkCopied" : "copyLinkFailed"}`), tone: copied ? "success" : "warning" });
  }

  return (
    <If when={activeSession()}>
      {(task) => (
        <View desktop={WINDOW_NO_DRAG_DESKTOP} style={{ flexShrink: 0 }}>
          <AppMenu
            testID="solo-session-more-menu"
            open={open()}
            onOpenChange={({ open: next }) => open.set(next)}
            placement="bottom"
            align="start"
            offset={4}
            popupStyle={{
              minWidth: 128,
              padding: SPACE["1"],
              borderRadius: RADIUS.xl,
              gap: 0,
              borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
              backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
            }}
            trigger={
              <HeaderButton
                testID="solo-session-more-btn"
                icon="more-horizontal"
                label={tr("ccAgent.sessionHeader.moreActions")}
                tooltip={tr("ccAgent.sessionHeader.moreActions")}
                open={open()}
                color={themeColor("cmd-palette-item-meta", tokens().textTertiary)}
                hoverColor={themeColor("titlebar-button-hover", tokens().surfaceHover)}
              />
            }
          >
            <If when={ordinary()}>{item("solo-menu-pin", () => tr(`solo.menu.${task().pinned ? "unpin" : "pin"}`), () => togglePinSession(task().id))}</If>
            {item("solo-menu-rename", () => tr("solo.menu.rename"), props.onStartRename)}
            <If when={task().archived}>{item("solo-menu-restore", () => tr("solo.menu.restore"), () => archive(task().id, task().title, false))}</If>
            <If when={ordinary()}>
              <AppMenuSeparator />
            </If>
            {item("solo-menu-copy-link", () => tr("solo.menu.copyLink"), () => void copyLink(task().id))}
            <If when={ordinary()}>{item("solo-menu-open-window", () => tr("solo.menu.openInNewWindow"), () => openSoloSessionInNewWindow(task().id))}</If>
            <If when={!empty() && hasFamily()}>{item("solo-menu-branch-tree", () => tr("ccAgent.sidebar.sessionMenu.sessionBranches"), () => branchTreeModalOpen.set(true))}</If>
            <If when={ordinary() && task().engine === "codex"}>{item("solo-menu-compact", () => tr("solo.menu.compact"), compactSession, isStreaming)}</If>
            <AppMenuSeparator />
            <If when={ordinary()}>{item("solo-menu-archive", () => tr("solo.menu.archive"), () => archive(task().id, task().title, true))}</If>
            {item("solo-menu-delete", () => tr("solo.menu.delete"), props.onDeleteSession)}
          </AppMenu>
        </View>
      )}
    </If>
  );
}

/** The symbol of the task's project; a press opens the dialog that changes it. Nothing for conversations without a project. */
function ProjectButton(props: { workspace: SoloWorkspaceItem | null | undefined }): JSX.Element {
  const editing = signal(false);
  const project = () => (props.workspace && props.workspace.rootUri !== "awb://default" ? props.workspace : null);
  return (
    <If when={project()}>
      {(workspace) => (
        <>
          <HeaderButton
            testID="solo-workdir-browse-btn"
            icon={projectSymbol(projectAppearanceById()[workspace().id]?.icon)}
            label={tr("ccAgent.sidebar.projectAppearance.title")}
            tooltip={getProjectDisplayName(workspace())}
            round
            color={themeColor("titlebar-icon", activeTheme().tokens.textSecondary)}
            hoverColor={themeColor("surface-hover", activeTheme().tokens.surfaceHover)}
            onPress={() => editing.set(true)}
          />
          <ProjectAppearanceDialog workspace={() => (editing() ? workspace() : null)} onClose={() => editing.set(false)} />
        </>
      )}
    </If>
  );
}

export function SoloHeaderWorkdirButtons(): JSX.Element {
  const hasBranch = () => Boolean(reviewEvidence().isGitRepo && (reviewEvidence().branch || reviewEvidence().headOid));
  return (
    <>
      <ProjectButton workspace={activeWorkspace()} />
      <If when={hasBranch()}>
        <View style={{ marginLeft: SPACE["1.5"], flexShrink: 1, minWidth: 0 }}>
          <BranchSwitcher testID="solo-header-branch-btn" header />
        </View>
      </If>
      <If when={activeSession()}>
        {(task) => (
          <>
            <If when={hasBranch() ? "" : pullRequestBranch(task())}>{(branch) => <BranchOfPullRequest name={branch()} />}</If>
            <PullRequestChips task={task()} />
          </>
        )}
      </If>
    </>
  );
}

/** It is not of this folder: there is nothing to switch. */
function BranchOfPullRequest(props: { name: string }): JSX.Element {
  const color = () => themeColor("cmd-palette-item-meta", activeTheme().tokens.textTertiary);
  return (
    <View
      testID="solo-header-pr-branch"
      desktop={WINDOW_NO_DRAG_DESKTOP}
      tooltip={beatriceTooltip(trVars("ccAgent.gitContext.branchTooltip", { branch: props.name }), undefined, "bottom")}
      style={{ flexShrink: 1, minWidth: 0, maxWidth: 176, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["1.5"] }}
    >
      <Icon name="git-branch" size={12} color={color()} />
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: color(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.name}</Text>
    </View>
  );
}
