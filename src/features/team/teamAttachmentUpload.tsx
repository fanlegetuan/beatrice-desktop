/**
 * [INPUT]:  `Picker.pickFiles`, Control Plane `POST /team/v1/spaces/{spaceId}/blobs` (`uploadTeamSpaceBlob`),
 *           and active Team space / credentials context.
 * [OUTPUT]: Shared `pickAndUploadTeamAttachments` uploader; what waits to be sent: `ChatAttachmentStrip` above the text
 *           of a chat message, `TeamAttachmentChipTray` beside the paper clip of an issue or a comment
 *           (upstream: `ChatComposer.tsx`, `issues/attachments.tsx`); `TeamMessageAttachmentChips` for what was sent.
 * [POS]:    Team shared attachment upload helper (`src/features/team/teamAttachmentUpload.tsx`).
 */
import { Image, Picker, Text, View, signal, type JSX, type Signal } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { Spinner } from "../../components/Spinner";
import { tr, trVars } from "../../i18n";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import { fetchTeamBlobBytes, uploadTeamSpaceBlob, type UploadedTeamBlob } from "../../transport/teamP2Client";
import type { AwbSessionCredentials, ConnectionMode, TeamIssueAttachmentItem } from "../../transport/types";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { openAttachmentPreview } from "./TeamAttachmentPreview";
import { detectAttachmentPreviewKind, imageMimeFromFileName } from "./projectPreviewHelpers";
import { loadBlobImageUri, rememberBlobImage } from "./teamBlobImages";
import { reportSilentError } from "../../state/diagnosticsStore";
import { messageOf } from "../../utils/errors";
import type { LocalFile } from "../../utils/localFiles";
import { beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { activeSpace, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { deleteTeamAttachment } from "../../transport/teamP2/issuesInboxApi";
import { saveBytesLocally } from "../../utils/desktopDownload";
import { TextImage } from "./TeamMarkdown";
import { canManageSpace } from "./spaceSettingsModel";

export type UploadedTeamAttachment = UploadedTeamBlob;

/** Puts files with the message being written, those given or else those the user chooses now; says how it went, and answers whether all of them did. */
export async function attachToChat(params: UploadPlace & {
  busy: Signal<boolean>;
  pending: Signal<UploadedTeamAttachment[]>;
  files?: readonly LocalFile[];
}): Promise<boolean> {
  const { busy, pending, files, ...where } = params;
  if (busy()) return false;
  busy.set(true);
  try {
    const { uploaded, errors } = files ? await uploadTeamAttachments(where, files) : await pickAndUploadTeamAttachments(where);
    if (uploaded.length > 0) pending.update((list) => [...list, ...uploaded]);
    if (errors.length > 0) showToast({ title: errors[0] || tr("team.attach.failed"), tone: "error" });
    return uploaded.length > 0 && errors.length === 0;
  } finally {
    busy.set(false);
  }
}

export interface UploadPlace {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  refreshToken?: RefreshTokenFn;
}

export async function uploadTeamFile(where: UploadPlace, file: { name: string; mime: string; bytes: Uint8Array }): Promise<UploadedTeamAttachment> {
  const { bytes } = file;
  const filename = file.name || "attachment";
  const named = imageMimeFromFileName(filename);
  const type = file.mime || named;
  if (where.mode === "real" && where.creds && where.spaceId) {
    const blob = await uploadTeamSpaceBlob(where.creds, where.spaceId, { filename, contentType: type, bytes }, where.refreshToken);
    rememberBlobImage(where.creds, blob.id, bytes, type.startsWith("image/") ? type : named);
    return blob;
  }
  return { id: `tblob-demo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, filename, content_type: type, size_bytes: bytes.byteLength };
}

async function pickAndUploadTeamAttachments(params: UploadPlace): Promise<{ uploaded: UploadedTeamAttachment[]; errors: string[]; cancelled: boolean }> {
  let picked: Awaited<ReturnType<typeof Picker.pickFiles>>;
  try {
    picked = await Picker.pickFiles({ multiple: true });
  } catch (err) {
    return {
      uploaded: [],
      errors: [messageOf(err)],
      cancelled: false,
    };
  }
  if (!Array.isArray(picked) || picked.length === 0) {
    return { uploaded: [], errors: [], cancelled: true };
  }
  return { ...(await uploadTeamAttachments(params, picked)), cancelled: false };
}

async function uploadTeamAttachments(params: UploadPlace, picked: readonly LocalFile[]): Promise<{ uploaded: UploadedTeamAttachment[]; errors: string[] }> {
  const uploaded: UploadedTeamAttachment[] = [];
  const errors: string[] = [];

  for (const item of picked) {
    if (item.status === "tooLarge" || !item.file) {
      errors.push(`${item.name}: file too large or unreadable`);
      continue;
    }
    try {
      const bytes = new Uint8Array(await item.file.arrayBuffer());
      uploaded.push(await uploadTeamFile(params, { name: item.name, mime: item.type, bytes }));
    } catch (err) {
      errors.push(`${item.name}: ${messageOf(err)}`);
    }
  }

  return { uploaded, errors };
}

export interface TrayUploads {
  /** Those under way, each with a chip of its own. */
  pending: Signal<readonly { key: string; filename: string }[]>;
  busy: () => boolean;
  /** Lets the user choose files; each is handed over as soon as it is there, one after the other. What fails is said by its name. */
  pick: (place: UploadPlace, deliver: (file: UploadedTeamAttachment) => unknown) => Promise<void>;
  /** The same with files that were pasted or dropped. */
  add: (files: readonly LocalFile[], place: UploadPlace, deliver: (file: UploadedTeamAttachment) => unknown) => Promise<void>;
}

let trayKeys = 0;

export const isPicture = (file: { name: string; type: string }): boolean => (file.type || imageMimeFromFileName(file.name)).startsWith("image/");

/** For an issue or a comment being written. Upstream: `useTrayUploads`. */
export function createTrayUploads(choose: () => Promise<Awaited<ReturnType<typeof Picker.pickFiles>>> = () => Picker.pickFiles({ multiple: true })): TrayUploads {
  const pending = signal<readonly { key: string; filename: string }[]>([]);
  const failed = (filename: string, err: unknown) => showToast({ title: trVars("teamIssues.upload.failed", { filename, reason: messageOf(err) }), tone: "error" });
  let handedOver: Promise<unknown> = Promise.resolve();
  const add: TrayUploads["add"] = async (files, place, deliver) => {
    await Promise.all(
      files.map(async ({ name, type, status, file }) => {
        const key = `upload-${++trayKeys}`;
        pending.update((list) => [...list, { key, filename: name }]);
        try {
          if (status === "tooLarge" || !file) throw new Error(tr("teamIssues.attachment.previewTooLarge"));
          const uploaded = await uploadTeamFile(place, { name, mime: type, bytes: new Uint8Array(await file.arrayBuffer()) });
          const turn = handedOver.then(() => deliver(uploaded));
          // The next one goes on either way; a failure is told below.
          handedOver = Promise.allSettled([turn]);
          await turn;
        } catch (err) {
          failed(name, err);
        } finally {
          pending.update((list) => list.filter((other) => other.key !== key));
        }
      }),
    );
  };
  return {
    pending,
    busy: () => pending().length > 0,
    async pick(place, deliver) {
      let files: Awaited<ReturnType<typeof choose>>;
      try {
        files = await choose();
      } catch (err) {
        failed("", err);
        return;
      }
      await add(files, place, deliver);
    },
    add,
  };
}

/**
 * Files that were pasted or dropped where something is being written: pictures go into the text (`embed`), if it takes any, others beside it.
 * `embedded` hears of those in the text as soon as they are sent.
 */
export function takeFiles(files: readonly LocalFile[], to: { place: UploadPlace; editor: { embed: (name: string, upload: () => Promise<UploadedTeamAttachment>, at?: { x: number; y: number }) => Promise<void> } | null; at?: { x: number; y: number }; embedded: (file: UploadedTeamAttachment) => unknown; beside: (files: LocalFile[]) => void }): void {
  const { editor } = to;
  const pictures = editor ? files.filter((file) => file.status === "read" && isPicture(file)) : [];
  const others = files.filter((file) => !pictures.includes(file));
  for (const picture of pictures) {
    editor!
      .embed(
        picture.name,
        async () => {
          const uploaded = await uploadTeamFile(to.place, { name: picture.name, mime: picture.type, bytes: new Uint8Array(await picture.file!.arrayBuffer()) });
          await to.embedded(uploaded);
          return uploaded;
        },
        to.at,
      )
      .catch((err) => showToast({ title: trVars("teamIssues.upload.failed", { filename: picture.name, reason: messageOf(err) }), tone: "error" }));
  }
  if (others.length > 0) to.beside(others);
}

/** Of the files that were put into a text, those that are still in it. */
export const stillIn = (text: string, files: readonly UploadedTeamAttachment[]): string[] => files.filter((file) => text.includes(`attachment://${file.id}`)).map((file) => file.id);

export function formatAttachmentBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "0 B";
  if (size < 1024) return `${Math.round(size)} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Larger pictures take too long to read for a small one: they are shown as a file. */
const THUMB_MAX_BYTES = 8 * 1024 * 1024;
const CHAT_THUMB = 44;

export const hasThumbnail = (file: UploadedTeamAttachment): boolean =>
  detectAttachmentPreviewKind(file.filename, file.content_type) === "image" && file.size_bytes <= THUMB_MAX_BYTES;

const preview = (file: UploadedTeamAttachment): void =>
  openAttachmentPreview({ id: file.id, blob_id: file.id, filename: file.filename, content_type: file.content_type, size_bytes: file.size_bytes });

/** The picture in a file, `""` while it is read; `null` if the file is none or it cannot be shown. */
function thumbnailOf(file: UploadedTeamAttachment): Signal<string | null> {
  const creds = credentials();
  const uri = signal<string | null>(hasThumbnail(file) && creds ? "" : null);
  if (uri() !== null && creds) {
    void loadBlobImageUri(creds, file.id, refreshCurrentCredentials)
      .then((loaded) => uri.set(loaded))
      .catch((err) => {
        reportSilentError("team.attachments.thumbnail", err);
        uri.set(null);
      });
  }
  return uri;
}

const chip = {
  border: () => themeColor("chat-input-chip-border", activeTheme().tokens.borderDefault),
  fill: () => themeColor("chat-input-chip-bg", activeTheme().tokens.surfaceChip),
  text: () => themeColor("chat-input-chip-text", activeTheme().tokens.textPrimary),
  icon: () => themeColor("chat-input-chip-icon", activeTheme().tokens.textSecondary),
};

function RemoveButton(props: { testID: string; name: string; onPress: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={trVars("teamChat.input.removeAttachment", { name: props.name })}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", activeTheme().tokens.surfaceHover) }}
      style={{ width: 16, height: 16, flexShrink: 0, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name="x" size={11} color={chip.text()} />
    </Button>
  );
}

function ChipName(props: { name: string; color?: string }): JSX.Element {
  return <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: props.color ?? chip.text(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.name}</Text>;
}

/** What goes with a chat message being written, above its text: a picture as itself, which opens when pressed, any other file by its name. */
export function ChatAttachmentStrip(props: {
  testIDPrefix: string;
  items: () => UploadedTeamAttachment[];
  onRemove: (id: string) => void;
}): JSX.Element {
  return (
    <If when={props.items().length > 0}>
      <View testID={`${props.testIDPrefix}-attachments-tray`} style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
        <Each of={props.items()} key={(file) => file.id}>
          {(file) => <ChatAttachment testIDPrefix={props.testIDPrefix} file={file()} onRemove={() => props.onRemove(file().id)} />}
        </Each>
      </View>
    </If>
  );
}

function ChatAttachment(props: { testIDPrefix: string; file: UploadedTeamAttachment; onRemove: () => void }): JSX.Element {
  const uri = thumbnailOf(props.file);
  const testID = () => `${props.testIDPrefix}-attachment-${props.file.id}`;
  const remove = (): JSX.Element => <RemoveButton testID={`${props.testIDPrefix}-attachment-remove-${props.file.id}`} name={props.file.filename} onPress={props.onRemove} />;
  return (
    <If
      when={uri() !== null}
      else={
        <View
          testID={testID()}
          tooltip={beatriceTooltip(props.file.filename, undefined, "top")}
          style={{ maxWidth: 240, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: SPACE["2"], paddingRight: SPACE["1"], paddingVertical: 2, borderRadius: RADIUS.full, borderWidth: 1, borderColor: chip.border(), backgroundColor: chip.fill() }}
        >
          <Icon name="paperclip" size={12} color={chip.icon()} />
          <ChipName name={props.file.filename} />
          {remove()}
        </View>
      }
    >
      <View testID={testID()} style={{ position: "relative", width: CHAT_THUMB, height: CHAT_THUMB, flexShrink: 0 }}>
        <Button
          testID={`${testID()}-open`}
          accessibilityLabel={props.file.filename}
          tooltip={beatriceTooltip(props.file.filename, undefined, "top")}
          onPress={() => preview(props.file)}
          hoverStyle={{ opacity: 0.9 }}
          style={{ width: CHAT_THUMB, height: CHAT_THUMB, borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("border-default", activeTheme().tokens.borderDefault), backgroundColor: themeColor("surface-chip", activeTheme().tokens.surfaceChip), overflow: "hidden" }}
        >
          <If when={uri()}>{(src) => <Image src={src()} onError={() => uri.set(null)} style={{ width: "100%", height: "100%", borderRadius: RADIUS.md - 1, objectFit: "cover" }} />}</If>
        </Button>
        <View style={{ position: "absolute", top: -4, right: -4, borderRadius: RADIUS.full, borderWidth: 1, borderColor: chip.border(), backgroundColor: chip.fill() }}>{remove()}</View>
      </View>
    </If>
  );
}

/**
 * What goes with an issue or a comment being written, beside the paper clip: names, a picture with a small one before it. Pressing one
 * previews it. Those still being sent turn a wheel.
 */
export function TeamAttachmentChipTray(props: {
  testIDPrefix: string;
  items: () => UploadedTeamAttachment[];
  uploads: TrayUploads;
  onRemove: (id: string) => void;
}): JSX.Element {
  return (
    <If when={props.items().length > 0 || props.uploads.busy()}>
      <View testID={`${props.testIDPrefix}-attachments-tray`} style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["1.5"] }}>
        <Each of={props.items()} key={(file) => file.id}>
          {(file) => <TrayChip testIDPrefix={props.testIDPrefix} file={file()} onRemove={() => props.onRemove(file().id)} />}
        </Each>
        <Each of={props.uploads.pending()} key={(upload) => upload.key}>
          {(upload) => (
            <View
              testID={`${props.testIDPrefix}-uploading`}
              accessibilityLabel={trVars("teamIssues.upload.uploadingLabel", { filename: upload().filename })}
              style={{ height: 24, maxWidth: 240, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: SPACE["2"], paddingRight: SPACE["2"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: chip.border(), backgroundColor: chip.fill() }}
            >
              <Spinner size={12} color={chip.icon()} />
              <ChipName name={upload().filename} color={themeColor("text-tertiary", activeTheme().tokens.textTertiary)} />
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

function TrayChip(props: { testIDPrefix: string; file: UploadedTeamAttachment; onRemove: () => void }): JSX.Element {
  const uri = thumbnailOf(props.file);
  return (
    <View
      testID={`${props.testIDPrefix}-attachment-${props.file.id}`}
      style={{ height: 24, maxWidth: 240, flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingLeft: SPACE["2"], paddingRight: SPACE["1"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: chip.border(), backgroundColor: chip.fill() }}
    >
      <If when={uri() !== null} else={<Icon name="paperclip" size={12} color={chip.icon()} />}>
        <View style={{ width: 16, height: 16, marginLeft: -4, flexShrink: 0, borderRadius: 3, backgroundColor: themeColor("surface-chip", activeTheme().tokens.surfaceChip), overflow: "hidden" }}>
          <If when={uri()}>{(src) => <Image src={src()} onError={() => uri.set(null)} style={{ width: 16, height: 16, borderRadius: 3, objectFit: "cover" }} />}</If>
        </View>
      </If>
      <Button
        testID={`${props.testIDPrefix}-attachment-${props.file.id}-open`}
        accessibilityLabel={props.file.filename}
        tooltip={beatriceTooltip(props.file.filename, undefined, "top")}
        onPress={() => preview(props.file)}
        style={{ flexShrink: 1, minWidth: 0 }}
      >
        <ChipName name={props.file.filename} />
      </Button>
      <RemoveButton testID={`${props.testIDPrefix}-attachment-remove-${props.file.id}`} name={props.file.filename} onPress={props.onRemove} />
    </View>
  );
}

/** Attachments of a description, comment or chat message; pressing one previews it. Files placed in the text are left out. */
export function TeamMessageAttachmentChips(props: {
  testIDPrefix: string;
  attachments: () => TeamIssueAttachmentItem[] | undefined;
  /** At the right end, as the messages of the user stand. */
  end?: boolean;
  /** They belong to an issue or a comment: whoever uploaded one or manages the space may take it away. Called once one is gone. */
  onRemoved?: () => void;
}) {
  const mayRemove = (file: TeamIssueAttachmentItem) =>
    props.onRemoved !== undefined && Boolean(file.id) && (file.uploader === `member:${credentials()?.userId}` || canManageSpace(activeSpace()?.role));
  async function remove(file: TeamIssueAttachmentItem): Promise<void> {
    const removed = props.onRemoved;
    const confirmed = await requestConfirm({
      title: tr("teamIssues.attachment.deleteTitle"),
      description: trVars("teamIssues.attachment.deleteDescription", { name: file.filename }),
      confirmLabel: tr("teamIssues.action.delete"),
      destructive: true,
    });
    const creds = credentials();
    if (!confirmed || !creds) return;
    try {
      if (connectionMode() === "real") await deleteTeamAttachment(creds, file.id, refreshCurrentCredentials);
      removed?.();
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }
  const tools = (file: TeamIssueAttachmentItem, testID: string): JSX.Element => <FileTools testID={testID} file={file} onRemove={mayRemove(file) ? () => void remove(file) : null} />;
  const list = () => (props.attachments() ?? []).filter((a) => !a.embedded);
  return (
    <If when={list().length > 0}>
      <View testID={`${props.testIDPrefix}-attachments`} style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: props.end ? "flex-end" : "flex-start", alignItems: "flex-start", gap: SPACE["1.5"], paddingTop: props.end ? 0 : 6 }}>
        <Each of={list()} key={(a, idx) => a.id || `${a.filename}-${idx}`}>
          {(att) => (
            <If
              when={att().blob_id && att().content_type?.startsWith("image/")}
              else={<FileCard testID={`${props.testIDPrefix}-att-${att().id || att().filename}`} file={att()} onOpen={() => openAttachmentPreview(att(), list())}>{tools(att(), `${props.testIDPrefix}-att-${att().id || att().filename}`)}</FileCard>}
            >
              <PictureWithTools tools={() => tools(att(), `${props.testIDPrefix}-att-${att().id || att().filename}`)}>
                <TextImage src={`attachment://${att().blob_id}`} alt={att().filename} layout="thumbnails" onPress={() => openAttachmentPreview(att(), list())} />
              </PictureWithTools>
            </If>
          )}
        </Each>
      </View>
    </If>
  );
}

