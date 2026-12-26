//! A TeX formula as an SVG of its own, so that it can be copied and drawn on as a picture. NSH shows formulas but gives no
//! picture of them; this sets them as it does (`text_view/math.rs` in `nsh-base`): the same typesetter, the same fonts.
//!
//! `fonts/katex.pack.zst` is NSH's: KaTeX's fonts (OFL, `fonts/katex.LICENSE.txt`), each with its length before it.
//!
//! Upstream: `CopyAsImageBlock.tsx`, which draws KaTeX's HTML into a picture.

use std::collections::{HashMap, VecDeque};
use std::fmt::Write as _;
use std::sync::{Mutex, OnceLock};

use ratex_font::FontId;
use ratex_layout::{LayoutOptions, layout, to_display_list, validate_layout};
use ratex_types::{Color, DisplayItem, DisplayList, MathStyle, PathCommand};
use ttf_parser::{Face, OutlineBuilder};

const MAX_TEX_BYTES: usize = 64 * 1024;
/// Round glyphs reach a little beyond the box the metrics give, in ems.
const OVERSHOOT: f64 = 0.05;

static PACK: &[u8] = include_bytes!("../fonts/katex.pack.zst");

/// The fonts in the order they are packed in.
const FONTS: [FontId; 19] = [
    FontId::AmsRegular,
    FontId::CaligraphicRegular,
    FontId::FrakturRegular,
    FontId::FrakturBold,
    FontId::MainBold,
    FontId::MainBoldItalic,
    FontId::MainItalic,
    FontId::MainRegular,
    FontId::MathBoldItalic,
    FontId::MathItalic,
    FontId::SansSerifBold,
    FontId::SansSerifItalic,
    FontId::SansSerifRegular,
    FontId::ScriptRegular,
    FontId::Size1Regular,
    FontId::Size2Regular,
    FontId::Size3Regular,
    FontId::Size4Regular,
    FontId::TypewriterRegular,
];

/// Unpacked with the first formula and kept.
fn faces() -> &'static HashMap<FontId, Face<'static>> {
    static FACES: OnceLock<HashMap<FontId, Face<'static>>> = OnceLock::new();
    FACES.get_or_init(|| {
        let mut rest: &'static [u8] = Vec::leak(zstd::decode_all(PACK).unwrap_or_default());
        let mut faces = HashMap::new();
        for id in FONTS {
            let Some((length, tail)) = rest.split_first_chunk::<4>() else { break };
            let Some((bytes, tail)) = tail.split_at_checked(u32::from_le_bytes(*length) as usize) else { break };
            rest = tail;
            if let Ok(face) = Face::parse(bytes, 0) {
                faces.insert(id, face);
            }
        }
        faces
    })
}

/// SVG path data: `x`, `y` is where the glyph stands, `scale` the size of one unit of its font (whose y goes up).
struct Outline<'a> {
    out: &'a mut String,
    x: f64,
    y: f64,
    scale: f64,
}

impl Outline<'_> {
    fn add(&mut self, command: char, points: &[(f32, f32)]) {
        self.out.push(command);
        for (x, y) in points {
            let _ = write!(self.out, "{:.3} {:.3} ", self.x + f64::from(*x) * self.scale, self.y - f64::from(*y) * self.scale);
        }
    }
}

impl OutlineBuilder for Outline<'_> {
    fn move_to(&mut self, x: f32, y: f32) {
        self.add('M', &[(x, y)]);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.add('L', &[(x, y)]);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.add('Q', &[(x1, y1), (x, y)]);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        self.add('C', &[(x1, y1), (x2, y2), (x, y)]);
    }
    fn close(&mut self) {
        self.out.push('Z');
    }
}

