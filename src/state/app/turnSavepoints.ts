/**
 * [INPUT]:  Codex turn boundaries of `awb://` sessions and the node's savepoint RPCs.
 * [OUTPUT]: `startTurnSavepoint` / `finishTurnSavepoint` / `dropTurnSavepoint` — the workspace as it was before
 *           and after each turn; `planFileRestore` — the state to return to for a rewind;
 *           `previewFileRestore` / `restoreFiles` — show and apply it.
 * [POS]:    File rewind for Codex, which has no checkpoints of its own (Claude has) (`src/state/app/`).
 *           Upstream: `awbSavepointCoordinator.ts`, `codexFileRewindPlanner.ts`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 *
 * The chain is kept under the local session id. Snapshots the user takes by hand are a separate chain, so
 * deleting those does not cost the session its rewind points.
 */
import { parseSshProjectWorkingDir } from "../../protocol/awbProfile";
import {
  savepointCapture,
  savepointChangedPaths,
  savepointList,
  savepointMarker,
  savepointRestore,
} from "../../transport/nodeM3Client";
import type { SavepointChangedPaths, SavepointEntry, SoloSessionItem } from "../../transport/types";
import { reportSilentError } from "../diagnosticsStore";
import { credentials, refreshCurrentCredentials } from "./coreSignals";
import { codeOf } from "../../utils/errors";

interface PendingTurn {
  workdir: string;
  anchor: string;
  /** Commit of the workspace before the turn; `null` when it could not be recorded. */
  baseline: Promise<string | null>;
}

/** Oldest first: a turn can start while the previous one is still being recorded. */
const pendingTurns = new Map<string, PendingTurn[]>();


/** No repository, or one in the middle of a merge: there is simply nothing to rewind. */
const isExpected = (err: unknown): boolean => ["not_a_git_repo", "blocked_git_state"].includes(codeOf(err));

function report(stage: string, err: unknown): void {
  if (!isExpected(err)) reportSilentError(`solo.savepoint.${stage}`, err);
}

/** Never waits: recording must not delay or fail the turn. */
export function startTurnSavepoint(session: Pick<SoloSessionItem, "id" | "engine">, workdir: string, anchor: string): void {
  const creds = credentials();
  if (!creds || session.engine !== "codex" || parseSshProjectWorkingDir(workdir)) return;
  const baseline = savepointCapture(
    creds,
    workdir,
    session.id,
    { kind: "turn-start", label: "Turn start", anchor },
    refreshCurrentCredentials,
  ).then(
    (saved) => saved.commit,
    (err: unknown) => {
      report("turnStart", err);
      return null;
    },
  );
  pendingTurns.set(session.id, [...(pendingTurns.get(session.id) ?? []), { workdir, anchor, baseline }]);
}

function takePendingTurn(sessionId: string): PendingTurn | undefined {
  const [turn, ...rest] = pendingTurns.get(sessionId) ?? [];
  if (rest.length > 0) pendingTurns.set(sessionId, rest);
  else pendingTurns.delete(sessionId);
  return turn;
}

/** A turn that failed before doing anything leaves no record; a gap would block rewinding past it. */
export function dropTurnSavepoint(sessionId: string): void {
  takePendingTurn(sessionId);
}

export async function finishTurnSavepoint(sessionId: string): Promise<void> {
  const turn = takePendingTurn(sessionId);
  const creds = credentials();
  if (!turn || !creds) return;
  const baseline = await turn.baseline;
  try {
    if (!baseline) throw new Error("no snapshot from the start of the turn");
    await savepointCapture(
      creds,
      turn.workdir,
      sessionId,
      { kind: "after-edit", label: "After edit", anchor: turn.anchor, baselineCommit: baseline, skipIfTreeEquals: baseline },
      refreshCurrentCredentials,
    );
  } catch (err) {
    report("turnEnd", err);
    // Without this mark, rewinding past the turn would keep its changes while forgetting the conversation.
    await savepointMarker(
      creds,
      turn.workdir,
      sessionId,
      { kind: "rewind-blocked", label: "File rewind gap", anchor: turn.anchor },
      refreshCurrentCredentials,
    ).catch((markerErr: unknown) => report("gap", markerErr));
  }
}

export interface FileRestorePlan {
  /** The workspace before the oldest turn being undone. */
  baselineCommit: string;
  /** The turns it undoes, newest first. */
  undone: string[];
}

/**
 * `null` when the files cannot be returned to that point: no turn from there on changed any, or one of
 * them was not recorded. `userMessageIds` is the visible conversation, oldest first.
 */
export function planFileRestore(
  userMessageIds: readonly string[],
  targetId: string,
  newestFirst: readonly SavepointEntry[],
): FileRestorePlan | null {
  const from = userMessageIds.indexOf(targetId);
  if (from < 0) return null;
  const rewound = new Set(userMessageIds.slice(from));
  const undone: SavepointEntry[] = [];
  for (const entry of newestFirst) {
    if (!entry.anchor || !rewound.has(entry.anchor)) continue;
    if (entry.kind === "rewind-blocked") return null;
    if (entry.kind === "after-edit") undone.push(entry);
  }
  const oldest = undone.at(-1);
  if (!oldest || undone.some((entry) => !entry.baselineCommit)) return null;
  return { baselineCommit: oldest.baselineCommit!, undone: undone.map((entry) => entry.commit) };
}

async function planFor(sessionId: string, workdir: string, userMessageIds: readonly string[], targetId: string) {
  const creds = credentials();
  if (!creds || parseSshProjectWorkingDir(workdir)) return null;
  try {
    const entries = await savepointList(creds, workdir, sessionId, refreshCurrentCredentials);
    const plan = planFileRestore(userMessageIds, targetId, entries);
    return plan ? { creds, plan } : null;
  } catch (err) {
    if (isExpected(err)) return null;
    throw err;
  }
}

/** What the rewind would change, or `null` when only the conversation can go back. */
export async function previewFileRestore(
  sessionId: string,
  workdir: string,
  userMessageIds: readonly string[],
  targetId: string,
): Promise<SavepointChangedPaths | null> {
  const found = await planFor(sessionId, workdir, userMessageIds, targetId);
  if (!found) return null;
  return savepointChangedPaths(found.creds, workdir, found.plan.baselineCommit, refreshCurrentCredentials);
}

/** Saves the current files first; without that copy nothing is overwritten. */
export async function restoreFiles(
  sessionId: string,
  workdir: string,
  userMessageIds: readonly string[],
  targetId: string,
): Promise<void> {
  const found = await planFor(sessionId, workdir, userMessageIds, targetId);
  if (!found) return;
  const { creds, plan } = found;
  const before = await savepointCapture(
    creds,
    workdir,
    sessionId,
    { kind: "pre-rollback", label: "Before rewind", anchor: targetId },
    refreshCurrentCredentials,
  );
  if (!before.commit) throw new Error("could not save the files before rewinding");
  await savepointRestore(creds, workdir, sessionId, plan.baselineCommit, refreshCurrentCredentials);
  await savepointMarker(
    creds,
    workdir,
    sessionId,
    {
      kind: "rollback",
      label: "Rewind",
      anchor: targetId,
      extraMeta: { rollbackTarget: targetId, preRollbackCommit: before.commit, reverts: plan.undone },
    },
    refreshCurrentCredentials,
  ).catch((err: unknown) => report("rollbackMarker", err));
}
