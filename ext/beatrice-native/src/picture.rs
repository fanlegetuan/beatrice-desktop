//! Pictures of the user made into avatars: turned upright, cut to a square and made small. Bitmaps from the clipboard made into PNGs.
//! Large ones made small for the model that is to look at them.
//!
//! Upstream: `components/avatar/AvatarCropDialog.tsx`, which has the canvas of a web page for it.

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::imageops::FilterType;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};

/// Larger ones are refused instead of filling the memory.
const MAX_SIDE: u32 = 12_000;

pub(crate) fn decode(bytes: &[u8]) -> Result<DynamicImage, String> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| error.to_string())?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    reader.limits(limits);
    let bitmap = reader.format() == Some(ImageFormat::Bmp);
    let mut decoder = reader.into_decoder().map_err(|error| error.to_string())?;
    let turned = decoder.orientation().map_err(|error| error.to_string())?;
    let mut picture = DynamicImage::from_decoder(decoder).map_err(|error| error.to_string())?;
    picture.apply_orientation(turned);
    if bitmap {
        fill_empty_alpha(&mut picture);
    }
    Ok(picture)
}

/// Windows leaves the alpha of a screenshot at zero: it is not meant to be seen through.
fn fill_empty_alpha(picture: &mut DynamicImage) {
    if let DynamicImage::ImageRgba8(pixels) = picture
        && pixels.pixels().all(|pixel| pixel.0[3] == 0)
    {
        for pixel in pixels.pixels_mut() {
            pixel.0[3] = 255;
        }
    }
}

pub(crate) fn png(picture: &DynamicImage) -> Result<Vec<u8>, String> {
    // A third of the size of the fastest way for a tenth of a second more: a screenshot has yet to be sent.
    let mut out = Vec::new();
    picture
        .write_with_encoder(PngEncoder::new_with_quality(&mut out, CompressionType::Level(2), PngFilter::Sub))
        .map_err(|error| error.to_string())?;
    Ok(out)
}

const MAX_OUTPUT_SIDE: u32 = 4096;

/// As a model looks at it: no side longer than `side`, as a JPEG, or as a PNG where something can be seen through.
/// Upstream: `maker-core/agents/shared/image-resizer.ts`.
pub fn for_model(bytes: &[u8], side: u32) -> Result<Vec<u8>, String> {
    let side = side.clamp(1, MAX_OUTPUT_SIDE);
    let mut picture = decode(bytes)?;
    if picture.width() > side || picture.height() > side {
        picture = picture.resize(side, side, FilterType::CatmullRom);
    }
    let see_through = picture.color().has_alpha() && picture.to_rgba8().pixels().any(|pixel| pixel.0[3] < 255);
    if see_through {
        return png(&picture);
    }
    let mut out = Vec::new();
    DynamicImage::ImageRgb8(picture.into_rgb8())
        .write_with_encoder(JpegEncoder::new_with_quality(&mut out, 85))
        .map_err(|error| error.to_string())?;
    Ok(out)
}

/// The picture upright, as a PNG that fits into a square of `side`; a small one keeps its size.
pub fn upright(bytes: &[u8], side: u32) -> Result<Vec<u8>, String> {
    let side = side.clamp(1, MAX_OUTPUT_SIDE);
    let picture = decode(bytes)?;
    if picture.width() <= side && picture.height() <= side {
        return png(&picture);
    }
    png(&picture.resize(side, side, FilterType::Triangle))
}

/// The square at `x`, `y` with `length`, in pixels of the picture, as a PNG of `side`.
pub fn square(bytes: &[u8], x: f64, y: f64, length: f64, side: u32) -> Result<Vec<u8>, String> {
    if side == 0 || side > MAX_OUTPUT_SIDE {
        return Err(format!("invalid target side {side} (must be 1..={MAX_OUTPUT_SIDE})"));
    }
    let picture = decode(bytes)?;
    let shortest = picture.width().min(picture.height());
    let length = (length.round() as u32).clamp(1, shortest);
    let x = (x.round().max(0.0) as u32).min(picture.width() - length);
    let y = (y.round().max(0.0) as u32).min(picture.height() - length);
    let cut = picture.crop_imm(x, y, length, length);
    png(&cut.resize_exact(side, side, FilterType::Lanczos3))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    fn halves() -> Vec<u8> {
        let picture = RgbaImage::from_fn(300, 100, |x, _| {
            if x < 200 { Rgba([255, 0, 0, 255]) } else { Rgba([0, 0, 255, 0]) }
        });
        png(&DynamicImage::ImageRgba8(picture)).unwrap()
    }

    #[test]
    fn a_model_gets_a_small_picture_that_shows_what_can_be_seen_through() {
        let wide = png(&DynamicImage::ImageRgba8(RgbaImage::from_pixel(400, 100, Rgba([10, 20, 30, 255])))).unwrap();
        let small = for_model(&wide, 200).unwrap();
        assert!(small.starts_with(&[0xff, 0xd8, 0xff]));
        let small = decode(&small).unwrap();
        assert_eq!((small.width(), small.height()), (200, 50));

        let glass = png(&DynamicImage::ImageRgba8(RgbaImage::from_pixel(20, 20, Rgba([10, 20, 30, 90])))).unwrap();
        let kept = for_model(&glass, 200).unwrap();
        assert!(kept.starts_with(b"\x89PNG"));
        assert_eq!(decode(&kept).unwrap().width(), 20);
    }

    #[test]
    fn the_chosen_square_is_what_is_left() {
        let left = decode(&square(&halves(), 0.0, 0.0, 100.0, 128).unwrap()).unwrap().to_rgba8();
        assert_eq!((left.width(), left.height()), (128, 128));
        assert_eq!(left.get_pixel(64, 64), &Rgba([255, 0, 0, 255]));
        // Past the edge it is moved back in, and transparent stays transparent.
        let right = decode(&square(&halves(), 999.0, -5.0, 900.0, 16).unwrap()).unwrap().to_rgba8();
        assert_eq!(right.get_pixel(8, 8)[3], 0);
    }

    #[test]
    fn a_bitmap_is_only_seen_through_where_it_says_so() {
        let shown = |alphas: [u8; 2]| {
            let picture = RgbaImage::from_fn(2, 1, |x, _| Rgba([10, 20, 30, alphas[x as usize]]));
            let mut bitmap = Cursor::new(Vec::new());
            DynamicImage::ImageRgba8(picture)
                .write_to(&mut bitmap, ImageFormat::Bmp)
                .unwrap();
            let png = upright(bitmap.get_ref(), 100).unwrap();
            decode(&png).unwrap().to_rgba8().into_raw()
        };
        assert_eq!(shown([0, 0]), [10, 20, 30, 255, 10, 20, 30, 255]);
        assert_eq!(shown([0, 200])[3], 0);
    }

    #[test]
    fn large_pictures_become_smaller_and_others_are_refused() {
        let small = decode(&upright(&halves(), 150).unwrap()).unwrap();
        assert_eq!((small.width(), small.height()), (150, 50));
        assert!(upright(b"no picture at all", 100).is_err());
        assert!(square(&halves(), 0.0, 0.0, 100.0, 0).is_err());
        assert!(square(&halves(), 0.0, 0.0, 100.0, MAX_OUTPUT_SIDE + 1).is_err());
    }
}
