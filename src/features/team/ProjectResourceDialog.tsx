/**
 * [INPUT]:  `open`, `onOpenChange`, `projectId`, `addProjectResourceAction`, and `sshHosts`.
 * [OUTPUT]: Centered 480px `ProjectResourceDialog` matching Electron 2.2.1 (`#97`: 3 segmented tabs
 *           `共享文件夹 | Git 仓库 | SSH 机器` with ZERO SVN per ADR-0039, folder picker + name input
 *           + collaboration hint + `取消 / 保存`).
 * [POS]:    Team Project Add Resource modal (`src/features/team/ProjectResourceDialog.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { showToast } from "../../components/ui";
import { isChinese, tr } from "../../i18n";
import { activeSpace, activeSpaceId, connectionMode, credentials, openTeamSpaceSettings, refreshCurrentCredentials } from "../../state/appStore";
import {
  addProjectResourceAction,
  loadProjectResourceFilesAction,
  projectFilesByResource,
  removeProjectResourceAction,
  spaceVcsConnections,
  updateProjectResourceAction,
} from "../../state/teamP1Store";
import { spaceProjects } from "../../state/teamStore";
import { canManageSshMachine, gitUrlProblem, projectResourceErrorText, splitGitUrlRef } from "./orgPagesModel";
import type { TeamProjectResource } from "../../transport/teamP1Client";
import { browseProjectSshDirectories, uploadProjectResourceFileContent } from "../../transport/teamP2Client";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { ProjectResourceSshTab } from "./ProjectResourceSshTab";
import { TeamDialogShell } from "./TeamDialogShell";
import { messageOf } from "../../utils/errors";
import { namesTooLarge, pickFolderFiles, type FolderFile } from "../../utils/folderPicker";

type ResourceTab = "shared" | "git" | "ssh";

export function ProjectResourceDialog(props: {
  open: () => boolean;
  projectId: () => string;
  editing?: () => TeamProjectResource | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <If when={props.open()}>
      <ProjectResourceDialogInner
        projectId={props.projectId}
        editing={props.editing}
        onOpenChange={props.onOpenChange}
      />
    </If>
  );
}

function ProjectResourceDialogInner(props: {
  projectId: () => string;
  editing?: () => TeamProjectResource | null;
  onOpenChange: (open: boolean) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const editRes = props.editing?.() ?? null;
  const initialTab: ResourceTab = editRes
    ? editRes.kind === "ssh"
      ? "ssh"
      : editRes.ref?.source === "git" || editRes.ref?.source === "new"
        ? "git"
        : "shared"
    : "shared";
  const tab = signal<ResourceTab>(initialTab);
  const gitMode = signal<"existing" | "new">(editRes?.ref?.source === "new" ? "new" : "existing");
  const newRepoNameDraft = signal("");
  const configuredVcs = () => spaceVcsConnections().find((c) => Boolean(c.repo_namespace?.trim())) ?? null;
  const currentProject = () => spaceProjects().find((p) => p.id === props.projectId()) ?? null;
  const canManageSsh = () => canManageSshMachine(activeSpace()?.role, currentProject(), credentials()?.userId);
  const pickedLocalFolder = signal<string>("");
  const pickedLocalFiles = signal<readonly FolderFile[]>([]);
  const labelDraft = signal(editRes?.label ?? "");
  const gitUrlDraft = signal(typeof editRes?.ref?.git_url === "string" ? editRes.ref.git_url : "");
  const gitBranchDraft = signal(typeof editRes?.ref?.ref === "string" ? editRes.ref.ref : "main");
  const sshSourceHostId = signal("");
  const sshHostDraft = signal(typeof editRes?.ref?.host === "string" ? editRes.ref.host : "");
  const sshUserDraft = signal(typeof editRes?.ref?.user === "string" ? editRes.ref.user : "root");
  const sshPortDraft = signal(editRes?.ref?.port !== undefined ? String(editRes.ref.port) : "22");
  const sshAuthDraft = signal<"key" | "password">(editRes?.ref?.auth === "password" ? "password" : "key");
  const sshSecretDraft = signal("");
  const sshDirDraft = signal(typeof editRes?.ref?.dir === "string" ? editRes.ref.dir : "");
  const sshBrowseOpen = signal(false);
  const sshBrowsePath = signal("~");
  const sshBrowseEntries = signal<Array<{ name: string; type: string }>>([]);
  const sshBrowseLoading = signal(false);
  const sshBrowseError = signal<string | null>(null);
  const saving = signal(false);

  async function handleBrowseSshDir(targetPath: string): Promise<void> {
    const sp = activeSpaceId();
    const creds = credentials();
    sshBrowseOpen.set(true);
    sshBrowseError.set(null);
    if (connectionMode() !== "real" || !creds || !sp) {
      sshBrowsePath.set(targetPath || "~");
      sshBrowseEntries.set([
        { name: "workspace", type: "dir" },
        { name: "deploy", type: "dir" },
      ]);
      return;
    }
    const sourceHostId = sshSourceHostId().trim();
    const portNum = Number(sshPortDraft().trim() || "22");
    const host = sshHostDraft().trim();
    const user = sshUserDraft().trim();
    const secret = sshSecretDraft().trim();
    let body: Parameters<typeof browseProjectSshDirectories>[2];
    if (sourceHostId) {
      body = {
        project_id: props.projectId(),
        ...(editRes ? { resource_id: editRes.id } : {}),
        path: targetPath || "~",
        source_host_id: sourceHostId,
      };
    } else {
      if (!host || !user || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        sshBrowseError.set(tr("team.org.files.sshInvalidHost"));
        return;
      }
      body = {
        project_id: props.projectId(),
        ...(editRes ? { resource_id: editRes.id } : {}),
        path: targetPath || "~",
        ref: { host, port: portNum, user, auth: sshAuthDraft() },
        ...(secret ? { secret } : {}),
      };
    }
    sshBrowseLoading.set(true);
    try {
      const res = await browseProjectSshDirectories(creds, sp, body, refreshCurrentCredentials);
      sshBrowsePath.set(res.path || targetPath || "~");
      sshBrowseEntries.set(
        res.entries
          .filter((e) => Boolean(e.name) && (!e.type || e.type === "dir" || e.type === "directory"))
          .map((e) => ({ name: String(e.name), type: String(e.type || "dir") })),
      );
    } catch (err) {
      sshBrowseError.set(messageOf(err));
    } finally {
      sshBrowseLoading.set(false);
    }
  }

  async function handlePickFolder(): Promise<void> {
    try {
      const picked = await pickFolderFiles().catch((err) => {
        showToast({ title: messageOf(err), tone: "error" });
        return [];
      });
      if (picked.length > 0) {
        if (namesTooLarge(picked)) showToast({ title: tr("addPkg.tooLarge"), description: namesTooLarge(picked), tone: "error" });
        pickedLocalFiles.set(picked);
        const firstRel = picked[0]?.relativePath || picked[0]?.name || "";
        const rootName = firstRel.split("/")[0] || firstRel;
        if (rootName) {
          pickedLocalFolder.set(rootName);
          if (!labelDraft().trim()) labelDraft.set(rootName);
        }
      }
    } catch {
      // Picker cancelled or unsupported in headless test environment
    }
  }

  async function handleSave(): Promise<void> {
    if (saving()) return;
    const pid = props.projectId();
    if (!pid) return;

    if (editRes) {
      if (tab() === "ssh" && !canManageSsh()) return;
      // Cross-type replacement (git <-> ssh): create new first, only remove old after create succeeds.
      if (initialTab !== "shared" && tab() !== "shared" && tab() !== initialTab) {
        let newPayload:
          | { kind: "awb"; ref: { source: "git"; git_url: string; ref?: string }; label?: string }
          | { kind: "ssh"; ref: { host?: string; port?: number; user?: string; auth?: "key" | "password"; dir?: string }; source_host_id?: string; secret?: string; label?: string };
        if (tab() === "git") {
          const split = splitGitUrlRef(gitUrlDraft());
          const problem = gitUrlProblem(split.url);
          if (problem) {
            showToast({
              title:
                problem === "credentials"
                  ? tr("team.proj.res.gitUrlCredentialsForbidden")
                  : tr("team.proj.res.gitUrlInvalid"),
              tone: "error",
            });
            return;
          }
          const branch = (gitBranchDraft().trim() || split.ref || "").trim();
          newPayload = {
            kind: "awb",
            ref: { source: "git", git_url: split.url, ...(branch ? { ref: branch } : {}) },
            label: labelDraft().trim() || split.url.split("/").pop()?.replace(/\.git$/, "") || split.url,
          };
        } else {
          const dir = sshDirDraft().trim();
          const sourceHostId = sshSourceHostId().trim();
          if (sourceHostId) {
            newPayload = { kind: "ssh", source_host_id: sourceHostId, ref: dir ? { dir } : {}, label: labelDraft().trim() || sourceHostId };
          } else {
            const host = sshHostDraft().trim();
            const user = sshUserDraft().trim();
            const portNum = Number(sshPortDraft().trim() || "22");
            const secret = sshSecretDraft().trim();
            if (!host || !user || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
              showToast({ title: tr("team.org.files.sshInvalidHost"), tone: "error" });
              return;
            }
            if (connectionMode() === "real" && !secret) {
              showToast({ title: tr("team.org.files.sshSecretRequired"), tone: "error" });
              return;
            }
            newPayload = {
              kind: "ssh",
              ref: { host, port: portNum, user, auth: sshAuthDraft(), ...(dir ? { dir } : {}) },
              ...(secret ? { secret } : {}),
              label: labelDraft().trim() || `${user}@${host}`,
            };
          }
        }
        saving.set(true);
        try {
          await addProjectResourceAction(connectionMode(), credentials(), pid, newPayload, refreshCurrentCredentials);
          await removeProjectResourceAction(connectionMode(), credentials(), pid, editRes.id, refreshCurrentCredentials);
          showToast({ title: tr("team.proj.res.updated"), tone: "success" });
          props.onOpenChange(false);
        } catch (err) {
          showToast({ title: projectResourceErrorText(err, isChinese()), tone: "error" });
        } finally {
          saving.set(false);
        }
        return;
      }
      let patchBody: { ref?: Record<string, unknown>; label?: string; secret?: string };
      if (tab() === "git") {
        const url = gitUrlDraft().trim();
        if (!url) return;
        const branch = gitBranchDraft().trim();
        patchBody = {
          ref: { source: "git", git_url: url, ...(branch ? { ref: branch } : {}) },
          label: labelDraft().trim() || url.split("/").pop()?.replace(/\.git$/, "") || url,
        };
      } else if (tab() === "ssh") {
        const host = sshHostDraft().trim();
        const user = sshUserDraft().trim();
        const portNum = Number(sshPortDraft().trim() || "22");
        const dir = sshDirDraft().trim();
        const secret = sshSecretDraft().trim();
        if (!host || !user || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          showToast({ title: tr("team.org.files.sshInvalidHost"), tone: "error" });
          return;
        }
        const origRef = editRes.ref ?? {};
        const loginChanged =
          host !== String(origRef.host ?? "") ||
          portNum !== Number(origRef.port ?? 22) ||
          user !== String(origRef.user ?? "") ||
          sshAuthDraft() !== (origRef.auth === "password" ? "password" : "key");
        const hasSecret = Boolean((editRes as { has_secret?: boolean }).has_secret);
        if (connectionMode() === "real" && !secret && (loginChanged || !hasSecret)) {
          showToast({ title: tr("team.org.files.sshSecretRequired"), tone: "error" });
          return;
        }
        patchBody = {
          ref: { host, port: portNum, user, auth: sshAuthDraft(), ...(dir ? { dir } : {}) },
          label: labelDraft().trim() || `${user}@${host}`,
          ...(secret ? { secret } : {}),
        };
      } else {
        patchBody = {
          label: labelDraft().trim() || editRes.label || tr("team.proj.res.tabShared"),
        };
      }
      saving.set(true);
      try {
        await updateProjectResourceAction(
          connectionMode(),
          credentials(),
          pid,
          editRes.id,
          patchBody,
          refreshCurrentCredentials,
        );
        showToast({ title: tr("team.proj.res.updated"), tone: "success" });
        props.onOpenChange(false);
      } catch (err) {
        showToast({ title: projectResourceErrorText(err, isChinese()), tone: "error" });
      } finally {
        saving.set(false);
      }
      return;
    }

    let payload:
      | { kind: "awb"; ref: { source: "shared" | "git" | "new"; git_url?: string; ref?: string; name?: string; blob_id?: string }; label?: string }
      | { kind: "ssh"; ref: { host?: string; port?: number; user?: string; auth?: "key" | "password"; dir?: string }; source_host_id?: string; secret?: string; label?: string };

    if (tab() === "git") {
      if (gitMode() === "new") {
        if (!configuredVcs()) {
          showToast({
            title: tr("team.proj.res.vcsGroupRequired"),
            tone: "error",
          });
          return;
        }
        const repoName = newRepoNameDraft().trim();
        payload = {
          kind: "awb",
          ref: { source: "new", ...(repoName ? { name: repoName } : {}) },
          label: labelDraft().trim() || repoName || undefined,
        };
      } else {
        const split = splitGitUrlRef(gitUrlDraft());
        const problem = gitUrlProblem(split.url);
        if (problem) {
          showToast({
            title:
              problem === "credentials"
                ? tr("team.proj.res.gitUrlCredentialsForbidden")
                : tr("team.proj.res.gitUrlInvalid"),
            tone: "error",
          });
          return;
        }
        const branch = (gitBranchDraft().trim() || split.ref || "").trim();
        payload = {
          kind: "awb",
          ref: { source: "git", git_url: split.url, ...(branch ? { ref: branch } : {}) },
          label: labelDraft().trim() || split.url.split("/").pop()?.replace(/\.git$/, "") || split.url,
        };
      }
    } else if (tab() === "ssh") {
      if (!canManageSsh()) return;
      const dir = sshDirDraft().trim();
      const sourceHostId = sshSourceHostId().trim();
      if (sourceHostId) {
        payload = {
          kind: "ssh",
          source_host_id: sourceHostId,
          ref: dir ? { dir } : {},
          label: labelDraft().trim() || sourceHostId,
        };
      } else {
        const host = sshHostDraft().trim();
        const user = sshUserDraft().trim();
        const portNum = Number(sshPortDraft().trim() || "22");
        const secret = sshSecretDraft().trim();
        if (!host || !user || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          showToast({ title: tr("team.org.files.sshInvalidHost"), tone: "error" });
          return;
        }
        if (connectionMode() === "real" && !secret) {
          showToast({ title: tr("team.org.files.sshSecretRequired"), tone: "error" });
          return;
        }
        payload = {
          kind: "ssh",
          ref: { host, port: portNum, user, auth: sshAuthDraft(), ...(dir ? { dir } : {}) },
          ...(secret ? { secret } : {}),
          label: labelDraft().trim() || `${user}@${host}`,
        };
      }
    } else {
      payload = {
        kind: "awb",
        ref: { source: "shared" },
        label: labelDraft().trim() || tr("team.proj.res.tabShared"),
      };
    }

    saving.set(true);
    try {
      const created = await addProjectResourceAction(
        connectionMode(),
        credentials(),
        pid,
        payload,
        refreshCurrentCredentials,
      );
      const localFiles = tab() === "shared" ? pickedLocalFiles() : [];
      if (tab() === "shared" && localFiles.length > 0 && created?.id) {
        const rootPrefix = pickedLocalFolder().trim();
        let uploaded = 0;
        const demoEntries: Array<{ path: string; name: string; kind: "file"; size_bytes: number; updated_at: string }> = [];
        for (const item of localFiles) {
          if (item.status === "tooLarge" || !item.file) continue;
          const rawRel = (item.relativePath || item.name || "").replace(/\\/g, "/").replace(/^\/+/, "");
          if (!rawRel) continue;
          const parts = rawRel.split("/").filter(Boolean);
          if (parts.some((seg) => seg === ".git" || seg === "node_modules" || seg === "..")) continue;
          const stripped = rootPrefix && parts.length > 1 && parts[0] === rootPrefix ? parts.slice(1) : parts;
          const relPath = stripped.join("/");
          if (!relPath) continue;
          const bytes = new Uint8Array(await item.file.arrayBuffer());
          if (connectionMode() === "real" && credentials()) {
            await uploadProjectResourceFileContent(
              credentials()!,
              created.id,
              relPath,
              bytes,
              refreshCurrentCredentials,
            );
          } else {
            demoEntries.push({
              path: relPath,
              name: stripped[stripped.length - 1] || relPath,
              kind: "file",
              size_bytes: bytes.byteLength,
              updated_at: "just now",
            });
          }
          uploaded += 1;
        }
        if (uploaded > 0) {
          if (connectionMode() === "real" && credentials()) {
            await loadProjectResourceFilesAction(
              connectionMode(),
              credentials(),
              created,
              "",
              refreshCurrentCredentials,
            );
          } else if (demoEntries.length > 0) {
            projectFilesByResource.set({
              ...projectFilesByResource(),
              [created.id]: [...demoEntries, ...(projectFilesByResource()[created.id] ?? [])],
            });
          }
        }
      }
      showToast({ title: tr("team.p1.resourceAdded"), tone: "success" });
      props.onOpenChange(false);
    } catch (err) {
      showToast({ title: projectResourceErrorText(err, isChinese()), tone: "error" });
    } finally {
      saving.set(false);
    }
  }

  const pillInputStyle = () => ({
    height: 36,
    paddingHorizontal: SPACE["3.5"],
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
    fontSize: FONT["13"],
    color: themeColor("text-primary", tokens().textPrimary),
    placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
  });

  const canSave = () => {
    if (saving()) return false;
    if (tab() === "git") return gitMode() === "new" ? Boolean(configuredVcs()) : Boolean(gitUrlDraft().trim());
    if (tab() === "ssh") return Boolean(sshSourceHostId().trim() || (sshHostDraft().trim() && sshUserDraft().trim()));
    return true;
  };

  return (
    <TeamDialogShell
      testID="team-project-resource-dialog"
      escapeId="team-project-resource-dialog"
      onClose={() => props.onOpenChange(false)}
      canDismiss={() => !saving()}
      onSubmitShortcut={() => void handleSave()}
      cardStyle={() => ({
        width: 492,
        maxWidth: "94%",
        padding: SPACE["5"],
        gap: SPACE["3"],
      })}
    >
          <Text style={{ fontSize: 16, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
            {editRes ? tr("team.proj.res.editTitle") : tr("team.proj.res.modalTitle")}
          </Text>

          {/* 3-Tab Segmented Switch (`共享文件夹 | Git 仓库 | SSH 机器` — ZERO SVN per ADR-0039) */}
          <If when={!editRes || (initialTab !== "shared" && canManageSsh())}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              padding: 3,
              borderRadius: RADIUS.full,
              backgroundColor: themeColor("segmented-track", tokens().surfaceChip),
            }}
          >
            {(
              editRes
                ? ([
                    { id: "git", label: tr("team.proj.res.tabGit") },
                    { id: "ssh", label: tr("team.proj.res.tabSsh") },
                  ] as const)
                : ([
                    { id: "shared", label: tr("team.proj.res.tabShared") },
                    { id: "git", label: tr("team.proj.res.tabGit") },
                    ...(canManageSsh() ? ([{ id: "ssh", label: tr("team.proj.res.tabSsh") }] as const) : []),
                  ] as const)
            ).map((item) => {
              const active = () => tab() === item.id;
              return (
                <Button
                  testID={`team-proj-res-kind-${item.id}`}
                  onPress={() => tab.set(item.id)}
                  style={{
                    flex: 1,
                    height: 30,
                    borderRadius: RADIUS.full,
                    backgroundColor: active()
                      ? themeColor("segmented-selected-bg", tokens().surfaceElevated)
                      : "transparent",
                    boxShadow: active() ? themeShadow("chipRaised") : undefined,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT["13"],
                      fontWeight: active() ? WEIGHT.medium : WEIGHT.normal,
                      color: active()
                        ? themeColor("text-primary", tokens().textPrimary)
                        : themeColor("text-secondary", tokens().textSecondary),
                    }}
                  >
                    {item.label}
                  </Text>
                </Button>
              );
            })}
          </View>
          </If>

          {/* Tab 1: Shared Folder (`#97`) */}
          <If when={tab() === "shared"}>
            <View style={{ gap: SPACE["3"] }}>
              <If when={!editRes}>
              <View style={{ gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.proj.res.initContent")}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                  <Button
                    testID="team-proj-res-pick-folder"
                    onPress={() => void handlePickFolder()}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["3.5"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.proj.res.pickFolder")}
                    </Text>
                  </Button>
                  <If when={Boolean(pickedLocalFolder())}>
                    <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                      {pickedLocalFolder()}
                    </Text>
                  </If>
                </View>
                <Text style={{ fontSize: FONT["11"], lineHeight: 17, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.proj.res.initContentHint")}
                </Text>
              </View>
              </If>

              <View style={{ gap: SPACE["1.5"] }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.proj.res.nameOptional")}
                </Text>
                <Input
                  autoCorrect={false}
                  testID="team-proj-res-label-input"
                  value={labelDraft()}
                  onChange={({ value }) => labelDraft.set(value)}
                  style={pillInputStyle()}
                />
              </View>

              <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("team.proj.res.sharedSyncHint")}
              </Text>
            </View>
          </If>

          {/* Tab 2: Git Repository */}
          <If when={tab() === "git"}>
            <View style={{ gap: SPACE["2.5"] }}>
              <If when={!editRes}>
                <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
                  {(
                    [
                      { id: "existing" as const, label: tr("team.proj.res.gitModeExisting") },
                      { id: "new" as const, label: tr("team.proj.res.gitModeNew") },
                    ] as const
                  ).map((opt) => (
                    <Button
                      testID={`team-proj-res-git-mode-${opt.id}`}
                      onPress={() => gitMode.set(opt.id)}
                      style={{
                        paddingHorizontal: SPACE["2.5"],
                        paddingVertical: 4,
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor:
                          gitMode() === opt.id
                            ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                            : themeColor("border-default", tokens().borderDefault),
                        backgroundColor:
                          gitMode() === opt.id
                            ? themeColor("settings-menu-bg-selected", tokens().accentSoft)
                            : "transparent",
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {opt.label}
                      </Text>
                    </Button>
                  ))}
                </View>
              </If>

              <If when={gitMode() === "new" && !editRes}>
                <If
                  when={Boolean(configuredVcs())}
                  else={
                    <View
                      style={{
                        padding: SPACE["3"],
                        borderRadius: RADIUS.md,
                        backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                        gap: SPACE["2"],
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {tr("team.proj.res.connectGitLabHint")}
                      </Text>
                      <Button
                        onPress={() => {
                          props.onOpenChange(false);
                          openTeamSpaceSettings(activeSpaceId(), "code");
                        }}
                        style={{ alignSelf: "flex-start" }}
                      >
                        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                          {tr("team.proj.res.openCodeSettings")}
                        </Text>
                      </Button>
                    </View>
                  }
                >
                  <View style={{ gap: SPACE["1"] }}>
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {tr("team.proj.res.newRepoNameOptional")}
                    </Text>
                    <Input
                      autoCorrect={false}
                      testID="team-proj-res-new-repo-name"
                      value={newRepoNameDraft()}
                      placeholder={configuredVcs()?.repo_namespace ?? ""}
                      onChange={({ value }) => newRepoNameDraft.set(value)}
                      style={pillInputStyle()}
                    />
                  </View>
                </If>
              </If>

              <If when={gitMode() === "existing" || Boolean(editRes)}>
                <View style={{ gap: SPACE["1"] }}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("team.proj.res.gitUrl")}
                  </Text>
                  <Input
                    autoCorrect={false}
                    testID="team-proj-res-git-url"
                    value={gitUrlDraft()}
                    placeholder="https://github.com/org/repo.git"
                    onChange={({ value }) => {
                      const prev = gitUrlDraft();
                      gitUrlDraft.set(value);
                      if (value.trim() !== prev.trim() && gitBranchDraft()) {
                        gitBranchDraft.set("");
                      }
                    }}
                    onBlur={() => {
                      const split = splitGitUrlRef(gitUrlDraft());
                      if (split.ref) {
                        gitUrlDraft.set(split.url);
                        gitBranchDraft.set(split.ref);
                      }
                    }}
                    style={pillInputStyle()}
                  />
                </View>
                <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                  <View style={{ flex: 1, gap: SPACE["1"] }}>
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                      {tr("team.proj.res.gitBranch")}
                    </Text>
                    <Input
                      autoCorrect={false}
                      value={gitBranchDraft()}
                      placeholder={tr("team.proj.res.defaultBranch")}
                      onChange={({ value }) => gitBranchDraft.set(value)}
                      style={pillInputStyle()}
                    />
                  </View>
                  <View style={{ flex: 1, gap: SPACE["1"] }}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("team.proj.res.nameOptional")}
                  </Text>
                  <Input
                    autoCorrect={false}
                    testID="team-proj-res-label-input"
                    value={labelDraft()}
                    onChange={({ value }) => labelDraft.set(value)}
                    style={pillInputStyle()}
                  />
                </View>
                </View>
              </If>
            </View>
          </If>

          {/* Tab 3: SSH Machine (saved host or manual key/password credentials) */}
          <If when={tab() === "ssh"}>
            <ProjectResourceSshTab
              isEditing={Boolean(editRes)}
              sshSourceHostId={sshSourceHostId}
              sshHostDraft={sshHostDraft}
              sshUserDraft={sshUserDraft}
              sshPortDraft={sshPortDraft}
              sshAuthDraft={sshAuthDraft}
              sshSecretDraft={sshSecretDraft}
              sshDirDraft={sshDirDraft}
              labelDraft={labelDraft}
              sshBrowseOpen={sshBrowseOpen}
              sshBrowsePath={sshBrowsePath}
              sshBrowseEntries={sshBrowseEntries}
              sshBrowseLoading={sshBrowseLoading}
              sshBrowseError={sshBrowseError}
              onBrowseSshDir={handleBrowseSshDir}
            />
          </If>

          {/* Footer (`取消` + `保存`) */}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"], paddingTop: SPACE["1"] }}>
            <Button
              testID="team-proj-res-cancel"
              onPress={() => props.onOpenChange(false)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 34,
                paddingHorizontal: SPACE["4"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("dialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="team-proj-res-add-btn"
              disabled={!canSave()}
              onPress={() => void handleSave()}
              hoverStyle={canSave() ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) } : undefined}
              style={{
                height: 34,
                paddingHorizontal: SPACE["4"],
                borderRadius: RADIUS.full,
                backgroundColor: canSave()
                  ? themeColor("surface-chip", tokens().surfaceChip)
                  : themeColor("surface-hover-soft", tokens().surfaceChip),
                opacity: canSave() ? 1 : 0.6,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.proj.res.save")}
              </Text>
            </Button>
          </View>
    </TeamDialogShell>
  );
}
