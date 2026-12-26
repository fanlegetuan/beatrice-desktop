/**
 * [INPUT]:  How the files of a folder are read (`folderPicker.ts`, `machineSkills.ts`) and what stays behind.
 * [OUTPUT]: `zipFolder`: the folder as an archive, its files at the root of it, and the folders that were left out.
 * [POS]:    `src/utils/`, a leaf. Upstream: `main/awb/folderZip.ts`, `main/skillhub/zipDirectory.ts`.
 */
import { tr } from "../i18n";
import { namesTooLarge, type FolderFile, type FolderRules } from "./folderPicker";
import { buildStoreZip } from "./zipStore";

export type ReadFolder = (limit: number, rules: FolderRules) => Promise<readonly FolderFile[]>;

const NO_FILES = new Set([".DS_Store", "Thumbs.db"]);
/** The server takes fewer and says how many: this only keeps a wrong folder from being read to its end. */
const MOST_FILES = 2000;

export async function zipFolder(read: ReadFolder, leaveOut: ReadonlySet<string>, built?: ReadonlySet<string>): Promise<{ bytes: Uint8Array; skipped: string[] }> {
  const rules: FolderRules = { leaveOut, built, skipped: [] };
  const files = (await read(MOST_FILES, rules)).filter((file) => !NO_FILES.has(file.name));
  // Without one of its files it would be broken.
  const large = namesTooLarge(files);
  if (large) throw new Error(`${tr("addPkg.tooLarge")} ${large}`);
  const entries: Array<{ path: string; bytes: Uint8Array }> = [];
  for (const { relativePath, file } of files) {
    if (file) entries.push({ path: relativePath.split("/").slice(1).join("/"), bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  return { bytes: buildStoreZip(entries), skipped: rules.skipped };
}
