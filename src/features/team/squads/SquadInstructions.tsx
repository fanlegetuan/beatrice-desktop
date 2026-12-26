/**
 * [INPUT]:  What a squad is told, as Markdown.
 * [OUTPUT]: The text, folded when it is long, and the dialog in which it is written; changes are not dropped without a question.
 * [POS]:    `src/features/team/squads/`. Upstream: `squads/SquadInstructions.tsx`.
 */
import { Text, View, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { MarkdownRenderer } from "../../../components/chat/MarkdownRenderer";
import { requestConfirm } from "../../../components/ui";
import { tr } from "../../../i18n";
import { FONT, SPACE, WEIGHT } from "../../../theme/scale";
import { keepLineBreaks } from "../../../utils/text";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Hint, PillButton, paint } from "../../settings/SettingsKit";
import { InstructionsField } from "../RichTextField";

export function SquadInstructions(props: { value: string; canManage: boolean; /** Lines are dearer when the page is narrow. */ narrow: boolean; onSave: (text: string) => Promise<boolean> }): JSX.Element {
  const editing = signal(false);
  const unfolded = signal(false);
  const height = signal(0);
  const limit = () => (props.narrow ? 104 : 264);
  const long = () => height() > limit() + 1;
  return (
    <View style={{ paddingHorizontal: SPACE["5"], paddingVertical: SPACE["4"] }}>
      <View style={{ minHeight: 24, marginBottom: SPACE["2"], flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("teamSquads.instructions.title")}</Text>
        <If when={props.canManage && props.value}>
          <PillButton testID="team-squad-instructions-edit" size="xs" tone="quiet" icon="pencil" label={tr("teamSquads.instructions.edit")} onPress={() => editing.set(true)} />
        </If>
      </View>
      <If
        when={props.value}
        else={
          <If when={props.canManage} else={<Hint text={tr("teamSquads.instructions.none")} color={paint.tertiary()} />}>
            <View style={{ alignItems: "flex-start", gap: SPACE["2"] }}>
              <Hint text={tr("teamSquads.instructions.hint")} />
              <PillButton testID="team-squad-instructions-edit" size="xs" icon="pencil" label={tr("teamSquads.instructions.write")} onPress={() => editing.set(true)} />
            </View>
          </If>
        }
      >
        <View testID="team-squad-instructions" style={{ overflow: "hidden", ...(unfolded() ? {} : { maxHeight: limit() }) }}>
          <View style={{ flexShrink: 0 }} onLayout={({ bounds }) => height.set(bounds.size.height)}>
            <MarkdownRenderer content={keepLineBreaks(props.value)} />
          </View>
        </View>
        <If when={long()}>
          <Button testID="team-squad-instructions-fold" onPress={() => unfolded.set(!unfolded())} hoverStyle={{ opacity: 0.75 }} style={{ alignSelf: "flex-start", marginTop: 6 }}>
            <Hint text={tr(`teamSquads.instructions.${unfolded() ? "collapse" : "expand"}`)} />
          </Button>
        </If>
      </If>
      <If when={editing()}>
        <InstructionsDialog value={props.value} onSave={props.onSave} onClose={() => editing.set(false)} />
      </If>
    </View>
  );
}

function InstructionsDialog(props: { value: string; onSave: (text: string) => Promise<boolean>; onClose: () => void }): JSX.Element {
  const before = untracked(() => props.value);
  const text = signal(before);
  const busy = signal(false);
  const dirty = () => text() !== before;
  async function close(): Promise<void> {
    if (busy()) return;
    if (dirty()) {
      const yes = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("teamSquads.discard.title"),
        description: tr("teamSquads.discard.description"),
        confirmLabel: tr("teamSquads.discard.confirm"),
        cancelLabel: tr("teamSquads.discard.keep"),
        destructive: true,
      });
      if (!yes) return;
    }
    props.onClose();
  }
  async function save(): Promise<void> {
    if (!dirty() || busy()) return;
    busy.set(true);
    if (await props.onSave(text())) props.onClose();
    else busy.set(false);
  }
  return (
    <SettingsDialog
      testID="team-squad-instructions-dialog"
      title={tr("teamSquads.instructions.dialogTitle")}
      width={720}
      busy={busy()}
      onClose={() => void close()}
      onSubmit={() => void save()}
      footer={<Hint text={dirty() ? tr("teamSquads.instructions.unsaved") : ""} />}
      actions={
        <DialogActions
          testID="team-squad-instructions"
          cancel={tr("teamSquads.common.cancel")}
          submit={tr("teamSquads.common.save")}
          busy={busy()}
          disabled={!dirty()}
          onCancel={() => void close()}
          onSubmit={() => void save()}
        />
      }
    >
      <InstructionsField testID="team-squad-instructions-input" autoFocus height={320} placeholder={tr("teamSquads.instructions.placeholder")} value={text()} onChange={(value) => text.set(value)} />
    </SettingsDialog>
  );
}
