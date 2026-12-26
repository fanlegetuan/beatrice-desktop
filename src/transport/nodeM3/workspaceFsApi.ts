/**
 * INPUT: Focused Node M3 filesystem modules (`workspaceUploadApi`, `workspaceReadTreeApi`, `workspaceSshOperatorApi`)
 * OUTPUT: Stable export-preserving barrel for workspace uploads, read/tree queries, SSH browsing, and operator FS APIs
 * POS: Node M3 filesystem transport facade imported by `nodeM3Api.ts` and workspace stores/tests
 */
export {
  allocateUniqueWorkspaceName,
  assertSafeUploadFileName,
  assertSafeUploadRelPath,
  createWorkspaceDir,
  deleteWorkspacePath,
  extractWorkspaceArchive,
  importDirectoryIntoNewWorkspace,
  importFilesIntoNewWorkspace,
  inspectUploadTargetPaths,
  normalizePickedFolderEntries,
  planWorkspaceBatchUpload,
  retryDirectoryImportFiles,
  sanitizeWorkspaceName,
  attachmentPlace,
  uploadWorkspaceFile,
  type BatchUploadCandidate,
  type DirectoryImportEntry,
  type DirectoryImportResult,
  type FailedDirectoryImportEntry,
  type ImportedFilePayload,
  type PlannedBatchUploadItem,
  type UploadTargetVerificationResult,
  type VerifiedUploadTarget,
  type WorkspaceBatchUploadPlan,
} from "./workspaceUploadApi";

export {
  downloadWorkspaceFile,
  fetchWorkspaceStat,
  fetchWorkspaceTree,
  grepWorkspaceFiles,
  LARGE_FILE_PREVIEW_MAX_CHARS,
  readWorkspaceFileWithLargeFallback,
  renameWorkspacePath,
  type WorkspaceFilePreviewReadResult,
  type WorkspaceTreeItem,
} from "./workspaceReadTreeApi";

export {
  browseSshRemoteDir,
  buildServerTranscriptPath,
  mkdirSshRemotePath,
  operatorGetFile,
  operatorPutFile,
  statSshRemotePath,
  type SshBrowseEntry,
} from "./workspaceSshOperatorApi";
