import { readDatabase } from './read-database';
import { expect, holdCompletion, readArtGeometry, test, waitForSessionRestored } from './fixtures';
import type { Page } from '@playwright/test';

async function flush(page: Page) {
	await page.getByRole('button', { name: 'Saved Works' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');
}

async function otherEditor(page: Page) {
	const other = await page.context().newPage();
	await other.goto('/editor');
	await waitForSessionRestored(other);
	return other;
}

async function targetPixel(page: Page) {
	const { artLeft, artTop, artRight } = await page.evaluate(readArtGeometry);
	const offset = Math.round(((artRight - artLeft + 1) * 2.5) / 16);
	return { x: artLeft + offset, y: artTop + offset };
}

async function expectStroke(page: Page, offset = 0) {
	await expect
		.poll(async () => {
			const pixel = await targetPixel(page);
			if (offset) pixel.x += (await page.evaluate(readArtGeometry)).pixelSize * offset;
			return page.evaluate(({ x, y }) => {
				const canvas = document.querySelector<HTMLCanvasElement>('canvas.pixel-canvas')!;
				return Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data);
			}, pixel);
		})
		.toEqual([0, 0, 0, 255]);
}

test('a stale editor can exit after drawing without losing another tab’s explicit save', async ({
	editorPage
}) => {
	const { page, canvas } = editorPage;
	await canvas.clickCanvas();
	await flush(page);
	const other = await otherEditor(page);
	await other.getByRole('button', { name: 'New tab' }).click();
	await other.getByRole('button', { name: 'Close Untitled 1' }).click();
	const dialog = other.getByRole('dialog');
	await dialog.locator('#save-dialog-name').fill('Drawing');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).not.toBeVisible();
	await flush(other);

	await holdCompletion(page);
	await canvas.canvasLocator.click({ position: await targetPixel(page) });
	const closed = page.waitForEvent('close');
	await page.close({ runBeforeUnload: true });
	await closed;

	await other.getByRole('button', { name: 'Saved Works' }).click();
	await expect(dialog.getByRole('button', { name: /16 × 16/ })).toHaveCount(1);
	await dialog.getByRole('button', { name: /16 × 16/ }).click();
	await expect(other.getByRole('tab')).toHaveCount(2);
	await expectStroke(other);
});

