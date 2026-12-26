import type { ExportSources } from '$lib/canvas/export';
import { canvasFactory, documentFromLayerSource } from '$lib/canvas/wasm-backend';
import type { SessionStorage } from './session-storage';

export interface RecoveryDrawing {
	readonly name: string;
	readonly pixels: Uint8Array;
	readonly sources: ExportSources;
}

/** Recovery never constructs an editable workspace or attaches auto-save. */
export class SessionRecoveryError extends Error {
	constructor(cause: unknown, readonly drawings: readonly RecoveryDrawing[]) {
		super('Could not restore the entire workspace', { cause });
	}
}

export async function recoverDrawings(storage: SessionStorage): Promise<RecoveryDrawing[]> {
	const workspace = await storage.getWorkspace();
	const drawings: RecoveryDrawing[] = [];
	for (const id of workspace?.tabOrder ?? []) {
		try {
			const record = await storage.readForRecovery(id);
			if (!record) continue;

			// Pixel outputs never include the reference. Even a broken reference
			// or a reference-active tab can therefore yield a complete export.
			const layers = record.layers.filter(layer => layer.kind === 'pixel');
			if (!layers.length) continue;
			const document = documentFromLayerSource({
				...record,
				layers,
				activeLayerId: layers[0].id
			});
			const pixels = document.composite_for_export();
			drawings.push({
				name: record.name,
				pixels,
				sources: {
					still: () => canvasFactory.fromPixels(document.width, document.height, pixels),
					document: () => document
				}
			});
		} catch (error) {
			console.warn('Could not recover drawing', id, error);
		}
	}
	return drawings;
}
