import type { Page } from '@playwright/test';
import { test, expect, holdCompletion, readArtGeometry, waitForSessionRestored } from './fixtures';

const AUTO_SAVE_DEBOUNCE_MS = 3_000;

interface StoredActiveDocument {
	tabCount: number;
	paintedPixelCount: number;
	updatedAt: number;
}

function readStoredActiveDocument(): Promise<StoredActiveDocument | null> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open('dotorixel');
		request.onerror = () => reject(request.error);
		request.onsuccess = () => {
			const db = request.result;
			const tx = db.transaction(['documents', 'workspace'], 'readonly');
			const documents = tx.objectStore('documents').getAll();
			const workspace = tx.objectStore('workspace').get('current');
			tx.onabort = () => reject(tx.error);
			tx.oncomplete = () => {
				db.close();
				const activeId = workspace.result?.tabOrder[workspace.result.activeTabIndex];
				const doc = documents.result.find(({ id }) => id === activeId);
				if (!doc) return resolve(null);
				const pixels: Uint8Array = doc.layers[0].cels[0].pixels;
				resolve({
					tabCount: workspace.result.tabOrder.length,
					paintedPixelCount: pixels.filter((value, i) => i % 4 === 3 && value > 0).length,
					updatedAt: doc.updatedAt.getTime()
				});
			};
		};
	});
}

async function countIndexedDBPuts(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		const counter = window as unknown as { indexedDBPutCount: number };
		counter.indexedDBPutCount = 0;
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
			.poll(() => page.evaluate(readStoredActiveDocument), { timeout: AUTO_SAVE_DEBOUNCE_MS / 2 })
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
		const stored = () => page.evaluate(readStoredActiveDocument);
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
		expect(await page.evaluate(readStoredActiveDocument)).toMatchObject({ paintedPixelCount: 3 });
	});

	test('pointer moves make no IndexedDB put calls until the stroke ends', async ({ editorPage }) => {
		const { canvas, page } = editorPage;
		await canvas.clickCanvas();
		await expect
			.poll(async () => (await page.evaluate(readStoredActiveDocument))?.paintedPixelCount)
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
			.poll(async () => (await page.evaluate(readStoredActiveDocument))?.paintedPixelCount)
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
		expect((await page.evaluate(readStoredActiveDocument))?.paintedPixelCount).toBe(2);
	});

	test('one exit signal stores undo while the stroke completion is held', async ({ editorPage }) => {
		const { canvas, page, history } = editorPage;
		await holdCompletion(page);
		await canvas.clickCanvas();
		await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
		expect((await page.evaluate(readStoredActiveDocument))?.paintedPixelCount).toBe(1);

		await history.undo();
		await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
		expect((await page.evaluate(readStoredActiveDocument))?.paintedPixelCount).toBe(0);
		await page.evaluate(() => window.dispatchEvent(new Event('release-write')));
	});

	test('an interrupted shape leaves the stored modification time alone', async ({ editorPage }) => {
		const { canvas, page, tools } = editorPage;
		await canvas.clickCanvas();
		await expect
			.poll(async () => (await page.evaluate(readStoredActiveDocument))?.paintedPixelCount)
			.toBe(1);
		const before = await page.evaluate(readStoredActiveDocument);
		await tools.selectTool('Line');
		const indexedDBPutCount = await countIndexedDBPuts(page);
		const box = (await canvas.canvasLocator.boundingBox())!;

		await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 + 60);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 60, { steps: 5 });
		await canvas.canvasLocator.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse' });
		await page.mouse.up();

		await expect.poll(indexedDBPutCount, { timeout: AUTO_SAVE_DEBOUNCE_MS * 2 }).toBeGreaterThan(0);
		expect(await page.evaluate(readStoredActiveDocument)).toEqual(before);
	});
});
