import CryptoKit
import Foundation
import SwiftData
import Testing
@testable import Dotorixel

private final class PersistenceBundle {}

@MainActor
@Suite(.serialized)
struct B2PersistenceTests {
    private let resources = Bundle(for: PersistenceBundle.self).resourceURL!
    private var pack: URL { resources.appending(path: "b2-0.2") }

    private func digest(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func container(_ url: URL) throws -> ModelContainer {
        try ModelContainer(
            for: DocumentRecord.self, WorkspaceRecord.self,
            configurations: ModelConfiguration(url: url, cloudKitDatabase: .none)
        )
    }

    private func save(_ snapshot: WorkspaceSnapshot, to url: URL) async throws {
        let store = try SessionPersistence(modelContainer: container(url))
        try await store.save(snapshot, dirtyDocIds: nil)
    }

    private func restore(_ url: URL) async throws -> Workspace {
        let store = try SessionPersistence(modelContainer: container(url))
        let snapshot = await store.restore()
        return try Workspace(restoring: #require(snapshot))
    }

    private func record(_ url: URL) throws -> (reference: StoredReference?, pixels: Int) {
        let context = try ModelContext(container(url))
        let rows = try context.fetch(FetchDescriptor<DocumentRecord>())
        try #require(rows.count == 1)
        return (rows[0].reference, rows[0].layers.count)
    }

    // Test-only bridge. Neither the original PNG nor a stored record enters the workspace.
    private func workspace(_ candidate: B2Candidate) throws -> WorkspaceSnapshot {
        var document = DocumentSnapshot.capture(candidate.document)
        document.automaticNames = candidate.origins.compactMapValues(\.automaticName)
        return try Workspace(restoring: wrap(document, title: candidate.name)).toSnapshot()
    }

    private func wrap(_ document: DocumentSnapshot, title: String) -> WorkspaceSnapshot {
        let defaults = Workspace().toSnapshot()
        let tab = TabSnapshot(
            id: "probe", name: title, document: document, timelinePanelCollapsed: false,
            viewport: defaults.tabs[0].viewport
        )
        return WorkspaceSnapshot(tabs: [tab], activeTabIndex: 0, sharedState: defaults.sharedState)
    }

    private func verify(
        _ stored: StoredReference, _ ref: AppleReferenceLayerSnapshot, automatic: Bool
    ) throws {
        let decoded = try appleDecodeReferencePng(bytes: stored.sourcePng)
        #expect(decoded.rgba == ref.sourceRgba)
        #expect(decoded.width == ref.naturalWidth && decoded.height == ref.naturalHeight)
        #expect(stored.naturalWidth == Int(ref.naturalWidth))
        #expect(stored.naturalHeight == Int(ref.naturalHeight))
        #expect(stored.id == ref.id && stored.name == ref.name)
        #expect(stored.visible == ref.visible && stored.opacity == ref.opacity)
        #expect(stored.hasAutomaticName == automatic)
        #expect(stored.placement == StoredReferencePlacement(
            x: ref.placement.x, y: ref.placement.y, scale: ref.placement.scale,
            rotation: Int(ref.placement.rotation)
        ))
    }

    @Test(arguments: ["blink", "reference-only"])
    func samples(_ name: String) async throws {
        try await roundTrip(name, file: pack.appending(path: "samples/\(name).b2"))
    }

    @Test(.enabled(if: Bundle(for: PersistenceBundle.self).url(forResource: "earth", withExtension: "b2") != nil))
    func earth() async throws {
        try await roundTrip("earth", file: resources.appending(path: "earth.b2"))
    }

    private func roundTrip(_ name: String, file: URL) async throws {
        #if os(macOS)
        let env = ProcessInfo.processInfo.environment
        if let path = env["B2_PROBE_DIR"], let phase = env["B2_PROBE_PHASE"] {
            try #require(["write", "read"].contains(phase))
            let store = URL(filePath: path).appending(path: "\(name).store")
            try #require(FileManager.default.fileExists(atPath: store.path) == (phase == "read"))
            try await trace(name, file: file, store: store, phase: phase)
            return
        }
        #endif
        let directory = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        try await trace(name, file: file, store: directory.appending(path: "test.store"), phase: "both")
    }

