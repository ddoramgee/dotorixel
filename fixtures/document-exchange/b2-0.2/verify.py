"""Read back generated files using independent wire checks. This is a fixture tool."""

import argparse
import binascii
import json
import math
import re
import struct
import subprocess
import zlib
from decimal import Decimal
from hashlib import sha256
from pathlib import Path
from uuid import UUID

MIB = 1024 * 1024
ROOT = Path(__file__).resolve().parent
MALFORMED = "Malformed"
INVALID = "Invalid Document"
LIMIT = "Profile exceeded"
UNSUPPORTED = "Unsupported version or feature"
PNG_SIGNATURE = bytes.fromhex("89504e470d0a1a0a")


class Failure(Exception):
    def __init__(self, family, reason):
        self.outcome = dict(outcome="error", family=family, reason=reason)
        super().__init__(f"{family} / {reason}")


def require(condition, family, reason):
    if not condition:
        raise Failure(family, reason)


def hash_bytes(data):
    return sha256(data).hexdigest()


def number(data, start, end, order="little"):
    return int.from_bytes(data[start:end], order)


def read_sections(data):
    require(data[:8] == b"DOTORIXL", "Wrong signature", "signature")
    require(len(data) >= 12, MALFORMED, "header-length")
    require(data[8:12] == bytes((0, 0, 2, 0)), UNSUPPORTED, "version")
    require(len(data) >= 28, MALFORMED, "header-length")
    json_size, png_size, gzip_size = (number(data, i, i + 4) for i in (12, 16, 20))
    require(json_size > 0, MALFORMED, "empty-json")
    require(gzip_size > 0, MALFORMED, "empty-gzip")
    require(json_size <= MIB, LIMIT, "json-byte-limit")
    require(png_size <= 32 * MIB, LIMIT, "png-encoded-limit")
    json_end = 28 + json_size
    png_end = json_end + png_size
    total = png_end + gzip_size
    require(total <= 64 * MIB, LIMIT, "encoded-limit")
    require(total == len(data), MALFORMED, "section-length")
    metadata = data[28:json_end]
    checksum = binascii.crc32(data[:24] + metadata)
    require(checksum == number(data, 24, 28), MALFORMED, "header-json-checksum")
    return metadata, data[json_end:png_end], data[png_end:]


def read_json(raw):
    def unique_keys(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, MALFORMED, "duplicate-key")
            result[key] = value
        return result

    def reject_constant(_):
        raise Failure(MALFORMED, "json-syntax")

    def check_unicode(value):
        if isinstance(value, str):
            try:
                value.encode("utf-8")
            except UnicodeEncodeError as exc:
                raise Failure(MALFORMED, "unicode") from exc
        elif isinstance(value, dict):
            for key, item in value.items():
                check_unicode(key)
                check_unicode(item)
        elif isinstance(value, list):
            for item in value:
                check_unicode(item)

    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError as exc:
        raise Failure(MALFORMED, "utf8") from exc
    # For these planned probes, every scalar and punctuation token is counted.
    # The over-limit case exceeds the cap even if punctuation is excluded.
    tokens = re.finditer(r'"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s{}\[\],:"]+', text)
    depth = 0
    for count, match in enumerate(tokens, 1):
        require(count <= 100_000, LIMIT, "json-token-limit")
        token = match.group()
        if token in ("[", "{"):
            depth += 1
            require(depth <= 16, LIMIT, "json-depth-limit")
        if token in ("]", "}"):
            depth -= 1
    try:
        decoded = json.loads(text, object_pairs_hook=unique_keys, parse_float=Decimal,
                             parse_constant=reject_constant)
    except json.JSONDecodeError as exc:
        raise Failure(MALFORMED, "json-syntax") from exc
    check_unicode(decoded)
    return decoded


def fields(obj, required):
    required = set(required.split())
    require(isinstance(obj, dict), MALFORMED, "wrong-type")
    require(required <= obj.keys(), MALFORMED, "missing-field")
    require(obj.keys() <= required, UNSUPPORTED, "unknown-field")


def typed(value, kinds):
    require(type(value) in kinds, MALFORMED, "wrong-type")
    return value


