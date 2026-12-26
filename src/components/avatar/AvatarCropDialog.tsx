/**
 * [INPUT]:  A picture the user chose, of any size.
 * [OUTPUT]: `pickAvatar`: lets the user choose one and opens the dialog; the dialog moves and enlarges it under a frame
 *           with the form of the avatar, and gives back that part, small, as a data URL.
 * [POS]:    `src/components/avatar/`. Upstream: `components/avatar/AvatarCropDialog.tsx`.
 */
import { Image, Picker, Text, View, signal, type JSX, type Signal } from "nsh";
import { Button, Slider } from "nsh/base";
import { Pictures } from "beatrice-native";
import { tr } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { bytesToBase64 } from "../../utils/base64";
import { PillButton } from "../ui/SettingsPrimitives";
import { TeamDialogShell } from "../ui/TeamDialogShell";
import { Icon } from "../Icon";
import { MAX_ZOOM, OUTPUT, VIEW, clampOffset, cropSquare, pngSize, scaleOf, type Offset, type Size } from "./avatarCrop";

/** Enough for three times the frame on a sharp screen. */
const WORKED_ON = 1_440;

export interface ChosenPicture {
  bytes: Uint8Array;
  size: Size;
  uri: string;
}

const dataUrl = (png: Uint8Array): string => `data:image/png;base64,${bytesToBase64(png)}`;

/** Fills `chosen`, or says why not; `null` when the user chose nothing. */
export async function pickAvatar(chosen: Signal<ChosenPicture | null>): Promise<string | null> {
  try {
    const picked = await Picker.pickFiles({ multiple: false });
    const file = Array.isArray(picked) ? picked[0]?.file : null;
    if (!file) return null;
    const bytes = await Pictures.upright(new Uint8Array(await file.arrayBuffer()), WORKED_ON);
    chosen.set({ bytes, size: pngSize(bytes), uri: dataUrl(bytes) });
    return null;
  } catch (err) {
    reportSilentError("avatar.pick", err);
    return tr("avatar.crop.loadFailed");
  }
}

export function AvatarCropDialog(props: { picture: ChosenPicture; onCancel: () => void; onConfirm: (avatar: string) => void }): JSX.Element {
  const zoom = signal(1);
  const offset = signal<Offset>({ x: 0, y: 0 });
  const saving = signal(false);
  const { bytes, size, uri } = props.picture;
  let from: Offset | null = null;

  const setZoom = (value: number) => {
    zoom.set(Math.min(MAX_ZOOM, Math.max(1, Math.round(value * 100) / 100)));
    offset.set(clampOffset(offset(), size, zoom()));
  };
  const width = () => size.width * scaleOf(size, zoom());
  const height = () => size.height * scaleOf(size, zoom());

  async function save(): Promise<void> {
    if (saving()) return;
    saving.set(true);
    try {
      const { x, y, length } = cropSquare(offset(), size, zoom());
      props.onConfirm(dataUrl(await Pictures.square(bytes, x, y, length, OUTPUT)));
    } catch (err) {
      reportSilentError("avatar.crop", err);
      saving.set(false);
    }
  }

  const step = (icon: "minus" | "plus", label: string, by: number): JSX.Element => (
    <Button accessibilityLabel={label} onPress={() => setZoom(zoom() + by)} hoverStyle={{ backgroundColor: themeColor("surface-hover", activeTheme().tokens.surfaceHover) }} style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}>
      <Icon name={icon} size={14} color={themeColor("text-secondary", activeTheme().tokens.textSecondary)} />
    </Button>
  );

  return (
    <TeamDialogShell
      testID="avatar-crop-dialog"
      escapeId="avatar-crop-dialog"
      onClose={props.onCancel}
      onSubmitShortcut={() => void save()}
      cardStyle={() => ({ width: 360, maxWidth: "94%", padding: SPACE["5"], borderRadius: RADIUS.xl, gap: SPACE["4"] })}
    >
      <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, color: themeColor("text-primary", activeTheme().tokens.textPrimary) }}>{tr("avatar.crop.title")}</Text>
      <View style={{ alignItems: "center" }}>
        <View
          testID="avatar-crop-view"
          // The button is asked for with every move: a release outside is never heard of.
          onMouseMove={({ pressedButton, pagePosition }) => {
            if (pressedButton !== "left") {
              from = null;
              return;
            }
            if (from) offset.set(clampOffset({ x: offset().x + pagePosition.x - from.x, y: offset().y + pagePosition.y - from.y }, size, zoom()));
            from = { x: pagePosition.x, y: pagePosition.y };
          }}
          style={{ width: VIEW, height: VIEW, borderRadius: RADIUS.xl, overflow: "hidden", cursor: "grab", backgroundColor: themeColor("surface-chip", activeTheme().tokens.surfaceElevated) }}
        >
          <Image
            src={uri}
            style={{ position: "absolute", width: width(), height: height(), left: (VIEW - width()) / 2 + offset().x, top: (VIEW - height()) / 2 + offset().y }}
          />
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        {step("minus", tr("avatar.crop.zoomOut"), -0.1)}
        <Slider
          testID="avatar-crop-zoom"
          accessibilityLabel={tr("avatar.crop.zoom")}
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom()}
          onChange={({ value }) => setZoom(Array.isArray(value) ? value[0] : value)}
          style={{ flex: 1, minWidth: 120 }}
          trackStyle={{ height: 24, justifyContent: "center" }}
          indicatorStyle={{ height: 6, borderRadius: RADIUS.full, backgroundColor: themeColor("surface-chip", activeTheme().tokens.surfaceElevated) }}
          rangeStyle={{ height: 6, borderRadius: RADIUS.full, backgroundColor: themeColor("accent-cta-bg", activeTheme().tokens.accentBg) }}
          thumbStyle={{ width: 16, height: 16, borderRadius: RADIUS.full, borderWidth: 1, borderColor: themeColor("border-default", activeTheme().tokens.borderDefault), backgroundColor: themeColor("settings-input-bg", activeTheme().tokens.surfaceCard) }}
        />
        {step("plus", tr("avatar.crop.zoomIn"), 0.1)}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
        <PillButton testID="avatar-crop-cancel" size="lg" label={tr("avatar.crop.cancel")} onPress={props.onCancel} />
        <PillButton testID="avatar-crop-save" size="lg" tone="cta" loading={saving()} label={tr("avatar.crop.save")} onPress={() => void save()} />
      </View>
    </TeamDialogShell>
  );
}