    private func trace(_ name: String, file: URL, store: URL, phase: String) async throws {
        typealias Object = [String: Any]
        let manifest = try Data(contentsOf: pack.appending(path: "manifest.json"))
        let root = try #require(JSONSerialization.jsonObject(with: manifest) as? Object)
        try #require(root["version"] as? String == "B2 0.2")
        let fixtures = try #require(root["fixtures"] as? [String: Object])
        let item = try #require(fixtures[name])
        let bytes = try Data(contentsOf: file)
        try #require(bytes.count == item["bytes"] as? Int)
        try #require(digest(bytes) == item["sha256"] as? String)
        let expected = try #require(item["expected"] as? Object)
        let source = try #require(expected["reference"] as? Object)
        let length = try #require(source["pngBytes"] as? Int)
        let signature = Data([137, 80, 78, 71, 13, 10, 26, 10])
        let start = try #require(bytes.range(of: signature)?.lowerBound)
        let original = Data(bytes[start...].prefix(length))
        try #require(original.count == length && digest(original) == source["pngSha256"] as? String)
        let candidate = try await B2Reader.shared.read(file, workingBytes: .max)
        try #require(candidate.referencePng == original)
        let ref = try #require(candidate.document.referenceLayerSnapshot())
        let input = try appleDecodeReferencePng(bytes: original)
        try #require(input.rgba == ref.sourceRgba && digest(input.rgba) == source["rgbaSha256"] as? String)
        let doc = try #require(expected["document"] as? Object)
        let layer = try #require((doc["layers"] as? [Object])?.first)
        let automatic = layer["automatic"] as? Bool == true
        #expect(candidate.origins[ref.id] == (automatic ? .reference : .custom))
        #expect(ref.id == layer["id"] as? String && ref.name == layer["name"] as? String)
        #expect(Int(ref.naturalWidth) == layer["naturalWidth"] as? Int)
        #expect(Int(ref.naturalHeight) == layer["naturalHeight"] as? Int)
        let placement = try #require(layer["placement"] as? [String: NSNumber])
        #expect(ref.placement.x == placement["x"]?.floatValue)
        #expect(ref.placement.y == placement["y"]?.floatValue)
        #expect(ref.placement.scale == placement["scale"]?.floatValue)
        #expect(ref.placement.rotation == placement["rotation"]?.uint8Value)
        let snapshot = try workspace(candidate)
        func check(_ document: DocumentSnapshot) {
            #expect(document.reference == ref)
            #expect((document.automaticNames[ref.id] == .reference) == automatic)
        }
        check(snapshot.tabs[0].document)
        print("APPLE-004 \(name) \(phase) pid=\(getpid()) input=\(length) \(digest(original)) rgba=\(digest(input.rgba))")
        if phase != "read" { try await save(snapshot, to: store) }
        let first = try #require(record(store).reference)
        try verify(first, ref, automatic: automatic)
        print("APPLE-004 \(name) disk=\(first.sourcePng.count) \(digest(first.sourcePng)) original=\(first.sourcePng == original)")
        if phase == "write" { return }
        let restored = try await restore(store).toSnapshot()
        check(restored.tabs[0].document)
        try await save(restored, to: store)
        let second = try #require(record(store).reference)
        try verify(second, ref, automatic: automatic)
        #expect(first == second)
        print("APPLE-004 \(name) resave=\(second.sourcePng.count) \(digest(second.sourcePng)) original=\(second.sourcePng == original)")
    }

    // Test-only mutations for controls without a corresponding tab command.
    private func replacing(_ snapshot: WorkspaceSnapshot, with ref: AppleReferenceLayerSnapshot) -> WorkspaceSnapshot {
        let tab = snapshot.tabs[0]
        let d = tab.document
        return wrap(DocumentSnapshot(
            width: d.width, height: d.height, layers: d.layers, frames: d.frames,
            activeFrameId: d.activeFrameId, reference: ref, activeLayerId: d.activeLayerId,
            nextLayerNumber: d.nextLayerNumber, marquee: d.marquee, automaticNames: d.automaticNames
        ), title: tab.name)
    }

