/**
 * [INPUT]:  One file that came out of an issue, in its latest version.
 * [OUTPUT]: `DeliverablePicture` shows a picture, `DeliverableRow` any other file by its name, with version and size; `deliverableKind` tells
 *           pictures, documents and videos apart.
 * [POS]:    `src/features/team/`, for `IssueDeliverables.tsx` and `DeliverablesOverview.tsx`. Upstream: `issues/detail/DeliverablesSection.tsx`.
 */
import { Image, Text, View, signal, type JSX, type StyleProp, type ViewStyle } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import type { IssueDeliverableFile } from "../../transport/teamP1Client";
import { paint } from "../settings/SettingsKit";
import { detectAttachmentPreviewKind } from "./projectPreviewHelpers";
import { formatAttachmentBytes, hasThumbnail } from "./teamAttachmentUpload";
import { loadBlobImageUri } from "./teamBlobImages";

type Latest = IssueDeliverableFile["latest"];
export type DeliverableKind = "image" | "document" | "video" | "other";

const DOCUMENT = /\.(pdf|md|markdown|txt|rtf|docx?|odt|pptx?|odp|xlsx?|ods)$/i;

export function deliverableKind({ filename, content_type: type = "" }: Latest): DeliverableKind {
  if (type.startsWith("image/") || detectAttachmentPreviewKind(filename, type) === "image") return "image";
  if (type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)$/i.test(filename)) return "video";
  return type.startsWith("application/pdf") || type.startsWith("text/markdown") || DOCUMENT.test(filename) ? "document" : "other";
}

function iconOf({ filename, content_type: type = "" }: Latest): IconName {
  if (/\.(zip|tar|gz|tgz|bz2|xz|7z|rar)$/i.test(filename)) return "file-archive";
  if (/\.(csv|tsv|xlsx?)$/i.test(filename)) return "file-spreadsheet";
  if (type.startsWith("video/")) return "file-video";
  if (type.startsWith("audio/")) return "file-audio";
  if (type.startsWith("image/")) return "image";
  return type === "application/pdf" || /\.(pdf|md|markdown|docx?|txt)$/i.test(filename) ? "file-text" : /\.(html?|json|ya?ml|tsx?|jsx?|py|css|sql|sh)$/i.test(filename) ? "file-code" : "file";
}

export function DeliverableRow(props: { file: IssueDeliverableFile; testID: string; onOpen: () => void }): JSX.Element {
  const latest = () => props.file.latest;
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={latest().filename}
      tooltip={beatriceTooltip(latest().filename)}
      disabled={!latest().blob_id}
      onPress={props.onOpen}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md }}
    >
      <Icon name={iconOf(latest())} size={14} color={paint.tertiary()} />
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{latest().filename}</Text>
      <If when={props.file.versions.length > 1}>
        <View style={{ flexShrink: 0, paddingHorizontal: SPACE["1"], borderRadius: RADIUS.sm, backgroundColor: paint.chip() }}>
          <Text style={{ fontSize: FONT["11"], color: paint.secondary() }}>{trVars("teamIssues.deliverables.version", { n: props.file.versions.length })}</Text>
        </View>
      </If>
      <Text style={{ marginLeft: "auto", flexShrink: 0, paddingLeft: SPACE["2"], fontSize: FONT["11"], color: paint.tertiary() }}>{formatAttachmentBytes(latest().size_bytes ?? 0)}</Text>
    </Button>
  );
}

/** By its name if it cannot be shown. */
export function DeliverablePicture(props: { file: Latest; testID: string; style: StyleProp<ViewStyle>; onOpen: () => void }): JSX.Element {
  const { blob_id: blobId, filename, content_type = "", size_bytes = 0 } = props.file;
  const src = signal<string | null>("");
  const creds = credentials();
  if (connectionMode() === "real" && creds && blobId && hasThumbnail({ id: blobId, filename, content_type, size_bytes })) {
    void loadBlobImageUri(creds, blobId, refreshCurrentCredentials).then(
      (uri) => src.set(uri),
      (err) => {
        reportSilentError("team.deliverables.thumbnail", err);
        src.set(null);
      },
    );
  } else src.set(null);
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.file.filename}
      tooltip={beatriceTooltip(props.file.filename)}
      disabled={!props.file.blob_id}
      onPress={props.onOpen}
      hoverStyle={{ opacity: 0.9 }}
      style={[{ aspectRatio: 4 / 3, borderRadius: RADIUS.md, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.chip(), overflow: "hidden", alignItems: "center", justifyContent: "center" }, props.style]}
    >
      <If when={src()} else={<If when={src() === null}><Text style={{ paddingHorizontal: SPACE["1"], fontSize: FONT.xs, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.file.filename}</Text></If>}>
        {(uri) => <Image src={uri()} onError={() => src.set(null)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
      </If>
    </Button>
  );
}
