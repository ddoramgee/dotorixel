import type { CelLink } from './cel-storage';
import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb';
import type {
	DocumentRecord,
	ReferenceLayerRecord,
	CelLayer,
	WorkspaceRecord,
	SelectionClipboardRecord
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
	conditionalKey?: string;
	role?: 'head' | 'branch' | 'pinned';
}
export interface Manifest extends Omit<DocumentRecord, 'layers'> {
	life: string;
	token: string;
	layers: (Descriptor | (Omit<CelLayer, 'cels'> & { cels: CelLink[] }))[];
	key?: string;
	conditional?: Choice;
	imported?: boolean;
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

const format = {
	layout: 2,
	build: 'web-storage-2',
	required: ['cel-parts', 'import-proof', 'detached-media']
};

export class StorageUpdateRequired extends Error {}

function checkLayout(tx: IDBPTransaction<unknown, string[], IDBTransactionMode>) {
	const paths = {
		versions: null,
		actions: null,
		documents: 'token',
		decisions: 'token',
		workspace: 'id',
		originals: ['life', 'key'],
		imports: ['life', 'key'],
		cels: ['life', 'key'],
		keep: 'life',
		retired: 'life',
		pins: ['life', 'writer']
	};
	if (tx.objectStoreNames.length !== stores.length) throw new StorageUpdateRequired();
	for (const name of stores) {
		const store = tx.objectStore(name);
		if (
			JSON.stringify(store.keyPath) !== JSON.stringify(paths[name]) ||
			store.autoIncrement !== (paths[name] === null) ||
			store.indexNames.length !== (name === 'versions' ? 1 : 0)
		)
			throw new StorageUpdateRequired();
	}
	const versions = tx.objectStore('versions');
	if (
		!versions.indexNames.contains('life') ||
		versions.index('life').keyPath !== 'life' ||
		versions.index('life').unique ||
		versions.index('life').multiEntry
	)
		throw new StorageUpdateRequired();
}

export async function openDatabase(
	onBlocked?: (blocked: boolean) => void,
	onInvalid?: (reason: 'upgrade' | 'terminated') => void
) {
	let incompatible = false;
	let db: IDBPDatabase | undefined;
	try {
		db = await openDB('dotorixel-studio', 2, {
			blocked: () => onBlocked?.(true),
			blocking: () => {
				try {
					onInvalid?.('upgrade');
				} finally {
					db?.close();
				}
			},
			terminated: () => onInvalid?.('terminated'),
			upgrade(db, old, _, tx) {
				onBlocked?.(false);
				if (old) {
					// Only the complete eleven-store preview is readable. Abort the
					// version change for earlier layouts without modifying their data.
					try {
						checkLayout(tx);
					} catch {
						incompatible = true;
						tx.abort();
					}
					return;
				}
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
		const tx = db.transaction([...db.objectStoreNames]);
		checkLayout(tx);
		const marker = (await tx.objectStore('workspace').get('current'))?.format;
		if (
			marker !== undefined &&
			(marker?.layout !== format.layout ||
				typeof marker.build !== 'string' ||
				!Array.isArray(marker.required) ||
				marker.required.some((feature: string) => !format.required.includes(feature)))
		)
			throw new StorageUpdateRequired();
		return db;
	} catch (error) {
		db?.close();
		if (incompatible || (error instanceof Error && error.name === 'VersionError'))
			throw new StorageUpdateRequired();
		throw error;
	}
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
	const ambiguous = new Set<string>();
	for (const head of heads.values()) {
		if (byId.has(head.id) || ambiguous.has(head.id)) {
			ambiguous.add(head.id);
			byId.delete(head.id);
			continue;
		}
		byId.set(head.id, head);
	}
	return {
		versions,
		heads,
		branches,
		strip,
		selected,
		byId,
		ambiguous,
		closedBlank,
		retired,
		actions
	};
}
export type Catalog = Awaited<ReturnType<typeof catalog>>;

export async function workspace(tx: Read, v: Catalog) {
	const layout: Layout | undefined = await tx.objectStore('workspace').get('current');
	if (!layout) return;
	const tabOrder = v.strip.map((o) => v.heads.get(o.life)!.id);
	const clipboard = await tx.objectStore('workspace').get('clipboard');
	if (clipboard) layout.sharedState.selectionClipboard = clipboard.value;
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
		const images = await tx
			.objectStore('workspace')
			.getAll(IDBKeyRange.bound(['image', life], ['image', life, []]));
		if (images.length) {
			const ids: string[] = (await tx.objectStore('workspace').get(['gallery', life]))?.ids ?? [];
			const rank = new Map(ids.map((key, i) => [key, i]));
			const position = (key: string) => rank.get(key) ?? ids.length;
			result.references![id] = images
				.map((image) => image.value)
				.sort((a, b) => position(a.id) - position(b.id));
		} else if (view?.references) result.references![id] = view.references;
		if (view?.displayStates) result.displayStates![id] = view.displayStates;
	}
	return result;
}

export interface Media {
	galleries: Map<string, string[]>;
	clipboard?: SelectionClipboardRecord | null;
}

export function mediaOf(w: WorkspaceRecord, lives: string[]): Media {
	const clip = w.sharedState.selectionClipboard;
	return {
		galleries: new Map(
			lives.map((life, i) => [life, w.references?.[w.tabOrder[i]]?.map((r) => r.id) ?? []])
		),
		clipboard: clip && { ...clip, pixels: clip.pixels.slice() }
	};
}

function sameClipboard(a: Media['clipboard'], b: Media['clipboard']) {
	if (!a || !b) return !a && !b;
	return (
		a.width === b.width &&
		a.height === b.height &&
		a.pixels.length === b.pixels.length &&
		a.pixels.every((byte, i) => byte === b.pixels[i])
	);
}

export function writeLayout(
	tx: Tx,
	w: WorkspaceRecord,
	lives: string[],
	selections: Map<string, unknown>,
	prior: Media[]
) {
	const { viewports, references, displayStates, sharedState, ...layout } = w;
	const { selectionClipboard, ...settings } = sharedState;
	const media = mediaOf(w, lives);
	const store = tx.objectStore('workspace');
	if (prior.some((p) => !sameClipboard(p.clipboard, selectionClipboard)))
		enqueue(store.put({ id: 'clipboard', value: selectionClipboard ?? null }));
	enqueue(store.put({ ...layout, sharedState: settings, id: 'current', lives, format }));
	lives.forEach((life, i) => {
		const id = w.tabOrder[i];
		const ids = media.galleries.get(life)!;
		const previous = prior.map((p) => p.galleries.get(life) ?? []);
		if (previous.some((old) => old.length !== ids.length || old.some((key, j) => key !== ids[j]))) {
			enqueue(store.put({ id: ['gallery', life], ids }));
			for (const image of references?.[id] ?? [])
				if (previous.some((old) => !old.includes(image.id)))
					enqueue(store.put({ id: ['image', life, image.id], value: image }));
			for (const key of new Set(previous.flat()))
				if (!ids.includes(key)) enqueue(store.delete(['image', life, key]));
		}
		enqueue(
			store.put({
				id: [life],
				selection: selections.get(life),
				viewport: viewports[id],
				displayStates: displayStates?.[id]
			})
		);
	});
	return media;
}

// A tab may remain suspended for hours. Timeouts would let another writer
// collect its base. Browser-owned locks disappear on document destruction.
const untrackedWriter = 'untracked/';

export function writerId() {
	return typeof globalThis.navigator?.locks?.request === 'function' ? uuid() : untrackedWriter + uuid();
}

export async function holdWriter(writer: string) {
	if (writer.startsWith(untrackedWriter)) return () => {};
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
export async function expiredPins(db: IDBPDatabase, currentWriter: string) {
	const keys = (await db.getAllKeys('pins')) as [string, string][];
	if (!keys.length || !globalThis.navigator?.locks?.query) return [];
	const locks = await navigator.locks.query().catch(() => undefined);
	if (!locks?.held) return [];
	const held = new Set(locks.held.map((l) => l.name));
	if (!held.has('dotorixel-studio/' + currentWriter)) return [];
	return keys.filter(([, writer]) =>
		!writer.startsWith(untrackedWriter) && !held.has('dotorixel-studio/' + writer)
	);
}

// Fold only committed receipts. A crash before or during collection leaves
// the same logical heads. Keep pending writer bases even after a peer delete.
export async function compact(
	tx: Tx,
	expired: [string, string][],
	writer: string,
	acknowledged: Version[],
	checkRetained: (tx: Tx, version: Version, blank: boolean) => Promise<void>
) {
	enqueue(tx.done);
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
		const removing = new Set<string>();
		const copied = new Set<string>();
		for (const decision of await tx.objectStore('decisions').getAll())
			if (decision.destination && decision.verified) {
				const destination = v.heads.get(decision.destination);
				if (destination) await checkRetained(tx, destination, false);
				else if (!v.retired.has(decision.destination)) continue;
				copied.add(decision.token);
			} else if (decision.destination) retained.add(decision.token);
		for (const [index, row] of v.versions.entries()) {
			if (!retained.has(row.token)) {
				if (copied.has(row.token)) {
					v.branches.delete(row.token);
					if (v.heads.get(row.life)?.token === row.token) v.heads.delete(row.life);
				}
				if (
					v.closedBlank.has(row.token) &&
					v.heads.get(row.life)?.token === row.token &&
					!v.strip.some((o) => o.life === row.life) &&
					!(await tx.objectStore('keep').getKey(row.life))
				) {
					await checkRetained(tx, row, true);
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
			if (role) {
				enqueue(tx.objectStore('versions').put({ ...row, role, prior: undefined }, keys[index]));
			} else {
				removing.add(row.life);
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
		// A peer can still rely on its cached gallery IDs after a shared close.
		const inUse = new Set([...v.strip, ...pins].map((entry) => entry.life));
		for (const key of await tx.objectStore('workspace').getAllKeys()) {
			if (Array.isArray(key) && !inUse.has(String(key.length === 1 ? key[0] : key[1])))
				enqueue(tx.objectStore('workspace').delete(key));
		}
		for (const life of v.retired) {
			if (
				!pins.some((p) => p.life === life) &&
				!(await tx.objectStore('versions').index('life').getKey(life))
			)
				enqueue(tx.objectStore('retired').delete(life));
		}
		for (const life of removing) {
			const versions: Version[] = await tx.objectStore('versions').index('life').getAll(life);
			const cels = new Set<string>(),
				sources = new Set<string>();
			for (const version of versions) {
				await checkRetained(tx, version, false);
				const doc: Manifest = await tx.objectStore('documents').get(version.token);
				if (doc.schemaVersion !== 1) throw Error('Cannot collect unknown schemaVersion');
				for (const layer of doc.layers)
					if (layer.kind === 'pixel')
						for (const cel of layer.cels) {
							cels.add(cel.key);
							for (const part of cel.parts ?? []) cels.add(part);
						}
				if (doc.key) sources.add(doc.key);
				if (doc.conditional) sources.add(doc.conditional.key);
			}
			const range = IDBKeyRange.bound([life], [life, []]);
			for (const name of ['cels', 'originals', 'imports'] as const) {
				const store = tx.objectStore(name);
				const live = name === 'cels' ? cels : sources;
				for (const key of await store.getAllKeys(range)) {
					if (Array.isArray(key) && !live.has(String(key[1]))) {
						enqueue(store.delete(key));
						if (name === 'imports')
							enqueue(tx.objectStore('workspace').delete('import/' + life + '/' + key[1]));
					}
				}
			}
		}
		await tx.done;
	} catch (error) {
		abort(tx);
		throw error;
	}
}
