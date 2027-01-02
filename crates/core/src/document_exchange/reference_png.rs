use miniz_oxide::DataFormat;

use crate::layer::ReferenceData;

use super::compression::{CHUNK_BYTES, INFLATE_WORKSPACE, Inflater};
use super::metadata::{Metadata, Reference};
use super::{ErrorFamily, Result, Stage};

const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
const MAX_CHUNKS: u64 = 100_000;

pub(super) fn read(
    bytes: &[u8],
    metadata: &Metadata,
    input_bytes: usize,
    stage: &Stage<'_>,
) -> Result<Option<ReferenceData>> {
    let reference = match (metadata.reference(), bytes.is_empty()) {
        (None, true) => {
            super::reserve_pixel_work(input_bytes, 0, metadata, stage)?;
            return Ok(None);
        }
        (Some(reference), false) => reference,
        _ => return Err(stage.invalid("png-presence")),
    };
    if !bytes.starts_with(SIGNATURE) {
        return Err(stage.malformed("png-signature"));
    }
    let mut chunks = &bytes[SIGNATURE.len()..];
    let header = chunk(&mut chunks, stage)?;
    verify_crc(&header, stage)?;
    if header.kind != b"IHDR" || header.data.len() != 13 {
        return Err(stage.malformed("png-ihdr"));
    }
    let width = big_u32(&header.data[..4]);
    let height = big_u32(&header.data[4..8]);
    let interlace = header.data[12];
    if header.data[8..12] != [8, 6, 0, 0] || interlace > 1 {
        return Err(stage.malformed("png-mode"));
    }
    if (width, height) != (reference.width, reference.height) {
        return Err(stage.invalid("png-dimensions"));
    }

    let live = [input_bytes, metadata.metadata_and_cel_map_bytes];
    let idat = inspect_chunks(bytes, chunks, live, stage)?;
    super::reserve_pixel_work(input_bytes, bytes.len(), metadata, stage)?;
    stage.reserve(&[
        live[0],
        live[1],
        metadata.reference_bytes,
        INFLATE_WORKSPACE,
        2 * (width as usize * 4 + 1),
    ])?;
    let pixels = read_scanlines(idat, reference, interlace, metadata.reference_bytes, stage)?;
    ReferenceData::new(pixels, width, height, reference.placement)
        .map(Some)
        .map_err(|_| stage.invalid("png-dimensions"))
}

struct Chunk<'a> {
    kind: &'a [u8; 4],
    data: &'a [u8],
    crc: u32,
}

fn chunk<'a>(input: &mut &'a [u8], stage: &Stage<'_>) -> Result<Chunk<'a>> {
    let header = input
        .get(..8)
        .ok_or_else(|| stage.malformed("png-truncated"))?;
    let len = big_u32(&header[..4]) as usize;
    if len > input.len().saturating_sub(12) || input.len() < 12 {
        return Err(stage.malformed("png-truncated"));
    }
    let kind = header[4..8].try_into().expect("four-byte type");
    let value = Chunk {
        kind,
        data: &input[8..8 + len],
        crc: big_u32(&input[8 + len..12 + len]),
    };
    *input = &input[12 + len..];
    Ok(value)
}

fn big_u32(bytes: &[u8]) -> u32 {
    u32::from_be_bytes(bytes.try_into().expect("four-byte field"))
}

fn verify_crc(chunk: &Chunk<'_>, stage: &Stage<'_>) -> Result<()> {
    let mut crc = crc32fast::Hasher::new();
    crc.update(chunk.kind);
    for data in chunk.data.chunks(CHUNK_BYTES) {
        stage.checkpoint()?;
        crc.update(data);
    }
    if crc.finalize() != chunk.crc {
        return Err(stage.malformed("png-crc"));
    }
    Ok(())
}

