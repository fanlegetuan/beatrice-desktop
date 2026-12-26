/**
 * [INPUT]:  The tree of the open project or of another folder (`filesTreeStore`), Git status, and what the file tab does with files.
 * [OUTPUT]: The project tree beside or above the file tab's content: name and tools, filter by name, the tree with
 *           its context menu, and search in file contents.
 * [POS]:    `src/features/right-sidebar/files/`. Upstream: `FileBrowserBody.tsx` (`TreeHeader`) with
 *           `features/cc-agent/workdir-browse/{FileTreeView,FilterResultList,search/SearchPanel}.tsx`.
 */
import { Scroll, Text, View, computed, effect, signal, untracked, type JSX, type ScrollRef, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { Icon, type IconName } from "../../../components/Icon";
import { AppMenu, AppMenuItem, AppMenuSeparator, beatriceTooltip } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { gitStatusFiles, reviewEvidence, workFolder } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import {
  collapseTree,
  ensureTreeLoaded,
  projectFilePaths,
  refreshTree,
  toggleTreeDir,
  treeOf,
  type TreeFolder,
} from "../../../state/filesTreeStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import type { WorkspaceFsEntry, WorkspaceGrepMatch } from "../../../transport/types";
import { pickFileTypeIconName } from "./fileBrowserViewsModel";
import { stay } from "../../../state/windowState";
import {
  FILTER_RESULT_LIMIT,
  TREE_INDENT,
  TREE_ROW_HEIGHT,
  ancestorDirs,
  baseName,
  filterFilePaths,
  flattenTree,
  gitMarks,
  groupMatchesByFile,
  parentDir,
  type FileTreeRow,
  type GitMark,
} from "./fileTreeModel";

/** Rows drawn at first and with each "show more"; a dependency folder can hold thousands. */
const ROW_PAGE = 400;

export type TreeSearch = {
  query: string;
  status: "idle" | "searching" | "done" | "error";
  matches: readonly WorkspaceGrepMatch[];
};

export type NewEntryKind = "dir" | "file";

export interface FileTreePaneProps {
  /** Instead of the open project; Git marks are only known for that one. */
  folder?: TreeFolder;
  /** False where the server cannot search in files. */
  canSearch?: boolean;
  /** The open file, or the folder being shown. */
  selectedPath: string;
  search: TreeSearch | null;
  onSearchChange: (query: string) => void;
  onSearchSubmit: () => void;
  onToggleSearch: () => void;
  searchInputRef?: (node: ViewRef | null) => void;
  creating: NewEntryKind | null;
  createName: string;
  onCreateNameChange: (name: string) => void;
  onStartCreate: (kind: NewEntryKind | null) => void;
  onCreate: () => void;
  renaming: string | null;
  renameName: string;
  onRenameNameChange: (name: string) => void;
  onStartRename: (path: string | null) => void;
  onRename: () => void;
  onUpload: () => void;
  /** Reads again what the tab shows besides the tree. */
  onRefresh: () => Promise<void>;
  onOpenRoot: () => void;
  onOpenDir: (path: string) => void;
  onOpenFile: (path: string) => void;
  onCopyPath: (path: string, absolute: boolean) => void;
  onDownload: (path: string) => void;
  onDelete: (entry: WorkspaceFsEntry) => void;
}

export function FileTreePane(props: FileTreePaneProps) {
  const tokens = () => activeTheme().tokens;
  const filter = signal("");
  const filterFiles = signal<readonly string[] | null>(null);
  const filterFailed = signal(false);
  const changesOnly = signal(false);
  const refreshing = signal(false);
  const rowLimit = signal(ROW_PAGE);
  let scroll: ScrollRef | null = null;
  /** The selected path already scrolled to, or picked here in the first place. */
  let revealed = "";

  const text = () => themeColor("text-primary", tokens().textPrimary);
  const muted = () => themeColor("cmd-palette-item-meta", tokens().textTertiary);
  const folder = () => props.folder ?? workFolder();
  const tree = () => treeOf(folder());
  const marks = computed(() => (props.folder ? new Map<string, GitMark>() : gitMarks(reviewEvidence())));
  const markedDirs = computed(() => new Set([...marks().keys()].flatMap(ancestorDirs)));
  const canFilterChanges = () => !props.folder && (reviewEvidence().isGitRepo || gitStatusFiles().length > 0);
  const showsChanges = () => changesOnly() && canFilterChanges();
  const rows = computed(() => flattenTree(tree().entries, new Set(tree().expanded), showsChanges() ? marks() : undefined));
  const filterHits = computed(() => filterFilePaths(filter(), filterFiles() ?? []));

  effect(() => {
    // Another project, or another worktree of it, has a tree of its own.
    void folder()?.rootUri;
    untracked(() => {
      filter.set("");
      rowLimit.set(ROW_PAGE);
      void ensureTreeLoaded(folder());
    });
  });

  effect(() => {
    if (!filter().trim()) return;
    filterFailed.set(false);
    projectFilePaths(folder()).then(
      (files) => filterFiles.set(files),
      (err) => {
        reportSilentError("filesTree.projectFiles", err);
        filterFailed.set(true);
      },
    );
  });

  // Bring what was opened elsewhere into view, once its folders have been read.
  effect(() => {
    const path = props.selectedPath;
    if (!path) return;
    const index = rows().findIndex((row) => row.entry.path === path);
    if (index < 0 || path === revealed) return;
    revealed = path;
    if (index >= rowLimit()) rowLimit.set(index + ROW_PAGE);
    setTimeout(() => {
      try {
        scroll?.scrollTo({ y: Math.max(0, index * (TREE_ROW_HEIGHT + 1) - 60), animated: false });
      } catch {
        // The pane closed meanwhile.
      }
    }, 0);
  });
  async function refresh(): Promise<void> {
    if (refreshing()) return;
    refreshing.set(true);
    try {
      await stay(Promise.all([refreshTree(folder()), props.onRefresh()]));
    } finally {
      refreshing.set(false);
    }
  }

  function openRow(path: string, isDir: boolean): void {
    // What the user picked in the tree is in view already.
    revealed = path;
    if (isDir) props.onOpenDir(path);
    else props.onOpenFile(path);
  }

  function openContextMenu(entry: WorkspaceFsEntry, at?: { x: number; y: number }): void {
    const isDir = entry.type === "dir";
    void Menu.popup(
      [
        {
          label: tr(isDir ? "ccAgent.workdirBrowse.treeMenu.copyFolderPath" : "ccAgent.workdirBrowse.treeMenu.copyFilePath"),
          onSelect: () => props.onCopyPath(entry.path, true),
        },
        {
          label: tr("ccAgent.workdirBrowse.treeMenu.copyRelativePath"),
          onSelect: () => props.onCopyPath(entry.path, false),
        },
        ...(isDir
          ? []
          : [{ label: tr("ccAgent.workdirBrowse.treeMenu.download"), onSelect: () => props.onDownload(entry.path) }]),
        { label: tr("ccAgent.workdirBrowse.treeMenu.rename"), onSelect: () => props.onStartRename(entry.path) },
        { label: tr("common.delete"), onSelect: () => props.onDelete(entry) },
      ],
      at,
    ).catch((err) => reportSilentError("filesTree.contextMenu", err));
  }

  const ToolButton = (button: {
    testID: string;
    icon: IconName;
    label: string;
    active?: boolean;
    disabled?: boolean;
    onPress?: () => void;
  }): JSX.Element => (
    <Button
      testID={button.testID}
      accessibilityLabel={button.label}
      accessibilityState={{ selected: button.active }}
      tooltip={beatriceTooltip(button.label)}
      disabled={button.disabled}
      onPress={button.onPress}
      hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
      style={{
        width: 22,
        height: 22,
        borderRadius: RADIUS.md,
        alignItems: "center",
        justifyContent: "center",
        opacity: button.disabled ? 0.45 : 1,
        backgroundColor: button.active ? themeColor("sidebar-item-active", tokens().sidebarItemActive) : "transparent",
      }}
    >
      <Icon name={button.icon} size={14} color={themeColor("sidebar-action-icon", tokens().textSecondary)} />
    </Button>
  );

  const note = (message: string, testID?: string): JSX.Element => (
    <Text testID={testID} style={{ padding: SPACE["3"], fontSize: FONT.xs, color: muted() }}>
      {message}
    </Text>
  );

  const NameInput = (input: {
    testID: string;
    submitTestID: string;
    value: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    onCancel: () => void;
  }): JSX.Element => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["3"], paddingTop: SPACE["2"] }}>
      <Input
        autoCorrect={false}
        testID={input.testID}
        autoFocus
        value={input.value}
        placeholder={tr("rsb.files.namePrompt")}
        onChange={({ value }) => input.onChange(value)}
        onSubmit={input.onSubmit}
        style={{
          flex: 1,
          minWidth: 0,
          height: 28,
          paddingHorizontal: SPACE["2"],
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: themeColor("focus-ring", tokens().accentBg),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          fontSize: FONT.xs,
          color: text(),
          placeholderColor: themeColor("text-placeholder", tokens().textTertiary),
        }}
      />
      <ToolButton testID={input.submitTestID} icon="check" label={tr("common.confirm")} onPress={input.onSubmit} />
      <ToolButton testID={`${input.testID}-cancel`} icon="x" label={tr("common.cancel")} onPress={input.onCancel} />
    </View>
  );

  const fileButton = (path: string, extra: JSX.Element, testID: string): JSX.Element => (
    <Button
      testID={testID}
      tooltip={beatriceTooltip(path)}
      onPress={() => openRow(path, false)}
      hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
      style={{
        minHeight: TREE_ROW_HEIGHT,
        paddingHorizontal: SPACE["2"],
        paddingVertical: SPACE["1"],
        borderRadius: RADIUS.md,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1.5"],
      }}
    >
      {extra}
    </Button>
  );

  const line = (value: string, color: string, size: number = FONT["13"]): JSX.Element => (
    <Text style={{ fontSize: size, color, numberOfLines: 1, textOverflow: "ellipsis" }}>{value}</Text>
  );

  return (
    <View testID="rsb-files-tree" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["2"],
          paddingTop: SPACE["2"],
          paddingBottom: SPACE["1"],
          paddingLeft: SPACE["3"],
          paddingRight: SPACE["2"],
        }}
      >
        <Button testID="rsb-tree-root" onPress={props.onOpenRoot} style={{ flexShrink: 1, minWidth: 0 }}>
          <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: text(), numberOfLines: 1, textOverflow: "ellipsis" }}>
            {folder()?.name ?? "/"}
          </Text>
        </Button>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 }}>
          <If
            when={props.search !== null}
            else={
              <>
                <If when={props.canSearch !== false}>
                  <ToolButton
                    testID="rsb-tree-search-btn"
                    icon="search"
                    label={tr("ccAgent.workdirBrowse.searchPanel.searchFiles")}
                    onPress={props.onToggleSearch}
                  />
                </If>
                <ToolButton
                  testID="rsb-tree-collapse-btn"
                  icon="chevrons-down-up"
                  label={tr("ccAgent.workdirBrowse.treeAction.collapseAll")}
                  onPress={() => collapseTree(folder())}
                />
                <AppMenu
                  align="end"
                  trigger={
                    <ToolButton
                      testID="rsb-files-upload-menu"
                      icon="upload"
                      label={tr("ccAgent.workdirBrowse.treeAction.upload")}
                    />
                  }
                >
                  <AppMenuItem
                    testID="rsb-files-upload-btn"
                    icon="upload"
                    label={tr("ccAgent.workdirBrowse.treeMenu.uploadFiles")}
                    onSelect={props.onUpload}
                  />
                  <AppMenuSeparator />
                  <AppMenuItem
                    testID="rsb-files-new-file"
                    icon="file-plus"
                    label={tr("ccAgent.workdirBrowse.treeMenu.newFile")}
                    onSelect={() => props.onStartCreate("file")}
                  />
                  <AppMenuItem
                    testID="rsb-files-new-folder"
                    icon="folder-plus"
                    label={tr("ccAgent.workdirBrowse.treeMenu.newFolder")}
                    onSelect={() => props.onStartCreate("dir")}
                  />
                </AppMenu>
                <If when={canFilterChanges()}>
                  <ToolButton
                    testID="rsb-tree-changes-btn"
                    icon="list-filter"
                    label={tr( changesOnly() ? "ccAgent.workdirBrowse.treeAction.showAllFiles" : "ccAgent.workdirBrowse.treeAction.showChangesOnly", )}
                    active={changesOnly()}
                    onPress={() => changesOnly.set(!changesOnly())}
                  />
                </If>
                <ToolButton
                  testID="rsb-files-refresh-btn"
                  icon="refresh-cw"
                  label={tr("ccAgent.workdirBrowse.treeAction.refresh")}
                  disabled={refreshing()}
                  onPress={() => void refresh()}
                />
              </>
            }
          >
            <ToolButton
              testID="rsb-files-grep-clear"
              icon="x"
              label={tr("ccAgent.workdirBrowse.searchPanel.exit")}
              onPress={props.onToggleSearch}
            />
          </If>
        </View>
      </View>

      <If when={props.creating}>
        {(kind) =>
          <NameInput
            testID="rsb-files-mkdir-input"
            submitTestID={kind() === "dir" ? "rsb-files-mkdir-btn" : "rsb-files-newfile-btn"}
            value={props.createName}
            onChange={props.onCreateNameChange}
            onSubmit={props.onCreate}
            onCancel={() => props.onStartCreate(null)}
          />
        }
      </If>
      <If when={props.renaming !== null}>
        <NameInput
          testID="rsb-file-rename-input"
          submitTestID="rsb-file-rename-submit"
          value={props.renameName}
          onChange={props.onRenameNameChange}
          onSubmit={props.onRename}
          onCancel={() => props.onStartRename(null)}
        />
      </If>

      <View style={{ paddingHorizontal: SPACE["3"], paddingTop: SPACE["1"] }}>
        <View
          style={{
            height: 28,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1.5"],
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          }}
        >
          <Icon name="search" size={12} color={themeColor("sidebar-action-icon", tokens().textTertiary)} />
          <Input
            autoCorrect={false}
            testID={props.search ? "rsb-files-grep-input" : "rsb-tree-filter-input"}
            ref={(node) => props.searchInputRef?.(node)}
            value={props.search ? props.search.query : filter()}
            placeholder={tr(
              props.search ? "ccAgent.workdirBrowse.searchPanel.placeholderSearch" : "rightSidebar.fileBrowser.filterPlaceholder",
            )}
            onChange={({ value }) => {
              if (props.search) props.onSearchChange(value);
              else filter.set(value);
            }}
            onSubmit={() => {
              if (props.search) props.onSearchSubmit();
            }}
            style={{
              flex: 1,
              minWidth: 0,
              height: 24,
              borderWidth: 0,
              paddingHorizontal: 0,
              paddingVertical: 0,
              backgroundColor: "transparent",
              fontSize: FONT.xs,
              color: text(),
              placeholderColor: themeColor("text-placeholder", tokens().textTertiary),
            }}
          />
          <If when={!props.search && Boolean(filter())}>
            <ToolButton
              testID="rsb-tree-filter-clear"
              icon="x"
              label={tr("rightSidebar.fileBrowser.filterClear")}
              onPress={() => filter.set("")}
            />
          </If>
        </View>
      </View>

      <Scroll
        ref={(node) => {
          scroll = node;
        }}
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{ paddingHorizontal: SPACE["1"], paddingTop: SPACE["2"], paddingBottom: SPACE["12"], gap: 1 }}
      >
        <If when={props.search !== null} else={<If when={Boolean(filter().trim())} else={treeRows()}>{filterRows()}</If>}>
          {searchRows()}
        </If>
      </Scroll>
    </View>
  );

  function treeRows(): JSX.Element {
    return (
      <View style={{ gap: 1 }}>
        <If when={rows().length === 0}>
          <If
            when={tree().error}
            else={note(tr(tree().entries[""] ? "ccAgent.workdirBrowse.treeEmpty" : "ccAgent.workdirBrowse.treeLoading"))}
          >
            {(error) => note(`${tr("rightSidebar.fileBrowser.loadFailed")}：${error()}`, "rsb-tree-error")}
          </If>
        </If>
        <Each of={rows().slice(0, rowLimit())} key={(row) => row.entry.path}>
          {(row) => <TreeRow row={row()} />}
        </Each>
        <If when={rows().length > rowLimit()}>
          <Button
            testID="rsb-tree-more"
            onPress={() => rowLimit.set(rowLimit() + ROW_PAGE)}
            style={{ height: TREE_ROW_HEIGHT, justifyContent: "center", alignItems: "center" }}
          >
            {line(`${tr("files.showMoreEntries")} (+${rows().length - rowLimit()})`, muted(), FONT.xs)}
          </Button>
        </If>
      </View>
    );
  }

  function TreeRow(rowProps: { row: FileTreeRow }): JSX.Element {
    const entry = () => rowProps.row.entry;
    const isDir = () => entry().type === "dir";
    const selected = () => props.selectedPath === entry().path;
    const mark = () => (isDir() ? undefined : marks().get(entry().path));
    const markColor = (value: GitMark | undefined) =>
      value === "D"
        ? tokens().destructive
        : value === "M" || value === "R"
          ? themeColor("warning-fg", tokens().warning)
          : tokens().success;
    return (
      <Button
        testID={`rsb-tree-row-${entry().path}`}
        accessibilityState={{ selected: selected(), ...(isDir() ? { expanded: rowProps.row.expanded } : {}) }}
        onPress={() => openRow(entry().path, isDir())}
        onContextMenu={(e) => openContextMenu(entry(), e.pagePosition)}
        hoverStyle={{
          backgroundColor: selected()
            ? themeColor("sidebar-item-active", tokens().sidebarItemActive)
            : themeColor("sidebar-item-hover", tokens().surfaceHover),
        }}
        style={{
          height: TREE_ROW_HEIGHT,
          paddingLeft: rowProps.row.depth * TREE_INDENT,
          paddingRight: SPACE["2"],
          borderRadius: RADIUS.md,
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: selected() ? themeColor("sidebar-item-active", tokens().sidebarItemActive) : "transparent",
        }}
      >
        <If when={isDir()} else={<View style={{ width: 28 }} />}>
          <Button
            testID={`rsb-tree-toggle-${entry().path}`}
            accessibilityLabel={entry().name}
            onPress={() => void toggleTreeDir(entry().path, folder())}
            hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
            style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
          >
            <Icon
              name={tree().loading.includes(entry().path) ? "loader" : rowProps.row.expanded ? "chevron-down" : "chevron-right"}
              size={12}
              color={muted()}
            />
          </Button>
        </If>
        <Icon
          name={isDir() ? (rowProps.row.expanded ? "folder-open" : "folder") : pickFileTypeIconName(entry().name, entry().type)}
          size={14}
          color={selected() ? text() : muted()}
        />
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            marginLeft: SPACE["1.5"],
            fontSize: FONT["13"],
            fontWeight: selected() ? WEIGHT.medium : WEIGHT.normal,
            color: mark() ? markColor(mark()) : text(),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {entry().name}
        </Text>
        <If when={mark()}>
          {(value) => (
            <Text style={{ fontSize: FONT["11"], fontFamily: FONT_CODE, fontWeight: WEIGHT.semibold, color: markColor(value()) }}>
              {value()}
            </Text>
          )}
        </If>
        <If when={isDir() && markedDirs().has(entry().path)}>
          <View
            style={{ width: 6, height: 6, borderRadius: 3, opacity: 0.6, backgroundColor: themeColor("warning-fg", tokens().warning) }}
          />
        </If>
      </Button>
    );
  }

  function filterRows(): JSX.Element {
    return (
      <View style={{ gap: 1 }}>
        <If when={filterHits().length === 0}>
          {note(
            tr(
              filterFailed()
                ? "rightSidebar.fileBrowser.filterIndexFailed"
                : filterFiles() === null
                  ? "rightSidebar.fileBrowser.filterIndexing"
                  : "rightSidebar.fileBrowser.filterNoMatch",
            ),
          )}
        </If>
        <Each of={filterHits()} key={(path) => path}>
          {(path) =>
            fileButton(
              path(),
              <>
                <Icon name={pickFileTypeIconName(baseName(path()), "file")} size={14} color={muted()} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  {line(baseName(path()), text(), FONT.sm)}
                  <If when={parentDir(path())}>{(dir) => line(dir(), muted(), FONT["10"])}</If>
                </View>
              </>,
              `rsb-tree-hit-${path()}`,
            )
          }
        </Each>
        <If when={filterHits().length >= FILTER_RESULT_LIMIT}>
          {note(trVars("rightSidebar.fileBrowser.filterTruncated", { limit: FILTER_RESULT_LIMIT }))}
        </If>
      </View>
    );
  }

  function searchRows(): JSX.Element {
    const groups = () => groupMatchesByFile(props.search?.matches ?? []);
    const summary = () => {
      const search = props.search;
      if (!search || !search.query.trim() || search.status === "idle") return tr("ccAgent.workdirBrowse.searchPanel.empty");
      if (search.status === "searching") return tr("ccAgent.workdirBrowse.searchPanel.searching");
      if (search.status === "error") return tr("ccAgent.workdirBrowse.searchPanel.failed");
      return search.matches.length === 0
        ? tr("ccAgent.workdirBrowse.searchPanel.noResults")
        : trVars("ccAgent.workdirBrowse.searchPanel.summary", { count: search.matches.length, files: groups().length });
    };
    return (
      <View testID="rsb-files-grep-results" style={{ gap: 1 }}>
        <Text
          testID="rsb-files-grep-summary"
          style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: muted() }}
        >
          {summary()}
        </Text>
        <Each of={groups()} key={(group) => group.path}>
          {(group) => (
            <View style={{ gap: 1 }}>
              {fileButton(
                group().path,
                <>
                  <Icon name={pickFileTypeIconName(baseName(group().path), "file")} size={14} color={muted()} />
                  <View style={{ flexShrink: 1, minWidth: 0 }}>{line(baseName(group().path), text())}</View>
                  <View style={{ flex: 1, minWidth: 0 }}>{line(parentDir(group().path), muted(), FONT["11"])}</View>
                  {line(String(group().matches.length), themeColor("text-secondary", tokens().textSecondary), FONT["11"])}
                </>,
                `rsb-grep-file-${group().path}`,
              )}
              <Each of={group().matches} key={(match, i) => `${match.line}:${i}`}>
                {(match) => (
                  <Button
                    testID={`rsb-grep-match-${match().path}:${match().line}`}
                    onPress={() => openRow(match().path, false)}
                    hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
                    style={{ height: 22, paddingLeft: 30, paddingRight: SPACE["2"], borderRadius: RADIUS.sm, justifyContent: "center" }}
                  >
                    {line(`${match().line}  ${match().text.trim()}`, themeColor("text-secondary", tokens().textSecondary), FONT.xs)}
                  </Button>
                )}
              </Each>
            </View>
          )}
        </Each>
      </View>
    );
  }
}
