/**
 * [INPUT]:  Files dragged from the file manager over a view that takes them.
 * [OUTPUT]: `createFileDrop`: what that view listens to, and the dashed frame over it while files are above it. The files are given as
 *           `utils/localFiles.ts` has them, with where they were let go; folders by their paths, where they are taken. The view has to be `position: "relative"`.
 * [POS]:    `src/features/team/`. Upstream: `useFileDropZone`, `FileDropOverlay` in `issues/attachments.tsx`.
 */
import { View, signal, type JSX, type ViewProps } from "nsh";
import { showToast } from "../../components/ui";
import { messageOf } from "../../utils/errors";
import { droppedFiles, foldersOf, type LocalFile } from "../../utils/localFiles";
import { RADIUS } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import { paint } from "../settings/SettingsKit";

type Place = { x: number; y: number };

export interface FileDropArea {
  listen: Pick<ViewProps, "onFileDragEnter" | "onFileDragLeave" | "onFileDrop">;
  frame: () => JSX.Element;
}

export function createFileDrop(onFiles: (files: LocalFile[], at?: Place) => unknown, enabled: () => boolean = () => true, onFolders?: (paths: string[]) => unknown): FileDropArea {
  const over = signal(false);
  return {
    listen: {
      onFileDragEnter: ({ uris, mimeTypes }) => over.set(enabled() && uris.length + mimeTypes.length > 0),
      onFileDragLeave: () => over.set(false),
      onFileDrop: (drop) => {
        over.set(false);
        if (!enabled()) return;
        const take = async (): Promise<void> => {
          const [files, folders] = await Promise.all([droppedFiles(drop), onFolders ? foldersOf(drop.uris) : []]);
          if (files.length > 0) await onFiles(files, drop.pagePosition);
          if (folders.length > 0) await onFolders?.(folders);
        };
        take().catch((err) => showToast({ title: messageOf(err), tone: "error" }));
      },
    },
    frame: () => (
      <If when={over()}>
        <View testID="team-file-drop-frame" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 10, pointerEvents: "none", borderRadius: RADIUS.lg, borderWidth: 1, borderStyle: "dashed", borderColor: paint.tertiary(), backgroundColor: themeColor("surface-hover-soft", paint.hover()) }} />
      </If>
    ),
  };
}
