/**
 * [INPUT]:  The avatar of a digital employee: one of the library, or a picture of the user.
 * [OUTPUT]: The avatar as a button. It opens the library, one tab per series, with a large preview of what the pointer is on,
 *           and a way to upload a picture, which is cut to the form of the avatar.
 * [POS]:    `src/features/team/employees/`. Upstream: `components/avatar/AvatarControl.tsx` with `library`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { AvatarCropDialog, pickAvatar, type ChosenPicture } from "../../../components/avatar/AvatarCropDialog";
import { AppPopover, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { FullDivider, Hint, paint } from "../../settings/SettingsKit";
import { TeamAvatarBadge } from "../TeamNavBits";
import { EMPLOYEE_AVATAR_PRESETS, PRESET_PREFIX, employeeAvatarPresetOf } from "../employeeAvatars";

const FACE = 56;
const PREVIEW = 88;
const CELL = 40;
const SERIES = [...new Set(EMPLOYEE_AVATAR_PRESETS.map((preset) => preset.series))];
const rounded = (px: number): number => Math.round(px * 0.22);

/** Nothing is chosen yet: no face is shown that nobody picked. */
function NoFace(props: { px: number }): JSX.Element {
  return (
    <View style={{ width: props.px, height: props.px, borderRadius: rounded(props.px), backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
      <Icon name="image-plus" size={Math.round(props.px * 0.4)} color={paint.tertiary()} />
    </View>
  );
}

export function EmployeeAvatarControl(props: {
  testID: string;
  name: string;
  value: string;
  disabled?: boolean;
  /** A new employee has none until one is chosen; else its name decides. */
  mustChoose?: boolean;
  onChange: (value: string) => void;
}): JSX.Element {
  const open = signal(false);
  const pointed = signal<string | null>(null);
  const series = signal(SERIES[0]!);
  const over = signal(false);
  const cropping = signal<ChosenPicture | null>(null);
  const shown = () => pointed() ?? props.value;
  const preset = () => employeeAvatarPresetOf(shown());
  const nothing = (value: string) => Boolean(props.mustChoose) && !value;
  const label = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

  const choose = (value: string): void => {
    open.set(false);
    props.onChange(value);
  };
  async function upload(): Promise<void> {
    open.set(false);
    const problem = await pickAvatar(cropping);
    if (problem) showToast({ title: problem, tone: "error" });
  }

  return (
    <>
      <AppPopover
        style={{ alignSelf: "flex-start" }}
        open={!props.disabled && open()}
        onOpenChange={({ open: next }) => {
          if (props.disabled) return;
          open.set(next);
          if (!next) return;
          pointed.set(null);
          series.set(employeeAvatarPresetOf(props.value)?.series ?? SERIES[0]!);
        }}
        placement="bottom"
        align="start"
        popupStyle={{ width: 312, padding: 0 }}
        trigger={
          <Button
            testID={props.testID}
            disabled={props.disabled}
            accessibilityLabel={tr("avatar.change")}
            onMouseEnter={() => over.set(true)}
            onMouseLeave={() => over.set(false)}
            style={{ width: FACE, height: FACE, borderRadius: rounded(FACE), overflow: "hidden" }}
          >
            <If when={nothing(props.value)} else={<TeamAvatarBadge size={FACE} kind="employee" name={props.name} avatar={props.value} />}>
              <NoFace px={FACE} />
            </If>
            <If when={over() && !props.disabled && !nothing(props.value)}>
              <View style={{ position: "absolute", top: 0, left: 0, width: FACE, height: FACE, backgroundColor: "#00000073", alignItems: "center", justifyContent: "center" }}>
                <Icon name="camera" size={18} color="#ffffff" />
              </View>
            </If>
          </Button>
        }
      >
        <View testID={`${props.testID}-library`}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], padding: SPACE["3"] }}>
            <If when={nothing(shown())} else={<TeamAvatarBadge size={PREVIEW} kind="employee" name={props.name} avatar={shown()} />}>
              <NoFace px={PREVIEW} />
            </If>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1 }}>
                {preset() ? label(preset()!.name) : tr(nothing(shown()) ? "avatar.unset" : "avatar.current")}
              </Text>
              <If when={preset()}>{(chosen) => <Hint text={tr(`avatar.series.${chosen().series}`)} color={paint.tertiary()} />}</If>
            </View>
          </View>
          <FullDivider />
          <View role="tablist" accessibilityLabel={tr("avatar.library")} style={{ flexDirection: "row", gap: SPACE["1"], paddingHorizontal: SPACE["3"], paddingTop: SPACE["2"] }}>
            <Each of={SERIES} key={(id) => id}>
              {(id) => {
                const on = () => series() === id();
                return (
                  <Button
                    testID={`${props.testID}-series-${id()}`}
                    role="tab"
                    accessibilityState={{ selected: on() }}
                    onPress={() => series.set(id())}
                    hoverStyle={on() ? undefined : { backgroundColor: paint.hover() }}
                    style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md, backgroundColor: on() ? paint.chip() : "transparent" }}
                  >
                    <Text style={{ fontSize: FONT.xs, fontWeight: on() ? WEIGHT.medium : WEIGHT.normal, color: on() ? paint.primary() : paint.secondary() }}>
                      {tr(`avatar.series.${id()}`)}
                    </Text>
                  </Button>
                );
              }}
            </Each>
          </View>
          <View onMouseLeave={() => pointed.set(null)} style={{ flexDirection: "row", flexWrap: "wrap", gap: 2, padding: SPACE["3"] }}>
            <Each of={EMPLOYEE_AVATAR_PRESETS.filter((other) => other.series === series())} key={(other) => other.key}>
              {(other) => {
                const value = () => PRESET_PREFIX + other().key;
                return (
                  <Button
                    testID={`${props.testID}-${other().key}`}
                    accessibilityLabel={label(other().name)}
                    accessibilityState={{ selected: props.value === value() }}
                    onMouseEnter={() => pointed.set(value())}
                    onPress={() => choose(value())}
                    style={{
                      width: CELL + 4,
                      height: CELL + 4,
                      padding: 0,
                      borderRadius: rounded(CELL) + 3,
                      borderWidth: 2,
                      borderColor: props.value === value() ? paint.primary() : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <TeamAvatarBadge size={props.value === value() ? CELL - 4 : CELL} kind="employee" name="" avatar={value()} />
                  </Button>
                );
              }}
            </Each>
          </View>
          <FullDivider />
          <View style={{ padding: 6 }}>
            <Button
              testID={`${props.testID}-upload`}
              onPress={() => void upload()}
              hoverStyle={{ backgroundColor: paint.hover() }}
              style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: 6, borderRadius: RADIUS.md }}
            >
              <Icon name="image-plus" size={15} color={paint.secondary()} />
              <Text style={{ fontSize: FONT["13"], color: paint.primary() }}>{tr("avatar.upload")}</Text>
            </Button>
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
