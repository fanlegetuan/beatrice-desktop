/**
 * On-demand wallpaper media bundle (49 static assets / ~29.7 MB).
 * Split out of `themeStore.ts` via dynamic `import("./wallpaperAssets")` so cold startup
 * and all 340+ `themeColor()` consumers pay zero bytes when `wallpaperMode() === "off"`.
 */
import type { ImageAsset } from "nsh";

import dreamWebp from "../../assets/wallpapers/beatrice-dream.webp";
import studioWebp from "../../assets/wallpapers/beatrice-studio.webp";
import windowWebp from "../../assets/wallpapers/beatrice-window.webp";
import dreamThumb from "../../assets/wallpapers/thumbnails/beatrice-dream.webp";
import studioThumb from "../../assets/wallpapers/thumbnails/beatrice-studio.webp";
import windowThumb from "../../assets/wallpapers/thumbnails/beatrice-window.webp";
import dreamMp4 from "../../assets/wallpapers/beatrice-dream.mp4";
import studioMp4 from "../../assets/wallpapers/beatrice-studio.mp4";
import windowMp4 from "../../assets/wallpapers/beatrice-window.mp4";

import wheatfieldWatchWebp from "../../assets/wallpapers/wheatfield-watch.webp";
import teacupCatWebp from "../../assets/wallpapers/teacup-cat.webp";
import moonSolitudeWebp from "../../assets/wallpapers/moon-solitude.webp";
import nightLaunchWebp from "../../assets/wallpapers/night-launch.webp";
import stardustVortexWebp from "../../assets/wallpapers/stardust-vortex.webp";
import silentOrbitsWebp from "../../assets/wallpapers/silent-orbits.webp";
import duneDawnWebp from "../../assets/wallpapers/dune-dawn.webp";
import planetDawnWebp from "../../assets/wallpapers/planet-dawn.webp";
import neonValleyWebp from "../../assets/wallpapers/neon-valley.webp";
import silentCircuitWebp from "../../assets/wallpapers/silent-circuit.webp";
import indigoFoldsWebp from "../../assets/wallpapers/indigo-folds.webp";
import cloudRoamingWebp from "../../assets/wallpapers/cloud-roaming.webp";
import duneSphereWebp from "../../assets/wallpapers/dune-sphere.webp";
import oceanCloudsWebp from "../../assets/wallpapers/ocean-clouds.webp";
import blushLeavesWebp from "../../assets/wallpapers/blush-leaves.webp";
import whiteWildernessWebp from "../../assets/wallpapers/white-wilderness.webp";
import roseQuartzWebp from "../../assets/wallpapers/rose-quartz.webp";
import silverVeinsWebp from "../../assets/wallpapers/silver-veins.webp";
import dawnArcWebp from "../../assets/wallpapers/dawn-arc.webp";
import tidalLinesWebp from "../../assets/wallpapers/tidal-lines.webp";

import wheatfieldWatchThumb from "../../assets/wallpapers/thumbnails/wheatfield-watch.webp";
import teacupCatThumb from "../../assets/wallpapers/thumbnails/teacup-cat.webp";
import moonSolitudeThumb from "../../assets/wallpapers/thumbnails/moon-solitude.webp";
import nightLaunchThumb from "../../assets/wallpapers/thumbnails/night-launch.webp";
import stardustVortexThumb from "../../assets/wallpapers/thumbnails/stardust-vortex.webp";
import silentOrbitsThumb from "../../assets/wallpapers/thumbnails/silent-orbits.webp";
import duneDawnThumb from "../../assets/wallpapers/thumbnails/dune-dawn.webp";
import planetDawnThumb from "../../assets/wallpapers/thumbnails/planet-dawn.webp";
import neonValleyThumb from "../../assets/wallpapers/thumbnails/neon-valley.webp";
import silentCircuitThumb from "../../assets/wallpapers/thumbnails/silent-circuit.webp";
import indigoFoldsThumb from "../../assets/wallpapers/thumbnails/indigo-folds.webp";
import cloudRoamingThumb from "../../assets/wallpapers/thumbnails/cloud-roaming.webp";
import duneSphereThumb from "../../assets/wallpapers/thumbnails/dune-sphere.webp";
import oceanCloudsThumb from "../../assets/wallpapers/thumbnails/ocean-clouds.webp";
import blushLeavesThumb from "../../assets/wallpapers/thumbnails/blush-leaves.webp";
import whiteWildernessThumb from "../../assets/wallpapers/thumbnails/white-wilderness.webp";
import roseQuartzThumb from "../../assets/wallpapers/thumbnails/rose-quartz.webp";
import silverVeinsThumb from "../../assets/wallpapers/thumbnails/silver-veins.webp";
import dawnArcThumb from "../../assets/wallpapers/thumbnails/dawn-arc.webp";
import tidalLinesThumb from "../../assets/wallpapers/thumbnails/tidal-lines.webp";

