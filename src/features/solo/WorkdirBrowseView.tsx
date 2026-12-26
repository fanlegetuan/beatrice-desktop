/**
 * [INPUT]:  Active workspace (`activeWorkspace`), auth epoch (`authEpochVersion`, `getAuthEpoch`,
 *           `isAuthEpochCurrent`), Execution Node file RPCs (`fetchWorkspaceTree`, `fetchWorkspaceStat`,
 *           `readWorkspaceFile`, `readWorkspaceFileWithLargeFallback`, `writeWorkspaceFile`), and
 *           `fileEditorDraftStore` (`surfaceId: "browse"`).
 * [OUTPUT]: Full-page 3-pane Workdir Browse view (File Tree + `WorkdirBrowseEditorPane` + Collapsible
 *           Chat/Orca Rail) with fail-closed load error + retry (`B01`), conflict-protected serialized
 *           saves (`B02`), dual-entry draft isolation & shared physical-file write lock (`B03`), and
 *           read-only large-file preview protection (`F02`).
 * [POS]:    Solo full-page workspace browser (`src/features/solo/WorkdirBrowseView.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { Picker, Scroll, Text, View, computed, effect, linkedSignal, signal, untracked } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { reportSilentError } from "../../utils/diagnostics";
import {
  activeWorkspace,
  connectionMode,
  credentials,
  getAuthEpoch,
  isAuthEpochCurrent,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { authEpochVersion } from "../../state/authEpoch";
import {
  discardFileEditorDraft,
  enqueueFileSave,
  getDemoSavedFileContent,
  getFileEditorViewState,
  resolveFileConflictReload,
  setDemoSavedFileContent,
  setFileSaveError,
  syncLoadedFileContent,
} from "../../state/fileEditorDraftStore";
import { soloView } from "../../state/m3Store";
import { activeFileSaveNonce } from "../../state/teamChatWindowStore";
import { activeTheme } from "../../theme/themeStore";
import { getDemoFileContents } from "../../transport/demoDefaults";
import { readWorkspaceFile, writeWorkspaceFile } from "../../transport/nodeClient";
import {
  assertSafeUploadRelPath,
  fetchWorkspaceStat,
  fetchWorkspaceTree,
  readWorkspaceFileWithLargeFallback,
  uploadWorkspaceFile,
  type WorkspaceTreeItem,
} from "../../transport/nodeM3Client";
import { BeatriceComposer } from "./BeatriceComposer";
import { OrcaCollabPanel } from "./OrcaCollabPanel";
import { SoloMessageStream } from "./SoloMessageStream";
import {
  WorkdirBrowseEditorPane,
  isImageFile,
  makeBrowseTabKey,
  scopeForTab,
  tabEditorView,
  type OpenBrowseTab,
} from "./WorkdirBrowseEditorPane";
import { messageOf } from "../../utils/errors";
import { namesTooLarge, pickFolderFiles, type FolderFile } from "../../utils/folderPicker";

/** Full-Page 3-Pane Workdir Browse view (File Tree + Multi-Tab Editor/Preview + Collapsible Chat/Orca Rail). */
export function WorkdirBrowseView() {
  const tokens = () => activeTheme().tokens;
  const treeScopeKey = computed(() => {
    const ver = authEpochVersion();
    const wsId = activeWorkspace()?.id ?? "";
    const wsUri = activeWorkspace()?.rootUri ?? "";
    const mode = connectionMode();
    return `${ver}|${wsId}|${wsUri}|${mode}`;
  });
  const treeItems = linkedSignal<WorkspaceTreeItem[]>(() => {
    void treeScopeKey();
    return [];
  });
  const filterQuery = signal("");
  const uploadingBrowse = signal(false);
  const openTabs = linkedSignal<OpenBrowseTab[]>(() => {
    void authEpochVersion();
    return [];
  });

  async function handleBrowseUpload(kind: "files" | "folder"): Promise<void> {
    if (uploadingBrowse()) return;
    const ws = activeWorkspace();
    if (!ws) return;
    let picked: readonly FolderFile[];
    try {
      picked =
        kind === "folder"
          ? await pickFolderFiles()
          : (await Picker.pickFiles({ multiple: true })).map(({ file, name, type, size, status }) => ({
              file,
              name,
              type,
              size,
              status,
              relativePath: "",
            }));
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
      return;
    }
    if (picked.length === 0) return;
    if (namesTooLarge(picked)) {
      showToast({ title: tr("addPkg.tooLarge"), description: namesTooLarge(picked), tone: "error" });
    }
    uploadingBrowse.set(true);
    let uploaded = 0;
    try {
      const creds = credentials();
      for (const item of picked) {
        if (item.status === "tooLarge" || !item.file) continue;
        const rawRel =
          kind === "folder"
            ? (item.relativePath || item.name || "").replace(/\\/g, "/").replace(/^\/+/, "")
            : (item.name || "").trim();
        if (!rawRel) continue;
        const parts = rawRel.split("/").filter(Boolean);
        if (parts.some((seg) => seg === ".git" || seg === "node_modules" || seg === "..")) continue;
        const relPath = assertSafeUploadRelPath(parts.join("/"));
        const bytes = new Uint8Array(await item.file.arrayBuffer());
        if (connectionMode() === "real" && creds) {
          await uploadWorkspaceFile(
            creds,
            ws.rootUri,
            relPath,
            bytes,
            item.type || "application/octet-stream",
            refreshCurrentCredentials,
            { preserveRelativePath: true },
          );
        } else {
          setDemoSavedFileContent(ws.id, relPath, new TextDecoder().decode(bytes), ws.rootUri);
          if (!treeItems().some((t) => t.relPath === relPath)) {
            treeItems.set([
              ...treeItems(),
              { type: "file", name: parts[parts.length - 1] || relPath, relPath },
            ]);
          }
        }
        uploaded += 1;
      }
      if (uploaded > 0) {
        if (connectionMode() === "real") await loadTree();
        showToast({ title: trVars("browse.uploadedCount", { count: String(uploaded) }), tone: "success" });
      }
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      uploadingBrowse.set(false);
    }
  }

  const activeTabKey = linkedSignal<string>(() => {
    void treeScopeKey();
    const wsId = activeWorkspace()?.id ?? "default";
    const wsUri = activeWorkspace()?.rootUri ?? "__demo__";
    const existingForWs = untracked(openTabs).filter(
      (t) => t.workspaceId === wsId && t.workspaceRootUri === wsUri,
    );
    return existingForWs[0]?.key ?? "";
  });
  const viewWidth = signal(1024);
  let lastSaveNonce = activeFileSaveNonce();
  effect(() => {
    const n = activeFileSaveNonce();
    if (n === lastSaveNonce) return;
    lastSaveNonce = n;
    if (soloView() === "workdir-browse") {
      void handleSaveActive();
    }
  });
  const chatRailUserOverride = signal<boolean | null>(null);
  const narrowBrowse = () => viewWidth() < 860;
  const chatRailOpen = () =>
    chatRailUserOverride() !== null ? chatRailUserOverride()! : !narrowBrowse();
  const railMode = signal<"chat" | "orca">("chat");
  const openSeqByKey = new Map<string, number>();
  let treeLoadSeq = 0;

  const currentWsId = () => activeWorkspace()?.id ?? "default";
  const currentWsUri = () => activeWorkspace()?.rootUri ?? "__demo__";
  const visibleTabs = () => {
    const wsId = currentWsId();
    const wsUri = currentWsUri();
    return openTabs().filter((t) => t.workspaceId === wsId && t.workspaceRootUri === wsUri);
  };

  const filteredTree = () => {
    const q = filterQuery().trim().toLowerCase();
    const list = treeItems();
    if (!q) return list;
    return list.filter(
      (it) => it.relPath.toLowerCase().includes(q) || it.name.toLowerCase().includes(q),
    );
  };

  const activeTab = () => visibleTabs().find((t) => t.key === activeTabKey()) ?? null;
  const isTabDirty = (tab: OpenBrowseTab | null) => tabEditorView(tab).dirty;

  function upsertTab(nextTab: OpenBrowseTab): void {
    const list = openTabs();
    const idx = list.findIndex((t) => t.key === nextTab.key);
    if (idx >= 0) {
      const updated = [...list];
      updated[idx] = nextTab;
      openTabs.set(updated);
    } else {
      openTabs.set([...list, nextTab]);
    }
  }

  function patchTab(tabKey: string, updater: (tab: OpenBrowseTab) => OpenBrowseTab): void {
    openTabs.set(openTabs().map((t) => (t.key === tabKey ? updater(t) : t)));
  }

  async function loadTree(): Promise<void> {
    const seq = ++treeLoadSeq;
    const authEpoch = getAuthEpoch();
    const wsId = currentWsId();
    const wsUri = currentWsUri();
    if (connectionMode() === "demo") {
      const items: WorkspaceTreeItem[] = Object.keys(getDemoFileContents()).map((relPath) => ({
        type: "file",
        name: relPath.split("/").pop() ?? relPath,
        relPath,
      }));
      if (seq !== treeLoadSeq || !isAuthEpochCurrent(authEpoch)) return;
      treeItems.set(items);
      const existingForWs = openTabs().filter((t) => t.workspaceId === wsId && t.workspaceRootUri === wsUri);
      if (existingForWs.length > 0) {
        if (!existingForWs.some((t) => t.key === activeTabKey())) {
          activeTabKey.set(existingForWs[0].key);
        }
      } else if (items[0]) {
        await openFileTab(items[0].relPath);
      }
      return;
    }
    const creds = credentials();
    const ws = activeWorkspace();
    if (!creds || !ws) return;
    try {
      const res = await fetchWorkspaceTree(creds, ws.rootUri, "", 400, refreshCurrentCredentials);
      if (
        seq !== treeLoadSeq ||
        !isAuthEpochCurrent(authEpoch) ||
        activeWorkspace()?.id !== ws.id ||
        activeWorkspace()?.rootUri !== ws.rootUri
      ) {
        return;
      }
      treeItems.set(res.items);
      const existingForWs = openTabs().filter((t) => t.workspaceId === ws.id && t.workspaceRootUri === ws.rootUri);
      if (!existingForWs.some((t) => t.key === activeTabKey())) {
        activeTabKey.set(existingForWs[0]?.key ?? "");
      }
    } catch (err) {
      if (seq !== treeLoadSeq || !isAuthEpochCurrent(authEpoch)) return;
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  let lastAuthVer = authEpochVersion();
  effect(() => {
    const ver = authEpochVersion();
    if (ver !== lastAuthVer) {
      lastAuthVer = ver;
      treeLoadSeq += 1;
      openSeqByKey.clear();
    }
  });

  let lastTreeKey = "";
  effect(() => {
    const key = treeScopeKey();
    const wsId = activeWorkspace()?.id ?? "";
    const mode = connectionMode();
    if (key !== lastTreeKey && (wsId || mode)) {
      lastTreeKey = key;
      let alive = true;
      queueMicrotask(() => {
        if (alive && untracked(treeScopeKey) === key) void loadTree();
      });
      return () => {
        alive = false;
      };
    }
  });

  async function openFileTab(relPath: string, opts?: { forceReload?: boolean }): Promise<void> {
    const wsId = currentWsId();
    const wsUri = currentWsUri();
    const tabKey = makeBrowseTabKey(wsId, wsUri, relPath);
    const existing = openTabs().find((t) => t.key === tabKey);
    if (existing && !opts?.forceReload && existing.loadState !== "error") {
      activeTabKey.set(tabKey);
      return;
    }

    const authEpoch = getAuthEpoch();
    const seq = (openSeqByKey.get(tabKey) ?? 0) + 1;
    openSeqByKey.set(tabKey, seq);

    const isOpenStillValid = () =>
      isAuthEpochCurrent(authEpoch) &&
      openSeqByKey.get(tabKey) === seq &&
      currentWsId() === wsId &&
      currentWsUri() === wsUri;

    const baseTab: OpenBrowseTab = {
      key: tabKey,
      workspaceId: wsId,
      workspaceRootUri: wsUri,
      path: relPath,
      size: existing?.size,
      mode: isImageFile(relPath) ? "preview" : "edit",
      loadState: "loading",
      loadError: null,
      readOnlyContent: "",
      readOnlyMessage: null,
      fetchingLarge: false,
    };
    upsertTab(baseTab);
    activeTabKey.set(tabKey);

    if (connectionMode() === "demo") {
      const saved = getDemoSavedFileContent(wsId, relPath, wsUri);
      const content = saved !== null ? saved : (getDemoFileContents()[relPath] ?? `// ${relPath}\n`);
      if (!isOpenStillValid()) return;
      syncLoadedFileContent(scopeForTab(baseTab), content);
      upsertTab({
        ...baseTab,
        size: content.length,
        loadState: "ready",
        loadError: null,
      });
      return;
    }

    const creds = credentials();
    const ws = activeWorkspace();
    if (!creds || !ws || ws.id !== wsId || ws.rootUri !== wsUri) {
      if (isOpenStillValid()) {
        upsertTab({
          ...baseTab,
          loadState: "error",
          loadError: "未连接到有效工作区，无法打开文件",
        });
      }
      return;
    }

    try {
      const [res, stat] = await Promise.all([
        readWorkspaceFileWithLargeFallback(creds, wsUri, relPath, refreshCurrentCredentials, {
          onLargeFetchStart: () => {
            if (isOpenStillValid()) {
              patchTab(tabKey, (t) => ({ ...t, fetchingLarge: true }));
            }
          },
        }),
        fetchWorkspaceStat(creds, wsUri, relPath, refreshCurrentCredentials).catch((err) => {
          reportSilentError("workdirBrowse.stat", err);
          return null;
        }),
      ]);
      if (!isOpenStillValid()) return;

      if (res.kind === "binary") {
        upsertTab({
          ...baseTab,
          size: stat?.size ?? res.size,
          loadState: "binary",
          loadError: null,
          fetchingLarge: false,
          readOnlyContent: "",
          readOnlyMessage: tr("rsb.files.binaryReadOnly"),
        });
        return;
      }

      if (res.kind === "truncated") {
        const mb = (res.totalBytes / (1024 * 1024)).toFixed(2);
        upsertTab({
          ...baseTab,
          size: stat?.size ?? res.totalBytes,
          loadState: "truncated",
          loadError: null,
          fetchingLarge: false,
          readOnlyContent: res.content,
          readOnlyMessage: `大文件仅预览前段内容（共 ${mb} MB），为避免截断原文已锁定为只读。`,
        });
        return;
      }

      // Valid text file (including legitimately empty `""` file!): register in browse surface store.
      syncLoadedFileContent(scopeForTab(baseTab), res.content);
      upsertTab({
        ...baseTab,
        size: stat?.size ?? res.size,
        loadState: "ready",
        loadError: null,
        fetchingLarge: false,
      });
    } catch (err) {
      if (!isOpenStillValid()) return;
      const message = messageOf(err);
      // B01: NEVER inject error text into editor content or baseline — surface explicit error + retry!
      upsertTab({
        ...baseTab,
        loadState: "error",
        loadError: message,
        fetchingLarge: false,
      });
      showToast({ title: `${tr("rsb.files.openFailed")}: ${message}`, tone: "error" });
    }
  }

  async function handleSaveActive(opts?: {
    forceOverwrite?: boolean;
    expectedConflictDetectedAt?: number;
  }): Promise<void> {
    const tab = activeTab();
    if (!tab || tab.loadState !== "ready") return;
    const scope = scopeForTab(tab);
    const view = getFileEditorViewState(scope, "");
    if (!opts?.forceOverwrite && (!view.dirty || view.saveDisabled)) return;

    const mode = connectionMode();
    const authEpoch = getAuthEpoch();
    const creds = credentials();
    const targetKey = tab.key;
    const targetWsId = tab.workspaceId;
    const targetRootUri = tab.workspaceRootUri;
    const targetPath = tab.path;

    if (mode === "real" && !creds) {
      const msg = "未连接到有效工作区，无法保存文件";
      setFileSaveError(targetWsId, targetPath, msg, targetRootUri);
      showToast({ title: msg, tone: "error" });
      return;
    }

    const isSelectedInBrowse = () =>
      isAuthEpochCurrent(authEpoch) &&
      activeTabKey() === targetKey &&
      currentWsId() === targetWsId &&
      currentWsUri() === targetRootUri;

    await enqueueFileSave({
      scope,
      forceOverwrite: opts?.forceOverwrite,
      expectedConflictDetectedAt: opts?.expectedConflictDetectedAt,
      conflictMessage: tr("rsb.files.conflictDesc"),
      verifyReadFailedMessage: tr("rsb.files.verifyReadFailed"),
      isAuthValid: () => isAuthEpochCurrent(authEpoch),
      readRemote:
        mode === "real" && creds
          ? async () => {
              const file = await readWorkspaceFile(
                creds,
                targetRootUri,
                targetPath,
                refreshCurrentCredentials,
              );
              return file.content;
            }
          : undefined,
      write: async (submittedContent) => {
        if (mode === "real") {
          if (!creds) throw new Error("Not signed in");
          await writeWorkspaceFile(
            creds,
            targetRootUri,
            targetPath,
            submittedContent,
            refreshCurrentCredentials,
          );
        } else {
          setDemoSavedFileContent(targetWsId, targetPath, submittedContent, targetRootUri);
        }
      },
      onCommitted: ({ submittedContent, isCurrentInstance }) => {
        if (!isAuthEpochCurrent(authEpoch)) return;
        patchTab(targetKey, (t) => ({ ...t, size: new TextEncoder().encode(submittedContent).byteLength }));
        if (isCurrentInstance && isSelectedInBrowse()) {
          showToast({ title: `${tr("browse.saved")}: ${targetPath}`, tone: "success" });
        }
      },
      onConflict: ({ isCurrentInstance }) => {
        if (isCurrentInstance && isSelectedInBrowse()) {
          showToast({ title: tr("rsb.files.conflictDesc"), tone: "warning" });
        }
      },
      onFailed: ({ message, isCurrentInstance }) => {
        if (isCurrentInstance && isSelectedInBrowse()) {
          showToast({ title: message, tone: "error" });
        }
      },
    });
  }

  function handleReloadConflict(): void {
    const tab = activeTab();
    if (!tab || tab.loadState !== "ready") return;
    const remote = resolveFileConflictReload(scopeForTab(tab));
    if (remote !== null) {
      patchTab(tab.key, (t) => ({ ...t, size: new TextEncoder().encode(remote).byteLength }));
    }
  }

  async function handleCloseTab(tabKey: string): Promise<void> {
    const tab = openTabs().find((t) => t.key === tabKey);
    if (!tab) return;
    const authEpoch = getAuthEpoch();
    if (isTabDirty(tab)) {
      const ok = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("browse.unsavedTitle"),
        description: `${tab.path} — ${tr("browse.unsavedDesc")}`,
        destructive: true,
      });
      if (!ok || !isAuthEpochCurrent(authEpoch)) return;
    }
    openSeqByKey.set(tabKey, (openSeqByKey.get(tabKey) ?? 0) + 1);
    if (tab.loadState === "ready") {
      discardFileEditorDraft(scopeForTab(tab));
    }
    const remainingAll = openTabs().filter((t) => t.key !== tabKey);
    openTabs.set(remainingAll);
    if (activeTabKey() === tabKey) {
      const remainingForWs = remainingAll.filter(
        (t) => t.workspaceId === currentWsId() && t.workspaceRootUri === currentWsUri(),
      );
      activeTabKey.set(remainingForWs[remainingForWs.length - 1]?.key ?? "");
    }
  }

  return (
    <View
      testID="solo-workdir-browse-view"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - viewWidth()) > 4) {
          viewWidth.set(bounds.size.width);
        }
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row" }}
    >
      {/* Left File Tree Pane */}
      <View
        style={{
          width: narrowBrowse() ? 180 : 220,
          borderRightWidth: 1,
          borderColor: tokens().borderSubtle,
          backgroundColor: tokens().surfaceCard,
          padding: 10,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: tokens().textSecondary }}>
            {tr("browse.filesTree")}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Button
              testID="browse-upload-files-btn"
              disabled={uploadingBrowse()}
              accessibilityLabel={tr("browse.uploadFiles")}
              onPress={() => void handleBrowseUpload("files")}
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                backgroundColor: tokens().surfaceElevated,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="upload" size={11} color={tokens().textSecondary} />
            </Button>
            <Button
              testID="browse-upload-folder-btn"
              disabled={uploadingBrowse()}
              accessibilityLabel={tr("browse.uploadFolder")}
              onPress={() => void handleBrowseUpload("folder")}
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                backgroundColor: tokens().surfaceElevated,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="folder-up" size={11} color={tokens().textSecondary} />
            </Button>
            <Button
              testID="browse-back-chat-btn"
              onPress={() => soloView.set("chat")}
              style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 6,
                backgroundColor: tokens().surfaceElevated,
              }}
            >
              <Text style={{ fontSize: 11, color: tokens().accentBg }}>{tr("browse.backChat")}</Text>
            </Button>
          </View>
        </View>
        <Input
          autoCorrect={false}
          testID="browse-tree-filter"
          value={filterQuery()}
          placeholder={tr("browse.filterPlaceholder")}
          onChange={({ value }) => filterQuery.set(value)}
          style={{
            paddingHorizontal: 8,
            paddingVertical: 5,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: tokens().chatInputBorder,
            backgroundColor: tokens().chatInputBg,
            fontSize: 12,
            color: tokens().textPrimary,
          }}
        />
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ gap: 3 }}>
            <Each of={filteredTree()} key={(it) => it.relPath}>
              {(it) => (
                <Button
                  testID={`browse-tree-item-${it().name}`}
                  onPress={() => {
                    if (it().type === "file") void openFileTab(it().relPath);
                  }}
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor:
                      activeTabKey() === makeBrowseTabKey(currentWsId(), currentWsUri(), it().relPath)
                        ? tokens().accentSoft
                        : "transparent",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <Icon
                    name={it().type === "dir" ? "folder" : "file-code"}
                    size={12}
                    color={tokens().textSecondary}
                  />
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 12,
                      color: tokens().textPrimary,
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {it().relPath}
                  </Text>
                </Button>
              )}
            </Each>
          </View>
        </Scroll>
      </View>

      {/* Center Multi-Tab Editor / Preview Pane */}
      <WorkdirBrowseEditorPane
        visibleTabs={visibleTabs}
        activeTabKey={activeTabKey}
        activeTab={activeTab}
        chatRailOpen={chatRailOpen}
        onSelectTab={(key) => activeTabKey.set(key)}
        onCloseTab={(key) => void handleCloseTab(key)}
        onTogglePreview={(cur) =>
          patchTab(cur.key, (t) => ({
            ...t,
            mode: t.mode === "edit" ? "preview" : "edit",
          }))
        }
        onSaveActive={(opts) => void handleSaveActive(opts)}
        onReloadConflict={handleReloadConflict}
        onRetryLoad={(path) => void openFileTab(path, { forceReload: true })}
        onToggleRail={() => chatRailUserOverride.set(!chatRailOpen())}
      />

      {/* Right Collapsible Chat / Orca Split Rail */}
      <If when={chatRailOpen()}>
        <View
          testID="browse-chat-rail"
          style={{
            width: 360,
            borderLeftWidth: 1,
            borderColor: tokens().borderSubtle,
            minHeight: 0,
            gap: 6,
          }}
        >
          <View
            style={{
              height: 36,
              paddingHorizontal: 10,
              borderBottomWidth: 1,
              borderColor: tokens().borderSubtle,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Button
              testID="browse-rail-chat"
              onPress={() => railMode.set("chat")}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: railMode() === "chat" ? tokens().accentSoft : tokens().surfaceCard,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().textPrimary }}>Lead</Text>
            </Button>
            <Button
              testID="browse-rail-orca"
              onPress={() => railMode.set("orca")}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: railMode() === "orca" ? tokens().accentSoft : tokens().surfaceCard,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().textPrimary }}>
                {tr("orca.title")}
              </Text>
            </Button>
          </View>
          <If
            when={railMode() === "chat"}
            else={
              <View style={{ flex: 1, minHeight: 0, padding: 10 }}>
                <OrcaCollabPanel />
              </View>
            }
          >
            <View style={{ flex: 1, minHeight: 0 }}>
              <SoloMessageStream />
              <View style={{ padding: 10 }}>
                <BeatriceComposer variant="chat" />
              </View>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
