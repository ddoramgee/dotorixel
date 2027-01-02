//! Experimental B2 intake. No access to a workspace or published document.
use super::{AppleDocument, LayerKind, Uuid};
use dotorixel_core::document_exchange::{
    ErrorFamily, LayerNameOrigin, ReadLimits, ValidationError, ValidationStage, read_b2_with,
};
use std::collections::HashMap;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};

#[derive(Debug, uniffi::Enum)]
pub enum B2ErrorFamily {
    WrongSignature,
    Unsupported,
    Malformed,
    InvalidDocument,
    ProfileExceeded,
    TemporaryResource,
    Cancelled,
}

impl From<ErrorFamily> for B2ErrorFamily {
    fn from(value: ErrorFamily) -> Self {
        match value {
            ErrorFamily::WrongSignature => Self::WrongSignature,
            ErrorFamily::Unsupported => Self::Unsupported,
            ErrorFamily::Malformed => Self::Malformed,
            ErrorFamily::InvalidDocument => Self::InvalidDocument,
            ErrorFamily::ProfileExceeded => Self::ProfileExceeded,
            ErrorFamily::TemporaryResource => Self::TemporaryResource,
            ErrorFamily::Cancelled => Self::Cancelled,
        }
    }
}

#[derive(Debug, uniffi::Enum)]
pub enum B2ValidationStage {
    Header,
    Metadata,
    ReferencePng,
    Gzip,
    Reconstruction,
}

impl From<ValidationStage> for B2ValidationStage {
    fn from(value: ValidationStage) -> Self {
        match value {
            ValidationStage::Header => Self::Header,
            ValidationStage::Metadata => Self::Metadata,
            ValidationStage::ReferencePng => Self::ReferencePng,
            ValidationStage::Gzip => Self::Gzip,
            ValidationStage::Reconstruction => Self::Reconstruction,
        }
    }
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum B2Error {
    #[error("{stage:?}/{family:?}: {reason}")]
    Validation {
        family: B2ErrorFamily,
        stage: B2ValidationStage,
        reason: String,
        actual: Option<u64>,
        maximum: Option<u64>,
        width: Option<u32>,
        height: Option<u32>,
    },
    #[error("Layer naming provenance does not match the document")]
    InconsistentOrigins,
}

impl From<ValidationError> for B2Error {
    fn from(e: ValidationError) -> Self {
        Self::Validation {
            family: e.family.into(),
            stage: e.stage.into(),
            reason: e.reason.into(),
            actual: e.limit.map(|v| v.0),
            maximum: e.limit.map(|v| v.1),
            width: e.dimensions.map(|v| v.0),
            height: e.dimensions.map(|v| v.1),
        }
    }
}

#[derive(uniffi::Enum)]
pub enum B2NameOrigin {
    Custom,
    Pixel { number: u32 },
    Reference,
}

#[derive(uniffi::Record)]
pub struct B2Candidate {
    pub document: Arc<AppleDocument>,
    pub name: String,
    pub untitled_number: Option<u32>,
    pub origins: HashMap<String, B2NameOrigin>,
    pub reference_png: Option<Vec<u8>>,
}

const MAX_INPUT: u64 = 64 * 1024 * 1024;

#[derive(uniffi::Object)]
pub struct B2Input {
    bytes: Mutex<Vec<u8>>,
    cancelled: AtomicBool,
    working_bytes: u64,
}

#[uniffi::export]
impl B2Input {
    #[uniffi::constructor]
    fn new(working_bytes: u64) -> Self {
        Self {
            bytes: Mutex::default(),
            cancelled: AtomicBool::new(false),
            working_bytes,
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }

    fn append(&self, chunk: Vec<u8>) -> Result<(), B2Error> {
        let mut bytes = self.bytes.lock().unwrap();
        let size = (bytes.len() + chunk.len()) as u64;
        let error = |family, reason, limit| ValidationError {
            family,
            stage: ValidationStage::Header,
            reason,
            limit,
            dimensions: None,
        };
        if size > MAX_INPUT {
            return Err(error(
                ErrorFamily::ProfileExceeded,
                "encoded-limit",
                Some((size, MAX_INPUT)),
            )
            .into());
        }
        if size > self.working_bytes {
            return Err(error(
                ErrorFamily::TemporaryResource,
                "working-memory",
                Some((size, self.working_bytes)),
            )
            .into());
        }
        bytes
            .try_reserve_exact(chunk.len())
            .map_err(|_| error(ErrorFamily::TemporaryResource, "allocation", None))?;
        bytes.extend(chunk);
        Ok(())
    }

    fn finish(&self) -> Result<B2Candidate, B2Error> {
        let bytes = std::mem::take(&mut *self.bytes.lock().unwrap());
        let limits = ReadLimits {
            working_memory_bytes: self.working_bytes as usize,
            ..Default::default()
        };
        let candidate = read_b2_with(&bytes, limits, || self.cancelled.load(Ordering::Relaxed))?;
        drop(bytes);
        let layers = candidate.document.layers();
        if layers.len() != candidate.layer_name_origins.len() {
            return Err(B2Error::InconsistentOrigins);
        }
        let mut origins = HashMap::new();
        for (layer, origin) in layers.iter().zip(candidate.layer_name_origins) {
            let marker = match (&layer.kind, origin) {
                (_, LayerNameOrigin::Custom) => B2NameOrigin::Custom,
                (LayerKind::Pixel(_), LayerNameOrigin::AutomaticPixel(number)) => {
                    B2NameOrigin::Pixel { number }
                }
                (LayerKind::Reference(_), LayerNameOrigin::AutomaticReference) => {
                    B2NameOrigin::Reference
                }
                _ => return Err(B2Error::InconsistentOrigins),
            };
            if origins.insert(layer.id.to_string(), marker).is_some() {
                return Err(B2Error::InconsistentOrigins);
            }
        }
        Ok(B2Candidate {
            document: Arc::new(AppleDocument {
                inner: Mutex::new(candidate.document),
            }),
            name: candidate.name,
            untitled_number: candidate.untitled_number,
            origins,
            reference_png: candidate.reference_png,
        })
    }
}

#[uniffi::export]
impl AppleDocument {
    fn layer_opacity_at(&self, stack_index: u64) -> Option<f32> {
        self.inner
            .lock()
            .unwrap()
            .layers()
            .get(stack_index as usize)
            .map(|layer| layer.opacity)
    }

    fn cel_pixels_at(&self, stack_index: u64, frame_id: String) -> Option<Vec<u8>> {
        let id = Uuid::parse_str(&frame_id).ok()?;
        self.inner
            .lock()
            .unwrap()
            .cel_pixels_at(stack_index as usize, id)
            .map(<[u8]>::to_vec)
    }
}
