import type { WorkspaceSnapshot } from '$lib/canvas/workspace-snapshot';
import type { SessionPersistence } from './session-persistence';

export class AutoSave {
	#persistence: SessionPersistence;
	#getSnapshot: () => WorkspaceSnapshot;
	#debounceMs: number;
	#dirty = false;
	#dirtyDocIds = new Set<string>();
	#timer: ReturnType<typeof setTimeout> | null = null;
	#pendingSave: Promise<void> | null = null;

	constructor(
		persistence: SessionPersistence,
		getSnapshot: () => WorkspaceSnapshot,
		debounceMs = 3000
	) {
		this.#persistence = persistence;
		this.#getSnapshot = getSnapshot;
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
		if (this.#timer !== null) {
			clearTimeout(this.#timer);
		}
		this.#timer = setTimeout(() => {
			this.#timer = null;
			this.#pendingSave = this.#save().finally(() => {
				this.#pendingSave = null;
			});
		}, this.#debounceMs);
	}

	notifyTabRemoved(documentId: string): void {
		this.#dirtyDocIds.delete(documentId);
		this.markWorkspaceDirty();
	}

	async flush(): Promise<void> {
		if (this.#timer !== null) {
			clearTimeout(this.#timer);
			this.#timer = null;
		}
		if (this.#pendingSave) {
			await this.#pendingSave;
		}
		await this.#save();
	}

	async #save(): Promise<void> {
		if (!this.#dirty) return;
		this.#dirty = false;
		// Always pass an explicit set: an empty one means "workspace record only",
		// whereas omitting it would make persistence rewrite every document.
		const dirtyDocIds = new Set(this.#dirtyDocIds);
		this.#dirtyDocIds.clear();
		try {
			await this.#persistence.save(this.#getSnapshot(), dirtyDocIds);
		} catch (error) {
			this.#dirty = true;
			for (const id of dirtyDocIds) {
				this.#dirtyDocIds.add(id);
			}
			throw error;
		}
	}

	dispose(): void {
		if (this.#timer !== null) {
			clearTimeout(this.#timer);
			this.#timer = null;
		}
	}
}
