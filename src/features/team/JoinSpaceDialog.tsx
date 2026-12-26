/**
 * [INPUT]:  A share link of a Team space, pasted by the user.
 * [OUTPUT]: Shows whose space it is and joins it after a confirmation. This client is not opened by such links itself.
 * [POS]:    `src/features/team/`, opened from the switcher of spaces. Upstream: `spaces/shareLinkJoin.tsx`.
 */
import { signal, type JSX } from "nsh";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials, spaces, switchActiveSpace } from "../../state/appStore";
import { fetchTeamSpaces } from "../../transport/teamClient";
import { acceptShareLinkJoin, previewShareLinkJoin } from "../../transport/teamP1Client";
import { DialogActions, SettingsDialog } from "../settings/SettingsDialog";
import { Field, TextField } from "../settings/SettingsKit";
import { joinSpaceOpen } from "../../state/teamSpaceSettingsStore";
import { showSpaceError } from "./space-settings/parts";

export { joinSpaceOpen };

/** The code at the end of a link, or what was typed when it is no link. */
export function shareLinkCode(text: string): string {
  const path = text.trim().split(/[?#]/, 1)[0]!.replace(/\/+$/, "");
  return path.slice(path.lastIndexOf("/") + 1);
}

function JoinSpaceDialog(props: { onClose: () => void }): JSX.Element {
  const link = signal("");
  const busy = signal(false);
  async function enter(id: string): Promise<void> {
    props.onClose();
    await switchActiveSpace(id);
  }
  async function join(): Promise<void> {
    const code = shareLinkCode(link());
    const creds = credentials();
    if (!code || busy() || connectionMode() !== "real" || !creds) return;
    busy.set(true);
    try {
      const found = await previewShareLinkJoin(creds, code, refreshCurrentCredentials);
      if (found.already_member && found.space_id) {
        showToast({ title: trVars("teamSpaces.shareLinks.alreadyMember", { name: found.space_name }), tone: "info" });
        return await enter(found.space_id);
      }
      const ok = await requestConfirm({
        title: trVars("teamSpaces.shareLinks.joinTitle", { name: found.space_name }),
        description: trVars("teamSpaces.shareLinks.joinDesc", { inviter: found.creator_name ?? "", role: tr(`teamSpaces.roles.${found.role}`) }),
        confirmLabel: tr("teamSpaces.shareLinks.join"),
      });
      if (!ok) return;
      const { space } = await acceptShareLinkJoin(creds, code, refreshCurrentCredentials);
      spaces.set(await fetchTeamSpaces(creds, refreshCurrentCredentials));
      showToast({ title: trVars("teamSpaces.shareLinks.joined", { name: space?.name ?? found.space_name }), tone: "success" });
      if (space) await enter(space.id);
      else props.onClose();
    } catch (err) {
      showSpaceError("join", err);
    } finally {
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-join-space"
      width={440}
      title={tr("team.switcher.joinByLink")}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void join()}
      actions={
        <DialogActions
          testID="team-join-space"
          cancel={tr("teamSpaces.common.cancel")}
          submit={tr("teamSpaces.shareLinks.join")}
          busy={busy()}
          disabled={!shareLinkCode(link())}
          onCancel={props.onClose}
          onSubmit={() => void join()}
        />
      }
    >
      <Field label={tr("teamSpaces.shareLinks.title")}>
        <TextField testID="team-join-space-input" autoFocus value={link()} onChange={(value) => link.set(value)} onSubmit={() => void join()} />
      </Field>
    </SettingsDialog>
  );
}

export function JoinSpaceDialogHost(): JSX.Element {
  return (
    <If when={joinSpaceOpen()}>
      <JoinSpaceDialog onClose={() => joinSpaceOpen.set(false)} />
    </If>
  );
}