def integer(value, lo, hi, reason):
    typed(value, (int, Decimal))
    require(type(value) is int and lo <= value <= hi, INVALID, reason)
    return value


def name(value):
    typed(value, (str,))
    require(len(value.encode()) <= 1024, LIMIT, "name-limit")


def identities(items, active, active_reason):
    ids = [identity(item.get("id")) for item in items]
    require(len(ids) == len(set(ids)), INVALID, "duplicate-id")
    require(identity(active) in ids, INVALID, active_reason)
    return ids


def identity(value):
    typed(value, (str,))
    try:
        return UUID(value)
    except ValueError as exc:
        raise Failure(INVALID, "invalid-uuid") from exc


def f32(value):
    try:
        return struct.unpack("<f", struct.pack("<f", float(value)))[0]
    except OverflowError:
        return math.copysign(math.inf, float(value))


def check_reference_values(layer):
    width, height = (integer(layer[axis], 1, 0xffffffff, "png-dimension-value")
                     for axis in ("naturalWidth", "naturalHeight"))
    require(max(width, height) <= 8192, LIMIT, "png-axis-limit")
    require(width * height <= 16_777_216, LIMIT, "png-area-limit")
    placement = layer["placement"]
    fields(placement, "x y scale rotation")
    integer(placement["rotation"], 0, 3, "placement-turn")
    x, y, scale = (typed(placement[field], (int, Decimal)) for field in ("x", "y", "scale"))
    require(scale > 0 and f32(scale) > 0, INVALID, "placement-scale")
    coordinates = [f32(x), f32(y), f32(scale)]
    coordinates += [f32(f32(scale) * axis) for axis in (width, height)]
    require(all(map(math.isfinite, coordinates)), INVALID, "placement-geometry")


def check_metadata(meta):
    fields(meta, "name untitledNumber width height activeLayerId activeFrameId nextLayerNumber layers frames bufferCount")
    width, height = (integer(meta[axis], 1, 0xffffffff, "dimension-value") for axis in ("width", "height"))
    require(max(width, height) <= 256, LIMIT, "axis-limit")
    b = width * height * 4
    name(meta["name"])
    if meta["untitledNumber"] is not None:
        integer(meta["untitledNumber"], 1, 0xffffffff, "untitled-value")
    frames = typed(meta["frames"], (list,))
    layers = typed(meta["layers"], (list,))
    require(frames, INVALID, "empty-frames")
    require(layers, INVALID, "empty-layer-stack")
    require(len(frames) <= 512, LIMIT, "frame-limit")
    for frame in frames:
        fields(frame, "id durationMs")
        time = integer(frame["durationMs"], 1, 0xffffffff, "duration-value")
        require(time <= 60_000, LIMIT, "duration-limit")
    frame_ids = identities(frames, meta["activeFrameId"], "active-frame")

    pixels, references = [], []
    highest_automatic = 0
    for layer in layers:
        typed(layer, (dict,))
        common = "id kind name visible opacity automatic"
        kind = typed(layer.get("kind"), (str,))
        require(kind in ("pixel", "reference"), UNSUPPORTED, "unknown-kind")
        if kind == "reference":
            require("cels" not in layer, INVALID, "reference-cels")
            fields(layer, common + " naturalWidth naturalHeight placement")
            references.append(layer)
        else:
            fields(layer, common + " cels")
            pixels.append(layer)
        name(layer["name"])
        typed(layer["visible"], (bool,))
        opacity = typed(layer["opacity"], (int, Decimal))
        require(0 <= opacity <= 1, INVALID, "opacity-value")
        number_marker = typed(layer["automatic"], (int, Decimal, bool, type(None)))
        if number_marker is not None:
            if kind == "reference":
                require(number_marker is True, INVALID, "automatic-kind")
            else:
                require(type(number_marker) is not bool, INVALID, "automatic-kind")
                highest_automatic = max(highest_automatic,
                                        integer(number_marker, 1, 0xffffffff, "automatic-number"))
    identities(layers, meta["activeLayerId"], "active-layer")
    require(len(references) <= 1, INVALID, "reference-count")
    reference = references[0] if references else None
    if reference:
        require(layers[0] is reference, INVALID, "reference-order")
        check_reference_values(reference)

    counter = integer(meta["nextLayerNumber"], 1, 0xffffffff, "counter-value")
    require(counter > highest_automatic, INVALID, "counter-reuse")
    require(counter < 0xffffffff, LIMIT, "counter-exhausted")
    require(len(pixels) <= 64, LIMIT, "layer-limit")
    n = len(pixels) * len(frames)
    require(n <= 4096, LIMIT, "cel-limit")
    require(n * b <= 64 * MIB, LIMIT, "logical-byte-limit")
    k = integer(meta["bufferCount"], 0, n, "buffer-count")

    # Validate the full ID axes and mapping before using any buffer index.
    seen = set()
    for layer in pixels:
        row = typed(layer["cels"], (list,))
        require(len(row) == len(frames), INVALID, "cel-count")
        for cell in row:
            fields(cell, "frameId buffer")
        row_ids = [identity(cell["frameId"]) for cell in row]
        require(len(set(row_ids)) == len(row_ids), INVALID, "duplicate-cel")
        require(row_ids == frame_ids, INVALID, "cel-order")
        for cell in row:
            index = cell["buffer"]
            if index is not None:
                index = integer(index, 0, k - 1, "buffer-index")
                if index not in seen:
                    require(index == len(seen), INVALID, "buffer-order")
                    seen.add(index)
    require(len(seen) == k, INVALID, "unused-buffer")
    return b, k, reference


