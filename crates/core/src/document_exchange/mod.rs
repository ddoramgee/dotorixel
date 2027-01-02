//! Validation and private reconstruction for experimental Document exchange B2 0.2.

mod compression;
mod json;
mod metadata;
mod reference_png;

use std::collections::HashMap;
use std::fmt;

use crate::Document;
use crate::canvas::PixelCanvas;
use crate::layer::{Cels, Layer, LayerKind};
use metadata::LayerContent;

const MIB: usize = 1024 * 1024;
const MAX_BYTES: usize = 64 * MIB;
const HEADER_SIZE: usize = 28;
const SIGNATURE: &[u8; 8] = b"DOTORIXL";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorFamily {
    WrongSignature,
    Unsupported,
    Malformed,
    InvalidDocument,
    ProfileExceeded,
    TemporaryResource,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ValidationStage {
    Header,
    Metadata,
    ReferencePng,
    Gzip,
    Reconstruction,
}

/// Bounded diagnostic data. Reasons are stable ASCII identifiers and contain no source text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ValidationError {
    pub stage: ValidationStage,
    pub family: ErrorFamily,
    pub reason: &'static str,
    /// Actual and maximum values for a fixed limit or working memory reservation.
    pub limit: Option<(u64, u64)>,
    /// Declared width and height when an axis exceeds the reader profile.
    pub dimensions: Option<(u32, u32)>,
}

impl fmt::Display for ValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}/{:?}: {}", self.stage, self.family, self.reason)?;
        if let Some((width, height)) = self.dimensions {
            write!(f, " [{width} × {height}]")?;
        }
        if let Some((actual, maximum)) = self.limit {
            write!(f, " ({actual} > {maximum})")?;
        }
        Ok(())
    }
}

impl std::error::Error for ValidationError {}

type Result<T> = std::result::Result<T, ValidationError>;

/// Operation budgets for the prototype. An adapter can supply the memory available
/// after accounting for the live workspace, future handoff and save headroom.
#[derive(Debug, Clone, Copy)]
pub struct ReadLimits {
    /// Includes the borrowed input since it stays live while reading.
    pub working_memory_bytes: usize,
    /// Cumulative decoded bytes of compressed PNG ancillary chunks.
    pub png_ancillary_bytes: usize,
    /// Maximum bytes charged for full-buffer comparisons on fingerprint matches.
    pub buffer_comparison_bytes: usize,
}

