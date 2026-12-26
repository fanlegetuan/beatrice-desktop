/**
 * [INPUT]:  The work folder's review evidence and Git state, the open conversation, the chosen source.
 * [OUTPUT]: The files under review with their patches, the branches and commits to choose from, and why the
 *           repository cannot be written to just now.
 * [POS]:    `src/state/`. Upstream: `plugins/review/{useReviewSource,useReviewGitState}.ts`. The writes are in
 *           `right-sidebar/review/reviewOperations.ts`.
 */
import {
  diffOfPatch,
  fileOfSummary,
  filesNamedBy,
  patchOfNewFile,
  worktreeFiles,
  type ReviewFile,
} from "./models/reviewFiles";
import type { ReviewFileDiff } from "./models/reviewDiffModel";
import type { BranchBase } from "../protocol/gitOutput";
import { readWorkspaceFile } from "../transport/nodeClient";
import {
  branchRange,
  commitRange,
  listBranchBases,
  listBranchCommits,
  listRangeFiles,
  readFilePatch,
  type GitFolder,
  type ReviewCommit,
} from "../transport/nodeM3/gitReviewApi";
import {
  activeMessages,
  connectionMode,
  credentials,
  isStreaming,
  refreshCurrentCredentials,
  registerAccountResetHook,
  reviewEvidence,
  reviewRepoState,
  workFolder,
} from "./app/coreSignals";
import { diffIgnoreWhitespace } from "./gitReviewActions";
import { turnChangesByMessageId } from "./soloInteractionStore";
import { messageOf } from "../utils/errors";
import { perWindow, thisWindow, windowComputed, windowSignal } from "./windowState";

export type ReviewSource =
  | { kind: "unstaged" | "staged" | "last-turn" }
  | { kind: "commit"; oid: string }
  /** `base: null` is the likeliest one. */
  | { kind: "branch"; base: string | null };

type Loadable<T> = { status: "idle" | "loading" | "ready" | "error"; value: T; error: string };

const idle = <T>(value: T): Loadable<T> => ({ status: "idle", value, error: "" });

const chosen = windowSignal<{ folder: string; source: ReviewSource } | null>(null);
/** Files of the chosen commit or branch. */
const rangeFiles = windowSignal<Loadable<ReviewFile[]>>(idle([]));
/** `branch` has no common ancestor with the base it is compared with. */
export const branchUnrelated = windowSignal(false);
export const branchBases = windowSignal<Loadable<BranchBase[]>>(idle([]));
export const branchCommits = windowSignal<Loadable<{ commits: ReviewCommit[]; more: boolean }>>(idle({ commits: [], more: false }));
const patches = windowSignal<Record<string, Loadable<ReviewFileDiff | null>>>({});

/** Counts what is read, so that a late answer is known. `rangeShown`: what `rangeFiles` lists. */
const runs = perWindow(() => ({ range: 0, folder: 0, patch: 0, rangeShown: "", shownFolder: "" }));

/** Another folder has its own branches, commits and patches. */
export function followReviewFolder(): void {
  const folder = workFolder()?.rootUri ?? "";
  if (folder === runs().shownFolder) return;
  runs().shownFolder = folder;
  resetReview();
  const { kind } = reviewSource();
  if (kind === "commit" || kind === "branch") void loadRangeFiles();
}

function resetReview(): void {
  const own = runs();
  own.range += 1;
  own.folder += 1;
  own.patch += 1;
  rangeFiles.set(idle([]));
  branchUnrelated.set(false);
  branchBases.set(idle([]));
  branchCommits.set(idle({ commits: [], more: false }));
  patches.set({});
}

registerAccountResetHook(() => {
  chosen.set(null);
  turnStart.set(null);
  runs().shownFolder = "";
  resetReview();
});

/** The choice is about one folder; another one starts at its unstaged changes. */
export const reviewSource = windowComputed((): ReviewSource => {
  const choice = chosen();
  return choice && choice.folder === workFolder()?.rootUri ? choice.source : { kind: "unstaged" };
});

export function gitFolder(): GitFolder | null {
  const creds = credentials();
  const folder = workFolder();
  if (connectionMode() !== "real" || !creds || !folder?.rootUri.startsWith("awb://")) return null;
  return { creds, workdir: folder.rootUri, refreshToken: refreshCurrentCredentials };
}

export function chooseReviewSource(source: ReviewSource): void {
  const folder = workFolder()?.rootUri;
  if (!folder) return;
  followReviewFolder();
  chosen.set({ folder, source });
  if (source.kind === "commit" || source.kind === "branch") void loadRangeFiles();
}

