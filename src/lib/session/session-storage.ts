import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb';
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

type StoredContent = StoredDocument & { externalRetention?: true };

interface DotorixelDB {
	documents: {
		key: string;
		value: StoredContent;
		indexes: { updatedAt: Date };
	};
	workspace: {
		key: string | [string];
		value: WorkspaceRecord | RetentionRecord;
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

type DocumentRetention = Pick<DocumentRecord, 'saved' | 'createdAt'>;

// The existing keyPath is "id". Array keys are disjoint from the string
// workspace key, so V7 databases need no upgrade or rewrite. Explicit saves
// and the first read of an inline-only save establish this record. Auto-save
// can replace pixels without overwriting a concurrent decision to keep them.
interface RetentionRecord extends DocumentRetention {
	id: [string];
}

const SESSION_STORES = ['documents', 'workspace'] as const;
type SessionTransaction<Mode extends 'readonly' | 'readwrite' = 'readonly' | 'readwrite'> =
	IDBPTransaction<DotorixelDB, typeof SESSION_STORES, Mode>;

async function currentWorkspace(tx: SessionTransaction): Promise<WorkspaceRecord | undefined> {
	const record = await tx.objectStore('workspace').get('current');
	return record && 'tabOrder' in record ? record : undefined;
}

function withRetention(stored: StoredContent, retention?: RetentionRecord): DocumentRecord {
	const { externalRetention, ...content } = stored;
	const doc = normalizeToV7(content);
	if (retention) return { ...doc, saved: retention.saved, createdAt: retention.createdAt };
	if (externalRetention) return restoreUnsavedAfterDeletion(doc);
	return doc;
}

function restoreUnsavedAfterDeletion(doc: DocumentRecord): DocumentRecord {
	return { ...doc, saved: false, createdAt: doc.updatedAt };
}

async function readDocument(tx: SessionTransaction, id: string) {
	const [stored, retention] = await Promise.all([
		tx.objectStore('documents').get(id),
		tx.objectStore('workspace').get([id])
	]);
	if (!stored) return undefined;
	const metadata = retention && 'saved' in retention ? retention : undefined;
	const record = withRetention(stored, metadata);
	return { record, hasRetention: !!metadata };
}

function isReadableAndUnsaved(tx: SessionTransaction, id: string): Promise<boolean> {
	return readDocument(tx, id).then(
		(doc) => doc?.record.saved === false,
		() => false
	);
}

function ensureLegacySaveRetention(
	tx: SessionTransaction<'readwrite'>,
	record: DocumentRecord,
	hasRetention: boolean
): boolean {
	if (hasRetention || !record.saved) return hasRetention;
	writeRetention(tx, record);
	return true;
}

function writeDocument(tx: SessionTransaction<'readwrite'>, doc: DocumentRecord): void {
	reportThroughTransaction(tx.objectStore('documents').put(doc));
	writeRetention(tx, doc);
}

function writeRetention(tx: SessionTransaction<'readwrite'>, doc: DocumentRecord): void {
	const retention: RetentionRecord = { id: [doc.id], saved: doc.saved, createdAt: doc.createdAt };
	reportThroughTransaction(tx.objectStore('workspace').put(retention));
}

function removeDocument(tx: SessionTransaction<'readwrite'>, id: string): void {
	reportThroughTransaction(tx.objectStore('documents').delete(id));
	reportThroughTransaction(tx.objectStore('workspace').delete([id]));
}

/** A failed write aborts its transaction, so `tx.done` is the one place that reports it. */
function reportThroughTransaction(write: Promise<unknown>): void {
	write.catch(() => {});
}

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
	#knownRetention = new Map<string, DocumentRetention & { externalRetention?: true }>();

	private constructor(db: IDBPDatabase<DotorixelDB>) {
		this.#db = db;
	}

	static async open(onUpgradeBlockedChange?: (blocked: boolean) => void): Promise<SessionStorage> {
		const db = await openDB<DotorixelDB>(DB_NAME, DB_VERSION, {
			blocked: () => onUpgradeBlockedChange?.(true),
			async upgrade(db, oldVersion, _newVersion, tx) {
				onUpgradeBlockedChange?.(false);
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

	/** Unlike a normal open, recovery must not backfill legacy save metadata. */
	async readForRecovery(id: string): Promise<DocumentRecord | undefined> {
		const tx = this.#db.transaction(SESSION_STORES, 'readonly');
		return (await readDocument(tx, id))?.record;
	}

	/** Read a document, normalizing any historical version to the current schema. */
	async getDocument(id: string): Promise<DocumentRecord | undefined> {
		const tx = this.#db.transaction(SESSION_STORES, 'readwrite');
		try {
			const found = await readDocument(tx, id);
			if (!found) return undefined;
			const { record, hasRetention } = found;
			const hasStoredRetention = ensureLegacySaveRetention(tx, record, hasRetention);
			await tx.done;
			this.#remember(record, hasStoredRetention);
			return record;
		} catch (error) {
			abortQuietly(tx);
			throw error;
		}
	}

	async putDocument(doc: DocumentRecord): Promise<void> {
		const tx = this.#db.transaction(SESSION_STORES, 'readwrite');
		try {
			writeDocument(tx, doc);
			await tx.done;
			this.#remember(doc, true);
		} catch (error) {
			abortQuietly(tx);
			throw error;
		}
	}

	/** Returns saved documents sorted by most recently modified first. */
	async getAllSavedDocuments(): Promise<SavedDocumentSummary[]> {
		const tx = this.#db.transaction(SESSION_STORES);
		const [all, metadata] = await Promise.all([
			tx.objectStore('documents').index('updatedAt').getAll(),
			tx.objectStore('workspace').getAll(IDBKeyRange.lowerBound([]))
		]);
		const retention = new Map<string, RetentionRecord>();
		for (const record of metadata) {
			if ('saved' in record) retention.set(record.id[0], record);
		}
		const saved: SavedDocumentSummary[] = [];
		for (const doc of all) {
			try {
				const record = withRetention(doc, retention.get(doc.id));
				if (!record.saved) continue;
				saved.push({
					id: record.id,
					name: record.name,
					untitledNumber: record.untitledNumber,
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

	async deleteDocument(id: string, remaining?: WorkspaceRecord): Promise<void> {
		const tx = this.#db.transaction(SESSION_STORES, 'readwrite');
		try {
			if (remaining) reportThroughTransaction(tx.objectStore('workspace').put(remaining));
			removeDocument(tx, id);
			tx.commit();
			await tx.done;
			this.#knownRetention.delete(id);
		} catch (error) {
			abortQuietly(tx);
			// A full origin can reject even a smaller workspace put. A delete-only
			// transaction frees space; restore skips the stale tab in that case.
			if (remaining && error instanceof DOMException && error.name === 'QuotaExceededError') {
				return this.deleteDocument(id);
			}
			throw error;
		}
	}

	async getWorkspace(): Promise<WorkspaceRecord | undefined> {
		return currentWorkspace(this.#db.transaction(SESSION_STORES));
	}

	async putWorkspace(ws: WorkspaceRecord): Promise<void> {
		await this.#db.put('workspace', ws);
	}

	/**
	 * Submit the workspace and selected document bodies in one transaction
	 * before yielding. Each body gets updatedAt = now. Explicit saves keep
	 * saved and createdAt separately, taking precedence over inline values.
	 *
	 * After commit, each previously open document dropped from this workspace
	 * gets a separate cleanup transaction. It checks the latest workspace and
	 * saved state before deletion. Cleanup can fail after the main write commits.
	 */
	async writeSession(
		workspace: WorkspaceRecord,
		documents: readonly DocumentContentRecord[],
		now: Date,
		cleanupCandidates?: ReadonlySet<string>
	): Promise<void> {
		const tx = this.#db.transaction(SESSION_STORES, 'readwrite');
		const documentStore = tx.objectStore('documents');
		const workspaceStore = tx.objectStore('workspace');
		let previous: WorkspaceRecord | undefined;
		try {
			const read = currentWorkspace(tx);
			read.catch(() => {});
			for (const doc of documents) {
				const retention = this.#getOrInitializeRetention(doc.id, now);
				reportThroughTransaction(documentStore.put({ ...doc, ...retention, updatedAt: now }));
			}
			reportThroughTransaction(workspaceStore.put(workspace));
			tx.commit();
			await tx.done;
			previous = await read;
		} catch (error) {
			abortQuietly(tx);
			throw error;
		}

		const openIds = new Set(workspace.tabOrder);
		for (const id of previous?.tabOrder ?? []) {
			if (cleanupCandidates && !cleanupCandidates.has(id)) continue;
			if (!openIds.has(id)) await this.#deleteIfClosedAndUnsaved(id);
		}
	}

	#getOrInitializeRetention(id: string, now: Date) {
		const known = this.#knownRetention.get(id);
		if (known) return known;
		const initial = { saved: false, createdAt: now };
		this.#knownRetention.set(id, initial);
		return initial;
	}

	async #deleteIfClosedAndUnsaved(id: string): Promise<void> {
		// A different connection may have reopened the document between
		// replacement and cleanup. Hold both stores until the delete commits.
		const tx = this.#db.transaction(SESSION_STORES, 'readwrite');
		try {
			const workspace = await currentWorkspace(tx);
			const closed = workspace && !workspace.tabOrder.includes(id);
			const shouldDelete = closed && await isReadableAndUnsaved(tx, id);
			if (shouldDelete) removeDocument(tx, id);
			await tx.done;
			if (shouldDelete) this.#knownRetention.delete(id);
		} catch (error) {
			abortQuietly(tx);
			throw error;
		}
	}

	#remember({ id, saved, createdAt }: DocumentRecord, hasRetention: boolean): void {
		this.#knownRetention.set(
			id,
			hasRetention ? { saved, createdAt, externalRetention: true } : { saved, createdAt }
		);
	}

	/** Rewrites one document in a single transaction. No-op when it does not exist. */
	async updateDocument(
		id: string,
		update: (doc: DocumentRecord) => DocumentRecord
	): Promise<void> {
		const tx = this.#db.transaction(SESSION_STORES, 'readwrite');
		try {
			const stored = await readDocument(tx, id);
			const updated = stored && update(stored.record);
			if (updated) writeDocument(tx, updated);
			await tx.done;
			if (updated) this.#remember(updated, true);
		} catch (error) {
			abortQuietly(tx);
			throw error;
		}
	}

	close(): void {
		this.#db.close();
	}
}
