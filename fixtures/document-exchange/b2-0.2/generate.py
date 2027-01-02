"""Materialize the versioned fixture corpus without invoking a product codec."""

import argparse
import gzip
import json
import struct
import zlib
from copy import deepcopy
from dataclasses import dataclass, replace
from hashlib import sha256, shake_256
from pathlib import Path

MIB = 1 << 20
SIGNATURE = b"DOTORIXL"
A = "00000000-0000-0000-0000-000000000000"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
EARTH_PNG_SHA = "78e7dc04afd6d53ac8803636070cce100d1b39ac6a6e65e3dd53249c777f6d8d"
ROOT = Path(__file__).resolve().parent
SAMPLE_KEYS = (
    "all-null", "blink", "blink-edited", "checksum-vector", "crc-bit", "crc-duration",
    "crc-length-transfer", "crc-remapped-cel", "crc-title", "missing-pixel-automatic",
    "names-auto-reference", "names-custom-reference", "pixel-automatic-true",
    "reference-automatic-number", "reference-only", "seed", "seed-edited", "shared",
    "shared-edited", "shared-renamed", "unknown-version",
)


def uuid(number):
    return f"00000000-0000-0000-0000-{number:012x}"


def digest(data):
    return sha256(data).hexdigest()


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()


def rgba(width, height, pixels):
    data = bytearray(width * height * 4)
    for x, y, color in pixels:
        offset = (y * width + x) * 4
        data[offset:offset + 4] = bytes.fromhex(color)
    return bytes(data)


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def add_ztxt(image, content):
    return image[:33] + chunk(b"zTXt", content) + image[33:]


