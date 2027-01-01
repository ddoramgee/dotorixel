import type {
	DocumentContentRecord,
	DocumentRecord,
	ReferenceLayerRecord
} from './session-storage-types';
import {
	enqueue,
	uuid,
	type Choice,
	type Descriptor,
	type Manifest,
	type Read,
	type Tx,
	type Version
} from './version-store';

export interface PendingReference {
	documentId: string;
	previousId?: string;
	layerId: string;
	importId: string;
	eligible: () => boolean;
	choice?: Choice;
}
export interface Baseline {
	manifest: Manifest;
	content: DocumentContentRecord;
}

function strip({ sourceBlob, ...descriptor }: ReferenceLayerRecord) {
	return descriptor;
}
function place(layer: Descriptor, { width, height }: DocumentContentRecord) {
	const { naturalWidth: w, naturalHeight: h } = layer;
	const scale = Math.fround(Math.min(width / w, height / h, 1));
	return {
		...layer,
		placement: {
			x: (width - Math.fround(w * scale)) / 2,
			y: (height - Math.fround(h * scale)) / 2,
			scale,
			rotation: 0
		}
	};
}

function samePixels(a: Uint8Array, b: Uint8Array) {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}
function metadata(d: DocumentContentRecord) {
	const {
		saved,
		createdAt,
		updatedAt,
		layers,
		activeLayerId,
		activeFrameId,
		timelinePanelCollapsed,
		...fields
	} = d as DocumentRecord;
	return JSON.stringify(
		{
			...fields,
			layers: layers.map((layer) => {
				if (layer.kind === 'reference') return strip(layer);
				const { cels, ...info } = layer;
				return { ...info, frames: cels.map((c) => c.frameId) };
			})
		},
		(_, value) => {
			if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
			return Object.fromEntries(
				Object.keys(value)
					.sort()
					.map((k) => [k, value[k]])
			);
		}
	);
}

export function sameDrawing(a: DocumentContentRecord, b: DocumentContentRecord) {
	if (metadata(a) !== metadata(b)) return false;
	return a.layers.every((layer, i) => {
		const other = b.layers[i];
		if (layer.kind === 'reference')
			return other.kind === 'reference' && other.sourceBlob === layer.sourceBlob;
		return (
			other.kind === 'pixel' && layer.cels.every((c, j) => samePixels(c.pixels, other.cels[j].pixels))
		);
	});
}
export function isBlank(d: DocumentContentRecord) {
	const layer = d.layers[0];
	return (
		d.untitledNumber !== undefined &&
		d.frames.length === 1 &&
		d.layers.length === 1 &&
		layer.kind === 'pixel' &&
		layer.cels.length === 1 &&
		layer.visible &&
		layer.opacity === 1 &&
		d.automaticLayerNames?.[layer.id]?.kind === 'pixel' &&
		layer.cels[0].pixels.every((b) => b === 0)
	);
}

export function capture(
	tx: Tx,
	d: DocumentContentRecord,
	life: string,
	now: Date,
	previous?: Baseline,
	pending?: PendingReference
): Baseline {
	const ref = d.layers.find((l) => l.kind === 'reference');
	const old = previous?.content.layers.find((l) => l.kind === 'reference');
	const manifest: Manifest = {
		...d,
		life,
		token: uuid(),
		createdAt: previous?.manifest.createdAt ?? now,
		updatedAt: now,
		saved: false,
		layers: d.layers.map((layer) => {
			if (layer.kind === 'reference') return strip(layer);
			const before = previous?.content.layers.find((l) => l.id === layer.id);
			const stored = previous?.manifest.layers.find((l) => l.id === layer.id);
			const data = new Map(
				before?.kind === 'pixel' ? before.cels.map((c) => [c.frameId, c.pixels]) : []
			);
			const keys = new Map(stored?.kind === 'pixel' ? stored.cels.map((c) => [c.frameId, c.key]) : []);
			return {
				...layer,
				cels: layer.cels.map(({ frameId, pixels }) => {
					const prior = data.get(frameId),
						key = keys.get(frameId);
					if (prior && key && samePixels(pixels, prior)) return { frameId, key };
					const next = uuid();
					enqueue(tx.objectStore('cels').add({ life, key: next, layerId: layer.id, frameId, pixels }));
					return { frameId, key: next };
				})
			};
		})
	};
	const importing = pending && ref && ref.id === pending.layerId && !pending.choice;
	if (ref) {
		if (
			!importing &&
			old?.id === ref.id &&
			old.sourceBlob === ref.sourceBlob &&
			previous?.manifest.key
		) {
			manifest.key = previous.manifest.key;
		} else {
			const key = importing ? pending!.importId : uuid();
			manifest.key = key;
			enqueue(
				tx
					.objectStore('originals')
					.add({ life, key, layerId: ref.id, sourceBlob: ref.sourceBlob, size: ref.sourceBlob.size })
			);
		}
	}
	if (importing) {
		enqueue(tx.objectStore('imports').add({ life, key: manifest.key, layerId: ref!.id }));
		pending!.choice = {
			key: manifest.key!,
			sourceLife: life,
			layer: strip(ref!),
			automatic: !!d.automaticLayerNames?.[ref!.id]
		};
	} else if (
		pending?.choice &&
		pending.eligible() &&
		pending.previousId === ref?.id &&
		pending.choice.sourceLife === life
	) {
		manifest.conditional = { ...pending.choice, layer: place(pending.choice.layer, d) };
	}
	enqueue(tx.objectStore('documents').add(manifest));
	// Public callers can reuse buffers as soon as submission returns.
	return { manifest, content: detach(d) };
}

