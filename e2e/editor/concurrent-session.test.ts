import { expect, readArtGeometry, test, waitForSessionRestored } from './fixtures';
import type { Page } from '@playwright/test';

async function flush(page: Page) {
	await page.getByRole('button', { name: 'Saved Works' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');
}

/** Let the next write transaction commit, holding only its JS completion notification. */
async function holdCompletion(page: Page) {
	await page.evaluate(() => {
		const transaction = IDBDatabase.prototype.transaction;
		IDBDatabase.prototype.transaction = function (...args) {
			const tx = transaction.apply(this, args);
			if (tx.mode !== 'readwrite') return tx;
			IDBDatabase.prototype.transaction = transaction;
			// Register before the application's transaction completion handler.
			tx.addEventListener('complete', (event) => {
				event.stopImmediatePropagation();
				window.addEventListener('release-write', () => tx.dispatchEvent(new Event('complete')), {
					once: true
				});
				document.documentElement.dataset.writeHeld = 'yes';
			}, { once: true });
			return tx;
		};
	});
}

async function otherEditor(page: Page) {
	const other = await page.context().newPage();
	await other.goto('/editor');
	await waitForSessionRestored(other);
	return other;
}

async function targetPixel(page: Page) {
	const { artLeft, artTop, artRight } = await page.evaluate(readArtGeometry);
	const offset = Math.round((artRight - artLeft + 1) * 2.5 / 16);
	return { x: artLeft + offset, y: artTop + offset };
}

async function expectStroke(page: Page) {
	await expect.poll(async () => {
		const pixel = await targetPixel(page);
		return page.evaluate(({ x, y }) => {
			const canvas = document.querySelector<HTMLCanvasElement>('canvas.pixel-canvas')!;
			return Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data);
		}, pixel);
	}).toEqual([0, 0, 0, 255]);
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

test('cleanup respects the newer workspace when two editors race to close and edit a tab', async ({
	editorPage
}) => {
	const { page } = editorPage;
	await page.getByRole('button', { name: 'New tab' }).click();
	await flush(page);
	const other = await otherEditor(page);
	await expect(other.getByRole('tab')).toHaveCount(2);
	await page.getByRole('button', { name: 'Close Untitled 2' }).click();
	await expect(page.getByRole('tab')).toHaveCount(1);
	await holdCompletion(page);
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
	await expect(other.getByRole('tab')).toHaveCount(2);
	await expect(other.getByRole('tab', { selected: true })).toContainText('Untitled 2');
	await expectStroke(other);
});
