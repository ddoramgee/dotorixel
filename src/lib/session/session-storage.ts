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
	writerId,
	openDatabase,
	pin,
	stores,
	uuid,
	workspace,
	writeLayout,
	mediaOf,
	type Media,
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
	matchesImportDraft,
	type Baseline,
	type PendingReference
} from './drawing-records';
export type { PendingReference } from './drawing-records';

export type Unavailable = { name: string; token: string };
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
	onInvalid?: (reason: 'upgrade' | 'terminated') => void;
	#writer = writerId();
	#bindings = new Map<string, Binding>();
	#open: Opening[] = [];
	#active?: string;
	#sequence = 0;
	#layoutAt = 0;
	#media: Media = { galleries: new Map() };
	#pendingMedia = new Map<number, Media>();
	#pendingLayouts = new Map<number, Opening[]>();
	#pendingRows = new Map<number, Submission[]>();
	#closing = new Set<string>();
	#listed = new Map<string, Version>();
	#select = false;
	#closed = false;
	#collector?: Tx;
	#expired: [string, string][] = [];
	#verified = new Set<string>();
	#parked = new Set<string>();
	#pinnedLives = new Set<string>();
	#release = () => {};
	#db: IDBPDatabase;
	private constructor(db: IDBPDatabase) {
		this.#db = db;
	}
	static async open(onBlocked?: (blocked: boolean) => void) {
		let storage: SessionStorage;
		const db = await openDatabase(onBlocked, (reason) => {
			if (!storage || storage.#closed) return;
			storage.#interruptCollection();
			try {
				storage.onInvalid?.(reason);
			} finally {
				storage.#closed = true;
				storage.#release();
			}
		});
		storage = new SessionStorage(db);
		try {
			storage.#release = await holdWriter(storage.#writer);
			storage.assertOpen();
			storage.#expired = await expiredPins(db, storage.#writer);
			storage.assertOpen();
			return storage;
		} catch (e) {
			if (storage.#closed) storage.#release();
			else storage.close();
			throw e;
		}
	}
	assertOpen() {
		if (this.#closed) throw Error('Storage disconnected during startup');
	}
	#interruptCollection() {
		if (this.#collector) abort(this.#collector);
		this.#collector = undefined;
	}
	async #collect(acknowledged: Version[] = []) {
		if (this.#closed) return;
		this.#interruptCollection();
		let tx: Tx | undefined;
		try {
			tx = this.#collector = this.#db.transaction(stores, 'readwrite');
			await compact(tx, this.#expired, this.#writer, acknowledged, async (tx, row, blank) => {
				const snapshot = await readDrawing(tx, row);
				if (blank && !isBlank(snapshot.content)) throw Error('Changed blank');
				if (snapshot.manifest.key && !this.#verified.has(row.token))
					throw Error('Reference not verified in this editor');
			});
			this.#expired = [];
		} catch (error) {
			if (tx === this.#collector) console.warn('Could not reclaim older drawing versions', error);
		} finally {
			if (tx === this.#collector) this.#collector = undefined;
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
		const media = writeLayout(tx, w, lives, this.#selections, [
			this.#media,
			...this.#pendingMedia.values()
		]);
		this.#pendingMedia.set(seq, media);
		this.#pendingLayouts.set(seq, next);
		return () => {
			if (seq <= this.#layoutAt) return;
			this.#layoutAt = seq;
			this.#media = media;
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
		this.#interruptCollection();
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
				const submitted = latest?.snapshot ?? baseline;
				if (
					candidate?.choice &&
					candidate.eligible() &&
					!latest?.snapshot.manifest.conditional &&
					(baseline?.manifest.conditional
						? baseline.manifest.conditional.key === candidate.choice.key &&
							sameDrawing(baseline.content, d)
						: original &&
							submitted?.manifest.key === candidate.choice.key &&
							sameDrawing(original.content, d) &&
							matchesImportDraft(submitted.content, d))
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
					conditionalKey: snapshot.manifest.conditional?.key,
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
				this.#pinnedLives.add(life);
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
				this.#verified.add(row.token);
			}
		} catch (error) {
			abort(tx);
			if (pending && !initial) pending.choice = undefined;
			throw error;
		} finally {
			this.#pendingRows.delete(seq);
			this.#pendingLayouts.delete(seq);
			this.#pendingMedia.delete(seq);
		}
		if (shared.length) await Promise.all(shared);
		// A Recovery scan queued behind collection would still block the next
		// exit after cancelling the collector. Refresh only after maintenance.
		void this.#collect(rows.filter((row) => row.id !== pending?.documentId)).then(() => {
			if (!this.#closed && this.#sequence === seq) this.onChange?.();
		});
	}
	async getWorkspace() {
		const tx = this.#db.transaction(stores, 'readonly');
		return workspace(tx, await catalog(tx));
	}
	park(id: string) {
		const binding = this.#bindings.get(id);
		if (!binding?.last) return;
		this.#parked.add(binding.last);
		this.#open = this.#open.filter((o) => o.life !== binding.life);
	}
	verified(id: string) {
		const token = this.#bindings.get(id)?.last;
		if (token) this.#verified.add(token);
	}
	async restore(isolate = false) {
		const tx = this.#db.transaction(stores, 'readwrite');
		try {
			const v = await catalog(tx);
			const layout = await workspace(tx, v);
			const docs = new Map<string, DocumentRecord>();
			const opened = new Map<Version, Baseline>();
			for (const { life } of v.strip) {
				const version = v.heads.get(life)!;
				let snapshot: Awaited<ReturnType<typeof readDrawing>>;
				try {
					if (v.ambiguous.has(version.id)) throw Error('Ambiguous drawing identity');
					snapshot = await readDrawing(tx, version);
				} catch (error) {
					if (!isolate || error instanceof DOMException) throw error;
					this.#parked.add(version.token);
					continue;
				}
				docs.set(version.id, snapshot.content);
				opened.set(version, snapshot);
				this.#pinnedLives.add(life);
				pin(tx, this.#writer, life, [version.token]);
			}
			await tx.done;
			for (const [row, snapshot] of opened) this.#adopt(row, snapshot);
			if (layout && 'format' in layout)
				this.#media = mediaOf(
					layout,
					v.strip.map((o) => o.life)
				);
			this.#open = v.strip.filter((o) => opened.has(v.heads.get(o.life)!));
			this.#active = v.selected;
			return { workspace: layout, docs };
		} catch (e) {
			abort(tx);
			throw e;
		}
	}
	async getDocument(id: string, adopt = false) {
		const tx = adopt
			? this.#db.transaction(stores, 'readwrite')
			: this.#db.transaction(stores, 'readonly');
		const row = (await catalog(tx)).byId.get(id);
		if (!row) return;
		const snapshot = await readDrawing(tx, row);
		if (adopt) {
			this.#pinnedLives.add(row.life);
			pin(tx as Tx, this.#writer, row.life, [row.token]);
			await tx.done;
			this.#adopt(row, snapshot);
		}
		return snapshot.content;
	}
	async readForRecovery(id: string) {
		const tx = this.#db.transaction(stores, 'readonly');
		const row = (await catalog(tx)).byId.get(id);
		if (row) return (await readDrawing(tx, row, 'pixels')).content;
	}
	async isTabSaved(id: string) {
		const binding = this.#bindings.get(id);
		return !!binding && !!(await this.#db.getKey('keep', binding.life));
	}
	async getAllSavedDocuments() {
		const tx = this.#db.transaction(stores, 'readonly');
		const v = await catalog(tx);
		const listed = new Map<string, Version>();
		const result = [];
		for (const key of await tx.objectStore('keep').getAllKeys()) {
			const row = v.heads.get(String(key));
			if (!row || v.ambiguous.has(row.id) || this.#parked.has(row.token)) continue;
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
		if (!binding && (w || !listed)) throw Error('Absent drawing');
		if (binding && this.#pending(binding.life, 0).length) throw Error('Save still pending');
		const seq = ++this.#sequence;
		const tx = this.#db.transaction(stores, 'readwrite');
		this.#closing.add(id);
		try {
			const v = await catalog(tx);
			const target = w ? binding : (listed ?? binding);
			if (!target || binding !== this.#bindings.get(id)) throw Error('Absent drawing');
			const life = target.life;
			const head = v.heads.get(life);
			const kept = await tx.objectStore('keep').get(life);
			if (w && kept) throw Error('Drawing was kept before discard');
			const expected = target === binding ? binding.last : listed?.token;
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
				if (
					!localOnly ||
					!w ||
					!(error instanceof DOMException) ||
					error.name !== 'QuotaExceededError'
				)
					throw error;
			}
			if (this.#bindings.get(id) === binding) this.#bindings.delete(id);
			this.#listed.delete(id);
			this.#selections.delete(life);
		} catch (e) {
			abort(tx);
			throw e;
		} finally {
			this.#closing.delete(id);
			this.#pendingLayouts.delete(seq);
			this.#pendingMedia.delete(seq);
		}
		void this.#collect();
	}
	async #items(tx: Read, v: Catalog, onlyToken?: string, unavailable: Unavailable[] = []) {
		const items: RecoveryItem[] = [];
		const list = async (row: Version, reason: string, peer?: Version) => {
			if (onlyToken && row.token !== onlyToken) return;
			const decision = await tx.objectStore('decisions').get(row.token);
			if (decision?.destination && decision.verified) return;
			let damaged = this.#parked.has(row.token);
			let other: DocumentRecord;
			try {
				other = (await readDrawing(tx, row, damaged ? 'pixels' : 'full')).content;
			} catch {
				damaged = true;
				try {
					other = (await readDrawing(tx, row, 'pixels')).content;
				} catch {
					const doc = await tx.objectStore('documents').get(row.token);
					unavailable.push({ token: row.token, name: doc?.name ?? row.id });
					return;
				}
			}
			if (damaged && !other.layers.length) {
				unavailable.push({ token: row.token, name: other.name });
				return;
			}
			let accepted: DocumentRecord | undefined;
			if (peer) {
				try {
					accepted = (await readDrawing(tx, peer)).content;
				} catch {
					/* The peer has its own entry. Keep this version usable. */
				}
			}
			if (v.retired.has(row.life)) other.createdAt = other.updatedAt;
			items.push({
				token: row.token,
				peer: peer?.token,
				life: row.life,
				reason: damaged ? 'Reference Layer missing' : reason,
				other,
				accepted,
				damaged,
				deferred: !!decision && !decision.destination
			});
		};
		for (const row of v.branches.values()) {
			const head = v.heads.get(row.life);
			await list(row, head ? 'Different version' : 'The original was deleted', head);
		}
		const kept = new Set(await tx.objectStore('keep').getAllKeys());
		for (const row of v.heads.values()) {
			if (onlyToken && row.token !== onlyToken) continue;
			if (
				v.ambiguous.has(row.id) ||
				this.#parked.has(row.token) ||
				(!v.closedBlank.has(row.token) &&
					!v.strip.some((o) => o.life === row.life) &&
					!kept.has(row.life))
			)
				await list(row, 'Unlisted drawing');
		}
		return items;
	}

	/** Check each unverified head independently. Decode outside the IDB transaction. */
	async inventory(verify?: (doc: DocumentRecord) => Promise<unknown>) {
		const v = await catalog(this.#db.transaction(stores, 'readonly'));
		const retained = new Set(v.versions.map((row) => row.token));
		for (const token of this.#verified) if (!retained.has(token)) this.#verified.delete(token);
		for (const row of v.heads.values()) {
			if (this.#verified.has(row.token) || this.#parked.has(row.token)) continue;
			try {
				const { content } = await readDrawing(this.#db.transaction(stores, 'readonly'), row);
				if (verify) await verify(content);
				this.#verified.add(row.token);
			} catch (error) {
				if (
					error instanceof DOMException &&
					!['InvalidStateError', 'EncodingError'].includes(error.name)
				)
					throw error;
				this.#parked.add(row.token);
			}
		}
		const unavailable: Unavailable[] = [];
		const tx = this.#db.transaction(stores, 'readonly');
		const items = await this.#items(tx, await catalog(tx), undefined, unavailable);
		for (const item of items) {
			if (!verify) continue;
			for (const doc of [item.other, item.accepted]) {
				if (!doc) continue;
				try {
					await verify(doc);
				} catch {
					doc.layers = doc.layers.filter((l) => l.kind === 'pixel');
					if (doc === item.other) {
						item.damaged = true;
						item.reason = 'Reference Layer missing';
					}
				}
			}
		}
		return { items, unavailable };
	}
	async review() {
		return (await this.inventory()).items;
	}
	isOwn(item: RecoveryItem) {
		return this.#bindings.get(item.other.id)?.last === item.token;
	}
	async defer(token: string) {
		const tx = this.#db.transaction('decisions', 'readwrite');
		if (!(await tx.store.get(token))) await tx.store.add({ token });
		await tx.done;
	}
	async recover(
		item: RecoveryItem,
		name: string,
		verify?: (doc: DocumentRecord) => Promise<unknown>
	) {
		if (item.damaged) throw Error('Changed');
		if (verify) await verify(item.other);
		const tx = this.#db.transaction(stores, 'readwrite');
		try {
			const v = await catalog(tx);
			const done = await tx.objectStore('decisions').get(item.token);
			const [current] = await this.#items(tx, v, item.token);
			if (!current || current.damaged || item.peer !== current.peer || item.reason !== current.reason)
				throw Error('Changed');
			let version: Version, open: Opening;
			// Only the original, unmodified copy can finish an interrupted decision.
			// Older receipts without a token also need a fresh checked destination.
			const dest = done?.destination && v.heads.get(done.destination);
			if (dest && dest.token === done.destinationToken) {
				version = dest;
				open = v.strip.find((o) => o.life === dest.life) ?? { life: dest.life, opening: uuid() };
			} else {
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
				const snapshot = capture(tx, doc, life, now);
				version = { life, id, token: snapshot.manifest.token };
				open = { life, opening: uuid() };
				enqueue(tx.objectStore('versions').add(version));
				enqueue(tx.objectStore('keep').add({ life, name, createdAt: now }));
				enqueue(
					tx.objectStore('decisions').put({
						token: item.token,
						destination: life,
						destinationToken: version.token,
						verified: false
					})
				);
			}
			this.#pinnedLives.add(version.life);
			pin(tx, this.#writer, version.life, [version.token]);
			enqueue(tx.objectStore('actions').add({ open, select: open.opening }));
			tx.commit();
			await tx.done;
			const snapshot = await readDrawing(this.#db.transaction(stores, 'readonly'), version);
			await verify?.(snapshot.content);
			const confirm = this.#db.transaction(stores, 'readwrite');
			const decision = await confirm.objectStore('decisions').get(item.token);
			if (
				decision?.destination !== version.life ||
				decision.destinationToken !== version.token ||
				(await catalog(confirm)).heads.get(version.life)?.token !== version.token
			)
				throw Error('Changed');
			await confirm.objectStore('decisions').put({ ...decision, verified: true });
			await confirm.done;
			this.#verified.add(version.token);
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
			for (const life of this.#pinnedLives) enqueue(tx.store.delete([life, this.#writer]));
			enqueue(tx.done);
		} finally {
			this.#release();
			this.#db.close();
		}
	}
}
