/**
 * [INPUT]:  The user's own instructions for the agents.
 * [OUTPUT]: The card to write them in; they are saved on request.
 * [POS]:    `src/features/settings/personalization/`. Upstream: `UserPromptSection.tsx`.
 */
import { View, linkedSignal, type JSX } from "nsh";
import { showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { setPersonalPref, userSystemPrompt } from "../../../state/m3Store";
import { SPACE } from "../../../theme/scale";
import { Card, FieldTitle, Hint, PillButton, TextField, paint } from "../SettingsKit";

const MAX_LENGTH = 8000;

export function UserPromptSection(props: { highlighted?: boolean }): JSX.Element {
  const draft = linkedSignal(() => userSystemPrompt());
  const tooLong = () => draft().length > MAX_LENGTH;
  const canSave = () => draft() !== userSystemPrompt() && !tooLong();
  return (
    <Card highlighted={props.highlighted} padding={SPACE["5"]} gap={SPACE["3.5"]}>
      <View style={{ gap: SPACE["1"] }}>
        <FieldTitle text={tr("settings.personalization.subtitle")} />
        <Hint size={13} text={tr("settings.personalization.description")} color={paint.desc()} />
      </View>
      <TextField
        testID="settings-user-prompt-input"
        label={tr("settings.personalization.ariaLabel")}
        lines={8}
        onPanel
        value={draft()}
        placeholder={trVars("settings.personalization.placeholder", { appName: tr("app.title") })}
        onChange={(value) => draft.set(value)}
      />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
        <Hint
          text={`${draft().length.toLocaleString()} / ${MAX_LENGTH.toLocaleString()}${tooLong() ? tr("settings.personalization.overLimit") : ""}`}
          color={tooLong() ? paint.error() : paint.tertiary()}
        />
        <PillButton
          testID="settings-user-prompt-save-btn"
          tone="cta"
          label={tr("settings.personalization.save")}
          disabled={!canSave()}
          onPress={() => {
            setPersonalPref("userPrompt", draft());
            showToast({ title: tr("settings.personalization.toast.saved"), tone: "success" });
          }}
        />
      </View>
    </Card>
  );
}
