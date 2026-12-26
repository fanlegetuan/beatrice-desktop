/**
 * [INPUT]:  Acyclic Team space API slices (`spacesInboxApi.ts`, `spacesSettingsApi.ts`, `spacesTemplatesPinsApi.ts`).
 * [OUTPUT]: Export-preserving barrel for all Team space, catalog, inbox, usage, settings, template,
 *           search, and pin REST adapters.
 * [POS]:    `src/transport/team/spacesApi.ts`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export {
  archiveTeamInboxItem,
  fetchSpaceCatalog,
  fetchSpaceUsageOverview,
  fetchTeamInboxFacets,
  fetchTeamInboxPage,
  markTeamInboxRead,
  type TeamInboxFacets,
  type TeamInboxPageResult,
} from "./spacesInboxApi";

export {
  addSpaceMember,
  createSpaceLabel,
  createSpaceMcpServer,
  createSpaceQuickAction,
  createSpaceShareLink,
  createSpaceStatus,
  createSpaceWorkflow,
  createTeamSpace,
  deleteSpaceLabel,
  deleteSpaceMcpServer,
  deleteSpaceQuickAction,
  deleteSpaceStatus,
  deleteSpaceWorkflow,
  fetchSpaceLabels,
  fetchSpaceMcpServers,
  fetchSpaceMemberCandidates,
  fetchSpaceMembers,
  fetchSpaceQuickActions,
  fetchSpaceStatuses,
  fetchSpaceWorkflows,
  fetchTeamSpaces,
  parseWorkflowResponse,
  pinTeamSpace,
  removeSpaceMember,
  reorderSpaceStatuses,
  updateSpaceMemberRole,
  updateSpaceWorkflow,
  updateTeamSpace,
  type TeamMemberCandidate,
} from "./spacesSettingsApi";

export {
  fetchSpacePins,
  fetchTeamTemplates,
  installTeamTemplate,
  pinSpaceItem,
  previewTeamTemplate,
  requestTeamSoloToken,
  searchTeamSpace,
  undoTeamTemplateInstall,
  unpinSpaceItem,
  type TeamSpaceSearchIssueHit,
  type TeamSpaceSearchProjectHit,
  type TeamSpaceSearchResult,
} from "./spacesTemplatesPinsApi";
