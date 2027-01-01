import type { IDBPDatabase } from 'idb';
import {
	compositeForExportSummary,
	type DocumentContentRecord,
	type DocumentRecord,
	type WorkspaceRecord
} from './session-storage-types';
import {
	abort,
	catalog,
	compact,
	enqueue,
	expiredPins,
	holdWriter,
	openDatabase,
	pin,
	stores,
	uuid,
	workspace,
	writeLayout,
	type Action,
	type Catalog,
	type Opening,
	type Read,
	type Tx,
	type Version
} from './version-store';
import {
	detach,
	capture,
	isBlank,
	readDrawing,
	sameDrawing,
	type Baseline,
	type PendingReference
} from './drawing-records';
export type { PendingReference } from './drawing-records';

export interface RecoveryItem {
	token: string;
	peer?: string;
	life: string;
	reason: string;
	deferred: boolean;
	other: DocumentRecord;
	accepted?: DocumentRecord;
	damaged: boolean;
}
// The public drawing ID survives reopen. The lifetime distinguishes an
// independently created drawing with a reused ID. Only acknowledged writes
// advance the comparison base, even when completion callbacks arrive late.
interface Binding {
	life: string;
	at: number;
	last?: string;
	baseline?: Baseline;
}
interface Submission extends Version {
	snapshot: Baseline;
	done: Promise<void>;
}

