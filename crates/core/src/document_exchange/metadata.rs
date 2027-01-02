use uuid::Uuid;

use crate::{Frame, ReferencePlacement, canvas::PixelCanvas};

use super::json::{self, Value};
use super::{ErrorFamily, LayerNameOrigin, MAX_BYTES, Result, Stage};

const DOCUMENT_FIELDS: &[&str] = &[
    "name",
    "untitledNumber",
    "width",
    "height",
    "activeLayerId",
    "activeFrameId",
    "nextLayerNumber",
    "layers",
    "frames",
    "bufferCount",
];
const LAYER_FIELDS: &[&str] = &["id", "kind", "name", "automatic", "visible", "opacity"];

pub(super) struct Metadata {
    pub width: u32,
    pub height: u32,
    pub name: String,
    pub untitled_number: Option<u32>,
    pub active_layer: Uuid,
    pub active_frame: Uuid,
    pub next_layer_number: u32,
    pub layers: Vec<LayerMetadata>,
    pub frames: Vec<Frame>,
    pub cel_bytes: usize,
    pub logical_bytes: usize,
    pub inflated_bytes: usize,
    pub reference_bytes: usize,
    /// Upper bound for metadata, Cel maps and other reconstruction tables.
    pub working_bytes: usize,
}

pub(super) struct LayerMetadata {
    pub id: Uuid,
    pub name: String,
    pub origin: LayerNameOrigin,
    pub visible: bool,
    pub opacity: f32,
    pub content: LayerContent,
}

pub(super) enum LayerContent {
    Pixel(Vec<Option<usize>>),
    Reference(Reference),
}

pub(super) struct Reference {
    pub width: u32,
    pub height: u32,
    pub placement: ReferencePlacement,
}

impl Metadata {
    pub fn reference(&self) -> Option<&Reference> {
        match &self.layers[0].content {
            LayerContent::Reference(reference) => Some(reference),
            LayerContent::Pixel(_) => None,
        }
    }
}

