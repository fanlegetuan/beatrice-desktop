/**
 * [INPUT]:  The wallpapers of the app and the user's own picture or video.
 * [OUTPUT]: The "wallpaper" settings: which one, still or moving, how visible and how blurred.
 * [POS]:    `src/features/settings/appearance/`. Upstream: `WallpaperSection.tsx`.
 */
import { Image, Picker, Text, View, signal, type ImageAsset, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { beatriceTooltip } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import {
  clearCustomWallpaper,
  saveCustomWallpaper,
  setWallpaper,
  setWallpaperBlurPref,
  setWallpaperModePref,
  setWallpaperVisibilityPref,
} from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import {
  WALLPAPERS,
  activeTheme,
  customWallpaperKind,
  customWallpaperSrc,
  ensureWallpaperAssetsLoaded,
  getEffectiveWallpaperVisibility,
  themeColor,
  wallpaperAssets,
  wallpaperBlur,
  wallpaperId,
  wallpaperMode,
  wallpaperVisibility,
} from "../../../theme/themeStore";
import { bytesToBase64 } from "../../../utils/base64";
import { Card, Hint, PillButton, RangeSlider, Row, RowDivider, Section, paint } from "../SettingsKit";
import { SettingsSegmentedControl } from "../settingsRowStyles";

const MB = 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const TILE_WIDTH = 96;

function Tile(props: {
  testID: string;
  label: string;
  selected: boolean;
  disabled: boolean;
  picture?: ImageAsset | string;
  children?: JSX.Element;
  onPress: () => void;
}): JSX.Element {
  const t = () => activeTheme().tokens;
  return (
    <Button
      testID={props.testID}
      role="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.selected }}
      tooltip={beatriceTooltip(props.label)}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.92 }}
      style={{ flexGrow: 1, flexShrink: 1, flexBasis: TILE_WIDTH, minWidth: TILE_WIDTH, alignItems: "stretch", gap: SPACE["1"] }}
    >
      <View
        style={{
          position: "relative",
          height: 58,
          borderRadius: RADIUS.xl,
          overflow: "hidden",
          backgroundColor: themeColor("settings-input-bg", t().surfaceCard),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <If when={props.picture}>{(src) => <Image src={src()} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}</If>
        {props.children}
        <View
          style={{
            pointerEvents: "none",
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            borderRadius: RADIUS.xl,
            borderWidth: props.selected ? 2 : 1,
            borderColor: props.selected
              ? themeColor("settings-theme-preview-border-active", t().textPrimary)
              : themeColor("settings-theme-preview-border", t().borderDefault),
          }}
        />
      </View>
      <Text
        style={{
          fontSize: FONT.xs,
          lineHeight: 18,
          fontWeight: WEIGHT.medium,
          color: props.selected
            ? themeColor("settings-theme-label-active", t().textPrimary)
            : themeColor("settings-theme-label", t().textSecondary),
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.label}
      </Text>
    </Button>
  );
}

function SliderLine(props: { label: string; hint: string; shown: string; valueTestID: string; children: JSX.Element }): JSX.Element {
  return (
    <View style={{ gap: SPACE["3"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
        <Hint text={props.label} color={paint.label()} />
        {props.children}
        <View style={{ width: 40, flexShrink: 0, alignItems: "flex-end" }}>
          <Hint testID={props.valueTestID} mono text={props.shown} color={paint.label()} />
        </View>
      </View>
      <Hint text={props.hint} />
    </View>
  );
}

export function WallpaperSection(props: { highlighted?: boolean }): JSX.Element {
  void ensureWallpaperAssetsLoaded();
  const busy = signal(false);
  const error = signal("");
  const isOff = () => wallpaperMode() === "off";
  const isCustom = () => !isOff() && wallpaperId() === "custom" && Boolean(customWallpaperSrc());
  const canMove = () =>
    !isOff() && (isCustom() ? customWallpaperKind() === "video" : Boolean(WALLPAPERS.find((item) => item.id === wallpaperId())?.hasVideo));
  const untouched = () => isOff() && wallpaperVisibility() === null && wallpaperBlur() === 0;
  const optionLabel = (id: string) => trVars(`settings.appearance.wallpaper.options.${id}`, { appName: tr("app.title") });
  const visible = () => getEffectiveWallpaperVisibility();

  async function choose(): Promise<void> {
    busy.set(true);
    error.set("");
    try {
      const picked = await Picker.pickFiles({
        multiple: false,
        filters: [{ name: tr("settings.appearance.wallpaper.title"), extensions: [...Object.keys(IMAGE_TYPES), "mp4"] }],
        maxSize: 100 * MB,
      });
      const entry = Array.isArray(picked) ? picked[0] : null;
      if (!entry) return;
      const extension = entry.name.toLowerCase().split(".").pop() ?? "";
      const video = extension === "mp4";
      if ((!video && !IMAGE_TYPES[extension]) || entry.status === "tooLarge" || entry.size > (video ? 100 : 20) * MB || !entry.file) {
        error.set(tr("settings.appearance.wallpaper.customInvalid"));
        return;
      }
      const src =
        video && typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
          ? URL.createObjectURL(entry.file)
          : `data:${video ? "video/mp4" : IMAGE_TYPES[extension]};base64,${bytesToBase64(new Uint8Array(await entry.file.arrayBuffer()))}`;
      const saved = await saveCustomWallpaper(src, entry.name, video ? "video" : "image");
      if (!saved) {
        error.set(tr("settings.appearance.wallpaper.customFailed"));
      }
    } catch (err) {
      reportSilentError("settings.wallpaper", err);
      error.set(tr("settings.appearance.wallpaper.customFailed"));
    } finally {
      busy.set(false);
    }
  }

  async function remove(): Promise<void> {
    error.set("");
    const cleared = await clearCustomWallpaper();
    if (!cleared) {
      error.set(tr("settings.appearance.wallpaper.customRemoveFailed"));
    }
  }

  return (
    <Section
      testID="settings-wallpaper-section"
      title={tr("settings.appearance.wallpaper.title")}
      aside={
        <PillButton
          testID="settings-wallpaper-reset-btn"
          size="sm"
          icon="rotate-ccw"
          label={tr("settings.appearance.wallpaper.reset")}
          disabled={busy() || untouched()}
          onPress={() => {
            setWallpaperModePref("off");
            setWallpaperVisibilityPref(null);
            setWallpaperBlurPref(0);
          }}
        />
      }
    >
      <Card highlighted={props.highlighted}>
        <View style={{ padding: SPACE["4"], gap: SPACE["4"] }}>
          <View
            testID="settings-wallpaper-grid"
            role="radiogroup"
            accessibilityLabel={tr("settings.appearance.wallpaper.aria")}
            style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}
          >
            <Tile
              testID="wallpaper-mode-off"
              label={optionLabel("none")}
              selected={isOff()}
              disabled={busy()}
              onPress={() => setWallpaperModePref("off")}
            >
              <Hint text={tr("settings.appearance.wallpaper.nonePreview")} color={paint.label()} />
            </Tile>
            <Each of={WALLPAPERS} key={(item) => item.id}>
              {(item) => (
                <Tile
                  testID={`wallpaper-pick-${item().id}`}
                  label={optionLabel(item().upstreamId)}
                  picture={wallpaperAssets()?.[item().id]?.thumbnailAsset}
                  selected={!isOff() && wallpaperId() === item().id}
                  disabled={busy()}
                  onPress={() => setWallpaper(item().id, isOff() ? "static" : undefined)}
                />
              )}
            </Each>
            <Tile
              testID="wallpaper-pick-custom"
              label={optionLabel("custom")}
              picture={customWallpaperKind() === "image" ? customWallpaperSrc() || undefined : undefined}
              selected={isCustom()}
              disabled={busy()}
              onPress={() => {
                if (!customWallpaperSrc()) void choose();
                else setWallpaper("custom", customWallpaperKind() === "video" ? "video" : "static");
              }}
            >
              <If when={!customWallpaperSrc() || customWallpaperKind() === "video"}>
                <Icon name={customWallpaperSrc() ? "file-video" : "image-plus"} size={22} color={paint.label()} />
              </If>
            </Tile>
            {/* Keep the tiles of the last row as wide as the others. */}
            <Each of={[0, 1, 2, 3, 4, 5, 6, 7]} key={(n) => String(n)}>
              {() => <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: TILE_WIDTH, minWidth: TILE_WIDTH, height: 0 }} />}
            </Each>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["3"] }}>
            <PillButton
              testID="wallpaper-choose-custom-btn"
              icon="image-plus"
              label={tr(`settings.appearance.wallpaper.${busy() ? "customBusy" : customWallpaperSrc() ? "customReplace" : "customChoose"}`)}
              disabled={busy()}
              onPress={() => void choose()}
            />
            <If when={Boolean(customWallpaperSrc())}>
              <PillButton
                testID="wallpaper-clear-custom-btn"
                label={tr("settings.appearance.wallpaper.customRemove")}
                disabled={busy()}
                onPress={() => void remove()}
              />
            </If>
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <Hint text={tr("settings.appearance.wallpaper.customHint")} />
            </View>
          </View>
          <If when={error()}>{(text) => <Hint testID="settings-wallpaper-error" text={text()} color={paint.error()} />}</If>
        </View>

        <RowDivider />

        <If when={canMove()}>
          <Row label={tr("settings.appearance.wallpaper.motionLabel")} hint={tr("settings.appearance.wallpaper.motionHint")}>
            <SettingsSegmentedControl
              ariaLabel={tr("settings.appearance.wallpaper.motionLabel")}
              value={wallpaperMode() === "video" ? "video" : "static"}
              onValueChange={(mode) => setWallpaperModePref(mode)}
              options={[
                { value: "static", label: tr("settings.appearance.wallpaper.motionStatic"), testID: "wallpaper-mode-static" },
                { value: "video", label: tr("settings.appearance.wallpaper.motionDynamic"), testID: "wallpaper-mode-video" },
              ]}
            />
          </Row>
        </If>
        <View style={{ padding: SPACE["4"], paddingTop: canMove() ? 0 : SPACE["4"], gap: SPACE["3"] }}>
          <SliderLine
            label={tr("settings.appearance.wallpaper.visibilityLabel")}
            hint={tr("settings.appearance.wallpaper.visibilityHint")}
            valueTestID="settings-wallpaper-visibility-value"
            shown={`${Math.round(visible() * 100)}%`}
          >
            <RangeSlider
              testID="settings-wallpaper-visibility-slider"
              label={tr("settings.appearance.wallpaper.visibilityLabel")}
              min={0}
              max={1}
              step={0.01}
              value={visible()}
              onChange={(v) => setWallpaperVisibilityPref(v, { debounce: true })}
            />
          </SliderLine>
          <SliderLine
            label={tr("settings.appearance.wallpaper.blurLabel")}
            hint={tr("settings.appearance.wallpaper.blurHint")}
            valueTestID="settings-wallpaper-blur-value"
            shown={String(wallpaperBlur())}
          >
            <RangeSlider
              testID="settings-wallpaper-blur-slider"
              label={tr("settings.appearance.wallpaper.blurLabel")}
              min={0}
              max={20}
              step={1}
              disabled={isOff()}
              value={wallpaperBlur()}
              onChange={(px) => setWallpaperBlurPref(px, { debounce: true })}
            />
          </SliderLine>
        </View>
      </Card>
    </Section>
  );
}
