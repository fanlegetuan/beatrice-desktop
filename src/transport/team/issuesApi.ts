/**
 * [INPUT]:  Acyclic Team issue API slices (`issuesCoreApi.ts`, `issuesWakeupsApi.ts`, `issuesRunsPrsApi.ts`).
 * [OUTPUT]: Export-preserving barrel for all Team issue, comment, batch, wakeup, PR, and run REST adapters.
 * [POS]:    `src/transport/team/issuesApi.ts`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export {
  MAX_SPACE_ISSUES,
  TEAM_ISSUE_FACET_DIMENSIONS,
  batchDeleteSpaceIssues,
  batchUpdateSpaceIssues,
  buildIssueFacetsQueryString,
  buildIssuePatchWireBody,
  createSpaceIssue,
  deleteTeamIssue,
  fetchArchivedIssues,
  fetchCommentTriggerPreview,
  fetchMarkedIssueIds,
  fetchSpaceIssueFacets,
  fetchSpaceIssues,
  fetchTeamIssueDetail,
  findIssueByIdentifier,
  issueOfRow,
  parseTeamIssueDetail,
  parseTriggerOutcomes,
  patchTeamIssue,
  postTeamCommentRich,
  resolveIssueStatusFields,
  statusNameToWireKey,
  type BatchUpdateIssuesResult,
  type CommentTriggerPreviewResult,
  type IssuePatchInput,
  type TeamIssueFacetDimension,
  type TeamIssueFacets,
  type TeamIssueFacetsQuery,
} from "./issuesCoreApi";

export {
  createIssueWakeup,
  deleteIssueWakeup,
  disableIssueWakeup,
  enableIssueWakeup,
  fetchIssueWakeupRuns,
  fetchIssueWakeups,
  patchIssueWakeupInstruction,
  renderIssueQuickAction,
  runIssueQuickAction,
  saveIssueWakeupInstruction,
  triggerIssueWakeup,
  type CreateIssueWakeupPayload,
  type IssueWakeupRun,
} from "./issuesWakeupsApi";

export {
  cancelIssueRun,
  fetchGoalRuns,
  fetchIssuePullRequestsBundle,
  fetchIssueRuns,
  fetchSpaceRecentRuns,
  linkIssuePullRequest,
  retryIssueRun,
  setIssuePrAutoComplete,
  unlinkIssuePullRequest,
} from "./issuesRunsPrsApi";