/** Its tools lie on it while the pointer does. */
function PictureWithTools(props: { tools: () => JSX.Element; children?: JSX.Element }): JSX.Element {
  const over = signal(false);
  return (
    <View onMouseEnter={() => over.set(true)} onMouseLeave={() => over.set(false)} style={{ position: "relative", maxWidth: "100%" }}>
      {props.children}
      <View style={{ position: "absolute", top: SPACE["1"], right: SPACE["1"], flexDirection: "row", gap: 2, borderRadius: RADIUS.sm, backgroundColor: chip.fill(), opacity: over() ? 1 : 0 }}>{props.tools()}</View>
    </View>
  );
}

function FileTools(props: { testID: string; file: TeamIssueAttachmentItem; onRemove: (() => void) | null }): JSX.Element {
  const saving = signal(false);
  const faint = () => themeColor("text-tertiary", activeTheme().tokens.textTertiary);
  async function save(): Promise<void> {
    const creds = credentials();
    if (!props.file.blob_id || !creds || saving()) return;
    saving.set(true);
    try {
      const { bytes, contentType } = await fetchTeamBlobBytes(creds, props.file.blob_id, refreshCurrentCredentials);
      const { path } = await saveBytesLocally(props.file.filename, bytes, contentType);
      showToast({ title: trVars("team.proj.files.downloaded", { path }), tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      saving.set(false);
    }
  }
  const tool = (id: string, icon: IconName, label: string, disabled: () => boolean, onPress: () => void): JSX.Element => (
    <Button testID={`${props.testID}-${id}`} accessibilityLabel={label} tooltip={beatriceTooltip(label)} disabled={disabled()} onPress={onPress} hoverStyle={{ backgroundColor: themeColor("surface-hover", activeTheme().tokens.surfaceHover) }} focusVisibleStyle={{ opacity: 1 }} style={{ flexShrink: 0, padding: 2, borderRadius: RADIUS.sm, opacity: disabled() ? 0.5 : 1 }}>
      <Icon name={icon} size={12} color={faint()} />
    </Button>
  );
  return (
    <>
      <If when={props.file.blob_id}>{tool("download", "download", tr("team.proj.files.download"), saving, () => void save())}</If>
      <If when={props.onRemove !== null}>{tool("remove", "x", trVars("teamIssues.attachment.delete", { name: props.file.filename }), () => false, () => props.onRemove?.())}</If>
    </>
  );
}

function FileCard(props: { testID: string; file: TeamIssueAttachmentItem; onOpen: () => void; children?: JSX.Element }) {
  const tokens = () => activeTheme().tokens;
  const faint = () => themeColor("text-tertiary", tokens().textTertiary);
  return (
    <View style={{ maxWidth: 260, flexDirection: "row", alignItems: "center", gap: 2, paddingRight: 4, borderRadius: RADIUS.md, borderWidth: 1, borderColor: themeColor("border-default", tokens().borderDefault) }}>
      <Button
        testID={props.testID}
        accessibilityLabel={props.file.filename}
        disabled={!props.file.blob_id}
        onPress={props.onOpen}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md }}
      >
        <Icon name="paperclip" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.file.filename}</Text>
        <If when={props.file.size_bytes}>{(size) => <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: faint() }}>{formatAttachmentBytes(size())}</Text>}</If>
      </Button>
      {props.children}
    </View>
  );
}
