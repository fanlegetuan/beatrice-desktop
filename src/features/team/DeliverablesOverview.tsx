/**
 * [INPUT]:  All the files that came out of an issue.
 * [OUTPUT]: They over the whole window, by the comment they came with, the first one first: pictures large, others by name; only those of one kind if
 *           asked for. From each group a way to its comment.
 * [POS]:    `src/features/team/`, opened from `IssueDeliverables.tsx`. Upstream: `DeliverablesOverview` in `issues/detail/DeliverablesSection.tsx`.
 */
import { Scroll, Text, View, computed, platform, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { activeSpaceId } from "../../state/appStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { IssueDeliverableFile } from "../../transport/teamP1Client";
import { paint } from "../settings/SettingsKit";
import { DeliverablePicture, DeliverableRow, deliverableKind, type DeliverableKind } from "./DeliverableParts";
import { IconButton } from "./IssueCommentCard";
import { TeamDialogShell } from "./TeamDialogShell";
import { resolveActorWithMe } from "./issueActivityFormat";
import { formatAttachmentBytes } from "./teamAttachmentUpload";
import { fullTime } from "./teamTime";

const FILTERS = ["all", "image", "document", "video", "other"] as const;
const CARD_MIN = 160;
const CARD_GAP = SPACE["3"];
const PAGE_MAX = 1152;
/** The buttons of the window lie over this page. */
const MAC = platform.os === "macos";

/** The files of each comment in the order they came; the server lists the latest first. */
export function deliverableGroups(files: readonly IssueDeliverableFile[], kind: "all" | DeliverableKind): { commentId: string; files: IssueDeliverableFile[] }[] {
  const groups = new Map<string, IssueDeliverableFile[]>();
  for (const file of [...files].reverse()) {
    if (kind !== "all" && deliverableKind(file.latest) !== kind) continue;
    const id = file.latest.comment_id ?? "";
    groups.set(id, [...(groups.get(id) ?? []), file]);
  }
  return [...groups].map(([commentId, group]) => ({ commentId, files: group }));
}

export function DeliverablesOverview(props: { files: readonly IssueDeliverableFile[]; identifier: string; onOpen: (file: IssueDeliverableFile) => void; onLocate: (commentId: string) => void; onClose: () => void }): JSX.Element {
  const kind = signal<(typeof FILTERS)[number]>("all");
  const width = signal(PAGE_MAX);
  const groups = computed(() => deliverableGroups(props.files, kind()));
  const count = (of: (typeof FILTERS)[number]): number => (of === "all" ? props.files.length : props.files.filter((file) => deliverableKind(file.latest) === of).length);
  const size = () => formatAttachmentBytes(props.files.reduce((sum, file) => sum + (file.latest.size_bytes ?? 0), 0));
  const cardWidth = () => {
    const columns = Math.max(1, Math.floor((width() + CARD_GAP) / (CARD_MIN + CARD_GAP)));
    return Math.floor((width() - CARD_GAP * (columns - 1)) / columns);
  };
  const authorOf = (files: readonly IssueDeliverableFile[]): string => {
    const { uploader_type: type, uploader_id: id } = files[0]!.latest;
    return id ? resolveActorWithMe({ spaceId: activeSpaceId(), actorType: type, actorId: id }).name : tr("teamIssues.deliverables.comment");
  };
  return (
    <TeamDialogShell
      testID="team-deliverables-overview"
      escapeId="team-deliverables-overview"
      onClose={props.onClose}
      overlayStyle={() => ({ padding: 0 })}
      cardStyle={() => ({ width: "100%", height: "100%", borderRadius: 0, borderWidth: 0, overflow: "hidden" })}
    >
      <View style={{ flexShrink: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["3"], paddingLeft: MAC ? 84 : SPACE["6"], paddingRight: MAC ? SPACE["6"] : 148, paddingVertical: SPACE["3"], borderBottomWidth: 1, borderColor: paint.border() }}>
        <View style={{ flex: 1, minWidth: 200 }}>
          <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{trVars("teamIssues.deliverables.overviewTitle", { identifier: props.identifier })}</Text>
          <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{trVars("teamIssues.deliverables.summary", { count: props.files.length, size: size() })}</Text>
        </View>
        <View accessibilityLabel={tr("teamIssues.deliverables.filterLabel")} style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"] }}>
          <Each of={FILTERS} key={(filter) => filter}>
            {(filter) => {
              const on = () => kind() === filter();
              return (
                <Button
                  testID={`team-deliverables-filter-${filter()}`}
                  accessibilityState={{ selected: on() }}
                  onPress={() => kind.set(filter())}
                  hoverStyle={{ backgroundColor: paint.hover() }}
                  style={{ height: 28, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, backgroundColor: on() ? paint.chip() : "transparent" }}
                >
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: on() ? paint.primary() : paint.secondary() }}>{tr(`teamIssues.deliverables.filters.${filter()}`)}</Text>
                  <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{String(count(filter()))}</Text>
                </Button>
              );
            }}
          </Each>
        </View>
        <IconButton testID="team-deliverables-close" label={tr("teamIssues.action.close")} icon="x" size={16} onPress={props.onClose} />
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingHorizontal: SPACE["6"], paddingVertical: SPACE["6"], alignItems: "center" }}>
        <View
          onLayout={({ bounds }) => {
            if (bounds.size.width > 0 && Math.abs(bounds.size.width - width()) >= 1) width.set(bounds.size.width);
          }}
          style={{ width: "100%", maxWidth: PAGE_MAX, gap: SPACE["6"] }}
        >
          <If when={groups().length === 0}>
            <Text style={{ paddingTop: SPACE["12"], textAlign: "center", fontSize: FONT.sm, color: paint.secondary() }}>{tr("teamIssues.deliverables.empty")}</Text>
          </If>
          <Each of={groups()} key={(group) => group.commentId}>
            {(group) => (
              <View style={{ gap: SPACE["2"] }}>
                <View style={{ minHeight: 28, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["3"] }}>
                  <Text style={{ flexShrink: 1, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{authorOf(group().files)}</Text>
                  <Text style={{ fontSize: FONT.xs, color: paint.secondary() }}>{fullTime(group().files[0]!.latest.created_at)}</Text>
                  <If when={group().commentId}>
                    <Button testID={`team-deliverables-locate-${group().commentId}`} onPress={() => props.onLocate(group().commentId)} hoverStyle={{ backgroundColor: paint.hover() }} style={{ marginLeft: "auto", height: 28, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.md, justifyContent: "center" }}>
                      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.secondary() }}>{tr("teamIssues.deliverables.locateComment")}</Text>
                    </Button>
                  </If>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: CARD_GAP }}>
                  <Each of={group().files} key={(file) => file.latest.id}>
                    {(file) => (
                      <View style={{ width: cardWidth(), minWidth: 0, padding: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border() }}>
                        <If when={deliverableKind(file().latest) === "image"} else={<DeliverableRow file={file()} testID={`team-deliverables-file-${file().key}`} onOpen={() => props.onOpen(file())} />}>
                          <DeliverablePicture file={file().latest} testID={`team-deliverables-file-${file().key}`} style={{ width: "100%" }} onOpen={() => props.onOpen(file())} />
                          <Text style={{ marginTop: SPACE["1"], fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{file().latest.filename}</Text>
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </TeamDialogShell>
  );
}