pub(super) fn read(raw: &[u8], input_bytes: usize, stage: &Stage<'_>) -> Result<Metadata> {
    let (root, parse_bytes) = json::parse(raw, input_bytes, stage)?;
    let root = Object::new(&root, DOCUMENT_FIELDS, &[], stage)?;
    let width = root.integer("width", 1, "dimension-value")?;
    let height = root.integer("height", 1, "dimension-value")?;
    stage.cap_axes(width, height, PixelCanvas::MAX_DIMENSION, "axis-limit")?;
    let untitled_number = optional_integer(root.get("untitledNumber"), 1, "untitled-value", stage)?;
    let raw_frames = array(root.get("frames"), stage)?;
    let raw_layers = array(root.get("layers"), stage)?;
    if raw_frames.is_empty() {
        return Err(stage.invalid("empty-frames"));
    }
    if raw_layers.is_empty() {
        return Err(stage.invalid("empty-layer-stack"));
    }
    stage.capped(raw_frames.len() as u64, 512, "frame-limit")?;

    // Keep names, typed rows, Frame data and fallible hash-map reservations
    // in the bound. The parse tree is released before any pixel allocation.
    let structure_bytes = raw.len() + 256 * (raw_frames.len() + raw_layers.len());
    stage.reserve(&[input_bytes, parse_bytes, structure_bytes])?;
    let name = read_name(root.get("name"), stage)?;
    let mut frames = stage.vec(raw_frames.len())?;
    for frame in raw_frames {
        let frame = Object::new(frame, &["id", "durationMs"], &[], stage)?;
        let duration_ms = frame.integer("durationMs", 1, "duration-value")?;
        stage.capped(duration_ms.into(), 60_000, "duration-limit")?;
        let id = identity(frame.get("id"), stage)?;
        if frames.iter().any(|prior: &Frame| prior.id == id) {
            return Err(stage.invalid("duplicate-id"));
        }
        frames.push(Frame { id, duration_ms });
    }
    let active_frame = identity(root.get("activeFrameId"), stage)?;
    if !frames.iter().any(|frame| frame.id == active_frame) {
        return Err(stage.invalid("active-frame"));
    }

    let mut layers = stage.vec(raw_layers.len())?;
    let mut pixel_rows = stage.vec(raw_layers.len())?;
    let mut reference_metadata = None;
    let mut highest_automatic = 0;
    for raw_layer in raw_layers {
        stage.checkpoint()?;
        if !matches!(raw_layer, Value::Object(_)) {
            return Err(stage.malformed("wrong-type"));
        }
        let kind = raw_layer
            .get("kind")
            .ok_or_else(|| stage.malformed("missing-field"))?;
        let is_reference = match string(kind, stage)? {
            "pixel" => false,
            "reference" => true,
            _ => return Err(stage.error(ErrorFamily::Unsupported, "unknown-kind")),
        };
        if is_reference && raw_layer.get("cels").is_some() {
            return Err(stage.invalid("reference-cels"));
        }
        let extra: &[&str] = if is_reference {
            &["naturalWidth", "naturalHeight", "placement"]
        } else {
            &["cels"]
        };
        let layer = Object::new(raw_layer, LAYER_FIELDS, extra, stage)?;
        let name = read_name(layer.get("name"), stage)?;
        let Value::Bool(visible) = layer.get("visible") else {
            return Err(stage.malformed("wrong-type"));
        };
        let opacity = number(layer.get("opacity"), stage)?;
        let decimal = Decimal::new(opacity);
        if !decimal.is_zero() && (decimal.is_negative || decimal.exceeds_one()) {
            return Err(stage.invalid("opacity-value"));
        }
        let opacity = float(opacity);
        let origin = match (is_reference, layer.get("automatic")) {
            (_, Value::Null) => LayerNameOrigin::Custom,
            (true, Value::Bool(true)) => LayerNameOrigin::AutomaticReference,
            (false, value @ Value::Number(_)) => {
                let number = integer(value, 1, "automatic-number", stage)?;
                highest_automatic = highest_automatic.max(number);
                LayerNameOrigin::AutomaticPixel(number)
            }
            (_, Value::Bool(_) | Value::Number(_)) => return Err(stage.invalid("automatic-kind")),
            _ => return Err(stage.malformed("wrong-type")),
        };
        let id = identity(layer.get("id"), stage)?;
        if layers.iter().any(|prior: &LayerMetadata| prior.id == id) {
            return Err(stage.invalid("duplicate-id"));
        }
        if is_reference {
            if reference_metadata.is_some() {
                return Err(stage.invalid("reference-count"));
            }
            reference_metadata = Some((layers.len(), layer));
        } else {
            pixel_rows.push((layers.len(), layer.get("cels")));
            stage.capped(pixel_rows.len() as u64, 64, "layer-limit")?;
        }
        layers.push(LayerMetadata {
            id,
            name,
            origin,
            visible: *visible,
            opacity,
            content: LayerContent::Pixel(Vec::new()),
        });
    }
    let active_layer = identity(root.get("activeLayerId"), stage)?;
    if !layers.iter().any(|layer| layer.id == active_layer) {
        return Err(stage.invalid("active-layer"));
    }
    let reference_bytes = if let Some((index, layer)) = reference_metadata {
        if index != 0 {
            return Err(stage.invalid("reference-order"));
        }
        let reference = read_reference(layer, stage)?;
        let bytes = reference.width as usize * reference.height as usize * 4;
        layers[0].content = LayerContent::Reference(reference);
        bytes
    } else {
        0
    };

    let next_layer_number = root.integer("nextLayerNumber", 1, "counter-value")?;
    if next_layer_number <= highest_automatic {
        return Err(stage.invalid("counter-reuse"));
    }
    stage.capped(
        next_layer_number.into(),
        (u32::MAX - 1).into(),
        "counter-exhausted",
    )?;
    // Products are widened after the preceding dimensional and count checks.
    let cel_bytes = u64::from(width) * u64::from(height) * 4;
    let logical_cels = (pixel_rows.len() as u64) * (frames.len() as u64);
    stage.capped(logical_cels, 4096, "cel-limit")?;
    let logical_bytes = logical_cels * cel_bytes;
    stage.capped(logical_bytes, MAX_BYTES as u64, "logical-byte-limit")?;
    let buffer_count = root.integer("bufferCount", 0, "buffer-count")? as u64;
    if buffer_count > logical_cels {
        return Err(stage.invalid("buffer-count"));
    }
    let inflated_bytes = buffer_count * cel_bytes;
    stage.capped(inflated_bytes, MAX_BYTES as u64, "inflated-byte-limit")?;
    let working_bytes = structure_bytes + 256 * logical_cels as usize;
    stage.reserve(&[input_bytes, parse_bytes, working_bytes])?;
    let mut next = 0;
    for (index, cells) in pixel_rows {
        let cells = array(cells, stage)?;
        if cells.len() != frames.len() {
            return Err(stage.invalid("cel-count"));
        }
        let mut ids = stage.vec(cells.len())?;
        for cell in cells {
            let cell = Object::new(cell, &["frameId", "buffer"], &[], stage)?;
            let id = identity(cell.get("frameId"), stage)?;
            if ids.contains(&id) {
                return Err(stage.invalid("duplicate-cel"));
            }
            ids.push(id);
        }
        if ids.iter().zip(&frames).any(|(id, frame)| *id != frame.id) {
            return Err(stage.invalid("cel-order"));
        }
        let mut row = stage.vec(cells.len())?;
        for cell in cells {
            let buffer = optional_integer(
                cell.get("buffer").expect("checked fields"),
                0,
                "buffer-index",
                stage,
            )?;
            if let Some(buffer) = buffer {
                let buffer = u64::from(buffer);
                if buffer >= buffer_count {
                    return Err(stage.invalid("buffer-index"));
                }
                if buffer > next {
                    return Err(stage.invalid("buffer-order"));
                }
                if buffer == next {
                    next += 1;
                }
            }
            row.push(buffer.map(|index| index as usize));
        }
        layers[index].content = LayerContent::Pixel(row);
    }
    if next != buffer_count {
        return Err(stage.invalid("unused-buffer"));
    }
    Ok(Metadata {
        width,
        height,
        name,
        untitled_number,
        active_layer,
        active_frame,
        next_layer_number,
        layers,
        frames,
        cel_bytes: cel_bytes as usize,
        logical_bytes: logical_bytes as usize,
        inflated_bytes: inflated_bytes as usize,
        reference_bytes,
        working_bytes,
    })
}

