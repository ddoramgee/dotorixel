import type { WorkspaceSaveSource } from '$lib/canvas/workspace-snapshot';
import type { SessionPersistence } from './session-persistence';

/**
 * Decides when the workspace reaches storage. Ordinary changes wait for a
 * debounce. A committed stroke requests a save immediately. Requests during
 * a save share one follow-up that takes the latest state. On exit, pending
 * document edits bypass that wait. IndexedDB orders the transactions.
 *
 * A failed save keeps its changes pending for the next save.
 */
export class AutoSave {
	#persistence: SessionPersistence;
	#getSaveSource: () => WorkspaceSaveSource;
	#debounceMs: number;
	#dirty = false;
	#dirtyDocIds = new Set<string>();
	/** Documents a live stroke is changing, and whether a save has already picked that stroke up. */
	#liveStrokes = new Map<string, { wasSaved: boolean }>();
	#timer: ReturnType<typeof setTimeout> | null = null;
	#runningSave: Promise<void> | null = null;
	#followUpSave: Promise<void> | null = null;
	#exitWrites: Promise<void>[] = [];

	constructor(
		persistence: SessionPersistence,
		getSaveSource: () => WorkspaceSaveSource,
		debounceMs = 3000
	) {
		this.#persistence = persistence;
		this.#getSaveSource = getSaveSource;
		this.#debounceMs = debounceMs;
	}

	/** Schedule a save that rewrites the given document's record. */
	markDirty(documentId: string): void {
		this.#dirtyDocIds.add(documentId);
		this.markWorkspaceDirty();
	}

	/**
	 * Schedule a save of the workspace record (tab order, shared settings,
	 * viewports) without rewriting any document that was not marked dirty.
	 */
	markWorkspaceDirty(): void {
		this.#dirty = true;
		this.#clearTimer();
		this.#timer = setTimeout(() => {
			this.#timer = null;
			this.#saveInBackground();
		}, this.#debounceMs);
	}

	/**
	 * A live stroke changed the document. Any save that happens before the
	 * stroke resolves includes it, but whether the document really changed is
	 * settled by `commitStroke` or `discardStroke`.
	 */
	markStrokeInProgress(documentId: string): void {
		if (!this.#liveStrokes.has(documentId)) {
			this.#liveStrokes.set(documentId, { wasSaved: false });
		}
		this.markWorkspaceDirty();
	}

	/** A stroke ended having changed the document: save now, without the debounce. */
	commitStroke(documentId: string): void {
		this.#liveStrokes.delete(documentId);
		this.#dirtyDocIds.add(documentId);
		this.#dirty = true;
		this.#saveInBackground();
	}

	/**
	 * Discarding a stroke leaves other pending edits intact. If a save picked
	 * up intermediate pixels, restoring the original pixels needs a rewrite
	 * and that rewrite refreshes the document's modification time.
	 */
	discardStroke(documentId: string): void {
		const stroke = this.#liveStrokes.get(documentId);
		this.#liveStrokes.delete(documentId);
		if (stroke?.wasSaved) this.markDirty(documentId);
	}

	notifyTabRemoved(documentId: string): void {
		this.#dirtyDocIds.delete(documentId);
		this.#liveStrokes.delete(documentId);
		this.markWorkspaceDirty();
	}

	/**
	 * Save everything pending without waiting for the debounce. Resolves once
	 * the state at the time of the call is stored; rejects if that save fails.
	 */
	flush(reason?: 'exit'): Promise<void> {
		this.#clearTimer();
		// An ordinary edit may still be waiting for its debounce, with no
		// follow-up queued. Submit it on the first exit signal. IndexedDB
		// orders the commits and #save consumes the pending document IDs.
		const pendingSave = this.#runningSave ?? this.#followUpSave;
		// A live stroke stays registered after submission. Only new changes
		// set #dirty again, so repeated exit signals do not resubmit it.
		const hasPendingDocument = this.#dirtyDocIds.size > 0 || this.#liveStrokes.size > 0;
		if (reason === 'exit' && pendingSave && this.#dirty && hasPendingDocument) {
			const write = this.#save().catch((error) => {
				console.error('Exit save failed; retrying in the queued save:', error);
			});
			this.#exitWrites.push(write);
		}
		if (this.#followUpSave) return this.#followUpSave;
		if (!this.#runningSave) return this.#startSave();

		const startFollowUp = async () => {
			// The page may stay open. Wait for failures to restore dirty IDs and
			// include edits made while hidden before resolving flush or disposing.
			while (this.#exitWrites.length) await this.#exitWrites.shift();
			this.#followUpSave = null;
			return this.#startSave();
		};
		// The running save reports its own failure to whoever started it, and
		// leaves its changes pending for the follow-up to retry.
		this.#followUpSave = this.#runningSave.then(startFollowUp, startFollowUp);
		return this.#followUpSave;
	}

	/** Resolves when no save is running or queued, whether or not they succeeded. */
	async whenIdle(): Promise<void> {
		while (this.#followUpSave ?? this.#runningSave) {
			await (this.#followUpSave ?? this.#runningSave)?.catch(() => {});
		}
	}

	dispose(): void {
		this.#clearTimer();
	}

	#saveInBackground(): void {
		this.flush().catch((error) => {
			console.error('Auto-save failed; the changes stay pending until the next save:', error);
		});
	}

	#startSave(): Promise<void> {
		const save = this.#save().finally(() => {
			this.#runningSave = null;
		});
		this.#runningSave = save;
		return save;
	}

	async #save(): Promise<void> {
		if (!this.#dirty) return;
		this.#dirty = false;
		const dirtyDocIds = new Set(this.#dirtyDocIds);
		this.#dirtyDocIds.clear();
		for (const stroke of this.#liveStrokes.values()) stroke.wasSaved = true;
		try {
			await this.#persistence.save(
				this.#getSaveSource(),
				new Set([...dirtyDocIds, ...this.#liveStrokes.keys()])
			);
		} catch (error) {
			this.#dirty = true;
			for (const id of dirtyDocIds) {
				this.#dirtyDocIds.add(id);
			}
			throw error;
		}
	}

	#clearTimer(): void {
		if (this.#timer === null) return;
		clearTimeout(this.#timer);
		this.#timer = null;
	}
}
