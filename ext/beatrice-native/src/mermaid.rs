use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, OnceLock};

const MAX_MERMAID_SOURCE_BYTES: usize = 64 * 1024;
const MAX_CACHE_ENTRIES: usize = 128;
const MAX_CACHE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Default)]
struct SvgCache {
    entries: HashMap<(bool, String), String>,
    order: VecDeque<(bool, String)>,
    total_bytes: usize,
}

impl SvgCache {
    fn get(&mut self, key: &(bool, String)) -> Option<&String> {
        if self.entries.contains_key(key) {
            if let Some(pos) = self.order.iter().position(|k| k == key) {
                if let Some(item) = self.order.remove(pos) {
                    self.order.push_back(item);
                }
            }
            return self.entries.get(key);
        }
        None
    }

    fn insert(&mut self, key: (bool, String), svg: String) {
        let entry_bytes = key.1.len().saturating_add(svg.len());
        if entry_bytes > MAX_CACHE_BYTES {
            return;
        }
        if let Some(prev) = self.entries.insert(key.clone(), svg) {
            self.total_bytes = self.total_bytes.saturating_sub(prev.len());
            self.total_bytes = self.total_bytes.saturating_add(entry_bytes.saturating_sub(key.1.len()));
            return;
        }
        self.total_bytes = self.total_bytes.saturating_add(entry_bytes);
        self.order.push_back(key);
        while self.entries.len() > MAX_CACHE_ENTRIES || self.total_bytes > MAX_CACHE_BYTES {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(removed) = self.entries.remove(&oldest) {
                self.total_bytes = self
                    .total_bytes
                    .saturating_sub(oldest.1.len().saturating_add(removed.len()));
            }
        }
    }

    fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
        self.total_bytes = 0;
    }
}

fn svg_cache() -> &'static Mutex<SvgCache> {
    static CACHE: OnceLock<Mutex<SvgCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(SvgCache::default()))
}

pub fn clear_cache() {
    if let Ok(mut guard) = svg_cache().lock() {
        guard.clear();
    }
}

#[allow(dead_code)]
fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

#[allow(dead_code)]
fn parse_node_token(raw: &str) -> (String, String) {
    let trimmed = raw.trim();
    if let Some((id, rest)) = trimmed.split_once('[') {
        let label = rest.trim_end_matches(']').trim();
        return (id.trim().to_owned(), label.to_owned());
    }
    if let Some((id, rest)) = trimmed.split_once('(') {
        let label = rest.trim_end_matches(')').trim();
        return (id.trim().to_owned(), label.to_owned());
    }
    if let Some((id, rest)) = trimmed.split_once('{') {
        let label = rest.trim_end_matches('}').trim();
        return (id.trim().to_owned(), label.to_owned());
    }
    (trimmed.to_owned(), trimmed.to_owned())
}

