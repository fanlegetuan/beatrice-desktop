/**
 * [INPUT]:  Dialog open/host/workspace/session getters and SSH filesystem `AddRemoteProjectAdapter`.
 * [OUTPUT]: `createAddRemoteProjectController` managing selected SSH host, existing/browse tab mode,
 *           race-guarded directory listing (`requestSeq`), and stat/mkdir/confirm project creation.
 * [POS]:    `src/components/new-chat/`, controller for `AddRemoteProjectDialog.tsx`.
 */
import { computed, effect, linkedSignal, signal, untracked, type Signal } from "nsh";
import { tr, trVars } from "../../i18n";
import type { SshBrowseEntry } from "../../transport/nodeM3/workspaceFsApi";
import type { SoloSessionItem, SoloWorkspaceItem, SshHostItem } from "../../transport/types";
import { reportSilentError } from "../../utils/diagnostics";
import { requestConfirm, showToast } from "../ui";
import { deriveSshExistingProjects, posixParent } from "./composerPalettesModel";

export interface AddRemoteProjectAdapter {
  listDir: (hostId: string, path: string) => Promise<{ resolvedPath: string; entries: SshBrowseEntry[] }>;
  statPath: (hostId: string, path: string) => Promise<{ kind: "dir" | "file" | "missing"; resolvedPath: string }>;
  mkdirP: (hostId: string, path: string) => Promise<{ resolvedPath: string }>;
}

export interface AddRemoteProjectDialogProps {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  hosts: () => readonly SshHostItem[];
  workspaces: () => readonly SoloWorkspaceItem[];
  sessions: () => readonly SoloSessionItem[];
  adapter: AddRemoteProjectAdapter;
  onOpenRemoteSettings?: () => void;
  onProjectAdded: (target: { hostId: string; path: string }) => void | Promise<void>;
}

export type SshExistingProject = ReturnType<typeof deriveSshExistingProjects>[number];

export interface AddRemoteProjectController {
  selectedHostId: Signal<string>;
  mode: Signal<"existing" | "browse">;
  path: Signal<string>;
  parent: Signal<string | null>;
  entries: Signal<SshBrowseEntry[]>;
  loadingList: Signal<boolean>;
  busy: Signal<boolean>;
  imeComposing: Signal<boolean>;
  existingProjects: () => SshExistingProject[];
  switchHost: (hostId: string) => void;
  enterExistingMode: () => void;
  enterBrowseMode: () => void;
  refreshList: (hostId: string, targetPath: string) => Promise<void>;
  handleConfirmAdd: () => Promise<void>;
  closeIfIdle: () => void;
}