    @Test func editsAndLocalImport() async throws {
        let dir = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let url = dir.appending(path: "edit.store")
        let candidate = try await B2Reader.shared.read(pack.appending(path: "samples/blink.b2"), workingBytes: .max)
        let seed = try workspace(candidate)
        var ref = try #require(seed.tabs[0].document.reference)
        func persist(_ snapshot: WorkspaceSnapshot) async throws -> Data {
            try await save(snapshot, to: url)
            let stored = try #require(record(url).reference)
            try verify(stored, ref, automatic: false)
            let reopened = try await restore(url).toSnapshot()
            #expect(reopened.tabs[0].document.reference == ref)
            return stored.sourcePng
        }
        let baseline = try await persist(seed)
        let live = try await restore(url)
        live.activeTab.setReferencePlacement(.init(x: 5, y: -2, scale: 3))
        ref.placement = .init(x: 5, y: -2, scale: 3, rotation: 1)
        let moved = try await persist(live.toSnapshot())
        #expect(moved == baseline)
        ref.name = "New"
        let renamed = try await persist(replacing(live.toSnapshot(), with: ref))
        #expect(renamed == baseline)
        ref.sourceRgba[0] ^= 255
        let replaced = try await persist(replacing(live.toSnapshot(), with: ref))
        #expect(replaced != baseline)
        print("APPLE-004 moved/renamed=\(baseline.count) \(digest(baseline)) replacement=\(replaced.count) \(digest(replaced)) rgba=\(digest(ref.sourceRgba))")

        let jpeg = dir.appending(path: "oriented.jpg")
        try ReferenceImageImportTests().orientedJPEG().write(to: jpeg)
        let tab = try await restore(url)
        try tab.activeTab.importReference(at: jpeg)
        let local = tab.toSnapshot()
        let old = ref.id
        ref = try #require(local.tabs[0].document.reference)
        #expect(ref.id != old)
        #expect(ref.naturalWidth == 20 && ref.naturalHeight == 40)
        let top = (5 * 20 + 10) * 4
        let bottom = (35 * 20 + 10) * 4
        #expect(ref.sourceRgba[top] > ref.sourceRgba[top + 2])
        #expect(ref.sourceRgba[bottom] < ref.sourceRgba[bottom + 2])
        let normalized = try await persist(local)
        let reopened = try await restore(url).toSnapshot()
        let again = try await persist(reopened)
        #expect(normalized == again && normalized != replaced)
        print("APPLE-004 JPEG=\(normalized.count) \(digest(normalized)) rgba=\(digest(ref.sourceRgba)) name=\(ref.name) placement=\(ref.placement)")
    }

    @Test func injectedEncoderFailure() async throws {
        let dir = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let candidate = try await B2Reader.shared.read(pack.appending(path: "samples/blink.b2"), workingBytes: .max)
        let valid = try workspace(candidate)
        var bad = try #require(valid.tabs[0].document.reference)
        bad.sourceRgba.removeLast()
        #expect(throws: AppleError.self) {
            try appleEncodeReferencePng(width: bad.naturalWidth, height: bad.naturalHeight, rgba: bad.sourceRgba)
        }
        for existing in [false, true] {
            let url = dir.appending(path: "\(existing).store")
            if existing {
                try await save(valid, to: url)
                _ = try #require(record(url).reference)
            }
            try await save(replacing(valid, with: bad), to: url)
            let row = try record(url)
            let restored = try await restore(url).toSnapshot()
            print("APPLE-004 injected existing=\(existing) disk=\(row.reference != nil) restored=\(restored.tabs[0].document.reference != nil) pixels=\(row.pixels)")
            #expect(row.pixels == valid.tabs[0].document.layers.count)
        }
    }
}
