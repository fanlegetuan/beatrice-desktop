/**
 * [INPUT]:  An `issueId` accessor for a detached Team issue window.
 * [OUTPUT]: Lazy-loaded body (`IssueDetailPane` + Team issue dialogs) so detached-window support
 *           does not pull Team issue UI into the initial Solo startup chunk (`nsh build --split`).
 * [POS]:    `src/features/team/`, loaded on demand by `src/components/layout/IssueWindowHost.tsx`.
 */
import type { JSX } from "nsh";
import { CreateIssueDialogHost } from "./CreateIssueDialog";
import { IssueDetailPane } from "./IssueDetailPane";
import { IssueWritePromptHost } from "./IssueWritePrompts";
import { TeamAttachmentPreviewHost } from "./TeamAttachmentPreview";

export function IssueWindowBody(props: { issueId: () => string }): JSX.Element {
  return (
    <>
      <IssueDetailPane issueId={props.issueId} />
      <TeamAttachmentPreviewHost />
      <CreateIssueDialogHost />
      <IssueWritePromptHost />
    </>
  );
}
