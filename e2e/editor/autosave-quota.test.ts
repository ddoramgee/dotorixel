import { test, expect, holdCompletion, readArtGeometry, waitForSessionRestored } from './fixtures';
import { readStoredSession } from './stored-session';

test('quota warning persists until retry stores the stroke', async ({ editorPage }) => {
	const { page, canvas } = editorPage;
	const cdp = await page.context().newCDPSession(page);
	const origin = new URL(page.url()).origin;
	const originalBounds = await canvas.canvasLocator.boundingBox();
	const blank = await canvas.readPixelAtCenter();
	await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 });
	expect(await cdp.send('Storage.getUsageAndQuota', { origin })).toMatchObject({
		overrideActive: true,
		quota: 1
	});
	await canvas.clickCanvas();
	const alert = page.getByRole('alert');
	await expect(alert).toContainText('Storage is full');
	await expect(alert).toContainText('unsaved');
	await expect(alert).toContainText('Keep this tab open');
	const retry = page.getByRole('button', { name: 'Retry save' });
	const failedAgain = page.waitForEvent('console', (msg) =>
		msg.type() === 'error' && msg.text().includes('QuotaExceededError')
	);
	await retry.click();
	await failedAgain;
	await expect(alert).toHaveCount(1);
	expect((await page.evaluate(readStoredSession))?.frames[0].paintedPixels ?? []).toEqual([]);
	await cdp.send('Storage.overrideQuotaForOrigin', { origin });
	await holdCompletion(page);
	await retry.click();
	await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
	await expect(retry).toBeDisabled();
	await page.evaluate(() => window.dispatchEvent(new Event('release-write')));
	await expect(alert).toHaveCount(0);
	expect((await page.evaluate(readStoredSession))?.frames[0].paintedPixels).toEqual([
		{ r: 0, g: 0, b: 0, a: 255 }
	]);
	await expect.poll(() => canvas.canvasLocator.boundingBox()).toEqual(originalBounds);
	await expect.poll(() => canvas.readPixelAtCenter()).not.toEqual(blank);
	const painted = await canvas.readPixelAtCenter();
	await page.reload();
	await waitForSessionRestored(page);
	await expect.poll(() => canvas.readPixelAtCenter()).toEqual(painted);
});

test('a non-quota write error offers retry without blaming storage capacity', async ({
	editorPage
}) => {
	const { page, canvas } = editorPage;
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (...args) {
			if (this.name !== 'documents') return put.apply(this, args);
			IDBObjectStore.prototype.put = put;
			throw new DOMException('QuotaExceededError', 'UnknownError');
		};
	});
	await canvas.clickCanvas();
	const alert = page.getByRole('alert');
	await expect(alert).toContainText('unsaved');
	await expect(alert).not.toContainText('Storage is full');
	await page.getByRole('button', { name: 'Retry save' }).click();
	await expect(alert).toHaveCount(0);
	expect((await page.evaluate(readStoredSession))?.frames[0].paintedPixels).toHaveLength(1);
});

for (const [width, height] of [[390, 844], [1440, 900]]) {
	test.describe(`Auto-save banner at ${width}px`, () => {
		test.use({ viewport: { width, height } });

		test('makes room above the canvas and preserves input coordinates', async ({ editorPage }) => {
			const { page, canvas } = editorPage;
			const cdp = await page.context().newCDPSession(page);
			const origin = new URL(page.url()).origin;
			const surface = canvas.canvasLocator;
			const before = (await surface.boundingBox())!;
			await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 });
			await canvas.clickCanvas();
			const alert = page.getByRole('alert');
			await expect(alert).toContainText('Auto-save failed');
			const tabs = (await page.locator('.tab-strip').boundingBox())!;
			const banner = (await alert.boundingBox())!;
			expect(banner).toMatchObject({ x: 0, y: tabs.y + tabs.height, width });
			const retry = alert.getByRole('button', { name: 'Retry save' });
			expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
			const during = (await surface.boundingBox())!;
			expect(during.y).toBeCloseTo(banner.y + banner.height, 0);
			expect(during.height).toBeCloseTo(before.height - banner.height, 0);

			const art = await page.evaluate(readArtGeometry);
			const column = Math.floor(art.artPixelsAcross / 4);
			const row = Math.floor(art.artPixelsDown / 4);
			const pixel = {
				x: Math.floor(art.artLeft + (column + 0.5) * art.pixelSize),
				y: Math.floor(art.artTop + (row + 0.5) * art.pixelSize)
			};
			const cssPosition = {
				x: pixel.x * art.cssWidth / art.canvasWidth,
				y: pixel.y * art.cssHeight / art.canvasHeight
			};
			const readPoint = () => surface.evaluate((el, { x, y }) => {
				const ctx = (el as HTMLCanvasElement).getContext('2d')!;
				return Array.from(ctx.getImageData(x, y, 1, 1).data);
			}, pixel);
			const black = [0, 0, 0, 255];
			expect(await readPoint()).not.toEqual(black);
			const failed = page.waitForEvent('console', (msg) =>
				msg.text().includes('QuotaExceededError')
			);
			await surface.click({ position: cssPosition });
			await failed;
			await expect.poll(readPoint).toEqual(black);
			await cdp.send('Storage.overrideQuotaForOrigin', { origin });
			await retry.click();
			await expect(alert).toHaveCount(0);
			await expect.poll(() => surface.boundingBox()).toEqual(before);
			await expect.poll(readPoint).toEqual(black);
			expect((await page.evaluate(readStoredSession))?.frames[0].paintedPixels).toHaveLength(2);
		});
	});
}

test('discarding a failed document allows the remaining tab to recover', async ({ editorPage }) => {
	const { page, canvas } = editorPage;
	const cdp = await page.context().newCDPSession(page);
	const origin = new URL(page.url()).origin;
	await page.getByRole('button', { name: 'New tab' }).click();
	await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 });
	await canvas.clickCanvas();
	const alert = page.getByRole('alert');
	await expect(alert).toContainText('Storage is full');
	const close = page.getByRole('button', { name: 'Close Untitled 2' });
	await close.click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('tab')).toHaveCount(2);
	await expect(alert).toBeVisible();
	await close.click();
	await dialog.getByRole('button', { name: 'Delete' }).click();
	await expect(page.getByRole('tab')).toHaveCount(1);
	await cdp.send('Storage.overrideQuotaForOrigin', { origin });
	await canvas.clickCanvas();
	await expect.poll(async () =>
		(await page.evaluate(readStoredSession))?.frames[0].paintedPixels
	).toHaveLength(1);
	await expect(alert).toHaveCount(0);
});
