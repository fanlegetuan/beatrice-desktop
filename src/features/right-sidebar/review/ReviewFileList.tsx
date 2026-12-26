/**
 * [INPUT]:  The files under review and which of them are open.
 * [OUTPUT]: One row per file with its patch below when open, the tree of the files beside them, and the buttons for
 *           all files at the bottom.
 * [POS]:    `src/features/right-sidebar/review/`. Upstream: `ReviewTabBody.tsx` (`DiffList`, `FileRow`,
 *           `ReviewFileTreeSidebar`, `BatchActionPill`).
 */
import { Scroll, Text, View, effect, signal, untracked, type JSX, type ScrollRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { beatriceTooltip } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import {
  connectionMode,
  credentials,
  ensureRightSidebarVisible,
  openWorkspaceFile,
  refreshCurrentCredentials,
  workFolder,
} from "../../../state/appStore";
import { diffIgnoreWhitespace, diffViewMode, diffWordDiff, diffWordWrap } from "../../../state/gitReviewActions";
import { loadPatch, patchOf } from "../../../state/reviewStore";
import { themeShadow } from "../../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { CenteredState } from "../CenteredState";
import { pickFileTypeIconName } from "../files/fileBrowserViewsModel";
import { ChangeCounts, IconButton, Line, SearchBox, Spinner, ink } from "../PanelKit";
import { MarkdownDiffPreview } from "./MarkdownDiffPreview";
import { PlainUnifiedDiff, type HunkActionItem } from "./PlainUnifiedDiff";
import { getRichMarkdownPreviewEligibility, partialAllowed, type ReviewFileDiff } from "./reviewDiffModel";
import { filterFiles, treeRows, type ReviewFile } from "./reviewFiles";
import { changeFiles, changeHunk, isReviewBusy, reviewPending, type ReviewAction } from "./reviewOperations";
import { loadReviewImagePreview, loadReviewMarkdownPreview } from "./reviewPreviewLoaders";

/** Rows drawn at first and with each "show more". */
const FILE_PAGE = 200;
const TREE_WIDTH = 220;
/** Narrower, the bottom buttons show their icons only. */
const FULL_BUTTONS_WIDTH = 420;

export interface FileJumpRequest {
  key: string;
  nonce: number;
}

export function ReviewFileList(props: {
  files: readonly ReviewFile[];
  isOpen: (key: string) => boolean;
  onToggle: (key: string) => void;
  jump: FileJumpRequest | null;
  onJump: (file: ReviewFile) => void;
  richPreview: boolean;
  width: number;
  showTree: boolean;
  /** Why nothing can be written, or an empty string. */
  blockedText: string;
  /** The files can be staged or unstaged at all; commits and branches are only looked at. */
  writable: boolean;
}): JSX.Element {
  const limit = signal(FILE_PAGE);
  const current = signal("");
  const tops = new Map<string, number>();
  let scroll: ScrollRef | null = null;

  effect(() => {
    const jump = props.jump;
    if (!jump) return;
    untracked(() => {
      const index = props.files.findIndex((file) => file.key === jump.key);
      if (index < 0) return;
      current.set(jump.key);
      if (index >= limit()) limit.set(index + FILE_PAGE);
    });
    // The row may only be laid out now, and its patch opens below it.
    setTimeout(() => {
      try {
        scroll?.scrollTo({ y: tops.get(jump.key) ?? 0, animated: false });
      } catch {
        // The panel closed meanwhile.
      }
    }, 30);
  });

  const stages = (): ReviewAction => (props.files[0]?.source === "staged" ? "unstage" : "stage");

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
      <View style={{ flex: 1, minWidth: 0, position: "relative" }}>
        <Scroll
          testID="right-sidebar-diff"
          ref={(node) => {
            scroll = node;
          }}
          style={{ flex: 1, minHeight: 0 }}
          contentStyle={{ paddingBottom: props.writable ? 56 : SPACE["4"] }}
        >
          <Each of={props.files.slice(0, limit())} key={(file) => file.key}>
            {(file, index) => (
              <View
                testID={`rsb-diff-file-card-${index()}`}
                onLayout={({ bounds }) => tops.set(file().key, bounds.origin.y)}
                style={{ minWidth: 0, borderBottomWidth: 1, borderColor: ink.border() }}
              >
                <FileRow
                  index={index()}
                  file={file()}
                  open={props.isOpen(file().key)}
                  onToggle={() => {
                    current.set(file().key);
                    props.onToggle(file().key);
                  }}
                  writable={props.writable}
                  blockedText={props.blockedText}
                />
                <If when={props.isOpen(file().key)}>
                  <FileBody
                    file={file()}
                    richPreview={props.richPreview}
                    writable={props.writable}
                    blockedText={props.blockedText}
                  />
                </If>
              </View>
            )}
          </Each>
          <If when={props.files.length > limit()}>
            <Button
              testID="rsb-diff-more-files"
              onPress={() => limit.set(limit() + FILE_PAGE)}
              hoverStyle={{ backgroundColor: ink.hover() }}
              style={{ height: 36, alignItems: "center", justifyContent: "center" }}
            >
              <Text style={{ fontSize: FONT.xs, color: ink.secondary() }}>
                {trVars("rightSidebar.review.fileJump.more_other", { count: props.files.length - limit() })}
              </Text>
            </Button>
          </If>
        </Scroll>
        <If when={props.writable && props.files.length > 0}>
          <View
            style={{ pointerEvents: "box-none", position: "absolute", left: 0, right: 0, bottom: SPACE["3"], alignItems: "center" }}
          >
            <View
              testID="rsb-diff-batch"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1"],
                padding: SPACE["1"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: ink.border(),
                backgroundColor: ink.elevated(),
                boxShadow: themeShadow("menu"),
              }}
            >
              <If when={stages() === "stage"}>
                <BatchButton
                  testID="rsb-diff-discard-all-btn"
                  action="discard"
                  files={props.files}
                  iconOnly={props.width < FULL_BUTTONS_WIDTH}
                  blockedText={props.blockedText}
                />
              </If>
              <BatchButton
                testID="rsb-diff-stage-all-btn"
                action={stages()}
                files={props.files}
                iconOnly={props.width < FULL_BUTTONS_WIDTH}
                blockedText={props.blockedText}
              />
            </View>
          </View>
        </If>
      </View>
      <If when={props.showTree}>
        <FileTree files={props.files} current={current()} onOpen={props.onJump} />
      </If>
    </View>
  );
}

