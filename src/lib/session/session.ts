import type { ReferenceLayerSource, TabState } from '$lib/canvas/editor-session/tab-state.svelte';
import type { Color } from '$lib/canvas/color';
import type { TabSnapshot } from '$lib/canvas/workspace-snapshot';
import { createAutoSaveDirtyNotifier } from '$lib/canvas/editor-session/dirty-notifier';
import { createEditorSession } from '$lib/canvas/editor-session/create-editor-session';
import type { InputPipeline } from '$lib/canvas/editor-session/input-pipeline.svelte';
import type { Workspace } from '$lib/canvas/editor-session/workspace.svelte';
import { recoverDrawings, SessionRecoveryError } from './session-recovery';
import { SessionStorage, type RecoveryItem } from './session-storage';
import { SessionPersistence, recordToTabSnapshot, DEFAULT_VIEWPORT } from './session-persistence';
import { AutoSave, type SaveProblem } from './auto-save';
import type { SavedDocumentSummary } from './session-storage-types';

/** Handle for controlling session persistence (auto-save, flush, cleanup). */
export interface SessionHandle {
	review(): ReturnType<SessionStorage['inventory']>;
	defer(token: string): Promise<void>;
	recover(item: RecoveryItem, name: string): Promise<TabSnapshot>;
	isOwn(item: RecoveryItem): boolean;
	hasOpen(): boolean;
	generation(id: string): number;
	selectTab(index: number): void;
	/**
	 * Mark a document as needing save. Under normal use the Workspace
	 * auto-emits this on every persistable mutation; direct callers are
	 * tests and consumers that need to flush state mutated outside the
	 * workspace surface.
	 */
	markDirty(documentId: string): void;
	/**
	 * Notify that a tab was closed. Under normal use the Workspace
	 * auto-emits this from `closeTab`; direct callers are tests and
	 * orchestration code that closes tabs outside the workspace.
	 */
	notifyTabClosed(documentId: string): void;
	/**
	 * Persist pending changes. Use 'exit' when the page may disappear before
	 * a running save finishes. This submits pending document edits even if
	 * they are still waiting for the debounce.
	 */
	flush(reason?: 'exit'): Promise<void>;
	/** Publish the reference to the target's history only after its save commits. */
	importReferenceLayer(tab: TabState, source: ReferenceLayerSource): Promise<void>;
	/** Check whether a document has been explicitly saved by the user. */
	isDocumentSaved(documentId: string): Promise<boolean>;
	/** Keep the current name when omitted. Any supplied name is literal, even a retyped default. */
	saveDocumentAs(documentId: string, name?: string): Promise<void>;
	/**
	 * With persistence, close the tab after deletion commits and before saves waiting
	 * on this discard take their snapshots.
	 */
	discardTab(documentId: string, closeTab: () => void): Promise<void>;
	/** Remove a document from persistent storage immediately. */
	deleteDocument(documentId: string): Promise<void>;
	/** Return all explicitly saved documents, sorted by most recently modified. */
	getAllSavedDocuments(): Promise<SavedDocumentSummary[]>;
	/** Return the full saved document snapshot used when reopening a saved document. */
	getSavedDocumentSnapshot(documentId: string): Promise<TabSnapshot | null>;
	/** Tear down timers, then close the storage connection once any requested save finishes. */
	dispose(): void;
}

export interface OpenSessionOptions {
	isolate?: boolean;
	foregroundColor?: Color;
	gridColor?: string;
	debounceMs?: number;
	onInvalid?: (result: 'saving' | 'reload' | 'unsaved') => void;
	onUpgradeBlockedChange?: (blocked: boolean) => void;
	onStorageChange?: () => void;
	onSaveProblemChange?: (problem: SaveProblem | null) => void;
}

/**
 * Open a session: restore prior workspace from IndexedDB, wire the dirty
 * notifier to AutoSave, and assemble the editor session. Rejects if storage
 * or restoration fails so callers cannot accept edits without persistence.
 */
