//! What each piece of a code block is, for its colors. Upstream has highlight.js for it, which would hold up the
//! interface here; these are the syntaxes NSH's own editor reads code with (`nsh-base`'s `syntax.rs`), so the app grows by
//! nothing. The kinds are the groups of colors in highlight.js's GitHub themes, and the scopes are told apart as
//! highlight.js tells its own.

use std::collections::HashMap;
use std::sync::OnceLock;

use syntect::parsing::{ParseState, Scope, ScopeStack, SyntaxReference, SyntaxSet};

/// Longer code stays plain.
const MAX_BYTES: usize = 512 * 1024;
/// A line longer than this is data; its patterns take too long.
const MAX_LINE: usize = 8 * 1024;

/// As `src/components/chat/codeHighlightTokens.ts` numbers them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Kind {
    Plain,
    Keyword,
    Title,
    Constant,
    String,
    BuiltIn,
    Comment,
    Tag,
    Section,
    Bullet,
    Emphasis,
    Strong,
    Addition,
    Deletion,
}

static SYNTAXES: OnceLock<SyntaxSet> = OnceLock::new();

/// bat's, which read each line with its line break.
fn syntaxes() -> &'static SyntaxSet {
    SYNTAXES.get_or_init(two_face::syntax::extra_newlines)
}

/// The other names of highlight.js for languages that have another one here.
fn syntax(language: &str) -> Option<&'static SyntaxReference> {
    let name = language.trim().to_ascii_lowercase();
    let known = match name.as_str() {
        "" | "text" | "txt" | "plain" | "plaintext" | "nohighlight" | "no-highlight" => return None,
        "shell" | "console" | "shellsession" | "shellscript" => "sh",
        "golang" => "go",
        "jsx" => "tsx",
        "mjs" | "cjs" => "js",
        "mts" | "cts" => "ts",
        "c++" | "h++" | "cxx" | "hxx" => "cpp",
        "c#" | "csharp" => "cs",
        "f#" | "fsharp" => "F#",
        "jsonc" | "json5" | "jsonl" => "json",
        "objective-c" | "objectivec" | "objc" | "obj-c" => "m",
        "obj-c++" => "mm",
        "docker" => "Dockerfile",
        "make" | "mk" | "mak" => "Makefile",
        "vue" | "svelte" | "xhtml" => "html",
        "plist" | "xsl" | "xsd" | "svg" | "atom" | "rss" => "xml",
        "mkd" | "mkdown" | "mdx" => "md",
        "py3" | "ipython" | "gyp" => "py",
        "nginxconf" => "nginx",
        "apache" | "apacheconf" => "htaccess",
        "dos" | "cmd" => "bat",
        "protobuf" => "proto",
        "ps" | "pwsh" => "ps1",
        "gql" => "graphql",
        "sol" => "solidity",
        "patch" => "diff",
        "vbnet" => "vb",
        "kts" => "kt",
        other => other,
    };
    syntaxes()
        .find_syntax_by_token(known)
        .filter(|syntax| syntax.name != "Plain Text")
}

/// The parts of a scope's name, as `string.quoted` is one of `string.quoted.double.json`.
fn is(scope: &str, prefix: &str) -> bool {
    scope
        .strip_prefix(prefix)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('.'))
}

fn any(scope: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|prefix| is(scope, prefix))
}

/// What all in it is, whatever else is told of it there.
fn whole(scope: &str) -> Option<Kind> {
    Some(match scope {
        _ if is(scope, "markup.raw") => Kind::Comment,
        _ if is(scope, "markup.heading") || is(scope, "meta.tag.section.ini") || is(scope, "meta.tag.table.toml") => Kind::Section,
        _ if is(scope, "markup.quote") => Kind::Tag,
        _ if is(scope, "meta.diff.header") => Kind::Comment,
        _ if is(scope, "meta.diff.range") => Kind::Constant,
        _ if is(scope, "markup.inserted") => Kind::Addition,
        _ if is(scope, "markup.deleted") => Kind::Deletion,
        "comment.block.documentation.python" => Kind::String,
        "meta.mapping.key.json" => Kind::Constant,
        _ if is(scope, "string.regexp") => Kind::String,
        _ => return None,
    })
}

