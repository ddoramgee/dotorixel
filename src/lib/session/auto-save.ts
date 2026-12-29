import type { TabSnapshot, WorkspaceSaveSource } from '$lib/canvas/workspace-snapshot';
import type { SessionPersistence } from './session-persistence';

export type SaveProblem = 'quota' | 'unknown';

interface SaveCandidate {
	readonly snapshot: TabSnapshot;
	readonly commit: () => Promise<void>;
}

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
	#onProblemChange?: (problem: SaveProblem | null) => void;
	#problem: SaveProblem | null = null;
	#saveSequence = 0;
	#inFlightDocuments = new Set<Set<string>>();
	#workspaceFailedAt: number | null = null;
	#failedDocuments = new Map<string, number>();
	#dirty = false;
	#dirtyDocIds = new Set<string>();
	#liveStrokes = new Map<string, { wasIncludedInSaveAttempt: boolean }>();
	#timer: ReturnType<typeof setTimeout> | null = null;
	#candidateDocumentId?: string;
	#runningSave: Promise<void> | null = null;
	#followUpSave: Promise<void> | null = null;
	#exitWrites: Promise<void>[] = [];
	#pendingDiscards = new Set<Promise<void>>();

	constructor(
		persistence: SessionPersistence,
		getSaveSource: () => WorkspaceSaveSource,
		debounceMs = 3000,
		onProblemChange?: (problem: SaveProblem | null) => void
	) {
		this.#persistence = persistence;
		this.#getSaveSource = getSaveSource;
		this.#debounceMs = debounceMs;
		this.#onProblemChange = onProblemChange;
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
			this.#liveStrokes.set(documentId, { wasIncludedInSaveAttempt: false });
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
		if (stroke?.wasIncludedInSaveAttempt) this.markDirty(documentId);
	}

	notifyTabRemoved(documentId: string): void {
		this.#dirtyDocIds.delete(documentId);
		this.#liveStrokes.delete(documentId);
		this.markWorkspaceDirty();
	}

	/** An open tab stays editable after a failed delete. A save must not recreate it after success. */
	async discardTab(documentId: string, closeTab: () => void): Promise<void> {
		while (this.#pendingDiscards.size) await Promise.allSettled(this.#pendingDiscards);
		// Queue both transactions before yielding. An abort must not roll back
		// another tab's edits, and unload may never deliver the delete callback.
		const pending = [...this.#dirtyDocIds, ...this.#liveStrokes.keys()];
		if (pending.some((id) => id !== documentId)) {
			const write = this.#save(documentId);
			this.#pendingDiscards.add(write);
			write.catch((error) => {
				console.error('Failed to save the remaining tabs before discard:', error);
			}).finally(() => this.#pendingDiscards.delete(write));
		}
		const deletion = this.#persistence.discardTab(this.#getSaveSource(), documentId);
		this.#pendingDiscards.add(deletion);
		try {
			await deletion;
			this.notifyDocumentDeleted(documentId);
			closeTab();
		} finally {
			this.#pendingDiscards.delete(deletion);
		}
	}

	notifyDocumentDeleted(documentId: string): void {
		this.#dirtyDocIds.delete(documentId);
		for (const documents of this.#inFlightDocuments) documents.delete(documentId);
		this.#failedDocuments.delete(documentId);
		this.#clearResolvedProblem();
	}

	/**
	 * Save everything pending without waiting for the debounce. Resolves once
	 * the state at the time of the call is stored; rejects if that save fails.
	 */
	flush(reason?: 'exit'): Promise<void> {
		this.#clearTimer();
		if (reason === 'exit') this.#submitPendingEditsOnExit();
		return this.#queueSave();
	}

	#queueSave(): Promise<void> {
		if (this.#followUpSave) return this.#followUpSave;
		if (!this.#runningSave) return this.#startSave();

		const startFollowUp = () => this.#saveLatestChangesAfterExitWrites();
		this.#followUpSave = this.#runningSave.then(startFollowUp, startFollowUp);
		return this.#followUpSave;
	}

	/** Only the first write sees the candidate. Retries always read the live workspace. */
	async saveCandidate(prepare: () => SaveCandidate): Promise<void> {
		while (this.#pendingDiscards.size || this.#runningSave || this.#followUpSave) {
			await this.whenIdle();
		}
		const candidate = prepare();
		this.#dirtyDocIds.add(candidate.snapshot.id);
		this.#dirty = true;
		// Keep any debounce scheduled by earlier edits in case both writes fail.
		try {
			await this.#startSave(candidate);
		} catch (error) {
			// Preserve the normal save warning and retry path if the original also fails.
			await this.#queueSave().catch(() => {});
			throw error;
		}
	}

	/** Resolves when no save is running or queued, whether or not they succeeded. */
	async whenIdle(): Promise<void> {
		await Promise.allSettled(this.#pendingDiscards);
		while (this.#followUpSave ?? this.#runningSave) {
			await (this.#followUpSave ?? this.#runningSave)?.catch(() => {});
		}
	}

	dispose(): void {
		this.#clearTimer();
	}

	#submitPendingEditsOnExit(): void {
		const pendingSave = this.#runningSave ?? this.#followUpSave;
		const hasPendingDocument = this.#dirtyDocIds.size > 0 || this.#liveStrokes.size > 0;
		if (pendingSave && this.#dirty && hasPendingDocument) {
			const write = this.#save().catch((error) => {
				console.error('Exit save failed; retrying in the queued save:', error);
			});
			this.#exitWrites.push(write);
		}
	}

	async #saveLatestChangesAfterExitWrites(): Promise<void> {
		while (this.#exitWrites.length) await this.#exitWrites.shift();
		this.#followUpSave = null;
		return this.#startSave();
	}

	#saveInBackground(): void {
		this.flush().catch((error) => {
			console.error('Auto-save failed; the changes stay pending until the next save:', error);
		});
	}

	#startSave(candidate?: SaveCandidate): Promise<void> {
		this.#candidateDocumentId = candidate?.snapshot.id;
		const write = this.#save(undefined, candidate?.snapshot);
		// Queued saves must snapshot after the new layer reaches the live tab.
		const save = (candidate ? write.then(candidate.commit) : write).finally(() => {
			this.#candidateDocumentId = undefined;
			this.#runningSave = null;
		});
		this.#runningSave = save;
		return save;
	}

	async #save(discardId?: string, candidate?: TabSnapshot): Promise<void> {
		while (this.#pendingDiscards.size) await Promise.allSettled(this.#pendingDiscards);
		if (!this.#dirty) return;
		this.#dirty = false;
		const dirtyDocIds = new Set(this.#dirtyDocIds);
		this.#dirtyDocIds.clear();
		for (const stroke of this.#liveStrokes.values()) stroke.wasIncludedInSaveAttempt = true;
		const documentIds = new Set([...dirtyDocIds, ...this.#liveStrokes.keys()]);
		if (discardId !== undefined) {
			documentIds.delete(discardId);
			if (dirtyDocIds.delete(discardId)) this.markDirty(discardId);
		}
		// Exit and discard can submit live state before the candidate reaches the tab.
		// Queue another read of that tab after commit, even for viewport-only changes.
		if (!candidate && this.#candidateDocumentId && documentIds.has(this.#candidateDocumentId)) {
			this.#dirtyDocIds.add(this.#candidateDocumentId);
			this.#dirty = true;
			this.#saveInBackground();
		}
		const saveSequence = ++this.#saveSequence;
		const hadDocuments = documentIds.size > 0;
		this.#inFlightDocuments.add(documentIds);
		try {
			const live = this.#getSaveSource();
			const source = candidate
				? { ...live, tabs: live.tabs.map((tab) => (tab.id === candidate.id ? candidate : tab)) }
				: live;
			await this.#persistence.save(source, documentIds);
			this.#resolveSavedFailures(source, documentIds, saveSequence);
		} catch (error) {
			const allDocumentsDiscarded = hadDocuments && documentIds.size === 0;
			if (allDocumentsDiscarded) throw error;
			this.#workspaceFailedAt = Math.max(this.#workspaceFailedAt ?? 0, saveSequence);
			for (const id of documentIds) {
				this.#failedDocuments.set(id, Math.max(this.#failedDocuments.get(id) ?? 0, saveSequence));
			}
			this.#dirty = true;
			for (const id of dirtyDocIds) {
				if (documentIds.has(id)) this.#dirtyDocIds.add(id);
			}
			this.#setProblem(
				error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota' : 'unknown'
			);
			throw error;
		} finally {
			this.#inFlightDocuments.delete(documentIds);
		}
	}

	#resolveSavedFailures(
		source: WorkspaceSaveSource,
		documentIds: ReadonlySet<string>,
		saveSequence: number
	): void {
		if (!this.#problem) return;
		for (const { id } of source.tabs) {
			const failedAt = this.#failedDocuments.get(id);
			if (documentIds.has(id) && failedAt !== undefined && failedAt < saveSequence) {
				this.#failedDocuments.delete(id);
			}
		}
		if (this.#workspaceFailedAt !== null && this.#workspaceFailedAt < saveSequence) {
			this.#workspaceFailedAt = null;
		}
		this.#clearResolvedProblem();
	}

	#clearResolvedProblem(): void {
		if (!this.#failedDocuments.size && this.#workspaceFailedAt === null) this.#setProblem(null);
	}

	#setProblem(problem: SaveProblem | null): void {
		if (problem === this.#problem) return;
		this.#problem = problem;
		this.#onProblemChange?.(problem);
	}

	#clearTimer(): void {
		if (this.#timer === null) return;
		clearTimeout(this.#timer);
		this.#timer = null;
	}
}
