/**
 * [INPUT]:  Files of the project on the server that a page is to be given, and the PDF of a page.
 * [OUTPUT]: `fetchForPage` puts such files on this computer, where the browser can read them; `pdfName` names a page's PDF.
 * [POS]:    `src/agent/browser/`. Upstream: `rsb-webview-upload-policy.ts`: only files of the project, never those that hold
 *           keys. A page cannot be sent a file of this computer: an agent has to bring it into the project first, which is asked about.
 */
import { platform } from "nsh";
import { HostTools } from "beatrice-native";
import { uuid } from "../../utils/uuid";
import { serverPathOf, type ServerFiles } from "../desktop/hostTools";
import { AGENT_BROWSER_PROFILE } from "./agentBrowser";
import { PageProblem } from "./browserTab";
import { localFileName } from "../../utils/text";
import { isSensitiveCredentialPath } from "../upstream/sensitivePaths";

export interface ProjectFiles {
  /** The project's directory on the server; `null` where the project is on another machine. */
  cwd: string | null;
  files: ServerFiles;
}

const MAX_FILES = 20;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const SECRET_NAMES = new Set([".env", ".npmrc", ".netrc", ".pypirc", ".pgpass", ".git-credentials", "id_dsa", "id_ecdsa", "id_ed25519", "id_rsa"]);

/** The path without `.` and `..`. */
function plain(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** Where a file of the project is on the server, or why it stays there. */
export function projectPath(path: string, project: ProjectFiles | undefined): string {
  if (!project?.cwd) throw new PageProblem("files need a project on the server; this conversation has none");
  const [root, full] = [plain(project.cwd), plain(serverPathOf(path, project.cwd))];
  if (!full.startsWith(`${root}/`)) throw new PageProblem(`only files inside the project can be used: ${path}`);
  return full;
}

export function isSecretFile(path: string): boolean {
  if (isSensitiveCredentialPath(path)) return true;
  const parts = path.toLowerCase().split(/[\\/]+/);
  const name = parts.at(-1) ?? "";
  return (
    SECRET_NAMES.has(name) ||
    name.startsWith(".env.") ||
    name.endsWith(".key") ||
    name.endsWith(".pem") ||
    name.endsWith(".p12") ||
    name.endsWith(".pfx") ||
    parts.some((part) => part === ".git" || part === ".ssh")
  );
}

/** A name Windows accepts too. */

export async function fetchForPage(paths: readonly string[], project: ProjectFiles | undefined): Promise<Array<{ path: string; local: string; bytes: number }>> {
  if (paths.length === 0) throw new PageProblem("upload needs paths");
  if (paths.length > MAX_FILES) throw new PageProblem(`at most ${MAX_FILES} files at once`);
  // Refused as a whole, before anything is fetched.
  const wanted = paths.map((path) => projectPath(path, project));
  const secret = wanted.find(isSecretFile);
  if (secret) throw new PageProblem(`this file may hold keys and is not given to pages: ${secret}`);
  // With the profile, so that clearing the browser's data takes them along. The page reads them only when it sends them.
  const folder = HostTools.expandPath(AGENT_BROWSER_PROFILE);
  if (!folder) throw new Error("there is no place for the files on this computer");
  const separator = platform.os === "windows" ? "\\" : "/";
  let total = 0;
  const fetched: Array<{ path: string; local: string; bytes: number }> = [];
  for (const path of wanted) {
    const bytes = await project!.files.get(path, MAX_FILE_BYTES);
    total += bytes.byteLength;
    if (total > MAX_TOTAL_BYTES) throw new PageProblem("the files are too large together (500 MB)");
    const local = [folder, "Beatrice Uploads", uuid(), localFileName(path.split("/").at(-1)!)].join(separator);
    await HostTools.writeBytes("agent-browser", local, bytes);
    fetched.push({ path, local, bytes: bytes.byteLength });
  }
  return fetched;
}

export const pdfName = (title: string): string => `${localFileName(title.trim() || "page").replace(/\.pdf$/i, "").slice(0, 80)}.pdf`;
