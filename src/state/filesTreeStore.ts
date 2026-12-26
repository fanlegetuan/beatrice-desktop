/**
 * [INPUT]:  A folder (the work folder unless another is named), its directories read one level at a time, and the
 *           user's opening of folders.
 * [OUTPUT]: `filesTreeOpen` and the tree of a folder (`treeOf`), kept while the app runs so that the file tab and its
 *           popped-out window show the same one. The workspace of a digital employee has trees here too.
 * [POS]:    `src/state/filesTreeStore.ts`; drawn by `features/right-sidebar/files/FileTreePane.tsx`.
 */
import { signal } from "nsh";
import { ancestorDirs } from "./models/fileTreeModel";
import { getDemoFileContents, getDemoFsTree } from "../transport/demoDefaults";
import { listWorkspaceDir, type RefreshTokenFn } from "../transport/nodeClient";
import { fetchWorkspaceTree } from "../transport/nodeM3Client";
import type { AwbSessionCredentials, WorkspaceFsEntry } from "../transport/types";
import { connectionMode, credentials, refreshCurrentCredentials, registerAccountResetHook, workFolder } from "./app/coreSignals";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import { messageOf } from "../utils/errors";

/** As the original asks for: enough for any project, and what one answer may hold. */
const FILE_LIST_CAP = 20_000;
const FILE_LIST_FRESH_MS = 30_000;

/** A folder with files. `access` tells how to reach it when it is not the user's own. */
export interface TreeFolder {
  id: string;
  rootUri: string;
  name?: string;
  access?: { creds: () => AwbSessionCredentials | null; refresh: RefreshTokenFn };
}

/** What a call to the server needs for this folder. */
export function accessTo(folder: TreeFolder): { creds: AwbSessionCredentials | null; refresh: RefreshTokenFn } {
  return folder.access ? { creds: folder.access.creds(), refresh: folder.access.refresh } : { creds: credentials(), refresh: refreshCurrentCredentials };
}

export interface FilesTree {
  entries: Record<string, WorkspaceFsEntry[]>;
  expanded: string[];
  loading: string[];
  error: string | null;
}

const EMPTY_TREE: FilesTree = { entries: {}, expanded: [], loading: [], error: null };

export const filesTreeOpen = signal(false);
const trees = signal<Record<string, FilesTree>>({});
const fileLists = new Map<string, { at: number; files: Promise<string[]> }>();
/** Newest read of each folder: an older answer must not replace a newer one. */
const readSeq = new Map<string, number>();

type Folder = TreeFolder | null | undefined;
const treeKey = (folder: Folder): string | null => (folder ? `${folder.id}\0${folder.rootUri}` : null);

export function treeOf(folder: Folder): FilesTree {
  const key = treeKey(folder);
  return (key && trees()[key]) || EMPTY_TREE;
}
export const treeOfWorkFolder = (): FilesTree => treeOf(workFolder());

function patchTree(key: string, patch: (tree: FilesTree) => Partial<FilesTree>): void {
  const tree = trees()[key] ?? EMPTY_TREE;
  trees.set({ ...trees(), [key]: { ...tree, ...patch(tree) } });
}

const without = (list: readonly string[], item: string) => list.filter((x) => x !== item);

async function readDir(dir: string, folder: Folder): Promise<void> {
  const key = treeKey(folder);
  if (!key || !folder) return;
  if (connectionMode() === "demo") {
    patchTree(key, (t) => ({ entries: { ...t.entries, [dir]: [...(getDemoFsTree()[dir] ?? [])] }, error: null }));
    return;
  }
  const { creds, refresh } = accessTo(folder);
  if (!creds) return;
  const epoch = getAuthEpoch();
  const seqKey = `${key}\0${dir}`;
  const seq = (readSeq.get(seqKey) ?? 0) + 1;
  readSeq.set(seqKey, seq);
  const current = () => isAuthEpochCurrent(epoch) && readSeq.get(seqKey) === seq;
  patchTree(key, (t) => ({ loading: [...without(t.loading, dir), dir] }));
  try {
    const entries = await listWorkspaceDir(creds, folder.rootUri, dir, refresh);
    if (current()) {
      patchTree(key, (t) => ({
        entries: { ...t.entries, [dir]: entries },
        loading: without(t.loading, dir),
        ...(dir === "" ? { error: null } : {}),
      }));
    }
  } catch (err) {
    if (!current()) return;
    // A folder that is gone closes; only the root failing leaves nothing to show.
    patchTree(key, (t) => ({
      loading: without(t.loading, dir),
      ...(dir === ""
        ? { error: messageOf(err) }
        : { expanded: without(t.expanded, dir) }),
    }));
  }
}