export async function openSession(
	options: OpenSessionOptions
): Promise<{ workspace: Workspace; input: InputPipeline; session: SessionHandle }> {
	const storage = await SessionStorage.open(options.onUpgradeBlockedChange);
	try {
		storage.onChange = options.onStorageChange;
		const persistence = new SessionPersistence(storage);
		const restored = await persistence.restore(options.isolate);
		storage.assertOpen();

		let workspaceRef: Workspace | null = null;
		const autoSave = new AutoSave(
			persistence,
			() => {
				if (!workspaceRef) throw new Error('openSession: workspace not yet assigned');
				return workspaceRef.toSaveSource();
			},
			options.debounceMs,
			options.onSaveProblemChange
		);
		const notifier = createAutoSaveDirtyNotifier(autoSave);

		const { workspace, input } = createEditorSession({
			notifier,
			gridColor: options.gridColor,
			initialForegroundColor: options.foregroundColor,
			restored: restored ?? undefined
		});
		workspaceRef = workspace;
		storage.onInvalid = reason => {
			storage.onChange = undefined;
			options.onInvalid?.('saving');
			autoSave.dispose();
			if (reason === 'terminated') {
				options.onInvalid?.('unsaved');
				return;
			}
			// Start this transaction inside versionchange, before the connection closes.
			void autoSave.flush('exit').then(
				() => options.onInvalid?.('reload'),
				() => options.onInvalid?.('unsaved')
			);
		};

		const session: SessionHandle = {
			review: () => storage.inventory(doc => recordToTabSnapshot(doc, DEFAULT_VIEWPORT)),
			defer: (token) => storage.defer(token),
			recover: async (item, name) => {
				let tab: TabSnapshot | undefined;
				await storage.recover(item, name, async doc => { tab = await recordToTabSnapshot(doc, DEFAULT_VIEWPORT); });
				return tab!;
			},
			isOwn: (item) => storage.isOwn(item),
			hasOpen: () => storage.hasOpen(),
			generation: id => autoSave.generation(id),
			selectTab: (index) => {
				storage.select();
				workspace.setActiveTab(index);
			},
			markDirty: (docId) => autoSave.markDirty(docId),
			notifyTabClosed: (docId) => autoSave.notifyTabRemoved(docId),
			flush: (reason) => autoSave.flush(reason),
			importReferenceLayer: (tab, source) =>
				autoSave.saveCandidate(() => {
					if (!workspace.tabs.includes(tab)) throw new Error('Reference target was closed');
					const previousId = tab.layerProjection.referenceLayer?.id;
					const revision = tab.referenceRevision;
					const eligible = () => workspace.tabs.includes(tab) && tab.referenceRevision === revision;
					const snapshot = tab.prepareReferenceLayer(source);

					function publishOrScheduleLiveTabRecovery() {
						try {
							if (!eligible() || tab.layerProjection.referenceLayer?.id !== previousId) {
								throw new Error('Reference target changed while saving');
							}
							tab.setReferenceLayer(source, snapshot.activeLayerId);
						} catch (error) {
							autoSave.markDirty(tab.documentId);
							throw error;
						}
					}

					async function commitAfterStrokeEnds() {
						while (workspace.tabs.includes(tab) && tab.isDrawing) await tab.whenStrokeEnds();
						if (workspace.tabs.includes(tab)) publishOrScheduleLiveTabRecovery();
					}

					return { snapshot, previousId, eligible, commit: commitAfterStrokeEnds };
				}),
			isDocumentSaved: (docId) => persistence.isDocumentSaved(docId),
			saveDocumentAs: (docId, name) => persistence.saveDocumentAs(docId, name),
			discardTab: (docId, closeTab) => autoSave.discardTab(docId, closeTab),
			deleteDocument: async (docId) => {
				await persistence.deleteDocument(docId);
				autoSave.notifyDocumentDeleted(docId);
			},
			getAllSavedDocuments: () => persistence.getAllSavedDocuments(),
			getSavedDocumentSnapshot: (docId) => persistence.getSavedDocumentSnapshot(docId),
			dispose: () => {
				storage.onChange = undefined;
				autoSave.dispose();
				void autoSave.whenIdle().then(() => storage.close());
			}
		};

		return { workspace, input, session };
	} catch (error) {
		try {
			const drawings = await recoverDrawings(storage);
			if (drawings.length || (await storage.getWorkspace())?.tabOrder.length) throw new SessionRecoveryError(error, drawings);
			throw error;
		} finally {
			storage.close();
		}
	}
}
