/**
 * [INPUT]:  The name of a digital employee or a squad and how it is copied.
 * [OUTPUT]: The dialog that asks for the space it goes to.
 * [POS]:    `src/features/team/`. Upstream: `spaces/CopyToSpaceDialog.tsx`.
 */
import { signal, untracked, type JSX } from "nsh";
import { tr, trVars } from "../../i18n";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { spaces } from "../../state/appStore";
import { DialogActions, SettingsDialog } from "../settings/SettingsDialog";
import { Hint, SelectBox } from "../settings/SettingsKit";

/** `onCopy` tells itself how it went; true closes the dialog. */
export function CopyToSpaceDialog(props: { testID: string; name: string; about: string; onCopy: (spaceId: string, done: string) => Promise<boolean>; onClose: () => void }): JSX.Element {
  const others = () => spaces().filter((space) => space.id !== resolveActiveSpaceId() && space.role !== "guest");
  const target = signal(untracked(others)[0]?.id ?? "");
  const busy = signal(false);
  async function submit(): Promise<void> {
    if (!target() || busy()) return;
    busy.set(true);
    const space = others().find((other) => other.id === target())?.name ?? "";
    if (await props.onCopy(target(), trVars("teamSpaces.copyTo.done", { name: props.name, space }))) props.onClose();
    else busy.set(false);
  }
  return (
    <SettingsDialog
      testID={`${props.testID}-dialog`}
      title={trVars("teamSpaces.copyTo.title", { name: props.name })}
      desc={props.about}
      width={440}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void submit()}
      actions={
        <DialogActions
          testID={props.testID}
          cancel={tr("teamEmployees.common.cancel")}
          submit={tr("teamSpaces.copyTo.confirm")}
          busy={busy()}
          disabled={!target()}
          onCancel={props.onClose}
          onSubmit={() => void submit()}
        />
      }
    >
      <If when={others().length > 0} else={<Hint text={tr("teamSpaces.copyTo.noOtherSpace")} />}>
        <SelectBox
          testID={`${props.testID}-target`}
          label={tr("teamSpaces.copyTo.target")}
          fill
          value={target()}
          options={others().map((space) => ({ value: space.id, label: space.name }))}
          onChange={(id) => target.set(id)}
        />
      </If>
    </SettingsDialog>
  );
}