def check_ztxt(content, options):
    keyword, separator, payload = content.partition(b"\0")
    require(separator and 1 <= len(keyword) <= 79 and keyword == keyword.strip(b" ")
            and b"  " not in keyword and all(32 <= byte <= 126 or 161 <= byte for byte in keyword)
            and payload[:1] == b"\0" and len(payload) > 1, MALFORMED, "png-ztext")
    # Default only for the fixture reader. Individual probes may inject a smaller budget.
    budget = options.get("decodedZtxtBudgetBytes", MIB)
    inflater = zlib.decompressobj()
    try:
        text = inflater.decompress(payload[1:], budget + 1)
    except zlib.error as exc:
        raise Failure(MALFORMED, "png-ztext") from exc
    require(len(text) <= budget, LIMIT, "png-ancillary-budget")
    require(inflater.eof and not inflater.unused_data and not inflater.unconsumed_tail,
            MALFORMED, "png-ztext")


def read_png(data, ref, options):
    require(bool(data) == bool(ref), INVALID, "png-presence")
    if not ref:
        return None
    require(data.startswith(PNG_SIGNATURE), MALFORMED, "png-signature")
    cursor = len(PNG_SIGNATURE)
    idat = []
    dimensions = None
    while cursor < len(data):
        size = number(data, cursor, cursor + 4, "big")
        end = cursor + 12 + size
        require(end <= len(data), MALFORMED, "png-truncated")
        kind = data[cursor + 4:cursor + 8]
        content = data[cursor + 8:end - 4]
        require(binascii.crc32(kind + content) == number(data, end - 4, end, "big"), MALFORMED, "png-crc")
        if cursor == len(PNG_SIGNATURE):
            require(kind == b"IHDR" and size == 13, MALFORMED, "png-ihdr")
            width, height = struct.unpack(">II", content[:8])
            require(content[8:] == b"\x08\x06\0\0\0", MALFORMED, "png-mode")
            require((width, height) == (ref["naturalWidth"], ref["naturalHeight"]), INVALID, "png-dimensions")
            dimensions = width, height
        elif kind == b"IHDR":
            raise Failure(MALFORMED, "png-duplicate-ihdr")
        require(kind not in (b"acTL", b"fcTL", b"fdAT"), MALFORMED, "png-animation")
        if kind == b"IDAT":
            idat.append(content)
        if kind == b"zTXt":
            check_ztxt(content, options)
        if kind == b"IEND":
            require(size == 0, MALFORMED, "png-iend")
            require(end == len(data), MALFORMED, "png-trailing")
            break
        cursor = end
    else:
        raise Failure(MALFORMED, "png-truncated")

    require(dimensions is not None and idat, MALFORMED, "png-missing-idat")
    width, height = dimensions
    stride = width * 4 + 1
    stream = zlib.decompressobj()
    scanlines = stream.decompress(b"".join(idat), stride * height + 1)
    require(stream.eof and not stream.unused_data and len(scanlines) == stride * height,
            MALFORMED, "png-scanlines")
    if any(scanlines[::stride]):
        # FFmpeg independently decodes the browser-produced, filtered WEB-005 PNG.
        rgba = subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "image2pipe", "-c:v", "png", "-i", "pipe:0",
             "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-threads:v", "1", "pipe:1"],
            input=data, capture_output=True, check=True,
        ).stdout
        assert len(rgba) == width * height * 4
        rgba_sha = hash_bytes(rgba)
    else:
        decoded = sha256()
        rows = memoryview(scanlines)
        for start in range(0, len(scanlines), stride):
            decoded.update(rows[start + 1:start + stride])
        rgba_sha = decoded.hexdigest()
    return dict(pngBytes=len(data), pngSha256=hash_bytes(data), rgbaSha256=rgba_sha)


