import Foundation
import SwiftData
import Testing
@testable import Dotorixel

struct AutomaticNameTests {
    let korean = Locale(identifier: "ko")
    let english = Locale(identifier: "en")
    let japanese = Locale(identifier: "ja")

    @Test func freshAndAddedLayersFollowDisplayLanguage() async throws {
        let workspace = Workspace(width: 4, height: 4)
        let tab = workspace.activeTab
        let first = tab.activeLayerId
        tab.addLayer()
        let second = tab.activeLayerId
        #expect(tab.layersInPanelOrder(in: korean).map(\.name) == ["레이어 2", "레이어 1"])
        #expect(tab.layersInPanelOrder(in: japanese).map(\.name) == ["レイヤー 2", "レイヤー 1"])
        tab.reorderLayer(id: first, toPanelIndex: 0)
        let restored = try await reopen(workspace)
        let rows = restored.activeTab.layersInPanelOrder(in: english)
        #expect(rows.map(\.id) == [first, second])
        #expect(rows.map(\.name) == ["Layer 1", "Layer 2"])
        restored.activeTab.removeLayer(id: first)
        #expect(restored.activeTab.layersInPanelOrder(in: korean).map(\.name) == ["레이어 2"])
    }

    @Test func snapshotsIncludeOnlyLiveAutomaticLayersAcrossHistory() {
        let tab = Workspace(width: 4, height: 4).activeTab
        let first = tab.activeLayerId
        tab.addLayer()
        let second = tab.activeLayerId

        tab.removeLayer(id: second)
        #expect(tab.toSnapshot().document.automaticNames == [first: .pixel(1)])
        #expect(tab.layersInPanelOrder(in: korean).map(\.name) == ["레이어 1"])

        tab.handleUndo()
        #expect(tab.toSnapshot().document.automaticNames == [first: .pixel(1), second: .pixel(2)])
        #expect(tab.layersInPanelOrder(in: japanese).map(\.name) == ["レイヤー 2", "レイヤー 1"])

        tab.handleRedo()
        #expect(tab.toSnapshot().document.automaticNames == [first: .pixel(1)])
        #expect(tab.layersInPanelOrder(in: japanese).map(\.name) == ["レイヤー 1"])
    }