fn inspect_chunks<'a>(
    bytes: &'a [u8],
    mut input: &'a [u8],
    live: [usize; 2],
    stage: &Stage<'_>,
) -> Result<&'a [u8]> {
    let mut idat = None::<std::ops::Range<usize>>;
    let mut has_palette = false;
    let mut ancillary_remaining = stage.limits.png_ancillary_bytes;
    for count in 2.. {
        stage.checkpoint()?;
        stage.capped(count, MAX_CHUNKS, "png-chunk-limit")?;
        let offset = bytes.len() - input.len();
        let chunk = chunk(&mut input, stage)?;
        verify_crc(&chunk, stage)?;
        if !chunk.kind.iter().all(u8::is_ascii_alphabetic) || !chunk.kind[2].is_ascii_uppercase() {
            return Err(stage.malformed("png-chunk-type"));
        }
        match chunk.kind {
            b"IHDR" => return Err(stage.malformed("png-duplicate-ihdr")),
            b"acTL" | b"fcTL" | b"fdAT" => return Err(stage.malformed("png-animation")),
            b"PLTE" => {
                if has_palette
                    || idat.is_some()
                    || chunk.data.is_empty()
                    || chunk.data.len() > 768
                    || chunk.data.len() % 3 != 0
                {
                    return Err(stage.malformed("png-palette"));
                }
                has_palette = true;
            }
            b"tRNS" => return Err(stage.malformed("png-transparency")),
            b"IDAT" => {
                let end = bytes.len() - input.len();
                match &mut idat {
                    Some(range) if range.end == offset => range.end = end,
                    None => idat = Some(offset..end),
                    _ => return Err(stage.malformed("png-idat-order")),
                }
            }
            b"IEND" => {
                if !chunk.data.is_empty() {
                    return Err(stage.malformed("png-iend"));
                }
                if !input.is_empty() {
                    return Err(stage.malformed("png-trailing"));
                }
                return idat
                    .map(|range| &bytes[range])
                    .ok_or_else(|| stage.malformed("png-missing-idat"));
            }
            b"zTXt" | b"iTXt" | b"iCCP" => {
                let (reason, compressed) = ancillary_stream(&chunk, stage)?;
                if let Some(compressed) = compressed {
                    stage.reserve(&[live[0], live[1], INFLATE_WORKSPACE])?;
                    let mut inflater = Inflater::new(DataFormat::Zlib, stage)?;
                    let limit_error =
                        stage.error(ErrorFamily::ProfileExceeded, "png-ancillary-budget");
                    let mut text = (chunk.kind == b"iTXt").then(InternationalText::default);
                    let used = inflater.feed(
                        compressed,
                        &mut ancillary_remaining,
                        stage,
                        reason,
                        limit_error,
                        |bytes| {
                            if let Some(text) = &mut text {
                                text.read(bytes).map_err(|()| stage.malformed(reason))?;
                            }
                            Ok(())
                        },
                    )?;
                    if !inflater.is_done()
                        || used != compressed.len()
                        || text.is_some_and(|text| !text.is_complete())
                    {
                        return Err(stage.malformed(reason));
                    }
                }
            }
            kind if kind[0].is_ascii_uppercase() => {
                return Err(stage.error(ErrorFamily::Unsupported, "png-critical-chunk"));
            }
            _ => {}
        }
    }
    unreachable!("unbounded chunk index")
}

