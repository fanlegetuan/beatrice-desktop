/**
 * [INPUT]:  Active `TeamSkillItem` getter, guest flag getter, `skillDetailsById`, `skillFilesById`,
 *           `spaceLabels`, `updateTeamSkill`, `putTeamSkillFile`, `renameTeamSkillFile`,
 *           `deleteTeamSkillFile`, `refreshTeamSkillFromSource`, `deleteTeamSkill`.
 * [OUTPUT]: `createSkillDetailController` & `SkillDetailController` owning all signals,
 *           file draft/baseline state (`linkedSignal`), real-mode hydration/version-sync
 *           `effect()`s, and CRUD/conflict/unsaved-prompt handlers for `SkillDetailSection`.
 * [POS]:    State/action controller for Team Skill Detail (`src/features/team/skillDetailController.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, effect, linkedSignal, openUrl, signal, untracked } from "nsh";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { reportSilentError } from "../../utils/diagnostics";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { stripSkillFrontmatter } from "../../state/p2NodeStore";
import { spaceLabels } from "../../state/teamSpaceSettingsStore";
import { selectedSkillId, spaceSkills } from "../../state/teamStore";
import {
  applySkillDetailToStores,
  loadSkillFilesAndVersions,
  normalizeSkillDetailPayload,
  skillDetailsById,
  skillFilesById,
} from "../../state/teamWaveCStore";
import {
  deleteTeamSkillFile,
  putTeamSkillFile,
  renameTeamSkillFile,
} from "../../transport/team/orgApi";
import { fetchSpaceLabels } from "../../transport/team/spacesApi";
import {
  deleteTeamSkill,
  refreshTeamSkillFromSource,
  updateTeamSkill,
} from "../../transport/teamP2/orgSpaceApi";
import type { TeamSkillDetail, TeamSkillFile, TeamSkillItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { isSkillUpdatable } from "./orgPagesModel";
import {
  SKILL_MAIN_FILE,
  isMarkdownSkillFile,
  parseSkillVersionConflict,
  resolveSkillRelativeLink,
} from "./skillTreeModel";

/** The file that is open: as the server had it, and as it stands here. */
interface OpenFile {
  skillId: string;
  path: string;
  version: number;
  saved: string;
  draft: string;
}

export function serverContentForPath(d: TeamSkillDetail, path: string): string {
  if (path === SKILL_MAIN_FILE) return d.content ?? "";
  const hit = d.files.find((f) => f.path === path);
  return hit?.content ?? "";
}

