/**
 * [INPUT]:  How large a picture is, how far it was moved and how much it was enlarged under the frame.
 * [OUTPUT]: `clampOffset`: the picture never leaves the frame; `cropSquare`: the part of it the frame shows.
 * [POS]:    `src/components/avatar/`. Upstream: `AvatarCropDialog.tsx`.
 */
export const VIEW = 240;
/** Avatars are shown with up to 56 points: this is sharp on every screen. */
export const OUTPUT = 128;
export const MAX_ZOOM = 3;

export interface Size {
  width: number;
  height: number;
}
export interface Offset {
  x: number;
  y: number;
}

/** Without enlargement the shorter side fills the frame. */
export const scaleOf = (size: Size, zoom: number): number => (VIEW / Math.min(size.width, size.height)) * zoom;

/** `offset` leads from the middle of the picture to the middle of the frame. */
export function clampOffset(offset: Offset, size: Size, zoom: number): Offset {
  const scale = scaleOf(size, zoom);
  const within = (value: number, length: number) => {
    const most = Math.max(0, (length * scale - VIEW) / 2);
    return Math.min(most, Math.max(-most, value));
  };
  return { x: within(offset.x, size.width), y: within(offset.y, size.height) };
}

export function cropSquare(offset: Offset, size: Size, zoom: number): { x: number; y: number; length: number } {
  const scale = scaleOf(size, zoom);
  return {
    x: ((size.width * scale - VIEW) / 2 - offset.x) / scale,
    y: ((size.height * scale - VIEW) / 2 - offset.y) / scale,
    length: VIEW / scale,
  };
}

/** A PNG says its size at a fixed place. */
export function pngSize(bytes: Uint8Array): Size {
  const at = (place: number) => ((bytes[place]! << 24) | (bytes[place + 1]! << 16) | (bytes[place + 2]! << 8) | bytes[place + 3]!) >>> 0;
  return { width: at(16), height: at(20) };
}
