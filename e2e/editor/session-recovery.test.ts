import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { waitForSessionRestored } from './fixtures';
import { readDatabase } from './read-database';

// A fresh Playwright context owns this origin. Keep the real connection alive
// when testing an upgrade from an older version in another window.
async function seedDrawings(page: Page, scenario: 'broken-reference' | 'old-window') {
	await page.goto('/robots.txt');
	await page.evaluate(async (scenario) => {
		const hasBrokenReference = scenario === 'broken-reference';
		const version = hasBrokenReference ? 1 : 6;
		const open = indexedDB.open(
			hasBrokenReference ? 'dotorixel-studio' : 'dotorixel',
			hasBrokenReference ? 1 : version
		);
		open.onupgradeneeded = () => {
			open.result.createObjectStore('workspace', { keyPath: 'id' });
			if (!hasBrokenReference) {
				open.result
					.createObjectStore('documents', { keyPath: 'id' })
					.createIndex('updatedAt', 'updatedAt');
				return;
			}
			open.result.createObjectStore('actions', { autoIncrement: true });
			open.result.createObjectStore('versions', { autoIncrement: true }).createIndex('life', 'life');
			open.result.createObjectStore('documents', { keyPath: 'token' });
			open.result.createObjectStore('cels', { keyPath: ['life', 'key'] });
			open.result.createObjectStore('pins', { keyPath: ['life', 'writer'] });
			for (const name of ['keep', 'retired']) open.result.createObjectStore(name, { keyPath: 'life' });
			open.result.createObjectStore('imports', { keyPath: ['life', 'key'] });
			open.result.createObjectStore('originals', { keyPath: ['life', 'key'] });
			open.result.createObjectStore('decisions', { keyPath: 'token' });
		};
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			open.onsuccess = () => resolve(open.result);
			open.onerror = () => reject(open.error);
		});
		const tx = db.transaction([...db.objectStoreNames], 'readwrite');
		const blob = new Blob(['broken image'], { type: 'image/png' });
		const tabOrder = hasBrokenReference ? ['damaged', 'healthy'] : ['healthy'];
		for (const id of tabOrder) {
			const layerId = crypto.randomUUID();
			const frameId = crypto.randomUUID();
			const pixel = {
				id: layerId,
				kind: 'pixel',
				name: 'Layer 1',
				visible: true,
				opacity: 1,
				cels: [
					{ frameId, pixels: new Uint8Array(id === 'healthy' ? [255, 138, 101, 255] : [0, 0, 0, 255]) }
				]
			};
			const reference = {
				id: crypto.randomUUID(),
				kind: 'reference',
				name: 'Guide',
				visible: true,
				opacity: 1,
				naturalWidth: 1,
				naturalHeight: 1,
				placement: { x: 0, y: 0, scale: 1 }
			};
			if (hasBrokenReference) {
				tx.objectStore('actions').add({ open: { life: id, opening: id } });
				tx.objectStore('versions').add({ id, life: id, token: id, role: 'head' });
				tx.objectStore('cels').add({
					life: id,
					key: 'cell',
					layerId,
					frameId,
					pixels: pixel.cels[0].pixels
				});
				Object.assign(pixel, { cels: [{ frameId, key: 'cell' }] });
				if (id === 'damaged')
					tx.objectStore('originals').add({
						key: 'bad',
						life: id,
						layerId: reference.id,
						sourceBlob: blob,
						size: blob.size
					});
			}
			tx.objectStore('documents').put({
				...(hasBrokenReference && { life: id, writer: 'w', token: id }),
				...(id === 'damaged' && { key: 'bad', sourceLife: id }),
				id,
				name: id,
				schemaVersion: version,
				width: 1,
				height: 1,
				saved: false,
				createdAt: new Date(),
				updatedAt: new Date(),
				nextLayerNumber: 2,
				marquee: null,
				activeLayerId: id === 'damaged' ? reference.id : layerId,
				timelinePanelCollapsed: false,
				activeFrameId: frameId,
				frames: [hasBrokenReference ? { id: frameId, durationMs: 160 } : { id: frameId }],
				layers: id === 'damaged' ? [reference, pixel] : [pixel]
			});
		}
		const pointer = { writer: 'w', token: 'layout', lives: tabOrder, tabOrder, activeTabIndex: 0 };
		if (hasBrokenReference)
			tx.objectStore('workspace').put({
				id: ['damaged'],
				references: [{ id: 'guide', filename: 'source.png', blob }],
				displayStates: [{ refId: 'guide', visible: true }]
			});
		tx.objectStore('workspace').put({
			...(hasBrokenReference && pointer),
			id: 'current',
			tabOrder,
			activeTabIndex: 0,
			viewports: {},
			sharedState: {
				activeTool: 'pencil',
				recentColors: [],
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
		else
			db.onversionchange = () => {
				document.title = 'upgrade requested';
			};
	}, scenario);
}

async function readRecords(name: string) {
	const open = indexedDB.open(name);
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	});
	try {
		const stores = [...db.objectStoreNames];
		const tx = db.transaction(stores);
		const reads = stores.map((name) => tx.objectStore(name).getAll());
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error);
		});
		const blobs: Promise<number[]>[] = [];
		const records = JSON.stringify(
			reads.map((request) => request.result),
			(_, value) => {
				if (value instanceof Blob)
					return {
						type: value.type,
						index: blobs.push(value.arrayBuffer().then((bytes) => [...new Uint8Array(bytes)]))
					};
				return value;
			}
		);
		return { records, blobs: await Promise.all(blobs) };
	} finally {
		db.close();
	}
}