export function createSkillDetailController(options: {
  skill: () => TeamSkillItem;
  isGuest: () => boolean;
}) {
  const currentSpaceId = () =>
    options.skill().space_id || resolveActiveSpaceId();

  // Resolve full detail (merging fetched `skillDetailsById` with list summary & `skillFilesById`)
  const detail = (): TeamSkillDetail => {
    const base = options.skill();
    const cached = skillDetailsById()[base.id];
    const files = cached?.files ?? skillFilesById()[base.id] ?? [];
    if (cached) {
      return {
        ...base,
        ...cached,
        files,
      };
    }
    return {
      ...base,
      files,
      employees: [],
    };
  };

  const skillId = computed(() => options.skill().id);
  const activePath = linkedSignal<string>(() => {
    void skillId();
    return SKILL_MAIN_FILE;
  });
  const viewMode = linkedSignal<"preview" | "raw">(() => {
    void skillId();
    return "preview";
  });
  const justSaved = linkedSignal(() => {
    void skillId();
    return false;
  });
  const busy = signal(false);
  const conflictVersion = linkedSignal<number | null>(() => {
    void skillId();
    return null;
  });
  const pendingUnsavedResolve = signal<((proceed: boolean) => void) | null>(null);
  const historyOpen = signal(false);
  const editingName = linkedSignal(() => {
    void skillId();
    return false;
  });
  const nameDraft = signal("");
  const editingDesc = linkedSignal(() => {
    void skillId();
    return false;
  });
  const descDraft = signal("");
  const containerWidth = signal(1200);
  const narrowSidebarOpen = signal(false);

  /** What to show after the skill was read again or another file was chosen. Unsaved edits of the same file stay. */
  function settle(open: OpenFile | null): OpenFile {
    const d = detail();
    const path = activePath();
    const version = d.version ?? 1;
    const content = serverContentForPath(d, path);
    if (open && open.skillId === d.id && open.path === path) {
      if (open.draft !== open.saved) return open;
      if (open.version === version && open.saved === content) return open;
    }
    return { skillId: d.id, path, version, saved: content, draft: content };
  }

  // Kept beside the signal: it is computed again whenever the skill is read again, and then forgets what was set.
  let held: OpenFile | null = null;
  const openFile = linkedSignal<OpenFile>(() => (held = settle(held)));
  const draftContent = () => openFile().draft;
  const savedBaseline = () => openFile().saved;

  function keepFile(open: OpenFile): void {
    held = open;
    if (untracked(activePath) !== open.path) activePath.set(open.path);
    openFile.set(open);
    held = open;
  }

  /** Shows a file as the server has it; edits are gone. */
  function showFile(path: string, version: number, content: string): void {
    keepFile({ skillId: untracked(skillId), path, version, saved: content, draft: content });
  }

  function changeDraft(draft: string): void {
    const open = untracked(openFile);
    keepFile(untracked(() => settle({ ...open, draft })));
  }

  /** `content` is saved. What was typed meanwhile is a new edit, and another file open by now is left alone. */
  function markSaved(id: string, path: string, version: number, content: string): void {
    const open = untracked(openFile);
    if (open.skillId !== id || open.path !== path) return;
    keepFile(untracked(() => settle({ ...open, version, saved: content })));
  }

  const canManage = () => !options.isGuest() && detail().can_manage !== false;
  const isDirty = () => draftContent() !== savedBaseline();
  const showPreviewToggle = () => isMarkdownSkillFile(activePath());
  const effectiveMode = () => (showPreviewToggle() ? viewMode() : "raw");
  const isNarrow = () => containerWidth() > 0 && containerWidth() < 900;
  const previewMarkdown = () => stripSkillFrontmatter(draftContent());

  let hydratedSkillId = "";
  let loadedSkillLabelsSpace = "";

  // Auto-load full skill detail & skill-typed space labels when entering a skill
  effect(() => {
    const id = skillId();
    if (!id) return;
    if (id !== hydratedSkillId) {
      hydratedSkillId = id;
      if (connectionMode() === "real" && credentials() && !untracked(skillDetailsById)[id]) {
        const mode = connectionMode();
        const creds = credentials();
        queueMicrotask(() => {
          if (untracked(skillId) === id) {
            void loadSkillFilesAndVersions(mode, creds, id, refreshCurrentCredentials);
          }
        });
      }
    }
    const sp = currentSpaceId();
    if (
      sp &&
      sp !== loadedSkillLabelsSpace &&
      connectionMode() === "real" &&
      credentials() &&
      !spaceLabels().some((l) => l.resource_type === "skill")
    ) {
      loadedSkillLabelsSpace = sp;
      void fetchSpaceLabels(credentials()!, sp, refreshCurrentCredentials, "skill")
        .then((skillLbls) => {
          if (skillLbls.length === 0) return;
          spaceLabels.update((cur) => {
            const seen = new Set(cur.map((x) => x.id));
            return [...cur, ...skillLbls.filter((x) => !seen.has(x.id))];
          });
        })
        .catch((err) => reportSilentError("team.skillDetail.loadLabels", err));
    }
  });

  // Someone saved a newer version or changed labels/bindings: read it, unless there are edits here. Those stay on
  // the version they began with, so that saving them asks first.
  effect(() => {
    const listed = options.skill();
    const read = skillDetailsById()[listed.id];
    if (!read || isDirty()) return;
    const versionBumped = (listed.version ?? 0) > (read.version ?? 0);
    const updatedChanged = Boolean(listed.updated_at && listed.updated_at !== read.updated_at);
    const empCountChanged = (listed.employee_count ?? 0) !== (read.employee_count ?? 0);
    const labelCountChanged = (listed.labels?.length ?? 0) !== (read.labels?.length ?? 0);
    if (!versionBumped && !updatedChanged && !empCountChanged && !labelCountChanged) return;
    const creds = untracked(credentials);
    if (untracked(connectionMode) === "real" && creds) {
      queueMicrotask(() => {
        void loadSkillFilesAndVersions("real", creds, listed.id, refreshCurrentCredentials);
      });
    }
  });

  async function confirmDiscardIfDirty(): Promise<boolean> {
    if (!isDirty()) return true;
    return new Promise<boolean>((resolve) => {
      pendingUnsavedResolve.set(resolve);
    });
  }

  function resolveUnsavedPrompt(proceed: boolean): void {
    const fn = pendingUnsavedResolve();
    pendingUnsavedResolve.set(null);
    fn?.(proceed);
  }

  async function handleSelectFile(nextPath: string, openRaw?: boolean): Promise<void> {
    let nextContent = serverContentForPath(detail(), nextPath);
    if (nextPath !== activePath()) {
      const ok = await confirmDiscardIfDirty();
      if (!ok) return;
      const d = detail();
      nextContent = serverContentForPath(d, nextPath);
      showFile(nextPath, d.version ?? 1, nextContent);
      justSaved.set(false);
    }
    if (openRaw || !isMarkdownSkillFile(nextPath) || !nextContent.trim()) {
      viewMode.set("raw");
    } else {
      viewMode.set("preview");
    }
  }

  async function handleBackToList(): Promise<void> {
    const ok = await confirmDiscardIfDirty();
    if (!ok) return;
    selectedSkillId.set("");
  }

  async function handleReloadSkill(): Promise<void> {
    const id = detail().id;
    conflictVersion.set(null);
    const loaded = await loadSkillFilesAndVersions(connectionMode(), credentials(), id, refreshCurrentCredentials);
    const d = loaded ?? detail();
    const nextPath =
      activePath() === SKILL_MAIN_FILE || d.files.some((f) => f.path === activePath())
        ? activePath()
        : SKILL_MAIN_FILE;
    const content = serverContentForPath(d, nextPath);
    showFile(nextPath, d.version ?? 1, content);
  }

  async function handleSaveActiveFile(): Promise<void> {
    if (!canManage() || busy() || !isDirty()) return;
    const d = detail();
    const path = activePath();
    const nextContent = draftContent();
    const expectedVersion = d.version ?? 1;
    let savedVersion = expectedVersion + 1;
    busy.set(true);
    conflictVersion.set(null);
    try {
      if (path === SKILL_MAIN_FILE) {
        if (connectionMode() === "real" && credentials()) {
          const raw = await updateTeamSkill(
            credentials()!,
            d.id,
            { content: nextContent, expected_version: expectedVersion },
            refreshCurrentCredentials,
          );
          const normalized = normalizeSkillDetailPayload(raw, d);
          applySkillDetailToStores(normalized);
          savedVersion = normalized.version ?? expectedVersion + 1;
        } else {
          const nextVer = expectedVersion + 1;
          applySkillDetailToStores({
            ...d,
            content: nextContent,
            version: nextVer,
            updated_at: new Date().toISOString(),
          });
          savedVersion = nextVer;
        }
      } else {
        if (connectionMode() === "real" && credentials()) {
          const res = await putTeamSkillFile(
            credentials()!,
            d.id,
            path,
            nextContent,
            expectedVersion,
            refreshCurrentCredentials,
          );
          const nextVer = typeof res.version === "number" ? res.version : expectedVersion + 1;
          const nextFiles = d.files.some((f) => f.path === path)
            ? d.files.map((f) =>
                f.path === path
                  ? { ...f, id: res.id ?? f.id, content: nextContent, size: res.size ?? nextContent.length }
                  : f,
              )
            : [
                ...d.files,
                { id: res.id, path, content: nextContent, size: res.size ?? nextContent.length },
              ];
          applySkillDetailToStores({
            ...d,
            version: nextVer,
            files: nextFiles,
            updated_at: new Date().toISOString(),
          });
          savedVersion = nextVer;
        } else {
          const nextVer = expectedVersion + 1;
          const nextFiles = d.files.map((f) =>
            f.path === path ? { ...f, content: nextContent, size: nextContent.length } : f,
          );
          applySkillDetailToStores({
            ...d,
            version: nextVer,
            files: nextFiles,
            updated_at: new Date().toISOString(),
          });
          savedVersion = nextVer;
        }
      }
      markSaved(d.id, path, savedVersion, nextContent);
      justSaved.set(true);
      showToast({ title: tr("team.skills.detail.saved"), tone: "success" });
    } catch (err) {
      const conflict = parseSkillVersionConflict(err);
      if (conflict !== null) {
        conflictVersion.set(conflict || expectedVersion + 1);
      } else {
        showToast({ title: messageOf(err), tone: "error" });
      }
    } finally {
      busy.set(false);
    }
  }

  async function handleSaveMeta(patch: { name?: string; description?: string }): Promise<void> {
    if (!canManage() || busy()) return;
    const d = detail();
    const nextName = patch.name !== undefined ? patch.name.trim() : d.name;
    const nextDesc = patch.description !== undefined ? patch.description.trim() : d.description;
    if (!nextName) return;
    if (nextName === d.name && nextDesc === d.description) return;
    const expectedVersion = d.version ?? 1;
    busy.set(true);
    conflictVersion.set(null);
    try {
      if (connectionMode() === "real" && credentials()) {
        const raw = await updateTeamSkill(
          credentials()!,
          d.id,
          { name: nextName, description: nextDesc, expected_version: expectedVersion },
          refreshCurrentCredentials,
        );
        const normalized = normalizeSkillDetailPayload(raw, d);
        applySkillDetailToStores(normalized);
      } else {
        applySkillDetailToStores({
          ...d,
          name: nextName,
          description: nextDesc,
          version: expectedVersion + 1,
          updated_at: new Date().toISOString(),
        });
      }
      showToast({ title: tr("team.skills.detail.saved"), tone: "success" });
    } catch (err) {
      const conflict = parseSkillVersionConflict(err);
      if (conflict !== null) {
        conflictVersion.set(conflict || expectedVersion + 1);
      } else {
        showToast({ title: messageOf(err), tone: "error" });
      }
    } finally {
      busy.set(false);
    }
  }

  async function handleCreateFile(path: string): Promise<boolean> {
    if (!canManage() || busy()) return false;
    const okDiscard = await confirmDiscardIfDirty();
    if (!okDiscard) return false;
    const d = detail();
    const expectedVersion = d.version ?? 1;
    busy.set(true);
    conflictVersion.set(null);
    try {
      let createdFile: TeamSkillFile;
      let nextVer = expectedVersion + 1;
      if (connectionMode() === "real" && credentials()) {
        const res = await putTeamSkillFile(
          credentials()!,
          d.id,
          path,
          "",
          expectedVersion,
          refreshCurrentCredentials,
        );
        nextVer = typeof res.version === "number" ? res.version : expectedVersion + 1;
        createdFile = { id: res.id, path: res.path ?? path, content: "", size: 0 };
      } else {
        createdFile = { id: `sf-${Date.now()}`, path, content: "", size: 0 };
      }
      applySkillDetailToStores({
        ...d,
        version: nextVer,
        files: [...d.files, createdFile],
        updated_at: new Date().toISOString(),
      });
      showFile(createdFile.path, nextVer, "");
      viewMode.set("raw");
      return true;
    } catch (err) {
      const conflict = parseSkillVersionConflict(err);
      if (conflict !== null) {
        conflictVersion.set(conflict || expectedVersion + 1);
      } else {
        showToast({ title: messageOf(err), tone: "error" });
      }
      return false;
    } finally {
      busy.set(false);
    }
  }

  async function handleRenameFile(file: TeamSkillFile, newPath: string): Promise<boolean> {
    if (!canManage() || busy()) return false;
    if (activePath() === file.path && isDirty()) {
      const leave = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("team.skills.detail.unsavedTitle"),
        description: tr("team.skills.detail.unsavedDesc"),
        confirmLabel: tr("team.skills.detail.discard"),
      });
      if (!leave) return false;
    }
    const d = detail();
    const expectedVersion = d.version ?? 1;
    busy.set(true);
    conflictVersion.set(null);
    try {
      let nextVer = expectedVersion + 1;
      if (connectionMode() === "real" && credentials() && file.id) {
        const res = await renameTeamSkillFile(
          credentials()!,
          d.id,
          file.id,
          newPath,
          expectedVersion,
          refreshCurrentCredentials,
        );
        if (typeof res.version === "number") nextVer = res.version;
      }
      const nextFiles = d.files.map((f) =>
        (file.id ? f.id === file.id : f.path === file.path) ? { ...f, path: newPath } : f,
      );
      applySkillDetailToStores({
        ...d,
        version: nextVer,
        files: nextFiles,
        updated_at: new Date().toISOString(),
      });
      // `held`, not `openFile()`: that would look for the file under its old name first.
      if (activePath() === file.path && held) keepFile({ ...held, path: newPath, version: nextVer });
      return true;
    } catch (err) {
      const conflict = parseSkillVersionConflict(err);
      if (conflict !== null) {
        conflictVersion.set(conflict || expectedVersion + 1);
      } else {
        showToast({ title: messageOf(err), tone: "error" });
      }
      return false;
    } finally {
      busy.set(false);
    }
  }

  async function handleDeleteFile(file: TeamSkillFile): Promise<void> {
    if (!canManage() || busy()) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("team.skills.detail.deleteFileTitle", { path: file.path }),
      description: tr("team.skills.detail.deleteFileDesc"),
      confirmLabel: tr("team.org.skills.batchDelete"),
      destructive: true,
    });
    if (!ok) return;
    const d = detail();
    const expectedVersion = d.version ?? 1;
    busy.set(true);
    conflictVersion.set(null);
    try {
      let nextVer = expectedVersion + 1;
      if (connectionMode() === "real" && credentials() && file.id) {
        const res = await deleteTeamSkillFile(
          credentials()!,
          d.id,
          file.id,
          expectedVersion,
          refreshCurrentCredentials,
        );
        if (typeof res.version === "number") nextVer = res.version;
      }
      const nextFiles = d.files.filter((f) => (file.id ? f.id !== file.id : f.path !== file.path));
      applySkillDetailToStores({
        ...d,
        version: nextVer,
        files: nextFiles,
        updated_at: new Date().toISOString(),
      });
      if (activePath() === file.path) {
        showFile(SKILL_MAIN_FILE, nextVer, d.content ?? "");
        viewMode.set("preview");
      }
    } catch (err) {
      const conflict = parseSkillVersionConflict(err);
      if (conflict !== null) {
        conflictVersion.set(conflict || expectedVersion + 1);
      } else {
        showToast({ title: messageOf(err), tone: "error" });
      }
    } finally {
      busy.set(false);
    }
  }

  async function handleRefreshFromSource(): Promise<void> {
    const d = detail();
    if (!isSkillUpdatable(d) || busy()) return;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("team.org.skills.batchUpdate"),
      description: d.name,
    });
    if (!ok) return;
    busy.set(true);
    try {
      if (connectionMode() === "real" && credentials()) {
        const raw = await refreshTeamSkillFromSource(credentials()!, d.id, refreshCurrentCredentials);
        const normalized = normalizeSkillDetailPayload(raw, d);
        applySkillDetailToStores(normalized);
        const content = serverContentForPath(normalized, activePath());
        showFile(activePath(), normalized.version ?? (d.version ?? 1) + 1, content);
      }
      showToast({ title: trVars("team.org.skills.updatedToast", { count: "1" }), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  async function handleDeleteSkill(): Promise<void> {
    const d = detail();
    if (!canManage() || busy()) return;
    const empCount = d.employees.length || d.employee_count || 0;
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("team.skills.detail.deleteSkillTitle", { name: d.name }),
      description: trVars("team.skills.detail.deleteSkillDesc", { count: String(empCount) }),
      confirmLabel: tr("team.org.skills.batchDelete"),
      destructive: true,
    });
    if (!ok) return;
    busy.set(true);
    try {
      if (connectionMode() === "real" && credentials()) {
        await deleteTeamSkill(credentials()!, d.id, refreshCurrentCredentials);
      }
      spaceSkills.set(spaceSkills().filter((s) => s.id !== d.id));
      selectedSkillId.set("");
      showToast({ title: `${tr("team.org.skills.batchDelete")}: ${d.name}`, tone: "info" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      busy.set(false);
    }
  }

  function handleMarkdownLinkPress(ev: { url: string }): void {
    const url = (ev.url ?? "").trim();
    if (!url) return;
    const allPaths = [SKILL_MAIN_FILE, ...detail().files.map((f) => f.path)];
    const target = resolveSkillRelativeLink(url, activePath(), allPaths);
    if (target) {
      void handleSelectFile(target);
      return;
    }
    if (/^https?:\/\//i.test(url)) {
      void openUrl(url);
    }
  }

  function handleHistoryRestored(next: TeamSkillDetail): void {
    const nextPath =
      activePath() === SKILL_MAIN_FILE || next.files.some((f) => f.path === activePath())
        ? activePath()
        : SKILL_MAIN_FILE;
    const content = serverContentForPath(next, nextPath);
    showFile(nextPath, next.version ?? (detail().version ?? 1) + 1, content);
    justSaved.set(false);
    historyOpen.set(false);
  }

  function handlePropertiesChanged(): void {
    if (connectionMode() === "real" && credentials()) {
      void loadSkillFilesAndVersions(
        connectionMode(),
        credentials(),
        detail().id,
        refreshCurrentCredentials,
      );
    }
  }

  return {
    detail,
    activePath,
    viewMode,
    justSaved,
    busy,
    conflictVersion,
    pendingUnsavedResolve,
    historyOpen,
    editingName,
    nameDraft,
    editingDesc,
    descDraft,
    containerWidth,
    narrowSidebarOpen,
    draftContent,
    changeDraft,
    canManage,
    isDirty,
    showPreviewToggle,
    effectiveMode,
    isNarrow,
    previewMarkdown,
    resolveUnsavedPrompt,
    handleSelectFile,
    handleBackToList,
    handleReloadSkill,
    handleSaveActiveFile,
    handleSaveMeta,
    handleCreateFile,
    handleRenameFile,
    handleDeleteFile,
    handleRefreshFromSource,
    handleDeleteSkill,
    handleMarkdownLinkPress,
    handleHistoryRestored,
    handlePropertiesChanged,
  };
}

export type SkillDetailController = ReturnType<typeof createSkillDetailController>;
