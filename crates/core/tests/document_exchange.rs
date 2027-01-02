use std::{collections::HashSet, fs, path::Path};

use dotorixel_core::{
    color::Color,
    document_exchange::{
        DocumentCandidate, ErrorFamily, LayerNameOrigin, ReadLimits, ValidationStage, read_b2,
        read_b2_with,
    },
    layer::LayerKind,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

const FIXTURES: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../fixtures/document-exchange/b2-0.2"
);
const SHARED: &[u8] =
    include_bytes!("../../../fixtures/document-exchange/b2-0.2/samples/shared.b2");

#[test]
fn reports_header_checksum_before_decoding_metadata() {
    let bytes =
        include_bytes!("../../../fixtures/document-exchange/b2-0.2/samples/crc-remapped-cel.b2");
    let error = read_b2(bytes).unwrap_err();
    assert_eq!(error.stage, ValidationStage::Header);
    assert_eq!(error.family, ErrorFamily::Malformed);
    assert_eq!(error.reason, "header-json-checksum");
}

#[test]
fn checked_in_samples_match_the_manifest() {
    let manifest = manifest();
    let samples = manifest["samples"].as_array().unwrap();
    assert_eq!(samples.len(), 21);
    let path = Path::new(FIXTURES).join("samples");
    let names = samples.iter().map(|name| name.as_str().unwrap());
    compare_cases(&manifest, &path, names);
}

/// Run after generating and independently verifying the corpus in the fixture README.
#[test]
#[ignore = "requires a regenerated B2 0.2 corpus at B2_FIXTURE_CORPUS"]
fn full_corpus_matches_the_manifest() {
    let directory = std::env::var_os("B2_FIXTURE_CORPUS").expect("set B2_FIXTURE_CORPUS");
    let manifest = manifest();
    let fixtures = manifest["fixtures"].as_object().unwrap();
    let mut totals = std::collections::BTreeMap::new();
    for fixture in fixtures.values() {
        let expected = &fixture["expected"];
        let key = expected["family"].as_str().unwrap_or("Document");
        *totals.entry(key).or_insert(0) += 1;
    }
    assert_eq!(
        totals,
        [
            ("Document", 43),
            ("Invalid Document", 57),
            ("Malformed", 48),
            ("Profile exceeded", 24),
            ("Unsupported version or feature", 5),
            ("Wrong signature", 3),
        ]
        .into_iter()
        .collect()
    );
    compare_cases(
        &manifest,
        Path::new(&directory),
        fixtures.keys().map(String::as_str),
    );
}

fn manifest() -> Value {
    let manifest: Value =
        serde_json::from_slice(&fs::read(Path::new(FIXTURES).join("manifest.json")).unwrap())
            .unwrap();
    assert_eq!(manifest["version"], "B2 0.2");
    manifest
}

fn compare_cases<'a>(manifest: &Value, path: &Path, names: impl Iterator<Item = &'a str>) {
    let mut mismatches = Vec::new();
    for name in names {
        let case = &manifest["fixtures"][name];
        let data = fs::read(path.join(case["file"].as_str().unwrap())).unwrap();
        assert_eq!(data.len() as u64, case["bytes"].as_u64().unwrap(), "{name}");
        assert_eq!(sha(&data), case["sha256"], "{name}");
        if let Err(mismatch) = compare_case(&data, case) {
            mismatches.push(format!("{name}: {mismatch}"));
        }
    }
    assert!(mismatches.is_empty(), "{}", mismatches.join("\n"));
}

