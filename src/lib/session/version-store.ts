import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb';
import type {
	DocumentRecord,
	ReferenceLayerRecord,
	CelLayer,
	WorkspaceRecord
} from './session-storage-types';

export type Descriptor = Omit<ReferenceLayerRecord, 'sourceBlob'>;
export interface Choice {
	key: string;
	sourceLife: string;
	layer: Descriptor;
	automatic: boolean;
}
export interface Version {
	life: string;
	id: string;
	token: string;
	base?: string;
	prior?: string[];
	blank?: boolean;
	role?: 'head' | 'branch' | 'pinned';
}
export interface Manifest extends Omit<DocumentRecord, 'layers'> {
	life: string;
	token: string;
	layers: (Descriptor | (Omit<CelLayer, 'cels'> & { cels: { frameId: string; key: string }[] }))[];
	key?: string;
	conditional?: Choice;
}
export interface Opening {
	life: string;
	opening: string;
}
export interface Action {
	open?: Opening;
	close?: string;
	observed?: string;
	select?: string;
	closedBlank?: string;
}
export interface Layout extends WorkspaceRecord {
	lives: string[];
}
interface Pin {
	writer: string;
	life: string;
	tokens: string[];
}
export const stores = [
	'documents',
	'versions',
	'cels',
	'originals',
	'imports',
	'workspace',
	'actions',
	'retired',
	'keep',
	'decisions',
	'pins'
] as const;
export type Tx = IDBPTransaction<unknown, typeof stores, 'readwrite'>;
export type Read = Tx | IDBPTransaction<unknown, typeof stores, 'readonly'>;
export const uuid = () => crypto.randomUUID();

export function openDatabase(onBlocked?: (blocked: boolean) => void) {
	return openDB('dotorixel-studio', 1, {
		blocked: () => onBlocked?.(true),
		upgrade(db) {
			onBlocked?.(false);
			db.createObjectStore('versions', { autoIncrement: true }).createIndex('life', 'life');
			db.createObjectStore('documents', { keyPath: 'token' });
			db.createObjectStore('cels', { keyPath: ['life', 'key'] });
			db.createObjectStore('imports', { keyPath: ['life', 'key'] });
			db.createObjectStore('originals', { keyPath: ['life', 'key'] });
			db.createObjectStore('pins', { keyPath: ['life', 'writer'] });
			db.createObjectStore('workspace', { keyPath: 'id' });
			db.createObjectStore('actions', { autoIncrement: true });
			db.createObjectStore('keep', { keyPath: 'life' });
			db.createObjectStore('retired', { keyPath: 'life' });
			db.createObjectStore('decisions', { keyPath: 'token' });
		}
	});
}

// Failed requests abort the transaction. Observe its single completion promise.
export function enqueue(request: Promise<unknown>) {
	request.catch(() => {});
}
export function abort(tx: Tx) {
	enqueue(tx.done);
	try {
		tx.abort();
	} catch {
		/* Already finished. */
	}
}
export function pin(tx: Tx, writer: string, life: string, tokens: string[]) {
	enqueue(tx.objectStore('pins').put({ writer, life, tokens }));
}

