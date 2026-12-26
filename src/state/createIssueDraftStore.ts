/**
 * [INPUT]:  Per-space Create Issue form fields (manual title/desc/meta, agent prompt, attachments).
 * [OUTPUT]: In-memory per-space autosave draft store (`B7`: mirrors upstream `issues/draftStore.ts`,
 *           intentionally cleared on app restart/account switch; only active when CreateIssueDialog
 *           opens without pre-filled `defaults`).
 * [POS]:    State store for `CreateIssueDialog.tsx` (`src/state/createIssueDraftStore.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal, untracked } from "nsh";
import type { TeamIssueSummary } from "../transport/types";

export interface CreateIssueSpaceDraft {
  mode: "manual" | "agent";
  title: string;
  description: string;
  agentPrompt: string;
  statusKey: string;
  priority: TeamIssueSummary["priority"];
  projectId: string | null;
  parentId: string | null;
  labelIds: string[];
  startDate: string | null;
  dueDate: string | null;
  assignee: { type: "member" | "employee" | "squad"; id: string; name: string } | null;
  savedAt: number;
}

const draftsBySpace = signal<Record<string, CreateIssueSpaceDraft>>({});

export function hasCreateIssueDraftWords(d: Partial<CreateIssueSpaceDraft> | null | undefined): boolean {
  if (!d) return false;
  return Boolean((d.title ?? "").trim() || (d.description ?? "").trim() || (d.agentPrompt ?? "").trim());
}

export function getCreateIssueDraft(spaceId: string): CreateIssueSpaceDraft | null {
  if (!spaceId) return null;
  const found = draftsBySpace()[spaceId] ?? null;
  return hasCreateIssueDraftWords(found) ? found : null;
}

export function hasCreateIssueDraft(spaceId: string): boolean {
  return getCreateIssueDraft(spaceId) !== null;
}

export function saveCreateIssueDraft(spaceId: string, draft: Omit<CreateIssueSpaceDraft, "savedAt">): void {
  if (!spaceId) return;
  if (!hasCreateIssueDraftWords(draft)) {
    clearCreateIssueDraft(spaceId);
    return;
  }
  draftsBySpace.update((prev) => ({
    ...prev,
    [spaceId]: { ...draft, savedAt: Date.now() },
  }));
}

export function clearCreateIssueDraft(spaceId: string): void {
  if (!spaceId) return;
  if (!(spaceId in untracked(draftsBySpace))) return;
  draftsBySpace.update((prev) => {
    if (!(spaceId in prev)) return prev;
    const next = { ...prev };
    delete next[spaceId];
    return next;
  });
}

export function resetAllCreateIssueDrafts(): void {
  draftsBySpace.set({});
}