export async function loadBranchBases(): Promise<BranchBase[]> {
  const folder = gitFolder();
  if (!folder) return [];
  const show = laterHere("folder", (bases: Loadable<BranchBase[]>) => branchBases.set(bases));
  branchBases.update((prev) => ({ ...prev, status: "loading" }));
  try {
    const bases = await listBranchBases(folder, reviewEvidence().branch);
    show({ status: "ready", value: bases, error: "" });
    return bases;
  } catch (err) {
    show({ status: "error", value: [], error: messageOf(err) });
    throw err;
  }
}

/** Shows what was read in the window it was read for, unless something else has been asked for there since. */
function laterHere<T>(kind: "range" | "folder" | "patch", show: (value: T) => void): (value: T) => void {
  const here = thisWindow();
  const own = runs();
  const run = own[kind];
  return (value) => {
    if (run === own[kind]) here(() => show(value));
  };
}

/** The commits the branch adds to its base, for the source menu. */
export async function loadBranchCommits(): Promise<void> {
  const folder = gitFolder();
  const show = laterHere("folder", (commits: ReturnType<typeof branchCommits>) => branchCommits.set(commits));
  if (!folder) {
    show({ status: "ready", value: { commits: [], more: false }, error: "" });
    return;
  }
  branchCommits.update((prev) => ({ ...prev, status: "loading" }));
  try {
    const [base] = await loadBranchBases();
    show({ status: "ready", value: base ? await listBranchCommits(folder, base) : { commits: [], more: false }, error: "" });
  } catch (err) {
    show({ status: "error", value: { commits: [], more: false }, error: messageOf(err) });
  }
}

async function loadRangeFiles(): Promise<void> {
  const source = reviewSource();
  const folder = gitFolder();
  const own = runs();
  own.range += 1;
  const show = laterHere("range", (files: Loadable<ReviewFile[]> & { unrelated?: boolean }) => {
    branchUnrelated.set(Boolean(files.unrelated));
    rangeFiles.set(files);
  });
  if (!folder || (source.kind !== "commit" && source.kind !== "branch")) {
    show({ status: "ready", value: [], error: "" });
    return;
  }
  // What was shown before stays until the new list is there, unless it was about something else.
  const shows = JSON.stringify([folder.workdir, source]);
  show({ status: "loading", value: shows === own.rangeShown ? rangeFiles().value : [], error: "" });
  own.rangeShown = shows;
  try {
    let range = null;
    let unrelated = false;
    if (source.kind === "commit") {
      range = await commitRange(folder, source.oid);
    } else {
      const bases = branchBases().status === "ready" ? branchBases().value : await loadBranchBases();
      const base = bases.find((b) => b.name === source.base) ?? bases[0];
      range = base ? await branchRange(folder, base) : null;
      unrelated = Boolean(base) && !range;
    }
    const files = range ? (await listRangeFiles(folder, range)).map((entry) => fileOfSummary(entry, source.kind, range)) : [];
    show({ status: "ready", value: files, error: "", unrelated });
  } catch (err) {
    show({ status: "error", value: [], error: messageOf(err) });
  }
}

/** Files the latest reply edited, by what its tools say. */
const lastTurnPaths = windowComputed<ReadonlySet<string>>(() => {
  const messages = activeMessages();
  const start = messages.findLastIndex((m) => m.role === "user");
  const paths = messages.slice(Math.max(0, start)).flatMap((m) => [
    ...(m.toolCalls ?? []).flatMap((call) => call.input?.paths ?? []),
    ...(turnChangesByMessageId()[m.id]?.files ?? []).map((file) => file.path),
  ]);
  return new Set(paths);
});

/** What was changed already when the latest message was sent: a command may edit files without naming them. */
const turnStart = windowSignal<{ messageId: string; folder: string; patches: ReadonlyMap<string, ReadonlySet<string>> } | null>(null);

const patchTexts = (): Map<string, Set<string>> => {
  const out = new Map<string, Set<string>>();
  const evidence = reviewEvidence();
  for (const entry of [...(evidence.unstagedDiffEntries ?? []), ...(evidence.stagedDiffEntries ?? [])]) {
    const known = out.get(entry.path) ?? new Set<string>();
    out.set(entry.path, known.add(`${entry.additions}|${entry.deletions}|${entry.rawPatch}`));
  }
  return out;
};

