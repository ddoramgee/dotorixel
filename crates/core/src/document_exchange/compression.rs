use std::hash::{DefaultHasher, Hasher};

use miniz_oxide::inflate::stream::{InflateState, inflate};
use miniz_oxide::{DataFormat, MZError, MZFlush, MZStatus};

use super::metadata::Metadata;
use super::{Result, Stage, little_u32};

pub(super) const CHUNK_BYTES: usize = 32 * 1024;
const INFLATE_STATE_BYTES: usize = size_of::<InflateState>();
const INFLATE_INITIALIZER_BYTES: usize = INFLATE_STATE_BYTES;
pub(super) const INFLATE_WORKSPACE: usize =
    INFLATE_STATE_BYTES + INFLATE_INITIALIZER_BYTES + CHUNK_BYTES;

pub(super) struct Inflater {
    decoder: Vec<InflateState>,
    done: bool,
}

impl Inflater {
    pub fn new(format: DataFormat, stage: &Stage<'_>) -> Result<Self> {
        // Box::try_new is unstable. A one-element Vec gives the fixed
        // decoder state a fallible heap allocation on stable Rust.
        let mut decoder = stage.vec(1)?;
        decoder.push(InflateState::new(format));
        Ok(Self {
            decoder,
            done: false,
        })
    }

    pub fn feed(
        &mut self,
        mut input: &[u8],
        remaining: &mut usize,
        stage: &Stage<'_>,
        codec_error: &'static str,
        surplus: super::ValidationError,
        mut consume: impl FnMut(&[u8]) -> Result<()>,
    ) -> Result<usize> {
        let start_len = input.len();
        let mut scratch = [0; CHUNK_BYTES];
        while !self.done {
            stage.checkpoint()?;
            let remaining_with_surplus_probe = remaining.saturating_add(1);
            let output_len = remaining_with_surplus_probe.min(scratch.len());
            let result = inflate(
                &mut self.decoder[0],
                &input[..input.len().min(CHUNK_BYTES)],
                &mut scratch[..output_len],
                MZFlush::None,
            );
            let used = result.bytes_consumed;
            let produced = result.bytes_written;
            if produced > *remaining {
                return Err(surplus);
            }
            self.done = match result.status {
                Ok(MZStatus::StreamEnd) => true,
                Ok(_) | Err(MZError::Buf) => false,
                Err(_) => return Err(stage.malformed(codec_error)),
            };
            *remaining -= produced;
            consume(&scratch[..produced])?;
            input = &input[used..];
            if used == 0 && produced == 0 {
                break;
            }
        }
        Ok(start_len - input.len())
    }

    pub fn is_done(&self) -> bool {
        self.done
    }
}

pub(super) fn read_gzip(
    data: &[u8],
    metadata: &Metadata,
    live: &[usize; 3],
    stage: &Stage<'_>,
) -> Result<Vec<u8>> {
    inflate_gzip(data, metadata, live, stage, |bytes| {
        let mut hasher = DefaultHasher::new();
        hasher.write(bytes);
        hasher.finish()
    })
}

pub(super) fn pool_workspace(metadata: &Metadata) -> usize {
    INFLATE_WORKSPACE + (metadata.inflated_bytes / metadata.cel_bytes) * size_of::<(u64, usize)>()
}

