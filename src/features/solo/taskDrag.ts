/**
 * [INPUT]:  A task of the sidebar that is dragged.
 * [OUTPUT]: What the drag carries, and how a place it is let go over reads it: beside the open task, into a message, among the pinned.
 * [POS]:    `src/features/solo/`. Upstream: `cc-agent/splitGroupDnd.ts`.
 */
export interface DraggedTask {
  task: string;
  title: string;
  /** It is among the pinned, where its place can be changed. */
  pinned?: boolean;
}

export function draggedTask(value: unknown): DraggedTask | null {
  const dragged = value as Partial<DraggedTask> | null;
  return typeof dragged === "object" && dragged !== null && typeof dragged.task === "string" ? { task: dragged.task, title: String(dragged.title ?? ""), pinned: Boolean(dragged.pinned) } : null;
}
export const isDraggedTask = (value: unknown): boolean => draggedTask(value) !== null;