/** To be called when a message goes to the agent of the session on screen. */
export function noteTurnStart(messageId: string): void {
  const folder = workFolder()?.rootUri;
  turnStart.set(folder && reviewEvidence().isGitRepo ? { messageId, folder, patches: patchTexts() } : null);
}

const changedSinceTurnStart = windowComputed((): ReadonlySet<string> => {
  const start = turnStart();
  const latest = activeMessages().findLast((m) => m.role === "user");
  if (!start || start.messageId !== latest?.id || start.folder !== workFolder()?.rootUri) return new Set<string>();
  return new Set([...patchTexts()].filter(([path, texts]) => [...texts].some((text) => !start.patches.get(path)?.has(text))).map(([path]) => path));
});

const unstagedFiles = windowComputed(() => worktreeFiles(reviewEvidence(), "unstaged", diffIgnoreWhitespace()));
const stagedFiles = windowComputed(() => worktreeFiles(reviewEvidence(), "staged", diffIgnoreWhitespace()));

const lastTurnFiles = windowComputed((): ReviewFile[] => {
  const all = [...unstagedFiles(), ...stagedFiles()];
  const named = new Set(filesNamedBy(all, lastTurnPaths()));
  return all.filter((file) => named.has(file) || changedSinceTurnStart().has(file.path));
});

export const reviewFiles = windowComputed((): Loadable<ReviewFile[]> => {
  const { kind } = reviewSource();
  if (kind === "commit" || kind === "branch") return rangeFiles();
  const value =
    kind === "staged"
      ? stagedFiles()
      : kind === "unstaged"
        ? unstagedFiles()
        : lastTurnFiles();
  return { status: "ready", value, error: "" };
});

// ---------------------------------------------------------------------------
// Patches
// ---------------------------------------------------------------------------

function patchKey(file: ReviewFile): string {
  return `${file.source}|${workFolder()?.rootUri ?? ""}|${file.key}|${diffIgnoreWhitespace() ? "w" : ""}`;
}

export function patchOf(file: ReviewFile): Loadable<ReviewFileDiff | null> {
  return file.diff ? { status: "ready", value: file.diff, error: "" } : (patches()[patchKey(file)] ?? idle(null));
}

/** Reads a listed file's patch once; the node's list may come without it. */
export async function loadPatch(file: ReviewFile): Promise<void> {
  const folder = gitFolder();
  const key = patchKey(file);
  const known = patches()[key]?.status;
  if (file.diff || !folder || known === "loading" || known === "ready") return;
  const ignoreWhitespace = diffIgnoreWhitespace();
  const put = laterHere("patch", (entry: Loadable<ReviewFileDiff | null>) => patches.update((all) => ({ ...all, [key]: entry })));
  put({ status: "loading", value: patches()[key]?.value ?? null, error: "" });
  try {
    const of = file.range ?? (file.source === "staged" ? "staged" : "unstaged");
    const patch =
      file.status === "untracked"
        ? patchOfNewFile(file.path, (await readWorkspaceFile(folder.creds, folder.workdir, file.path, folder.refreshToken)).content)
        : await readFilePatch(folder, file, of, ignoreWhitespace);
    put({ status: "ready", value: diffOfPatch(file, patch), error: "" });
  } catch (err) {
    put({ status: "error", value: null, error: messageOf(err) });
  }
}

/**
 * After a refresh: patches of the working tree and the branch's own files may be out of date, a commit never is.
 * What is on the screen stays there until it has been read again.
 */
export function forgetWorktreePatches(): void {
  runs().patch += 1;
  patches.update((all) =>
    Object.fromEntries(
      Object.entries(all).flatMap(([key, entry]) =>
        /^(un)?staged\|/.test(key) || entry.status === "loading" ? (entry.value ? [[key, { ...entry, status: "idle" as const }]] : []) : [[key, entry]],
      ),
    ),
  );
  if (branchBases().status === "ready") branchBases.update((bases) => ({ ...bases, status: "idle" }));
  if (reviewSource().kind === "branch") void loadRangeFiles();
  if (branchCommits().status !== "idle") void loadBranchCommits();
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Keys of `rightSidebar.review.writeDisabledReasons`. */
export const reviewWriteBlocks = windowComputed<string[]>(() => {
  const repo = reviewRepoState();
  return [
    ...(repo?.detached ? ["detached"] : []),
    ...(repo?.unborn ? ["unborn"] : []),
    ...(repo?.unmerged ? ["unmerged"] : []),
    ...(isStreaming() ? ["agent-running"] : []),
  ];
});
