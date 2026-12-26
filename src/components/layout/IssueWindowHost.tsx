/**
 * [INPUT]:  The issues opened in windows of their own (`issueWindowStore`).
 * [OUTPUT]: Those windows: the page of one issue without the side bar, with the dialogs an issue asks for.
 * [POS]:    `src/components/layout/`, beside the main window in `App.tsx`. Upstream: `features/team/TeamIssueWindowLayout.tsx`.
 */
import { cleanup, untracked, type JSX } from "nsh";
import { createLazyComponent } from "../LazyMount";
import { tr } from "../../i18n";
import { issuesById } from "../../state/appStore";
import { closeIssueWindow, issueWindows, type IssueWindow } from "../../state/issueWindowStore";
import { closeTeamIssueDock, teamIssueDockWindow, teamIssueFindNonce } from "../../state/teamChatWindowStore";
import { SecondWindow } from "./SecondWindow";

const IssueWindowBody = createLazyComponent<{ issueId: () => string }>("IssueWindowBody", async () => {
  const mod = await import("../../features/team/IssueWindowBody");
  return mod.IssueWindowBody;
});

export function IssueWindowHost(): JSX.Element {
  return (
    <Each of={issueWindows()} key={(window) => window.id}>
      {(window) => {
        const { id } = untracked(window);
        return (
          <SecondWindow id={id} title={issuesById()[window().issueId]?.identifier ?? tr("app.title")} onClose={() => closeIssueWindow(id)} onFind={() => teamIssueFindNonce.set(teamIssueFindNonce() + 1)}>
            <IssueView window={window()} />
          </SecondWindow>
        );
      }}
    </Each>
  );
}

function IssueView(props: { window: IssueWindow }): JSX.Element {
  const { id } = untracked(() => props.window);
  cleanup(() => {
    if (untracked(teamIssueDockWindow) === id) closeTeamIssueDock();
  });
  return <IssueWindowBody issueId={() => props.window.issueId} />;
}