test('a broken reference permits read-only export without replacing either draft or its references', async ({
	page
}) => {
	await page.clock.install();
	await seedDrawings(page, 'broken-reference');
	const before = await page.evaluate(readRecords, 'dotorixel-studio');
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
	expect(
		await page.evaluate(
			async (data) => {
				const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
				const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
				ctx.drawImage(bitmap, 0, 0);
				return [...ctx.getImageData(0, 0, 1, 1).data];
			},
			[...bytes]
		)
	).toEqual([255, 138, 101, 255]);
	await page.keyboard.press('g');
	const maxBrowserTimeoutMs = 2 ** 31 - 1;
	await page.clock.fastForward(maxBrowserTimeoutMs);
	expect(await page.evaluate(readRecords, 'dotorixel-studio')).toEqual(before);
	await Promise.all([
		page.waitForEvent('load'),
		page.getByRole('button', { name: 'Retry opening' }).click()
	]);
	await expect(healthy).toBeVisible();
	await expect(page.getByRole('application')).toHaveCount(0);
	expect(await page.evaluate(readRecords, 'dotorixel-studio')).toEqual(before);
});

test('an older database stays open and unchanged while the editor starts fresh', async ({
	context,
	page
}) => {
	const older = await context.newPage();
	await seedDrawings(older, 'old-window');
	const before = await older.evaluate(readRecords, 'dotorixel');
	await page.goto('/editor');
	await waitForSessionRestored(page);
	await expect(page.getByRole('tab')).toHaveText(/Untitled 1/);
	await page.getByRole('application', { name: 'Pixel art canvas' }).click();
	await expect.poll(async () => (await page.evaluate(readDatabase))?.docs.length).toBe(1);
	await page.reload();
	await waitForSessionRestored(page);
	expect((await page.evaluate(readDatabase))?.docs[0].id).not.toBe('healthy');
	await expect(older).not.toHaveTitle('upgrade requested');
	expect(await older.evaluate(readRecords, 'dotorixel')).toEqual(before);
});