impl Default for ReadLimits {
    fn default() -> Self {
        Self {
            working_memory_bytes: usize::MAX,
            png_ancillary_bytes: MIB,
            buffer_comparison_bytes: MAX_BYTES,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LayerNameOrigin {
    Custom,
    AutomaticPixel(u32),
    AutomaticReference,
}

/// Complete, independently editable result of a successful read. The shell
/// supplies a new local identity when it publishes the candidate.
#[derive(Debug)]
pub struct DocumentCandidate {
    pub document: Document,
    pub name: String,
    pub untitled_number: Option<u32>,
    /// One entry per Document Layer in bottom-first order.
    pub layer_name_origins: Vec<LayerNameOrigin>,
    pub reference_png: Option<Vec<u8>>,
}

struct Stage<'a> {
    at: ValidationStage,
    limits: ReadLimits,
    should_cancel: &'a dyn Fn() -> bool,
}

impl Stage<'_> {
    fn error(&self, family: ErrorFamily, reason: &'static str) -> ValidationError {
        ValidationError {
            stage: self.at,
            family,
            reason,
            limit: None,
            dimensions: None,
        }
    }

    fn malformed(&self, reason: &'static str) -> ValidationError {
        self.error(ErrorFamily::Malformed, reason)
    }

    fn invalid(&self, reason: &'static str) -> ValidationError {
        self.error(ErrorFamily::InvalidDocument, reason)
    }

    fn capped(&self, actual: u64, maximum: u64, reason: &'static str) -> Result<()> {
        if actual > maximum {
            return Err(ValidationError {
                limit: Some((actual, maximum)),
                ..self.error(ErrorFamily::ProfileExceeded, reason)
            });
        }
        Ok(())
    }

    fn reserve(&self, concurrent: &[usize]) -> Result<()> {
        let actual = concurrent
            .iter()
            .try_fold(0usize, |total, &bytes| total.checked_add(bytes));
        let maximum = self.limits.working_memory_bytes;
        match actual {
            Some(actual) if actual <= maximum => Ok(()),
            _ => Err(ValidationError {
                limit: Some((actual.map_or(u64::MAX, |n| n as u64), maximum as u64)),
                ..self.error(ErrorFamily::TemporaryResource, "working-memory")
            }),
        }
    }

    fn cap_axes(&self, width: u32, height: u32, maximum: u32, reason: &'static str) -> Result<()> {
        self.capped(width.max(height).into(), maximum.into(), reason)
            .map_err(|error| ValidationError {
                dimensions: Some((width, height)),
                ..error
            })
    }

    fn allocation_failed(&self) -> ValidationError {
        self.error(ErrorFamily::TemporaryResource, "allocation")
    }

    fn vec<T>(&self, capacity: usize) -> Result<Vec<T>> {
        let mut items = Vec::new();
        items
            .try_reserve_exact(capacity)
            .map_err(|_| self.allocation_failed())?;
        Ok(items)
    }

    fn bytes(&self, len: usize) -> Result<Vec<u8>> {
        let mut bytes = self.vec(len)?;
        bytes.resize(len, 0);
        Ok(bytes)
    }

    fn checkpoint(&self) -> Result<()> {
        if (self.should_cancel)() {
            return Err(self.error(ErrorFamily::Cancelled, "cancelled"));
        }
        Ok(())
    }
}

/// Read a complete immutable B2 0.2 file with the prototype defaults.
pub fn read_b2(bytes: &[u8]) -> Result<DocumentCandidate> {
    read_b2_with(bytes, ReadLimits::default(), || false)
}

/// Read one B2 0.2 file under operation budgets. Cancellation is polled
/// between bounded units of work and before returning the Document.
pub fn read_b2_with(
    bytes: &[u8],
    limits: ReadLimits,
    should_cancel: impl Fn() -> bool,
) -> Result<DocumentCandidate> {
    let mut stage = Stage {
        at: ValidationStage::Header,
        limits,
        should_cancel: &should_cancel,
    };
    stage.checkpoint()?;
    let sections = read_sections(bytes, &stage)?;
    stage.at = ValidationStage::Metadata;
    let metadata = metadata::read(sections.json, bytes.len(), &stage)?;

    stage.at = ValidationStage::ReferencePng;
    stage.checkpoint()?;
    let mut reference = reference_png::read(sections.png, &metadata, bytes.len(), &stage)?;

    stage.at = ValidationStage::Gzip;
    stage.checkpoint()?;
    let live = [
        bytes.len(),
        metadata.metadata_and_cel_map_bytes,
        metadata.reference_bytes,
    ];
    let pool = compression::read_gzip(sections.gzip, &metadata, &live, &stage)?;

    stage.at = ValidationStage::Reconstruction;
    stage.checkpoint()?;
    let mut layers = stage.vec(metadata.layers.len())?;
    let mut origins = stage.vec(metadata.layers.len())?;
    for layer in metadata.layers {
        let kind = match layer.content {
            LayerContent::Pixel(row) => {
                let mut cels = HashMap::new();
                cels.try_reserve(row.len())
                    .map_err(|_| stage.allocation_failed())?;
                for (frame, index) in metadata.frames.iter().zip(row) {
                    stage.checkpoint()?;
                    let pixels = match index {
                        None => stage.bytes(metadata.cel_bytes)?,
                        Some(index) => {
                            let start = index * metadata.cel_bytes;
                            let mut pixels = stage.vec(metadata.cel_bytes)?;
                            pixels.extend_from_slice(&pool[start..start + metadata.cel_bytes]);
                            pixels
                        }
                    };
                    let canvas = PixelCanvas::from_pixels(metadata.width, metadata.height, pixels)
                        .map_err(|_| stage.invalid("cel-dimensions"))?;
                    cels.insert(frame.id, canvas);
                }
                LayerKind::Pixel(Cels::from_frame_map(cels))
            }
            LayerContent::Reference(_) => LayerKind::Reference(
                reference
                    .take()
                    .ok_or_else(|| stage.invalid("png-presence"))?,
            ),
        };
        origins.push(layer.origin);
        layers.push(Layer {
            id: layer.id,
            name: layer.name,
            visible: layer.visible,
            opacity: layer.opacity,
            kind,
        });
    }
    let document = Document::from_grid(
        metadata.width,
        metadata.height,
        layers,
        metadata.active_layer,
        metadata.frames,
        metadata.active_frame,
        metadata.next_layer_number,
        false,
    )
    .map_err(|_| stage.invalid("document-grid"))?;
    drop(pool);

    let reference_png = if sections.png.is_empty() {
        None
    } else {
        let mut original = stage.vec(sections.png.len())?;
        for chunk in sections.png.chunks(compression::CHUNK_BYTES) {
            stage.checkpoint()?;
            original.extend_from_slice(chunk);
        }
        Some(original)
    };
    stage.checkpoint()?;
    Ok(DocumentCandidate {
        document,
        name: metadata.name,
        untitled_number: metadata.untitled_number,
        layer_name_origins: origins,
        reference_png,
    })
}

fn reserve_pixel_work(
    input_bytes: usize,
    encoded_png_bytes: usize,
    metadata: &metadata::Metadata,
    stage: &Stage<'_>,
) -> Result<()> {
    let live = [
        input_bytes,
        metadata.metadata_and_cel_map_bytes,
        metadata.reference_bytes,
    ];
    let cel_pool_during_reconstruction = metadata.inflated_bytes;
    stage.reserve(&[
        live[0],
        live[1],
        live[2],
        cel_pool_during_reconstruction,
        compression::pool_workspace(metadata),
    ])?;
    let png_copy_after_pool_release = encoded_png_bytes;
    let peak_bytes_alongside_logical_grid =
        cel_pool_during_reconstruction.max(png_copy_after_pool_release);
    stage.reserve(&[
        live[0],
        live[1],
        live[2],
        metadata.logical_bytes,
        peak_bytes_alongside_logical_grid,
    ])
}

struct Sections<'a> {
    json: &'a [u8],
    png: &'a [u8],
    gzip: &'a [u8],
}

