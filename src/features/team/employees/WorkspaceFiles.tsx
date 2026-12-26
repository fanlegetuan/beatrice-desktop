/**
 * [INPUT]:  A folder of a digital employee's workspace.
 * [OUTPUT]: Its file tree (left, or above when there is no room) and the folder or file that is open, to read or to change.
 * [POS]:    `src/features/team/employees/`; the parts are those of the file tab. Upstream: `FileBrowserBody` with the tree on the left.
 */
import { Text, View, cleanup, effect, linkedSignal, signal, untracked, type JSX } from "nsh";
import { Menu } from "nsh/desktop";
import { tr } from "../../../i18n";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { saveShownFile } from "../../../state/employeePageStore";
import type { TreeFolder } from "../../../state/filesTreeStore";
import { resolvedCodeFontFamily } from "../../../theme/fontPreferences";
import { FONT, SPACE } from "../../../theme/scale";
import { handleChatDeepLinkPress } from "../../../components/chat/InlineLinkChips";
import { DirectoryContents } from "../../right-sidebar/files/DirectoryContents";
import { FileTreePane } from "../../right-sidebar/files/FileTreePane";
import { linkedPath } from "../../right-sidebar/files/fileTreeModel";
import { FilePreviewPane, classifyFileKind } from "../../right-sidebar/FilePreviewPane";
import { Hint, PillButton, RoundIconButton, paint } from "../../settings/SettingsKit";
import { FolderFiles } from "./folderFiles";

const SIDE_BY_SIDE = 480;
const ENTRY_PAGE = 120;
const CAN_RENDER = ["markdown", "html", "svg", "drawio"];

