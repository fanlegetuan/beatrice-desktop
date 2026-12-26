/**
 * [INPUT]:  Attachments of an issue, comment, deliverable or chat message.
 * [OUTPUT]: `openAttachmentPreview` and `TeamAttachmentPreviewHost`: the project file preview dialog fed
 *           with Team blobs (view, page through, copy, download); `openAttachmentReference` for links
 *           and images inside text, whose name and type are looked up first.
 * [POS]:    Mounted once in `TeamWorkspace` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal } from "nsh";
import { showToast } from "../../components/ui";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { shownHere } from "../../state/frontWindow";
import type { ProjectCloudFileEntry } from "../../transport/teamP1Client";
import { fetchBlobMetadata, fetchTeamBlobBytes } from "../../transport/teamP2/issuesInboxApi";
import type { TeamIssueAttachmentItem } from "../../transport/types";
import { ProjectFilePreviewModal } from "./ProjectFilePreviewModal";
import { detectAttachmentPreviewKind } from "./projectPreviewHelpers";
import { messageOf } from "../../utils/errors";

const openPreview = signal<{ files: TeamIssueAttachmentItem[]; index: number } | null>(null);

export function openAttachmentPreview(file: TeamIssueAttachmentItem, siblings: readonly TeamIssueAttachmentItem[] = []): void {
  if (!file.blob_id) return;
  const files = siblings.filter((f) => f.blob_id);
  const index = files.findIndex((f) => f.blob_id === file.blob_id);
  openPreview.set(index >= 0 ? { files, index } : { files: [file], index: 0 });
}

/** Opens a blob known only by its id, as text refers to it. */
export async function openAttachmentReference(blobId: string, label = ""): Promise<void> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) return;
  try {
    const meta = await fetchBlobMetadata(creds, blobId, refreshCurrentCredentials);
    openAttachmentPreview({
      id: blobId,
      blob_id: blobId,
      filename: meta.filename || label || blobId,
      content_type: meta.content_type,
      size_bytes: meta.size_bytes,
    });
  } catch (err) {
    showToast({ title: messageOf(err), tone: "error" });
  }
}

export function TeamAttachmentPreviewHost() {
  const preview = shownHere(openPreview);
  const files = (): ProjectCloudFileEntry[] =>
    (preview()?.files ?? []).map((f) => ({
      path: f.blob_id ?? "",
      name: f.filename,
      kind: "file",
      size_bytes: f.size_bytes,
    }));
  const typeOf = (blobId: string) => preview()?.files.find((f) => f.blob_id === blobId)?.content_type;
  return (
    <ProjectFilePreviewModal
      open={() => preview() !== null}
      resourceId={() => "team-blob"}
      files={files}
      activeIndex={() => preview()?.index ?? 0}
      onSelectIndex={(index) => {
        const current = preview();
        if (current) openPreview.set({ ...current, index });
      }}
      onClose={() => openPreview.set(null)}
      previewKindOf={(file) => detectAttachmentPreviewKind(file.name, typeOf(file.path))}
      loadBytes={(file) => {
        const creds = credentials();
        if (!creds) return Promise.reject(new Error("Not signed in"));
        return fetchTeamBlobBytes(creds, file.path, refreshCurrentCredentials);
      }}
    />
  );
}