/// Pure-Rust zero-`Instant` Mermaid SVG renderer used on `wasm32` where `std::time::Instant` panics.
#[allow(dead_code)]
pub(crate) fn render_fallback_svg(source: &str) -> Result<String, String> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Err("mermaid source is empty".to_owned());
    }

    let mut nodes: Vec<(String, String)> = Vec::new();
    let mut node_index: HashMap<String, usize> = HashMap::new();
    let mut edges: Vec<(usize, usize)> = Vec::new();
    let mut text_lines: Vec<String> = Vec::new();

    let mut upsert_node = |id: String, label: String| -> usize {
        if let Some(&idx) = node_index.get(&id) {
            if !label.is_empty() && nodes[idx].1 == nodes[idx].0 {
                nodes[idx].1 = label;
            }
            return idx;
        }
        let idx = nodes.len();
        node_index.insert(id.clone(), idx);
        nodes.push((id, label));
        idx
    };

    for raw_line in trimmed.lines() {
        let line = raw_line.trim();
        if line.is_empty()
            || line.starts_with("%%")
            || line.starts_with("flowchart ")
            || line.starts_with("graph ")
        {
            continue;
        }
        text_lines.push(line.to_owned());

        let arrow = if line.contains("-->") {
            Some("-->")
        } else if line.contains("->") {
            Some("->")
        } else {
            None
        };

        if let Some(sep) = arrow
            && let Some((lhs, rhs)) = line.split_once(sep)
        {
            let (lid, llabel) = parse_node_token(lhs);
            let (rid, rlabel) = parse_node_token(rhs);
            if !lid.is_empty() && !rid.is_empty() {
                let from_idx = upsert_node(lid, llabel);
                let to_idx = upsert_node(rid, rlabel);
                edges.push((from_idx, to_idx));
            }
        }
    }

    if nodes.is_empty() || edges.is_empty() {
        let height = (text_lines.len().max(1) as usize * 24 + 48).max(110);
        let width = 560usize;
        let mut svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">"#
        );
        svg.push_str(
            r##"<rect x="2" y="2" width="556" height=""##,
        );
        svg.push_str(&format!(
            r##"{}" rx="10" fill="#1f1f24" stroke="#52525b" stroke-width="1.5"/>"##,
            height - 4
        ));
        for (idx, line) in text_lines.iter().enumerate() {
            let y = 32 + idx * 24;
            svg.push_str(&format!(
                r##"<text x="20" y="{y}" fill="#e4e4e7" font-family="sans-serif" font-size="13">{}</text>"##,
                escape_xml(line)
            ));
        }
        svg.push_str("</svg>");
        return Ok(svg);
    }

    // Arrange nodes cleanly in a 2-column grid for multi-node flowcharts without crossing geometry.
    let cols = if nodes.len() <= 3 { nodes.len() } else { 2 };
    let box_w = 210usize;
    let box_h = 48usize;
    let gap_x = 64usize;
    let gap_y = 44usize;
    let pad = 28usize;

    let rows = nodes.len().div_ceil(cols);
    let width = pad * 2 + cols * box_w + (cols.saturating_sub(1)) * gap_x;
    let height = pad * 2 + rows * box_h + (rows.saturating_sub(1)) * gap_y;

    let mut positions: Vec<(usize, usize)> = Vec::with_capacity(nodes.len());
    for idx in 0..nodes.len() {
        let col = idx % cols;
        let row = idx / cols;
        let x = pad + col * (box_w + gap_x);
        let y = pad + row * (box_h + gap_y);
        positions.push((x, y));
    }

    let mut svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">"#
    );
    svg.push_str(
        r##"<defs><marker id="beatrice-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8"/></marker></defs>"##,
    );
    svg.push_str(&format!(
        r##"<rect x="0" y="0" width="{width}" height="{height}" rx="10" fill="#18181b"/>"##
    ));

    for &(from_idx, to_idx) in &edges {
        let (x1, y1) = positions[from_idx];
        let (x2, y2) = positions[to_idx];
        let (sx, sy, ex, ey) = if x2 >= x1 && y2 == y1 {
            (x1 + box_w, y1 + box_h / 2, x2, y2 + box_h / 2)
        } else if x1 == x2 && y2 > y1 {
            (x1 + box_w / 2, y1 + box_h, x2 + box_w / 2, y2)
        } else {
            let cx1 = x1 + box_w / 2;
            let cy1 = y1 + box_h;
            let cx2 = x2 + box_w / 2;
            let cy2 = y2;
            if y2 > y1 {
                (cx1, cy1, cx2, cy2)
            } else {
                (x1 + box_w, y1 + box_h / 2, x2, y2 + box_h / 2)
            }
        };
        svg.push_str(&format!(
            r##"<line x1="{sx}" y1="{sy}" x2="{ex}" y2="{ey}" stroke="#94a3b8" stroke-width="2" marker-end="url(#beatrice-arrow)"/>"##
        ));
    }

    for (idx, (_, label)) in nodes.iter().enumerate() {
        let (x, y) = positions[idx];
        let tx = x + box_w / 2;
        let ty = y + box_h / 2 + 5;
        svg.push_str(&format!(
            r##"<rect x="{x}" y="{y}" width="{box_w}" height="{box_h}" rx="8" fill="#27272a" stroke="#60a5fa" stroke-width="1.5"/>"##
        ));
        svg.push_str(&format!(
            r##"<text x="{tx}" y="{ty}" text-anchor="middle" fill="#f4f4f5" font-family="sans-serif" font-size="13" font-weight="600">{}</text>"##,
            escape_xml(label)
        ));
    }

    svg.push_str("</svg>");
    Ok(svg)
}

#[cfg(not(target_arch = "wasm32"))]
fn render_inner(source: &str, dark: bool) -> Result<String, String> {
    let mut theme = if dark {
        mermaid_rs_renderer::Theme::dark()
    } else {
        mermaid_rs_renderer::Theme::mermaid_default()
    };
    theme.background = "none".to_owned();
    theme.font_size = 15.0;
    // Upstream MarkdownMermaidBlock.tsx:150 uses mermaid-js `dark`/`default` themes with
    // `diagramPadding: 8` (`54px` single-line node + `16px` padding = `70px` total height).
    let mut layout = mermaid_rs_renderer::LayoutConfig::default();
    layout.node_padding_y = 10.8;
    let options = mermaid_rs_renderer::RenderOptions { theme, layout };
    // Guard against upstream parser panics (e.g. short bracket tokens like `A[/]` in mermaid-rs-renderer 0.3.1)
    // so untrusted chat/file diagrams can never crash the native desktop host.
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        mermaid_rs_renderer::render_with_options(source, options)
    })) {
        Ok(res) => res.map_err(|err| format!("mermaid render failed: {err}")),
        Err(_) => Err("mermaid render panicked on malformed diagram syntax".to_owned()),
    }
}

#[cfg(target_arch = "wasm32")]
fn render_inner(source: &str, _dark: bool) -> Result<String, String> {
    render_fallback_svg(source)
}

pub fn render_svg(source: &str) -> Result<String, String> {
    render_svg_themed(source, false)
}

pub fn render_svg_themed(source: &str, dark: bool) -> Result<String, String> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Err("mermaid source is empty".to_owned());
    }
    if trimmed.len() > MAX_MERMAID_SOURCE_BYTES {
        return Err(format!(
            "mermaid source exceeds maximum size ({MAX_MERMAID_SOURCE_BYTES} bytes)"
        ));
    }
    let key = (dark, trimmed.to_owned());
    if let Ok(mut guard) = svg_cache().lock()
        && let Some(cached) = guard.get(&key)
    {
        return Ok(cached.clone());
    }

    let svg = render_inner(trimmed, dark)?;

    if let Ok(mut guard) = svg_cache().lock() {
        guard.insert(key, svg.clone());
    }
    Ok(svg)
}

pub fn svg_to_data_uri(svg: &str) -> String {
    let mut encoded = String::with_capacity(svg.len() + 32);
    for byte in svg.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(*byte as char);
            }
            _ => {
                encoded.push('%');
                const HEX: &[u8; 16] = b"0123456789ABCDEF";
                encoded.push(HEX[(byte >> 4) as usize] as char);
                encoded.push(HEX[(byte & 0x0f) as usize] as char);
            }
        }
    }
    format!("data:image/svg+xml;charset=utf-8,{encoded}")
}
