import { readDatabase } from './read-database';
import type { Page } from '@playwright/test';
import { test, expect, holdCompletion, readArtGeometry, waitForSessionRestored } from './fixtures';

const AUTO_SAVE_DEBOUNCE_MS = 3_000;

interface StoredActiveDocument {
	tabCount: number;
	paintedPixelCount: number;
	updatedAt: number;
}

async function readStoredActiveDocument(page: Page): Promise<StoredActiveDocument | null> {
	const stored = await page.evaluate(readDatabase);
	if (!stored) return null;
	const { workspace, docs } = stored;
	const doc = docs.find(({ id }) => id === workspace.tabOrder[workspace.activeTabIndex]);
	if (!doc) return null;
	if (doc.layers[0].kind !== 'pixel') throw Error('Missing paint layer');
	return {
		tabCount: workspace.tabOrder.length,
		paintedPixelCount: doc.layers[0].cels[0].pixels.filter((value, i) => i % 4 === 3 && value > 0).length,
		updatedAt: doc.updatedAt.getTime()
	};
}

async function countIndexedDBPuts(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		const counter = window as unknown as { indexedDBPutCount: number };
		counter.indexedDBPutCount = 0;
		const add = IDBObjectStore.prototype.add;
		IDBObjectStore.prototype.add = function (...args) {
			counter.indexedDBPutCount++;
			return add.apply(this, args);
		};
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (...args) {
			counter.indexedDBPutCount++;
			return put.apply(this, args);
		};
	});
	return () =>
		page.evaluate(() => (window as unknown as { indexedDBPutCount: number }).indexedDBPutCount);
}

test.describe('Stroke auto-save', () => {
	test('the first stroke of a new work is stored before the debounce and survives a reload', async ({
		editorPage
	}) => {
		const { canvas, page } = editorPage;
		await page.getByRole('button', { name: 'New tab' }).click();
		await expect(page.getByRole('tab')).toHaveCount(2);
		const blank = await canvas.readPixelAtCenter();

		await canvas.clickCanvas();
		await expect
			.poll(() => readStoredActiveDocument(page), { timeout: AUTO_SAVE_DEBOUNCE_MS / 2 })
			.toMatchObject({ tabCount: 2, paintedPixelCount: 1 });

		await page.reload();
		await waitForSessionRestored(page);
		await expect(page.getByRole('tab')).toHaveCount(2);
		await expect(page.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
		await expect
			.poll(async () => canvas.pixelEquals(await canvas.readPixelAtCenter(), blank))
			.toBe(false);
	});

	test('reload during discard keeps a pending undo and only the surviving tab', async ({
		editorPage
	}) => {
		const { canvas, page, history } = editorPage;
		const stored = () => readStoredActiveDocument(page);
		await canvas.clickCanvas();
		await expect.poll(stored).toMatchObject({ tabCount: 1, paintedPixelCount: 1 });
		await page.getByRole('button', { name: 'New tab' }).click();
		const blank = await canvas.readPixelAtCenter();
		await canvas.clickCanvas();
		await expect.poll(stored).toMatchObject({ tabCount: 2, paintedPixelCount: 1 });
		await history.undo();
		await expect.poll(() => canvas.readPixelAtCenter()).toEqual(blank);
		await page.getByRole('button', { name: 'Close Untitled 1' }).click();
		await holdCompletion(page, 'delete');
		expect(await stored()).toMatchObject({ tabCount: 2, paintedPixelCount: 1 });
		await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
		await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
		expect(await stored()).toMatchObject({ tabCount: 1, paintedPixelCount: 0 });

		await page.reload();
		await waitForSessionRestored(page);
		await expect(page.getByRole('tab')).toHaveCount(1);
		await expect(page.getByRole('tab')).toContainText('Untitled 2');
		await expect.poll(() => canvas.readPixelAtCenter()).toEqual(blank);
		expect(await stored()).toMatchObject({ tabCount: 1, paintedPixelCount: 0 });
	});

	test('reload preserves a burst even before the first write reports completion', async ({
		editorPage
	}) => {
		const { canvas, page } = editorPage;
		const box = (await canvas.canvasLocator.boundingBox())!;
		await page.evaluate(() => {
			// Let IndexedDB commit normally, but simulate the page going away
			// before any write completion callback gets a turn.
			const transaction = IDBDatabase.prototype.transaction;
			IDBDatabase.prototype.transaction = function (...args) {
				const tx = transaction.apply(this, args);
				if (tx.mode === 'readwrite') {
					tx.addEventListener('complete', (event) => event.stopImmediatePropagation());
				}
				return tx;
			};
		});

		const art = await page.evaluate(readArtGeometry);
		const y = (art.artTop + 6.5 * art.pixelSize) * (art.cssHeight / art.canvasHeight);
		for (const column of [8, 10, 12]) {
			const x = (art.artLeft + (column + 0.5) * art.pixelSize) * (art.cssWidth / art.canvasWidth);
			await page.mouse.click(box.x + x, box.y + y);
		}
		await page.reload();
		await waitForSessionRestored(page);
		expect(await readStoredActiveDocument(page)).toMatchObject({ paintedPixelCount: 3 });
	});

	test('pointer moves make no IndexedDB put calls until the stroke ends', async ({ editorPage }) => {
		const { canvas, page } = editorPage;
		await canvas.clickCanvas();
		await expect
			.poll(async () => (await readStoredActiveDocument(page))?.paintedPixelCount)
			.toBe(1);
		const indexedDBPutCount = await countIndexedDBPuts(page);
		const box = (await canvas.canvasLocator.boundingBox())!;
		const y = box.y + box.height / 2 + 60;

		await page.mouse.move(box.x + box.width / 2 - 60, y);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width / 2 + 60, y, { steps: 40 });
		expect(await indexedDBPutCount()).toBe(0);

		await page.mouse.up();
		await expect
			.poll(async () => (await readStoredActiveDocument(page))?.paintedPixelCount)
			.toBeGreaterThan(1);
	});

	test('reload keeps an unfinished stroke while the first save completion is held', async ({
		editorPage
	}) => {
		const { canvas, page } = editorPage;
		await holdCompletion(page);
		await canvas.clickCanvas();
		await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');

		const box = (await canvas.canvasLocator.boundingBox())!;
		const art = await page.evaluate(readArtGeometry);
		await page.mouse.move(
			box.x + (art.artLeft + 2.5 * art.pixelSize) * (art.cssWidth / art.canvasWidth),
			box.y + (art.artTop + 2.5 * art.pixelSize) * (art.cssHeight / art.canvasHeight)
		);
		await page.mouse.down();
		await page.reload();
		await waitForSessionRestored(page);
		expect((await readStoredActiveDocument(page))?.paintedPixelCount).toBe(2);
	});

	test('one exit signal stores undo while the stroke completion is held', async ({ editorPage }) => {
		const { canvas, page, history } = editorPage;
		await holdCompletion(page);
		await canvas.clickCanvas();
		await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
		expect((await readStoredActiveDocument(page))?.paintedPixelCount).toBe(1);

		await history.undo();
		await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
		expect((await readStoredActiveDocument(page))?.paintedPixelCount).toBe(0);
		await page.evaluate(() => window.dispatchEvent(new Event('release-write')));
	});

	test('an interrupted shape leaves the stored modification time alone', async ({ editorPage }) => {
		const { canvas, page, tools } = editorPage;
		await canvas.clickCanvas();
		await expect
			.poll(async () => (await readStoredActiveDocument(page))?.paintedPixelCount)
			.toBe(1);
		const before = await readStoredActiveDocument(page);
		await tools.selectTool('Line');
		const indexedDBPutCount = await countIndexedDBPuts(page);
		const box = (await canvas.canvasLocator.boundingBox())!;

		await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 + 60);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 60, { steps: 5 });
		await canvas.canvasLocator.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse' });
		await page.mouse.up();

		await expect.poll(indexedDBPutCount, { timeout: AUTO_SAVE_DEBOUNCE_MS * 2 }).toBeGreaterThan(0);
		expect(await readStoredActiveDocument(page)).toEqual(before);
	});
});

