import type { Page } from '@playwright/test';
import type {
	DocumentRecord,
	WorkspaceRecord,
	ReferenceLayerRecord
} from '../../src/lib/session/session-storage-types';

type Choice = { key: string; sourceLife: string; layer: ReferenceLayerRecord; automatic: boolean };
type Row = DocumentRecord & {
	token: string;
	base?: string;
	life: string;
	key?: string;
	sourceLife?: string;
	conditional?: Choice;
	imported?: boolean;
};
type Layout = WorkspaceRecord & { writer: string; token: string; lives: string[] };
type Original = { key: string; life: string; layerId: string; size: number; sourceBlob: Blob };
type Keep = { life: string; createdAt: Date; name?: string };

/**
 * Single-writer scenarios only. Read one native snapshot without the product reader.
 * Reject an unexpected branch, dangling identity or inconsistent layout.
 */
export async function readDatabase() {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('dotorixel-studio');
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	const tx = db.transaction([
		'workspace',
		'imports',
		'versions',
		'cels',
		'documents',
		'retired',
		'keep',
		'originals',
		'actions'
	]);
	const layouts = tx.objectStore('workspace').getAll();
	const imports = tx.objectStore('imports').getAll();
	const versions = tx.objectStore('versions').getAll();
	const cells = tx.objectStore('cels').getAll();
	const documents = tx.objectStore('documents').getAll();
	const retired = tx.objectStore('retired').getAllKeys();
	const kept = tx.objectStore('keep').getAll();
	const originals = tx.objectStore('originals').getAll();
	const actions = tx.objectStore('actions').getAll();
	db.close();
	await new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
	});
	const pointer: Layout | undefined = layouts.result.find((row) => row.id === 'current');
	if (!pointer) return null;
	const workspace: Layout = { ...pointer, viewports: {}, references: {}, displayStates: {} };
	for (const [index, life] of workspace.lives.entries()) {
		const view = layouts.result.find((item) => item.id[0] === life);
		if (!view) continue;
		const id = workspace.tabOrder[index];
		workspace.viewports[id] = view.viewport;
		const images = layouts.result.filter((item) => item.id[0] === 'image' && item.id[1] === life);
		if (images.length)
			workspace.references![id] = images
				.sort((a, b) => a.order - b.order)
				.map((item) => item.value);
		else if (view.references) workspace.references![id] = view.references;
		if (view.displayStates) workspace.displayStates![id] = view.displayStates;
	}
	const clipboard = layouts.result.find((item) => item.id === 'clipboard');
	if (clipboard) workspace.sharedState.selectionClipboard = clipboard.value;
	const openings = new Map<string, string>();
	let selected: string | undefined;
	for (const action of actions.result) {
		if (action.open) openings.set(action.open.opening, action.open.life);
		if (action.close) openings.delete(action.close);
		if (action.select) selected = action.select;
	}
	const heads = new Map<string, Row>();
	const rows: Row[] = versions.result
		.filter((v) => v.role !== 'pinned')
		.map((v) => {
			const doc = documents.result.find((d) => d.token === v.token);
			if (!doc || doc.life !== v.life || doc.id !== v.id) throw Error('Wrong version');
			if (v.conditionalKey !== undefined && v.conditionalKey !== doc.conditional?.key)
				throw Error('Wrong import key');
			for (const layer of doc.layers)
				if (layer.kind === 'pixel')
					for (const cel of layer.cels) {
						const parts = [cel.key, ...(cel.parts ?? [])];
						const pixels = new Uint8Array(doc.width * doc.height * 4);
						let offset = 0;
						for (const key of parts) {
							const cell = cells.result.find((item) => item.life === v.life && item.key === key);
							if (!cell || cell.layerId !== layer.id || cell.frameId !== cel.frameId)
								throw Error('Wrong Cel');
							pixels.set(cell.pixels, offset);
							offset += cell.pixels.length;
						}
						if (offset !== pixels.length) throw Error('Short Cel');
						if (cel.checksum !== undefined) {
							let hash = 2166136261;
							for (const byte of pixels) hash = Math.imul(hash ^ byte, 16777619);
							if ((hash >>> 0) !== cel.checksum) throw Error('Damaged Cel');
						}
						cel.pixels = pixels;
						delete cel.parts;
						delete cel.checksum;
						delete cel.key;
					}
			const selection = layouts.result.find((item) => item.id[0] === v.life)?.selection;
			if (selection?.token === v.token) Object.assign(doc, selection);
			return { ...doc, base: v.role === 'head' ? undefined : v.base };
		});
	for (const row of rows) {
		if (heads.get(row.life)?.token !== row.base) throw Error('Unexpected fork');
		heads.set(row.life, row);
	}
	for (const life of retired.result) heads.delete(String(life));
	// A failed close can leave two opening IDs for one life. Restore uses the last.
	const all = [...openings];
	const live = all.filter(([, life]) => heads.has(life));
	const strip = live.filter(([, life], i) => !live.slice(i + 1).some(([, other]) => other === life));
	const order = strip.map(([, life]) => life);
	const selectedIndex = strip.findIndex(([id]) => id === selected);
	const position = all.findIndex(([id]) => id === selected);
	const preceding = all.slice(0, Math.max(position, 0)).filter(([, life]) => heads.has(life));
	workspace.activeTabIndex = selectedIndex >= 0
		? selectedIndex
		: Math.max(0, Math.min(preceding.length, strip.length - 1));
	const openLives = workspace.lives.filter((life) => heads.has(life));
	if (JSON.stringify(order) !== JSON.stringify(openLives)) throw Error('Tab order mismatch');
	for (const [index, life] of workspace.lives.entries()) {
		if (heads.has(life) && heads.get(life)?.id !== workspace.tabOrder[index])
			throw Error('Wrong tab identity');
	}
	const docs = await Promise.all(
		[...heads.values()].map(async (row) => {
			const { conditional, key, sourceLife, life, token, base, ...doc } = row;
			const keep: Keep | undefined = kept.result.find((item) => item.life === life);
			if (keep) {
				doc.saved = true;
				doc.createdAt = keep.createdAt;
				doc.name = keep.name ?? doc.name;
			}
			const previous = doc.layers.find((layer) => layer.kind === 'reference');
			const importKey = conditional?.key ?? (doc.imported ? key : undefined);
			if (
				conditional &&
				(conditional.sourceLife !== life ||
					!conditional.key ||
					conditional.layer.kind !== 'reference' ||
					typeof conditional.automatic !== 'boolean')
			)
				throw Error('Invalid import choice');
			const receipt = imports.result.find((entry) => entry.life === life && entry.key === importKey);
			if (importKey) {
				const proof = layouts.result.find((entry) => entry.id === 'import/' + life + '/' + importKey);
				const original = originals.result.find((entry) => entry.life === life && entry.key === importKey);
				const layerId = conditional?.layer.id ?? previous?.id;
				if (!receipt && (proof || original || !conditional)) throw Error('Lost import receipt');
				if (receipt && (!original || receipt.layerId !== layerId || (proof && proof.layerId !== layerId)))
					throw Error('Mismatched import evidence');
			}
			const choice = receipt ? conditional : undefined;
			if (choice) {
				if (!previous) doc.nextLayerNumber++;
				const names = { ...doc.automaticLayerNames };
				if (previous) delete names[previous.id];
				if (choice.automatic) names[choice.layer.id] = { kind: 'reference' };
				doc.automaticLayerNames = names;
				doc.activeLayerId = choice.layer.id;
				doc.layers = [choice.layer, ...doc.layers.filter((layer) => layer.kind === 'pixel')];
			}
			const ref = choice?.layer ?? previous;
			const source: Original | undefined = originals.result.find(
				(item) => item.life === life && item.key === (choice?.key ?? key)
			);
			if (
				ref &&
				(!source ||
					source.life !== (choice?.sourceLife ?? life) ||
					source.layerId !== ref.id ||
					source.size !== source.sourceBlob.size)
			)
				throw Error('Missing original');
			const bytes = source && [...new Uint8Array(await source.sourceBlob.arrayBuffer())];
			return { ...doc, bytes };
		})
	);
	return { workspace, docs };
}

export async function readSavedUpdatedAt(page: Page) {
	const { docs } = (await page.evaluate(readDatabase))!;
	return Object.fromEntries(
		docs.filter((doc) => doc.saved).map((doc) => [doc.name, doc.updatedAt.getTime()])
	);
}