// Only small version receipts and tab actions participate in ordering. Full
// manifests, Cels and originals are fetched by key in the same transaction.
export async function catalog(tx: Read) {
	const versions: Version[] = await tx.objectStore('versions').getAll();
	const retiredRows: { life: string; token?: string }[] = await tx.objectStore('retired').getAll();
	const retired = new Set(retiredRows.map((row) => row.life));
	const removed = new Set(retiredRows.map((row) => row.token));
	const heads = new Map<string, Version>(),
		branches = new Map<string, Version>();
	const seen = new Set<string>();
	for (const row of versions) {
		const head = heads.get(row.life);
		const base =
			row.prior && row.base && !seen.has(row.base)
				? row.prior.find((token) => seen.has(token))
				: row.base;
		seen.add(row.token);
		if (row.role === 'pinned' || removed.has(row.token)) continue;
		if (row.role === 'head' || (!row.role && !retired.has(row.life) && head?.token === base)) {
			heads.set(row.life, row);
		} else {
			if (base) branches.delete(base);
			branches.set(row.token, row);
		}
	}
	for (const life of retired) heads.delete(life);
	const actions: Action[] = await tx.objectStore('actions').getAll();
	const openings = new Map<string, Opening>(),
		selections: string[] = [];
	const closedBlank = new Set<string>();
	for (const action of actions) {
		if (action.open) openings.set(action.open.opening, action.open);
		if (action.close) {
			const opening = openings.get(action.close);
			const head = opening && heads.get(opening.life);
			if (head?.blank && head.token === action.observed) closedBlank.add(head.token);
			openings.delete(action.close);
		}
		if (action.closedBlank) closedBlank.add(action.closedBlank);
		if (action.select) selections.push(action.select);
	}
	const valid = [...openings.values()].filter((o) => heads.has(o.life));
	const strip = valid.filter((o, i) => valid.findLastIndex((p) => p.life === o.life) === i);
	const ordered = [...openings.values()];
	const last = ordered.findIndex((o) => o.opening === selections.at(-1));
	const fallback = last < 0 ? 0 : ordered.slice(0, last).filter((o) => heads.has(o.life)).length;
	const selected = strip.some((o) => o.opening === selections.at(-1))
		? selections.at(-1)
		: strip[Math.min(fallback, strip.length - 1)]?.opening;
	const byId = new Map<string, Version>();
	for (const head of heads.values()) {
		if (byId.has(head.id)) throw Error('Ambiguous drawing identity');
		byId.set(head.id, head);
	}
	return { versions, heads, branches, strip, selected, byId, closedBlank, retired, actions };
}
export type Catalog = Awaited<ReturnType<typeof catalog>>;

export async function workspace(tx: Read, v: Catalog) {
	const layout: Layout | undefined = await tx.objectStore('workspace').get('current');
	if (!layout) return;
	const tabOrder = v.strip.map((o) => v.heads.get(o.life)!.id);
	const result: WorkspaceRecord = {
		...layout,
		tabOrder,
		activeTabIndex: Math.max(
			0,
			v.strip.findIndex((o) => o.opening === v.selected)
		),
		viewports: {},
		references: {},
		displayStates: {}
	};
	for (const { life } of v.strip) {
		const id = v.heads.get(life)!.id;
		const view = await tx.objectStore('workspace').get([life]);
		if (view?.viewport) result.viewports[id] = view.viewport;
		if (view?.references) result.references![id] = view.references;
		if (view?.displayStates) result.displayStates![id] = view.displayStates;
	}
	return result;
}

export function writeLayout(
	tx: Tx,
	w: WorkspaceRecord,
	lives: string[],
	selections: Map<string, unknown>
) {
	const { viewports, references, displayStates, ...layout } = w;
	enqueue(tx.objectStore('workspace').put({ ...layout, id: 'current', lives }));
	lives.forEach((life, i) => {
		const id = w.tabOrder[i];
		enqueue(
			tx
				.objectStore('workspace')
				.put({
					id: [life],
					selection: selections.get(life),
					viewport: viewports[id],
					references: references?.[id],
					displayStates: displayStates?.[id]
				})
		);
	});
}

// A tab may remain suspended for hours. Timeouts would let another writer
// collect its base. Browser-owned locks disappear on document destruction.
export async function holdWriter(writer: string) {
	if (!globalThis.navigator?.locks?.request) return () => {};
	const acquired = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	void navigator.locks
		.request('dotorixel-studio/' + writer, () => {
			acquired.resolve();
			return release.promise;
		})
		.catch(acquired.reject);
	await acquired.promise;
	return release.resolve;
}
export async function expiredPins(db: IDBPDatabase) {
	const keys = (await db.getAllKeys('pins')) as [string, string][];
	if (!keys.length || !globalThis.navigator?.locks?.query) return [];
	const locks = await navigator.locks.query();
	const held = new Set(locks.held?.map((l) => l.name));
	return keys.filter(([, writer]) => !held.has('dotorixel-studio/' + writer));
}