const ACTION_ICONS = { stage: "plus", unstage: "minus", discard: "undo-2" } as const;

function blockedHint(blockedText: string): string | undefined {
  return blockedText ? trVars("rightSidebar.review.actions.disabledWriteGateWithReasons", { reasons: blockedText }) : undefined;
}

function BatchButton(props: {
  testID: string;
  action: ReviewAction;
  files: readonly ReviewFile[];
  iconOnly: boolean;
  blockedText: string;
}): JSX.Element {
  const pending = () => reviewPending() === `${props.action}:all`;
  const disabled = () => Boolean(props.blockedText) || isReviewBusy();
  const label = () => tr(`rightSidebar.review.actions.${props.action}All`);
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={label()}
      tooltip={props.blockedText || props.iconOnly ? beatriceTooltip(blockedHint(props.blockedText) ?? label()) : undefined}
      disabled={disabled()}
      onPress={() => void changeFiles(props.action, props.files, true)}
      hoverStyle={disabled() ? undefined : { backgroundColor: ink.hover() }}
      style={{
        height: 24,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1"],
        paddingHorizontal: SPACE["2"],
        borderRadius: RADIUS.full,
        opacity: disabled() ? 0.5 : 1,
      }}
    >
      <Spinner icon={pending() ? "loader-circle" : ACTION_ICONS[props.action]} size={12} spinning={pending()} color={ink.secondary()} />
      <If when={!props.iconOnly}>
        <Text style={{ fontSize: FONT["10"], fontWeight: WEIGHT.medium, color: ink.secondary() }}>{label()}</Text>
      </If>
    </Button>
  );
}

function Chip(props: { text: string }): JSX.Element {
  return (
    <View style={{ flexShrink: 0, borderRadius: RADIUS.full, backgroundColor: ink.chip(), paddingHorizontal: SPACE["2"], paddingVertical: 2 }}>
      <Text style={{ fontSize: FONT["10"], color: ink.secondary() }}>{props.text}</Text>
    </View>
  );
}

