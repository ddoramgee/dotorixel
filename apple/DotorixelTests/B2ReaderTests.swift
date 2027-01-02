import CryptoKit
import Foundation
import Testing
@testable import Dotorixel

private final class FixtureBundle {}

@Suite(.serialized)
struct B2ReaderTests {
    private let root = Bundle(for: FixtureBundle.self).resourceURL!.appending(path: "b2-0.2")

    @Test func independentDocument() async throws {
        let url = root.appending(path: "samples/blink.b2")
        let result = try await B2Reader.shared.read(url, workingBytes: .max)
        #expect(result.name == "깜박임")
        #expect(result.document.frames().map(\.durationMs) == [80, 160, 240])
    }

    @Test func samples() async throws {
        try await comparePack(root.appending(path: "samples"), samples: true)
    }

    #if os(macOS)
    private static let corpus = URL(filePath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().appending(path: "build/b2-corpus")

    @Test(.enabled(if: FileManager.default.fileExists(atPath: corpus.path)))
    func fullCorpus() async throws {
        try await comparePack(Self.corpus, samples: false)
    }
    #endif

    private typealias Object = [String: Any]

    @Test func firstEdits() async throws {
        let manifest = try fixtures()
        let cases = try #require(manifest["fixtures"] as? [String: Object])
        for name in ["shared", "blink"] {
            let url = root.appending(path: "samples/\(name).b2")
            let result = try await B2Reader.shared.read(url, workingBytes: .max)
            let sibling = try await B2Reader.shared.read(url, workingBytes: .max)
            if name == "shared" {
                try result.document.setPixel(x: 0, y: 0, color: Color(r: 9, g: 0, b: 0, a: 0))
            } else {
                let empty = try result.document.activeLayerPixels()
                #expect(empty == Data(count: 8 * 8 * 4))
                try result.document.setPixel(x: 2, y: 3, color: Color(r: 255, g: 255, b: 255, a: 255))
            }
            let edited = try #require(cases[name + "-edited"]?["expected"] as? Object)
            let original = try #require(cases[name]?["expected"] as? Object)
            try compare(result, edited, name + "-edited")
            try compare(sibling, original, name)
        }
    }

    @Test func namesAcrossLocales() async throws {
        for mode in ["auto", "custom"] {
            let url = root.appending(path: "samples/names-\(mode)-reference.b2")
            let result = try await B2Reader.shared.read(url, workingBytes: .max)
            func names(_ language: String) -> [String] {
                result.document.layers().map { layer in
                    result.origins[layer.id]?.automaticName?.display(in: Locale(identifier: language)) ?? layer.name
                }
            }
            #expect(names("en") == ["Reference", "Layer 3", "Layer 3"])
            #expect(names("ko") == [mode == "auto" ? "참조" : "Reference", "레이어 3", "Layer 3"])
        }
    }

    @Test func resourceAndCancellationRetries() async throws {
        let url = root.appending(path: "samples/shared.b2")
        let bytes = try Data(contentsOf: url)
        var budget = UInt64(bytes.count)
        var rejected = false
        while true {
            do {
                let candidate = try await B2Reader.shared.read(url, workingBytes: budget)
                #expect(candidate.name == "Shared")
                break
            } catch let B2Error.Validation(.temporaryResource, stage, "working-memory", required?, maximum?, _, _) {
                rejected = true
                try #require(required > budget && maximum == budget)
                let short = B2Error.Validation(
                    family: .temporaryResource, stage: stage, reason: "working-memory",
                    actual: required, maximum: required - 1, width: nil, height: nil
                )
                await #expect(throws: short) {
                    try await B2Reader.shared.read(url, workingBytes: required - 1)
                }
                budget = required
            }
        }
        #expect(rejected)
        let input = B2Input(workingBytes: .max)
        try input.append(chunk: bytes)
        input.cancel()
        #expect(throws: B2Error.Validation(
            family: .cancelled, stage: .header, reason: "cancelled",
            actual: nil, maximum: nil, width: nil, height: nil
        )) { try input.finish() }
        let task = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await B2Reader.shared.read(url, workingBytes: .max)
        }
        await #expect(throws: CancellationError.self) { try await task.value }
        let retry = try await B2Reader.shared.read(url, workingBytes: .max)
        #expect(retry.name == "Shared")
    }

    private func fixtures() throws -> Object {
        let data = try Data(contentsOf: root.appending(path: "manifest.json"))
        return try #require(JSONSerialization.jsonObject(with: data) as? Object)
    }

    private func comparePack(_ directory: URL, samples: Bool) async throws {
        let manifest = try fixtures()
        try #require(manifest["version"] as? String == "B2 0.2")
        let cases = try #require(manifest["fixtures"] as? [String: Object])
        let names = samples ? try #require(manifest["samples"] as? [String]) : cases.keys.sorted()
        try #require(Set(names).count == (samples ? 21 : 180))
        let files = try FileManager.default.contentsOfDirectory(atPath: directory.path)
        var expectedFiles = Set(names.map { $0 + ".b2" })
        if !samples {
            expectedFiles.insert("manifest.json")
            let generated = try Data(contentsOf: directory.appending(path: "manifest.json"))
            let pinned = try Data(contentsOf: root.appending(path: "manifest.json"))
            try #require(generated == pinned)
        }
        try #require(Set(files) == expectedFiles)
        for name in names {
            let fixture = try #require(cases[name])
            let data = try Data(contentsOf: directory.appending(path: name + ".b2"), options: .mappedIfSafe)
            try #require(fixture["bytes"] as? Int == data.count, "\(name)")
            try #require(fixture["sha256"] as? String == digest(data), "\(name)")
        }

        for name in names {
            let expected = try #require(cases[name]?["expected"] as? Object)
            do {
                let candidate = try await B2Reader.shared.read(directory.appending(path: name + ".b2"), workingBytes: .max)
                try compare(candidate, expected, name)
                print("B2 \(name) document")
            } catch let B2Error.Validation(family, stage, reason, actual, maximum, width, height) {
                let expectedReason = try #require(expected["reason"] as? String, "\(name)")
                let diagnostic = FixtureDiagnostic(name: name, reason: expectedReason)
                #expect(stage == diagnostic.stage, "\(name)")
                #expect(actual == diagnostic.actual, "\(name)")
                #expect(maximum == diagnostic.maximum, "\(name)")
                #expect(width == diagnostic.width, "\(name)")
                #expect(height == diagnostic.height, "\(name)")
                #expect(expected["family"] as? String == family.label, "\(name) \(stage)")
                #expect(expectedReason == reason, "\(name) \(stage)")
                print("B2 \(name) \(family.label) \(stage) \(reason)")
            } catch {
                Issue.record("\(name) \(error)")
            }
        }
    }

    private func digest(_ data: Data) -> String {
        hex(SHA256.hash(data: data))
    }

    private func hex(_ hash: SHA256.Digest) -> String {
        hash.map { String(format: "%02x", $0) }.joined()
    }

    private func json(_ value: Object) throws -> Data {
        try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes])
    }

    private func compare(_ candidate: B2Candidate, _ expected: Object, _ name: String) throws {
        let doc = candidate.document
        let frames = doc.frames()
        let layers = doc.layers()
        try #require(Set(candidate.origins.keys) == Set(layers.map(\.id)), "\(name)")
        var metadata: [Object] = []
        var detailed: [Object] = []
        var grid = SHA256()
        var distinct = Set<SHA256.Digest>()
        var count = 0
        var reference: Object?
        for (index, layer) in layers.enumerated() {
            let i = UInt64(index)
            let opacity = try #require(doc.layerOpacityAt(stackIndex: i))
            var fields: Object = [
                "id": layer.id, "name": layer.name, "visible": layer.visible, "opacity": Double(opacity)
            ]
            switch try #require(candidate.origins[layer.id]) {
            case .custom: fields["automatic"] = NSNull()
            case .reference: fields["automatic"] = true
            case .pixel(let number): fields["automatic"] = number
            }
            var cells: [String: String] = [:]
            switch layer.kind {
            case .pixel:
                fields["kind"] = "pixel"
                for frame in frames {
                    let data = try #require(doc.celPixelsAt(stackIndex: i, frameId: frame.id))
                    count += 1
                    grid.update(data: data)
                    let hash = SHA256.hash(data: data)
                    if data.contains(where: { $0 != 0 }) { distinct.insert(hash) }
                    if expected["document"] != nil { cells[frame.id] = hex(hash) }
                }
            case .reference:
                fields["kind"] = "reference"
                let size = try #require(doc.layerSourceDimensionsAt(stackIndex: i))
                fields["naturalWidth"] = size.width
                fields["naturalHeight"] = size.height
                let p = try #require(doc.layerPlacementAt(stackIndex: i))
                fields["placement"] = [
                    "x": Double(p.x), "y": Double(p.y), "scale": Double(p.scale), "rotation": Int(p.rotation)
                ] as Object
                let png = try #require(candidate.referencePng)
                let rgba = try #require(doc.layerSourcePixelsAt(stackIndex: i))
                reference = ["pngBytes": png.count, "pngSha256": digest(png), "rgbaSha256": digest(rgba)]
            }
            metadata.append(fields)
            if layer.kind == .pixel { fields["cels"] = cells }
            detailed.append(fields)
        }
        var projection: Object = [
            "width": doc.width(), "height": doc.height(), "name": candidate.name,
            "untitledNumber": candidate.untitledNumber.map { $0 as Any } ?? NSNull(),
            "nextLayerNumber": doc.nextLayerNumber(), "activeFrameId": doc.activeFrameId(),
            "activeLayerId": doc.activeLayerId(), "layers": metadata,
            "frames": frames.map { ["id": $0.id, "durationMs": $0.durationMs] as Object }
        ]
        let metadataHash = digest(try json(projection))
        let gridHash = hex(grid.finalize())
        #expect(expected["metadataSha256"] as? String == metadataHash, "\(name)")
        #expect(expected["celGridRgbaSha256"] as? String == gridHash, "\(name)")
        #expect(expected["logicalCels"] as? Int == count, "\(name)")
        #expect(expected["distinctBuffers"] as? Int == distinct.count, "\(name)")
        #expect((candidate.referencePng == nil) == (reference == nil), "\(name)")
        let actualReference = try reference.map(json)
        let expectedReference = try (expected["reference"] as? Object).map(json)
        #expect(actualReference == expectedReference, "\(name) \(String(describing: reference))")
        if let document = expected["document"] as? Object {
            projection["layers"] = detailed
            let observed = try json(projection)
            let oracle = try json(document)
            #expect(observed == oracle, "\(name) \(projection)")
        }
    }
}

