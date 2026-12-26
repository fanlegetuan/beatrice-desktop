/**
 * [INPUT]:  The picture, sign or letters of a Team space.
 * [OUTPUT]: The avatar as a button that opens a choice of signs, up to two letters, or a picture of the user.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `components/avatar/AvatarControl.tsx`, for spaces.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { AvatarCropDialog, pickAvatar, type ChosenPicture } from "../../../components/avatar/AvatarCropDialog";
import { AppPopover, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import { FONT, RADIUS, SPACE } from "../../../theme/scale";
import { FullDivider, Hint, TextField, paint } from "../../settings/SettingsKit";
import { TeamAvatarBadge } from "../TeamNavBits";
import { SPACE_ICONS } from "../spaceSettingsModel";

const firstTwo = (text: string): string => Array.from(text.trim()).slice(0, 2).join("");

export function SpaceAvatarControl(props: { name: string; value: string; disabled: boolean; onChange: (value: string) => void }): JSX.Element {
  const open = signal(false);
  const text = signal("");
  const choose = (value: string) => {
    open.set(false);
    props.onChange(value);
  };
  const cropping = signal<ChosenPicture | null>(null);
  async function upload(): Promise<void> {
    open.set(false);
    const problem = await pickAvatar(cropping);
    if (problem) showToast({ title: problem, tone: "error" });
  }
  const line = (testID: string, icon: "image-plus" | "rotate-ccw", label: string, onPress: () => void): JSX.Element => (
    <Button
      testID={testID}
      onPress={onPress}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: 6, borderRadius: RADIUS.md }}
    >
      <Icon name={icon} size={15} color={paint.secondary()} />
      <Text style={{ fontSize: FONT["13"], color: paint.primary() }}>{label}</Text>
    </Button>
  );
  return (
    <>
      <AppPopover
        open={!props.disabled && open()}
        onOpenChange={({ open: next }) => {
          if (props.disabled) return;
          open.set(next);
          if (next) text.set(props.value && !SPACE_ICONS.includes(props.value) && !/^(data:|https?:)/.test(props.value) ? props.value : "");
        }}
        placement="bottom"
        align="end"
        popupStyle={{ width: 312, padding: 0 }}
        trigger={
          <Button testID="team-settings-icon-trigger" disabled={props.disabled} accessibilityLabel={tr("avatar.change")} hoverStyle={{ opacity: 0.8 }}>
            <TeamAvatarBadge size="xl" kind="space" name={props.name} avatar={props.value} />
          </Button>
        }
      >
        <View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], padding: SPACE["3"] }}>
            <TeamAvatarBadge size="xl" kind="space" name={props.name} avatar={props.value} />
            <Hint size={FONT.sm} text={tr("avatar.current")} color={paint.primary()} />
          </View>
          <FullDivider />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, padding: SPACE["3"] }}>
            <Each of={SPACE_ICONS} key={(sign) => sign}>
              {(sign) => (
                <Button
                  testID={`team-settings-icon-${sign()}`}
                  accessibilityLabel={sign()}
                  onPress={() => choose(sign())}
                  hoverStyle={{ backgroundColor: paint.hover() }}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: RADIUS.lg,
                    borderWidth: 2,
                    borderColor: props.value === sign() ? paint.primary() : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT.lg }}>{sign()}</Text>
                </Button>
              )}
            </Each>
          </View>
          <View style={{ paddingHorizontal: SPACE["3"], paddingBottom: SPACE["3"] }}>
            <TextField
              testID="team-settings-icon-text"
              size="sm"
              label={tr("avatar.text")}
              placeholder={tr("avatar.text")}
              value={text()}
              onChange={(value) => text.set(value)}
              onSubmit={() => firstTwo(text()) && choose(firstTwo(text()))}
            />
          </View>
          <FullDivider />
          <View style={{ padding: 6 }}>
            {line("team-settings-icon-upload", "image-plus", tr("avatar.upload"), () => void upload())}
            <If when={props.value}>{line("team-settings-icon-reset", "rotate-ccw", tr("avatar.reset"), () => choose(""))}</If>
          </View>
        </View>
      </AppPopover>
      <If when={cropping()}>
        {(picture) => (
          <AvatarCropDialog
            picture={picture()}
            onCancel={() => cropping.set(null)}
            onConfirm={(cut) => {
              cropping.set(null);
              choose(cut);
            }}
          />
        )}
      </If>
    </>
  );
}
