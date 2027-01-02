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

    private func storedReference(_ url: URL) throws -> StoredReference? {
        let context = try ModelContext(container(url))
        let rows = try context.fetch(FetchDescriptor<DocumentRecord>())
        try #require(rows.count == 1)
        return rows[0].reference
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
        let first = try #require(try storedReference(store))
        try verify(first, ref, automatic: automatic)
        print("APPLE-004 \(name) disk=\(first.sourcePng.count) \(digest(first.sourcePng)) original=\(first.sourcePng == original)")
        if phase == "write" { return }
        let restored = try await restore(store).toSnapshot()
        check(restored.tabs[0].document)
        try await save(restored, to: store)
        let second = try #require(try storedReference(store))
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
            let stored = try #require(try storedReference(url))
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

    @Test func encodingFailureRejectsNewAndExistingWrites() async throws {
        let dir = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let url = dir.appending(path: "failure.store")
        let store = try SessionPersistence(modelContainer: container(url))
        let candidate = try await B2Reader.shared.read(pack.appending(path: "samples/blink.b2"), workingBytes: .max)
        let valid = try workspace(candidate)
        try candidate.document.setPixel(x: 2, y: 3, color: Color(r: 255, g: 255, b: 255, a: 255))
        let edited = try workspace(candidate)
        var bad = try #require(edited.tabs[0].document.reference)
        bad.sourceRgba.removeLast()
        let invalid = replacing(edited, with: bad)
        await #expect(throws: AppleError.self) {
            try await store.save(invalid, dirtyDocIds: [])
        }
        let empty = try ModelContext(container(url))
        #expect(try empty.fetchCount(FetchDescriptor<DocumentRecord>()) == 0)
        #expect(try empty.fetchCount(FetchDescriptor<WorkspaceRecord>()) == 0)
        #expect(await store.restore() == nil)

        let first = Workspace().toSnapshot().tabs[0]
        let baseline = WorkspaceSnapshot(
            tabs: [first, valid.tabs[0]], activeTabIndex: 0, sharedState: valid.sharedState
        )
        try await store.save(baseline, dirtyDocIds: nil)
        let before = try ModelContext(container(url))
        let documents = FetchDescriptor<DocumentRecord>(sortBy: [SortDescriptor(\.id)])
        let original = try before.fetch(documents)
        let originalWorkspace = try #require(before.fetch(FetchDescriptor<WorkspaceRecord>()).first)
        #expect(original.first { $0.id == first.id }?.reference == nil)
        let originalPng = try #require(original.first { $0.id == "probe" }?.reference?.sourcePng)
        let changed = TabSnapshot(
            id: first.id, name: "Rejected", document: edited.tabs[0].document,
            timelinePanelCollapsed: false, viewport: first.viewport
        )
        let extra = Workspace().toSnapshot().tabs[0]
        let shared = valid.sharedState
        let changedShared = SharedStateSnapshot(
            activeTool: shared.activeTool, foregroundColor: shared.foregroundColor,
            backgroundColor: shared.backgroundColor, recentColors: shared.recentColors,
            pixelPerfect: !shared.pixelPerfect
        )
        let attempted = WorkspaceSnapshot(
            tabs: [changed, extra, invalid.tabs[0]], activeTabIndex: 2, sharedState: changedShared
        )
        await #expect(throws: AppleError.self) {
            try await store.save(attempted, dirtyDocIds: [first.id, "probe"])
        }

        func checkDisk() throws {
            let context = try ModelContext(container(url))
            let rows = try context.fetch(documents)
            #expect(rows.map(\.id) == original.map(\.id))
            #expect(rows.map(\.name) == original.map(\.name))
            #expect(rows.map(\.layers) == original.map(\.layers))
            #expect(rows.map(\.updatedAt) == original.map(\.updatedAt))
            #expect(rows.first { $0.id == "probe" }?.reference?.sourcePng == originalPng)
            let workspace = try #require(context.fetch(FetchDescriptor<WorkspaceRecord>()).first)
            #expect(workspace.tabOrder == originalWorkspace.tabOrder)
            #expect(workspace.activeTabIndex == originalWorkspace.activeTabIndex)
            #expect(workspace.viewports == originalWorkspace.viewports)
            #expect(workspace.sharedState == originalWorkspace.sharedState)
        }
        try checkDisk()
        let current = await store.restore()
        #expect(current?.tabs.map(\.name) == baseline.tabs.map(\.name))
        #expect(current?.tabs.last?.document.reference == valid.tabs[0].document.reference)
        #expect(await store.documentUpdatedAt(id: extra.id) == nil)

        // Reuse the actor. A workspace-only save must not flush rejected writes
        // or encode the invalid reference in a clean, already stored document.
        let clean = WorkspaceSnapshot(
            tabs: [first, invalid.tabs[0]], activeTabIndex: 0, sharedState: valid.sharedState
        )
        try await store.save(clean, dirtyDocIds: [])
        try checkDisk()
    }

    @Test func autoSaveRetriesEncodingThenPersistsIntentionalRemoval() async throws {
        let dir = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let url = dir.appending(path: "retry.store")
        let store = try SessionPersistence(modelContainer: container(url))
        let candidate = try await B2Reader.shared.read(pack.appending(path: "samples/blink.b2"), workingBytes: .max)
        let baseline = try workspace(candidate)
        try await store.save(baseline, dirtyDocIds: nil)
        let before = try #require(try storedReference(url))
        var corrected = try #require(baseline.tabs[0].document.reference)
        corrected.sourceRgba[0] ^= 255
        var broken = corrected
        broken.sourceRgba.removeLast()
        let retry = replacing(baseline, with: corrected)
        var pending = replacing(baseline, with: broken)
        let autoSave = AutoSave(
            save: { try await store.save($0, dirtyDocIds: $1) },
            getSnapshot: { pending }
        )
        autoSave.markDirty(baseline.tabs[0].id)
        await autoSave.flush()
        #expect(autoSave.hasPendingChanges)
        #expect(try storedReference(url) == before)

        pending = retry
        await autoSave.flush()
        #expect(!autoSave.hasPendingChanges)
        let after = try #require(try storedReference(url))
        #expect(after.sourcePng != before.sourcePng)
        try verify(after, corrected, automatic: false)

        let restored = try await restore(url)
        restored.activeTab.removeLayer(id: corrected.id)
        try await store.save(restored.toSnapshot(), dirtyDocIds: [baseline.tabs[0].id])
        #expect(try storedReference(url) == nil)
        let reopened = try await restore(url).toSnapshot()
        #expect(reopened.tabs[0].document.reference == nil)
        #expect(reopened.tabs[0].document.layers == baseline.tabs[0].document.layers)
    }
}