/// `None` leaves it to the scope around it.
fn kind(scope: &str) -> Option<Kind> {
    let language = scope.rsplit('.').next().unwrap_or_default();
    let c_like = matches!(language, "c" | "c++");
    // Of one language first, as highlight.js reads it otherwise than most.
    let own = match language {
        "java" if any(scope, &["support.class", "support.type", "entity.name.namespace", "variable.function"]) => Some(Kind::Plain),
        "go" if any(scope, &["storage.type", "support.type"]) && scope != "storage.type.go" => Some(Kind::Keyword),
        "go" if any(scope, &["storage.type", "entity.name.type", "variable.function.go"]) => Some(Kind::Plain),
        "rust" if is(scope, "support.type") => Some(Kind::Title),
        "rust" if any(scope, &["storage.modifier.lifetime", "support.macro"]) => Some(Kind::BuiltIn),
        "rust" if is(scope, "support.function") => Some(Kind::Title),
        "css" | "scss" | "less" if any(scope, &["entity.other.pseudo-class", "entity.other.pseudo-element"]) => Some(Kind::Tag),
        "css" | "scss" | "less" if any(scope, &["keyword.other.unit", "support.type.custom-property"]) => Some(Kind::Constant),
        "css" | "scss" | "less" if is(scope, "support.function") => Some(Kind::BuiltIn),
        "php" if is(scope, "support.function.construct") => Some(Kind::Keyword),
        "php" if is(scope, "variable.other") && !is(scope, "variable.other.member") => Some(Kind::Constant),
        "php" if is(scope, "variable.parameter") => Some(Kind::Constant),
        "ruby" if is(scope, "keyword.other.special-method") => Some(Kind::BuiltIn),
        "ruby" if is(scope, "support.function") => Some(Kind::Plain),
        "ruby" if any(scope, &["constant.other.symbol"]) => Some(Kind::BuiltIn),
        "ruby" if is(scope, "variable.other.readwrite.instance") => Some(Kind::Constant),
        "ini" if is(scope, "keyword.name") => Some(Kind::Constant),
        "ini" if is(scope, "string.name.value") => Some(Kind::Plain),
        "makefile" if is(scope, "entity.name.function") => Some(Kind::Section),
        "makefile" if any(scope, &["variable.parameter", "variable.language", "keyword.other.block"]) => Some(Kind::Constant),
        "makefile" if is(scope, "string.unquoted") => Some(Kind::Plain),
        "shell" if any(scope, &["support.function.test", "string.unquoted", "variable.function"]) => Some(Kind::Plain),
        "shell" if any(scope, &["support.function", "storage.modifier"]) => Some(Kind::BuiltIn),
        "sql" if any(scope, &["support.function"]) => Some(Kind::BuiltIn),
        "sql" if any(scope, &["entity.name.function"]) => Some(Kind::Plain),
        "swift" if is(scope, "support.type.module") => Some(Kind::Plain),
        "swift" if is(scope, "support.type") => Some(Kind::Keyword),
        "swift" if is(scope, "entity.type.function") => Some(Kind::Title),
        "swift" if is(scope, "constant.nil") => Some(Kind::Constant),
        "yaml" if any(scope, &["punctuation.separator.key-value"]) => Some(Kind::Constant),
        "yaml" if is(scope, "punctuation.definition.block.sequence.item") => Some(Kind::Bullet),
        "json" if is(scope, "constant.language") => Some(Kind::Keyword),
        "toml" if is(scope, "punctuation.definition.table") => Some(Kind::Section),
        "cs" if is(scope, "variable.function") => Some(Kind::Plain),
        "cs" if is(scope, "storage.type.cs") => Some(Kind::BuiltIn),
        "cs" if is(scope, "support.type") => Some(Kind::Plain),
        "js" | "ts" | "tsx" if any(scope, &["support.function.node"]) => Some(Kind::BuiltIn),
        "js" | "ts" | "tsx" if any(scope, &["support.type.object.console", "variable.language.this"]) => Some(Kind::Keyword),
        "js" | "ts" | "tsx" if is(scope, "support.class") => Some(Kind::Title),
        "js" | "ts" | "tsx" if is(scope, "storage.type.function.arrow") => Some(Kind::Plain),
        "markdown" if any(scope, &["punctuation.definition.raw.code-fence", "constant.other.language-name"]) => Some(Kind::Comment),
        "markdown" if is(scope, "meta.link.inline.description") => Some(Kind::String),
        "python" if is(scope, "storage.type.string") => Some(Kind::String),
        _ if c_like && any(scope, &["entity.name.namespace", "variable.function"]) => Some(Kind::Plain),
        _ if c_like && is(scope, "support.function") => Some(Kind::BuiltIn),
        _ => None,
    };
    if own.is_some() {
        return own;
    }
    let kind = if any(scope, &["punctuation.definition.list_item", "markup.list.numbered.bullet", "markup.list.unnumbered.bullet"]) {
        Kind::Bullet
    } else if any(scope, &["punctuation.definition.annotation", "punctuation.definition.directive", "meta.annotation", "variable.annotation", "punctuation.section.embedded", "comment.line.number-sign.shebang"]) {
        Kind::Constant
    } else if any(scope, &["markup.bold"]) {
        Kind::Strong
    } else if is(scope, "markup.italic") {
        Kind::Emphasis
    } else if any(scope, &["meta.interpolation", "meta.template.expression", "source.js.embedded", "source.shell.embedded", "source.ruby.embedded"]) {
        // What stands in a string is no string.
        Kind::Plain
    } else if any(scope, &["entity.name.tag.yaml", "entity.name.tag.toml", "meta.object-literal.key", "support.type.property-name", "support.type.vendored.property-name", "entity.other.attribute-name"]) {
        Kind::Constant
    } else if any(scope, &["punctuation", "invalid", "meta", "source", "text"]) {
        return None;
    } else if is(scope, "comment") {
        Kind::Comment
    } else if is(scope, "constant.character.entity") {
        Kind::BuiltIn
    } else if any(scope, &["string", "constant.character.escape", "constant.other.placeholder", "constant.other.date"]) {
        Kind::String
    } else if any(scope, &["support.function.builtin", "support.type", "support.class", "support.macro", "support.module"]) {
        Kind::BuiltIn
    } else if any(scope, &["constant", "support.constant", "entity.name.constant", "variable.other.constant", "variable.other.readwrite.shell", "variable.parameter.positional"]) {
        Kind::Constant
    } else if is(scope, "variable.language") {
        Kind::Keyword
    } else if is(scope, "entity.name.tag") {
        Kind::Tag
    } else if any(scope, &["keyword", "storage"]) {
        Kind::Keyword
    } else if any(scope, &["entity.name", "entity.other.inherited-class", "variable.function", "support.function"]) {
        Kind::Title
    } else {
        return None;
    };
    Some(kind)
}

