/**
 * [INPUT]:  Team Skill files, origins, version snapshots, and locale formatting inputs.
 * [OUTPUT]: Pure helpers for hierarchical skill file tree building, path validation, relative Markdown link
 *           resolution, origin metadata/safe-URL checking, version snapshot diffing, and date formatting.
 * [POS]:    Pure Team Skills domain helper module (`src/features/team/skillTreeModel.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import type { IconName } from "../../components/Icon";
import { currentLocale, isChinese, tr, trVars } from "../../i18n";
import type { TeamSkillFile, TeamSkillOrigin } from "../../transport/types";
import { messageOf } from "../../utils/errors";

export const SKILL_MAIN_FILE = "SKILL.md";

export interface SkillTreeFolderNode {
  kind: "folder";
  name: string;
  path: string;
  children: SkillTreeNode[];
}

export interface SkillTreeFileNode {
  kind: "file";
  name: string;
  path: string;
  file: TeamSkillFile;
}

export type SkillTreeNode = SkillTreeFolderNode | SkillTreeFileNode;

/** Build sorted folder-first hierarchical tree from flat relative supporting file paths. */
export function buildSkillFileTree(files: ReadonlyArray<TeamSkillFile>): SkillTreeNode[] {
  interface MutableDir {
    name: string;
    path: string;
    dirs: Map<string, MutableDir>;
    files: SkillTreeFileNode[];
  }
  const root: MutableDir = { name: "", path: "", dirs: new Map(), files: [] };
  for (const file of files) {
    const clean = file.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!clean || clean.toLowerCase() === SKILL_MAIN_FILE.toLowerCase()) continue;
    const parts = clean.split("/").filter(Boolean);
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      const folderPath = cur.path ? `${cur.path}/${seg}` : seg;
      let next = cur.dirs.get(seg);
      if (!next) {
        next = { name: seg, path: folderPath, dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    cur.files.push({
      kind: "file",
      name: parts[parts.length - 1],
      path: clean,
      file: { ...file, path: clean },
    });
  }
  const finalize = (dir: MutableDir): SkillTreeNode[] => {
    const folders: SkillTreeFolderNode[] = [...dir.dirs.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => ({ kind: "folder", name: d.name, path: d.path, children: finalize(d) }));
    const leafFiles = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));
    return [...folders, ...leafFiles];
  };
  return finalize(root);
}

/** Collect all folder paths from a tree (used for default-expanded initial state). */
export function collectSkillFolderPaths(nodes: ReadonlyArray<SkillTreeNode>): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.kind === "folder") {
      out.push(n.path);
      out.push(...collectSkillFolderPaths(n.children));
    }
  }
  return out;
}

export type SkillPathValidationError = "empty" | "invalid" | "reserved" | "exists";

/** Normalize and validate a supporting file path matching server `awb_cp/team/skills.py:clean_path`. */
export function validateSkillFilePath(
  raw: string,
  existingPaths: ReadonlyArray<string>,
  ignorePath?: string,
): { ok: true; path: string } | { ok: false; error: SkillPathValidationError } {
  const normalized = raw.replace(/\\/g, "/").trim();
  if (!normalized) return { ok: false, error: "empty" };
  if (
    normalized.startsWith("/") ||
    normalized.endsWith("/") ||
    normalized.includes("\0") ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.split("/").some((seg) => !seg || seg === "." || seg === "..")
  ) {
    return { ok: false, error: "invalid" };
  }
  if (normalized.toLowerCase() === SKILL_MAIN_FILE.toLowerCase()) {
    return { ok: false, error: "reserved" };
  }
  const lower = normalized.toLowerCase();
  const ignoreLower = ignorePath?.toLowerCase();
  if (existingPaths.some((p) => p.toLowerCase() === lower && p.toLowerCase() !== ignoreLower)) {
    return { ok: false, error: "exists" };
  }
  return { ok: true, path: normalized };
}

export function isMarkdownSkillFile(path: string): boolean {
  return /\.mdx?$/i.test(path.trim());
}

/**
 * Upstream `skills/skills.ts:skillLinkTarget`: resolve relative links inside Skill Markdown
 * (`[tests.md](tests.md)`, `./refs/a.md#section`, `../SKILL.md`) into an in-skill file path.
 */