fn typeset(tex: &str) -> Result<DisplayList, String> {
    if tex.len() > MAX_TEX_BYTES {
        return Err("Formula too long".to_owned());
    }
    let tex_owned = tex.to_owned();
    let rendered = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        let nodes = ratex_parser::parse(&tex_owned).map_err(|err| err.to_string())?;
        let options = LayoutOptions { style: MathStyle::Display, color: Color::BLACK, ..LayoutOptions::default() };
        let root = layout(&nodes, &options);
        validate_layout(&root).map_err(|err| format!("{err:?}"))?;
        let list = to_display_list(&root);
        if list.items.is_empty() || ![list.width, list.height, list.depth].iter().all(|side| side.is_finite()) {
            return Err("Nothing to show".to_owned());
        }
        Ok(list)
    }));
    match rendered {
        Ok(result) => result,
        Err(_) => Err("Formula renderer panicked on malformed input".to_owned()),
    }
}

/// The text's for black, which is what TeX that names no colour has.
fn fill(color: &Color, text: &str) -> String {
    if *color == Color::BLACK {
        return text.to_owned();
    }
    let byte = |part: f32| (part.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("rgba({},{},{},{:.3})", byte(color.r), byte(color.g), byte(color.b), color.a)
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

const MAX_FORMULA_CACHE_ENTRIES: usize = 128;
const MAX_FORMULA_SIZE: f64 = 1024.0;

#[derive(Default)]
struct FormulaSvgCache {
    entries: HashMap<(String, u64, String), String>,
    order: VecDeque<(String, u64, String)>,
}

fn formula_cache() -> &'static Mutex<FormulaSvgCache> {
    static CACHE: OnceLock<Mutex<FormulaSvgCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(FormulaSvgCache::default()))
}

