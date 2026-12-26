import { resetChatP2State, seedDemoChatP2State } from "./teamP2/chatP2Store";
import { resetIssuesInboxP2State, seedDemoIssuesInboxP2State } from "./teamP2/issuesInboxP2Store";
import { resetOrgSpaceP2State, seedDemoOrgSpaceP2State } from "./teamP2/orgSpaceP2Store";

export {
  activeChatDraftRestores,
  activeChatEventsRevision,
  activeChatForkAnchors,
  activeChatInteractions,
  activeChatPending,
  activeChatWakeups,
  chatDraftRestoresOf,
  chatInteractionsOf,
  chatPendingOf,
  chatUnreadBySpace,
  chatWakeupsOf,
  dismissChatDraftRestoreAction,
  loadChatP2StateAction,
  manageChatQueueAction,
  markChatInteractionReplied,
  mutateChatWakeupAction,
  pinnedChatEmployeeIds,
  regenerateChatQuickActionsAction,
  resolveChatCommandAnchorAction,
  resolveChatForkAnchorAction,
  runChatCommandAction,
  spacePendingChats,
  togglePinChatEmployeeAction,
} from "./teamP2/chatP2Store";

export { chatChangesOf, chatEventsRevisionByChatId, chatForkAnchorsByChatId, chatRepliesOf, isChatShown, loadChatConversation, showChatConversation, takeChatEvent } from "./teamP2/chatConversationStore";

export {
  activePrDiffPreview,
  activeRunTranscript,
  archivedInboxCursor,
  archivedInboxItems,
  clearPendingIssueLanding,
  feedbackUpdatesList,
  inboxUnreadBySpace,
  invalidateInboxSecondaryRequests,
  inspectTeamRunAction,
  issueChildDoneByIssue,
  issueChildrenGroups,
  issueReactedByMeByIssue,
  issueReactionsByIssue,
  issueSnoozeByIssue,
  loadAndAckFeedbackUpdatesAction,
  loadIssueP2ExtrasAction,
  loadPrDiffAction,
  manageInboxP2Action,
  mutateCommentP2Action,
  pendingIssueLanding,
  requestedInboxViewTab,
  setPendingIssueLanding,
  snoozeIssueInboxAction,
  snoozedInboxItems,
  toggleIssueReactionAction,
} from "./teamP2/issuesInboxP2Store";

export {
  guestSpacePreview,
  lastRotatedVcsSecret,
  manageGoalAndProjectP2Action,
  manageSquadSkillTemplateSpaceP2Action,
  projectSubscribedById,
  OFFLINE_PROFILE_SAVED_RESULT,
  STALE_PROFILE_LOAD_RESULT,
  STALE_PROFILE_SAVE_RESULT,
  STALE_SHARE_LINKS_RESULT,
  hydrateLocalProfileCacheForAccount,
  invalidateServerProfileRequests,
  invalidateSpaceShareLinksRequests,
  serverProfile,
  spaceShareLinks,
  syncProfileOnOnlineAction,
} from "./teamP2/orgSpaceP2Store";

export function resetTeamP2State(): void {
  resetChatP2State();
  resetIssuesInboxP2State();
  resetOrgSpaceP2State();
}

export function seedDemoTeamP2State(): void {
  resetTeamP2State();
  seedDemoChatP2State();
  seedDemoIssuesInboxP2State();
  seedDemoOrgSpaceP2State();
}
