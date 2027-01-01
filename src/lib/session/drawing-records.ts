import { isFrameDuration } from './session-storage-types';
import { checkImageBounds, sourceChecksum } from '$lib/reference-images/image-bounds';
import { readCel, writeCel } from './cel-storage';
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
	const hash = sourceChecksum(sourceBlob);
	return hash === undefined ? descriptor : { ...descriptor, sourceChecksum: hash };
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
			other.kind === 'pixel' &&
			layer.cels.every((c, j) => samePixels(c.pixels, other.cels[j].pixels))
		);
	});
}
// A draft replaces the reference, its automatic name and possibly the layer
// counter. Compare the rest of the submitted drawing with the live exit.
export function matchesImportDraft(draft: DocumentContentRecord, live: DocumentContentRecord) {
	const previous = live.layers.find((layer) => layer.kind === 'reference');
	const next = draft.layers.find((layer) => layer.kind === 'reference');
	if (!next) return false;
	const names = { ...live.automaticLayerNames };
	if (previous) delete names[previous.id];
	const automatic = draft.automaticLayerNames?.[next.id];
	if (automatic) names[next.id] = automatic;
	return sameDrawing(draft, {
		...live,
		layers: [next, ...live.layers.filter((layer) => layer.kind === 'pixel')],
		automaticLayerNames: draft.automaticLayerNames || Object.keys(names).length ? names : undefined,
		nextLayerNumber: previous ? live.nextLayerNumber : draft.nextLayerNumber
	});
}

export { isInitialDrawing as isBlank } from '$lib/canvas/blank-detection';