test('a concurrent close stands and the later edit reopens via Recovery', async ({ editorPage }) => {
	const { page } = editorPage;
	await page.getByRole('button', { name: 'New tab' }).click();
	await flush(page);
	const other = await otherEditor(page);
	await expect(other.getByRole('tab')).toHaveCount(2);
	// Closing now submits the layout immediately. Hold that same write before it starts.
	await holdCompletion(page);
	await page.getByRole('button', { name: 'Close Untitled 2' }).click();
	await expect(page.getByRole('tab')).toHaveCount(1);
	await page.getByRole('button', { name: 'Saved Works' }).click();
	await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
	const canvas = other.getByRole('application', { name: 'Pixel art canvas' });
	await canvas.click({ position: await targetPixel(other) });
	await flush(other);
	await expect(page.getByRole('dialog')).not.toBeVisible();
	await page.evaluate(() => window.dispatchEvent(new Event('release-write')));
	await expect(page.getByRole('dialog')).toBeVisible();

	await other.reload();
	await waitForSessionRestored(other);
	await expect(other.getByRole('tab')).toHaveCount(1);
	await expect(other.getByRole('tab', { selected: true })).toContainText('Untitled 1');
	await other.getByRole('button', { name: 'Review', exact: true }).click();
	await expect(other.getByRole('dialog')).toContainText('Untitled 2 · Unlisted drawing');
	await other.getByRole('button', { name: 'Save and open copy' }).click();
	await expect(other.getByRole('dialog')).toHaveCount(0);
	await expect(other.getByRole('tab')).toHaveCount(2);
	await expectStroke(other);
	await other.reload();
	await waitForSessionRestored(other);
	await expect(other.getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
	await expect(other.getByRole('tab')).toHaveCount(2);
	await expect(other.getByRole('tab', { selected: true })).toContainText('Untitled 2');
	await expectStroke(other);
});

test('a view change cannot fork a drawing, a competing stroke can be saved as an independent copy', async ({
	editorPage
}) => {
	const { page, canvas } = editorPage;
	await canvas.clickCanvas();
	await flush(page);
	const peer = await otherEditor(page);
	const peerCanvas = peer.getByRole('application', { name: 'Pixel art canvas' });
	await peerCanvas.click({ position: await targetPixel(peer) });
	await flush(peer);
	await page.getByRole('button', { name: 'Zoom In', exact: true }).click();
	await flush(page);
	await expect(page.getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
	await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
	const pos = await targetPixel(page);
	const art = await page.evaluate(readArtGeometry);
	await canvas.canvasLocator.click({ position: { x: pos.x + art.pixelSize * 3, y: pos.y } });
	await page.getByRole('button', { name: 'Review', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('Different version');
	await expect(dialog.locator('canvas')).toHaveCount(2);
	await dialog.getByRole('button', { name: 'Later' }).click();
	await expect(dialog).not.toBeVisible();
	await expect(page.getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
	await page.reload();
	await waitForSessionRestored(page);
	await expectStroke(page);
	await page.getByRole('button', { name: /My Works · Recovery/ }).click();
	await page.getByRole('button', { name: /Compare 1/ }).click();
	await dialog.getByRole('textbox').fill('Independent');
	await page.evaluate(() => {
		const commit = IDBTransaction.prototype.commit;
		IDBTransaction.prototype.commit = function () {
			IDBTransaction.prototype.commit = commit;
			this.abort();
		};
	});
	await dialog.getByRole('button', { name: 'Save and open copy' }).click();
	await expect(dialog.getByRole('alert')).toContainText('still in Recovery');
	await dialog.getByRole('button', { name: 'Retry save' }).click();
	await expect(page.getByRole('tab', { selected: true })).toContainText('Independent');
	await page.reload();
	await waitForSessionRestored(page);
	await expect(page.getByRole('tab')).toHaveCount(2);
	await expect(page.getByRole('tab', { selected: true })).toContainText('Independent');
	await expect(page.getByRole('button', { name: /My Works · Recovery/ })).toHaveCount(0);
	await expectStroke(page, 3);
	await page.getByRole('tab').first().click();
	await expectStroke(page);
});

test('a late stroke on a deleted work is recoverable without reviving its saved identity', async ({
	editorPage
}) => {
	const { page, canvas } = editorPage;
	await canvas.clickCanvas();
	await flush(page);
	const other = await otherEditor(page);
	await other.getByRole('button', { name: 'New tab' }).click();
	await other.getByRole('button', { name: 'Close Untitled 1' }).click();
	const dialog = other.getByRole('dialog');
	await dialog.locator('#save-dialog-name').fill('Retired');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).not.toBeVisible();
	await other.getByRole('button', { name: 'Saved Works' }).click();
	await dialog.getByRole('button', { name: 'Delete Retired' }).click();
	await other.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
	await expect(dialog.getByRole('button', { name: 'Delete Retired' })).toHaveCount(0);
	await canvas.canvasLocator.click({ position: await targetPixel(page) });
	await page.getByRole('button', { name: 'Review', exact: true }).click();
	await expect(page.getByRole('dialog')).toContainText('The original was deleted');
	await page.getByRole('dialog').getByRole('textbox').fill('Rescued');
	await page.getByRole('button', { name: 'Save and open copy' }).click();
	await expect(page.getByRole('tab', { selected: true })).toContainText('Rescued');
	await page.reload();
	await waitForSessionRestored(page);
	await expect(page.getByRole('tab', { selected: true })).toContainText('Rescued');
	await expectStroke(page);
	await other.reload();
	await waitForSessionRestored(other);
	await expect(other.getByRole('tab')).toHaveCount(2);
	await expect(other.getByRole('tab', { name: /Retired/ })).toHaveCount(0);
});

test('the action log alone selects the restored tab over a stale layout index', async ({ editorPage }) => {
	const { page, canvas } = editorPage;
	await canvas.clickCanvas();
	await page.getByRole('button', { name: 'New tab' }).click();
	await canvas.clickCanvas();
	await flush(page);
	const before = (await page.evaluate(readDatabase))!;
	expect(before.workspace.activeTabIndex).toBe(1);
	await page.goto('/robots.txt');
	await page.evaluate(async (life) => {
		const open = indexedDB.open('dotorixel-studio');
		await new Promise<void>((resolve, reject) => {
			open.onerror = () => reject(open.error);
			open.onsuccess = () => {
				const tx = open.result.transaction('actions', 'readwrite');
				const store = tx.objectStore('actions');
				const actions = store.getAll();
				actions.onsuccess = () => {
					const first = actions.result.findLast((a) => a.open?.life === life);
					store.add({ select: first.open.opening });
				};
				tx.oncomplete = () => resolve();
				tx.onabort = () => reject(tx.error);
				open.result.close();
			};
		});
	}, before.workspace.lives[0]);
	const selected = (await page.evaluate(readDatabase))!;
	await page.goto('/editor');
	await waitForSessionRestored(page);
	await expect(page.getByRole('tab', { selected: true })).toContainText('Untitled 1');
	expect(selected.workspace.activeTabIndex).toBe(0);
	expect(selected.docs).toEqual(before.docs);
	expect(selected.workspace.tabOrder).toEqual(before.workspace.tabOrder);
});
