/**
 * [INPUT]:  An `awb://` folder.
 * [OUTPUT]: What it holds that is not committed, and what its branch has committed since it left its base, as a review is told.
 * [POS]:    `src/transport/nodeM3/`: the same `review_evidence` the changes panel reads, with the branch in it.
 *           Upstream: `main/reviewer/awbReviewEvidence.ts`.
 */
import type { ReviewBranchEvidence, ReviewWorkspaceEvidence } from "../../agent/upstream/reviewPrompt";
import type { FileDiff, ReviewCappedDiffData } from "../../agent/upstream/reviewTypes";
import { parseAwbWorkdir } from "../../protocol/awbProfile";
import { nodeRpc, type RefreshTokenFn } from "../nodeClient";
import type { AwbSessionCredentials } from "../types";

interface WireDiff {
  path: string;
  old_path: string | null;
  status: string;
  additions: number;
  deletions: number;
  is_binary: boolean;
  is_too_large: boolean;
  is_submodule: boolean;
  raw_header: string;
  raw_patch?: string;
}

interface WireCapped {
  reason: string;
  stats: { file_count: number; total_changed_lines: number; total_changed_bytes: number };
  files: WireDiff[];
}

interface WireEvidence {
  dirty: boolean;
  total_files: number;
  staged_files: number;
  unstaged_files: number;
  untracked_files: number;
  disabled_reason: string | null;
  diffs: { staged: WireDiff[]; unstaged: WireDiff[] };
  capped: { staged: WireCapped | null; unstaged: WireCapped | null };
  sensitive_files_omitted: number;
  branch: { base_ref: string; base_oid: string | null; merge_base_oid: string; head_oid: string | null; file_count: number; diffs: WireDiff[]; capped: WireCapped | null; sensitive_files_omitted: number } | null;
  head_oid: string | null;
  branch_name: string | null;
}

export interface FolderEvidence {
  workspace: ReviewWorkspaceEvidence;
  branch: ReviewBranchEvidence | null;
  /** Another one: the folder has changed since. */
  key: string;
}

const diffOf = (source: FileDiff["source"]) => (wire: WireDiff): FileDiff => ({
  source,
  path: wire.path,
  oldPath: wire.old_path,
  status: wire.status === "unmerged" ? "unknown" : wire.status,
  additions: wire.additions,
  deletions: wire.deletions,
  rawHeader: wire.raw_header,
  rawPatch: wire.is_binary || wire.is_too_large ? "" : (wire.raw_patch ?? ""),
});

const cappedOf = (wire: WireCapped | null): ReviewCappedDiffData | null =>
  wire && {
    reason: wire.reason,
    stats: { fileCount: wire.stats.file_count, totalChangedLines: wire.stats.total_changed_lines, totalChangedBytes: wire.stats.total_changed_bytes },
    files: wire.files.map((file) => ({ path: file.path, oldPath: file.old_path, status: file.status, additions: file.additions, deletions: file.deletions, isBinary: file.is_binary, isSubmodule: file.is_submodule })),
  };

export async function readFolderEvidence(creds: AwbSessionCredentials, workdir: string, refreshToken?: RefreshTokenFn): Promise<FolderEvidence> {
  const { workspace, rel } = parseAwbWorkdir(workdir);
  const wire = await nodeRpc<WireEvidence>(creds, "review_evidence", { workspace, ...(rel ? { cwd: rel } : {}) }, refreshToken);
  const [staged, unstaged] = [cappedOf(wire.capped?.staged ?? null), cappedOf(wire.capped?.unstaged ?? null)];
  const { branch } = wire;
  const patches = (list: readonly WireDiff[]) => list.map((diff) => [diff.path, diff.status, diff.additions, diff.deletions, diff.raw_patch?.length ?? 0]);
  return {
    workspace: {
      dirty: wire.dirty,
      totalFiles: wire.total_files,
      stagedFiles: wire.staged_files,
      unstagedFiles: wire.unstaged_files,
      untrackedFiles: wire.untracked_files,
      disabledReason: wire.disabled_reason,
      diffs: { staged: wire.diffs.staged.map(diffOf("staged")), unstaged: wire.diffs.unstaged.map(diffOf("unstaged")), ...(staged || unstaged ? { capped: { staged, unstaged } } : {}) },
      sensitiveFilesOmitted: wire.sensitive_files_omitted,
    },
    branch: branch && {
      baseRef: branch.base_ref,
      baseOid: branch.base_oid,
      mergeBaseOid: branch.merge_base_oid,
      fileCount: branch.file_count,
      diffs: branch.diffs.map(diffOf("branch")),
      capped: cappedOf(branch.capped),
      sensitiveFilesOmitted: branch.sensitive_files_omitted,
    },
    key: JSON.stringify([wire.head_oid, wire.branch_name, wire.total_files, wire.staged_files, wire.untracked_files, patches(wire.diffs.staged), patches(wire.diffs.unstaged), branch?.base_ref ?? null, branch?.merge_base_oid ?? null]),
  };
}