for (const action of ['second stroke', 'undo']) {
	test(`close during collection preserves the ${action} after the first stroke commits`, async ({ editorPage }) => {
		const { page, canvas, history } = editorPage;
		const context = page.context();
		const art = await page.evaluate(readArtGeometry);
		const box = (await canvas.canvasLocator.boundingBox())!;
		const cellSize = (art.artRight - art.artLeft + 1) / 16;
		const click = (column: number) => page.mouse.click(
			box.x + (art.artLeft + (column + 0.5) * cellSize) * art.cssWidth / art.canvasWidth,
			box.y + (art.artTop + 6.5 * cellSize) * art.cssHeight / art.canvasHeight
		);
		await page.evaluate(() => {
			const getAll = IDBObjectStore.prototype.getAll;
			IDBObjectStore.prototype.getAll = function (...args) {
				const result = getAll.apply(this, args);
				if (this.name !== 'versions' || this.transaction.mode !== 'readwrite') return result;
				IDBObjectStore.prototype.getAll = getAll;
				const deadline = performance.now() + 5000;
				const hold = () => {
					if (performance.now() < deadline) this.get(0).onsuccess = hold;
				};
				hold();
				document.documentElement.dataset.collecting = 'yes';
				return result;
			};
		});
		await click(8);
		await page.waitForFunction(() => document.documentElement.dataset.collecting === 'yes');
		if (action === 'undo') await history.undo();
		else await click(10);
		const closed = page.waitForEvent('close');
		await page.close({ runBeforeUnload: true });
		await closed;
		const reopened = await context.newPage();
		await reopened.goto('/robots.txt');
		const stored = (await reopened.evaluate(readDatabase))!;
		const layer = stored.docs[0].layers[0];
		if (layer.kind !== 'pixel') throw Error('Missing paint layer');
		const expected = new Uint8Array(16 * 16 * 4);
		if (action === 'second stroke') {
			expected[(6 * 16 + 8) * 4 + 3] = 255;
			expected[(6 * 16 + 10) * 4 + 3] = 255;
		}
		expect(layer.cels[0].pixels).toEqual(expected);
		await reopened.goto('/editor');
		await waitForSessionRestored(reopened);
		expect(await reopened.evaluate(readDatabase)).toEqual(stored);
	});
}