// Fold only committed receipts. A crash before or during collection leaves
// the same logical heads. Keep pending writer bases even after a peer delete.
export async function compact(
	db: IDBPDatabase,
	expired: [string, string][],
	writer: string,
	acknowledged: Version[]
) {
	const tx = db.transaction(stores, 'readwrite');
	try {
		for (const key of expired) enqueue(tx.objectStore('pins').delete(key));
		const v = await catalog(tx);
		const keys = await tx.objectStore('versions').getAllKeys();
		const pins: Pin[] = await tx.objectStore('pins').getAll();
		// An older completion must never release a newer in-flight base.
		const confirmed = new Set(acknowledged.map((row) => row.token));
		for (const held of pins) {
			const latest = held.tokens.at(-1);
			if (held.writer === writer && latest && confirmed.has(latest) && held.tokens.length > 1) {
				held.tokens = [latest];
				pin(tx, writer, held.life, held.tokens);
			}
		}
		const retained = new Set(pins.flatMap((p) => p.tokens));
		const changed = new Set(expired.map(([life]) => life));
		const copied = new Set<string>();
		for (const decision of await tx.objectStore('decisions').getAll())
			if (decision.destination) copied.add(decision.token);
		for (const [index, row] of v.versions.entries()) {
			if (!retained.has(row.token)) {
				if (copied.has(row.token)) {
					v.branches.delete(row.token);
					if (v.heads.get(row.life)?.token === row.token) v.heads.delete(row.life);
				}
				if (
					v.closedBlank.has(row.token) &&
					!v.strip.some((o) => o.life === row.life) &&
					!(await tx.objectStore('keep').getKey(row.life))
				) {
					v.heads.delete(row.life);
				}
			}
			const role =
				v.heads.get(row.life)?.token === row.token
					? 'head'
					: v.branches.has(row.token)
						? 'branch'
						: retained.has(row.token)
							? 'pinned'
							: undefined;
			if (role && row.role === role) continue;
			changed.add(row.life);
			if (role) {
				enqueue(tx.objectStore('versions').put({ ...row, role, prior: undefined }, keys[index]));
			} else {
				enqueue(tx.objectStore('versions').delete(keys[index]));
				enqueue(tx.objectStore('documents').delete(row.token));
				enqueue(tx.objectStore('decisions').delete(row.token));
			}
		}
		if (v.actions.length) {
			enqueue(tx.objectStore('actions').clear());
			for (const open of v.strip)
				enqueue(
					tx
						.objectStore('actions')
						.add({ open, ...(open.opening === v.selected && { select: v.selected }) })
				);
			for (const head of v.heads.values())
				if (v.closedBlank.has(head.token))
					enqueue(tx.objectStore('actions').add({ closedBlank: head.token }));
		}
		const open = new Set(v.strip.map((o) => o.life));
		for (const key of await tx.objectStore('workspace').getAllKeys()) {
			if (Array.isArray(key) && !open.has(String(key[0])))
				enqueue(tx.objectStore('workspace').delete(key));
		}
		for (const life of v.retired) {
			if (
				!pins.some((p) => p.life === life) &&
				!(await tx.objectStore('versions').index('life').getKey(life))
			)
				enqueue(tx.objectStore('retired').delete(life));
		}
		for (const life of changed) {
			const versions: Version[] = await tx.objectStore('versions').index('life').getAll(life);
			const cels = new Set<string>(),
				sources = new Set<string>();
			for (const version of versions) {
				const doc: Manifest = await tx.objectStore('documents').get(version.token);
				if (doc.schemaVersion !== 1) throw Error('Cannot collect unknown schemaVersion');
				for (const layer of doc.layers)
					if (layer.kind === 'pixel') for (const cel of layer.cels) cels.add(cel.key);
				if (doc.key) sources.add(doc.key);
				if (doc.conditional) sources.add(doc.conditional.key);
			}
			const range = IDBKeyRange.bound([life], [life, []]);
			for (const name of ['cels', 'originals', 'imports'] as const) {
				const store = tx.objectStore(name);
				const live = name === 'cels' ? cels : sources;
				for (const key of await store.getAllKeys(range)) {
					if (Array.isArray(key) && !live.has(String(key[1]))) enqueue(store.delete(key));
				}
			}
		}
		await tx.done;
	} catch (error) {
		abort(tx);
		throw error;
	}
}
