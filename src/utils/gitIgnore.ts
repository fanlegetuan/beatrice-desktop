/**
 * [INPUT]:  The text of a `.gitignore`.
 * [OUTPUT]: `ignoreRules`: what it says about a folder, by its path from where the file is: left out, kept after all (`!`), or nothing (`null`).
 * [POS]:    `src/utils/`, a leaf. Upstream uses the `ignore` package; as there, case does not matter. Folders only: a rule about files is no
 *           different from one about folders here.
 */

/** Without what git leaves away: comments, blanks at the end that are not escaped, the slash that says "folders only". */
function lineOf(raw: string): { pattern: string; keeps: boolean } | null {
  let pattern = raw.replace(/\r$/, "").replace(/(?<!\\)((?:\\\\)*)\s+$/, "$1");
  if (!pattern || pattern.startsWith("#")) return null;
  const keeps = pattern.startsWith("!");
  if (keeps) pattern = pattern.slice(1);
  pattern = pattern.replace(/\/$/, "");
  return pattern ? { pattern, keeps } : null;
}

function matcherOf(pattern: string): RegExp | null {
  // A slash anywhere but at the end ties it to the folder of the file.
  const tied = pattern.includes("/");
  const text = pattern.replace(/^\//, "");
  let out = tied ? "^" : "(?:^|/)";
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i);
    const start = i === 0 || text[i - 1] === "/";
    if (start && rest.startsWith("**/")) {
      out += "(?:.*/)?";
      i += 3;
    } else if (start && rest === "**") {
      out += ".+";
      i += 2;
    } else if (rest[0] === "*") {
      out += "[^/]*";
      while (text[i] === "*") i += 1;
    } else if (rest[0] === "?") {
      out += "[^/]";
      i += 1;
    } else if (rest[0] === "[") {
      const set = /^\[([!^]?)(\]?(?:\\.|[^\]\\])*)\]/.exec(rest);
      if (!set) return null;
      out += `(?!/)[${set[1] ? "^" : ""}${set[2]!.replace(/^\]/, "\\]").replace(/\[/g, "\\[")}]`;
      i += set[0].length;
    } else {
      const escaped = rest[0] === "\\" && rest.length > 1;
      out += (escaped ? rest[1]! : rest[0]!).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      i += escaped ? 2 : 1;
    }
  }
  try {
    return new RegExp(`${out}$`, "i");
  } catch {
    // Git takes no notice of what it cannot read either.
    return null;
  }
}

export type IgnoreRules = (folder: string) => "ignored" | "kept" | null;

export function ignoreRules(text: string): IgnoreRules {
  const rules = text
    .replace(/^\uFEFF/, "")
    .split("\n")
    .flatMap((raw) => {
      const line = lineOf(raw);
      const matcher = line && matcherOf(line.pattern);
      return line && matcher ? [{ matcher, keeps: line.keeps }] : [];
    });
  const own = (path: string): "ignored" | "kept" | null => {
    // The last one that fits decides.
    const last = rules.findLast(({ matcher }) => matcher.test(path));
    return last ? (last.keeps ? "kept" : "ignored") : null;
  };
  return (folder) => {
    const parts = folder.split("/");
    // Nothing below a folder that is left out can be kept.
    for (let depth = 1; depth < parts.length; depth += 1) if (own(parts.slice(0, depth).join("/")) === "ignored") return "ignored";
    return own(folder);
  };
}
