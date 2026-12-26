import { test, expect, waitForSessionRestored } from './fixtures';
import { readStoredSession } from './stored-session';

test('a failed workspace read blocks editing until retry restores both drawings', async ({
	editorPage
}) => {
	const { page, canvas } = editorPage;
	await canvas.clickCanvas();
	await page.getByRole('button', { name: 'New tab' }).click();
	await page.getByRole('button', { name: '#FF8A65' }).click();
	await canvas.clickCanvas();
	await expect.poll(() => page.evaluate(readStoredSession)).toMatchObject({
		frames: [{ paintedPixels: [{ r: 255, g: 138, b: 101, a: 255 }] }]
	});

	await page.addInitScript(() => {
		if (sessionStorage.getItem('failed-once')) return;
		const get = IDBObjectStore.prototype.get;
		IDBObjectStore.prototype.get = function (key) {
			if (this.name === 'workspace' && key === 'current') {
				sessionStorage.setItem('failed-once', 'yes');
				IDBObjectStore.prototype.get = get;
				throw new DOMException('Read failed', 'UnknownError');
			}
			return get.call(this, key);
		};
	});
	await page.reload();
	await expect(page.getByRole('alert')).toContainText('Editing is paused');
	await expect(canvas.canvasLocator).not.toBeVisible();
	await page.getByRole('button', { name: 'Retry opening' }).click();
	await waitForSessionRestored(page);
	await expect(page.getByRole('tab', { selected: true })).toContainText('Untitled 2');
	await expect.poll(() => canvas.readPixelAtCenter()).toEqual({ r: 255, g: 138, b: 101, a: 255 });
	await page.getByRole('tab', { name: /Untitled 1/ }).click();
	await expect.poll(() => canvas.readPixelAtCenter()).toEqual({ r: 0, g: 0, b: 0, a: 255 });
});