private extension B2ErrorFamily {
    var label: String {
        switch self {
        case .wrongSignature: "Wrong signature"
        case .unsupported: "Unsupported version or feature"
        case .malformed: "Malformed"
        case .invalidDocument: "Invalid Document"
        case .profileExceeded: "Profile exceeded"
        case .temporaryResource: "Temporary resource"
        case .cancelled: "Cancelled"
        }
    }
}

private struct FixtureDiagnostic {
    let stage: B2ValidationStage
    var actual: UInt64?
    var maximum: UInt64?
    var width: UInt32?
    var height: UInt32?

    init(name: String, reason: String) {
        switch reason {
        case "signature", "version", "header-length", "empty-json", "empty-gzip", "section-length",
             "header-json-checksum", "encoded-limit", "json-byte-limit", "png-encoded-limit":
            stage = .header
        case "png-animation", "png-ancillary-budget", "png-crc", "png-dimensions", "png-duplicate-ihdr",
             "png-missing-idat", "png-presence", "png-trailing", "png-truncated", "png-ztext":
            stage = .referencePng
        case "gzip-crc", "gzip-isize", "gzip-trailing", "gzip-truncated", "inflate-short",
             "inflate-surplus", "duplicate-buffer", "stored-zero":
            stage = .gzip
        default:
            stage = .metadata
        }

        let mib: UInt64 = 1 << 20
        let lastNumber = UInt64(UInt32.max)
        switch name {
        case "canvas-width-257": axes(257, 1, maximum: 256)
        case "canvas-height-257": axes(1, 257, maximum: 256)
        case "canvas-320x180": axes(320, 180, maximum: 256)
        case "canvas-320x256": axes(320, 256, maximum: 256)
        case "canvas-u32-product": axes(.max, .max, maximum: 256)
        case "png-width-over-limit": axes(8193, 1, maximum: 8192)
        case "png-height-over-limit": axes(1, 8193, maximum: 8192)
        case "png-area-over-limit": limit(4096 * 4097, maximum: 16 * mib)
        case "png-encoded-over-limit": limit(32 * mib + 1, maximum: 32 * mib)
        case "encoded-over-limit": limit(64 * mib + 1, maximum: 64 * mib)
        case "wrapped-lengths": limit(28 + lastNumber + 1, maximum: 64 * mib)
        case "json-over-limit": limit(mib + 1, maximum: mib)
        case "json-depth-17": limit(17, maximum: 16)
        case "json-tokens-over-limit": limit(100_001, maximum: 100_000)
        case "duration-60001": limit(60_001, maximum: 60_000)
        case "duration-65535": limit(65_535, maximum: 60_000)
        case "counter-exhausted": limit(lastNumber, maximum: lastNumber - 1)
        case "name-over-limit": limit(341 * 3 + 2, maximum: 1024)
        case "layer-name-over-limit": limit(342 * 3, maximum: 1024)
        case "layers-over-limit": limit(65, maximum: 64)
        case "frames-over-limit": limit(513, maximum: 512)
        case "cels-over-limit": limit(17 * 241, maximum: 4096)
        case "grid-over-limit": limit(256 * 256 * 4 * 4 * 65, maximum: 64 * mib)
        default: break
        }
    }

    private mutating func limit(_ value: UInt64, maximum: UInt64) {
        actual = value
        self.maximum = maximum
    }

    private mutating func axes(_ width: UInt32, _ height: UInt32, maximum: UInt64) {
        self.width = width
        self.height = height
        limit(UInt64(max(width, height)), maximum: maximum)
    }
}