def read_buffers(data, b, k):
    # The fixture generator writes fixed ten-byte RFC 1952 headers. Read raw
    # DEFLATE and check the trailer separately to distinguish CRC from ISIZE.
    require(data[:4] == bytes.fromhex("1f8b0800"), MALFORMED, "gzip-header")
    inflater = zlib.decompressobj(-15)
    try:
        raw = inflater.decompress(data[10:], b * k + 1)
    except zlib.error as exc:
        raise Failure(MALFORMED, "gzip-truncated") from exc
    require(len(raw) <= b * k, MALFORMED, "inflate-surplus")
    trailer = inflater.unused_data
    require(inflater.eof and len(trailer) >= 8, MALFORMED, "gzip-truncated")
    require(number(trailer, 0, 4) == binascii.crc32(raw), MALFORMED, "gzip-crc")
    require(number(trailer, 4, 8) == len(raw), MALFORMED, "gzip-isize")
    require(len(trailer) == 8, MALFORMED, "gzip-trailing")
    require(len(raw) == b * k, MALFORMED, "inflate-short")
    pool = [raw[start:start + b] for start in range(0, len(raw), b)]
    require(bytes(b) not in pool, INVALID, "stored-zero")
    require(len(set(pool)) == k, INVALID, "duplicate-buffer")
    return pool


