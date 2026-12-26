/**
 * [INPUT]:  The issues of the space, and who does them or asked for them on this page.
 * [OUTPUT]: Those of them in the list of the issue pages, with its search, filters, display and actions on several at once.
 * [POS]:    `src/features/team/`; the work of a digital employee, a member and a squad. Upstream: `issues/IssuesView.tsx` (`listOnly`).
 */
import { View, type JSX } from "nsh";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { RADIUS } from "../../theme/scale";
import type { TeamIssueSummary } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { EmbeddedIssuesView } from "./EmbeddedIssuesView";
import { TeamEmptyState } from "./TeamNavBits";

export function SettledIssueList(props: {
  testID: string;
  /** What is the same for all of them. */
  fixed: "assignee" | "creator";
  /** Under this name the display and the filters are kept. */
  view: string;
  holds: (issue: TeamIssueSummary) => boolean;
  empty: string;
  onCreate: () => void;
}): JSX.Element {
  return (
    <View style={{ flex: 1, minHeight: 0, overflow: "hidden", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.card() }}>
      <EmbeddedIssuesView
        testID={props.testID}
        viewKey={`team.issues.view.${resolveActiveSpaceId()}.${props.view}`}
        holds={props.holds}
        fixed={props.fixed}
        listOnly
        empty={() => <TeamEmptyState testID={`${props.testID}-empty`} icon="list-todo" title={props.empty} />}
        onCreate={props.onCreate}
      />
    </View>
  );
}