    private func reopen(_ workspace: Workspace) async throws -> Workspace {
        let container = try ModelContainer(
            for: DocumentRecord.self, WorkspaceRecord.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
        let store = SessionPersistence(modelContainer: container)
        try await store.save(workspace.toSnapshot(), dirtyDocIds: nil)
        let snapshot = try #require(await store.restore())
        return try Workspace(restoring: snapshot)
    }

    @Test func legacyNamesStayLiteralThroughHistoryAndRepeatedRestore() async throws {
        let document = makeSingleLayerDocument(width: 4, height: 4)
        try document.addLayer(newId: makeLayerId(), name: "레이어 2")
        let workspace = try await reopen(workspaceWithDocument(document))
        let tab = workspace.activeTab
        tab.addLayer()
        let added = tab.activeLayerId
        tab.reorderLayer(id: added, toPanelIndex: 2)
        tab.removeLayer(id: added)
        tab.handleUndo()
        #expect(tab.layersInPanelOrder(in: korean).map(\.name) == ["레이어 2", "Layer 1", "레이어 3"])
        tab.handleRedo()
        #expect(tab.layersInPanelOrder(in: english).count == 2)
        tab.handleUndo()
        let reopened = try await reopen(workspace)
        #expect(reopened.activeTab.layersInPanelOrder(in: english).map(\.name) == ["레이어 2", "Layer 1", "Layer 3"])
        let again = try await reopen(reopened)
        #expect(again.activeTab.layersInPanelOrder(in: korean).last?.name == "레이어 3")
    }

    @Test func unnamedReferenceAndRealFilenameSurviveReplacementAndRestore() async throws {
        let workspace = Workspace(width: 4, height: 4)
        let tab = workspace.activeTab
        let rgba = Data([0, 0, 0, 255])
        let pixel = tab.activeLayerId
        try tab.setReferenceLayer(ReferenceImageSource(name: "", rgba: rgba, width: 1, height: 1))
        let reference = tab.activeLayerId
        try tab.setReferenceLayer(ReferenceImageSource(name: "Reference", rgba: rgba, width: 1, height: 1))
        #expect(tab.toSnapshot().document.automaticNames == [pixel: .pixel(1)])
        #expect(tab.layersInPanelOrder(in: korean).last?.name == "Reference")
        tab.handleUndo()
        #expect(tab.layersInPanelOrder(in: korean).last?.name == "참조")
        #expect(tab.toSnapshot().document.automaticNames == [pixel: .pixel(1), reference: .reference])
        let restored = try await reopen(workspace)
        #expect(restored.activeTab.layersInPanelOrder(in: japanese).last?.name == "参照")
        tab.handleRedo()
        #expect(tab.toSnapshot().document.automaticNames == [pixel: .pixel(1)])
        let named = try await reopen(workspace)
        #expect(named.activeTab.layersInPanelOrder(in: japanese).last?.name == "Reference")
    }

    @Test func localizedLiteralNamesReserveNumbersWithoutBecomingAutomatic() async throws {
        let document = makeSingleLayerDocument(width: 4, height: 4)
        try document.addLayer(newId: makeLayerId(), name: "レイヤー 3")
        let workspace = workspaceWithDocument(document)
        let tab = workspace.activeTab
        tab.addLayer()
        tab.addLayer()
        #expect(tab.layersInPanelOrder(in: korean).map(\.name) == ["레이어 5", "레이어 4", "レイヤー 3", "Layer 1"])
        let old = tab.toSnapshot()
        let legacy = TabSnapshot(
            id: "legacy", name: "제목 없음 2", document: old.document,
            timelinePanelCollapsed: false, viewport: old.viewport
        )
        try workspace.openSnapshot(legacy)
        #expect(workspace.addTab().displayName(in: english) == "Untitled 3")
        let restored = try await reopen(workspace)
        #expect(restored.tabs.map { $0.displayName(in: japanese) } == ["Untitled 1", "제목 없음 2", "無題 3"])
        #expect(restored.tabs[0].layersInPanelOrder(in: english).map(\.name) == ["Layer 5", "Layer 4", "レイヤー 3", "Layer 1"])
    }

    @Test(arguments: [false, true])
    func deletingCollisionAdjustedLayerDoesNotFreeItsNumber(reopenAfterDelete: Bool) async throws {
        let document = makeSingleLayerDocument(width: 4, height: 4)
        try document.addLayer(newId: makeLayerId(), name: "レイヤー 3")
        let workspace = workspaceWithDocument(document)
        let tab = workspace.activeTab
        #expect(tab.document.nextLayerNumber() == 3)
        tab.addLayer()
        #expect(tab.layersInPanelOrder(in: korean).first?.name == "레이어 4")
        tab.removeLayer(id: tab.activeLayerId)

        let target = reopenAfterDelete ? try await reopen(workspace) : workspace
        #expect(target.activeTab.document.nextLayerNumber() == 5)
        target.activeTab.addLayer()
        let names = target.activeTab.layersInPanelOrder(in: english).map(\.name)
        #expect(names == ["Layer 5", "レイヤー 3", "Layer 1"])
    }

    @Test func consecutiveCollisionsAdvanceInOneUndoableEdit() throws {
        let document = makeSingleLayerDocument(width: 4, height: 4)
        try document.addLayer(newId: makeLayerId(), name: "레이어 4")
        try document.addLayer(newId: makeLayerId(), name: "レイヤー 5")
        let frame = makeFrameId()
        try document.addFrame(newId: frame)
        let red = Color(r: 255, g: 0, b: 0, a: 255)
        try document.setPixel(x: 1, y: 1, color: red)
        let tab = workspaceWithDocument(document).activeTab
        let original = tab.activeLayerId

        tab.addLayer()
        let added = tab.activeLayerId
        #expect(tab.document.nextLayerNumber() == 7)
        #expect(tab.layersInPanelOrder(in: korean).first?.name == "레이어 6")
        tab.handleUndo()
        #expect(!tab.canUndo)
        #expect(tab.activeLayerId == original)
        #expect(tab.document.nextLayerNumber() == 4)
        tab.handleRedo()
        #expect(tab.activeLayerId == added)
        #expect(tab.document.nextLayerNumber() == 7)
        #expect(tab.layersInPanelOrder(in: japanese).first?.name == "レイヤー 6")

        tab.removeLayer(id: added)
        tab.handleUndo()
        #expect(tab.activeLayerId == added)
        tab.handleRedo()
        #expect(tab.document.nextLayerNumber() == 7)
        #expect(tab.activeFrameId == frame)
        #expect(try tab.document.getPixel(x: 1, y: 1) == red)
        tab.addLayer()
        #expect(tab.layersInPanelOrder(in: english).map(\.name) == ["Layer 7", "レイヤー 5", "레이어 4", "Layer 1"])
        #expect(tab.document.nextLayerNumber() == 8)
    }
}