export function resolveSkillRelativeLink(
  href: string,
  fromPath: string,
  availablePaths: ReadonlyArray<string>,
): string | null {
  if (!href || /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(href)) return null;
  let rel = href.split(/[?#]/)[0];
  try {
    rel = decodeURIComponent(rel);
  } catch {
    // Malformed percent-encoding in markdown relative link; ignore link target.
    return null;
  }
  const parts = fromPath.replace(/\\/g, "/").split("/").slice(0, -1);
  for (const seg of rel.split("/")) {
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else if (seg && seg !== ".") {
      parts.push(seg);
    }
  }
  const resolved = parts.join("/");
  return availablePaths.includes(resolved) ? resolved : null;
}

const ORIGIN_HOSTS: Partial<Record<NonNullable<TeamSkillOrigin["type"]>, readonly string[]>> = {
  github: ["github.com", "www.github.com"],
  skills_sh: ["skills.sh", "www.skills.sh"],
  clawhub: ["clawhub.ai", "www.clawhub.ai"],
};

/** Safe external source URL matching upstream `originSourceUrl` host allowlist. */
export function skillOriginExternalUrl(origin: TeamSkillOrigin | null | undefined): string | null {
  if (!origin || !origin.source_url) return null;
  const hosts = ORIGIN_HOSTS[origin.type];
  if (!hosts) return null;
  try {
    const parsed = new URL(origin.source_url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      hosts.includes(parsed.hostname.toLowerCase())
      ? origin.source_url
      : null;
  } catch {
    // Malformed skill origin URL; do not render clickable external link.
    return null;
  }
}

export function skillOriginIconName(origin: TeamSkillOrigin | null | undefined): IconName {
  switch (origin?.type) {
    case "runtime_local":
      return "hard-drive";
    case "solo":
      return "circle-user";
    case "github":
    case "skills_sh":
    case "clawhub":
      return "download";
    default:
      return "pencil";
  }
}

export function formatSkillOriginLabel(origin: TeamSkillOrigin | null | undefined): string {
  const type = origin?.type ?? "manual";
  if (type === "manual") {
    return trVars("team.org.skills.origin.manual", { appTitle: tr("app.title") });
  }
  return tr(`team.org.skills.origin.${type}`, type);
}

export interface SkillDiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

/** The lines two texts share, those only the first has and those only the second has. Past a size the middle is not compared. */
export function computeSkillLineDiff(oldText: string, newText: string): SkillDiffLine[] {
  const normA = oldText.replace(/\r\n/g, "\n");
  const normB = newText.replace(/\r\n/g, "\n");
  if (normA === normB) return [];
  const linesOf = (text: string) => (text === "" ? [] : text.split("\n"));
  const oldLines = linesOf(normA);
  const newLines = linesOf(normB);
  // Most changes are small: what is the same at both ends needs no comparing.
  let head = 0;
  while (head < oldLines.length && head < newLines.length && oldLines[head] === newLines[head]) head++;
  let tail = 0;
  while (tail < Math.min(oldLines.length, newLines.length) - head && oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]) tail++;
  const same = (lines: string[]) => lines.map((text) => ({ kind: "same" as const, text }));
  const a = oldLines.slice(head, oldLines.length - tail);
  const b = newLines.slice(head, newLines.length - tail);
  return [...same(oldLines.slice(0, head)), ...compareLines(a, b), ...same(oldLines.slice(oldLines.length - tail))];
}

function compareLines(a: readonly string[], b: readonly string[]): SkillDiffLine[] {
  if (a.length * b.length > 160_000) {
    return [
      ...a.map((text) => ({ kind: "del" as const, text })),
      ...b.map((text) => ({ kind: "add" as const, text })),
    ];
  }
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: SkillDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i++;
    } else {
      out.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < n) out.push({ kind: "del", text: a[i++] });
  while (j < m) out.push({ kind: "add", text: b[j++] });
  return out;
}

export interface SkillSnapshotLike {
  name: string;
  description: string;
  content: string;
  files: ReadonlyArray<{ path: string; content: string }>;
}

export interface SkillSnapshotChanges {
  meta: Array<{ field: "name" | "description"; before: string; after: string }>;
  files: Array<{ path: string; kind: "added" | "removed" | "changed"; before: string; after: string }>;
}

/** Upstream `skills/skills.ts:snapshotChanges`: compare two skill snapshots (meta + SKILL.md + supporting files). */
export function computeSkillSnapshotChanges(
  from: SkillSnapshotLike,
  to: SkillSnapshotLike,
): SkillSnapshotChanges {
  const meta: SkillSnapshotChanges["meta"] = [];
  if (from.name !== to.name) meta.push({ field: "name", before: from.name, after: to.name });
  if (from.description !== to.description) {
    meta.push({ field: "description", before: from.description, after: to.description });
  }
  const mapOf = (s: SkillSnapshotLike) =>
    new Map<string, string>([
      [SKILL_MAIN_FILE, s.content],
      ...s.files.map((f) => [f.path, f.content] as const),
    ]);
  const a = mapOf(from);
  const b = mapOf(to);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort(
    (x, y) => Number(y === SKILL_MAIN_FILE) - Number(x === SKILL_MAIN_FILE) || x.localeCompare(y),
  );
  const files: SkillSnapshotChanges["files"] = [];
  for (const path of paths) {
    const before = a.get(path);
    const after = b.get(path);
    if (before === after) continue;
    const kind = before === undefined ? "added" : after === undefined ? "removed" : "changed";
    files.push({ path, kind, before: before ?? "", after: after ?? "" });
  }
  return { meta, files };
}

export function formatSkillDateSlash(iso: string | undefined): string {
  if (!iso) return "—";
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso.slice(0, 10);
  const d = new Date(parsed);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function formatSkillUpdatedShort(iso: string | undefined): string {
  if (!iso) return "";
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso.trim())) return iso.trim();
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso.slice(0, 10);
  const d = new Date(parsed);
  const isZh = isChinese();
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  if (isZh) return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mi}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mi}`;
}

export function formatSkillTableDate(iso: string | undefined): string {
  if (!iso) return "—";
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString(currentLocale());
}

/** Extract `current_version` from a `skill_version_conflict` error if present. */
export function parseSkillVersionConflict(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const anyErr = err as { code?: unknown; data?: { current_version?: unknown }; message?: unknown };
  if (anyErr.code === "skill_version_conflict" && typeof anyErr.data?.current_version === "number") {
    return anyErr.data.current_version;
  }
  const msg = messageOf(err);
  if (msg.includes("skill_version_conflict")) {
    const m = msg.match(/current_version["']?\s*[:=]\s*(\d+)/);
    return m ? Number(m[1]) : 0;
  }
  return null;
}

const KNOWN_SKILL_ERRORS: Record<string, { zh: string; en: string }> = {
  team_skill_name_taken: { zh: "已有同名 Skill", en: "A skill with this name already exists" },
  team_skill_manage_forbidden: { zh: "没有权限修改此 Skill", en: "No permission to manage this skill" },
  team_skill_overwrite_forbidden: { zh: "没有权限覆盖同名 Skill", en: "No permission to overwrite the existing skill" },
  team_skill_archive_invalid: { zh: "压缩包格式无效或缺少 SKILL.md", en: "Invalid archive or missing SKILL.md" },
  team_skill_too_large: { zh: "Skill 文件超出大小限制", en: "Skill files exceed size limit" },
  skill_version_conflict: { zh: "Skill 已被更新，请重新加载后再保存", en: "Skill was updated elsewhere; reload before saving" },
};

/** Localize known Control Plane skill error codes, falling back to `messageOf(err)`. */
export function skillErrorText(err: unknown, isZh: boolean): string {
  const code =
    err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code
      : "";
  const hit = KNOWN_SKILL_ERRORS[code];
  if (hit) return isZh ? hit.zh : hit.en;
  const msg = messageOf(err);
  for (const [k, pair] of Object.entries(KNOWN_SKILL_ERRORS)) {
    if (msg.includes(k)) return isZh ? pair.zh : pair.en;
  }
  return msg;
}

/** Extract `name` and `description` from a `SKILL.md` YAML frontmatter block if present. */
export function parseSkillFrontmatter(md: string): { name?: string; description?: string } {
  const match = md.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return {};
  const out: { name?: string; description?: string } = {};
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^(name|description)\s*:\s*(.*)$/);
    if (!m) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val) out[m[1] as "name" | "description"] = val;
  }
  return out;
}

/** Extract existing skill conflict metadata from a `team_skill_name_taken` API error. */
export function extractSkillConflict(
  err: unknown,
): { id: string; name: string; can_overwrite: boolean } | null {
  if (!err || typeof err !== "object") return null;
  const anyErr = err as {
    code?: unknown;
    data?: { existing_skill?: { id?: unknown; name?: unknown; can_overwrite?: unknown } };
  };
  if (anyErr.code !== "team_skill_name_taken") return null;
  const ex = anyErr.data?.existing_skill;
  if (!ex || typeof ex.id !== "string" || !ex.id) return null;
  return {
    id: ex.id,
    name: typeof ex.name === "string" ? ex.name : ex.id,
    can_overwrite: ex.can_overwrite === true,
  };
}