export function capture(
	tx: Tx,
	d: DocumentContentRecord,
	life: string,
	now: Date,
	previous?: Baseline,
	pending?: PendingReference
): Baseline {
	if (d.width > 256 || d.height > 256) throw Error('Invalid drawing size');
	const ref = d.layers.find((l) => l.kind === 'reference');
	if (ref && (!ref.sourceBlob || ref.sourceBlob.size > 10 * 1024 * 1024))
		throw Error('Invalid reference source');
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
			const keys = new Map(stored?.kind === 'pixel' ? stored.cels.map((c) => [c.frameId, c]) : []);
			return {
				...layer,
				cels: layer.cels.map(({ frameId, pixels }) => {
					const prior = data.get(frameId),
						key = keys.get(frameId);
					if (!(pixels instanceof Uint8Array) || pixels.length !== d.width * d.height * 4)
						throw Error('Invalid Cel size');
					if (prior && key && samePixels(pixels, prior)) return key;
					return writeCel(tx, life, layer.id, frameId, pixels);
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
			manifest.imported = previous.manifest.imported;
		} else {
			const key = importing ? pending!.importId : uuid();
			manifest.key = key;
			enqueue(
				tx
					.objectStore('originals')
					.add({
						life,
						key,
						layerId: ref.id,
						sourceBlob: ref.sourceBlob,
						size: ref.sourceBlob.size
					})
			);
		}
	}
	if (importing) {
		manifest.imported = true;
		enqueue(tx.objectStore('imports').add({ life, key: manifest.key, layerId: ref!.id }));
		// A separate witness distinguishes a real abort from a missing receipt
		// even if the original row has also been lost.
		enqueue(
			tx.objectStore('workspace').add({ id: proofId(life, manifest.key!), layerId: ref!.id })
		);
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
	validate(manifest, manifest);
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
		!row.id ||
		typeof row.id !== 'string' ||
		typeof row.name !== 'string' ||
		!Number.isInteger(row.width) ||
		!Number.isInteger(row.height) ||
		row.width < 1 ||
		row.height < 1 ||
		row.width > 256 ||
		row.height > 256 ||
		row.frames.some((f) => !isFrameDuration(f.durationMs) || !f.id || typeof f.id !== 'string') ||
		!Number.isInteger(row.nextLayerNumber) ||
		row.nextLayerNumber < 1 ||
		row.nextLayerNumber >= 0xffffffff ||
		!frames.size ||
		frames.size !== row.frames.length ||
		!frames.has(row.activeFrameId) ||
		!row.layers.length ||
		!row.layers.some((l) => l.id === row.activeLayerId) ||
		new Set(row.layers.map((l) => l.id)).size !== row.layers.length
	)
		throw Error('Invalid drawing structure');
	for (const [i, layer] of row.layers.entries()) {
		if (
			!layer.id ||
			typeof layer.id !== 'string' ||
			typeof layer.name !== 'string' ||
			typeof layer.visible !== 'boolean' ||
			!Number.isFinite(layer.opacity) ||
			layer.opacity < 0 ||
			layer.opacity > 1
		)
			throw Error('Invalid layer opacity');
		if (layer.kind === 'reference') {
			checkImageBounds(layer.naturalWidth, layer.naturalHeight);
			const { x, y, scale, rotation = 0 } = layer.placement;
			if (
				i !== 0 ||
				!row.key ||
				![x, y, scale].every((n) => Number.isFinite(Math.fround(n))) ||
				Math.fround(scale) <= 0 ||
				![0, 1, 2, 3].includes(rotation)
			)
				throw Error('Invalid reference');
		} else if (
			layer.kind !== 'pixel' ||
			layer.cels.length !== frames.size ||
			new Set(layer.cels.map((c) => c.frameId)).size !== frames.size ||
			layer.cels.some((c) => !frames.has(c.frameId))
		)
			throw Error('Invalid cel grid');
	}
}

export function proofId(life: string, key: string) {
	return 'import/' + life + '/' + key;
}

export async function readDrawing(
	tx: Read,
	version: Version,
	mode: 'full' | 'pixels' | 'thumbnail' = 'full'
): Promise<Baseline & { content: DocumentRecord }> {
	const row: Manifest = await tx.objectStore('documents').get(version.token);
	validate(row, version);
	const { conditional, life, token, key, layers, imported, ...doc } = row;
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
	if (
		mode === 'full' &&
		version.conditionalKey !== undefined &&
		version.conditionalKey !== conditional?.key
	)
		throw Error('Changed conditional reference binding');
	const previous = layers.find((l) => l.kind === 'reference');
	const choiceKey = conditional?.key ?? (imported ? key : undefined);
	const receipt = choiceKey && (await tx.objectStore('imports').get([life, choiceKey]));
	if (
		mode === 'full' &&
		conditional &&
		(!choiceKey ||
			conditional.layer.kind !== 'reference' ||
			typeof conditional.automatic !== 'boolean' ||
			conditional.sourceLife !== life)
	)
		throw Error('Invalid reference choice');
	if (mode === 'full' && choiceKey) {
		const proof = await tx.objectStore('workspace').get(proofId(life, choiceKey));
		const source = await tx.objectStore('originals').getKey([life, choiceKey]);
		const id = conditional?.layer.id ?? previous?.id;
		if (
			(!receipt && (proof || source || !conditional)) ||
			(receipt && (!source || receipt.layerId !== id || (proof && proof.layerId !== id)))
		)
			throw Error('Missing or mismatched required original or import receipt');
	}
	const replacement = receipt ? conditional : undefined;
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
		if (
			ref?.id === activeLayerId ||
			layers.some((l) => l.kind === 'pixel' && l.id === activeLayerId)
		)
			doc.activeLayerId = activeLayerId;
		if (doc.frames.some((f) => f.id === activeFrameId)) doc.activeFrameId = activeFrameId;
		doc.timelinePanelCollapsed = timelinePanelCollapsed;
	}
	const resolved: Manifest = {
		...row,
		...doc,
		conditional: undefined,
		key: replacement?.key ?? key,
		imported: !!replacement || imported,
		layers: [...(ref ? [ref] : []), ...layers.filter((l) => l.kind === 'pixel')]
	};
	if (mode === 'full') validate(resolved, version);
	const pixels = await Promise.all(
		layers
			.filter((l) => l.kind === 'pixel')
			.map(async (layer) => ({
				...layer,
				cels: await Promise.all(
					layer.cels
						.filter((c) => mode !== 'thumbnail' || c.frameId === doc.activeFrameId)
						.map((c) => readCel(tx, life, layer.id, c, doc.width * doc.height * 4))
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
			original.size > 10 * 1024 * 1024
		)
			throw Error('Missing or mismatched required original');
		content.layers.unshift({ ...ref, sourceBlob: original.sourceBlob });
	}
	return { manifest: resolved, content };
}