fn read_sections<'a>(bytes: &'a [u8], stage: &Stage<'_>) -> Result<Sections<'a>> {
    if !bytes.starts_with(SIGNATURE) {
        return Err(stage.error(ErrorFamily::WrongSignature, "signature"));
    }
    let version = bytes
        .get(8..12)
        .ok_or_else(|| stage.malformed("header-length"))?;
    if version != [0, 0, 2, 0] {
        return Err(stage.error(ErrorFamily::Unsupported, "version"));
    }
    let header = bytes
        .get(..HEADER_SIZE)
        .ok_or_else(|| stage.malformed("header-length"))?;
    let json = u64::from(little_u32(&header[12..16]));
    let png = u64::from(little_u32(&header[16..20]));
    let gzip = u64::from(little_u32(&header[20..24]));
    if json == 0 {
        return Err(stage.malformed("empty-json"));
    }
    if gzip == 0 {
        return Err(stage.malformed("empty-gzip"));
    }
    stage.capped(json, MIB as u64, "json-byte-limit")?;
    stage.capped(png, (32 * MIB) as u64, "png-encoded-limit")?;
    let total = HEADER_SIZE as u64 + json + png + gzip;
    stage.capped(
        total.max(bytes.len() as u64),
        MAX_BYTES as u64,
        "encoded-limit",
    )?;
    if total != bytes.len() as u64 {
        return Err(stage.malformed("section-length"));
    }
    let json_end = HEADER_SIZE + json as usize;
    let png_end = json_end + png as usize;
    let sections = Sections {
        json: &bytes[HEADER_SIZE..json_end],
        png: &bytes[json_end..png_end],
        gzip: &bytes[png_end..],
    };
    let mut crc = crc32fast::Hasher::new();
    crc.update(&header[..24]);
    crc.update(sections.json);
    if crc.finalize() != little_u32(&header[24..28]) {
        return Err(stage.malformed("header-json-checksum"));
    }
    Ok(sections)
}

fn little_u32(bytes: &[u8]) -> u32 {
    u32::from_le_bytes(bytes.try_into().expect("four-byte field"))
}