export function detach(d: DocumentContentRecord): DocumentContentRecord {
	return {
		...d,
		frames: d.frames.map((f) => ({ ...f })),
		automaticLayerNames: d.automaticLayerNames && structuredClone(d.automaticLayerNames),
		marquee: d.marquee && { ...d.marquee },
		layers: d.layers.map((l) =>
			l.kind === 'pixel'
				? { ...l, cels: l.cels.map((c) => ({ ...c, pixels: c.pixels.slice() })) }
				: { ...l, placement: { ...l.placement } }
		)
	};
}

function validate(row: Manifest, version: Version) {
	if (!row || row.life !== version.life || row.id !== version.id || row.token !== version.token)
		throw Error('Missing drawing manifest');
	if (row.schemaVersion !== 1) throw Error('Unsupported schemaVersion');
	const frames = new Set(row.frames.map((f) => f.id));
	if (
		!Number.isInteger(row.width) ||
		!Number.isInteger(row.height) ||
		row.width < 1 ||
		row.height < 1 ||
		row.width > 256 ||
		row.height > 256 ||
		row.frames.some(
			(f) => !Number.isInteger(f.durationMs) || f.durationMs < 1 || f.durationMs > 0xffffffff
		) ||
		!frames.size ||
		frames.size !== row.frames.length ||
		!frames.has(row.activeFrameId) ||
		!row.layers.some((l) => l.kind === 'pixel') ||
		!row.layers.some((l) => l.id === row.activeLayerId) ||
		new Set(row.layers.map((l) => l.id)).size !== row.layers.length
	)
		throw Error('Invalid drawing structure');
	for (const [i, layer] of row.layers.entries()) {
		if (!Number.isFinite(layer.opacity) || layer.opacity < 0 || layer.opacity > 1)
			throw Error('Invalid layer opacity');
		if (layer.kind === 'reference') {
			if (i !== 0 || !row.key) throw Error('Invalid reference');
		} else if (
			layer.kind !== 'pixel' ||
			layer.cels.length !== frames.size ||
			new Set(layer.cels.map((c) => c.frameId)).size !== frames.size ||
			layer.cels.some((c) => !frames.has(c.frameId))
		)
			throw Error('Invalid cel grid');
	}
}

export async function readDrawing(
	tx: Read,
	version: Version,
	mode: 'full' | 'pixels' | 'thumbnail' = 'full'
): Promise<Baseline & { content: DocumentRecord }> {
	const row: Manifest = await tx.objectStore('documents').get(version.token);
	validate(row, version);
	const { conditional, life, token, key, layers, ...doc } = row;
	const keep = await tx.objectStore('keep').get(life);
	if (keep) {
		doc.saved = true;
		doc.createdAt = keep.createdAt;
		if (keep.name !== undefined) {
			doc.name = keep.name;
			doc.untitledNumber = undefined;
		}
	}
	// A candidate's unique original and manifest commit together. A late exit
	// can select it without waiting for the departing page to run a callback.
	const receipt = conditional && (await tx.objectStore('imports').get([life, conditional.key]));
	if (receipt && receipt.layerId !== conditional!.layer.id) throw Error('Mismatched import receipt');
	const replacement = receipt ? conditional : undefined;
	const previous = layers.find((l) => l.kind === 'reference');
	const ref = replacement?.layer ?? previous;
	if (replacement) {
		const names = { ...doc.automaticLayerNames };
		if (previous) delete names[previous.id];
		else doc.nextLayerNumber++;
		if (replacement.automatic) names[replacement.layer.id] = { kind: 'reference' };
		doc.automaticLayerNames = names;
		doc.activeLayerId = replacement.layer.id;
	}
	const view = await tx.objectStore('workspace').get([life]);
	if (view?.selection?.token === token) {
		const { activeLayerId, activeFrameId, timelinePanelCollapsed } = view.selection;
		if (layers.some((l) => l.id === activeLayerId)) doc.activeLayerId = activeLayerId;
		if (doc.frames.some((f) => f.id === activeFrameId)) doc.activeFrameId = activeFrameId;
		doc.timelinePanelCollapsed = timelinePanelCollapsed;
	}
	const pixels = await Promise.all(
		layers
			.filter((l) => l.kind === 'pixel')
			.map(async (layer) => ({
				...layer,
				cels: await Promise.all(
					layer.cels
						.filter((c) => mode !== 'thumbnail' || c.frameId === doc.activeFrameId)
						.map(async (c) => {
							const cell = await tx.objectStore('cels').get([life, c.key]);
							if (
								!cell ||
								cell.layerId !== layer.id ||
								cell.frameId !== c.frameId ||
								!(cell.pixels instanceof Uint8Array) ||
								cell.pixels.length !== doc.width * doc.height * 4
							)
								throw Error('Missing or mismatched Cel');
							return { frameId: c.frameId, pixels: cell.pixels as Uint8Array };
						})
				)
			}))
	);
	const content: DocumentRecord = { ...doc, layers: pixels };
	if (mode === 'full' && ref) {
		const original = await tx.objectStore('originals').get([life, replacement?.key ?? key!]);
		if (
			!original ||
			ref.id !== original.layerId ||
			!original.sourceBlob ||
			original.size !== original.sourceBlob.size ||
			!Number.isSafeInteger(ref.naturalWidth) ||
			ref.naturalWidth < 1 ||
			!Number.isSafeInteger(ref.naturalHeight) ||
			ref.naturalHeight < 1 ||
			![ref.placement.x, ref.placement.y, ref.placement.scale].every(Number.isFinite) ||
			ref.placement.scale <= 0 ||
			![0, 1, 2, 3].includes(ref.placement.rotation ?? 0)
		)
			throw Error('Missing or mismatched required original');
		content.layers.unshift({ ...ref, sourceBlob: original.sourceBlob });
	}
	return { manifest: { ...row, conditional: undefined, key: replacement?.key ?? key }, content };
}
