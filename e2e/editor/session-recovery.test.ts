import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { waitForSessionRestored } from './fixtures';
import { readStoredSession } from './stored-session';

// A fresh Playwright context owns this origin. Keep the real connection alive
// when testing an upgrade from an older version in another window.
async function seedDrawings(page: Page, scenario: 'broken-reference' | 'old-window') {
	await page.goto('/robots.txt');
	await page.evaluate(async (scenario) => {
		const hasBrokenReference = scenario === 'broken-reference';
		const version = hasBrokenReference ? 7 : 6;
		const open = indexedDB.open('dotorixel', version);
		open.onupgradeneeded = () => {
			open.result.createObjectStore('workspace', { keyPath: 'id' });
			open.result.createObjectStore('documents', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
		};
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			open.onsuccess = () => resolve(open.result);
			open.onerror = () => reject(open.error);
		});
		const tx = db.transaction(['workspace', 'documents'], 'readwrite');
		const blob = new Blob(['broken image'], { type: 'image/png' });
		const tabOrder = hasBrokenReference ? ['damaged', 'healthy'] : ['healthy'];
		for (const id of tabOrder) {
			const layerId = crypto.randomUUID();
			const frameId = crypto.randomUUID();
			const pixel = {
				id: layerId, kind: 'pixel', name: 'Layer 1', visible: true, opacity: 1,
				cels: [{ frameId, pixels: new Uint8Array(id === 'healthy' ? [255, 138, 101, 255] : [0, 0, 0, 255]) }]
			};
			const reference = {
				id: crypto.randomUUID(), kind: 'reference', name: 'Guide', visible: true, opacity: 1,
				naturalWidth: 1, naturalHeight: 1, sourceBlob: blob, placement: { x: 0, y: 0, scale: 1 }
			};
			tx.objectStore('documents').put({
				id, name: id, schemaVersion: version, width: 1, height: 1, saved: false,
				createdAt: new Date(), updatedAt: new Date(), nextLayerNumber: 2, marquee: null,
				activeLayerId: id === 'damaged' ? reference.id : layerId,
				timelinePanelCollapsed: false, activeFrameId: frameId,
				frames: [hasBrokenReference ? { id: frameId, durationMs: 160 } : { id: frameId }],
				layers: id === 'damaged' ? [reference, pixel] : [pixel]
			});
		}
		tx.objectStore('workspace').put({
			id: 'current', tabOrder, activeTabIndex: 0, viewports: {},
			sharedState: {
				activeTool: 'pencil', recentColors: [],
				foregroundColor: { r: 0, g: 0, b: 0, a: 255 },
				backgroundColor: { r: 255, g: 255, b: 255, a: 255 }
			},
			references: hasBrokenReference ? { damaged: [{ id: 'guide', filename: 'source.png', blob }] } : {},
			displayStates: hasBrokenReference ? { damaged: [{ refId: 'guide', visible: true }] } : {}
		});
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error);
		});
		if (hasBrokenReference) db.close();
		else db.onversionchange = () => { document.title = 'upgrade requested'; };
	}, scenario);
}

async function readRecords() {
	const open = indexedDB.open('dotorixel');
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	});
	try {
		const tx = db.transaction(['workspace', 'documents']);
		const workspace = tx.objectStore('workspace').getAll();
		const documents = tx.objectStore('documents').getAll();
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error);
		});
		const blobs: Promise<number[]>[] = [];
		const records = JSON.stringify([workspace.result, documents.result], (_, value) => {
			if (value instanceof Blob) return { type: value.type, index: blobs.push(value.arrayBuffer().then(bytes => [...new Uint8Array(bytes)])) };
			return value;
		});
		return { records, blobs: await Promise.all(blobs) };
	} finally {
		db.close();
	}
}

test('a broken reference permits read-only export without replacing either draft or its references', async ({ page }) => {
	await page.clock.install();
	await seedDrawings(page, 'broken-reference');
	const before = await page.evaluate(readRecords);
	await page.goto('/editor');
	await expect(page.getByRole('alert')).toContainText('Editing is paused');
	const healthy = page.getByRole('group', { name: 'healthy' });
	await expect(healthy).toBeVisible();
	await expect(page.getByRole('group', { name: 'damaged' })).toBeVisible();
	await expect(page.getByRole('application')).toHaveCount(0);
	const download = page.waitForEvent('download');
	await healthy.getByRole('button', { name: 'Export PNG' }).click();
	const file = await download;
	expect(file.suggestedFilename()).toBe('healthy.png');
	const bytes = await readFile(await file.path());
	expect(await page.evaluate(async (data) => {
		const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
		const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
		ctx.drawImage(bitmap, 0, 0);
		return [...ctx.getImageData(0, 0, 1, 1).data];
	}, [...bytes])).toEqual([255, 138, 101, 255]);
	await page.keyboard.press('g');
	const maxBrowserTimeoutMs = 2 ** 31 - 1;
	await page.clock.fastForward(maxBrowserTimeoutMs);
	expect(await page.evaluate(readRecords)).toEqual(before);
	await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Retry opening' }).click()]);
	await expect(healthy).toBeVisible();
	await expect(page.getByRole('application')).toHaveCount(0);
	expect(await page.evaluate(readRecords)).toEqual(before);
});

test('a blocked upgrade tells the user which window to close and resumes automatically', async ({ context, page }) => {
	const older = await context.newPage();
	await seedDrawings(older, 'old-window');
	await page.goto('/editor');
	await expect(older).toHaveTitle('upgrade requested');
	await expect(page.getByRole('status')).toContainText('Close other DOTORIXEL tabs');
	await expect(page.getByRole('application')).toHaveCount(0);
	await older.close();
	await waitForSessionRestored(page);
	await expect(page.getByRole('tab', { selected: true })).toContainText('healthy');
	await expect(page.getByRole('application')).toBeVisible();
	expect((await page.evaluate(readStoredSession))?.frames).toEqual([
		{ isActive: true, durationMs: 100, paintedPixels: [{ r: 255, g: 138, b: 101, a: 255 }] }
	]);
	await expect(page.getByText('Close other DOTORIXEL tabs', { exact: false })).toHaveCount(0);
});

test('a pending database open shows progress without asking the user to close other tabs', async ({ page }) => {
	await page.addInitScript(() => {
		const open = IDBFactory.prototype.open;
		IDBFactory.prototype.open = function (...args) {
			const request = open.apply(this, args);
			request.addEventListener('success', (event) => {
				event.stopImmediatePropagation();
				window.addEventListener('resume-open', () => request.dispatchEvent(new Event('success')), {
					once: true
				});
				document.documentElement.dataset.openHeld = 'yes';
			}, { once: true });
			return request;
		};
	});
	await page.goto('/editor');
	await page.waitForFunction(() => document.documentElement.dataset.openHeld === 'yes');
	await expect(page.getByRole('status')).toHaveText('Opening your workspace…');
	await expect(page.getByRole('application')).toHaveCount(0);
	await page.evaluate(() => window.dispatchEvent(new Event('resume-open')));
	await waitForSessionRestored(page);
	await expect(page.getByRole('application')).toBeVisible();
});
