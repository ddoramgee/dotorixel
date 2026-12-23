import { openDB, type IDBPDatabase } from 'idb';
import type {
	DocumentContentRecord,
	DocumentRecord,
	SavedDocumentSummary,
	StoredDocument,
	WorkspaceRecord
} from './session-storage-types';
import {
	compositeForExportSummary,
	migrateDocumentToV2,
	migrateV2ToV3,
	migrateV3ToV4,
	migrateV4ToV5,
	migrateV5ToV6,
	migrateV6ToV7
} from './session-storage-types';

interface DotorixelDB {
	documents: {
		key: string;
		value: StoredDocument;
		indexes: { updatedAt: Date };
	};
	workspace: {
		key: string;
		value: WorkspaceRecord;
	};
}

const DB_NAME = 'dotorixel';
const DB_VERSION = 7;

function normalizeToV7(stored: StoredDocument): DocumentRecord {
	if ('schemaVersion' in stored) {
		if (stored.schemaVersion === 7) return stored;
		if (stored.schemaVersion === 6) return migrateV6ToV7(stored);
		// V5 still routes through migrateV4ToV5 to re-normalize legacy Reference
		// Layer order (single bottom-most underlay) before gaining the frame axis.
		if (stored.schemaVersion === 5) return migrateV6ToV7(migrateV5ToV6(migrateV4ToV5(stored)));
		if (stored.schemaVersion === 4) return migrateV6ToV7(migrateV5ToV6(migrateV4ToV5(stored)));
		if (stored.schemaVersion === 3)
			return migrateV6ToV7(migrateV5ToV6(migrateV4ToV5(migrateV3ToV4(stored))));
		if (stored.schemaVersion === 2)
			return migrateV6ToV7(migrateV5ToV6(migrateV4ToV5(migrateV3ToV4(migrateV2ToV3(stored)))));
		throw new Error(
			`Unsupported document schemaVersion: ${(stored as { schemaVersion: number }).schemaVersion}`
		);
	}
	return migrateV6ToV7(
		migrateV5ToV6(migrateV4ToV5(migrateV3ToV4(migrateV2ToV3(migrateDocumentToV2(stored)))))
	);
}

/** What a document keeps from its stored record when its content is rewritten. */
type DocumentRetention = Pick<DocumentRecord, 'saved' | 'createdAt'>;

/** `undefined` when there is no stored record, or it cannot be read. */
function retentionOf(stored: StoredDocument | undefined): DocumentRetention | undefined {
	if (!stored) return undefined;
	try {
		const { saved, createdAt } = normalizeToV7(stored);
		return { saved, createdAt };
	} catch {
		return undefined;
	}
}

function isSameRetention(a: DocumentRetention, b: DocumentRetention): boolean {
	return a.saved === b.saved && a.createdAt.getTime() === b.createdAt.getTime();
}

/** A failed write aborts its transaction, so `tx.done` is the one place that reports it. */
function reportThroughTransaction(write: Promise<unknown>): void {
	write.catch(() => {});
}

/** Rolls back a transaction whose failure is already being reported to the caller. */
function abortQuietly(tx: { abort(): void; readonly done: Promise<void> }): void {
	tx.done.catch(() => {});
	try {
		tx.abort();
	} catch {
		// It has already finished or aborted itself.
	}
}

export class SessionStorage {
	#db: IDBPDatabase<DotorixelDB>;
	/** Last seen retention per document, so a rewrite need not wait for a read. */
	#knownRetention = new Map<string, DocumentRetention>();

	private constructor(db: IDBPDatabase<DotorixelDB>) {
		this.#db = db;
	}

	static async open(): Promise<SessionStorage> {
		const db = await openDB<DotorixelDB>(DB_NAME, DB_VERSION, {
			async upgrade(db, oldVersion, _newVersion, tx) {
				if (oldVersion < 1) {
					const docStore = db.createObjectStore('documents', { keyPath: 'id' });
					docStore.createIndex('updatedAt', 'updatedAt');
					db.createObjectStore('workspace', { keyPath: 'id' });
				}
				// normalizeToV7 already *is* the version chain expressed once —
				// including the V5 re-normalization quirk — so migrating the store is
				// one pass through it, no per-version blocks. Skip-on-error is uniform:
				// an unmigratable record at any version is left untouched, never fatal.
				if (oldVersion >= 1 && oldVersion < DB_VERSION) {
					const store = tx.objectStore('documents');
					let cursor = await store.openCursor();
					while (cursor) {
						try {
							const record = normalizeToV7(cursor.value);
							if (record !== cursor.value) await cursor.update(record);
						} catch (error) {
							console.warn(`Skipping unmigratable document ${cursor.value.id}`, error);
						}
						cursor = await cursor.continue();
					}
				}
			}
		});
		return new SessionStorage(db);
	}

	/** Read a document, normalizing any historical version to the current schema. */
	async getDocument(id: string): Promise<DocumentRecord | undefined> {
		const stored = await this.#db.get('documents', id);
		if (!stored) return undefined;
		const record = normalizeToV7(stored);
		this.#remember(record);
		return record;
	}

	async putDocument(doc: DocumentRecord): Promise<void> {
		await this.#db.put('documents', doc);
		this.#remember(doc);
	}

