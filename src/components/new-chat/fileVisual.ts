/**
 * [INPUT]:  A file's name and MIME type.
 * [OUTPUT]: What kind of file it looks like, and the letters on its picture.
 * [POS]:    `src/components/new-chat/`, for `AttachmentTile.tsx`. Upstream: `maker-shared/src/filePresentation.ts`.
 */
export type FileVisualKind = "code" | "text" | "pdf" | "document" | "sheet" | "slide" | "image" | "audio" | "video" | "archive" | "database" | "file";

const EXTENSIONS: Record<FileVisualKind, string> = {
  code:
    "ts tsx js jsx mjs cjs py rb go rs java kt kts swift c h cpp cc cxx hpp cs php dart lua scala sc groovy gradle pl pm r hs proto sh bash zsh ps1 " +
    "yaml yml toml ini json jsonc xml html htm xhtml vue svelte css scss sass less sql graphql gql diff patch csproj sln shader unityproj asmdef dockerfile makefile mk",
  text: "md mdx markdown mdown mkdn mkd txt text log rst",
  pdf: "pdf",
  document: "doc docx rtf odt pages",
  sheet: "xls xlsx xlsm csv tsv ods numbers",
  slide: "ppt pptx odp key",
  image: "png jpg jpeg gif webp bmp ico tga tif tiff svg avif heic heif",
  audio: "mp3 m4a wav flac ogg aac aiff opus",
  video: "mp4 mov webm mkv avi m4v mpeg mpg",
  archive: "zip 7z rar tar gz tgz bz2 xz zst",
  database: "db sqlite sqlite3 realm",
  file: "",
};
const KIND_OF = new Map(Object.entries(EXTENSIONS).flatMap(([kind, list]) => list.split(" ").filter(Boolean).map((ext) => [ext, kind as FileVisualKind] as const)));
const CODE_NAMES = new Set("dockerfile makefile gemfile rakefile procfile vagrantfile jenkinsfile cmakelists.txt .gitignore .gitattributes .npmrc .editorconfig .env".split(" "));
const TEXT_NAMES = new Set("readme license licence changelog notice".split(" "));

const BY_MIME: ReadonlyArray<readonly [RegExp, FileVisualKind]> = [
  [/^image\//, "image"],
  [/^audio\//, "audio"],
  [/^video\//, "video"],
  [/^application\/pdf$/, "pdf"],
  [/spreadsheet|excel|^text\/(csv|tab-separated-values)$/, "sheet"],
  [/presentation|powerpoint/, "slide"],
  [/wordprocessing|msword|opendocument\.text|^application\/rtf$/, "document"],
  [/^(application\/(json|xml|javascript)|text\/(javascript|html|css))$/, "code"],
  [/^application\/(zip|gzip|x-tar|x-7z-compressed|vnd\.rar|x-rar-compressed)$/, "archive"],
  [/sqlite3$/, "database"],
  [/^text\//, "text"],
];

/** The name says more than the MIME type: code is often sent as plain text. */
export function fileVisualKind(name: string, mimeType = ""): FileVisualKind {
  const base = name.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (CODE_NAMES.has(base) || base.startsWith(".env.")) return "code";
  if (TEXT_NAMES.has(base)) return "text";
  const known = base.includes(".") ? KIND_OF.get(base.slice(base.lastIndexOf(".") + 1)) : undefined;
  const mime = mimeType.split(";")[0]!.trim().toLowerCase();
  return known ?? BY_MIME.find(([pattern]) => pattern.test(mime))?.[1] ?? "file";
}

export const FILE_VISUAL_LABEL: Record<FileVisualKind, string> = {
  code: "<>", text: "TXT", pdf: "PDF", document: "DOC", sheet: "XLS", slide: "PPT",
  image: "IMG", audio: "AUD", video: "VID", archive: "ARC", database: "DB", file: "",
};

/** `MD`; empty without an extension. */
export function extensionLabel(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toUpperCase() : "";
}