export interface WallpaperAssetEntry {
  thumbnailAsset: ImageAsset;
  staticAsset: ImageAsset;
  videoSrc?: string;
}

export type WallpaperAssetMap = Record<string, WallpaperAssetEntry>;

export const WALLPAPER_ASSETS: WallpaperAssetMap = {
  window: { thumbnailAsset: windowThumb, staticAsset: windowWebp, videoSrc: windowMp4 },
  studio: { thumbnailAsset: studioThumb, staticAsset: studioWebp, videoSrc: studioMp4 },
  dream: { thumbnailAsset: dreamThumb, staticAsset: dreamWebp, videoSrc: dreamMp4 },
  "wheatfield-watch": { thumbnailAsset: wheatfieldWatchThumb, staticAsset: wheatfieldWatchWebp },
  "teacup-cat": { thumbnailAsset: teacupCatThumb, staticAsset: teacupCatWebp },
  "moon-solitude": { thumbnailAsset: moonSolitudeThumb, staticAsset: moonSolitudeWebp },
  "night-launch": { thumbnailAsset: nightLaunchThumb, staticAsset: nightLaunchWebp },
  "stardust-vortex": { thumbnailAsset: stardustVortexThumb, staticAsset: stardustVortexWebp },
  "silent-orbits": { thumbnailAsset: silentOrbitsThumb, staticAsset: silentOrbitsWebp },
  "dune-dawn": { thumbnailAsset: duneDawnThumb, staticAsset: duneDawnWebp },
  "planet-dawn": { thumbnailAsset: planetDawnThumb, staticAsset: planetDawnWebp },
  "neon-valley": { thumbnailAsset: neonValleyThumb, staticAsset: neonValleyWebp },
  "silent-circuit": { thumbnailAsset: silentCircuitThumb, staticAsset: silentCircuitWebp },
  "indigo-folds": { thumbnailAsset: indigoFoldsThumb, staticAsset: indigoFoldsWebp },
  "cloud-roaming": { thumbnailAsset: cloudRoamingThumb, staticAsset: cloudRoamingWebp },
  "dune-sphere": { thumbnailAsset: duneSphereThumb, staticAsset: duneSphereWebp },
  "ocean-clouds": { thumbnailAsset: oceanCloudsThumb, staticAsset: oceanCloudsWebp },
  "blush-leaves": { thumbnailAsset: blushLeavesThumb, staticAsset: blushLeavesWebp },
  "white-wilderness": { thumbnailAsset: whiteWildernessThumb, staticAsset: whiteWildernessWebp },
  "rose-quartz": { thumbnailAsset: roseQuartzThumb, staticAsset: roseQuartzWebp },
  "silver-veins": { thumbnailAsset: silverVeinsThumb, staticAsset: silverVeinsWebp },
  "dawn-arc": { thumbnailAsset: dawnArcThumb, staticAsset: dawnArcWebp },
  "tidal-lines": { thumbnailAsset: tidalLinesThumb, staticAsset: tidalLinesWebp },
};