fn compare_case(data: &[u8], case: &Value) -> Result<(), String> {
    let mut limits = ReadLimits::default();
    if let Some(budget) = case["requires"]["decodedZtxtBudgetBytes"].as_u64() {
        limits.png_ancillary_bytes = budget as usize;
    }
    let expected = &case["expected"];
    match read_b2_with(data, limits, || false) {
        Ok(candidate) if expected["outcome"] == "document" => {
            compare_document(&candidate, expected)
        }
        Ok(_) => Err(format!(
            "expected {} {}, got Document",
            expected["family"], expected["reason"]
        )),
        Err(error) if expected["outcome"] == "error" => equal(
            "error family",
            &json!(family_name(error.family)),
            &expected["family"],
        )
        .and_then(|()| equal("error reason", &json!(error.reason), &expected["reason"]))
        .map_err(|mismatch| format!("{mismatch} ({error})")),
        Err(error) => Err(format!("expected Document, got {error}")),
    }
}

fn family_name(family: ErrorFamily) -> &'static str {
    match family {
        ErrorFamily::WrongSignature => "Wrong signature",
        ErrorFamily::Unsupported => "Unsupported version or feature",
        ErrorFamily::Malformed => "Malformed",
        ErrorFamily::InvalidDocument => "Invalid Document",
        ErrorFamily::ProfileExceeded => "Profile exceeded",
        ErrorFamily::TemporaryResource => "Temporary resource",
        ErrorFamily::Cancelled => "Cancelled",
    }
}