fn ancillary_stream<'a>(
    chunk: &Chunk<'a>,
    stage: &Stage<'_>,
) -> Result<(&'static str, Option<&'a [u8]>)> {
    let reason = match chunk.kind {
        b"zTXt" => "png-ztext",
        b"iTXt" => "png-itext",
        _ => "png-iccp",
    };
    let error = || stage.malformed(reason);
    let (keyword, rest) = split_null(chunk.data).ok_or_else(error)?;
    if keyword.is_empty()
        || keyword.len() > 79
        || keyword.starts_with(b" ")
        || keyword.ends_with(b" ")
        || keyword.windows(2).any(|pair| pair == b"  ")
        || !keyword.iter().all(|&b| (32..=126).contains(&b) || b >= 161)
    {
        return Err(error());
    }
    let compressed = if chunk.kind == b"iTXt" {
        let (&flag, rest) = rest.split_first().ok_or_else(error)?;
        let (&method, rest) = rest.split_first().ok_or_else(error)?;
        if flag > 1 || (flag == 1 && method != 0) {
            return Err(error());
        }
        let (language, rest) = split_null(rest).ok_or_else(error)?;
        let (translated, text) = split_null(rest).ok_or_else(error)?;
        if !language.is_ascii() || std::str::from_utf8(translated).is_err() {
            return Err(error());
        }
        if flag == 0 {
            if text.contains(&0) {
                return Err(error());
            }
            std::str::from_utf8(text).map_err(|_| error())?;
            return Ok((reason, None));
        }
        text
    } else {
        rest.strip_prefix(&[0]).ok_or_else(error)?
    };
    Ok((reason, Some(compressed)))
}

#[derive(Default)]
struct InternationalText {
    incomplete_prefix: Option<IncompleteUtf8Prefix>,
}

struct IncompleteUtf8Prefix {
    bytes: [u8; 4],
    len: usize,
}

impl InternationalText {
    fn is_complete(&self) -> bool {
        self.incomplete_prefix.is_none()
    }

    fn read(&mut self, mut bytes: &[u8]) -> std::result::Result<(), ()> {
        if bytes.contains(&0) {
            return Err(());
        }
        if let Some(prefix) = &mut self.incomplete_prefix {
            let width = prefix.bytes[0].leading_ones() as usize;
            let take = bytes.len().min(width - prefix.len);
            prefix.bytes[prefix.len..prefix.len + take].copy_from_slice(&bytes[..take]);
            prefix.len += take;
            if prefix.len < width {
                return Ok(());
            }
            std::str::from_utf8(&prefix.bytes[..width]).map_err(|_| ())?;
            self.incomplete_prefix = None;
            bytes = &bytes[take..];
        }
        if let Err(error) = std::str::from_utf8(bytes) {
            if error.error_len().is_some() {
                return Err(());
            }
            let suffix = &bytes[error.valid_up_to()..];
            let mut prefix = IncompleteUtf8Prefix {
                bytes: [0; 4],
                len: suffix.len(),
            };
            prefix.bytes[..prefix.len].copy_from_slice(suffix);
            self.incomplete_prefix = Some(prefix);
        }
        Ok(())
    }
}

fn split_null(bytes: &[u8]) -> Option<(&[u8], &[u8])> {
    let index = bytes.iter().position(|&byte| byte == 0)?;
    Some((&bytes[..index], &bytes[index + 1..]))
}

#[derive(Clone, Copy)]
struct Pass {
    x: usize,
    y: usize,
    dx: usize,
    dy: usize,
}

impl Pass {
    const fn new(x: usize, y: usize, dx: usize, dy: usize) -> Self {
        Self { x, y, dx, dy }
    }

    fn dimensions(self, width: usize, height: usize) -> (usize, usize) {
        (
            width.saturating_sub(self.x).div_ceil(self.dx),
            height.saturating_sub(self.y).div_ceil(self.dy),
        )
    }
}

const SINGLE_PASS: [Pass; 1] = [Pass::new(0, 0, 1, 1)];
const ADAM7: [Pass; 7] = [
    Pass::new(0, 0, 8, 8),
    Pass::new(4, 0, 8, 8),
    Pass::new(0, 4, 4, 8),
    Pass::new(2, 0, 4, 4),
    Pass::new(0, 2, 2, 4),
    Pass::new(1, 0, 2, 2),
    Pass::new(0, 1, 1, 2),
];