test('a pending database open shows progress without asking the user to close other tabs', async ({
	page
}) => {
	await page.addInitScript(() => {
		const open = IDBFactory.prototype.open;
		IDBFactory.prototype.open = function (...args) {
			const request = open.apply(this, args);
			request.addEventListener(
				'success',
				(event) => {
					event.stopImmediatePropagation();
					window.addEventListener('resume-open', () => request.dispatchEvent(new Event('success')), {
						once: true
					});
					document.documentElement.dataset.openHeld = 'yes';
				},
				{ once: true }
			);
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

test('a damaged opening stays available while the healthy tab remains editable across retry', async ({ page }) => {
	await seedDrawings(page, 'broken-reference');
	await page.goto('/editor');
	await page.getByRole('button', { name: 'Open readable drawings' }).click();
	await waitForSessionRestored(page);
	await expect(page.getByRole('tab')).toHaveText('healthy');
	await page.locator('[data-add-layer]').click();
	await page.getByRole('button', { name: 'Review', exact: true }).click();
	await expect(page.getByRole('dialog')).toContainText('damaged');
	await expect(page.getByRole('link', { name: 'Export pixels only' })).toBeVisible();
	await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Retry opening' }).click()]);
	await expect(page.getByRole('group', { name: 'damaged' })).toBeVisible();
	await page.getByRole('button', { name: 'Open readable drawings' }).click();
	await waitForSessionRestored(page);
	await expect(page.locator('[data-layer-row]')).toHaveCount(2);
	const stored = await page.evaluate(readRecords, 'dotorixel-studio');
	expect(stored.records).toContain('source.png');
	expect(stored.blobs).toContainEqual([...Buffer.from('broken image')]);
});

test('upgrade releases the connection after submitting a debounced layer and pauses edits', async ({ page, context }) => {
	await page.goto('/editor');
	await waitForSessionRestored(page);
	await page.locator('[data-add-layer]').click();
	const peer = await context.newPage();
	await peer.goto('/robots.txt');
	await peer.evaluate(() => new Promise<void>((resolve, reject) => {
		const request = indexedDB.open('dotorixel-studio', 3);
		request.onsuccess = () => { request.result.close(); resolve(); };
		request.onerror = () => reject(request.error);
	}));
	await expect(page.getByRole('alert')).toContainText('Reload to continue editing');
	await expect(page.getByRole('application')).toHaveCount(0);
	expect((await peer.evaluate(readDatabase))!.docs[0].layers).toHaveLength(2);
	await page.reload();
	await expect(page.getByRole('alert')).toContainText('compatible editor');
});

test('unexpected storage closure preserves export access and warns before reload', async ({ page }) => {
	await page.addInitScript(() => {
		const open = indexedDB.open.bind(indexedDB);
		indexedDB.open = (...args) => {
			const request = open(...args);
			request.addEventListener('success', () => {
				window.addEventListener('disconnect-studio', () => {
					request.result.close();
					request.result.dispatchEvent(new Event('close'));
				});
			});
			return request;
		};
	});
	await page.goto('/editor');
	await waitForSessionRestored(page);
	await page.locator('[data-add-layer]').click();
	await page.evaluate(() => window.dispatchEvent(new Event('disconnect-studio')));
	await expect(page.getByRole('alert')).toContainText('Changes may be unsaved');
	await expect(page.getByRole('application')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Export PNG' })).toBeVisible();
});

test('blocked preview upgrade resumes and rejects incomplete stores without replacing data', async ({ page, context }) => {
	const preview = await context.newPage();
	await preview.goto('/robots.txt');
	await preview.evaluate(() => new Promise<void>((resolve, reject) => {
		const request = indexedDB.open('dotorixel-studio', 1);
		request.onupgradeneeded = () => request.result.createObjectStore('documents').put('intact', 'sample');
		request.onsuccess = () => {
			window.addEventListener('release-preview', () => request.result.close());
			resolve();
		};
		request.onerror = () => reject(request.error);
	}));
	await page.goto('/editor');
	await expect(page.getByRole('status')).toContainText('Close other DOTORIXEL');
	await preview.evaluate(() => window.dispatchEvent(new Event('release-preview')));
	await expect(page.getByRole('alert')).toContainText('compatible editor');
	expect((await preview.evaluate(readRecords, 'dotorixel-studio')).records).toContain('intact');
	expect(await preview.evaluate(async () => (await indexedDB.databases()).find(db => db.name === 'dotorixel-studio')?.version)).toBe(1);
});