fn compare_document(candidate: &DocumentCandidate, expected: &Value) -> Result<(), String> {
    let document = &candidate.document;
    let compare_named_cels = expected.get("document").is_some();
    let mut grid = Sha256::new();
    let mut distinct = HashSet::new();
    let mut logical = 0;
    let mut layers = Vec::new();
    let mut cell_oracles = Vec::new();
    let mut observed_reference = Value::Null;
    for (layer, origin) in document.layers().iter().zip(&candidate.layer_name_origins) {
        let marker = match origin {
            LayerNameOrigin::Custom => Value::Null,
            LayerNameOrigin::AutomaticPixel(number) => json!(number),
            LayerNameOrigin::AutomaticReference => json!(true),
        };
        let mut projection = json!({
            "id": layer.id.to_string(),
            "name": layer.name,
            "visible": layer.visible,
            "opacity": fixture_number(layer.opacity),
            "automatic": marker,
        });
        let mut cell_oracle = serde_json::Map::new();
        match &layer.kind {
            LayerKind::Pixel(cels) => {
                projection["kind"] = json!("pixel");
                for frame in document.frames() {
                    let pixels = cels
                        .get(frame.id)
                        .ok_or("missing reconstructed Cel")?
                        .pixels();
                    logical += 1;
                    grid.update(pixels);
                    let digest = Sha256::digest(pixels);
                    if pixels.iter().any(|&byte| byte != 0) {
                        distinct.insert(digest);
                    }
                    if compare_named_cels {
                        cell_oracle.insert(frame.id.to_string(), json!(format!("{digest:x}")));
                    }
                }
                cell_oracles.push(Some(Value::Object(cell_oracle)));
            }
            LayerKind::Reference(reference) => {
                let placement = reference.placement();
                projection["kind"] = json!("reference");
                projection["naturalWidth"] = json!(reference.natural_width());
                projection["naturalHeight"] = json!(reference.natural_height());
                projection["placement"] = json!({
                    "x": fixture_number(placement.x()), "y": fixture_number(placement.y()),
                    "scale": fixture_number(placement.scale()), "rotation": placement.rotation(),
                });
                let png = candidate
                    .reference_png
                    .as_deref()
                    .ok_or("missing original PNG")?;
                observed_reference = json!({
                    "pngBytes": png.len(), "pngSha256": sha(png), "rgbaSha256": sha(reference.source_rgba()),
                });
                cell_oracles.push(None);
            }
        }
        layers.push(projection);
    }
    if layers.len() != document.layers().len() || layers.len() != candidate.layer_name_origins.len()
    {
        return Err("Layer and naming provenance axes differ".into());
    }
    if observed_reference.is_null() && candidate.reference_png.is_some() {
        return Err("unexpected original PNG".into());
    }
    let frames: Vec<_> = document
        .frames()
        .iter()
        .map(|frame| json!({"id": frame.id.to_string(), "durationMs": frame.duration_ms}))
        .collect();
    let mut projection = json!({
        "activeFrameId": document.active_frame_id().to_string(),
        "activeLayerId": document.active_layer_id().to_string(),
        "frames": frames,
        "height": document.height(),
        "layers": layers,
        "name": candidate.name,
        "nextLayerNumber": document.next_layer_number(),
        "untitledNumber": candidate.untitled_number,
        "width": document.width(),
    });
    equal(
        "metadata SHA-256",
        &json!(sha(&serde_json::to_vec(&projection).unwrap())),
        &expected["metadataSha256"],
    )?;
    equal(
        "Cel grid SHA-256",
        &json!(format!("{:x}", grid.finalize())),
        &expected["celGridRgbaSha256"],
    )?;
    equal(
        "logical Cel count",
        &json!(logical),
        &expected["logicalCels"],
    )?;
    equal(
        "distinct nonzero buffers",
        &json!(distinct.len()),
        &expected["distinctBuffers"],
    )?;
    equal(
        "reference PNG and RGBA",
        &observed_reference,
        &expected["reference"],
    )?;
    if compare_named_cels {
        for (layer, cells) in projection["layers"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .zip(cell_oracles)
        {
            if let Some(cells) = cells {
                layer["cels"] = cells;
            }
        }
        equal("named Document", &projection, &expected["document"])?;
    }
    assert!(document.marquee().is_none());
    assert!(!document.is_timeline_panel_collapsed());
    Ok(())
}

fn equal(label: &str, actual: &Value, expected: &Value) -> Result<(), String> {
    if actual == expected {
        Ok(())
    } else {
        Err(format!("{label}: expected {expected}, got {actual}"))
    }
}

fn fixture_number(value: f32) -> Value {
    // Successful fixtures use exactly representable values and integer tokens
    // for whole numbers in the pinned Python projection.
    if value.fract() == 0.0 {
        json!(value as i64)
    } else {
        json!(f64::from(value))
    }
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[test]
fn first_edits_to_reused_and_null_cels_are_independent() {
    let mut candidate = read_b2(SHARED).unwrap();
    let snapshot = candidate.document.clone();
    let upper = snapshot.layers()[1].id;
    let frames = snapshot.frames();
    let b = frames[0].id;
    let a = frames[1].id;
    candidate.document.set_active_layer(upper).unwrap();
    candidate.document.set_active_frame(b).unwrap();
    candidate
        .document
        .set_pixel(
            0,
            0,
            Color {
                r: 9,
                g: 0,
                b: 0,
                a: 0,
            },
        )
        .unwrap();
    let edited =
        include_bytes!("../../../fixtures/document-exchange/b2-0.2/samples/shared-edited.b2");
    let expected = read_b2(edited).unwrap().document;
    for layer in 0..snapshot.layers().len() {
        for frame in frames {
            assert_eq!(
                candidate.document.cel_pixels_at(layer, frame.id),
                expected.cel_pixels_at(layer, frame.id)
            );
        }
    }
    let mut document = read_b2(SHARED).unwrap().document;
    document.set_active_layer(snapshot.layers()[0].id).unwrap();
    document.set_active_frame(a).unwrap();
    document
        .set_pixel(
            0,
            0,
            Color {
                r: 99,
                g: 0,
                b: 0,
                a: 255,
            },
        )
        .unwrap();
    for layer in 0..snapshot.layers().len() {
        for frame in frames {
            let previous = snapshot.cel_pixels_at(layer, frame.id).unwrap();
            let current = document.cel_pixels_at(layer, frame.id).unwrap();
            if layer == 0 && frame.id == a {
                assert_eq!(previous, &[0, 0, 0, 0]);
                assert_eq!(current, &[99, 0, 0, 255]);
            } else {
                assert_eq!(current, previous);
            }
        }
    }
    let duplicate = Uuid::from_u128(1000);
    document.duplicate_frame(duplicate);
    document
        .set_pixel(
            0,
            0,
            Color {
                r: 44,
                g: 0,
                b: 0,
                a: 255,
            },
        )
        .unwrap();
    assert_eq!(
        document.cel_pixels_at(0, duplicate).unwrap(),
        &[44, 0, 0, 255]
    );
    assert_eq!(document.cel_pixels_at(0, a).unwrap(), &[99, 0, 0, 255]);
    assert_eq!(snapshot.cel_pixels_at(1, b).unwrap(), &[8, 0, 0, 0]);
    assert_eq!(
        read_b2(SHARED).unwrap().document.cel_pixels_at(1, b),
        snapshot.cel_pixels_at(1, b)
    );
}

#[test]
fn working_headroom_failure_is_retryable() {
    let mut limits = ReadLimits {
        working_memory_bytes: 0,
        ..ReadLimits::default()
    };
    // Discover the peak along the successive reservations for this exact input.
    // Each newly reported reservation rejects a one-byte-short retry.
    loop {
        match read_b2_with(SHARED, limits, || false) {
            Ok(_) => break,
            Err(error) => {
                assert_eq!(error.family, ErrorFamily::TemporaryResource);
                let (required, previous) = error.limit.unwrap();
                assert!(required > previous);
                limits.working_memory_bytes = required as usize - 1;
                assert_eq!(
                    read_b2_with(SHARED, limits, || false).unwrap_err().limit,
                    Some((required, required - 1))
                );
                limits.working_memory_bytes += 1;
            }
        }
    }
}

#[test]
fn cancellation_discards_the_private_candidate_and_allows_retry() {
    let checkpoints = std::cell::Cell::new(0);
    read_b2_with(SHARED, ReadLimits::default(), || {
        checkpoints.set(checkpoints.get() + 1);
        false
    })
    .unwrap();
    let total = checkpoints.get();
    for checkpoint in 1..=total {
        checkpoints.set(0);
        let error = read_b2_with(SHARED, ReadLimits::default(), || {
            checkpoints.set(checkpoints.get() + 1);
            checkpoints.get() == checkpoint
        })
        .unwrap_err();
        assert_eq!(error.family, ErrorFamily::Cancelled);
    }
    read_b2(SHARED).unwrap();
}

#[test]
fn interlaced_reference_preserves_pixels_and_charges_ancillary_chunks_together() {
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    append_png_chunk(&mut png, b"IHDR", &[0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0, 0, 1]);
    for keyword in [b"one", b"two"] {
        let mut text = keyword.to_vec();
        text.extend([0, 0]);
        text.extend(miniz_oxide::deflate::compress_to_vec_zlib(b"123", 1));
        append_png_chunk(&mut png, b"zTXt", &text);
    }
    // Nonempty Adam7 passes for a 3 × 2 raster visit x=0, x=2, x=1 on
    // the first row, then all three pixels of the second row.
    let p = |red| [red, 0, 0, 255];
    let mut scanlines = Vec::new();
    for red in [1, 3, 2] {
        scanlines.push(0);
        scanlines.extend(p(red));
    }
    scanlines.push(0);
    scanlines.extend([p(4), p(5), p(6)].concat());
    let compressed = miniz_oxide::deflate::compress_to_vec_zlib(&scanlines, 1);
    for fragment in compressed.chunks(3) {
        append_png_chunk(&mut png, b"IDAT", fragment);
    }
    append_png_chunk(&mut png, b"IEND", &[]);

    let file = reference_file(&png);

    let mut limits = ReadLimits {
        png_ancillary_bytes: 5,
        ..ReadLimits::default()
    };
    let error = read_b2_with(&file, limits, || false).unwrap_err();
    assert_eq!(error.stage, ValidationStage::ReferencePng);
    assert_eq!(error.family, ErrorFamily::ProfileExceeded);
    assert_eq!(error.reason, "png-ancillary-budget");
    limits.png_ancillary_bytes = 6;
    let candidate = read_b2_with(&file, limits, || false).unwrap();
    assert_eq!(candidate.reference_png, Some(png));
    assert_eq!(
        candidate.document.layer_source_pixels_at(0).unwrap(),
        [p(1), p(2), p(3), p(4), p(5), p(6)].concat(),
    );
}

#[test]
fn final_idat_padding_preserves_pixels_and_original_png() {
    let mut data = miniz_oxide::deflate::compress_to_vec_zlib(&[0; 26], 0);
    data.extend([0; 8]);
    let png = reference_png(&[(&data, b"IDAT")]);
    let candidate = read_b2(&reference_file(&png)).unwrap();
    assert_eq!(
        candidate.document.layer_source_pixels_at(0),
        Some(&[0; 24][..])
    );
    assert_eq!(candidate.reference_png, Some(png));
}

#[test]
fn final_idat_padding_does_not_hide_scanline_or_container_errors() {
    use miniz_oxide::deflate::compress_to_vec_zlib;

    let mut padded = compress_to_vec_zlib(&[0; 26], 0);
    let mut truncated = padded.clone();
    truncated.pop();
    let mut bad_adler = padded.clone();
    *bad_adler.last_mut().unwrap() ^= 1;
    padded.extend([0; 8]);
    let mut short = compress_to_vec_zlib(&[0; 25], 0);
    short.extend([0; 8]);
    let mut long = compress_to_vec_zlib(&[0; 27], 0);
    long.extend([0; 8]);
    let mut bad_crc = reference_png(&[(&padded, b"IDAT")]);
    bad_crc[33 + 8 + padded.len() - 1] ^= 1;
    let mut trailing = reference_png(&[(&padded, b"IDAT")]);
    trailing.push(0);
    for (png, expected) in [
        (
            reference_png(&[(&padded, b"IDAT"), (&[], b"IDAT")]),
            "png-scanlines",
        ),
        (reference_png(&[(&truncated, b"IDAT")]), "png-scanlines"),
        (reference_png(&[(&bad_adler, b"IDAT")]), "png-scanlines"),
        (reference_png(&[(&short, b"IDAT")]), "png-scanlines"),
        (reference_png(&[(&long, b"IDAT")]), "png-scanlines"),
        (bad_crc, "png-crc"),
        (trailing, "png-trailing"),
    ] {
        let error = read_b2(&reference_file(&png)).unwrap_err();
        assert_eq!(error.stage, ValidationStage::ReferencePng);
        assert_eq!(error.family, ErrorFamily::Malformed);
        assert_eq!(error.reason, expected);
    }
}

#[test]
fn international_text_ignores_the_method_only_when_uncompressed() {
    let pixels = miniz_oxide::deflate::compress_to_vec_zlib(&[0; 26], 0);
    let mut plain = b"Comment\0\0\xffen\0Label\0".to_vec();
    plain.extend("한글".as_bytes());
    let png = reference_png(&[(&plain, b"iTXt"), (&pixels, b"IDAT")]);
    assert_eq!(
        read_b2(&reference_file(&png)).unwrap().reference_png,
        Some(png)
    );

    let compressed = international_text(b"hello");
    let mut unsupported_method = compressed.clone();
    unsupported_method[b"Comment\0\x01".len()] = 1;
    let mut invalid_flag = compressed;
    invalid_flag[b"Comment\0".len()] = 2;
    for text in [unsupported_method, invalid_flag] {
        let png = reference_png(&[(&text, b"iTXt"), (&pixels, b"IDAT")]);
        let error = read_b2(&reference_file(&png)).unwrap_err();
        assert_eq!(error.family, ErrorFamily::Malformed);
        assert_eq!(error.reason, "png-itext");
    }
}

#[test]
fn international_text_rejects_invalid_utf8_and_nul_in_both_encodings() {
    let pixels = miniz_oxide::deflate::compress_to_vec_zlib(&[0; 26], 0);
    for (mode, bytes) in [
        ("Latin-1", &b"caf\xe9"[..]),
        ("NUL", &b"in\0text"[..]),
        ("incomplete UTF-8", &b"end\xf0\x9f\x8c"[..]),
    ] {
        let mut plain = b"Comment\0\0\0en\0Label\0".to_vec();
        plain.extend_from_slice(bytes);
        for text in [plain, international_text(bytes)] {
            let png = reference_png(&[(&text, b"iTXt"), (&pixels, b"IDAT")]);
            let error = read_b2(&reference_file(&png)).expect_err(mode);
            assert_eq!(error.stage, ValidationStage::ReferencePng);
            assert_eq!(error.family, ErrorFamily::Malformed);
            assert_eq!(error.reason, "png-itext");
        }
    }
}

#[test]
fn compressed_international_text_checks_utf8_across_fragments_and_shares_the_budget() {
    let pixels = miniz_oxide::deflate::compress_to_vec_zlib(&[0; 26], 0);
    // The four-byte code point straddles the decoder's 32 KiB output boundary.
    let mut text = vec![b'a'; 32 * 1024 - 1];
    text.extend("🌰x".as_bytes());
    let compressed = international_text(&text);
    let other = international_text(b"end");
    let png = reference_png(&[
        (&compressed, b"iTXt"),
        (&other, b"iTXt"),
        (&pixels, b"IDAT"),
    ]);
    let file = reference_file(&png);
    let mut limits = ReadLimits {
        png_ancillary_bytes: text.len() + 2,
        ..ReadLimits::default()
    };
    let error = read_b2_with(&file, limits, || false).unwrap_err();
    assert_eq!(error.family, ErrorFamily::ProfileExceeded);
    assert_eq!(error.reason, "png-ancillary-budget");
    limits.png_ancillary_bytes += 1;
    assert_eq!(
        read_b2_with(&file, limits, || false).unwrap().reference_png,
        Some(png)
    );

    // A character cannot continue into the next, independently compressed chunk.
    let lead = international_text(&text[..32 * 1024]);
    let continuation = international_text(&text[32 * 1024..]);
    let png = reference_png(&[
        (&lead, b"iTXt"),
        (&continuation, b"iTXt"),
        (&pixels, b"IDAT"),
    ]);
    assert_eq!(
        read_b2(&reference_file(&png)).unwrap_err().reason,
        "png-itext"
    );
}

fn international_text(text: &[u8]) -> Vec<u8> {
    let mut payload = b"Comment\0\x01\0en\0Label\0".to_vec();
    payload.extend(miniz_oxide::deflate::compress_to_vec_zlib(text, 1));
    payload
}

fn reference_file(png: &[u8]) -> Vec<u8> {
    let sample =
        include_bytes!("../../../fixtures/document-exchange/b2-0.2/samples/reference-only.b2");
    let json_end = 28 + u32::from_le_bytes(sample[12..16].try_into().unwrap()) as usize;
    let gzip_start = json_end + u32::from_le_bytes(sample[16..20].try_into().unwrap()) as usize;
    let mut file = sample[..json_end].to_vec();
    file[16..20].copy_from_slice(&(png.len() as u32).to_le_bytes());
    let mut crc = crc32fast::Hasher::new();
    crc.update(&file[..24]);
    crc.update(&file[28..]);
    file[24..28].copy_from_slice(&crc.finalize().to_le_bytes());
    file.extend_from_slice(png);
    file.extend(&sample[gzip_start..]);
    file
}

fn reference_png(chunks: &[(&[u8], &[u8; 4])]) -> Vec<u8> {
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    append_png_chunk(&mut png, b"IHDR", &[0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
    for &(data, kind) in chunks {
        append_png_chunk(&mut png, kind, data);
    }
    append_png_chunk(&mut png, b"IEND", &[]);
    png
}

fn append_png_chunk(png: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    png.extend((data.len() as u32).to_be_bytes());
    let start = png.len();
    png.extend(kind);
    png.extend(data);
    png.extend(crc32fast::hash(&png[start..]).to_be_bytes());
}
