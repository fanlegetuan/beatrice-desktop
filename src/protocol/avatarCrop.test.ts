import { expect, test } from "nsh/test";
import { VIEW, clampOffset, cropSquare, pngSize, scaleOf } from "../components/avatar/avatarCrop";

test("the picture always fills the frame, and the frame shows what is kept", () => {
  const wide = { width: 800, height: 400 };
  expect(scaleOf(wide, 1)).toBe(VIEW / 400);
  expect(clampOffset({ x: 999, y: 50 }, wide, 1)).toEqual({ x: VIEW / 2, y: 0 });
  expect(cropSquare({ x: 0, y: 0 }, wide, 1)).toEqual({ x: 200, y: 0, length: 400 });
  // Moved to the right, the left part of the picture is under the frame.
  expect(cropSquare({ x: VIEW / 2, y: 0 }, wide, 1)).toEqual({ x: 0, y: 0, length: 400 });
  expect(cropSquare({ x: 0, y: 0 }, wide, 2)).toEqual({ x: 300, y: 100, length: 200 });
  expect(pngSize(new Uint8Array([...Array<number>(16).fill(0), 0, 0, 1, 44, 0, 0, 0, 100]))).toEqual({ width: 300, height: 100 });
});