function FileRow(props: {
  index: number;
  file: ReviewFile;
  open: boolean;
  onToggle: () => void;
  writable: boolean;
  blockedText: string;
}): JSX.Element {
  const moved = () => (props.file.status === "renamed" || props.file.status === "copied" ? props.file.status : null);
  const action = (): ReviewAction => (props.file.source === "staged" ? "unstage" : "stage");
  const button = (kind: () => ReviewAction, testID: string) => (
    <IconButton
      testID={testID}
      icon={ACTION_ICONS[kind()]}
      iconSize={12}
      bordered
      label={tr(`rightSidebar.review.actions.${kind()}`)}
      disabled={Boolean(props.blockedText) || isReviewBusy()}
      disabledReason={blockedHint(props.blockedText)}
      spinning={reviewPending() === `${kind()}:${props.file.key}`}
      onPress={() => void changeFiles(kind(), [props.file])}
    />
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingRight: SPACE["3"] }}>
      <Button
        testID={`rsb-diff-file-toggle-${props.index}`}
        accessibilityState={{ expanded: props.open }}
        onPress={props.onToggle}
        hoverStyle={{ backgroundColor: ink.hover() }}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
          paddingLeft: SPACE["3"],
          paddingVertical: SPACE["2"],
        }}
      >
        <Icon name={props.open ? "chevron-down" : "chevron-right"} size={12} color={ink.tertiary()} />
        <Icon name={pickFileTypeIconName(props.file.path, "file")} size={14} color={ink.secondary()} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Line text={props.file.path.split("/").at(-1) ?? props.file.path} size={FONT["13"]} weight={WEIGHT.medium} />
          <Line
            text={moved() && props.file.oldPath ? `${props.file.oldPath} → ${props.file.path}` : props.file.path}
            size={FONT["10"]}
            color={ink.tertiary()}
          />
        </View>
        <If when={moved()}>{(kind) => <Chip text={tr(`rightSidebar.review.changeStatus.${kind()}`)} />}</If>
        <If when={props.file.kind !== "text"}>
          <Chip text={tr(`rightSidebar.review.status.${props.file.kind}`, props.file.kind)} />
        </If>
        <ChangeCounts additions={props.file.additions} deletions={props.file.deletions} />
      </Button>
      <If when={props.writable}>
        <View style={{ flexShrink: 0, flexDirection: "row", gap: SPACE["1"] }}>
          <If when={action() === "stage"}>{button(() => "discard", `rsb-diff-discard-file-${props.index}`)}</If>
          {button(action, `rsb-diff-stage-file-${props.index}`)}
        </View>
      </If>
    </View>
  );
}

