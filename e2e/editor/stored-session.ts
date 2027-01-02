import type { Page } from '@playwright/test';
import { readDatabase } from './read-database';

export async function readStoredSession(page: Page) {
	const stored = await page.evaluate(readDatabase);
	if (!stored) return null;
	const { workspace, docs } = stored;
	const id = workspace.tabOrder[workspace.activeTabIndex];
	const doc = docs.find(record => record.id === id);
	if (!doc) return null;

	const layer = doc.layers.find((candidate) => candidate.id === doc.activeLayerId);
	const frames = doc.frames.map((frame) => {
		const cel = layer?.kind === 'pixel' && layer.cels.find((c) => c.frameId === frame.id);
		const allPaintedPixels = [];
		if (cel) {
			const { pixels } = cel;
			for (let i = 0; i < pixels.length; i += 4) {
				if (pixels[i + 3] > 0) {
					allPaintedPixels.push({ r: pixels[i], g: pixels[i + 1], b: pixels[i + 2], a: pixels[i + 3] });
				}
			}
		}
		return {
			isActive: frame.id === doc.activeFrameId,
			durationMs: frame.durationMs,
			paintedPixels: cel ? allPaintedPixels : null
		};
	});

	const windows = workspace.displayStates?.[id]
		?.filter((state) => state.visible)
		.map((state) => ({
			filename: workspace.references?.[id]?.find((ref) => ref.id === state.refId)?.filename,
			x: Math.round(state.x),
			y: Math.round(state.y)
		}));
	return {
		frames,
		windows,
		showOnionSkin: workspace.viewports[id]?.showOnionSkin,
		pixelPerfect: workspace.sharedState.pixelPerfect
	};
}
