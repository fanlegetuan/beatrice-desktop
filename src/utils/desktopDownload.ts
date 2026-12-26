/**
 * [INPUT]:  `DesktopFiles` native module from `beatrice-native` and browser Blob/anchor fallback.
 * [OUTPUT]: `saveBytesLocally` saving real binary or text payloads to disk on desktop (OS Downloads)
 *           or triggering a browser file download on web — never silently faking downloads via clipboard.
 *           `saveBytesAs`: the same where the user says, in the system's own dialog; `null` if they gave up.
 * [POS]:    Shared desktop/web download helper (`src/utils/desktopDownload.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { writeFile } from "fs/promises";
import { DesktopFiles } from "beatrice-native";
import { FileDialog } from "nsh/desktop";

export interface DesktopDownloadResult {
  path: string;
  method: "native" | "browser";
}

export type DesktopDownloadBridge = (
  filename: string,
  bytes: Uint8Array,
  contentType?: string,
) => Promise<DesktopDownloadResult> | DesktopDownloadResult;

interface BrowserDownloadDocument {
  createElement: (tag: string) => {
    href: string;
    download: string;
    click: () => void;
  };
}

let downloadBridgeOverride: DesktopDownloadBridge | null = null;

export function setDesktopDownloadBridgeForTesting(bridge: DesktopDownloadBridge | null): void {
  downloadBridgeOverride = bridge;
}

function getBrowserDownloadContext(): {
  doc: BrowserDownloadDocument;
  urlApi: { createObjectURL: (blob: Blob) => string; revokeObjectURL: (url: string) => void };
} | null {
  const g = globalThis as unknown as {
    document?: BrowserDownloadDocument;
    URL?: { createObjectURL?: (blob: Blob) => string; revokeObjectURL?: (url: string) => void };
  };
  if (
    g.document &&
    typeof g.document.createElement === "function" &&
    g.URL &&
    typeof g.URL.createObjectURL === "function" &&
    typeof g.URL.revokeObjectURL === "function"
  ) {
    return {
      doc: g.document,
      urlApi: {
        createObjectURL: g.URL.createObjectURL.bind(g.URL),
        revokeObjectURL: g.URL.revokeObjectURL.bind(g.URL),
      },
    };
  }
  return null;
}

export async function saveBytesLocally(
  filename: string,
  bytes: Uint8Array,
  contentType = "application/octet-stream",
): Promise<DesktopDownloadResult> {
  const cleanName = filename.split(/[\\/]/).pop()?.trim() || "download.bin";
  if (downloadBridgeOverride) {
    return await downloadBridgeOverride(cleanName, bytes, contentType);
  }
  const nativeMod = DesktopFiles as unknown as {
    saveDownloadBytes?: (name: string, data: Uint8Array) => string;
  } | undefined;
  if (nativeMod && typeof nativeMod.saveDownloadBytes === "function") {
    try {
      const savedPath = nativeMod.saveDownloadBytes(cleanName, bytes);
      return { path: savedPath, method: "native" };
    } catch (nativeErr) {
      if (!getBrowserDownloadContext()) {
        throw nativeErr;
      }
    }
  }
  const browserCtx = getBrowserDownloadContext();
  if (browserCtx) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: contentType });
    const url = browserCtx.urlApi.createObjectURL(blob);
    const anchor = browserCtx.doc.createElement("a");
    anchor.href = url;
    anchor.download = cleanName;
    anchor.click();
    setTimeout(() => browserCtx.urlApi.revokeObjectURL(url), 1000);
    return { path: cleanName, method: "browser" };
  }
  throw new Error("Local file download is unavailable in this environment");
}

export async function saveBytesAs(filename: string, bytes: Uint8Array, contentType?: string): Promise<DesktopDownloadResult | null> {
  if (downloadBridgeOverride) return saveBytesLocally(filename, bytes, contentType);
  let path: string | null;
  try {
    path = await FileDialog.saveFile({ fileName: filename });
  } catch {
    // This system has no such dialog.
    return saveBytesLocally(filename, bytes, contentType);
  }
  if (path === null) return null;
  await writeFile(path, bytes);
  return { path, method: "native" };
}