	/** Returns saved documents sorted by most recently modified first. */
	async getAllSavedDocuments(): Promise<SavedDocumentSummary[]> {
		const all = await this.#db.getAllFromIndex('documents', 'updatedAt');
		const saved: SavedDocumentSummary[] = [];
		for (const doc of all) {
			try {
				const record = normalizeToV7(doc);
				if (!record.saved) continue;
				saved.push({
					id: record.id,
					name: record.name,
					width: record.width,
					height: record.height,
					pixels: compositeForExportSummary(record),
					updatedAt: record.updatedAt
				});
			} catch (error) {
				// One unreadable record must not break the whole saved-work browser;
				// skip it and keep listing the rest (mirrors restore()'s fallback).
				console.warn(`Skipping unreadable saved document ${doc.id}`, error);
			}
		}
		saved.reverse();
		return saved;
	}

	async deleteDocument(id: string): Promise<void> {
		await this.#db.delete('documents', id);
		this.#knownRetention.delete(id);
	}

	async getWorkspace(): Promise<WorkspaceRecord | undefined> {
		return this.#db.get('workspace', 'current');
	}

	async putWorkspace(ws: WorkspaceRecord): Promise<void> {
		await this.#db.put('workspace', ws);
	}

	/**
	 * Stores the workspace record and the given documents, and deletes unsaved
	 * documents that the previous workspace had open but this one does not.
	 * A document keeps its stored `saved` flag and `createdAt`; `now` becomes its
	 * `updatedAt`.
	 *
	 * The records are stored together or not at all, and the whole write is handed
	 * to the browser before this method first yields. A page that goes away right
	 * after the call has therefore already asked for everything it needs; reading
	 * the stored documents first would leave the write unsent.
	 */
	async writeSession(
		workspace: WorkspaceRecord,
		documents: readonly DocumentContentRecord[],
		now: Date
	): Promise<void> {
		const written = documents.map((doc) => ({
			...doc,
			...(this.#knownRetention.get(doc.id) ?? { saved: false, createdAt: now }),
			updatedAt: now
		}));
		for (const doc of written) this.#remember(doc);
		const replaced = await this.#replaceSession(workspace, written);

		const openIds = new Set(workspace.tabOrder);
		const closedIds = (replaced.workspace?.tabOrder ?? []).filter((id) => !openIds.has(id));
		for (const id of closedIds) await this.#deleteIfUnsaved(id);

		for (const [i, doc] of written.entries()) {
			const actual = retentionOf(replaced.documents[i]) ?? { saved: false, createdAt: now };
			if (!isSameRetention(doc, actual)) {
				// Another browser tab saved, deleted, or recreated the document since
				// this one last read it.
				await this.updateDocument(doc.id, (current) => ({ ...current, ...actual }));
			}
		}
	}

	/** Puts every record in one transaction and returns the ones they replaced. */
	async #replaceSession(
		workspace: WorkspaceRecord,
		documents: readonly DocumentRecord[]
	): Promise<{ workspace?: WorkspaceRecord; documents: (StoredDocument | undefined)[] }> {
		const tx = this.#db.transaction(['documents', 'workspace'], 'readwrite');
		const documentStore = tx.objectStore('documents');
		const workspaceStore = tx.objectStore('workspace');
		try {
			// Requests run in order, so these reads see the records before the puts.
			const reads = Promise.all([
				workspaceStore.get('current'),
				Promise.all(documents.map((doc) => documentStore.get(doc.id)))
			]);
			reads.catch(() => {});
			for (const doc of documents) reportThroughTransaction(documentStore.put(doc));
			reportThroughTransaction(workspaceStore.put(workspace));
			tx.commit();

			await tx.done;
			const [previousWorkspace, previousDocuments] = await reads;
			return { workspace: previousWorkspace, documents: previousDocuments };
		} catch (error) {
			abortQuietly(tx);
			throw error;
		}
	}

	async #deleteIfUnsaved(id: string): Promise<void> {
		const tx = this.#db.transaction('documents', 'readwrite');
		try {
			// An unreadable record counts as possibly saved, so it is kept.
			const isUnsaved = retentionOf(await tx.store.get(id))?.saved === false;
			if (isUnsaved) reportThroughTransaction(tx.store.delete(id));
			await tx.done;
			if (isUnsaved) this.#knownRetention.delete(id);
		} catch (error) {
			abortQuietly(tx);
			throw error;
		}
	}

	#remember({ id, saved, createdAt }: DocumentRecord): void {
		this.#knownRetention.set(id, { saved, createdAt });
	}

	/** Rewrites one document in a single transaction. No-op when it does not exist. */
	async updateDocument(
		id: string,
		update: (doc: DocumentRecord) => DocumentRecord
	): Promise<void> {
		const tx = this.#db.transaction('documents', 'readwrite');
		try {
			const stored = await tx.store.get(id);
			const updated = stored && update(normalizeToV7(stored));
			if (updated) reportThroughTransaction(tx.store.put(updated));
			await tx.done;
			if (updated) this.#remember(updated);
		} catch (error) {
			abortQuietly(tx);
			throw error;
		}
	}

	close(): void {
		this.#db.close();
	}
}
