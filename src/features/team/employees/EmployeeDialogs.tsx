/**
 * [INPUT]:  A digital employee.
 * [OUTPUT]: The dialogs that give it to another owner, copy it to another space, and show its picture large.
 * [POS]:    `src/features/team/employees/`. Upstream: `pages/EmployeeDetailPage.tsx` (`TransferDialog`), `spaces/CopyToSpaceDialog.tsx`,
 *           `components/avatar/ZoomableAvatar.tsx`.
 */
import { signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../../i18n";
import { copyEmployeeInSpace } from "../../../state/appStore";
import { transferEmployee } from "../../../state/employeePageStore";
import { spaceMembers } from "../../../state/teamSpaceSettingsStore";
import type { TeamEmployeeDetail } from "../../../transport/types";
import { CopyToSpaceDialog } from "../CopyToSpaceDialog";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { SelectBox } from "../../settings/SettingsKit";
import { TeamDialogShell } from "../TeamDialogShell";
import { TeamAvatarBadge } from "../TeamNavBits";
import { session, tell } from "./employeeActions";
import { nameOf } from "./employeeDraft";

interface DialogProps {
  employee: TeamEmployeeDetail;
  onClose: () => void;
}

export function TransferDialog(props: DialogProps): JSX.Element {
  const target = signal("");
  const busy = signal(false);
  const people = () => spaceMembers().filter((member) => member.kind !== "ai" && member.user_id !== props.employee.owner_id);
  async function submit(): Promise<void> {
    if (!target() || busy()) return;
    busy.set(true);
    const person = people().find((member) => member.user_id === target());
    const done = await tell(
      "transfer",
      () => transferEmployee(session(), props.employee.id, target(), person?.display_name || person?.username || ""),
      tr("teamEmployees.transfer.done"),
    );
    if (done) props.onClose();
    else busy.set(false);
  }
  return (
    <SettingsDialog
      testID="team-emp-transfer-dialog"
      title={trVars("teamEmployees.transfer.title", { name: nameOf(props.employee) })}
      desc={tr("teamEmployees.transfer.body")}
      width={440}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      actions={
        <DialogActions
          testID="team-emp-transfer"
          cancel={tr("teamEmployees.common.cancel")}
          submit={tr("teamEmployees.transfer.confirm")}
          busy={busy()}
          disabled={!target()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <SelectBox
        testID="team-emp-transfer-to"
        label={tr("teamEmployees.transfer.to")}
        placeholder={tr("teamEmployees.transfer.pick")}
        fill
        value={target()}
        options={people().map((member) => ({ value: member.user_id, label: member.display_name || member.username }))}
        onChange={(id) => target.set(id)}
      />
    </SettingsDialog>
  );
}

export function CopyEmployeeDialog(props: DialogProps): JSX.Element {
  return (
    <CopyToSpaceDialog
      testID="team-emp-copy"
      name={nameOf(props.employee)}
      about={tr("teamSpaces.copyTo.employeeDesc")}
      onCopy={(spaceId, done) => tell("copyToSpace", () => copyEmployeeInSpace(props.employee.id, spaceId), done)}
      onClose={props.onClose}
    />
  );
}

/** The avatar at the head of the page; a press shows it large. */
export function LargeAvatar(props: { name: string; avatar?: string | null; faded?: boolean; kind?: "employee" | "member" }): JSX.Element {
  const large = signal(false);
  return (
    <>
      <Button testID="team-emp-detail-avatar" accessibilityLabel={tr("avatar.view")} onPress={() => large.set(true)} hoverStyle={{ opacity: 0.85 }} style={{ flexShrink: 0, opacity: props.faded ? 0.55 : 1 }}>
        <TeamAvatarBadge size={56} kind={props.kind ?? "employee"} name={props.name} avatar={props.avatar} />
      </Button>
      <If when={large()}>
        <TeamDialogShell testID="team-emp-avatar-large" escapeId="team-emp-avatar-large" onClose={() => large.set(false)} cardStyle={() => ({ backgroundColor: "transparent", borderWidth: 0, boxShadow: undefined })}>
          <Button accessibilityLabel={tr("common.close")} onPress={() => large.set(false)}>
            <TeamAvatarBadge size={256} kind={props.kind ?? "employee"} name={props.name} avatar={props.avatar} />
          </Button>
        </TeamDialogShell>
      </If>
    </>
  );
}
