/**
 * [INPUT]:  The name of a file, or text that may be one.
 * [OUTPUT]: `isTextFile`: whether it is shown in the app; `isDangerousFile`: whether opening it would run something;
 *           `pathIn`: the path in a piece of text, with its line; `ambiguous`: whether it could as well be code.
 * [POS]:    `src/components/chat/`, pure. Upstream: `file-browser-core/textFileExts.ts`, `shared/attachmentSafety.ts`,
 *           `lib/localPathResolver.ts`, `lib/markdownTarget.ts`.
 */
const words = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/).filter(Boolean));

const TEXT = words(`
  js ts tsx jsx mjs cjs py go rs java c cpp cc cxx h hpp hh cs rb php swift kt kts scala groovy coffee sol lua dart r pl pm ex exs elm
  clj cljs cljc fs fsi fsx ml mli hs erl hrl zig nim vim applescript sh bash zsh fish ps1 psm1 bat cmd html htm xhtml css scss sass less
  styl vue svelte astro svg razor cshtml json json5 jsonc jsonl ndjson geojson yaml yml xml toml ini conf cfg properties plist tf tfvars
  hcl gradle cmake mk mak lock csv tsv md markdown mdx rst tex bib cls sty adoc asciidoc org txt text log diff patch srt vtt po pot sln
  csproj vbproj fsproj gemspec podspec cabal vbhtml vb csx cake linq props targets slnx slnf config resx settings manifest nuspec
  runsettings globalconfig http rest xaml axaml resw rdlc rdl pubxml ruleset dotsettings testsettings filters gql graphqls psd1 ps1xml
  psql bicep fbs thrift capnp avsc user sql graphql proto dockerfile rss atom gitignore gitattributes gitconfig gitmodules gitkeep
  dockerignore eslintignore prettierignore npmignore editorconfig env local development production example prettierrc eslintrc babelrc
  npmrc yarnrc stylelintrc huskyrc lintstagedrc browserslistrc nvmrc node-version python-version ruby-version tool-versions`);
const TEXT_NAMES = words("dockerfile makefile gemfile rakefile procfile vagrantfile jenkinsfile cmakelists license copying notice readme changelog authors contributors todo");

/** They run a program, install one or lead to one when the system opens them. */
const DANGEROUS = words(`
  exe msi msp msu msix msixbundle appx appxbundle com scr cpl pif hta js jse vb vbs vbe wsf wsh reg application appref-ms gadget dmg pkg
  app command bat cmd ps1 psm1 py pyw pl rb sh csh bash zsh fish run appimage deb rpm apk jar jnlp lnk scf desktop url`);

export const nameOf = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) ?? path;

function extensionOf(path: string): string {
  const name = nameOf(path).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1);
}

export function isTextFile(path: string): boolean {
  const extension = extensionOf(path);
  return extension ? TEXT.has(extension) : TEXT_NAMES.has(nameOf(path).toLowerCase());
}

export const isDangerousFile = (path: string): boolean => DANGEROUS.has(extensionOf(path));

export interface PathInText {
  /** Without the line and a slash at the end. */
  path: string;
  line?: number;
  /** Written with a slash at the end. */
  directory: boolean;
}

const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/])/;
const EXTENSION = /\.[a-z0-9]{1,10}$/i;

/** `null` for what cannot be a path: an address, a sentence, code with blanks or brackets. */
export function pathIn(text: string): PathInText | null {
  let path = text;
  if (!path || path !== path.trim() || path.includes("\n")) return null;
  // Models write files they made as `sandbox:/mnt/data/a.csv`.
  path = path.replace(/^sandbox:\/*(?=[A-Za-z]:[\\/]|\/)/i, "").replace(/^file:\/\/(?=\/)/i, "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[A-Za-z]:[\\/]/.test(path)) {
    // `notes.md:12` begins like the scheme of an address.
    if (!/^[^:\s]+\.[a-z0-9]{1,10}:\d+(?:[-:]\d+)?$/i.test(path)) return null;
  }
  const lined = /^(.+?):([1-9]\d{0,6})(?:[-:][1-9]\d{0,6})?$/.exec(path);
  const line = lined ? Number(lined[2]) : undefined;
  if (lined) path = lined[1]!;
  const directory = /[\\/]$/.test(path);
  path = path.replace(/[\\/]+$/, "");
  if (!path || path === "." || path === "..") return null;
  if (ABSOLUTE.test(path)) {
    // A file's name may have blanks in it, `/ something` is prose.
    if (/^\/\s/.test(path) || (/\s/.test(path) && !EXTENSION.test(path))) return null;
  } else {
    if (/[\s:<>()[\]{}"'`|*?$]/.test(path) || !/^[\p{L}\p{N}_.~@-]/u.test(path)) return null;
    if (!/[\\/]/.test(path) && !EXTENSION.test(path) && !directory) return null;
  }
  return { path, directory, ...(line ? { line } : {}) };
}

/** `array.map` and `and/or` look like files too: they are only taken for one that is known to exist. */
export function ambiguous(found: PathInText): boolean {
  if (found.directory || ABSOLUTE.test(found.path)) return false;
  return !(/[\\/]/.test(found.path) && EXTENSION.test(found.path));
}
