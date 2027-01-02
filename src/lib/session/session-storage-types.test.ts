import { describe, it, expect } from 'vitest';
import { compositeForExportSummary, type DocumentRecord } from './session-storage-types';
describe('compositeForExportSummary', () => {
	it('composites the active frame’s cels for a document', () => {
		const frameA = crypto.randomUUID();
		const frameB = crypto.randomUUID();
		const red = new Uint8Array([255, 0, 0, 255]);
		const blue = new Uint8Array([0, 0, 255, 255]);
		const doc: Pick<DocumentRecord, 'width' | 'height' | 'activeFrameId' | 'layers'> = {
			width: 1,
			height: 1,

			activeFrameId: frameB,
			layers: [
				{
					kind: 'pixel',
					id: 'layer-1',
					name: 'Layer 1',
					cels: [
						{ frameId: frameA, pixels: red },
						{ frameId: frameB, pixels: blue }
					],
					visible: true,
					opacity: 1
				}
			]
		};

		expect(compositeForExportSummary(doc)).toEqual(blue);
	});
});
