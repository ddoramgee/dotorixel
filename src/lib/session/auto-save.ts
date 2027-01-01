import type { TabSnapshot, WorkspaceSaveSource } from '$lib/canvas/workspace-snapshot';
import type { PendingReference } from './session-storage';
import type { SessionPersistence } from './session-persistence';

export type SaveProblem = 'quota' | 'unknown';

interface SaveCandidate {
	readonly snapshot: TabSnapshot;
	readonly previousId?: string;
	readonly eligible: () => boolean;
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
	#edits = new Map<string, number>();

	generation(id: string) {
		return this.#edits.get(id) ?? 0;
	}
	#lastWorkspaceSave = 0;
	#lastDocumentSave = new Map<string, number>();
	#lastAttempt = new Map<string, number>();
	#problemAt = 0;
	#inFlightDocuments = new Set<Set<string>>();
	#workspaceFailedAt: number | null = null;
	#failedDocuments = new Map<string, number>();
	#dirty = false;
	#dirtyDocIds = new Set<string>();
	#liveStrokes = new Map<string, { wasIncludedInSaveAttempt: boolean }>();
	#timer: ReturnType<typeof setTimeout> | null = null;
	#pendingReference?: PendingReference;
	#runningSave: Promise<void> | null = null;
	#followUpSave: Promise<void> | null = null;
	#exitWrites: Promise<void>[] = [];
	#discarding?: string;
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
		this.#edits.set(documentId, this.generation(documentId) + 1);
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
		this.#edits.set(documentId, this.generation(documentId) + 1);
		if (!this.#liveStrokes.has(documentId)) {
			this.#liveStrokes.set(documentId, { wasIncludedInSaveAttempt: false });
		}
		this.markWorkspaceDirty();
	}

	/** A stroke ended having changed the document: save now, without the debounce. */
	commitStroke(documentId: string): void {
		this.#edits.set(documentId, this.generation(documentId) + 1);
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
		this.#edits.delete(documentId);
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
		this.#discarding = documentId;
		const deletion = this.#persistence.discardTab(this.#getSaveSource(), documentId);
		this.#pendingDiscards.add(deletion);
		try {
			await deletion;
			this.notifyDocumentDeleted(documentId);
			closeTab();
		} finally {
			this.#discarding = undefined;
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
		this.#markPendingWithoutResettingDebounce(candidate.snapshot.id);
		try {
			await this.#startSave(candidate);
		} catch (candidateError) {
			const saveLiveWorkspace = this.#queueSave();
			await saveLiveWorkspace.catch(() => {});
			throw candidateError;
		}
	}

	#markPendingWithoutResettingDebounce(documentId: string): void {
		this.#dirtyDocIds.add(documentId);
		this.#dirty = true;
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
		const discarding = this.#pendingDiscards.size > 0;
		if ((pendingSave || discarding) && this.#dirty) {
			const write = this.#save(this.#discarding, undefined, true).catch((error) => {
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
		if (candidate) {
			this.#pendingReference = {
				documentId: candidate.snapshot.id,
				importId: crypto.randomUUID(),
				previousId: candidate.previousId,
				eligible: candidate.eligible,
				layerId: candidate.snapshot.activeLayerId
			};
		}
		const write = this.#save(undefined, candidate?.snapshot);
		const writeAndCommit = candidate ? write.then(candidate.commit) : write;
		this.#runningSave = writeAndCommit.finally(() => {
			this.#pendingReference = undefined;
			this.#runningSave = null;
		});
		return this.#runningSave;
	}

	async #save(discardId?: string, candidate?: TabSnapshot, exit = false): Promise<void> {
		while (!exit && this.#pendingDiscards.size) await Promise.allSettled(this.#pendingDiscards);
		if (!this.#dirty) return;
		this.#dirty = false;
		const dirtyDocIds = new Set(this.#dirtyDocIds);
		this.#dirtyDocIds.clear();
		for (const stroke of this.#liveStrokes.values()) stroke.wasIncludedInSaveAttempt = true;
		const documentIds = new Set([...dirtyDocIds, ...this.#liveStrokes.keys()]);
		// Exit submits extra bodies for durability. Only dirty work and live
		// strokes own a retry or resolve a previous failure.
		const owned = new Set(documentIds);
		if (exit) for (const batch of this.#inFlightDocuments) for (const id of batch) documentIds.add(id);
		if (discardId !== undefined) {
			documentIds.delete(discardId);
			if (dirtyDocIds.delete(discardId)) this.markDirty(discardId);
		}
		const pendingCandidateId = this.#pendingReference?.documentId;
		const writesLiveTabBeforeCommit =
			!candidate && pendingCandidateId && documentIds.has(pendingCandidateId);
		if (writesLiveTabBeforeCommit) {
			this.#markPendingWithoutResettingDebounce(pendingCandidateId);
			this.#saveInBackground();
		}
		const saveSequence = ++this.#saveSequence;
		for (const id of owned) if (documentIds.has(id)) this.#lastAttempt.set(id, saveSequence);
		const hadDocuments = documentIds.size > 0;
		this.#inFlightDocuments.add(documentIds);
		try {
			const live = this.#getSaveSource();
			const source = candidate
				? { ...live, tabs: live.tabs.map((tab) => (tab.id === candidate.id ? candidate : tab)) }
				: live;
			await this.#persistence.save(source, documentIds, this.#pendingReference);
			for (const id of owned) if (!documentIds.has(id)) owned.delete(id);
			this.#resolveSavedFailures(source, owned, saveSequence);
		} catch (error) {
			const allDocumentsDiscarded = hadDocuments && documentIds.size === 0;
			if (allDocumentsDiscarded) throw error;
			let unresolved = false;
			if (saveSequence > this.#lastWorkspaceSave) {
				this.#workspaceFailedAt = Math.max(this.#workspaceFailedAt ?? 0, saveSequence);
				unresolved = true;
			}
			for (const id of owned) {
				if (!documentIds.has(id) || saveSequence <= (this.#lastDocumentSave.get(id) ?? 0)) continue;
				this.#failedDocuments.set(id, Math.max(this.#failedDocuments.get(id) ?? 0, saveSequence));
				if (dirtyDocIds.has(id)) this.#dirtyDocIds.add(id);
				unresolved = true;
			}
			if (unresolved) {
				this.#dirty = true;
				if (!this.#problem || saveSequence > this.#problemAt) {
					this.#problemAt = saveSequence;
					this.#setProblem(
						error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota' : 'unknown'
					);
				}
			}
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
		this.#lastWorkspaceSave = Math.max(this.#lastWorkspaceSave, saveSequence);
		for (const { id } of source.tabs) {
			if (!documentIds.has(id)) continue;
			this.#lastDocumentSave.set(id, Math.max(this.#lastDocumentSave.get(id) ?? 0, saveSequence));
			const failedAt = this.#failedDocuments.get(id);
			if (failedAt !== undefined && failedAt < saveSequence &&
				this.#lastAttempt.get(id) === saveSequence && !this.#dirtyDocIds.has(id)) {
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
