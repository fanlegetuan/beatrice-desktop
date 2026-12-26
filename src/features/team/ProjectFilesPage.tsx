/**
 * [INPUT]:  Active `TeamProjectDetail`, `projectResourcesByProject`, `projectFilesByResource`,
 *           `mutateProjectSharedFileAction`, `removeProjectResourceAction`, and back callbacks.
 * [OUTPUT]: Independent full-page `ProjectFilesPage` matching Electron 2.2.1 (`#94`: `项目 > <name> > 文件`
 *           46px breadcrumb bar, resource heading `demo-web`, canvas-tinted table card with
 *           `名称 | 大小 | 最近修改 | 时间 | [download]`, `#95` `ProjectFilePreviewModal`, plus
 *           writable `shared` cloud file rename/history/delete/mkdir/trash-restore capabilities).
 *           Strictly zero SVN references per ADR-0039.
 * [POS]:    Team Project Files Page (`src/features/team/ProjectFilesPage.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { effect, Picker, platform, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { AppPopover, requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { reportSilentError } from "../../utils/diagnostics";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import {
  loadProjectResourceFilesAction,
  mutateProjectSharedFileAction,
  projectDeletedFiles,
  projectFileHistory,
  projectFilesByResource,
  projectFilesErrorByResource,
  projectResourcesByProject,
  removeProjectResourceAction,
  updateProjectResourceAction,
} from "../../state/teamP1Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import {
  fetchProjectResourceFileBytes,
  fetchProjectResourceGitSizes,
  uploadProjectResourceFileContent,
} from "../../transport/teamP2Client";
import type { ProjectCloudFileEntry, TeamProjectResource } from "../../transport/teamP1Client";
import type { TeamProjectDetail } from "../../transport/types";
import { saveBytesLocally } from "../../utils/desktopDownload";
import {
  filterEntriesForDirectory,
  isBrowsableProjectResource,
  isValidProjectFileName,
  projectFileBreadcrumbs,
} from "./orgPagesModel";
import { ProjectFilePreviewModal } from "./ProjectFilePreviewModal";
import { ProjectFilesTable } from "./ProjectFilesTable";
import { ProjectResourceDialog } from "./ProjectResourceDialog";
import { ProjectSharedFilesFooterPanels } from "./ProjectSharedFilesPanels";
import { readSshFile, zipSshFolder } from "./sshProjectFiles";
import { messageOf } from "../../utils/errors";
import { namesTooLarge, pickFolderFiles, type FolderFile, filesInFolder } from "../../utils/folderPicker";
import type { LocalFile } from "../../utils/localFiles";
import { createFileDrop } from "./fileDrop";

/** Resolves Control Plane file API kind (`"git" | "ssh" | "shared"`) from a ProjectResource record. */
export function resolveProjectResourceApiKind(
  res: { kind?: string; ref?: Record<string, unknown> | null } | null | undefined,
): "shared" | "git" | "ssh" {
  if (!res) return "shared";
  if (res.kind === "ssh") return "ssh";
  if (res.kind === "git") return "git";
  const src = res.ref?.source;
  if (src === "git" || src === "new") return "git";
  return "shared";
}

import { projectFilesPageOpen } from "../../state/teamWaveCStore";
export { projectFilesPageOpen };
export const requestedProjectFileResourceId = signal<string | null>(null);