export function WorkspaceFiles(props: {
  folder: TreeFolder;
  /** A folder inside it to start in. */
  reveal: string;
  onDirty: (dirty: boolean) => void;
  /** The user chose to lose what is not saved. */
  isGivenUp: () => boolean;
  /** Takes the files in hand, for closing the open one from outside. */
  hold: (files: FolderFiles) => void;
}): JSX.Element {
  const files = new FolderFiles(untracked(() => props.folder));
  untracked(() => props.hold(files));
  const isSsh = files.folder.rootUri.startsWith("ssh://");
  const width = signal(0);
  const stacked = () => width() > 0 && width() < SIDE_BY_SIDE;
  const grid = signal(false);
  const filter = linkedSignal(() => {
    void files.dir();
    return "";
  });
  const limit = linkedSignal(() => {
    void files.dir();
    return ENTRY_PAGE;
  });
  const kind = () => classifyFileKind(files.path());
  const editable = () => files.path() !== "" && !files.loading() && !files.problem() && !files.readOnly();

  effect(() => {
    const dirty = files.dirty();
    untracked(() => props.onDirty(dirty));
  });
  const save = () => void files.save();
  saveShownFile.run = save;
  untracked(() => void files.start(props.reveal));
  cleanup(() => {
    if (saveShownFile.run === save) saveShownFile.run = null;
    if (props.isGivenUp()) files.forget();
    files.close();
  });

  function openLink(url: string): void {
    const path = linkedPath(url, files.dir());
    if (path === null) handleChatDeepLinkPress(url);
    else if (path) void files.open(path);
  }

  const tree = (): JSX.Element => (
    <FileTreePane
      folder={files.folder}
      canSearch={!isSsh}
      selectedPath={files.path() || files.dir()}
      search={files.search()}
      onSearchChange={(query) => files.changeSearch(query)}
      onSearchSubmit={() => void files.runSearch()}
      onToggleSearch={() => files.toggleSearch()}
      creating={files.creating()}
      createName={files.typedName()}
      onCreateNameChange={(name) => files.typedName.set(name)}
      onStartCreate={(what) => files.startCreate(what)}
      onCreate={() => void files.create()}
      renaming={files.renaming()}
      renameName={files.typedName()}
      onRenameNameChange={(name) => files.typedName.set(name)}
      onStartRename={(path) => files.startRename(path)}
      onRename={() => void files.rename()}
      onUpload={() => void files.upload()}
      onRefresh={() => files.refresh()}
      onOpenRoot={() => void files.showDir("")}
      onOpenDir={(path) => void files.showDir(path)}
      onOpenFile={(path) => void files.open(path)}
      onCopyPath={(path, absolute) => void files.copyPath(path, absolute)}
      onDownload={(path) => void files.download(path)}
      onDelete={(entry) => void files.remove(entry.path, entry.type === "dir")}
    />
  );

  return (
    <View
      testID="team-emp-ws-files"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1) width.set(bounds.size.width);
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: stacked() ? "column" : "row" }}
    >
      <View
        style={
          stacked()
            ? { height: "40%", minHeight: 0, borderBottomWidth: 1, borderColor: paint.border() }
            : { width: Math.min(240, Math.max(170, width() * 0.34)), flexShrink: 0, minHeight: 0, borderRightWidth: 1, borderColor: paint.border() }
        }
      >
        {tree()}
      </View>
      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <If
          when={files.path()}
          else={
            <View style={{ flex: 1, minHeight: 0, padding: SPACE["3"] }}>
              <DirectoryContents
                directory={files.dir() || files.folder.name || "/"}
                entries={files.entries()}
                selectedPath={files.last()}
                grid={grid()}
                onGridChange={(next) => grid.set(next)}
                filter={filter()}
                onFilterChange={(text) => filter.set(text)}
                windowLimit={limit()}
                onShowMore={() => limit.set(limit() + ENTRY_PAGE)}
                onOpen={(entry) => void (entry.type === "dir" ? files.showDir(entry.path) : files.open(entry.path))}
                onContextMenu={(entry, at) => {
                  const isDir = entry.type === "dir";
                  void Menu.popup(
                    [
                      {
                        label: tr(isDir ? "ccAgent.workdirBrowse.treeMenu.copyFolderPath" : "ccAgent.workdirBrowse.treeMenu.copyFilePath"),
                        onSelect: () => void files.copyPath(entry.path, true),
                      },
                      {
                        label: tr("ccAgent.workdirBrowse.treeMenu.copyRelativePath"),
                        onSelect: () => void files.copyPath(entry.path, false),
                      },
                      ...(isDir
                        ? []
                        : [{ label: tr("ccAgent.workdirBrowse.treeMenu.download"), onSelect: () => void files.download(entry.path) }]),
                      { label: tr("ccAgent.workdirBrowse.treeMenu.rename"), onSelect: () => files.startRename(entry.path) },
                      { label: tr("common.delete"), onSelect: () => void files.remove(entry.path, isDir) },
                    ],
                    at,
                  ).catch((err) => reportSilentError("empWorkspaceDir.contextMenu", err));
                }}
              />
            </View>
          }
        >
          {(path) => (
            <>
              <View
                style={{ minHeight: 36, flexShrink: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderBottomWidth: 1, borderColor: paint.border() }}
              >
                <RoundIconButton testID="team-emp-ws-back-btn" icon="arrow-left" size={24} label={files.dir() || "/"} onPress={() => void files.showDir(files.dir())} />
                <Text style={{ flex: 1, minWidth: 60, fontFamily: resolvedCodeFontFamily(), fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{path()}</Text>
                <If when={files.dirty() && editable()}>
                  <PillButton testID="team-emp-ws-save-btn" size="sm" tone="primary" label={tr("common.save")} loading={files.editor().saving} disabled={files.editor().saveDisabled} onPress={save} />
                </If>
                <If when={CAN_RENDER.includes(kind()) && editable()}>
                  <PillButton
                    testID="team-emp-ws-render-btn"
                    size="sm"
                    label={files.rendered() ? tr("solo.plan.mode.edit") : tr("browse.preview")}
                    onPress={() => files.rendered.set(!files.rendered())}
                  />
                </If>
                <RoundIconButton testID="team-emp-ws-download-btn" icon="download" size={24} label={tr("common.download")} onPress={() => void files.download(path())} />
              </View>
              <If when={!files.loading() || files.loadingLarge()} else={<View style={{ padding: SPACE["4"] }}><Hint text={tr("teamEmployees.common.loading")} /></View>}>
                <FilePreviewPane
                  selectedFilePath={() => files.path()}
                  editorDraft={() => files.editor().draft}
                  onChangeDraft={(text) => files.type(text)}
                  savingFile={() => files.editor().saving}
                  saveError={() => files.editor().saveError}
                  loadError={() => files.problem()}
                  fetchingLarge={() => files.loadingLarge()}
                  readOnlyReason={() => files.readOnly()}
                  onRetryLoad={() => void files.read(files.path())}
                  conflict={() => files.editor().conflict}
                  onReloadRemote={() => files.takeRemote()}
                  onForceOverwrite={() => void files.save(true)}
                  renderPreviewMode={() => files.rendered()}
                  previewActive
                  onLinkPress={openLink}
                  archiveMsg={() => null}
                />
              </If>
            </>
          )}
        </If>
      </View>
    </View>
  );
}