export class SessionStorage {
	onChange?: () => void;
	#writer = uuid();
	#bindings = new Map<string, Binding>();
	#open: Opening[] = [];
	#active?: string;
	#sequence = 0;
	#layoutAt = 0;
	#pendingLayouts = new Map<number, Opening[]>();
	#pendingRows = new Map<number, Submission[]>();
	#closing = new Set<string>();
	#listed = new Map<string, Version>();
	#deleted = new Set<string>();
	#select = false;
	#closed = false;
	#release = () => {};
	#db: IDBPDatabase;
	private constructor(db: IDBPDatabase) {
		this.#db = db;
	}
	static async open(onBlocked?: (blocked: boolean) => void) {
		const db = await openDatabase(onBlocked);
		const storage = new SessionStorage(db);
		try {
			storage.#release = await holdWriter(storage.#writer);
			const expired = await expiredPins(db);
			if (expired.length) await storage.#collect(expired);
			return storage;
		} catch (e) {
			storage.close();
			throw e;
		}
	}
	async #collect(expired: [string, string][] = [], acknowledged: Version[] = []) {
		if (this.#closed) return;
		try {
			await compact(this.#db, expired, this.#writer, acknowledged);
		} catch (error) {
			// Collection is independent of the committed save. A later pass retries it.
			console.warn('Could not reclaim older drawing versions', error);
		}
	}
	#bind(id: string) {
		let binding = this.#bindings.get(id);
		if (!binding) {
			binding = { life: uuid(), at: 0 };
			this.#bindings.set(id, binding);
		}
		return binding;
	}
	#adopt(row: Version, baseline: Baseline) {
		const { activeLayerId, activeFrameId, timelinePanelCollapsed } = baseline.content;
		this.#selections.set(row.life, {
			token: row.token,
			activeLayerId,
			activeFrameId,
			timelinePanelCollapsed
		});
		this.#bindings.set(row.id, {
			life: row.life,
			last: row.token,
			at: this.#sequence,
			baseline: { ...baseline, content: detach(baseline.content) }
		});
	}
	trackTab(id: string) {
		this.#bind(id);
	}
	select() {
		this.#select = true;
	}
	hasOpen() {
		return this.#open.length > 0;
	}
	#pending(life: string, after: number) {
		return [...this.#pendingRows].flatMap(([seq, rows]) =>
			seq > after ? rows.filter((row) => row.life === life) : []
		);
	}
	#record(tx: Tx, w: WorkspaceRecord, seq: number) {
		const lives = w.tabOrder.map((id) => this.#bind(id).life);
		// An exit cannot wait for earlier transactions. Repeat their unconfirmed
		// openings with the same IDs so either transaction can establish the strip.
		const prior = [this.#open, ...this.#pendingLayouts.values()];
		const possible = new Set(prior.flat());
		const next = lives.map(
			(life) => [...possible].find((o) => o.life === life) ?? { life, opening: uuid() }
		);
		const add = (action: Action) => enqueue(tx.objectStore('actions').add(action));
		for (const o of possible)
			if (!next.includes(o)) {
				const observed = [...this.#bindings.values()].find((b) => b.life === o.life)?.last;
				add({ close: o.opening, observed });
			}
		for (const o of next) if (prior.some((strip) => !strip.includes(o))) add({ open: o });
		const selected = next[w.activeTabIndex]?.opening;
		if (selected && (selected !== this.#active || this.#select || this.#pendingLayouts.size))
			add({ select: selected });
		writeLayout(tx, w, lives, this.#selections);
		this.#pendingLayouts.set(seq, next);
		return () => {
			if (seq <= this.#layoutAt) return;
			this.#layoutAt = seq;
			this.#open = next;
			this.#active = selected;

			this.#select = false;
		};
	}

	#selections = new Map<
		string,
		{ token: string; activeLayerId: string; activeFrameId: string; timelinePanelCollapsed: boolean }
	>();
	#beforeImport = new WeakMap<PendingReference, Baseline>();
	async writeSession(
		w: WorkspaceRecord,
		docs: readonly DocumentContentRecord[],
		now: Date,
		pending?: PendingReference
	) {
		if (docs.some((d) => this.#closing.has(d.id))) throw Error('Discard in progress');
		const seq = ++this.#sequence;
		const tx = this.#db.transaction(stores, 'readwrite');
		const rows: Submission[] = [];
		const shared: Promise<void>[] = [];
		const initial = pending?.choice;
		try {
			for (const d of docs) {
				const binding = this.#bind(d.id);
				const { life, last, baseline } = binding;
				const outstanding = this.#pending(life, binding.at);
				const latest = outstanding.at(-1);
				const candidate = pending?.documentId === d.id ? pending : undefined;
				if (candidate && !candidate.choice && baseline) this.#beforeImport.set(candidate, baseline);
				// A zoom or tab switch during publication leaves the imported drawing intact.
				const original = candidate && this.#beforeImport.get(candidate);
				if (
					candidate?.choice &&
					candidate.eligible() &&
					!latest?.snapshot.manifest.conditional &&
					(baseline?.manifest.conditional
						? baseline.manifest.conditional.key === candidate.choice.key &&
							sameDrawing(baseline.content, d)
						: original && sameDrawing(original.content, d))
				)
					continue;
				if (
					candidate &&
					candidate.eligible() &&
					latest?.snapshot.manifest.conditional &&
					sameDrawing(latest.snapshot.content, d)
				) {
					shared.push(latest.done);
					continue;
				}
				// A conditional snapshot still describes the pre-publication source.
				// An undo can match those exact bytes and still change the saved drawing.
				if (
					!latest &&
					!candidate &&
					baseline &&
					!baseline.manifest.conditional &&
					sameDrawing(baseline.content, d)
				) {
					this.#selections.set(life, {
						token: baseline.manifest.token,
						activeLayerId: d.activeLayerId,
						activeFrameId: d.activeFrameId,
						timelinePanelCollapsed: d.timelinePanelCollapsed
					});
					continue;
				}
				this.#selections.delete(life);
				// After the first acknowledged exit the pre-import Cels may have
				// been collected. Reuse only the latest pinned fallback from then on.
				const before =
					candidate?.choice && !baseline?.manifest.conditional ? (original ?? baseline) : baseline;
				const snapshot = capture(tx, d, life, now, before, candidate);
				const version: Version = {
					life,
					id: d.id,
					token: snapshot.manifest.token,
					base: latest?.token ?? last,
					blank: !latest && !last && !candidate && isBlank(d)
				};
				if (latest) {
					version.prior = outstanding
						.slice(0, -1)
						.reverse()
						.map((row) => row.token);
					if (last) version.prior.push(last);
				}
				enqueue(tx.objectStore('versions').add(version));
				// The still-live editor may submit another exit against its acknowledged
				// base before it receives completion of this transaction.
				pin(tx, this.#writer, life, [
					...(last ? [last] : []),
					...outstanding.map((r) => r.token),
					version.token
				]);
				rows.push({ ...version, snapshot, done: tx.done });
			}
			const accept = this.#record(tx, w, seq);
			this.#pendingRows.set(seq, rows);
			tx.commit();
			await tx.done;
			accept();
			for (const row of rows) {
				const b = this.#bindings.get(row.id);
				if (!b || b.life !== row.life || seq <= b.at) continue;
				b.at = seq;
				b.last = row.token;
				b.baseline = row.snapshot;
			}
		} catch (error) {
			abort(tx);
			if (pending && !initial) pending.choice = undefined;
			throw error;
		} finally {
			this.#pendingRows.delete(seq);
			this.#pendingLayouts.delete(seq);
		}
		await Promise.all(shared);
		await this.#collect(
			[],
			rows.filter((row) => row.id !== pending?.documentId)
		);
		this.onChange?.();
	}
	async getWorkspace() {
		const tx = this.#db.transaction(stores);
		return workspace(tx, await catalog(tx));
	}
	async restore() {
		const tx = this.#db.transaction(stores, 'readwrite');
		try {
			const v = await catalog(tx);
			const layout = await workspace(tx, v);
			const docs = new Map<string, DocumentRecord>();
			const opened = new Map<Version, Baseline>();
			for (const { life } of v.strip) {
				const version = v.heads.get(life)!;
				const snapshot = await readDrawing(tx, version);
				docs.set(version.id, snapshot.content);
				opened.set(version, snapshot);
				pin(tx, this.#writer, life, [version.token]);
			}
			await tx.done;
			for (const [row, snapshot] of opened) this.#adopt(row, snapshot);
			this.#open = v.strip;
			this.#active = v.selected;
			return { workspace: layout, docs };
		} catch (e) {
			abort(tx);
			throw e;
		}
	}
	async getDocument(id: string, adopt = false) {
		const tx = adopt ? this.#db.transaction(stores, 'readwrite') : this.#db.transaction(stores);
		const row = (await catalog(tx)).byId.get(id);
		if (!row) return;
		const snapshot = await readDrawing(tx, row);
		if (adopt) {
			pin(tx as Tx, this.#writer, row.life, [row.token]);
			await tx.done;
			this.#adopt(row, snapshot);
		}
		return snapshot.content;
	}
	async readForRecovery(id: string) {
		const tx = this.#db.transaction(stores);
		const row = (await catalog(tx)).byId.get(id);
		if (row) return (await readDrawing(tx, row, 'pixels')).content;
	}
	async isTabSaved(id: string) {
		const binding = this.#bindings.get(id);
		return !!binding && !!(await this.#db.getKey('keep', binding.life));
	}
	async getAllSavedDocuments() {
		const tx = this.#db.transaction(stores);
		const v = await catalog(tx);
		const listed = new Map<string, Version>();
		const result = [];
		for (const key of await tx.objectStore('keep').getAllKeys()) {
			const row = v.heads.get(String(key));
			if (!row) continue;
			try {
				const { content: doc } = await readDrawing(tx, row, 'thumbnail');
				const { id, name, untitledNumber, width, height, updatedAt } = doc;
				result.push({
					id,
					name,
					untitledNumber,
					width,
					height,
					updatedAt,
					pixels: compositeForExportSummary(doc)
				});
				listed.set(id, row);
			} catch (error) {
				console.warn('Could not read saved drawing', row.id, error);
			}
		}
		this.#listed = listed;
		return result.sort((a, b) => +b.updatedAt - +a.updatedAt);
	}
	async updateDocument(id: string, update: (doc: DocumentRecord) => DocumentRecord) {
		const binding = this.#bindings.get(id);
		const tx = this.#db.transaction(stores, 'readwrite');
		try {
			const head = (await catalog(tx)).byId.get(id);
			if (!head || head.life !== binding?.life || head.token !== binding.last)
				throw Error('Drawing changed before save');
			const { content } = await readDrawing(tx, head);
			const next = update(content);
			enqueue(
				tx.objectStore('keep').put({
					life: head.life,
					createdAt: content.createdAt,
					name: next.untitledNumber === undefined ? next.name : undefined
				})
			);
			await tx.done;
		} catch (e) {
			abort(tx);
			throw e;
		}
	}
	async deleteDocument(id: string, w?: WorkspaceRecord) {
		if (this.#closing.has(id) || w?.tabOrder.includes(id)) throw Error('Invalid discard target');
		const binding = this.#bindings.get(id);
		const listed = this.#listed.get(id);
		if (!binding && (w || (!listed && this.#deleted.has(id)))) throw Error('Absent drawing');
		if (binding && this.#pending(binding.life, 0).length) throw Error('Save still pending');
		const seq = ++this.#sequence;
		const tx = this.#db.transaction(stores, 'readwrite');
		this.#closing.add(id);
		try {
			const v = await catalog(tx);
			const target = w ? binding : (listed ?? binding ?? v.byId.get(id));
			if (!target || binding !== this.#bindings.get(id)) throw Error('Absent drawing');
			const life = target.life;
			const head = v.heads.get(life);
			const kept = await tx.objectStore('keep').get(life);
			if (w && kept) throw Error('Drawing was kept before discard');
			const expected = target === binding ? binding.last : (listed?.token ?? head?.token);
			const localOnly =
				target === binding &&
				!expected &&
				!v.versions.some((d) => d.life === life) &&
				!kept &&
				!v.retired.has(life);
			if (!localOnly && (!head || head.id !== id || head.token !== expected))
				throw Error('Head changed before delete');
			enqueue(tx.objectStore('retired').add({ life, token: expected }));
			enqueue(tx.objectStore('pins').delete([life, this.#writer]));
			if (head) enqueue(tx.objectStore('keep').delete(life));
			const accept = w && this.#record(tx, w, seq);
			tx.commit();
			try {
				await tx.done;
				accept?.();
			} catch (error) {
				if (!localOnly || !w || !(error instanceof DOMException) || error.name !== 'QuotaExceededError')
					throw error;
			}
			if (this.#bindings.get(id) === binding) this.#bindings.delete(id);
			this.#listed.delete(id);
			this.#deleted.add(id);
			this.#selections.delete(life);
		} catch (e) {
			abort(tx);
			throw e;
		} finally {
			this.#closing.delete(id);
			this.#pendingLayouts.delete(seq);
		}
		await this.#collect();
	}
	async #items(tx: Read, v: Catalog, onlyToken?: string) {
		const items: RecoveryItem[] = [];
		const list = async (row: Version, reason: string, peer?: Version) => {
			if (onlyToken && row.token !== onlyToken) return;
			const decision = await tx.objectStore('decisions').get(row.token);
			if (decision?.destination) return;
			let damaged = false;
			const read = async (version: Version) => {
				try {
					return (await readDrawing(tx, version)).content;
				} catch {
					damaged = true;
					return (await readDrawing(tx, version, 'pixels')).content;
				}
			};
			try {
				const other = await read(row),
					accepted = peer && (await read(peer));
				if (v.retired.has(row.life)) other.createdAt = other.updatedAt;
				items.push({
					token: row.token,
					peer: peer?.token,
					life: row.life,
					reason: damaged ? 'Reference Layer missing' : reason,
					other,
					accepted,
					damaged,
					deferred: !!decision
				});
			} catch (error) {
				console.warn('Cannot read recovery drawing', error);
			}
		};
		for (const row of v.branches.values()) {
			const head = v.heads.get(row.life);
			await list(row, head ? 'Different version' : 'The original was deleted', head);
		}
		const kept = new Set(await tx.objectStore('keep').getAllKeys());
		for (const row of v.heads.values()) {
			if (
				!v.closedBlank.has(row.token) &&
				!v.strip.some((o) => o.life === row.life) &&
				!kept.has(row.life)
			)
				await list(row, 'Unlisted drawing');
		}
		return items;
	}
	async review() {
		const tx = this.#db.transaction(stores);
		return this.#items(tx, await catalog(tx));
	}
	isOwn(item: RecoveryItem) {
		return this.#bindings.get(item.other.id)?.last === item.token;
	}
	async defer(token: string) {
		const tx = this.#db.transaction('decisions', 'readwrite');
		if (!(await tx.store.get(token))) await tx.store.add({ token });
		await tx.done;
	}
	async recover(item: RecoveryItem, name: string) {
		const tx = this.#db.transaction(stores, 'readwrite');
		try {
			const v = await catalog(tx);
			const done = await tx.objectStore('decisions').get(item.token);
			let version: Version, snapshot: Baseline, open: Opening;
			if (done?.destination) {
				const dest = v.heads.get(done.destination);
				if (!dest) throw Error('Changed');
				version = dest;
				snapshot = await readDrawing(tx, dest);
				open = v.strip.find((o) => o.life === dest.life) ?? { life: dest.life, opening: uuid() };
			} else {
				const current = (await this.#items(tx, v, item.token)).find((x) => x.token === item.token);
				if (!current || current.damaged || item.peer !== current.peer || item.reason !== current.reason)
					throw Error('Changed');
				const life = uuid(),
					id = 'doc-' + uuid(),
					now = new Date();
				const doc = {
					...current.other,
					id,
					name,
					untitledNumber: undefined,
					createdAt: now,
					updatedAt: now,
					saved: true
				};
				snapshot = capture(tx, doc, life, now);
				version = { life, id, token: snapshot.manifest.token };
				open = { life, opening: uuid() };
				enqueue(tx.objectStore('versions').add(version));
				enqueue(tx.objectStore('keep').add({ life, name, createdAt: now }));
				enqueue(tx.objectStore('decisions').put({ token: item.token, destination: life }));
			}
			pin(tx, this.#writer, version.life, [version.token]);
			enqueue(tx.objectStore('actions').add({ open, select: open.opening }));
			tx.commit();
			await tx.done;
			if (!this.#open.some((o) => o.life === open.life)) this.#open.push(open);
			this.#active = open.opening;
			this.#adopt(version, snapshot);
			return {
				...snapshot.content,
				saved: true,
				createdAt: snapshot.manifest.createdAt,
				updatedAt: snapshot.manifest.updatedAt
			};
		} catch (e) {
			abort(tx);
			throw e;
		}
	}
	close() {
		if (this.#closed) return;
		this.#closed = true;
		try {
			const tx = this.#db.transaction('pins', 'readwrite');
			for (const { life } of this.#bindings.values()) enqueue(tx.store.delete([life, this.#writer]));
			enqueue(tx.done);
		} finally {
			this.#release();
			this.#db.close();
		}
	}
}
