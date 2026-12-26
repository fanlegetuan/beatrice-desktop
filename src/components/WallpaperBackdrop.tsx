import { effect, Image, Video, View } from "nsh";
import { frontWindow } from "../state/frontWindow";
import { hostOf, stateWindow } from "../state/windowState";
import {
  activeTheme,
  activeWallpaper,
  customWallpaperKind,
  customWallpaperSrc,
  ensureWallpaperAssetsLoaded,
  getWallpaperVeilAlphaHex,
  themeColor,
  wallpaperId,
  wallpaperMode,
  withBackdropAlpha,
} from "../theme/themeStore";

/** Full-window Beatrice wallpaper layer supporting off, static .webp, animated .mp4, and custom local image/video modes. */
export function WallpaperBackdrop() {
  const isCustomActive = () => wallpaperId() === "custom" && Boolean(customWallpaperSrc());
  const isCustomVideo = () => isCustomActive() && customWallpaperKind() === "video";
  const isCustomImage = () => isCustomActive() && customWallpaperKind() !== "video";
  const isWindowUnfocused = () => {
    const front = frontWindow();
    const own = hostOf(stateWindow());
    return Boolean(front && own && front !== own);
  };

  effect(() => {
    if (wallpaperMode() !== "off" && !isCustomActive()) {
      void ensureWallpaperAssetsLoaded();
    }
  });

  const veilColor = () =>
    withBackdropAlpha(
      themeColor("surface", activeTheme().tokens.surface),
      wallpaperMode(),
      getWallpaperVeilAlphaHex(),
    );

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        pointerEvents: "none",
        backgroundColor: activeTheme().tokens.surface,
      }}
    >
      <If when={wallpaperMode() !== "off" && isCustomImage()}>
        <Image
          testID="wallpaper-custom-image"
          src={customWallpaperSrc()}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </If>
      <If when={wallpaperMode() !== "off" && isCustomVideo()}>
        <Video
          testID="wallpaper-custom-video"
          src={customWallpaperSrc()}
          muted
          repeat
          paused={isWindowUnfocused()}
          controls={false}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </If>
      <If
        when={
          !isCustomActive() &&
          Boolean(activeWallpaper().staticAsset) &&
          (wallpaperMode() === "static" || (wallpaperMode() === "video" && !activeWallpaper().videoSrc))
        }
      >
        <Image
          testID="wallpaper-static-image"
          src={activeWallpaper().staticAsset!}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </If>
      <If when={!isCustomActive() && wallpaperMode() === "video" && Boolean(activeWallpaper().videoSrc)}>
        <Video
          testID="wallpaper-video-player"
          src={activeWallpaper().videoSrc!}
          muted
          repeat
          paused={isWindowUnfocused()}
          controls={false}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </If>
      <If when={wallpaperMode() !== "off"}>
        <View
          testID="wallpaper-surface-veil"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: veilColor(),
          }}
        />
      </If>
    </View>
  );
}
