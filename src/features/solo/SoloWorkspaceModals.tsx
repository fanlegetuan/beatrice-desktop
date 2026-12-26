import { createLazyComponent } from "../../components/LazyMount";
import { EditGoalDialog } from "../../components/new-chat/GoalIndicator";
import type { NewGoalDialogProps } from "../../components/new-chat/NewGoalDialog";
import { requestComposerEditorFocus } from "../../components/new-chat/composerEditorBus";
import {
  activeSession,
  composerDraft,
  quickChatOpen,
  sessions,
  setSessionGoal,
  updateSessionGoal,
} from "../../state/appStore";
import { addRemoteProjectModalOpen } from "../../state/m3Store";
import {
  branchTreeModalOpen,
  closeEditGoalDialog,
  closeNewGoalDialog,
  editGoalDialogModal,
  newGoalDialogModal,
  rewindPreviewModal,
} from "../../state/soloInteractionStore";

const AddRemoteProjectModalHost = createLazyComponent<Record<string, never>>("AddRemoteProjectModalHost", async () => {
  const mod = await import("./AddRemoteProjectModalHost");
  return mod.AddRemoteProjectModalHost;
});
const NewGoalDialog = createLazyComponent<NewGoalDialogProps>("NewGoalDialog", async () => {
  const mod = await import("../../components/new-chat/NewGoalDialog");
  return mod.NewGoalDialog;
});
const SessionBranchTreeModal = createLazyComponent<Record<string, never>>("SessionBranchTreeModal", async () => {
  const mod = await import("./SessionBranchTreeModal");
  return mod.SessionBranchTreeModal;
});
const RewindPreviewModal = createLazyComponent<Record<string, never>>("RewindPreviewModal", async () => {
  const mod = await import("./SoloInteractiveCards");
  return mod.RewindPreviewModal;
});

/** Hosted Solo workspace dialogs (branch tree, rewind preview, goal create/edit, remote project). */
export function SoloWorkspaceModals() {
  return (
    <>
      <If when={branchTreeModalOpen()}>
        <SessionBranchTreeModal />
      </If>
      <If when={Boolean(rewindPreviewModal()?.open)}>
        <RewindPreviewModal />
      </If>
      <If when={newGoalDialogModal().open}>
        <NewGoalDialog
          open={() => newGoalDialogModal().open}
          initialObjective={() => newGoalDialogModal().initialObjective}
          onSavingChange={(saving) => {
            newGoalDialogModal.update((prev) => ({ ...prev, saving }));
          }}
          onOpenChange={(open) => {
            if (!open) {
              closeNewGoalDialog();
              if (!quickChatOpen()) requestComposerEditorFocus();
            }
          }}
          onSubmit={(objective, limits) => {
            const override = newGoalDialogModal().onSubmitOverride;
            if (override) {
              override(objective, limits);
              return;
            }
            const targetId = newGoalDialogModal().sessionId || activeSession()?.id;
            if (!targetId) return;
            setSessionGoal(targetId, objective, "active", limits);
          }}
          onCreated={() => {
            if (newGoalDialogModal().initialObjective && !newGoalDialogModal().onSubmitOverride) {
              composerDraft.set("");
            }
          }}
        />
      </If>
      <EditGoalDialog
        open={() => editGoalDialogModal().open}
        goal={() => {
          const sid = editGoalDialogModal().sessionId;
          return sid ? sessions().find((s) => s.id === sid)?.goal : null;
        }}
        onSavingChange={(saving) => {
          editGoalDialogModal.update((prev) => ({ ...prev, saving }));
        }}
        onOpenChange={(open) => {
          if (!open) closeEditGoalDialog();
        }}
        onSave={(patch) => {
          const sid = editGoalDialogModal().sessionId;
          if (!sid) return;
          updateSessionGoal(sid, patch);
        }}
      />
      <If when={addRemoteProjectModalOpen()}>
        <AddRemoteProjectModalHost />
      </If>
    </>
  );
}
