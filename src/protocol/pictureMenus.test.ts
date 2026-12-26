import { expect, test } from "nsh/test";
import { largePictureMenu, pictureMenu, saveShownPicture } from "../components/chat/pictureActions";
import { setDesktopDownloadBridgeForTesting } from "../utils/desktopDownload";

const HERE = "data:image/png;base64,iVBORw0KGgo=";
const WEB = "https://example.com/a.png";
const ids = (actions: readonly { id: string }[]) => actions.map(({ id }) => id).join();

test("a right click on a picture offers what upstream does, in its order", () => {
  expect(ids(pictureMenu(HERE, "a.png"))).toBe("download,copy,reveal");
  // One of the web is in no folder.
  expect(ids(pictureMenu(WEB, "a.png"))).toBe("download,copy");
  const able = { annotate: () => {}, send: () => {} };
  expect(ids(largePictureMenu(HERE, "a.png", [], able))).toBe("annotate,copy,reveal,open,save,send");
  expect(ids(largePictureMenu(WEB, "a.png", [], {}))).toBe("copy,browser,save");
});

test("a picture is saved under the name it has, with the ending of what it is", async () => {
  const saved: string[] = [];
  setDesktopDownloadBridgeForTesting((name, bytes) => {
    saved.push(`${name}:${bytes.byteLength}`);
    return { path: name, method: "native" };
  });
  try {
    expect(await saveShownPicture(HERE, "uploads/1798-image.jpeg")).toBe(true);
    expect(saved.join()).toBe("1798-image.png:8");
  } finally {
    setDesktopDownloadBridgeForTesting(null);
  }
});
