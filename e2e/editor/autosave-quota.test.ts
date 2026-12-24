import { test, expect, waitForSessionRestored } from './fixtures';
import { readStoredSession } from './stored-session';

test('quota warning persists until retry stores the stroke', async ({ editorPage }) => {
	const { page, canvas } = editorPage;
	const cdp = await page.context().newCDPSession(page);
	const origin = new URL(page.url()).origin;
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
	const painted = await canvas.readPixelAtCenter();
	expect(painted).not.toEqual(blank);
	const retry = page.getByRole('button', { name: 'Retry save' });
	const failedAgain = page.waitForEvent('console', (msg) =>
		msg.type() === 'error' && msg.text().includes('QuotaExceededError')
	);
	await retry.click();
	await failedAgain;
	await expect(alert).toHaveCount(1);
	expect((await page.evaluate(readStoredSession))?.frames[0].paintedPixels ?? []).toEqual([]);
	await cdp.send('Storage.overrideQuotaForOrigin', { origin });
	await retry.click();
	await expect(alert).toHaveCount(0);
	expect((await page.evaluate(readStoredSession))?.frames[0].paintedPixels).toEqual([
		{ r: 0, g: 0, b: 0, a: 255 }
	]);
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