fn read_reference(layer: Object<'_, '_>, stage: &Stage<'_>) -> Result<Reference> {
    let width = layer.integer("naturalWidth", 1, "png-dimension-value")?;
    let height = layer.integer("naturalHeight", 1, "png-dimension-value")?;
    stage.cap_axes(width, height, 8192, "png-axis-limit")?;
    stage.capped(
        u64::from(width) * u64::from(height),
        16_777_216,
        "png-area-limit",
    )?;
    let placement = Object::new(
        layer.get("placement"),
        &["x", "y", "scale", "rotation"],
        &[],
        stage,
    )?;
    let rotation = placement.integer("rotation", 0, "placement-turn")?;
    if rotation > 3 {
        return Err(stage.invalid("placement-turn"));
    }
    let x = float(number(placement.get("x"), stage)?);
    let y = float(number(placement.get("y"), stage)?);
    let scale = float(number(placement.get("scale"), stage)?);
    if scale <= 0.0 {
        return Err(stage.invalid("placement-scale"));
    }
    let placement = ReferencePlacement::new(x, y, scale)
        .map_err(|_| stage.invalid("placement-geometry"))?
        .with_rotation(rotation as u8);
    let footprint = placement.footprint(width, height);
    if !footprint.max_x().is_finite()
        || !footprint.max_y().is_finite()
        || !(scale * width as f32).is_finite()
        || !(scale * height as f32).is_finite()
    {
        return Err(stage.invalid("placement-geometry"));
    }
    Ok(Reference {
        width,
        height,
        placement,
    })
}

struct Object<'a, 's> {
    value: &'a Value<'a>,
    stage: &'s Stage<'s>,
}

impl<'a, 's> Object<'a, 's> {
    fn new(
        value: &'a Value<'a>,
        common: &[&str],
        extra: &[&str],
        stage: &'s Stage<'s>,
    ) -> Result<Self> {
        let Value::Object(fields) = value else {
            return Err(stage.malformed("wrong-type"));
        };
        if common
            .iter()
            .chain(extra)
            .any(|key| value.get(key).is_none())
        {
            return Err(stage.malformed("missing-field"));
        }
        if fields.len() != common.len() + extra.len() {
            return Err(stage.error(ErrorFamily::Unsupported, "unknown-field"));
        }
        Ok(Self { value, stage })
    }

