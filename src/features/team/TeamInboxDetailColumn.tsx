/**
 * [INPUT]:  Active Team Inbox selection (issue or non-issue entry) and inbox row mutation handlers.
 * [OUTPUT]: Shared `TeamInboxDetailColumn` rendered in both wide split-pane and narrow detail-only views.
 * [POS]:    `src/features/team/`, extracted from `TeamInboxPane.tsx` (eliminates wide/narrow JSX duplication).
 */
import type { JSX } from "nsh";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  activeIssueId,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  teamInbox,
} from "../../state/appStore";
import { snoozeIssueInboxAction, snoozedInboxItems } from "../../state/teamP2Store";
import type { TeamInboxEntry } from "../../transport/types";
import type { InboxViewTab } from "./inboxModel";
import { IssueDetailPane } from "./IssueDetailPane";
import { TeamInboxNonIssueDetail } from "./TeamInboxNonIssueDetail";
import { TeamInboxDetailEmpty } from "./TeamInboxSubpanels";

export interface TeamInboxDetailColumnProps {
  besideList?: boolean;
  narrow: boolean;
  viewTab: InboxViewTab;
  isBlank: boolean;
  undoTitle: string | null;
  earliestSnoozeUntil: string | null;
  selectedNonIssueEntry: TeamInboxEntry | null;
  visibleRows: () => TeamInboxEntry[];
  onClearNonIssue: () => void;
  onUndo: () => void;
  onOpenSnoozed: () => void;
  onRetryWithSourceContext: (runId: string) => void;
  onRecreateByHand: (entry: TeamInboxEntry) => void;
  onArchiveOrRestore: (entry: TeamInboxEntry) => void;
  onMuteArchive: (entry: TeamInboxEntry, scope?: "issue" | "subtree") => void;
  onSnooze: (entry: TeamInboxEntry, until: string | null) => Promise<void>;
}

export function TeamInboxDetailColumn(props: TeamInboxDetailColumnProps): JSX.Element {
  const findEntry = (issueId: string) =>
    props.visibleRows().find((r) => r.issue_id === issueId) ?? teamInbox().find((r) => r.issue_id === issueId);

  return (
    <If
      when={Boolean(activeIssueId())}
      else={
        <If
          when={props.selectedNonIssueEntry}
          else={
            <If when={props.besideList}>
              <TeamInboxDetailEmpty
                isBlank={props.isBlank}
                viewTab={props.viewTab}
                narrow={props.narrow}
                undoTitle={props.undoTitle}
                snoozedCount={snoozedInboxItems().length}
                earliestSnoozeUntil={props.earliestSnoozeUntil}
                onUndo={props.onUndo}
                onOpenSnoozed={props.onOpenSnoozed}
              />
            </If>
          }
        >
          {(notif) => (
            <TeamInboxNonIssueDetail
              entry={notif()}
              narrow={!props.besideList}
              onBack={!props.besideList ? props.onClearNonIssue : undefined}
              onRetryWithSourceContext={props.onRetryWithSourceContext}
              onRecreateByHand={props.onRecreateByHand}
              onArchive={(target) => {
                props.onClearNonIssue();
                props.onArchiveOrRestore(target);
              }}
            />
          )}
        </If>
      }
    >
      <IssueDetailPane
        besideList={props.besideList}
        isArchivedInbox={() => props.viewTab === "archived"}
        inboxEntryForIssue={findEntry}
        canUnsubscribeArchive={(issueId) => Boolean(findEntry(issueId)?.can_unsubscribe_archive)}
        onInboxUnsubscribeArchive={(issueId) => {
          const entry = findEntry(issueId);
          if (entry) props.onMuteArchive(entry, "issue");
        }}
        onInboxArchive={(issueId) => {
          const entry = findEntry(issueId);
          if (entry) props.onArchiveOrRestore(entry);
        }}
        onInboxSnooze={async (issueId, until) => {
          const entry = findEntry(issueId);
          if (entry) {
            await props.onSnooze(entry, until);
          } else {
            await snoozeIssueInboxAction(connectionMode(), credentials(), issueId, until, refreshCurrentCredentials);
            showToast({ title: until ? tr("team.inbox.snooze.snoozed") : tr("team.inbox.snooze.returned"), tone: "info" });
          }
        }}
      />
    </If>
  );
}