fn read_scanlines(
    mut idat: &[u8],
    reference: &Reference,
    interlace: u8,
    size: usize,
    stage: &Stage<'_>,
) -> Result<Vec<u8>> {
    let width = reference.width as usize;
    let height = reference.height as usize;
    let passes: &[Pass] = if interlace == 0 { &SINGLE_PASS } else { &ADAM7 };
    let mut passes = passes.iter().copied().filter(|pass| {
        let (columns, rows) = pass.dimensions(width, height);
        columns != 0 && rows != 0
    });
    // Dimensions and RGBA bytes are already bounded. Charge the filter byte
    // per nonempty pass row separately from the final RGBA allocation.
    let mut remaining = passes
        .clone()
        .map(|pass| {
            let (columns, rows) = pass.dimensions(width, height);
            (columns * 4 + 1) * rows
        })
        .sum();
    let mut pass = passes.next().expect("nonempty image has a pass");
    let mut pixels = stage.bytes(size)?;
    let mut line = stage.bytes(width * 4 + 1)?;
    let mut previous = stage.bytes(width * 4 + 1)?;
    let mut filled = 0;
    let mut row = 0;
    let mut inflater = Inflater::new(DataFormat::Zlib, stage)?;
    while !idat.is_empty() {
        let chunk = chunk(&mut idat, stage)?;
        let error = stage.malformed("png-scanlines");
        let used = inflater.feed(
            chunk.data,
            &mut remaining,
            stage,
            "png-scanlines",
            error,
            |mut data| {
                while !data.is_empty() {
                    let (columns, rows) = pass.dimensions(width, height);
                    let line_len = columns * 4 + 1;
                    let take = (line_len - filled).min(data.len());
                    line[filled..filled + take].copy_from_slice(&data[..take]);
                    filled += take;
                    data = &data[take..];
                    if filled != line_len {
                        continue;
                    }
                    stage.checkpoint()?;
                    unfilter(&mut line[..line_len], &previous[..line_len], stage)?;
                    let offset = (pass.y + row * pass.dy) * width * 4;
                    if pass.dx == 1 {
                        pixels[offset..offset + columns * 4].copy_from_slice(&line[1..line_len]);
                    } else {
                        for (column, rgba) in line[1..line_len].chunks_exact(4).enumerate() {
                            let pixel = offset + (pass.x + column * pass.dx) * 4;
                            pixels[pixel..pixel + 4].copy_from_slice(rgba);
                        }
                    }
                    std::mem::swap(&mut line, &mut previous);
                    filled = 0;
                    row += 1;
                    if row == rows {
                        if let Some(next) = passes.next() {
                            pass = next;
                            row = 0;
                            previous[..pass.dimensions(width, height).0 * 4 + 1].fill(0);
                        }
                    }
                }
                Ok(())
            },
        )?;
        // PNG permits unused bytes after the zlib stream in the final IDAT.
        // The chunk CRC was checked earlier, including those bytes.
        if used != chunk.data.len() && !idat.is_empty() {
            return Err(error);
        }
    }
    if !inflater.is_done() || remaining != 0 {
        return Err(stage.malformed("png-scanlines"));
    }
    Ok(pixels)
}

fn unfilter(line: &mut [u8], previous: &[u8], stage: &Stage<'_>) -> Result<()> {
    let filter = line[0];
    if filter > 4 {
        return Err(stage.malformed("png-filter"));
    }
    if filter == 0 {
        return Ok(());
    }
    for index in 1..line.len() {
        let left = if index > 4 { line[index - 4] } else { 0 };
        let above = previous[index];
        let above_left = if index > 4 { previous[index - 4] } else { 0 };
        let predict = match filter {
            1 => left,
            2 => above,
            3 => ((u16::from(left) + u16::from(above)) / 2) as u8,
            4 => paeth(left, above, above_left),
            _ => unreachable!("checked filter"),
        };
        line[index] = line[index].wrapping_add(predict);
    }
    Ok(())
}

fn paeth(left: u8, above: u8, above_left: u8) -> u8 {
    let (a, b, c) = (i16::from(left), i16::from(above), i16::from(above_left));
    let guess = a + b - c;
    let (da, db, dc) = ((guess - a).abs(), (guess - b).abs(), (guess - c).abs());
    if da <= db && da <= dc {
        left
    } else if db <= dc {
        above
    } else {
        above_left
    }
}
