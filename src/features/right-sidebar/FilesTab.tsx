/**
 * [INPUT]:  `createFilesTabController` (`files/filesTabController.ts`), `FileTreePane`,
 *           `DirectoryContents`, `FilePreviewPane`.
 * [OUTPUT]: The file browser tab: a folder's contents or one open file, with the project tree above it when the tab
 *           is narrow and beside it when wide; opening, editing, saving, renaming, deleting, uploading, downloading.
 * [POS]:    Right sidebar Files tab view shell (`src/features/right-sidebar/FilesTab.tsx`). Upstream: `plugins/file-browser/FileBrowserBody.tsx`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Menu } from "nsh/desktop";
import { Icon, type IconName } from "../../components/Icon";
import { popoutTabIds, rightSidebarDetached } from "../../components/layout/sidebarWindowModel";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import {
  filesDirPath,
  filesEntries,
  filesLoadError,
  navigateFilesDir,
  openWorkspaceFile,
  refreshReviewEvidence,
  rightSidebarOpen,
  rightSidebarTab,
  selectedFileFetchingLarge,
  selectedFileLoadError,
  selectedFilePath,
  selectedFileReadOnlyReason,
  workFolder,
} from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { filesTreeOpen } from "../../state/filesTreeStore";
import { soloView } from "../../state/m3Store";
import { gitIgnoredPathsByWorkspace } from "../../state/p2NodeStore";
import { stay } from "../../state/windowState";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { FilePreviewPane, classifyFileKind } from "./FilePreviewPane";
import { DirectoryContents } from "./files/DirectoryContents";
import { FileTreePane } from "./files/FileTreePane";
import { baseName, parentDir } from "./files/fileTreeModel";
import { DIR_WINDOW_PAGE_SIZE, createFilesTabController, entryTime } from "./files/filesTabController";

export function FilesTab() {
  const tokens = () => activeTheme().tokens;
  const ctrl = createFilesTabController();

  const stackedTree = () => ctrl.paneWidth() > 0 && ctrl.paneWidth() < 540;
  const treeWidth = () => Math.min(260, Math.max(180, ctrl.paneWidth() - 281));
  const border = () => themeColor("border-default", tokens().borderDefault);
  const primaryText = () => themeColor("text-primary", tokens().textPrimary);
  const fileKind = () => classifyFileKind(selectedFilePath());
  const canPreview = () => ["markdown", "html", "svg", "drawio"].includes(fileKind());

  const QuietButton = (button: {
    testID: string;
    icon: IconName;
    label: string;
    danger?: boolean;
    onPress: () => void;
  }): JSX.Element => (
    <Button
      testID={button.testID}
      accessibilityLabel={button.label}
      tooltip={beatriceTooltip(button.label)}
      onPress={button.onPress}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{ width: 24, height: 24, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
    >
      <Icon
        name={button.icon}
        size={13}
        color={button.danger ? tokens().destructive : themeColor("text-secondary", tokens().textSecondary)}
      />
    </Button>
  );

  const Pill = (button: {
    testID: string;
    label: string;
    icon?: IconName;
    filled: boolean;
    disabled?: boolean;
    onPress: () => void;
  }): JSX.Element => (
    <Button
      testID={button.testID}
      disabled={button.disabled}
      accessibilityState={{ selected: button.filled }}
      onPress={button.onPress}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
      style={{
        height: 28,
        flexShrink: 0,
        paddingHorizontal: SPACE["3"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: button.filled ? themeColor("surface-chip", tokens().surfaceChip) : border(),
        backgroundColor: button.filled
          ? themeColor("surface-chip", tokens().surfaceChip)
          : themeColor("surface-elevated", tokens().surfaceElevated),
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1.5"],
        opacity: button.disabled ? 0.5 : 1,
      }}
    >
      <If when={button.icon}>{(icon) => <Icon name={icon()} size={14} color={primaryText()} />}</If>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: primaryText() }}>{button.label}</Text>
    </Button>
  );

  const treePane = (): JSX.Element => (
    <FileTreePane
      selectedPath={selectedFilePath() || filesDirPath()}
      search={ctrl.search()}
      onSearchChange={ctrl.changeSearch}
      onSearchSubmit={() => void ctrl.runSearch()}
      onToggleSearch={ctrl.toggleSearch}
      searchInputRef={(node) => {
        ctrl.setGrepInputRef(node);
      }}
      creating={ctrl.creating()}
      createName={ctrl.newDirDraft()}
      onCreateNameChange={(name) => ctrl.newDirDraft.set(name)}
      onStartCreate={(kind) => {
        ctrl.newDirDraft.set("");
        ctrl.creating.set(kind);
      }}
      onCreate={() => void (ctrl.creating() === "dir" ? ctrl.handleMkdir() : ctrl.handleNewFile())}
      renaming={ctrl.renamingPath()}
      renameName={ctrl.renameDraft()}
      onRenameNameChange={(name) => ctrl.renameDraft.set(name)}
      onStartRename={ctrl.startRename}
      onRename={() => void ctrl.commitRename()}
      onUpload={() => void ctrl.handleUploadToWorkspace()}
      onRefresh={async () => {
        await stay(Promise.all([navigateFilesDir(filesDirPath()), refreshReviewEvidence()]));
      }}
      onOpenRoot={() => void ctrl.browseDir("")}
      onOpenDir={(path) => void ctrl.browseDir(path)}
      onOpenFile={(path) => void ctrl.safeOpenFile(path)}
      onCopyPath={(path, absolute) => void ctrl.copyPath(path, absolute)}
      onDownload={(path) => void ctrl.handleDownload(path)}
      onDelete={(entry) => void ctrl.handleDelete(entry.path, entry.type === "dir")}
    />
  );

  return (
    <View
      testID="right-sidebar-files"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - ctrl.paneWidth()) >= 1) {
          ctrl.paneWidth.set(bounds.size.width);
        }
      }}
      style={{ flex: 1, minHeight: 0 }}
    >
      {/* Upstream FileBrowserBody.tsx:850-872: the tree's switch, then the way back. What the original keeps in the
          tree's context menu is also here for the open file, as buttons that go to a line of their own when narrow. */}
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: SPACE["2"],
          rowGap: SPACE["1"],
          paddingHorizontal: SPACE["3"],
          paddingVertical: SPACE["1.5"],
          borderBottomWidth: 1,
          borderColor: border(),
        }}
      >
        <Pill
          testID="rsb-files-tree-toggle"
          label={tr("ccAgent.workdirBrowse.projectTree")}
          icon="folder-tree"
          filled={filesTreeOpen()}
          onPress={ctrl.toggleTree}
        />
        <If when={Boolean(selectedFilePath() || filesDirPath())}>
          <Button
            testID={selectedFilePath() ? "rsb-file-close-btn" : "rsb-files-up-btn"}
            tooltip={beatriceTooltip(selectedFilePath() ? ctrl.shownDir() || "/" : parentDir(filesDirPath()) || "/")}
            onPress={ctrl.goBack}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 26,
              flexShrink: 1,
              minWidth: 60,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.full,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1"],
            }}
          >
            <Icon name="arrow-left" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text
              style={{
                flexShrink: 1,
                minWidth: 0,
                fontSize: FONT.xs,
                color: themeColor("text-secondary", tokens().textSecondary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {baseName(selectedFilePath() ? ctrl.shownDir() : parentDir(filesDirPath())) || (workFolder()?.name ?? "/")}
            </Text>
          </Button>
        </If>
        <View style={{ marginLeft: "auto", flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 2 }}>
          <If when={Boolean(selectedFilePath())}>
            <If when={ctrl.isDirty() && !selectedFileLoadError() && !selectedFileReadOnlyReason()}>
              <Pill
                testID="rsb-file-save-btn"
                label={ctrl.saveDisabled() || ctrl.savingFile() ? "…" : tr("common.save")}
                filled
                disabled={ctrl.saveDisabled()}
                onPress={() => void ctrl.handleSaveEditor()}
              />
            </If>
            <If when={canPreview() && !selectedFileLoadError() && !selectedFileReadOnlyReason()}>
              <Pill
                testID="rsb-file-preview-toggle"
                label={ctrl.renderPreviewMode() ? tr("solo.plan.mode.edit") : tr("browse.preview")}
                filled={false}
                onPress={() => ctrl.renderPreviewMode.set(!ctrl.renderPreviewMode())}
              />
            </If>
            <If when={selectedFilePath().toLowerCase().endsWith(".zip") && ctrl.canExtractZip()}>
              <Pill
                testID="rsb-files-extract-btn"
                label={tr("rsb.extractZip")}
                filled={false}
                onPress={() => void ctrl.handleExtractSelected()}
              />
            </If>
            <QuietButton
              testID="rsb-file-rename-btn"
              icon="pencil"
              label={tr("common.rename")}
              onPress={() => ctrl.startRename(selectedFilePath())}
            />
            <QuietButton
              testID="rsb-file-download-btn"
              icon="download"
              label={tr("common.download")}
              onPress={() => void ctrl.handleDownload(selectedFilePath())}
            />
            <QuietButton
              testID="rsb-file-delete-btn"
              icon="trash-2"
              label={tr("common.delete")}
              danger
              onPress={() => void ctrl.handleDelete(selectedFilePath())}
            />
          </If>
          <QuietButton
            testID="rsb-files-open-browse"
            icon="maximize-2"
            label={tr("ccAgent.workdirBrowse.openFull")}
            onPress={() => soloView.set("workdir-browse")}
          />
        </View>
      </View>

      <If when={ctrl.failedUploadBatch() !== null && (ctrl.failedUploadBatch()?.items.length ?? 0) > 0}>
        <View
          testID="rsb-upload-partial-error"
          style={{
            margin: 12,
            marginBottom: 0,
            padding: 8,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: tokens().destructive,
            backgroundColor: tokens().surfaceElevated,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().destructive }}>
              {`${tr("rsb.files.uploadPartialFailed")} (${ctrl.failedUploadBatch()?.items.length ?? 0})`}
            </Text>
            <Text style={{ fontSize: 11, color: tokens().textSecondary, numberOfLines: 1, textOverflow: "ellipsis" }}>
              {ctrl.failedUploadBatch()?.reason
                ? `${(ctrl.failedUploadBatch()?.items ?? []).map((it) => it.name).join(", ")} (${ctrl.failedUploadBatch()?.reason})`
                : (ctrl.failedUploadBatch()?.items ?? []).map((it) => it.name).join(", ")}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Button
              testID="rsb-upload-retry-btn"
              onPress={() => {
                void ctrl.handleRetryFailedUploads();
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: tokens().accentBg,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().accentFg }}>
                {tr("rsb.files.uploadRetryFailed")}
              </Text>
            </Button>
            <Button
              testID="rsb-upload-dismiss-btn"
              onPress={() => ctrl.failedUploadBatch.set(null)}
              style={{ width: 24, height: 24, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="x" size={12} color={tokens().textSecondary} />
            </Button>
          </View>
        </View>
      </If>

      <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: stackedTree() ? "column" : "row" }}>
        <If when={filesTreeOpen() && stackedTree()}>
          <View style={{ height: "38%", borderBottomWidth: 1, borderColor: border() }}>{treePane()}</View>
        </If>
        <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          <If
            when={Boolean(selectedFilePath())}
            else={
              <View style={{ flex: 1, minHeight: 0, padding: SPACE["3"], gap: SPACE["2"] }}>
                <If when={Boolean(filesLoadError())}>
                  <View
                    testID="rsb-files-load-error"
                    style={{
                      padding: 8,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: tokens().destructive,
                      backgroundColor: tokens().surfaceCard,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <Text style={{ flex: 1, minWidth: 0, fontSize: 11, color: tokens().destructive }}>
                      {`读取目录失败：${filesLoadError()}`}
                    </Text>
                    <Button
                      onPress={() => {
                        void ctrl.navigateDirWithLoading(filesDirPath());
                      }}
                      testID="rsb-files-load-retry"
                      style={{ paddingHorizontal: 8, height: 24, borderRadius: RADIUS.full, justifyContent: "center" }}
                    >
                      <Text style={{ fontSize: 11, color: tokens().textPrimary }}>{tr("common.refresh")}</Text>
                    </Button>
                  </View>
                </If>
                <DirectoryContents
                  directory={filesDirPath() || (workFolder()?.name ?? "/")}
                  entries={filesEntries().map((e) => ({ ...e, mtimeMs: entryTime(e.mtime) }))}
                  loading={ctrl.dirLoading()}
                  selectedPath={ctrl.lastEntry()}
                  ignoredPaths={gitIgnoredPathsByWorkspace()[workFolder()?.rootUri ?? ""] ?? []}
                  grid={ctrl.dirGrid()}
                  onGridChange={(next) => ctrl.dirGrid.set(next)}
                  filter={ctrl.dirFilter()}
                  onFilterChange={(value) => ctrl.dirFilter.set(value)}
                  windowLimit={ctrl.entryWindowLimit()}
                  onShowMore={() => ctrl.entryWindowLimit.update((n) => n + DIR_WINDOW_PAGE_SIZE)}
                  onOpen={(entry) => void (entry.type === "dir" ? ctrl.browseDir(entry.path) : ctrl.safeOpenFile(entry.path))}
                  onContextMenu={(entry, at) => {
                    const isDir = entry.type === "dir";
                    void Menu.popup(
                      [
                        {
                          label: tr(isDir ? "ccAgent.workdirBrowse.treeMenu.copyFolderPath" : "ccAgent.workdirBrowse.treeMenu.copyFilePath"),
                          onSelect: () => void ctrl.copyPath(entry.path, true),
                        },
                        {
                          label: tr("ccAgent.workdirBrowse.treeMenu.copyRelativePath"),
                          onSelect: () => void ctrl.copyPath(entry.path, false),
                        },
                        ...(isDir
                          ? []
                          : [{ label: tr("ccAgent.workdirBrowse.treeMenu.download"), onSelect: () => void ctrl.handleDownload(entry.path) }]),
                        { label: tr("ccAgent.workdirBrowse.treeMenu.rename"), onSelect: () => ctrl.startRename(entry.path) },
                        { label: tr("common.delete"), onSelect: () => void ctrl.handleDelete(entry.path, isDir) },
                      ],
                      at,
                    ).catch((err) => reportSilentError("filesDir.contextMenu", err));
                  }}
                />
              </View>
            }
          >
            <FilePreviewPane
              selectedFilePath={() => selectedFilePath()}
              editorDraft={() => ctrl.editorDraft()}
              onChangeDraft={ctrl.handleChangeEditorDraft}
              savingFile={() => ctrl.savingFile()}
              saveError={ctrl.saveError}
              loadError={() => selectedFileLoadError()}
              fetchingLarge={() => selectedFileFetchingLarge()}
              readOnlyReason={() => selectedFileReadOnlyReason()}
              onRetryLoad={() => {
                const p = selectedFilePath();
                if (p) void openWorkspaceFile(p);
              }}
              conflict={ctrl.fileConflict}
              onReloadRemote={ctrl.handleReloadRemoteConflict}
              onForceOverwrite={() => {
                void ctrl.handleSaveEditor({
                  forceOverwrite: true,
                  expectedConflictDetectedAt: ctrl.fileConflict()?.detectedAt,
                });
              }}
              renderPreviewMode={() => ctrl.renderPreviewMode()}
              previewActive={
                rightSidebarDetached() ||
                popoutTabIds().includes("files") ||
                (rightSidebarOpen() && rightSidebarTab() === "files")
              }
              onLinkPress={ctrl.openLink}
              archiveMsg={() => ctrl.archiveMsg()}
            />
          </If>
        </View>
        <If when={filesTreeOpen() && !stackedTree()}>
          <View style={{ width: treeWidth(), minHeight: 0, borderLeftWidth: 1, borderColor: border() }}>{treePane()}</View>
        </If>
      </View>
    </View>
  );
}
