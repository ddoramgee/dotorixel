import { documentName } from '$lib/canvas/automatic-names';
import type { ExportSources } from '$lib/canvas/export';
import { canvasFactory, documentFromLayerSource } from '$lib/canvas/wasm-backend';
import type { SessionStorage } from './session-storage';
import type { DocumentRecord } from './session-storage-types';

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

function documentForPixelExport(record: DocumentRecord) {
	const layers = record.layers.filter(layer => layer.kind === 'pixel');
	if (!layers.length) return null;
	return documentFromLayerSource({
		...record,
		layers,
		activeLayerId: layers[0].id
	});
}

export async function recoverDrawings(storage: SessionStorage): Promise<RecoveryDrawing[]> {
	const workspace = await storage.getWorkspace();
	const drawings: RecoveryDrawing[] = [];
	for (const id of workspace?.tabOrder ?? []) {
		try {
			const record = await storage.readForRecovery(id);
			if (!record) continue;

			const document = documentForPixelExport(record);
			if (!document) continue;
			const pixels = document.composite_for_export();
			drawings.push({
				name: documentName(record),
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
