/**
 * INPUT:  Plain text string to copy to the OS clipboard via `nsh`'s `Clipboard.writeText`.
 * OUTPUT: Normalized `{ ok: true } | { ok: false; error?: unknown }` result handling BOTH
 *         Promise rejections and `ClipboardWrite === "failed"`, plus a test-only override hook.
 * POS:    Shared clipboard helper (`src/utils/clipboard.ts`) used by invite-link copy controls.
 */
import { Clipboard, type ClipboardWrite } from "nsh";

export type ClipboardTextWriter = (text: string) => Promise<ClipboardWrite>;

let customWriterForTesting: ClipboardTextWriter | null = null;

/** Test-only hook allowing headless suites to observe call counts, content, and failure branches. */
export function setClipboardWriterForTesting(writer: ClipboardTextWriter | null): void {
  customWriterForTesting = writer;
}

/**
 * Writes text to the clipboard and resolves to `{ ok: true }` only when the write succeeds
 * (`"written"` or `"requested"`). Returns `{ ok: false }` if the platform returns `"failed"`
 * or rejects the promise.
 */
export async function copyTextToClipboard(
  text: string,
): Promise<{ ok: true; status: Exclude<ClipboardWrite, "failed"> } | { ok: false; error?: unknown }> {
  const writer: ClipboardTextWriter = customWriterForTesting ?? ((t) => Clipboard.writeText(t));
  try {
    const status = await writer(text);
    if (status === "failed") {
      return { ok: false, error: new Error("Clipboard write failed") };
    }
    return { ok: true, status };
  } catch (error) {
    return { ok: false, error };
  }
}