    fn get(&self, key: &str) -> &'a Value<'a> {
        self.value.get(key).expect("checked fields")
    }

    fn integer(&self, key: &str, min: u32, reason: &'static str) -> Result<u32> {
        integer(self.get(key), min, reason, self.stage)
    }
}

fn array<'a>(value: &'a Value<'a>, stage: &Stage<'_>) -> Result<&'a [Value<'a>]> {
    match value {
        Value::Array(items) => Ok(items),
        _ => Err(stage.malformed("wrong-type")),
    }
}

fn string<'a>(value: &'a Value<'a>, stage: &Stage<'_>) -> Result<&'a str> {
    match value {
        Value::String(text) => Ok(text),
        _ => Err(stage.malformed("wrong-type")),
    }
}

fn read_name(value: &Value<'_>, stage: &Stage<'_>) -> Result<String> {
    let name = string(value, stage)?;
    stage.capped(name.len() as u64, 1024, "name-limit")?;
    let mut owned = String::new();
    owned
        .try_reserve_exact(name.len())
        .map_err(|_| stage.allocation_failed())?;
    owned.push_str(name);
    Ok(owned)
}

fn identity(value: &Value<'_>, stage: &Stage<'_>) -> Result<Uuid> {
    Uuid::parse_str(string(value, stage)?).map_err(|_| stage.invalid("invalid-uuid"))
}

fn number<'a>(value: &'a Value<'a>, stage: &Stage<'_>) -> Result<&'a str> {
    match value {
        Value::Number(number) => Ok(number),
        _ => Err(stage.malformed("wrong-type")),
    }
}

fn integer(value: &Value<'_>, min: u32, reason: &'static str, stage: &Stage<'_>) -> Result<u32> {
    let token = number(value, stage)?;
    // Signed zero denotes zero but fractions and exponents have non-integer syntax.
    let parsed = if token == "-0" {
        Some(0)
    } else {
        token.parse::<u32>().ok()
    };
    parsed
        .filter(|&value| value >= min)
        .ok_or_else(|| stage.invalid(reason))
}

fn optional_integer(
    value: &Value<'_>,
    min: u32,
    reason: &'static str,
    stage: &Stage<'_>,
) -> Result<Option<u32>> {
    match value {
        Value::Null => Ok(None),
        value => integer(value, min, reason, stage).map(Some),
    }
}

fn float(token: &str) -> f32 {
    token.parse().expect("checked number syntax")
}

/// Decimal magnitude, normalized without allocating or rounding. Only the
/// comparisons against zero and one are needed for the opacity contract.
struct Decimal {
    is_negative: bool,
    first_nonzero: Option<u8>,
    has_nonzero_tail: bool,
    first_nonzero_power: i64,
}

impl Decimal {
    fn new(token: &str) -> Self {
        let is_negative = token.starts_with('-');
        let unsigned = token.trim_start_matches('-');
        let (mantissa, exponent) = unsigned.split_once(['e', 'E']).unwrap_or((unsigned, "0"));
        let exponent = exponent.parse::<i64>().unwrap_or_else(|_| {
            if exponent.starts_with('-') {
                i64::MIN
            } else {
                i64::MAX
            }
        });
        let whole_digits = mantissa.find('.').unwrap_or(mantissa.len()) as i64;
        let mut digits = mantissa.bytes().filter(|&byte| byte != b'.').enumerate();
        let first = digits.find(|&(_, byte)| byte != b'0');
        let has_nonzero_tail = digits.any(|(_, byte)| byte != b'0');
        let first_nonzero_power = first.map_or(0, |(index, _)| {
            exponent.saturating_add(whole_digits - index as i64 - 1)
        });
        Self {
            is_negative,
            first_nonzero: first.map(|(_, digit)| digit),
            has_nonzero_tail,
            first_nonzero_power,
        }
    }

    fn is_zero(&self) -> bool {
        self.first_nonzero.is_none()
    }

    fn exceeds_one(&self) -> bool {
        self.first_nonzero_power > 0
            || (self.first_nonzero_power == 0
                && (self.first_nonzero.is_some_and(|digit| digit > b'1') || self.has_nonzero_tail))
    }
}
