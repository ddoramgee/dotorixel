import type { AutoSave } from '$lib/session/auto-save';

/**
 * Port that editor-session layers (TabState, Workspace) use to signal that
 * persistable state has changed. Implementations decide how to react — e.g.
 * the production adapter schedules saves through `AutoSave`, while tests use a
 * recording fake.
 *
 * Production adapter: `createAutoSaveDirtyNotifier(autoSave)`.
 * Test adapter: `createFakeDirtyNotifier()` from `./fake-dirty-notifier.ts`.
 */
export interface DirtyNotifier {
	/** A document's persistable state changed; its record must be rewritten. */
	markDirty(documentId: string): void;
	/**
	 * Only workspace-record state changed — shared tool and color settings, tab
	 * order, or a layout-driven viewport adjustment. No document record is
	 * rewritten, so document modification times stay intact.
	 */
	markWorkspaceDirty(): void;
	/**
	 * A live stroke changed the document's pixels. Fires per pointer sample, so
	 * it must stay cheap; `commitStroke` or `discardStroke` settles the outcome.
	 */
	markStrokeInProgress(documentId: string): void;
	/** A stroke ended having changed the document; it should be stored without delay. */
	commitStroke(documentId: string): void;
	/** A stroke ended (or was cancelled) leaving the document as it was before. */
	discardStroke(documentId: string): void;
	/** A document was removed; flush any pending state for it. */
	notifyTabRemoved(documentId: string): void;
}

/**
 * Wraps an `AutoSave` instance as a `DirtyNotifier`. The notifier owns no
 * state of its own — every call delegates to the enclosed `AutoSave`.
 */
export function createAutoSaveDirtyNotifier(autoSave: AutoSave): DirtyNotifier {
	return {
		markDirty: (documentId) => autoSave.markDirty(documentId),
		markWorkspaceDirty: () => autoSave.markWorkspaceDirty(),
		markStrokeInProgress: (documentId) => autoSave.markStrokeInProgress(documentId),
		commitStroke: (documentId) => autoSave.commitStroke(documentId),
		discardStroke: (documentId) => autoSave.discardStroke(documentId),
		notifyTabRemoved: (documentId) => autoSave.notifyTabRemoved(documentId)
	};
}

/** A notifier for sessions without storage: every signal is ignored. */
export const NO_OP_DIRTY_NOTIFIER: DirtyNotifier = {
	markDirty() {},
	markWorkspaceDirty() {},
	markStrokeInProgress() {},
	commitStroke() {},
	discardStroke() {},
	notifyTabRemoved() {}
};