fn kind_of(scopes: &ScopeStack, text: &str, names: &mut HashMap<Scope, String>) -> Kind {
    let mut name = |scope: &Scope| names.entry(*scope).or_insert_with(|| scope.build_string()).clone();
    let scopes: Vec<String> = scopes.as_slice().iter().map(&mut name).collect();
    if let Some(kind) = scopes.iter().find_map(|scope| whole(scope)) {
        return kind;
    }
    let Some((scope, kind)) = scopes.iter().rev().find_map(|scope| kind(scope).map(|kind| (scope, kind))) else {
        return Kind::Plain;
    };
    // `typeof` is a keyword, `+` is nothing.
    let sign = kind == Kind::Keyword && scope.starts_with("keyword.operator") && !text.chars().any(char::is_alphanumeric);
    if sign { Kind::Plain } else { kind }
}

/// The patterns the syntaxes here have none for.
fn powershell(code: &str) -> Vec<(usize, Kind)> {
    const WORDS: &str = " if else elseif foreach for while do until switch function filter param begin process end return break continue try catch finally throw trap in exit class enum using ";
    let bytes = code.as_bytes();
    let until = |from: usize, stop: &dyn Fn(u8) -> bool| (from..bytes.len()).find(|at| stop(bytes[*at])).unwrap_or(bytes.len());
    let closing = |from: usize, mark: &str| code[from..].find(mark).map_or(code.len(), |at| from + at + mark.len());
    let mut found = Vec::new();
    let mut at = 0;
    while at < bytes.len() {
        let rest = &code[at..];
        let before = at.checked_sub(1).map_or(b' ', |at| bytes[at]);
        let (end, kind) = match bytes[at] {
            b'<' if rest.starts_with("<#") => (closing(at + 2, "#>"), Kind::Comment),
            b'#' => (until(at, &|byte| byte == b'\n'), Kind::Comment),
            b'@' if rest.starts_with("@\"") => (closing(at + 2, "\"@"), Kind::String),
            b'@' if rest.starts_with("@'") => (closing(at + 2, "'@"), Kind::String),
            quote @ (b'"' | b'\'') => {
                let mut end = at + 1;
                while end < bytes.len() && bytes[end] != quote {
                    end += if bytes[end] == b'`' { 2 } else { 1 };
                }
                // Past a backtick stands a whole character.
                end = (end + 1).min(bytes.len());
                while !code.is_char_boundary(end) {
                    end += 1;
                }
                (end, Kind::String)
            }
            b'$' => (until(at + 1, &|byte| !(byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b':'))), Kind::Constant),
            b'-' if before.is_ascii_whitespace() && bytes.get(at + 1).is_some_and(u8::is_ascii_alphabetic) => (until(at + 1, &|byte| !byte.is_ascii_alphanumeric()), Kind::Constant),
            b'0'..=b'9' => (until(at, &|byte| !(byte.is_ascii_alphanumeric() || byte == b'.')), Kind::Constant),
            byte if byte.is_ascii_alphabetic() => {
                let end = until(at, &|byte| !(byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_')));
                let word = code[at..end].to_ascii_lowercase();
                let kind = if WORDS.contains(&format!(" {word} ")) {
                    Kind::Keyword
                } else if word.contains('-') {
                    Kind::BuiltIn
                } else {
                    Kind::Plain
                };
                (end, kind)
            }
            _ => (at + rest.chars().next().map_or(1, char::len_utf8), Kind::Plain),
        };
        found.push((end, kind));
        at = end;
    }
    found
}

/// `length,kind,length,kind,…` in UTF-16 units, all of `code` in order; `None` when it stays plain.
pub fn kinds(code: &str, language: &str) -> Option<Vec<u32>> {
    if code.len() > MAX_BYTES {
        return None;
    }
    let mut runs: Vec<u32> = Vec::new();
    let mut add = |text: &str, kind: Kind| {
        let length = text.encode_utf16().count() as u32;
        match runs.len() {
            _ if length == 0 => {}
            count if count > 1 && runs[count - 1] == kind as u32 => runs[count - 2] += length,
            _ => runs.extend([length, kind as u32]),
        }
    };
    if matches!(language.trim().to_ascii_lowercase().as_str(), "powershell" | "ps" | "ps1" | "psm1" | "psd1" | "pwsh") {
        let mut from = 0;
        for (end, kind) in powershell(code) {
            add(&code[from..end], kind);
            from = end;
        }
        return Some(runs);
    }
    let syntax = syntax(language)?;
    let changes = syntax.name == "Diff";
    let mut state = ParseState::new(syntax);
    let mut scopes = ScopeStack::new();
    let mut names = HashMap::new();
    for (number, line) in code.split_inclusive('\n').enumerate() {
        if line.len() > MAX_LINE {
            add(line, Kind::Plain);
            continue;
        }
        if number == 0 && line.starts_with("#!") {
            add(line, Kind::Constant);
            continue;
        }
        if changes && (line.starts_with("diff ") || line.starts_with("index ")) {
            add(line, Kind::Comment);
            continue;
        }
        // The last line has no line break of its own.
        let whole = if line.ends_with('\n') { line.to_owned() } else { format!("{line}\n") };
        let mut from = 0;
        for (at, change) in state.parse_line(&whole, syntaxes()).ok()? {
            let at = at.min(line.len());
            if at > from {
                let text = &line[from..at];
                add(text, kind_of(&scopes, text, &mut names));
                from = at;
            }
            scopes.apply(&change).ok()?;
        }
        let text = &line[from..];
        add(text, kind_of(&scopes, text, &mut names));
    }
    Some(runs)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The pieces that are not plain.
    fn seen(code: &str, language: &str) -> Vec<(String, Kind)> {
        const KINDS: [Kind; 14] = [Kind::Plain, Kind::Keyword, Kind::Title, Kind::Constant, Kind::String, Kind::BuiltIn, Kind::Comment, Kind::Tag, Kind::Section, Kind::Bullet, Kind::Emphasis, Kind::Strong, Kind::Addition, Kind::Deletion];
        let units: Vec<u16> = code.encode_utf16().collect();
        let mut from = 0;
        let mut pieces = Vec::new();
        for run in kinds(code, language).unwrap().chunks(2) {
            let to = from + run[0] as usize;
            pieces.push((String::from_utf16(&units[from..to]).unwrap().trim().to_owned(), KINDS[run[1] as usize]));
            from = to;
        }
        assert_eq!(from, units.len());
        pieces.into_iter().filter(|(text, kind)| *kind != Kind::Plain && !text.is_empty()).collect()
    }
    fn pieces(of: &[(&str, Kind)]) -> Vec<(String, Kind)> {
        of.iter().map(|(text, kind)| ((*text).to_owned(), *kind)).collect()
    }

    #[test]
    fn markdown_has_the_colors_of_upstream() {
        assert_eq!(seen("## 今日计划\n\n| a | b |\n|---|---|\n| ⬜ | c |\n\n> 记录进展\n", "md"), pieces(&[("## 今日计划", Kind::Section), ("> 记录进展", Kind::Tag)]));
    }

    #[test]
    fn languages_are_told_apart() {
        assert_eq!(seen("{\"a\": \"b\"}", "json"), pieces(&[("\"a\"", Kind::Constant), ("\"b\"", Kind::String)]));
        assert_eq!(seen("name: x # c", "yaml"), pieces(&[("name:", Kind::Constant), ("x", Kind::String), ("# c", Kind::Comment)]));
        assert_eq!(seen("-old\n+new", "diff"), pieces(&[("-old", Kind::Deletion), ("+new", Kind::Addition)]));
        assert_eq!(seen("Get-Item -Path \"a`\"b\" # 说明", "powershell"), pieces(&[("Get-Item", Kind::BuiltIn), ("-Path", Kind::Constant), ("\"a`\"b\"", Kind::String), ("# 说明", Kind::Comment)]));
        assert!(kinds("a", "no such language").is_none() && kinds("a", "text").is_none());
        assert_eq!(kinds("\"未完`", "ps1"), Some(vec![4, Kind::String as u32]));
    }
}
