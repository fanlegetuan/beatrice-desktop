/**
 * [INPUT]:  The work folder's branch and its local branches.
 * [OUTPUT]: The branch with a menu to switch to another one, to start a new one from here, or to look at the graph of all.
 *           While the task runs the branches can only be looked at.
 * [POS]:    `src/features/right-sidebar/review/`, also in the conversation's header.
 *           Upstream: `features/git/GitBranchSwitcher.tsx`, `cc-agent/GitContextBadge.tsx`.
 */
import { Scroll, Text, View, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon, type IconName } from "../../../components/Icon";
import { WINDOW_NO_DRAG_DESKTOP } from "../../../components/layout/windowDrag";
import { AppPopover, beatriceTooltip, requestConfirm, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import {
  activeSession,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  reviewEvidence,
  reviewRepoState,
  switchWorkspaceGitBranch,
  workFolder,
} from "../../../state/appStore";
import { commitReviewChangesAction } from "../../../state/gitReviewActions";
import { refreshWorktreeBranchesAction, worktreeBranchesList, worktreeBranchesLoading } from "../../../state/m3Store";
import { gitFolder, reviewWriteBlocks } from "../../../state/reviewStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { Line, SearchBox, Spinner, ink, menuPopupStyle } from "../PanelKit";
import { GitGraphDialog } from "./GitGraphDialog";
import { overwrittenPaths } from "./branchSwitchModel";
import { stay } from "../../../state/windowState";
import { messageOf } from "../../../utils/errors";

/** Paths named in the question before switching; the rest are counted. */
const NAMED_PATHS = 8;

export function branchLabel(): string {
  const { branch, headOid } = reviewEvidence();
  if (branch && !reviewRepoState()?.detached) return branch;
  return headOid ? trVars("rightSidebar.review.detachedHead", { oid: headOid.slice(0, 7) }) : tr("rightSidebar.review.branchUnknown");
}

/** `header`: in the conversation's title bar, where it is quieter. */
export function BranchSwitcher(props: { testID?: string; header?: boolean }): JSX.Element {
  const open = signal(false);
  const query = signal("");
  /** Where it goes to, shown before Git is done. */
  const switchingTo = signal("");
  const graphOpen = signal(false);
  const demo = () => connectionMode() === "demo";
  // A detached HEAD can still move to a branch; that is the way out of it.
  const blocked = (): string[] => {
    const folder = workFolder()?.rootUri ?? "";
    if (!demo() && (!folder.startsWith("awb://") || folder === "awb://default")) return [tr("rightSidebar.review.switcher.readOnly")];
    return reviewWriteBlocks()
      .filter((reason) => reason !== "detached" && reason !== "unborn")
      .map((reason) => tr(`rightSidebar.review.writeDisabledReasons.${reason}`));
  };
  const free = () => blocked().length === 0;
  const current = () => switchingTo() || reviewEvidence().branch;
  const branches = () => {
    const wanted = query().trim().toLowerCase();
    // Those of a folder on another server are not read.
    const known = demo() || gitFolder() ? worktreeBranchesList() : [current()].filter(Boolean);
    return known.filter((name) => name.toLowerCase().includes(wanted));
  };
  const quiet = () => (props.header ? themeColor("cmd-palette-item-meta", activeTheme().tokens.textTertiary) : ink.primary());

  function setOpen(next: boolean): void {
    open.set(next);
    query.set("");
    const folder = workFolder();
    if (next && folder && !demo()) {
      void refreshWorktreeBranchesAction("real", credentials(), folder.rootUri, refreshCurrentCredentials);
    }
  }

  async function switchTo(branch: string, create: boolean): Promise<boolean> {
    if (switchingTo() || !branch) return false;
    open.set(false);
    switchingTo.set(branch);
    try {
      const managed = activeSession()?.worktreeBranch;
      if (managed && managed === reviewEvidence().branch && branch !== managed) {
        const leaves = await stay(requestConfirm({
          testID: "confirm-dialog",
          title: tr("rightSidebar.review.switcher.leaveManagedTitle"),
          description: trVars("rightSidebar.review.switcher.leaveManagedDesc", { managed, branch }),
          confirmLabel: tr("rightSidebar.review.switcher.leaveManagedConfirm"),
          cancelLabel: tr("rightSidebar.review.discard.confirm.cancel"),
        }));
        if (!leaves) return true;
      }
      let result = await stay(switchWorkspaceGitBranch(branch, create));
      const paths = result.ok ? [] : overwrittenPaths(result.message);
      if (paths.length > 0) {
        const more = paths.length - NAMED_PATHS;
        const agreed = await stay(requestConfirm({
          testID: "confirm-dialog",
          title: tr("rightSidebar.review.switcher.blockedTitle"),
          description: trVars("rightSidebar.review.switcher.blockedDesc", {
            paths: paths.slice(0, NAMED_PATHS).join(", "),
            extraPaths: more > 0 ? trVars("rightSidebar.review.switcher.extraPaths", { count: more }) : "",
            branch,
          }),
          confirmLabel: tr("rightSidebar.review.switcher.blockedConfirm"),
          cancelLabel: tr("rightSidebar.review.discard.confirm.cancel"),
        }));
        const folder = workFolder();
        if (!agreed || !folder) return true;
        const saved = await stay(commitReviewChangesAction(`chore: checkpoint before switching to ${branch}`, true, {
          mode: connectionMode(),
          creds: credentials(),
          workdir: folder.rootUri,
          refreshToken: refreshCurrentCredentials,
        }));
        result = saved.ok ? await stay(switchWorkspaceGitBranch(branch, create)) : saved;
      }
      showToast({
        id: "git-branch-switch",
        title: result.ok
          ? trVars(`rightSidebar.review.switcher.toast.${create ? "createSuccess" : "switchSuccess"}`, { branchName: branch })
          : result.message,
        tone: result.ok ? "success" : "error",
      });
      return result.ok;
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
      return false;
    } finally {
      switchingTo.set("");
    }
  }

  async function createBranch(typed = ""): Promise<void> {
    open.set(false);
    const name = signal(typed);
    const agreed = await stay(requestConfirm({
      testID: "confirm-dialog",
      icon: "git-branch",
      title: tr("rightSidebar.review.switcher.createTitle"),
      description: tr("rightSidebar.review.switcher.createDesc"),
      confirmLabel: tr("rightSidebar.review.switcher.createConfirm"),
      cancelLabel: tr("rightSidebar.review.discard.confirm.cancel"),
      body: () => (
        <Input
          autoCorrect={false}
          testID="rsb-diff-branch-new-name"
          autoFocus
          value={name()}
          placeholder={tr("rightSidebar.review.switcher.createPlaceholder")}
          onChange={({ value }) => name.set(value)}
          style={{
            height: 32,
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: ink.border(),
            backgroundColor: ink.elevated(),
            fontSize: FONT.xs,
            color: ink.primary(),
            placeholderColor: ink.placeholder(),
          }}
        />
      ),
    }));
    const wanted = name().trim();
    // A name Git refuses can be corrected.
    if (agreed && wanted && !(await stay(switchTo(wanted, true)))) await stay(createBranch(wanted));
  }

  return (
    <>
      <AppPopover
        testID="rsb-diff-branch-popover"
        open={open()}
        onOpenChange={({ open: next }) => setOpen(next)}
        placement="bottom"
        align="start"
        style={{ flexShrink: 1, minWidth: 0 }}
        popupStyle={{ ...menuPopupStyle(288), padding: SPACE["2"] }}
        trigger={
          <Button
            testID={props.testID ?? "rsb-diff-branch-btn"}
            desktop={WINDOW_NO_DRAG_DESKTOP}
            accessibilityLabel={tr("rightSidebar.review.switcher.triggerAria")}
            tooltip={beatriceTooltip(tr(free() ? "rightSidebar.review.switcher.triggerAria" : "rightSidebar.review.graph.menuAction"), undefined, "bottom")}
            disabled={Boolean(switchingTo())}
            hoverStyle={{ backgroundColor: ink.hover() }}
            style={{
              height: props.header ? 20 : 24,
              maxWidth: 176,
              flexShrink: 1,
              minWidth: 0,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1"],
              paddingHorizontal: SPACE["1.5"],
              borderRadius: RADIUS.md,
            }}
          >
            <Icon name="git-branch" size={props.header ? 12 : 13} strokeWidth={1.5} color={ink.tertiary()} />
            <Line text={switchingTo() || branchLabel()} weight={WEIGHT.medium} color={quiet()} />
            <Icon name="chevron-down" size={12} color={ink.tertiary()} />
            <If when={switchingTo()}>
              <Spinner size={12} spinning />
            </If>
          </Button>
        }
      >
        <View>
          <SearchBox
            testID="rsb-diff-branch-search"
            autoFocus
            value={query()}
            placeholder={tr("rightSidebar.review.switcher.searchPlaceholder")}
            onChange={(value) => query.set(value)}
            onSubmit={() => {
              const [only, ...others] = branches();
              if (only && others.length === 0 && free() && only !== current()) void switchTo(only, false);
            }}
          />
          <View tooltip={free() ? undefined : beatriceTooltip(blocked().join("、"))} style={{ marginTop: SPACE["2"] }}>
            <Scroll style={{ maxHeight: 288 }}>
              <Each of={branches()} key={(name) => name}>
                {(name) => (
                  <PopoverRow
                    testID={`rsb-diff-branch-opt-${name()}`}
                    icon={name() === current() ? "check" : undefined}
                    label={name()}
                    chosen={name() === current()}
                    dim={!free()}
                    onPress={free() && name() !== current() ? () => void switchTo(name(), false) : undefined}
                  />
                )}
              </Each>
              <If when={branches().length === 0}>
                <If
                  when={worktreeBranchesLoading()}
                  else={<Text style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["4"], fontSize: FONT["11"], color: ink.tertiary() }}>{tr("rightSidebar.review.switcher.empty")}</Text>}
                >
                  <View style={{ alignItems: "center", paddingVertical: SPACE["6"] }}>
                    <Spinner size={16} spinning />
                  </View>
                </If>
              </If>
            </Scroll>
          </View>
          <If when={free()}>
            <PopoverRow testID="rsb-diff-branch-create" icon="plus" label={tr("rightSidebar.review.switcher.createAction")} apart onPress={() => void createBranch()} />
          </If>
          <If when={demo() || gitFolder()}>
            <PopoverRow
              testID="rsb-diff-branch-graph"
              icon="git-merge"
              label={tr("rightSidebar.review.graph.menuAction")}
              apart
              onPress={() => {
                open.set(false);
                graphOpen.set(true);
              }}
            />
          </If>
        </View>
      </AppPopover>
      <If when={graphOpen()}>
        <GitGraphDialog onClose={() => graphOpen.set(false)} />
      </If>
    </>
  );
}

function PopoverRow(props: {
  testID: string;
  icon?: IconName;
  label: string;
  chosen?: boolean;
  dim?: boolean;
  /** Below the branches. */
  apart?: boolean;
  onPress?: () => void;
}): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityState={{ checked: props.chosen, disabled: !props.onPress }}
      onPress={() => props.onPress?.()}
      hoverStyle={{ backgroundColor: props.chosen ? ink.chip() : themeColor("cmd-palette-item-hover", activeTheme().tokens.surfaceHover) }}
      style={{
        width: "100%",
        height: 32,
        flexShrink: 0,
        marginTop: props.apart ? SPACE["1"] : 0,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2"],
        paddingHorizontal: SPACE["2"],
        borderRadius: 6,
        backgroundColor: props.chosen ? ink.chip() : "transparent",
      }}
    >
      <View style={{ width: props.apart ? 12 : 16, height: 16, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
        <If when={props.icon}>{(icon) => <Icon name={icon()} size={12} color={ink.secondary()} />}</If>
      </View>
      <Line grow text={props.label} color={props.dim ? ink.tertiary() : ink.primary()} />
    </Button>
  );
}
