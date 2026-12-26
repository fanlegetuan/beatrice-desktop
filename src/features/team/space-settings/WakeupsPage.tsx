/**
 * [INPUT]:  What a Team space does when all sub-tasks of a task are finished.
 * [OUTPUT]: The page "wakeups". The switch counts at once, the instruction is saved by hand.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `WakeupsSettings.tsx`.
 */
import { Text, View, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trCount, trVars } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import { saveSpaceWakeupAction, spaceWakeupConfig, spaceWakeupEnabled, spaceWakeupInstruction } from "../../../state/teamP1Store";
import { fetchSpaceSystemWakeupConfig } from "../../../transport/teamP1Client";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { Card, FieldTitle, FullDivider, Hint, PillButton, Section, SwitchRow, TextField, paint } from "../../settings/SettingsKit";
import { canManage, showSpaceError, spaceId } from "./parts";
import { utf8ByteLength } from "../../../utils/text";

export function WakeupsPage(): JSX.Element {
  const draft = signal(spaceWakeupInstruction());
  const tooLong = signal(false);
  const open = signal(false);
  effect(() => {
    const saved = spaceWakeupInstruction();
    untracked(() => draft.set(saved));
  });
  effect(() => {
    const sp = spaceId();
    const creds = credentials();
    if (!sp || connectionMode() !== "real" || !creds) return;
    let alive = true;
    void fetchSpaceSystemWakeupConfig(creds, sp, refreshCurrentCredentials)
      .then((cfg) => {
        if (alive) spaceWakeupConfig.set(cfg);
      })
      .catch((err) => reportSilentError("settings.wakeups.refresh", err));
    return () => {
      alive = false;
    };
  });
  const dirty = () => draft().trim() !== spaceWakeupInstruction().trim();
  const patch = (enabled: boolean | undefined, instruction: string | undefined) =>
    void saveSpaceWakeupAction(connectionMode(), credentials(), spaceId(), enabled, instruction, refreshCurrentCredentials).catch((err) => {
      if (instruction !== undefined) draft.set(instruction);
      showSpaceError("wakeups", err);
    });
  function save(): void {
    const next = draft().trim();
    if (utf8ByteLength(next) > spaceWakeupConfig().instruction_max_bytes) tooLong.set(true);
    else patch(undefined, next);
  }
  return (
    <View testID="team-settings-wakeups-tab" style={{ gap: SPACE["6"] }}>
      <Section title={tr("teamWakeups.settings.child_done")} desc={tr("teamWakeups.settings.child_done_description")}>
        <Card>
          <SwitchRow
            switchTestID="team-wakeup-toggle"
            label={tr("teamWakeups.settings.enabled")}
            hint={
              spaceWakeupConfig().customized > 0
                ? trCount("teamWakeups.settings.customized", spaceWakeupConfig().customized)
                : undefined
            }
            checked={spaceWakeupEnabled()}
            disabled={!canManage()}
            onChange={(on) => patch(on, undefined)}
          />
          <FullDivider />
          <View style={{ gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
            <FieldTitle text={tr("teamWakeups.settings.instruction")} />
            <TextField
              testID="team-wakeup-instruction-input"
              label={tr("teamWakeups.settings.instruction")}
              lines={3}
              value={draft()}
              disabled={!canManage()}
              error={tooLong()}
              placeholder={tr("teamWakeups.settings.instruction_placeholder")}
              onChange={(value) => {
                draft.set(value);
                tooLong.set(false);
              }}
            />
            <If when={tooLong()}>
              <Hint testID="team-wakeup-instruction-error" color={paint.error()} text={trVars("teamWakeups.settings.instruction_invalid", { max: spaceWakeupConfig().instruction_max_bytes })} />
            </If>
            <If when={spaceWakeupConfig().builtin_instruction}>
              {(builtin) => (
                <View testID="wakeup-builtin-instruction" style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["2"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.lg, backgroundColor: paint.chip() }}>
                  <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, lineHeight: 20, color: paint.secondary(), ...(open() ? {} : { numberOfLines: 1, textOverflow: "ellipsis" }) }}>
                    {`${tr("teamWakeups.settings.builtin")}${builtin()}`}
                  </Text>
                  <Button testID="wakeup-builtin-toggle" accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())}>
                    <Text style={{ fontSize: FONT.xs, lineHeight: 20, fontWeight: WEIGHT.normal, color: paint.primary() }}>
                      {tr(`teamWakeups.settings.${open() ? "builtin_collapse" : "builtin_expand"}`)}
                    </Text>
                  </Button>
                </View>
              )}
            </If>
            <If when={canManage()}>
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
                <PillButton
                  testID="team-wakeup-instruction-cancel"
                  size="sm"
                  label={tr("teamWakeups.settings.cancel")}
                  disabled={!dirty()}
                  onPress={() => {
                    draft.set(spaceWakeupInstruction());
                    tooLong.set(false);
                  }}
                />
                <PillButton testID="team-wakeup-instruction-save" size="sm" tone="cta" label={tr("teamWakeups.settings.save")} disabled={!dirty()} onPress={save} />
              </View>
            </If>
          </View>
        </Card>
        <If when={!canManage()}>
          <Hint text={tr("teamWakeups.settings.admin_only")} />
        </If>
      </Section>
    </View>
  );
}
