/**
 * [INPUT]:  The files that came out of an issue, each in its latest version.
 * [OUTPUT]: The first few: pictures as themselves, three beside each other, other files by name. All of them in `DeliverablesOverview`.
 * [POS]:    `src/features/team/`, a part of `IssueSidebarSections.tsx`. Upstream: `issues/detail/DeliverablesSection.tsx`.
 */
import { View, signal, type JSX } from "nsh";
import { tr, trVars } from "../../i18n";
import { SPACE } from "../../theme/scale";
import type { IssueDeliverableFile } from "../../transport/teamP1Client";
import { DeliverablePicture, DeliverableRow, deliverableKind } from "./DeliverableParts";
import { DeliverablesOverview } from "./DeliverablesOverview";
import { IconButton } from "./IssueCommentCard";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { openAttachmentPreview } from "./TeamAttachmentPreview";

const MOST_PICTURES = 3;
const MOST_FILES = 4;

export function IssueDeliverables(props: { files: readonly IssueDeliverableFile[]; identifier: string; /** Goes to the comment a file came with. */ onLocate: (commentId: string) => void }): JSX.Element {
  const open = signal(true);
  const overview = signal(false);
  const pictures = () => props.files.filter((file) => deliverableKind(file.latest) === "image").slice(0, MOST_PICTURES);
  const others = () => props.files.filter((file) => deliverableKind(file.latest) !== "image").slice(0, MOST_FILES);
  const show = (file: IssueDeliverableFile) => openAttachmentPreview(file.latest, props.files.map(({ latest }) => latest));
  return (
    <View testID="team-issue-deliverables-summary">
      <SidebarSectionHeader
        testID="team-issue-section-hdr-deliverables"
        title={tr("teamIssues.deliverables.title")}
        count={props.files.length}
        expanded={open()}
        onToggle={() => open.set(!open())}
        trailing={<IconButton testID="team-issue-deliverables-all" label={trVars("teamIssues.deliverables.viewAll", { count: props.files.length })} icon="layout-grid" size={16} onPress={() => overview.set(true)} />}
      />
      <If when={open()}>
        <View style={{ paddingLeft: SPACE["2"] }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"], marginBottom: pictures().length > 0 ? SPACE["1.5"] : 0 }}>
            <Each of={pictures()} key={(file) => file.latest.blob_id ?? file.key}>{(file) => <DeliverablePicture file={file().latest} testID={`team-issue-deliverable-${file().key}`} style={{ width: "31%" }} onOpen={() => show(file())} />}</Each>
          </View>
          <View style={{ marginLeft: -SPACE["2"] }}>
            <Each of={others()} key={(file) => file.key}>{(file) => <DeliverableRow file={file()} testID={`team-issue-deliverable-${file().key}`} onOpen={() => show(file())} />}</Each>
          </View>
        </View>
      </If>
      <If when={overview()}>
        <DeliverablesOverview
          files={props.files}
          identifier={props.identifier}
          onOpen={show}
          onLocate={(commentId) => {
            overview.set(false);
            props.onLocate(commentId);
          }}
          onClose={() => overview.set(false)}
        />
      </If>
    </View>
  );
}
