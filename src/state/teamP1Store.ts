import { resetIssueP1State, seedDemoIssueP1State } from "./teamP1/issueP1Store";
import { resetProjectFilesP1State, seedDemoProjectFilesP1State } from "./teamP1/projectFilesP1Store";
import { resetSpaceSettingsP1State, seedDemoSpaceSettingsP1State } from "./teamP1/spaceSettingsP1Store";

export {
  createSavedViewAction,
  deleteSavedViewAction,
  ganttZoomLevel,
  issueDeliverablesByIssue,
  issueDuplicatesByIssue,
  issueTimelineByIssue,
  issueTimelineCursorByIssue,
  loadIssueP1DetailsAction,
  loadOlderIssueTimelineAction,
  loadSavedViewsAction,
  markIssueDuplicateAction,
  requestedSavedViewId,
  resolveOrReactTimelineComment,
  savedIssueViews,
  setIssueBlockedOnAction,
  updateSavedViewAction,
} from "./teamP1/issueP1Store";

export {
  addProjectResourceAction,
  loadProjectResourceFilesAction,
  loadProjectResourcesAction,
  mutateProjectSharedFileAction,
  projectDeletedFiles,
  projectFileHistory,
  projectFilesByResource,
  projectFilesErrorByResource,
  projectResourcesByProject,
  removeProjectResourceAction,
  updateProjectResourceAction,
} from "./teamP1/projectFilesP1Store";

export {
  addVcsConnectionAction,
  giveEmployeeSkillsAction,
  getLastUsageQuery,
  createSpacePropertyAction,
  deletePropertyAction,
  employeeBoundSkillsById,
  employeeLocalSkillsById,
  hydrateSpaceWakeupFromSettings,
  hydrateTeamDevicePrefsForAccount,
  invalidateSpaceSettingsP1Requests,
  loadEmployeeSkillsAction,
  loadSpaceSettingsP1Action,
  loadSpaceUsageOverviewAction,
  removeVcsConnectionAction,
  resetSpaceNotificationPrefsLoadState,
  saveSpaceWakeupAction,
  saveTeamDevicePrefsAction,
  spaceCustomProperties,
  spaceNotificationPrefs,
  spaceNotificationPrefsError,
  spaceNotificationPrefsLoaded,
  spacePropertiesError,
  spaceSettingsP1LoadedSpaceId,
  spaceUsageError,
  spaceUsageLoaded,
  spaceUsageLoading,
  spaceUsageOverview,
  spaceUsageUpdatedAt,
  spaceVcsConnections,
  spaceWakeupConfig,
  spaceWakeupEnabled,
  spaceWakeupInstruction,
  teamDevicePrefs,
  toggleArchivePropertyAction,
  toggleEmployeeBoundSkillAction,
  toggleEmployeeLocalSkillAction,
  unbindSkillFromEmployeeAction,
  updateNotificationPrefAction,
  updateSpacePropertyAction,
  updateVcsNamespaceAction,
  type TeamDevicePreferences,
} from "./teamP1/spaceSettingsP1Store";

export function resetTeamP1State(): void {
  resetIssueP1State();
  resetProjectFilesP1State();
  resetSpaceSettingsP1State();
}

export function seedDemoTeamP1State(): void {
  resetTeamP1State();
  seedDemoIssueP1State();
  seedDemoProjectFilesP1State();
  seedDemoSpaceSettingsP1State();
}