export function ProjectFilesPage(props: {
  proj: () => TeamProjectDetail;
  onBackToProjects: () => void;
  onBackToDetail: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const selectedResId = signal("");
  effect(() => {
    const req = requestedProjectFileResourceId();
    if (!req) return;
    selectedResId.set(req);
    currentPath.set("");
    requestedProjectFileResourceId.set(null);
  });
  const currentPath = signal("");
  const previewIndex = signal<number>(-1);
  const renamingPath = signal<string | null>(null);
  const renameNameDraft = signal("");
  const uploading = signal(false);
  const downloadingPath = signal<string | null>(null);
  const editingRes = signal<TeamProjectResource | null>(null);
  const branchMenuOpen = signal(false);
  const branchDraft = signal("");
  const switchingBranch = signal(false);
  const gitSizesByRes = signal<Record<string, Record<string, number>>>({});

  const resources = () =>
    (projectResourcesByProject()[props.proj().id] ?? []).filter((r) => isBrowsableProjectResource(r));
  const activeResource = () =>
    resources().find((r) => r.id === selectedResId()) ?? resources()[0] ?? null;
  const activeApiKind = () => resolveProjectResourceApiKind(activeResource());
  const isSharedWritable = () =>
    Boolean(activeResource() && activeResource()!.kind === "awb" && activeResource()!.ref?.source === "shared");
  const activeGitBranch = () => {
    const res = activeResource();
    if (!res || activeApiKind() !== "git") return "";
    const raw = res.ref?.ref;
    return typeof raw === "string" && raw.trim() ? raw.trim() : "main";
  };
  const activeLoadError = () => {
    const res = activeResource();
    return res ? (projectFilesErrorByResource()[res.id] ?? null) : null;
  };

  let lastLoadedKey = "";
  effect(() => {
    const res = activeResource();
    const path = currentPath();
    const mode = connectionMode();
    const creds = credentials();
    if (!res || mode !== "real" || !creds) return;
    const key = `${res.id}:${path}:${typeof res.ref?.ref === "string" ? res.ref.ref : ""}`;
    if (key === lastLoadedKey) return;
    lastLoadedKey = key;
    void loadProjectResourceFilesAction(mode, creds, res, path, refreshCurrentCredentials).then((loaded) => {
      if (resolveProjectResourceApiKind(res) === "git" && loaded.length > 0) {
        const filePaths = loaded.filter((e) => e.kind !== "dir" && !e.size_bytes).map((e) => e.path);
        if (filePaths.length > 0) {
          void fetchProjectResourceGitSizes(creds, res.id, filePaths, refreshCurrentCredentials)
            .then((sizes) => {
              gitSizesByRes.set({
                ...gitSizesByRes(),
                [res.id]: { ...(gitSizesByRes()[res.id] ?? {}), ...sizes },
              });
            })
            .catch((err) => reportSilentError("team.projectFiles.gitSizes", err));
        }
      }
    });
  });

  async function handleDeleteResource(res: TeamProjectResource): Promise<void> {
    const isShared = res.kind === "awb" && res.ref?.source === "shared";
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("team.proj.res.deleteConfirmTitle", { name: res.label || res.id }),
      description: isShared
        ? tr("team.proj.res.deleteSharedWarn")
        : tr("team.proj.res.deleteConfirmDesc"),
      confirmLabel: tr("team.org.projects.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await removeProjectResourceAction(
        connectionMode(),
        credentials(),
        props.proj().id,
        res.id,
        refreshCurrentCredentials,
      );
      if (selectedResId() === res.id) {
        selectedResId.set("");
        currentPath.set("");
      }
      showToast({ title: tr("team.org.projects.delete"), tone: "info" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleSwitchGitBranch(): Promise<void> {
    const res = activeResource();
    const nextBranch = branchDraft().trim();
    if (!res || activeApiKind() !== "git" || !nextBranch || switchingBranch()) return;
    const gitUrl = typeof res.ref?.git_url === "string" ? res.ref.git_url : "";
    if (!gitUrl) return;
    switchingBranch.set(true);
    try {
      const updated = await updateProjectResourceAction(
        connectionMode(),
        credentials(),
        props.proj().id,
        res.id,
        {
          ref: { source: "git", git_url: gitUrl, ref: nextBranch },
          label: res.label,
        },
        refreshCurrentCredentials,
      );
      branchMenuOpen.set(false);
      currentPath.set("");
      lastLoadedKey = "";
      if (updated && connectionMode() === "real") {
        await loadProjectResourceFilesAction(
          connectionMode(),
          credentials(),
          updated,
          "",
          refreshCurrentCredentials,
        );
      }
      showToast({ title: trVars("team.proj.files.gitBranchSwitched", { ref: nextBranch }), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      switchingBranch.set(false);
    }
  }

  /** Files and folders let go over the list. */
  const fileDrop = createFileDrop(
    (files) => handleUploadFiles(files),
    () => isSharedWritable() && !uploading(),
    (folders) => handleUploadFolder(() => Promise.all(folders.map((folder) => filesInFolder(folder))).then((all) => all.flat())),
  );

  async function handleUploadFolder(choose: () => Promise<readonly FolderFile[]> = pickFolderFiles): Promise<void> {
    const res = activeResource();
    if (!res || !isSharedWritable() || uploading()) return;
    let picked: readonly FolderFile[];
    try {
      picked = await choose();
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : tr("team.proj.files.uploadFailed"),
        tone: "error",
      });
      return;
    }
    if (picked.length === 0) return;
    if (namesTooLarge(picked)) showToast({ title: tr("addPkg.tooLarge"), description: namesTooLarge(picked), tone: "error" });
    uploading.set(true);
    const prefix = currentPath();
    const tasks: Array<{ relPath: string; name: string; item: (typeof picked)[number] }> = [];
    for (const item of picked) {
      if (item.status === "tooLarge" || !item.file) continue;
      const rawRel = (item.relativePath || item.name || "").replace(/\\/g, "/").replace(/^\/+/, "");
      if (!rawRel) continue;
      const parts = rawRel.split("/").filter(Boolean);
      if (parts.some((seg) => seg === ".git" || seg === "node_modules" || seg === "..")) continue;
      const relPath = prefix ? `${prefix}/${parts.join("/")}` : parts.join("/");
      tasks.push({ relPath, name: parts[parts.length - 1] || relPath, item });
    }
    let uploadedCount = 0;
    try {
      const CONCURRENCY = 4;
      let cursor = 0;
      const demoAdded: ProjectCloudFileEntry[] = [];
      const worker = async () => {
        while (cursor < tasks.length) {
          const idx = cursor++;
          const task = tasks[idx];
          if (!task || !task.item.file) continue;
          const bytes = new Uint8Array(await task.item.file.arrayBuffer());
          if (connectionMode() === "real" && credentials()) {
            await uploadProjectResourceFileContent(
              credentials()!,
              res.id,
              task.relPath,
              bytes,
              refreshCurrentCredentials,
            );
          } else {
            demoAdded.push({
              path: task.relPath,
              name: task.name,
              kind: "file",
              size_bytes: bytes.byteLength,
              updated_at: "just now",
            });
          }
          uploadedCount += 1;
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, () => worker()));
      if (demoAdded.length > 0) {
        const cur = projectFilesByResource()[res.id] ?? [];
        const addedPaths = new Set(demoAdded.map((d) => d.path));
        projectFilesByResource.set({
          ...projectFilesByResource(),
          [res.id]: [...demoAdded, ...cur.filter((e) => !addedPaths.has(e.path))],
        });
      }
      if (uploadedCount > 0 && connectionMode() === "real" && credentials()) {
        lastLoadedKey = "";
        await loadProjectResourceFilesAction(
          connectionMode(),
          credentials(),
          res,
          prefix,
          refreshCurrentCredentials,
        );
      }
      if (uploadedCount > 0) {
        showToast({
          title: trVars("team.proj.files.uploaded", { count: String(uploadedCount) }),
          tone: "success",
        });
      }
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : tr("team.proj.files.uploadFailed"),
        tone: "error",
      });
    } finally {
      uploading.set(false);
    }
  }

  const rawEntries = () => (activeResource() ? projectFilesByResource()[activeResource()!.id] ?? [] : []);
  const entries = () => {
    const list = filterEntriesForDirectory(rawEntries(), currentPath(), connectionMode() === "demo");
    return [...list].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  };
  const previewableFiles = (): ProjectCloudFileEntry[] =>
    entries().filter((e) => e.kind !== "dir");
  const crumbs = () => projectFileBreadcrumbs(currentPath());

  function resetTransientFileUi(): void {
    renamingPath.set(null);
    projectFileHistory.set([]);
    projectDeletedFiles.set([]);
  }

  function navigateDir(nextPath: string): void {
    currentPath.set(nextPath);
    renamingPath.set(null);
    const res = activeResource();
    if (res && connectionMode() === "real") {
      void loadProjectResourceFilesAction(
        connectionMode(),
        credentials(),
        res,
        nextPath,
        refreshCurrentCredentials,
      );
    }
  }

  function switchResource(resId: string): void {
    selectedResId.set(resId);
    currentPath.set("");
    resetTransientFileUi();
    const res = resources().find((r) => r.id === resId);
    if (res && connectionMode() === "real") {
      void loadProjectResourceFilesAction(connectionMode(), credentials(), res, "", refreshCurrentCredentials);
    }
  }

  function openFilePreview(entry: ProjectCloudFileEntry): void {
    const idx = previewableFiles().findIndex((f) => f.path === entry.path);
    if (idx >= 0) previewIndex.set(idx);
  }

  async function handleCommitRename(oldPath: string): Promise<void> {
    const res = activeResource();
    const nextName = renameNameDraft().trim();
    renamingPath.set(null);
    if (!res || !nextName) return;
    if (!isValidProjectFileName(nextName)) {
      showToast({ title: tr("team.org.files.badName"), tone: "error" });
      return;
    }
    const parent = oldPath.split("/").slice(0, -1).join("/");
    const nextPath = parent ? `${parent}/${nextName}` : nextName;
    if (nextPath === oldPath) return;
    try {
      await mutateProjectSharedFileAction(
        connectionMode(),
        credentials(),
        res.id,
        { kind: "move", from: oldPath, to: nextPath },
        refreshCurrentCredentials,
      );
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleDownloadFile(entry: ProjectCloudFileEntry): Promise<void> {
    const res = activeResource();
    if (!res || downloadingPath()) return;
    const folder = entry.kind === "dir";
    downloadingPath.set(entry.path);
    try {
      let bytes: Uint8Array;
      let contentType = "application/octet-stream";
      if (connectionMode() === "real" && credentials()) {
        const resKind = resolveProjectResourceApiKind(res);
        const fetched =
          resKind === "ssh"
            ? await (folder ? zipSshFolder : readSshFile)(credentials()!, res.id, entry.path, refreshCurrentCredentials)
            : await fetchProjectResourceFileBytes(credentials()!, res.id, { path: entry.path, kind: resKind, folder }, refreshCurrentCredentials);
        bytes = fetched.bytes;
        contentType = fetched.contentType;
      } else {
        bytes = new TextEncoder().encode(`# ${entry.name}\n\n(Demo project file content for ${entry.path})\n`);
        contentType = "text/plain; charset=utf-8";
      }
      const saved = await saveBytesLocally(folder ? `${entry.name}.zip` : entry.name, bytes, contentType);
      showToast({
        title: trVars("team.proj.files.downloaded", { path: saved.path }),
        tone: "success",
      });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : tr("team.proj.files.downloadFailed"),
        tone: "error",
      });
    } finally {
      downloadingPath.set(null);
    }
  }

  async function handleUploadFiles(given?: readonly LocalFile[]): Promise<void> {
    const res = activeResource();
    if (!res || !isSharedWritable() || uploading()) return;
    let picked: readonly LocalFile[];
    try {
      picked = given ?? (await Picker.pickFiles({ multiple: true }));
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : tr("team.proj.files.uploadFailed"),
        tone: "error",
      });
      return;
    }
    if (!Array.isArray(picked) || picked.length === 0) return;
    uploading.set(true);
    let uploadedCount = 0;
    const prefix = currentPath();
    try {
      for (const item of picked) {
        if (item.status === "tooLarge" || !item.file) continue;
        const cleanName = (item.name || "").trim();
        if (!cleanName || !isValidProjectFileName(cleanName)) continue;
        const relPath = prefix ? `${prefix}/${cleanName}` : cleanName;
        const bytes = new Uint8Array(await item.file.arrayBuffer());
        if (connectionMode() === "real" && credentials()) {
          await uploadProjectResourceFileContent(
            credentials()!,
            res.id,
            relPath,
            bytes,
            refreshCurrentCredentials,
          );
        } else {
          const cur = projectFilesByResource()[res.id] ?? [];
          const nextEntry: ProjectCloudFileEntry = {
            path: relPath,
            name: cleanName,
            kind: "file",
            size_bytes: bytes.byteLength,
            updated_at: "just now",
          };
          projectFilesByResource.set({
            ...projectFilesByResource(),
            [res.id]: [nextEntry, ...cur.filter((e) => e.path !== relPath)],
          });
        }
        uploadedCount += 1;
      }
      if (uploadedCount > 0 && connectionMode() === "real" && credentials()) {
        await loadProjectResourceFilesAction(
          connectionMode(),
          credentials(),
          res,
          prefix,
          refreshCurrentCredentials,
        );
      }
      if (uploadedCount > 0) {
        showToast({
          title: trVars("team.proj.files.uploaded", { count: String(uploadedCount) }),
          tone: "success",
        });
      }
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : tr("team.proj.files.uploadFailed"),
        tone: "error",
      });
    } finally {
      uploading.set(false);
    }
  }

  async function handleDeleteFile(entryPath: string, entryName: string): Promise<void> {
    const res = activeResource();
    if (!res) return;
    const targetResId = res.id;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("team.org.files.deleteTitle", { name: entryName }),
      description: tr("team.org.files.deleteDesc"),
      destructive: true,
    });
    if (!ok || activeResource()?.id !== targetResId) return;
    try {
      await mutateProjectSharedFileAction(
        connectionMode(),
        credentials(),
        targetResId,
        { kind: "delete", path: entryPath },
        refreshCurrentCredentials,
      );
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  return (
    <View
      testID="team-project-files-page"
      {...fileDrop.listen}
      style={{
        position: "relative",
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor:
          wallpaperMode() !== "off"
            ? "transparent"
            : themeColor("content-area", tokens().surface),
      }}
    >
      {fileDrop.frame()}
      {/* Top 46px Breadcrumb Bar (`项目 > 示例监控平台 > 文件`, `#94`) */}
      <View
        desktop={WINDOW_DRAG_DESKTOP}
        style={{
          height: TITLE_BAR_HEIGHT,
          paddingLeft: SPACE["5"],
          paddingRight: platform.os === "macos" ? SPACE["4"] : 148,
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
          flexShrink: 0,
        }}
      >
        <Button
          testID="team-project-files-crumb-projects"
          desktop={WINDOW_NO_DRAG_DESKTOP}
          onPress={props.onBackToProjects}
          hoverStyle={{ opacity: 0.78 }}
          style={{ paddingVertical: 2 }}
        >
          <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.nav.projects")}
          </Text>
        </Button>
        <Icon name="chevron-right" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
        <Button
          testID="team-project-files-crumb-detail"
          desktop={WINDOW_NO_DRAG_DESKTOP}
          onPress={props.onBackToDetail}
          hoverStyle={{ opacity: 0.78 }}
          style={{ paddingVertical: 2 }}
        >
          <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1 }}>
            {props.proj().name}
          </Text>
        </Button>
        <Icon name="chevron-right" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
        <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("team.proj.detail.filesBtn")}
        </Text>
      </View>

      <Scroll
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{
          paddingHorizontal: SPACE["6"],
          paddingVertical: SPACE["5"],
          gap: SPACE["3"],
        }}
      >
        {/* Resource Heading + Optional Switcher + Writable Shared Recently-Deleted trigger */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"], flexWrap: "wrap" }}>
          <View testID="team-proj-files-crumbs" style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
            <Button onPress={() => navigateDir("")} hoverStyle={{ opacity: 0.8 }}>
              <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                {activeResource()?.label || props.proj().name}
              </Text>
            </Button>
            <Each of={crumbs()} key={(seg) => seg}>
              {(seg, idx) => (
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                  <Icon name="chevron-right" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  <Button onPress={() => navigateDir(crumbs().slice(0, idx() + 1).join("/"))}>
                    <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {seg()}
                    </Text>
                  </Button>
                </View>
              )}
            </Each>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], flexWrap: "wrap" }}>
            <If when={resources().length > 0}>
              <Each of={resources()} key={(r) => r.id}>
                {(res) => {
                  const active = () => activeResource()?.id === res().id;
                  return (
                    <View
                      testID={`team-proj-res-${res().id}`}
                      style={{
                        height: 26,
                        paddingHorizontal: SPACE["2.5"],
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: active()
                          ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                          : themeColor("border-default", tokens().borderDefault),
                        backgroundColor: active()
                          ? themeColor("surface-chip", tokens().surfaceChip)
                          : themeColor("surface-elevated", tokens().surfaceElevated),
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE["1.5"],
                      }}
                    >
                      <Button onPress={() => switchResource(res().id)}>
                        <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                          {res().label}
                        </Text>
                      </Button>
                      <Button
                        testID={`team-proj-res-edit-${res().id}`}
                        accessibilityLabel={`${tr("team.proj.res.editBtn")} ${res().label}`}
                        onPress={() => editingRes.set(res())}
                        style={{ padding: 1 }}
                      >
                        <Icon name="pencil" size={10} color={themeColor("text-secondary", tokens().textSecondary)} />
                      </Button>
                      <Button
                        testID={`team-proj-res-del-${res().id}`}
                        accessibilityLabel={`${tr("team.org.projects.delete")} ${res().label}`}
                        onPress={() => void handleDeleteResource(res())}
                        style={{ padding: 1 }}
                      >
                        <Icon name="x" size={10} color={themeColor("error-fg", tokens().destructive)} />
                      </Button>
                    </View>
                  );
                }}
              </Each>
            </If>
            <If when={activeApiKind() === "git" && Boolean(activeResource())}>
              <AppPopover
                open={branchMenuOpen()}
                onOpenChange={({ open }) => {
                  branchMenuOpen.set(open);
                  if (open) branchDraft.set(activeGitBranch());
                }}
                placement="bottom"
                align="end"
                popupStyle={{ width: 248, padding: SPACE["2.5"] }}
                trigger={
                  <Button
                    testID="team-proj-files-git-branch-trigger"
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 26,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1"],
                    }}
                  >
                    <Icon name="git-branch" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {activeGitBranch()}
                    </Text>
                    <Icon name="chevron-down" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </Button>
                }
              >
                <View testID="team-proj-files-git-branch-popover" style={{ gap: SPACE["2"] }}>
                  <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("team.proj.files.gitBranch")}
                  </Text>
                  <Input
                    autoCorrect={false}
                    testID="team-proj-files-git-branch-input"
                    value={branchDraft()}
                    placeholder={tr("team.proj.files.gitBranchPlaceholder")}
                    onChange={({ value }) => branchDraft.set(value)}
                    onSubmit={() => void handleSwitchGitBranch()}
                    style={{
                      height: 30,
                      paddingHorizontal: SPACE["2.5"],
                      borderRadius: RADIUS.md,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      fontSize: FONT.xs,
                      color: themeColor("text-primary", tokens().textPrimary),
                    }}
                  />
                  <Button
                    testID="team-proj-files-git-branch-apply"
                    disabled={switchingBranch() || !branchDraft().trim()}
                    onPress={() => void handleSwitchGitBranch()}
                    style={{
                      height: 28,
                      borderRadius: RADIUS.md,
                      backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                      {tr("team.proj.files.gitBranchSwitch")}
                    </Text>
                  </Button>
                </View>
              </AppPopover>
            </If>
            <If when={isSharedWritable() && Boolean(activeResource())}>
              <Button
                testID="team-proj-files-upload-btn"
                disabled={uploading()}
                onPress={() => void handleUploadFiles()}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 26,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1"],
                }}
              >
                <Icon name="upload" size={12} color={themeColor("text-primary", tokens().textPrimary)} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.proj.files.upload")}
                </Text>
              </Button>
              <Button
                testID="team-proj-files-upload-folder-btn"
                disabled={uploading()}
                onPress={() => void handleUploadFolder()}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 26,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1"],
                }}
              >
                <Icon name="folder-up" size={12} color={themeColor("text-primary", tokens().textPrimary)} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.proj.files.uploadFolder")}
                </Text>
              </Button>
              <Button
                testID="team-proj-files-deleted-btn"
                onPress={() => {
                  const res = activeResource();
                  if (!res) return;
                  void mutateProjectSharedFileAction(
                    connectionMode(),
                    credentials(),
                    res.id,
                    { kind: "deleted" },
                    refreshCurrentCredentials,
                  );
                }}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 26,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.p1.recentlyDeleted")}
                </Text>
              </Button>
            </If>
          </View>
        </View>

        <ProjectFilesTable
          entries={entries}
          currentPath={currentPath}
          crumbs={crumbs}
          activeResource={activeResource}
          activeLoadError={activeLoadError}
          isSharedWritable={isSharedWritable}
          gitSizesByRes={gitSizesByRes}
          renamingPath={renamingPath}
          renameNameDraft={renameNameDraft}
          downloadingPath={downloadingPath}
          onNavigateDir={navigateDir}
          onRetryLoad={() => {
            const res = activeResource();
            if (!res) return;
            lastLoadedKey = "";
            void loadProjectResourceFilesAction(
              connectionMode(),
              credentials(),
              res,
              currentPath(),
              refreshCurrentCredentials,
            );
          }}
          onOpenFilePreview={openFilePreview}
          onCommitRename={handleCommitRename}
          onOpenFileHistory={(entry) => {
            const res = activeResource();
            if (!res) return;
            void mutateProjectSharedFileAction(
              connectionMode(),
              credentials(),
              res.id,
              { kind: "history", path: entry.path },
              refreshCurrentCredentials,
            );
          }}
          onDeleteFile={handleDeleteFile}
          onDownloadFile={handleDownloadFile}
        />

        <If when={isSharedWritable() && Boolean(activeResource())}>
          <ProjectSharedFilesFooterPanels
            resourceId={() => activeResource()?.id ?? ""}
            currentPath={() => currentPath()}
          />
        </If>
      </Scroll>

      <ProjectFilePreviewModal
        open={() => previewIndex() >= 0}
        resourceId={() => activeResource()?.id ?? ""}
        resourceKind={() => resolveProjectResourceApiKind(activeResource())}
        files={previewableFiles}
        activeIndex={() => previewIndex()}
        onSelectIndex={(next) => previewIndex.set(next)}
        onClose={() => previewIndex.set(-1)}
      />

      <ProjectResourceDialog
        open={() => Boolean(editingRes())}
        projectId={() => props.proj().id}
        editing={() => editingRes()}
        onOpenChange={(open) => {
          if (!open) editingRes.set(null);
        }}
      />
    </View>
  );
}