def observe(data, expected, options):
    raw, png, gzip = read_sections(data)
    meta = read_json(raw)
    b, k, reference = check_metadata(meta)
    png_result = read_png(png, reference, options)
    pool = read_buffers(gzip, b, k)
    # Use the regular parser only after exact numeric checks. The corpus uses
    # finite, exactly representable values in every successful Document.
    meta = json.loads(raw)
    del meta["bufferCount"]
    digest = sha256()
    zero = bytes(b)
    count = 0
    document = "document" in expected
    cell_maps = []
    for layer in meta["layers"]:
        indices = layer.pop("cels", [])
        checksums = {}
        for cell in indices:
            index = cell["buffer"]
            buffer = zero if index is None else pool[index]
            digest.update(buffer)
            count += 1
            if document:
                checksums[cell["frameId"]] = hash_bytes(buffer)
        cell_maps.append(checksums)

    canonical_metadata = json.dumps(meta, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    result = dict(outcome="document", metadataSha256=hash_bytes(canonical_metadata),
                  celGridRgbaSha256=digest.hexdigest(), logicalCels=count, distinctBuffers=k)
    if png_result:
        result["reference"] = png_result
    if document:
        for layer, checksums in zip(meta["layers"], cell_maps, strict=True):
            if layer["kind"] == "pixel":
                layer["cels"] = checksums
        result["document"] = meta
    return result


def manual_examples(outcomes):
    """Cross-check the generator's source Documents against the written examples."""
    nil = "00000000-0000-0000-0000-000000000000"
    b = nil[:-1] + "2"
    c = nil[:-1] + "3"

    def rgba_hash(pixels):
        canvas = bytearray(256)
        for offset, color in pixels:
            canvas[offset:offset + 4] = bytes.fromhex(color)
        return hash_bytes(canvas)

    if "seed" in outcomes:
        seed = outcomes["seed"]["document"]
        bottom, upper = seed["layers"]
        assert (seed["name"], seed["width"], seed["height"]) == ("씨앗", 8, 8)
        assert seed["frames"] == [{"id": nil, "durationMs": 100}]
        assert seed["activeFrameId"] == nil and seed["activeLayerId"] == bottom["id"]
        assert seed["nextLayerNumber"] == 7
        assert bottom["name"] == "바탕" and bottom["visible"] and bottom["opacity"] == 1
        assert upper["name"] == "점" and not upper["visible"] and upper["opacity"] == 0.5
        assert bottom["cels"] == {nil: rgba_hash([(104, "ff0000ff")])}
        assert upper["cels"] == {nil: rgba_hash([(104, "0000ffff")])}
        edited = outcomes["seed-edited"]["document"]
        assert edited["layers"][0]["cels"] == {nil: rgba_hash([])}
        assert edited["layers"][2] == dict(upper, visible=True)
        assert edited["layers"][1]["cels"] == {nil: rgba_hash([])}
        assert edited["layers"][1]["automatic"] == 7 and edited["nextLayerNumber"] == 8
        assert edited["activeLayerId"] == edited["layers"][1]["id"]

    if "blink" in outcomes:
        blink = outcomes["blink"]["document"]
        assert (blink["name"], blink["width"], blink["height"]) == ("깜박임", 8, 8)
        assert [(f["id"], f["durationMs"]) for f in blink["frames"]] == [(b, 80), (nil, 160), (c, 240)]
        ref, body, light = blink["layers"]
        assert blink["activeFrameId"] == nil and blink["activeLayerId"] == light["id"]
        assert (ref["name"], body["name"], light["name"]) == ("밑그림", "몸", "빛")
        assert ref["naturalWidth"] == 3 and ref["naturalHeight"] == 2 and ref["opacity"] == 0.5
        assert ref["visible"] and ref["placement"] == dict(x=1, y=2, scale=2, rotation=1)
        assert outcomes["blink"]["reference"]["rgbaSha256"] == hash_bytes(
            bytes.fromhex("00ffffff" + "00000000" * 4 + "ff00ffff"))
        assert body["cels"] == {b: rgba_hash([(132, "ff0000ff")]), nil: rgba_hash([(136, "ff0000ff")]),
                                c: rgba_hash([(140, "ff0000ff")])}
        assert light["cels"] == {b: rgba_hash([(100, "ffffffff")]), nil: rgba_hash([]),
                                 c: rgba_hash([(108, "ffff00ff")])}
        edited = outcomes["blink-edited"]["document"]
        assert edited == dict(blink, layers=[
            ref, body, dict(light, cels=dict(light["cels"], **{nil: rgba_hash([(104, "ffffffff")])})),
        ])
        assert outcomes["blink-edited"]["reference"] == outcomes["blink"]["reference"]

    if "shared" in outcomes:
        checksums = [hash_bytes(bytes.fromhex(rgba)) for rgba in ("00000000", "07000000", "08000000", "09000000")]
        zero, seven, eight, nine = checksums
        shared = outcomes["shared"]["document"]
        lower, upper = shared["layers"]
        assert lower["cels"] == {b: seven, nil: zero, c: eight}
        assert upper["cels"] == {b: eight, nil: seven, c: zero}
        assert outcomes["shared-edited"]["document"] == dict(shared, layers=[
            lower, dict(upper, cels=dict(upper["cels"], **{b: nine})),
        ])
        assert outcomes["shared-renamed"]["document"] == dict(shared, name="Sharee")

    if "names-auto-reference" in outcomes:
        auto_ref, auto_px, custom_px = outcomes["names-auto-reference"]["document"]["layers"]
        manual_ref, manual_first, manual_second = outcomes["names-custom-reference"]["document"]["layers"]
        assert auto_px["name"] == custom_px["name"] == "Layer 3"
        assert auto_px["automatic"] == 3 and custom_px["automatic"] is None
        assert auto_ref["name"] == "Reference" and auto_ref["automatic"] is True
        assert manual_ref == dict(auto_ref, automatic=None)
        assert (manual_first, manual_second) == (auto_px, custom_px)

    if "earth" in outcomes:
        earth = outcomes["earth"]
        ref, *pixels = earth["document"]["layers"]
        assert (ref["naturalWidth"], ref["naturalHeight"], ref["opacity"]) == (3000, 3002, 0.75)
        assert ref["placement"] == dict(x=34, y=-24, scale=0.0625, rotation=1)
        assert earth["reference"]["pngBytes"] == 19_039_344
        assert earth["reference"]["rgbaSha256"] == "e649484690443ac29726af5580915a5aedbb7f7698e5ace50f456ad9db2ac331"
        # Copied independently from archived WEB-005 Chromium readback, in stack order.
        assert [layer["cels"][nil] for layer in pixels] == [
            "a6a1e6aee7f9d8c5e9d618f97fb06592450410a252fcbb0f690755829af4d8e9",
            "f5442ae7523624f8af5dd30a549cdb3363c1f7a64efb9f028144e35a3fb1529f",
            "e4c435e93ca9d00569cb1a255d7b9e5bd40aee1c7e9e0c072e54477db6e74e0a",
            "23180e6fdab1456c80f140b3997edcb5eac7eaea7a278385ad94c6ac626ad824",
        ]


def repaired_crc_cases(directory):
    for key, expected_name in (("crc-title", "Sharee"), ("crc-duration", "Shared"),
                               ("crc-remapped-cel", "Shared")):
        path = directory / (key + ".b2")
        if not path.exists():
            continue
        damaged = bytearray(path.read_bytes())
        end = 28 + number(damaged, 12, 16)
        damaged[24:28] = binascii.crc32(damaged[:24] + damaged[28:end]).to_bytes(4, "little")
        result = observe(damaged, {"document": {}}, {})["document"]
        assert result["name"] == expected_name
        if key == "crc-duration":
            assert [item["durationMs"] for item in result["frames"]] == [81, 160, 240]
        if key == "crc-remapped-cel":
            first_frame = result["frames"][0]["id"]
            assert result["layers"][1]["cels"][first_frame] == hash_bytes(bytes.fromhex("07000000"))
        if key == "crc-title":
            assert bytes(damaged) == (directory / "shared-renamed.b2").read_bytes()
    path = directory / "checksum-vector.b2"
    if path.exists():
        assert path.read_bytes()[24:28].hex() == "68285da1"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--samples", action="store_true", help="Verify the checked-in subset")
    args = parser.parse_args()
    pinned = json.loads((ROOT / "manifest.json").read_bytes())
    cases = pinned["fixtures"]
    if args.samples:
        files = {file.name for file in args.directory.glob("*.b2")}
        cases = {key: cases[key] for key in pinned["samples"]}
        required = {case["file"] for case in cases.values()}
        missing = sorted(required - files)
        unexpected = sorted(files - required)
        assert not missing and not unexpected, f"Sample set mismatch. Missing {missing}, unexpected {unexpected}"
    else:
        assert json.loads((args.directory / "manifest.json").read_bytes()) == pinned, "Fixture manifest drift"
        assert {case["file"] for case in cases.values()} == {path.name for path in args.directory.glob("*.b2")}
    results = {}
    failures = 0
    for key, case in cases.items():
        expected = case["expected"]
        data = (args.directory / case["file"]).read_bytes()
        assert (len(data), hash_bytes(data)) == (case["bytes"], case["sha256"]), key
        try:
            result = observe(data, expected, case.get("requires", {}))
        except Failure as issue:
            result = issue.outcome
        assert result == expected, f"{key}: expected {expected.get('reason', expected)}, got {result}"
        if expected["outcome"] == "document":
            results[key] = result
        else:
            if not args.samples:
                assert cases[case["base"]]["expected"]["outcome"] == "document", key
            failures += 1
    manual_examples(results)
    repaired_crc_cases(args.directory)
    print(f"Verified {len(cases)} pinned files: {len(results)} Documents, {failures} expected errors")


if __name__ == "__main__":
    main()