/** Reads the top level if this project's tree has not been shown yet. */
export async function ensureTreeLoaded(folder: Folder = workFolder()): Promise<void> {
  const tree = treeOf(folder);
  if (!tree.entries[""] && !tree.loading.includes("")) await readDir("", folder);
}

export async function refreshTree(folder: Folder = workFolder()): Promise<void> {
  fileLists.clear();
  await Promise.all(["", ...treeOf(folder).expanded].map((dir) => readDir(dir, folder)));
}

/** Reads one folder again, whether it is open in the tree or not. */
export const readTreeDir = (dir: string, folder: Folder = workFolder()): Promise<void> => readDir(dir, folder);

/** Takes over a listing read elsewhere, so that both lists of a folder agree. */
export function adoptTreeDir(dir: string, entries: readonly WorkspaceFsEntry[]): void {
  const key = treeKey(workFolder());
  if (!key || !trees()[key]) return;
  fileLists.clear();
  patchTree(key, (t) => ({ entries: { ...t.entries, [dir]: [...entries] } }));
}

export async function toggleTreeDir(dir: string, folder: Folder = workFolder()): Promise<void> {
  const key = treeKey(folder);
  if (!key) return;
  if (treeOf(folder).expanded.includes(dir)) {
    patchTree(key, (t) => ({ expanded: without(t.expanded, dir) }));
    return;
  }
  patchTree(key, (t) => ({ expanded: [...t.expanded, dir] }));
  if (!treeOf(folder).entries[dir]) await readDir(dir, folder);
}

/** Opens the folders that lead to `path`, and `path` itself when it is a folder. */
export async function revealInTree(path: string, isDir = false, folder: Folder = workFolder()): Promise<void> {
  const key = treeKey(folder);
  if (!key) return;
  await ensureTreeLoaded(folder);
  const dirs = [...ancestorDirs(path), ...(isDir && path ? [path] : [])];
  if (dirs.length === 0) return;
  patchTree(key, (t) => ({ expanded: [...t.expanded, ...dirs.filter((d) => !t.expanded.includes(d))] }));
  await Promise.all(dirs.filter((d) => !treeOf(folder).entries[d]).map((d) => readDir(d, folder)));
}

export function collapseTree(folder: Folder = workFolder()): void {
  const key = treeKey(folder);
  if (key) patchTree(key, () => ({ expanded: [] }));
}

/** Every file of the project by path, for filtering by name. Read when first asked for, then for half a minute. */
export function projectFilePaths(folder: Folder = workFolder()): Promise<string[]> {
  const key = treeKey(folder);
  if (!key || !folder) return Promise.resolve([]);
  if (connectionMode() === "demo") return Promise.resolve(Object.keys(getDemoFileContents()));
  const { creds, refresh } = accessTo(folder);
  if (!creds) return Promise.resolve([]);
  const cached = fileLists.get(key);
  if (cached && Date.now() - cached.at < FILE_LIST_FRESH_MS) return cached.files;
  const files = fetchWorkspaceTree(creds, folder.rootUri, "", FILE_LIST_CAP, refresh).then((res) =>
    res.items.filter((item) => item.type === "file").map((item) => item.relPath),
  );
  fileLists.set(key, { at: Date.now(), files });
  files.catch(() => {
    // Evict failed file-list request from cache so retries fetch fresh; caller observes `files`.
    fileLists.delete(key);
  });
  return files;
}

export function resetFilesTreeStore(): void {
  filesTreeOpen.set(false);
  trees.set({});
  fileLists.clear();
  readSeq.clear();
}
registerAccountResetHook(resetFilesTreeStore);