def png(width, height, rgba_rows=None, before_idat=b"", exact_size=None):
    stride = width * 4
    if rgba_rows is None:
        scanlines = bytes((stride + 1) * height)
    else:
        assert len(rgba_rows) == stride * height
        scanlines = b"".join(b"\0" + rgba_rows[i:i + stride] for i in range(0, len(rgba_rows), stride))
    header = chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    if exact_size is None:
        compressed = zlib.compress(scanlines, 9)
    else:
        # Choose the number of stored blocks so IDAT alone reaches the byte cap.
        overhead = exact_size - len(scanlines) - 63 - len(before_idat)  # PNG framing and zlib header/trailer
        assert overhead >= 0 and overhead % 5 == 0
        compressed = b"\x78\x01" + stored_deflate(scanlines, overhead // 5)
        compressed += struct.pack(">I", zlib.adler32(scanlines))
    result = PNG_SIGNATURE + header + before_idat + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")
    if exact_size is not None:
        assert len(result) == exact_size
    return result


def stored_deflate(raw, blocks=None):
    if blocks is None:
        blocks = max(1, (len(raw) + 65_534) // 65_535)
    block_size = (len(raw) + blocks - 1) // blocks
    assert block_size <= 65_535
    chunks = []
    for index in range(blocks):
        block = raw[index * block_size:(index + 1) * block_size]
        chunks.extend((struct.pack("<BHH", index == blocks - 1, len(block), 65535 - len(block)), block))
    return b"".join(chunks)


def member(raw, stored=False):
    if stored:
        return (
            bytes.fromhex("1f8b08000000000000ff") + stored_deflate(raw)
            + struct.pack("<II", zlib.crc32(raw), len(raw))
        )
    return gzip.compress(raw, compresslevel=9, mtime=0)


@dataclass(frozen=True)
class FileParts:
    metadata: bytes
    reference: bytes
    stream: bytes

    def encode(self, *, declared=None, signature=SIGNATURE, version=(0, 2)):
        lengths = declared or tuple(map(len, (self.metadata, self.reference, self.stream)))
        prefix = struct.pack("<8sHHIII", signature, *version, *lengths)
        crc = zlib.crc32(self.metadata, zlib.crc32(prefix))
        return prefix + struct.pack("<I", crc) + self.metadata + self.reference + self.stream


def pixel_layer(number, name, row, *, automatic=None, opacity=1, visible=True):
    return dict(id=uuid(number), kind="pixel", name=name, automatic=automatic, opacity=opacity,
                visible=visible, cels=row)


def reference_layer(name, width, height, *, number=90, automatic=None, opacity=0.5,
                    placement=(1, 2, 2, 1)):
    return dict(id=uuid(number), kind="reference", name=name, automatic=automatic, visible=True,
                opacity=opacity, naturalWidth=width, naturalHeight=height,
                placement=dict(zip(("x", "y", "scale", "rotation"), placement)))


@dataclass(frozen=True)
class Drawing:
    metadata: dict
    png: bytes = b""
    reference_rgba_sha: str | None = None

    def encode(self, *, stored=False):
        # The input is a Document with raw Cels. Interning is only used to encode the fixture.
        metadata = deepcopy(self.metadata)
        seen = {}
        for layer in metadata["layers"]:
            if layer["kind"] != "pixel":
                continue
            layer["cels"] = [
                {"frameId": frame["id"], "buffer": seen.setdefault(raw, len(seen)) if raw else None}
                for frame, raw in zip(metadata["frames"], layer["cels"], strict=True)
            ]
        metadata["bufferCount"] = len(seen)
        return FileParts(json_bytes(metadata), self.png, member(b"".join(seen), stored=stored))

    def expectation(self, *, detailed=False):
        # Derive the oracle from input Cels in Document order, with no wire buffer indices.
        metadata = deepcopy(self.metadata)
        grid = sha256()
        zero = bytes(metadata["width"] * metadata["height"] * 4)
        document = deepcopy(metadata) if detailed else None
        count = 0
        distinct = set()
        for index, layer in enumerate(metadata["layers"]):
            if layer["kind"] != "pixel":
                continue
            row = layer.pop("cels")
            if detailed:
                document["layers"][index]["cels"] = dict(
                    (frame["id"], digest(raw or zero))
                    for frame, raw in zip(metadata["frames"], row, strict=True)
                )
            for raw in row:
                grid.update(raw or zero)
                count += 1
                if raw:
                    distinct.add(raw)
        result = {
            "metadataSha256": digest(json_bytes(metadata)),
            "celGridRgbaSha256": grid.hexdigest(),
            "logicalCels": count,
            "distinctBuffers": len(distinct),
        }
        if self.png:
            result["reference"] = {
                "pngBytes": len(self.png),
                "pngSha256": digest(self.png),
                "rgbaSha256": self.reference_rgba_sha,
            }
        if detailed:
            result["document"] = document
        return result


def drawing(name, width, height, layers, *, frames=((A, 100),), active_layer=None, active_frame=A,
            counter=7, untitled=None, ref_png=b"", ref_rgba_sha=None):
    return Drawing(dict(name=name, untitledNumber=untitled, width=width, height=height,
                        activeLayerId=active_layer or layers[-1]["id"], activeFrameId=active_frame,
                        nextLayerNumber=counter, layers=layers,
                        frames=[dict(id=key, durationMs=time) for key, time in frames]),
                   ref_png, ref_rgba_sha)


def grid(width, height, layers, frames, unique=0, empty=0, noisy=False):
    cel_bytes = width * height * 4
    distinct = [
        (index + 1).to_bytes(4, "little") + (
            shake_256(f"SHARED-003 noise {index}".encode()).digest(cel_bytes - 4)
            if noisy else bytes(cel_bytes - 4)
        )
        for index in range(unique)
    ]
    cels = [None if not unique or i < empty else distinct[(i - empty) % unique]
            for i in range(layers * frames)]
    return drawing("Grid", width, height,
                   [pixel_layer(100 + i, f"Pixel {i + 1}", cels[i * frames:(i + 1) * frames])
                    for i in range(layers)],
                   frames=[(uuid(i), 100) for i in range(frames)])


def skyline():
    # Port of WEB-005 artwork() at archive/web-005-007, preserving its random call order.
    state = 0x5EED
    layers = [bytearray(256 * 256 * 4) for _ in range(4)]

    def random(limit):
        nonlocal state
        state = (state * 1664525 + 1013904223) & 0xffffffff
        return (state * limit) >> 32

    def plot(layer, x, y, *color):
        offset = 4 * (y * 256 + x)
        layers[layer][offset:offset + 4] = bytes((*color, 255))

    for x in range(256):
        if x % 8 == 0:
            horizon = 70 + random(80)
        if x % 16 == 0:
            roof = 128 + random(72)
        for y in range(256):
            dither = random(10)
            if (x - 128) ** 2 + (y - 70) ** 2 > 58 ** 2:
                plot(0, x, y, 20 + y // 2 + dither, 22 + dither, 80 + random(20))
            if y >= horizon:
                plot(1, x, y, 46 + dither, 42 + random(12), 72 + dither)
            if y >= roof:
                plot(2, x, y, 18 + dither, 20 + random(8), 35 + dither)
                if x % 4 < 2 and y % 6 < 3 and random(4):
                    plot(3, x, y, 180 + random(76), 95 + random(130), 52 + random(90))
    names = ("Dusk", "Distant towers", "Street", "Windows")
    return [pixel_layer(i, name, [bytes(data)]) for i, (name, data) in enumerate(zip(names, layers), 1)]


class Pack:
    def __init__(self, output):
        self.output = output
        self.cases = {}
        self.bases = {}

    def write(self, key, data, expected, base=None):
        assert key not in self.cases
        file = key + ".b2"
        (self.output / file).write_bytes(data)
        entry = dict(file=file, bytes=len(data), sha256=digest(data), expected=expected)
        if base:
            entry["base"] = base
        self.cases[key] = entry

    def valid(self, key, art, *, detailed=False, stored=False, json_size=None, total_size=None):
        parts = art.encode(stored=stored)
        if total_size is not None:
            json_size = total_size - 28 - len(parts.reference) - len(parts.stream)
        if json_size is not None:
            assert len(parts.metadata) <= json_size
            parts = replace(parts, metadata=parts.metadata.ljust(json_size))
        self.bases[key] = parts
        self.write(key, parts.encode(), dict(outcome="document", **art.expectation(detailed=detailed)))

    def invalid(self, key, base, family, reason, change):
        parts = self.bases[base]
        modified = change(parts)
        data = modified.encode() if isinstance(modified, FileParts) else modified
        assert data != parts.encode(), key
        self.write(key, data, dict(outcome="error", family=family, reason=reason), base)

    def metadata(self, key, base, family, reason, path, value):
        def change(parts):
            metadata = json.loads(parts.metadata)
            target = metadata
            for part in path[:-1]:
                target = target[part]
            if value is DELETE:
                del target[path[-1]]
            else:
                target[path[-1]] = value
            return replace(parts, metadata=json_bytes(metadata))

        self.invalid(key, base, family, reason, change)


DELETE = object()
INVALID = "Invalid Document"
MALFORMED = "Malformed"
LIMIT = "Profile exceeded"
UNSUPPORTED = "Unsupported version or feature"


def examples(pack, earth):
    b, c = uuid(2), uuid(3)
    frames = ((b, 80), (A, 160), (c, 240))
    red = "ff0000ff"
    blue = "0000ffff"
    white = "ffffffff"
    seed = drawing("씨앗", 8, 8, [
        pixel_layer(10, "바탕", [rgba(8, 8, [(2, 3, red)])]),
        pixel_layer(11, "점", [rgba(8, 8, [(2, 3, blue)])], opacity=0.5, visible=False),
    ], active_layer=uuid(10))
    pack.valid("seed", seed, detailed=True)
    seed_edited = deepcopy(seed)
    seed_edited.metadata["layers"][0]["cels"][0] = None
    seed_edited.metadata["layers"][1]["visible"] = True
    seed_edited.metadata["layers"].insert(1, pixel_layer(12, "레이어 7", [None], automatic=7))
    seed_edited.metadata.update(nextLayerNumber=8, activeLayerId=uuid(12))
    pack.valid("seed-edited", seed_edited, detailed=True)

    ref_pixels = rgba(3, 2, [(0, 0, "00ffffff"), (2, 1, "ff00ffff")])
    small_png = png(3, 2, ref_pixels)
    blink = drawing("깜박임", 8, 8, [
        reference_layer("밑그림", 3, 2),
        pixel_layer(10, "몸", [rgba(8, 8, [(x, 4, red)]) for x in (1, 2, 3)]),
        pixel_layer(11, "빛", [rgba(8, 8, [(1, 3, white)]), None, rgba(8, 8, [(3, 3, "ffff00ff")])]),
    ], frames=frames, ref_png=small_png, ref_rgba_sha=digest(ref_pixels))
    pack.valid("blink", blink, detailed=True)
    blink_edited = deepcopy(blink)
    blink_edited.metadata["layers"][2]["cels"][1] = rgba(8, 8, [(2, 3, white)])
    pack.valid("blink-edited", blink_edited, detailed=True)

    shared = drawing("Shared", 1, 1, [
        pixel_layer(11, "Lower", [bytes.fromhex("07000000"), None, bytes.fromhex("08000000")]),
        pixel_layer(10, "Upper", [bytes.fromhex("08000000"), bytes.fromhex("07000000"), None]),
    ], frames=frames, active_frame=b)
    pack.valid("shared", shared, detailed=True)
    shared_edited = deepcopy(shared)
    shared_edited.metadata["layers"][1]["cels"][0] = bytes.fromhex("09000000")
    pack.valid("shared-edited", shared_edited, detailed=True)
    shared_renamed = deepcopy(shared)
    shared_renamed.metadata["name"] = "Sharee"
    pack.valid("shared-renamed", shared_renamed, detailed=True)

    for key, marker in (("names-auto-reference", True), ("names-custom-reference", None)):
        names = drawing("Untitled 4", 1, 1, [
            reference_layer("Reference", 3, 2, automatic=marker),
            pixel_layer(10, "Layer 3", [None], automatic=3),
            pixel_layer(11, "Layer 3", [None]),
        ], untitled=4, ref_png=small_png, ref_rgba_sha=digest(ref_pixels))
        pack.valid(key, names, detailed=True)
    pack.valid("reference-only", drawing("Underlay", 1, 1, [reference_layer("Reference", 3, 2,
               automatic=True)], frames=frames, ref_png=small_png, ref_rgba_sha=digest(ref_pixels)),
               detailed=True)

    # This valid zTXt uses the verifier's default budget without a manifest override.
    annotated_png = add_ztxt(small_png, b"Comment\0\0" + zlib.compress(b"Reference"))
    pack.valid("png-ztext-default-budget", drawing(
        "Underlay", 1, 1, [reference_layer("Reference", 3, 2)], ref_png=annotated_png,
        ref_rgba_sha=digest(ref_pixels)))

    if earth:
        photo = earth.read_bytes()
        assert len(photo) == 19_039_344 and digest(photo) == EARTH_PNG_SHA, "Different Earth PNG"
        city = drawing("City", 256, 256, [
            reference_layer("Apollo 17", 3000, 3002, number=5, opacity=0.75,
                            placement=(34, -24, 0.0625, 1)),
            *skyline(),
        ], counter=5, ref_png=photo,
            ref_rgba_sha="e649484690443ac29726af5580915a5aedbb7f7698e5ace50f456ad9db2ac331")
        pack.valid("earth", city, detailed=True)


def boundaries(pack):
    pack.valid("all-null", grid(1, 1, 1, 1), detailed=True)
    for width, height in ((256, 1), (1, 256), (256, 256)):
        pack.valid(f"canvas-{width}x{height}", grid(width, height, 1, 1, unique=1))
    at_limits = drawing("한" * 341 + "a", 1, 1, [
        pixel_layer(10, "Low", [None, None], opacity=0),
        pixel_layer(11, "High", [None, None], opacity=1, automatic=0xfffffffd),
    ], frames=((A, 1), (uuid(1), 60_000)), counter=0xfffffffe, untitled=0xffffffff)
    pack.valid("values-at-limits", at_limits, detailed=True)
    below = deepcopy(at_limits)
    below.metadata["name"] = "한" * 341
    below.metadata["frames"][1]["durationMs"] = 59_999
    pack.valid("values-below-limits", below)
    for key, layers, frames in (("layers-at-limit", 64, 1), ("layers-below-limit", 63, 1),
                                ("frames-at-limit", 1, 512), ("frames-below-limit", 1, 511),
                                ("cels-at-limit", 64, 64), ("cels-below-limit", 63, 65)):
        pack.valid(key, grid(1, 1, layers, frames))
    pack.valid("json-at-limit", grid(1, 1, 1, 1), json_size=MIB)
    pack.valid("json-below-limit", grid(1, 1, 1, 1), json_size=MIB - 1)
    pack.valid("grid-at-limit", grid(256, 256, 4, 64))
    pack.valid("inflated-at-limit", grid(256, 256, 4, 64, unique=256))
    pack.valid("inflated-below-limit", grid(256, 256, 4, 64, unique=255))
    pack.valid("full-grid-one-buffer", grid(256, 256, 4, 64, unique=1))
    pack.valid("one-buffer-one-cel", grid(256, 256, 1, 1, unique=1))
    pack.valid("mixed-grid", grid(256, 256, 8, 30, unique=80, empty=40))
    pack.valid("noise-62947407", grid(256, 256, 8, 30, unique=240, noisy=True),
               stored=True, total_size=62_947_407)
    near_encoded_limit = grid(256, 256, 4, 63, unique=252)
    pack.valid("encoded-below-limit", near_encoded_limit, stored=True, total_size=64 * MIB - 1)
    pack.valid("encoded-at-limit", near_encoded_limit, stored=True, total_size=64 * MIB)

    for key, width, height in (("png-min", 1, 1), ("png-axes-area-at-limit", 8192, 2048),
                               ("png-height-at-limit", 1, 8192),
                               ("png-area-below-limit", 4095, 4097),
                               ("png-area-over-control", 4096, 4096)):
        pack.valid(key, drawing("PNG limits", 1, 1, [reference_layer("Underlay", width, height)],
                   ref_png=png(width, height), ref_rgba_sha=digest(bytes(width * height * 4))))
    # Different canvas factors make the number of stored blocks integral at P and P+1.
    for key, width, height, excess in (("png-encoded-below-limit", 8192, 1023, -1),
                                       ("png-encoded-at-limit", 8192, 1023, 0),
                                       ("png-encoded-over-limit", 8192, 1022, 1)):
        size = 32 * MIB + excess
        # A short ancillary private chunk adjusts the IDAT framing congruence.
        tweak = (size - (width * 4 + 1) * height - 63 - 12) % 5
        padding = chunk(b"vpAg", bytes(tweak))
        normal = drawing("PNG encoded", 1, 1, [reference_layer("Underlay", width, height)],
                         ref_png=png(width, height),
                         ref_rgba_sha=digest(bytes(width * height * 4)))
        if excess <= 0:
            image = png(width, height, before_idat=padding, exact_size=size)
            pack.valid(key, replace(normal, png=image))
        else:
            pack.valid("png-encoded-over-control", normal)
            pack.invalid(key, "png-encoded-over-control", LIMIT, "png-encoded-limit",
                         lambda parts: replace(parts, reference=png(
                             width, height, before_idat=padding, exact_size=size)))


def metadata_errors(pack):
    fields = [
        ("missing-pixel-automatic", "names-auto-reference", MALFORMED, "missing-field",
         ("layers", 2, "automatic"), DELETE),
        ("missing-reference-automatic", "names-custom-reference", MALFORMED, "missing-field",
         ("layers", 0, "automatic"), DELETE),
        ("pixel-automatic-true", "names-auto-reference", INVALID, "automatic-kind",
         ("layers", 1, "automatic"), True),
        ("reference-automatic-number", "names-auto-reference", INVALID, "automatic-kind",
         ("layers", 0, "automatic"), 3),
        ("automatic-number-zero", "names-auto-reference", INVALID, "automatic-number",
         ("layers", 1, "automatic"), 0),
        ("non-object-layer", "shared", MALFORMED, "wrong-type", ("layers", 0), False),
        ("unknown-layer-kind", "shared", UNSUPPORTED, "unknown-kind", ("layers", 0, "kind"), "vector"),
        ("unknown-field", "shared", UNSUPPORTED, "unknown-field", ("selection",), None),
        ("missing-title", "shared", MALFORMED, "missing-field", ("name",), DELETE),
        ("wrong-visible-type", "shared", MALFORMED, "wrong-type", ("layers", 0, "visible"), 1),
        ("counter-reuse", "names-auto-reference", INVALID, "counter-reuse", ("nextLayerNumber",), 3),
        ("counter-exhausted", "values-at-limits", LIMIT, "counter-exhausted", ("nextLayerNumber",), 0xffffffff),
        ("counter-zero", "shared", INVALID, "counter-value", ("nextLayerNumber",), 0),
        ("untitled-zero", "names-auto-reference", INVALID, "untitled-value", ("untitledNumber",), 0),
        ("dangling-layer", "shared", INVALID, "active-layer", ("activeLayerId",), uuid(250)),
        ("dangling-frame", "shared", INVALID, "active-frame", ("activeFrameId",), uuid(250)),
        ("duplicate-layer-id", "shared", INVALID, "duplicate-id", ("layers", 0, "id"), uuid(10)),
        ("duplicate-frame-id", "shared", INVALID, "duplicate-id", ("frames", 2, "id"), A),
        ("invalid-uuid", "shared", INVALID, "invalid-uuid", ("frames", 2, "id"), "invalid"),
        ("duplicate-id-pair", "shared", INVALID, "duplicate-cel", ("layers", 0, "cels", 2, "frameId"), A),
        ("reversed-frame-row", "shared", INVALID, "cel-order", ("layers", 0, "cels"), [
            {"frameId": uuid(3), "buffer": 1}, {"frameId": A, "buffer": None},
            {"frameId": uuid(2), "buffer": 0},
        ]),
        ("short-cel-row", "shared", INVALID, "cel-count", ("layers", 0, "cels", 2), DELETE),
        ("missing-null-entry", "shared", INVALID, "cel-count", ("layers", 0, "cels", 1), DELETE),
        ("reference-has-cels", "reference-only", INVALID, "reference-cels", ("layers", 0, "cels"), []),
        ("first-index-one", "shared", INVALID, "buffer-order", ("layers", 0, "cels", 0, "buffer"), 1),
        ("skipped-index", "shared-edited", INVALID, "buffer-order", ("layers", 0, "cels", 2, "buffer"), 2),
        ("unused-index", "shared-edited", INVALID, "unused-buffer", ("layers", 1, "cels", 0, "buffer"), 1),
        ("buffer-count-mismatch", "shared", INVALID, "unused-buffer", ("bufferCount",), 3),
        ("buffer-count-over-grid", "shared", INVALID, "buffer-count", ("bufferCount",), 7),
        ("buffer-count-fraction", "shared", INVALID, "buffer-count", ("bufferCount",), 2.5),
        ("missing-buffer-field", "shared", MALFORMED, "missing-field",
         ("layers", 0, "cels", 1, "buffer"), DELETE),
        ("negative-index", "shared", INVALID, "buffer-index", ("layers", 0, "cels", 0, "buffer"), -1),
        ("fractional-index", "shared", INVALID, "buffer-index", ("layers", 0, "cels", 0, "buffer"), 0.5),
        ("out-of-range-index", "shared", INVALID, "buffer-index", ("layers", 0, "cels", 0, "buffer"), 2),
        ("string-index", "shared", MALFORMED, "wrong-type", ("layers", 0, "cels", 0, "buffer"), "0"),
        ("duration-zero", "values-at-limits", INVALID, "duration-value", ("frames", 0, "durationMs"), 0),
        ("duration-fraction", "shared", INVALID, "duration-value", ("frames", 0, "durationMs"), 80.5),
        ("name-over-limit", "values-at-limits", LIMIT, "name-limit", ("name",), "한" * 341 + "ab"),
        ("layer-name-over-limit", "seed", LIMIT, "name-limit", ("layers", 0, "name"), "한" * 342),
        ("opacity-negative", "shared", INVALID, "opacity-value", ("layers", 0, "opacity"), -0.125),
        ("scale-zero", "blink", INVALID, "placement-scale", ("layers", 0, "placement", "scale"), 0),
        ("turn-four", "blink", INVALID, "placement-turn", ("layers", 0, "placement", "rotation"), 4),
        ("turn-fraction", "blink", INVALID, "placement-turn", ("layers", 0, "placement", "rotation"), 0.5),
        ("turn-negative", "blink", INVALID, "placement-turn", ("layers", 0, "placement", "rotation"), -1),
    ]
    fields += [
        (f"duration-{value}", "values-at-limits", LIMIT, "duration-limit", ("frames", 1, "durationMs"), value)
        for value in (60_001, 65_535)
    ]
    fields += [
        (f"canvas-{axis}-{key}", "all-null", family, reason, (axis,), value)
        for axis in ("width", "height")
        for key, value, family, reason in (
            ("zero", 0, INVALID, "dimension-value"), ("negative", -1, INVALID, "dimension-value"),
            ("fraction", 1.5, INVALID, "dimension-value"), ("over-u32", 2**32, INVALID, "dimension-value"),
            ("257", 257, LIMIT, "axis-limit"),
        )
    ]
    for item in fields:
        pack.metadata(*item)

    def edit_raw(key, base, family, reason, before, after):
        def mutate(parts):
            assert before in parts.metadata
            return replace(parts, metadata=parts.metadata.replace(before, after, 1))
        pack.invalid(key, base, family, reason, mutate)

    edit_raw("invalid-utf8", "shared", MALFORMED, "utf8", b'Shared', b'\xffhared')
    edit_raw("duplicate-escaped-key", "shared", MALFORMED, "duplicate-key",
             b'"name":"Shared"', b'"name":"Shared","n\\u0061me":"Shared"')
    edit_raw("broken-json", "shared", MALFORMED, "json-syntax", b'"name":"Shared"', b'"name":')
    edit_raw("nan-literal", "shared", MALFORMED, "json-syntax", b'"opacity":1', b'"opacity":NaN')
    edit_raw("unpaired-surrogate", "shared", MALFORMED, "unicode",
             b'"name":"Shared"', b'"name":"\\ud800"')
    edit_raw("opacity-rounds-to-one", "shared", INVALID, "opacity-value",
             b'"opacity":1', b'"opacity":1.00000000000000000001')
    edit_raw("opacity-rounds-to-zero", "shared", INVALID, "opacity-value",
             b'"opacity":1', b'"opacity":-1e-500')
    edit_raw("nonfinite-position", "blink", INVALID, "placement-geometry", b'"x":1', b'"x":1e400')
    edit_raw("f32-scale-underflow", "blink", INVALID, "placement-scale", b'"scale":2', b'"scale":1e-50')
    edit_raw("f32-geometry-overflow", "blink", INVALID, "placement-geometry",
             b'"scale":2', b'"scale":2e38')
    edit_raw("dimension-rounds-to-integer", "all-null", INVALID, "dimension-value",
             b'"width":1', b'"width":1.00000000000000000001')
    edit_raw("exponent-integer-token", "all-null", INVALID, "dimension-value", b'"width":1', b'"width":1e0')

    for depth in (16, 17):
        # Root is at depth 1. A parser can hit these limits before shape validation.
        pack.invalid(f"json-depth-{depth}", "all-null", LIMIT if depth == 17 else UNSUPPORTED,
                     "json-depth-limit" if depth == 17 else "unknown-field",
                     lambda parts: replace(parts, metadata=parts.metadata[:-1] + b',"probe":'
                                           + b"[" * (depth - 1) + b"0"
                                           + b"]" * (depth - 1) + b"}"))

    pack.invalid("json-tokens-over-limit", "all-null", LIMIT, "json-token-limit",
                 lambda parts: replace(parts, metadata=parts.metadata[:-1] + b',"probe":['
                                       + b"0," * 100_000 + b"0]}"))

    def geometry_case(key, width, height):
        def change(parts):
            metadata = json.loads(parts.metadata)
            metadata.update(width=width, height=height)
            return replace(parts, metadata=json_bytes(metadata))
        pack.invalid(key, "all-null", LIMIT, "axis-limit", change)

    geometry_case("canvas-320x180", 320, 180)
    geometry_case("canvas-320x256", 320, 256)
    geometry_case("canvas-u32-product", 0xffffffff, 0xffffffff)

    def adjust_grid(key, base, reason, *, width=1, height=1, layers, frames):
        pack.invalid(key, base, LIMIT, reason, lambda _: grid(width, height, layers, frames).encode())

    adjust_grid("layers-over-limit", "layers-at-limit", "layer-limit", layers=65, frames=1)
    adjust_grid("frames-over-limit", "frames-at-limit", "frame-limit", layers=1, frames=513)
    adjust_grid("cels-over-limit", "cels-at-limit", "cel-limit", layers=17, frames=241)
    adjust_grid("grid-over-limit", "grid-at-limit", "logical-byte-limit",
                width=256, height=256, layers=4, frames=65)

    def no_layers(parts):
        document = json.loads(parts.metadata)
        document["layers"] = []
        return replace(parts, metadata=json_bytes(document))
    pack.invalid("empty-layer-stack", "all-null", INVALID, "empty-layer-stack", no_layers)
    pack.metadata("empty-frames", "all-null", INVALID, "empty-frames", ("frames",), [])

    def ref_order(parts, duplicate):
        metadata = json.loads(parts.metadata)
        if duplicate:
            extra = dict(metadata["layers"][0], id=uuid(91))
            metadata["layers"].insert(0, extra)
        else:
            metadata["layers"][0], metadata["layers"][1] = metadata["layers"][1], metadata["layers"][0]
        return replace(parts, metadata=json_bytes(metadata))
    pack.invalid("duplicate-reference", "blink", INVALID, "reference-count", lambda p: ref_order(p, True))
    pack.invalid("reference-above-pixel", "blink", INVALID, "reference-order", lambda p: ref_order(p, False))


def framing_errors(pack):
    for key, signature in (("wrong-signature", b"XOTORIXL"), ("w005-signature", b"W005\0\0\0\0"),
                           ("experiment-signature", b"XCHTEST!")):
        pack.invalid(key, "shared", "Wrong signature", "signature",
                     lambda parts: parts.encode(signature=signature))
    pack.invalid("old-v1-header", "shared", UNSUPPORTED, "version", lambda parts:
                 parts.encode(version=(1, 0))[:24] + parts.encode()[28:])
    pack.invalid("unknown-version", "shared", UNSUPPORTED, "version",
                 lambda parts: parts.encode(version=(0, 3)))
    pack.invalid("missing-checksum", "shared", MALFORMED, "section-length",
                 lambda parts: parts.encode()[:24] + parts.encode()[28:])
    pack.invalid("truncated-header", "shared", MALFORMED, "header-length",
                 lambda parts: parts.encode()[:27])
    pack.invalid("truncated-json", "shared", MALFORMED, "section-length",
                 lambda parts: parts.encode()[:28 + len(parts.metadata) - 1])
    pack.invalid("truncated-section", "shared", MALFORMED, "section-length",
                 lambda parts: parts.encode()[:-1])
    pack.invalid("file-suffix", "shared", MALFORMED, "section-length",
                 lambda parts: parts.encode() + b"\0")
    pack.invalid("wrapped-lengths", "shared", LIMIT, "encoded-limit",
                 lambda parts: parts.encode(declared=(len(parts.metadata), 0, 0xffffffff
                                                     + 1 - len(parts.metadata))))
    pack.invalid("empty-json-section", "all-null", MALFORMED, "empty-json",
                 lambda parts: replace(parts, metadata=b""))
    for key, base in (("json-over-limit", "json-at-limit"), ("encoded-over-limit", "encoded-at-limit")):
        pack.invalid(key, base, LIMIT, "json-byte-limit" if key.startswith("json") else "encoded-limit",
                     lambda parts: replace(parts, metadata=parts.metadata + b" "))

    def flip(parts, at):
        data = bytearray(parts.encode())
        data[at] ^= 1
        return bytes(data)

    def remap(parts):
        upper = b'"buffer":1,"frameId":"' + uuid(2).encode()
        offset = parts.metadata.index(upper) + len(b'"buffer":')
        return flip(parts, 28 + offset)

    def move_length(parts):
        data = bytearray(parts.encode())
        struct.pack_into("<II", data, 16, len(parts.reference) + 1, len(parts.stream) - 1)
        return bytes(data)

    for key, base, change in (
        ("crc-remapped-cel", "shared", remap),
        ("crc-title", "shared", lambda p: flip(p, 28 + p.metadata.index(b"Shared") + 5)),
        ("crc-duration", "shared", lambda p: flip(p, 28 + p.metadata.index(b"80") + 1)),
        ("crc-length-transfer", "blink", move_length),
        ("crc-bit", "shared", lambda p: flip(p, 24)),
    ):
        pack.invalid(key, base, MALFORMED, "header-json-checksum", change)
    # The normative CRC vector still fails the later schema check.
    pack.invalid("checksum-vector", "all-null", MALFORMED, "missing-field",
                 lambda parts: replace(parts, metadata=b"{}"))


def payload_errors(pack):
    pack.invalid("absent-gzip", "all-null", MALFORMED, "empty-gzip",
                 lambda parts: replace(parts, stream=b""))
    pack.invalid("zero-grid-output-byte", "all-null", MALFORMED, "inflate-surplus",
                 lambda parts: replace(parts, stream=member(b"\0")))
    pack.invalid("stored-zero", "shared", INVALID, "stored-zero",
                 lambda parts: replace(parts, stream=member(bytes.fromhex("0000000008000000"))))
    pack.invalid("duplicate-buffers", "shared", INVALID, "duplicate-buffer",
                 lambda parts: replace(parts, stream=member(bytes.fromhex("0700000007000000"))))
    for label, size in (("short", 7), ("surplus-byte", 9), ("surplus-buffer", 12)):
        pack.invalid(f"inflate-{label}", "shared", MALFORMED,
                     "inflate-short" if size < 8 else "inflate-surplus",
                     lambda parts: replace(parts, stream=member(
                         (gzip.decompress(parts.stream) + bytes.fromhex("09000000"))[:size])))
    pack.invalid("inflated-limit-overrun", "inflated-at-limit", MALFORMED, "inflate-surplus",
                 lambda parts: replace(parts, stream=member(gzip.decompress(parts.stream) + b"\0")))
    for key, offset in (("gzip-crc", -8), ("gzip-isize", -4)):
        def corrupt_trailer(parts):
            stream = bytearray(parts.stream)
            stream[offset] ^= 1
            return replace(parts, stream=bytes(stream))
        pack.invalid(key, "shared", MALFORMED, key, corrupt_trailer)
    pack.invalid("gzip-truncated", "shared", MALFORMED, "gzip-truncated",
                 lambda parts: replace(parts, stream=parts.stream[:-9]))
    pack.invalid("gzip-second-member", "shared", MALFORMED, "gzip-trailing",
                 lambda parts: replace(parts, stream=parts.stream + member(b"")))
    pack.invalid("gzip-trailing-byte", "shared", MALFORMED, "gzip-trailing",
                 lambda parts: replace(parts, stream=parts.stream + b"\0"))

    pack.invalid("missing-png", "reference-only", INVALID, "png-presence",
                 lambda parts: replace(parts, reference=b""))
    pack.invalid("orphan-png", "shared", INVALID, "png-presence",
                 lambda parts: replace(parts, reference=pack.bases["reference-only"].reference))
    pack.metadata("png-ihdr-mismatch", "reference-only", INVALID, "png-dimensions",
                  ("layers", 0, "naturalWidth"), 4)
    for key, data, reason in (
        ("png-duplicate-ihdr", lambda data: data[:33] + data[8:33] + data[33:], "png-duplicate-ihdr"),
        ("png-missing-idat", lambda data: data[:33] + data[-12:], "png-missing-idat"),
        ("png-bad-crc", lambda data: data[:-1] + bytes([data[-1] ^ 1]), "png-crc"),
        ("png-truncated-chunk", lambda data: data[:-2], "png-truncated"),
        ("png-trailing", lambda data: data + b"\0", "png-trailing"),
        ("png-second-image", lambda data: data * 2, "png-trailing"),
        ("png-animation", lambda data: data[:33] + chunk(b"acTL", struct.pack(">II", 1, 0)) + data[33:],
         "png-animation"),
    ):
        pack.invalid(key, "reference-only", MALFORMED, reason,
                     lambda parts: replace(parts, reference=data(parts.reference)))

    for key, base, width, height, reason in (
        ("png-width-over-limit", "png-axes-area-at-limit", 8193, 1, "png-axis-limit"),
        ("png-height-over-limit", "png-height-at-limit", 1, 8193, "png-axis-limit"),
        ("png-area-over-limit", "png-area-over-control", 4096, 4097, "png-area-limit"),
    ):
        image = drawing("PNG limits", 1, 1, [reference_layer("Underlay", width, height)],
                        ref_png=png(width, height))
        pack.invalid(key, base, LIMIT, reason, lambda _: image.encode())
    prefix = b"Comment\0\0"
    compressed = zlib.compress(b"Reference")
    for key, content in (
        ("structure", b"Comment"),
        ("keyword", b"\0\0" + compressed),
        ("method", b"Comment\0\1" + compressed),
        ("compression", prefix + b"broken"),
        ("truncated", prefix + compressed[:-1]),
        ("trailing", prefix + compressed + b"\0"),
    ):
        pack.invalid(f"png-ztext-{key}", "reference-only", MALFORMED, "png-ztext",
                     lambda parts: replace(parts, reference=add_ztxt(parts.reference, content)))
    oversize = prefix + zlib.compress(b"x" * (MIB + 1), 9)
    pack.invalid("png-ancillary-expansion", "reference-only", LIMIT, "png-ancillary-budget",
                 lambda parts: replace(parts, reference=add_ztxt(parts.reference, oversize)))
    pack.cases["png-ancillary-expansion"]["requires"] = {"decodedZtxtBudgetBytes": MIB}
    pack.metadata("png-zero-width", "png-min", INVALID, "png-dimension-value",
                  ("layers", 0, "naturalWidth"), 0)


def manifest_bytes(cases):
    lines = [f'    {json.dumps(key)}: {json_bytes(value).decode()}' for key, value in sorted(cases.items())]
    samples = json.dumps(SAMPLE_KEYS)
    return (f'{{\n  "version": "B2 0.2",\n  "samples": {samples},\n  "fixtures": {{\n'
            + ",\n".join(lines) + '\n  }\n}\n').encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--earth-png", type=Path, help="Pinned PNG from prepare-earth.mjs")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    pack = Pack(args.output)
    examples(pack, args.earth_png)
    boundaries(pack)
    metadata_errors(pack)
    framing_errors(pack)
    payload_errors(pack)
    (args.output / "manifest.json").write_bytes(manifest_bytes(pack.cases))
    print(f"Wrote {len(pack.cases)} cases")


if __name__ == "__main__":
    main()
