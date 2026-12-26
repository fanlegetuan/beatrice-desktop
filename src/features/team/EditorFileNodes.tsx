/**
 * [INPUT]:  Pictures in the text of a comment or description (`![name](attachment://id)` or an address), and files on their way into it.
 * [OUTPUT]: `fileNodeExtensions`: a picture as itself; in place of one that is being sent its name with a wheel, in red once that failed. The
 *           latter is nothing in Markdown.
 * [POS]:    `src/features/team/`, for `commentEditors.tsx`. Upstream: `comments/attachmentImage.tsx`, `comments/uploadPlaceholder.tsx`.
 */
import { Text, View, type JSX } from "nsh";
import { Button, RichImage, defineExtension, type RichExtension, type RichNodeViewProps } from "nsh/base";
import { Icon } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { beatriceTooltip } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { teamDevicePrefs } from "../../state/teamP1Store";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";
import { TextImage } from "./TeamMarkdown";
import { UPLOAD } from "./editorPlaces";

/** A press opens it. */
function PictureView(props: { node: RichNodeViewProps }): JSX.Element {
  const alt = (): string => String(props.node.node.attrs.alt ?? "");
  return (
    <View testID="team-editor-picture" accessibilityLabel={alt()} style={{ maxWidth: "100%", borderRadius: RADIUS.md, borderWidth: 1, borderColor: props.node.selected ? paint.focus() : "transparent" }}>
      <TextImage src={String(props.node.node.attrs.src ?? "")} alt={alt()} layout={teamDevicePrefs().imageLayout} />
    </View>
  );
}

function UploadView(props: { node: RichNodeViewProps }): JSX.Element {
  const name = (): string => String(props.node.node.attrs.name ?? "");
  const failed = (): boolean => props.node.node.attrs.failed === true;
  const color = () => (failed() ? paint.error() : paint.tertiary());
  return (
    <View
      testID="team-editor-upload"
      accessibilityLabel={trVars(failed() ? "teamIssues.upload.failedLabel" : "teamIssues.upload.uploadingLabel", { filename: name() })}
      style={{ maxWidth: 280, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.md, borderWidth: 1, borderColor: failed() ? paint.error() : paint.border(), backgroundColor: paint.chip() }}
    >
      <If when={failed()} else={<Spinner size={12} color={color()} />}>
        <Icon name="triangle-alert" size={12} color={color()} />
      </If>
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: color(), numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
      <If when={failed()}>
        <Button testID="team-editor-upload-remove" accessibilityLabel={tr("teamIssues.upload.remove")} tooltip={beatriceTooltip(tr("teamIssues.upload.remove"))} onPress={() => props.node.deleteNode()} style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
          <Icon name="x" size={11} color={color()} />
        </Button>
      </If>
    </View>
  );
}

export const fileNodeExtensions = (): RichExtension[] => [
  RichImage.extend({ addNodeView: () => (node) => <PictureView node={node} /> }),
  defineExtension({
    name: UPLOAD,
    node: { inline: true, group: "inline", atom: true, selectable: true, leafText: "\ufffc", attrs: { key: { default: "" }, name: { default: "" }, failed: { default: false } }, toDOM: ["span", { "data-upload": { attr: "key" } }] },
    addNodeView: () => (node) => <UploadView node={node} />,
  }),
];