export function createAddRemoteProjectController(
  props: AddRemoteProjectDialogProps,
): AddRemoteProjectController {
  const isOpen = computed(() => props.open());
  let selectedHostInit = false;
  const selectedHostId: Signal<string> = linkedSignal<string>(() => {
    const open = isOpen();
    const list = props.hosts();
    if (!open) return "";
    if (!selectedHostInit) {
      selectedHostInit = true;
      return list[0]?.id ?? "";
    }
    const cur = untracked(selectedHostId);
    if (cur && list.some((h) => h.id === cur)) return cur;
    return list[0]?.id ?? "";
  });
  const resetKey = computed(() => (isOpen() ? `open:${selectedHostId()}` : "closed"));
  const mode = linkedSignal<"existing" | "browse">(() => {
    void resetKey();
    return "existing";
  });
  const path = linkedSignal<string>(() => {
    void resetKey();
    return "";
  });
  const parent = linkedSignal<string | null>(() => {
    void resetKey();
    return null;
  });
  const entries = linkedSignal<SshBrowseEntry[]>(() => {
    void resetKey();
    return [];
  });
  const loadingList = linkedSignal(() => {
    void isOpen();
    return false;
  });
  const busy = linkedSignal(() => {
    void isOpen();
    return false;
  });
  const imeComposing = signal(false);

  // Race guard (upstream AddRemoteProjectDialog.tsx:142): discard stale listDir responses on rapid nav.
  let requestSeq = 0;
  let lastOpen = false;
  let lastHost = "";

  function setBusyState(next: boolean): void {
    busy.set(next);
    props.onBusyChange?.(next);
  }

  async function refreshList(hostId: string, targetPath: string): Promise<void> {
    if (!hostId) return;
    const mySeq = ++requestSeq;
    loadingList.set(true);
    try {
      const res = await props.adapter.listDir(hostId, targetPath);
      if (mySeq !== requestSeq) return;
      path.set(res.resolvedPath);
      parent.set(posixParent(res.resolvedPath));
      entries.set(res.entries);
    } catch (err) {
      if (mySeq !== requestSeq) return;
      reportSilentError("AddRemoteProjectDialog.listDir", err);
      showToast({
        title: tr("newChat.addRemoteProject.toastListFailed"),
        description: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
      entries.set([]);
    } finally {
      if (mySeq === requestSeq) loadingList.set(false);
    }
  }

  // Advance requestSeq when dialog closes or active host changes (UI state resets declaratively via linkedSignal above).
  effect(() => {
    const open = isOpen();
    const host = selectedHostId();
    if (!open && lastOpen) {
      requestSeq += 1;
      queueMicrotask(() => props.onBusyChange?.(false));
    } else if (open && lastOpen && host !== lastHost) {
      requestSeq += 1;
    }
    lastOpen = open;
    lastHost = host;
  });

  const existingProjects = () =>
    deriveSshExistingProjects(props.workspaces(), props.sessions(), selectedHostId());

  function switchHost(hostId: string): void {
    if (busy() || hostId === selectedHostId()) return;
    requestSeq += 1;
    selectedHostId.set(hostId);
    mode.set("existing");
    path.set("");
    parent.set(null);
    entries.set([]);
  }

  function enterExistingMode(): void {
    if (busy()) return;
    mode.set("existing");
    path.set("");
  }

  function enterBrowseMode(): void {
    if (busy()) return;
    mode.set("browse");
    const hostId = selectedHostId();
    if (!hostId) return;
    const initialPath = path().trim() || "~";
    void refreshList(hostId, initialPath);
  }

  async function handleConfirmAdd(): Promise<void> {
    if (busy()) return;
    const hostId = selectedHostId();
    const targetPath = path().trim();
    if (!hostId) return;
    if (!targetPath) {
      showToast({ title: tr("newChat.addRemoteProject.toastPathEmpty"), tone: "error" });
      return;
    }
    setBusyState(true);
    try {
      const st = await props.adapter.statPath(hostId, targetPath);
      let finalPath = st.resolvedPath || targetPath;
      if (st.kind === "file") {
        showToast({
          title: trVars("newChat.addRemoteProject.toastPathIsFile", { path: finalPath }),
          tone: "error",
        });
        return;
      }
      if (st.kind === "missing") {
        const confirmed = await requestConfirm({
          testID: "add-remote-mkdir-confirm",
          title: tr("newChat.addRemoteProject.confirmCreateTitle"),
          description: trVars("newChat.addRemoteProject.confirmCreateDesc", {
            path: finalPath,
            hostId,
          }),
          confirmLabel: tr("newChat.addRemoteProject.confirmCreateOk"),
          cancelLabel: tr("newChat.addRemoteProject.cancel"),
        });
        if (!confirmed) return;
        const created = await props.adapter.mkdirP(hostId, finalPath);
        finalPath = created.resolvedPath || finalPath;
      }
      await props.onProjectAdded({ hostId, path: finalPath });
      setBusyState(false);
      props.onOpenChange(false);
    } catch (err) {
      reportSilentError("AddRemoteProjectDialog.confirmAdd", err);
      showToast({
        title: tr("newChat.addRemoteProject.toastAddFailed"),
        description: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    } finally {
      setBusyState(false);
    }
  }

  function closeIfIdle(): void {
    if (!busy()) props.onOpenChange(false);
  }

  return {
    selectedHostId,
    mode,
    path,
    parent,
    entries,
    loadingList,
    busy,
    imeComposing,
    existingProjects,
    switchHost,
    enterExistingMode,
    enterBrowseMode,
    refreshList,
    handleConfirmAdd,
    closeIfIdle,
  };
}