fn inflate_gzip(
    data: &[u8],
    metadata: &Metadata,
    live: &[usize; 3],
    stage: &Stage<'_>,
    fingerprint: impl Fn(&[u8]) -> u64,
) -> Result<Vec<u8>> {
    let start = gzip_header(data, stage)?;
    let mut remaining = metadata.inflated_bytes;
    let records = remaining / metadata.cel_bytes;
    stage.reserve(&[
        live[0],
        live[1],
        live[2],
        remaining,
        pool_workspace(metadata),
    ])?;
    let mut pool = stage.vec::<u8>(remaining)?;
    let mut by_fingerprint = stage.vec::<(u64, usize)>(records)?;
    let mut comparison_bytes = 0u64;
    let mut checked = 0;
    let mut crc = crc32fast::Hasher::new();
    let mut inflater = Inflater::new(DataFormat::Raw, stage)?;
    let used = inflater.feed(
        &data[start..],
        &mut remaining,
        stage,
        "gzip-truncated",
        stage.malformed("inflate-surplus"),
        |output| {
            crc.update(output);
            pool.extend_from_slice(output);
            while pool.len() - checked >= metadata.cel_bytes {
                let current = &pool[checked..checked + metadata.cel_bytes];
                if current.iter().all(|&byte| byte == 0) {
                    return Err(stage.invalid("stored-zero"));
                }
                let hash = fingerprint(current);
                let first = by_fingerprint.partition_point(|&(other, _)| other < hash);
                for &(_, offset) in by_fingerprint[first..]
                    .iter()
                    .take_while(|&&(other, _)| other == hash)
                {
                    stage.checkpoint()?;
                    comparison_bytes += metadata.cel_bytes as u64;
                    stage.capped(
                        comparison_bytes,
                        stage.limits.buffer_comparison_bytes as u64,
                        "buffer-comparison-work",
                    )?;
                    if current == &pool[offset..offset + metadata.cel_bytes] {
                        return Err(stage.invalid("duplicate-buffer"));
                    }
                }
                by_fingerprint.insert(first, (hash, checked));
                checked += metadata.cel_bytes;
            }
            Ok(())
        },
    )?;
    let trailer = &data[start + used..];
    if !inflater.is_done() || trailer.len() < 8 {
        return Err(stage.malformed("gzip-truncated"));
    }
    if little_u32(&trailer[..4]) != crc.finalize() {
        return Err(stage.malformed("gzip-crc"));
    }
    if little_u32(&trailer[4..8]) != pool.len() as u32 {
        return Err(stage.malformed("gzip-isize"));
    }
    if trailer.len() != 8 {
        return Err(stage.malformed("gzip-trailing"));
    }
    if remaining != 0 {
        return Err(stage.malformed("inflate-short"));
    }
    Ok(pool)
}

fn gzip_header(data: &[u8], stage: &Stage<'_>) -> Result<usize> {
    const MAX_HEADER: usize = 64 * 1024;
    if data.len() < 10 || !data.starts_with(&[0x1f, 0x8b, 8]) || data[3] & 0xe0 != 0 {
        return Err(stage.malformed("gzip-header"));
    }
    let flags = data[3];
    let mut end = 10;
    if flags & 4 != 0 {
        let len = data
            .get(end..end + 2)
            .ok_or_else(|| stage.malformed("gzip-header"))?;
        end += 2 + usize::from(u16::from_le_bytes([len[0], len[1]]));
    }
    for flag in [8, 16] {
        if flags & flag == 0 {
            continue;
        }
        stage.capped((end + 1) as u64, MAX_HEADER as u64, "gzip-header-limit")?;
        let field = data
            .get(end..data.len().min(MAX_HEADER))
            .ok_or_else(|| stage.malformed("gzip-header"))?;
        let Some(len) = field.iter().position(|&byte| byte == 0) else {
            stage.capped(
                (data.len().min(MAX_HEADER + 1)) as u64,
                MAX_HEADER as u64,
                "gzip-header-limit",
            )?;
            return Err(stage.malformed("gzip-header"));
        };
        end += len + 1;
    }
    let checksum_end = end + if flags & 2 == 0 { 0 } else { 2 };
    stage.capped(checksum_end as u64, MAX_HEADER as u64, "gzip-header-limit")?;
    if checksum_end > data.len() {
        return Err(stage.malformed("gzip-header"));
    }
    if flags & 2 != 0
        && (crc32fast::hash(&data[..end]) as u16).to_le_bytes() != data[end..checksum_end]
    {
        return Err(stage.malformed("gzip-header"));
    }
    Ok(checksum_end)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document_exchange::{
        ErrorFamily, ReadLimits, ValidationStage, metadata, read_sections,
    };

    #[test]
    fn equal_fingerprints_require_full_comparison_and_charge_the_work() {
        let bytes =
            include_bytes!("../../../../fixtures/document-exchange/b2-0.2/samples/shared.b2");
        let mut stage = Stage {
            at: ValidationStage::Metadata,
            limits: ReadLimits::default(),
            should_cancel: &|| false,
        };
        let sections = read_sections(bytes, &stage).unwrap();
        let metadata = metadata::read(sections.json, bytes.len(), &stage).unwrap();
        stage.at = ValidationStage::Gzip;
        let live = [bytes.len(), metadata.metadata_and_cel_map_bytes, 0];
        let read = |budget| {
            let stage = Stage {
                limits: ReadLimits {
                    buffer_comparison_bytes: budget,
                    ..stage.limits
                },
                ..stage
            };
            inflate_gzip(sections.gzip, &metadata, &live, &stage, |_| 0)
        };
        assert_eq!(read(4).unwrap(), [7, 0, 0, 0, 8, 0, 0, 0]);
        let error = read(3).unwrap_err();
        assert_eq!(error.family, ErrorFamily::ProfileExceeded);
        assert_eq!(error.reason, "buffer-comparison-work");
        assert_eq!(error.limit, Some((4, 3)));
    }
}