/** A file's patch; read now if the list came without it. */
function FileBody(props: { file: ReviewFile; richPreview: boolean; writable: boolean; blockedText: string }): JSX.Element {
  const patch = () => patchOf(props.file);
  let opened = false;
  effect(() => {
    const { status } = patch();
    // Opening a file again is another try.
    if (status === "idle" || (status === "error" && !opened)) untracked(() => void loadPatch(props.file));
    opened = true;
  });
  return (
    <If
      when={patch().value}
      else={
        <View
          style={{
            margin: SPACE["3"],
            padding: SPACE["3"],
            gap: SPACE["1"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: ink.border(),
            backgroundColor: ink.surface(),
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
            <Spinner icon={patch().status === "error" ? "triangle-alert" : "refresh-cw"} size={16} spinning={patch().status !== "error"} />
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: ink.primary() }}>
              {tr(`rightSidebar.review.capped.${patch().status === "error" ? "fileLoadFailed" : "fileLoading"}`)}
            </Text>
          </View>
          <Text style={{ fontSize: FONT["11"], color: ink.tertiary() }}>{patch().error || props.file.path}</Text>
        </View>
      }
    >
      {(diff) => (
        <View style={{ minWidth: 0, paddingHorizontal: SPACE["3"], paddingBottom: SPACE["3"] }}>
          <Patch {...props} diff={diff()} />
        </View>
      )}
    </If>
  );
}

function Patch(props: {
  file: ReviewFile;
  diff: ReviewFileDiff;
  richPreview: boolean;
  writable: boolean;
  blockedText: string;
}): JSX.Element {
  const context = () => ({
    mode: connectionMode(),
    creds: credentials(),
    workdir: workFolder()?.rootUri ?? "",
    refreshToken: refreshCurrentCredentials,
  });
  const hunkActions = (): HunkActionItem[] => {
    // Lines left out for their whitespace are missing in the patch, so it would not apply.
    if (!props.writable || !partialAllowed(props.diff) || diffIgnoreWhitespace()) return [];
    const actions: ReviewAction[] = props.file.source === "staged" ? ["unstage"] : ["discard", "stage"];
    return actions.map((action) => ({
      label: tr(`rightSidebar.review.actions.${action}Hunk`),
      disabled: Boolean(props.blockedText) || isReviewBusy(),
      disabledTooltip: blockedHint(props.blockedText),
      icon: action === "discard" ? "revert" : action === "stage" ? "plus" : "minus",
      isPending: (hunk) => reviewPending() === `${action}:${props.file.key}:${hunk}`,
      onClick: (hunk) => void changeHunk(action, props.file, props.diff, hunk),
    }));
  };
  const notice = () => {
    if (!props.writable) return "";
    if (props.file.status === "renamed" || props.file.status === "copied") return tr("rightSidebar.review.renamePartialNotice");
    return props.file.status === "typechange" ? tr("rightSidebar.review.typechangePartialNotice") : "";
  };
  // Shows the working tree's or the index's file; a commit's is no longer there to read.
  const rich = () => !props.file.range && getRichMarkdownPreviewEligibility(props.diff, props.richPreview).canPreview;
  const plain = () => (
    <PlainUnifiedDiff
      diff={props.diff}
      viewMode={diffViewMode()}
      wordWrap={diffWordWrap()}
      wordDiff={diffWordDiff()}
      hunkActions={hunkActions()}
      loadImagePreview={props.file.range ? undefined : (diff) => loadReviewImagePreview(diff, context())}
      onOpenFile={(diff) => {
        ensureRightSidebarVisible("files");
        void openWorkspaceFile(diff.path);
      }}
    />
  );
  return (
    <View style={{ minWidth: 0, gap: SPACE["2"] }}>
      <If when={Boolean(notice())}>
        <Text
          style={{
            paddingHorizontal: SPACE["3"],
            paddingVertical: SPACE["2"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: ink.border(),
            backgroundColor: ink.surface(),
            fontSize: FONT.xs,
            color: ink.secondary(),
          }}
        >
          {notice()}
        </Text>
      </If>
      <If when={rich()} else={plain()}>
        <MarkdownDiffPreview
          diff={props.diff}
          loadMarkdownPreview={(diff) => loadReviewMarkdownPreview(diff, context())}
          fallback={plain()}
        />
      </If>
    </View>
  );
}

function FileTree(props: { files: readonly ReviewFile[]; current: string; onOpen: (file: ReviewFile) => void }): JSX.Element {
  const query = signal("");
  const collapsed = signal<ReadonlySet<string>>(new Set());
  const rows = () => treeRows(filterFiles(props.files, query()), query().trim() ? new Set() : collapsed());

  function toggle(dir: string): void {
    const next = new Set(collapsed());
    if (!next.delete(dir)) next.add(dir);
    collapsed.set(next);
  }

  return (
    <View
      testID="rsb-diff-git-status"
      style={{ width: TREE_WIDTH, flexShrink: 0, minHeight: 0, borderLeftWidth: 1, borderColor: ink.border() }}
    >
      <View style={{ padding: SPACE["2"], borderBottomWidth: 1, borderColor: ink.border() }}>
        <SearchBox
          testID="rsb-diff-tree-filter"
          value={query()}
          placeholder={tr("rightSidebar.review.fileTree.filterPlaceholder")}
          onChange={(value) => query.set(value)}
        />
      </View>
      <If
        when={rows().length > 0}
        else={<CenteredState icon="file-search" label={tr("rightSidebar.review.fileTree.empty")} />}
      >
        <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingVertical: SPACE["1"] }}>
          <Each of={rows()} key={(row) => `${row.type}:${row.id}`}>
            {(row) => {
              const file = () => {
                const shown = row();
                return shown.type === "file" ? shown.file : null;
              };
              return (
                <Button
                  testID={`rsb-diff-tree-${row().id}`}
                  tooltip={file() ? beatriceTooltip(file()!.path) : undefined}
                  onPress={() => {
                    const target = file();
                    if (target) props.onOpen(target);
                    else toggle(row().id);
                  }}
                  hoverStyle={{ backgroundColor: ink.hover() }}
                  style={{
                    height: 28,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1"],
                    paddingLeft: SPACE["2"] + row().depth * 12,
                    paddingRight: SPACE["2"],
                    backgroundColor: file() && row().id === props.current ? ink.chip() : "transparent",
                  }}
                >
                  <Icon
                    name={file() ? pickFileTypeIconName(file()!.path, "file") : collapsed().has(row().id) ? "chevron-right" : "chevron-down"}
                    size={12}
                    color={ink.tertiary()}
                  />
                  <Line
                    text={row().name}
                    weight={file() ? WEIGHT.normal : WEIGHT.medium}
                    color={file() && row().id === props.current ? ink.primary() : ink.secondary()}
                  />
                </Button>
              );
            }}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}
