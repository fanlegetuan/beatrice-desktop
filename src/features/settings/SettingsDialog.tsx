/**
 * [INPUT]:  A title, fields and the actions below them.
 * [OUTPUT]: The dialogs of the settings: title, scrolling middle, actions at the right end.
 * [POS]:    `src/features/settings/`, used by the pages of a Team space too.
 */
import { Scroll, Text, View, type JSX } from "nsh";
import { Icon, type IconName } from "../../components/Icon";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { TeamDialogShell } from "../team/TeamDialogShell";
import { Hint, PillButton, paint } from "./SettingsKit";

export function SettingsDialog(props: {
  testID: string;
  title: string;
  desc?: string;
  icon?: IconName;
  width?: number;
  /** Something is being saved: the dialog stays open. */
  busy?: boolean;
  onClose: () => void;
  onSubmit?: () => void;
  /** Left of the actions. */
  footer?: JSX.Element;
  actions: JSX.Element;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <TeamDialogShell
      testID={props.testID}
      escapeId={props.testID}
      canDismiss={() => !props.busy}
      onClose={props.onClose}
      onSubmitShortcut={props.onSubmit}
      cardStyle={() => ({ width: props.width ?? 480, maxWidth: "100%", maxHeight: "88%", borderRadius: RADIUS.xl, overflow: "hidden" })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], padding: SPACE["4"] }}>
        <If when={props.icon}>{(icon) => <Icon name={icon()} size={20} color={paint.title()} />}</If>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.lg, fontWeight: WEIGHT.semibold, color: paint.title() }}>{props.title}</Text>
      </View>
      <Scroll style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ paddingHorizontal: SPACE["4"], paddingBottom: SPACE["2"], gap: SPACE["4"] }}>
        <If when={props.desc}>{(desc) => <Hint text={desc()} size={FONT["13"]} color={paint.desc()} />}</If>
        {props.children}
      </Scroll>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: SPACE["2.5"], padding: SPACE["4"] }}>
        <If when={props.footer}>
          <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>{props.footer}</View>
        </If>
        {props.actions}
      </View>
    </TeamDialogShell>
  );
}

/** Cancel and the main action, as most dialogs have them. */
export function DialogActions(props: {
  testID: string;
  cancel: string;
  submit: string;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}): JSX.Element {
  return (
    <>
      <PillButton testID={`${props.testID}-cancel`} size="lg" label={props.cancel} disabled={props.busy} onPress={props.onCancel} />
      <PillButton
        testID={`${props.testID}-submit`}
        size="lg"
        tone={props.danger ? "danger-solid" : "cta"}
        label={props.submit}
        loading={props.busy}
        disabled={props.disabled}
        onPress={props.onSubmit}
      />
    </>
  );
}