/// `tex` as a block of its own, `size` points per em, in `color`.
pub fn svg(tex: &str, size: f64, color: &str) -> Result<String, String> {
    if !size.is_finite() || size <= 0.0 || size > MAX_FORMULA_SIZE {
        return Err(format!("invalid formula size: {size}"));
    }
    let key = (tex.to_owned(), size.to_bits(), color.to_owned());
    if let Ok(mut guard) = formula_cache().lock() {
        if guard.entries.contains_key(&key) {
            if let Some(pos) = guard.order.iter().position(|k| k == &key) {
                if let Some(item) = guard.order.remove(pos) {
                    guard.order.push_back(item);
                }
            }
            if let Some(cached) = guard.entries.get(&key) {
                return Ok(cached.clone());
            }
        }
    }
    let list = typeset(tex)?;
    let text = escape(color);
    let em = |value: f64| value * size;
    let width = em(list.width).max(1.0).ceil();
    let height = em(list.height + list.depth + OVERSHOOT * 2.0).max(1.0).ceil();
    let top = em(OVERSHOOT);
    let mut out = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">"#);
    for item in &list.items {
        match item {
            DisplayItem::GlyphPath { x, y, scale, font, char_code, color } => {
                let id = FontId::parse(font).unwrap_or(FontId::MainRegular);
                let ch = ratex_font::katex_ttf_glyph_char(id, *char_code);
                let (x, y) = (em(*x), top + em(*y));
                let glyph = faces().get(&id).and_then(|face| Some((face, face.glyph_index(ch)?)));
                let Some((face, glyph)) = glyph else {
                    // KaTeX's fonts have no Chinese and no emoji: the system's do.
                    let _ = write!(
                        out,
                        r#"<text x="{x:.3}" y="{y:.3}" font-family="sans-serif" font-size="{:.3}" fill="{}">{}</text>"#,
                        em(*scale),
                        fill(color, &text),
                        escape(&ch.to_string()),
                    );
                    continue;
                };
                let mut path = String::new();
                face.outline_glyph(glyph, &mut Outline { out: &mut path, x, y, scale: em(*scale) / f64::from(face.units_per_em()) });
                if !path.is_empty() {
                    let _ = write!(out, r#"<path d="{path}" fill="{}"/>"#, fill(color, &text));
                }
            }
            DisplayItem::Line { x, y, width, thickness, color, .. } => {
                // At least a hairline, centered on the rule's line.
                let thick = em(*thickness).max(1.0);
                let _ = write!(
                    out,
                    r#"<rect x="{:.3}" y="{:.3}" width="{:.3}" height="{thick:.3}" fill="{}"/>"#,
                    em(*x),
                    top + em(*y) - thick / 2.0,
                    em(*width),
                    fill(color, &text),
                );
            }
            DisplayItem::Rect { x, y, width, height, color } => {
                let _ = write!(
                    out,
                    r#"<rect x="{:.3}" y="{:.3}" width="{:.3}" height="{:.3}" fill="{}"/>"#,
                    em(*x),
                    top + em(*y),
                    em(*width),
                    em(*height),
                    fill(color, &text),
                );
            }
            DisplayItem::Path { x, y, commands, fill: filled, color } => {
                let mut path = String::new();
                let mut add = |command: char, points: &[(f64, f64)]| {
                    path.push(command);
                    for (px, py) in points {
                        let _ = write!(path, "{:.3} {:.3} ", em(x + px), top + em(y + py));
                    }
                };
                for command in commands {
                    match *command {
                        PathCommand::MoveTo { x, y } => add('M', &[(x, y)]),
                        PathCommand::LineTo { x, y } => add('L', &[(x, y)]),
                        PathCommand::QuadTo { x1, y1, x, y } => add('Q', &[(x1, y1), (x, y)]),
                        PathCommand::CubicTo { x1, y1, x2, y2, x, y } => add('C', &[(x1, y1), (x2, y2), (x, y)]),
                        PathCommand::Close => add('Z', &[]),
                    }
                }
                let paint = fill(color, &text);
                let _ = if *filled {
                    write!(out, r#"<path d="{path}" fill="{paint}"/>"#)
                } else {
                    write!(out, r#"<path d="{path}" fill="none" stroke="{paint}" stroke-width="{:.3}"/>"#, (size * 0.04).max(1.0))
                };
            }
        }
    }
    out.push_str("</svg>");
    if let Ok(mut guard) = formula_cache().lock() {
        if !guard.entries.contains_key(&key) {
            if guard.order.len() >= MAX_FORMULA_CACHE_ENTRIES {
                if let Some(evicted) = guard.order.pop_front() {
                    guard.entries.remove(&evicted);
                }
            }
            guard.order.push_back(key.clone());
        }
        guard.entries.insert(key, out.clone());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_common_formulas_with_the_fonts_alone() {
        assert_eq!(faces().len(), FONTS.len());
        for tex in [
            "E = mc^2",
            "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
            "\\int_0^\\infty e^{-x^2} \\, dx = \\frac{\\sqrt{\\pi}}{2}",
            "\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}",
            "\\mathbb{R}^n \\to \\mathcal{L}",
        ] {
            let svg = svg(tex, 20.0, "#112233").unwrap_or_else(|err| panic!("{tex}: {err}"));
            assert!(svg.contains("<path d=\"M"), "{tex}");
            assert!(svg.contains("fill=\"#112233\""), "{tex}");
            assert!(!svg.contains("<text") && !svg.contains("NaN"), "{tex}");
        }
    }

    #[test]
    fn leaves_chinese_to_the_fonts_of_the_system() {
        let svg = svg("v = \\frac{\\text{距离}}{t}", 20.0, "#000").unwrap();
        assert!(svg.contains(">距</text>") && svg.contains(">离</text>"));
    }

    #[test]
    fn keeps_the_colours_the_formula_names() {
        assert!(svg("\\color{red} x", 20.0, "#ffffff").unwrap().contains("rgba(255,0,0,1.000)"));
    }

    #[test]
    fn refuses_what_is_no_formula() {
        assert!(svg("\\frac{a}", 20.0, "#000").is_err());
        assert!(svg("", 20.0, "#000").is_err());
        assert!(svg(&"x".repeat(MAX_TEX_BYTES + 1), 20.0, "#000").is_err());
        assert!(svg("x", f64::NAN, "#000").is_err());
        assert!(svg("x", f64::INFINITY, "#000").is_err());
        assert!(svg("x", 0.0, "#000").is_err());
        assert!(svg("x", -10.0, "#000").is_err());
        assert!(svg("x", MAX_FORMULA_SIZE + 1.0, "#000").is_err());
    }
}
