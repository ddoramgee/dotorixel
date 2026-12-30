import { test, expect, holdCompletion, waitForSessionRestored } from './fixtures';

async function readStoredTabs() {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('dotorixel');
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	try {
		const tx = db.transaction(['workspace', 'documents']);
		const workspace = tx.objectStore('workspace').get('current');
		const documents = tx.objectStore('documents').getAll();
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error);
		});
		return {
			order: workspace.result.tabOrder as string[],
			docs: documents.result.map(({ id, saved, layers }) => ({
				id: id as string,
				saved: saved as boolean,
				pixels: Array.from<number>(layers[0].cels[0].pixels)
			}))
		};
	} finally {
		db.close();
	}
}

const drawingTab = 'Untitled 1';
const blankTab = 'Untitled 2';

for (const { action, second } of [
	{ action: 'duplicate close', second: 'A' },
	{ action: 'close blank neighbor', second: blankTab },
	{ action: 'Save', second: drawingTab },
	{ action: 'Delete', second: drawingTab }
]) {
	test(`delayed close of A keeps the correct target for ${action}`, async ({ editorPage }) => {
		const { page, canvas } = editorPage;
		const tabs = page.getByRole('tab');
		const button = (name: string) => page.getByRole('button', { name, exact: true });
		const dialog = page.getByRole('dialog');

		async function releaseWriteAfterIndexedDbRead() {
			await page.evaluate(readStoredTabs);
			await page.evaluate(() => window.dispatchEvent(new Event('release-write')));
		}

		async function flushTabChangesViaSavedWorks() {
			await button('Saved Works').click();
			await expect(dialog).toBeVisible();
			await page.keyboard.press('Escape');
		}

		await canvas.clickCanvas();
		await button('New tab').click();
		await button('Close Untitled 1').click();
		await dialog.locator('#save-dialog-name').fill('A');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await button('Saved Works').click();
		await page.getByRole('button', { name: /^A\b/ }).click();
		await button('Close Untitled 2').click();
		await expect(tabs).toHaveCount(1);
		await button('New tab').click();
		await button('New tab').click();
		await expect(tabs).toHaveText(['A', drawingTab, blankTab]);
		await tabs.nth(1).click();
		await button('#FF8A65').click();
		await holdCompletion(page);
		await canvas.clickCanvas();
		await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
		const painted = await canvas.readPixelAtCenter();
		await button('Close A').click();
		const before = await page.evaluate(readStoredTabs);
		expect(before.order).toHaveLength(3);
		const [a, b, c] = before.order;
		const drawing = before.docs.find((doc) => doc.id === b)!;
		expect(drawing.saved).toBe(false);
		expect(drawing.pixels.filter((value) => value !== 0)).toEqual([255, 138, 101, 255]);

		await button(`Close ${second}`).click();
		if (second === drawingTab) await expect(dialog).toBeVisible();
		await releaseWriteAfterIndexedDbRead();
		await expect(button('Close A')).toHaveCount(0);
		if (second === drawingTab) {
			await expect(dialog.locator('#save-dialog-name')).toHaveValue(drawingTab);
			if (action === 'Save') await dialog.locator('#save-dialog-name').fill('B');
			await dialog.getByRole('button', { name: action }).click();
		}
		await expect(dialog).not.toBeVisible();
		const survivors = [
			{ id: b, name: drawingTab },
			{ id: c, name: blankTab }
		].filter((tab) => tab.name !== second);
		const names = survivors.map((tab) => tab.name);
		await expect(tabs).toHaveText(names);

		await flushTabChangesViaSavedWorks();
		const after = await page.evaluate(readStoredTabs);
		expect(after.order).toEqual(survivors.map((tab) => tab.id));
		expect(after.docs.find((doc) => doc.id === a)?.saved).toBe(true);
		const storedDrawing = after.docs.find((doc) => doc.id === b);
		if (action === 'Delete') expect(storedDrawing).toBeUndefined();
		else expect(storedDrawing).toEqual({ ...drawing, saved: action === 'Save' });

		await page.reload();
		await waitForSessionRestored(page);
		await expect(tabs).toHaveText(names);
		if (action === 'Delete') return;
		if (action === 'Save') {
			await button('Saved Works').click();
			await page.getByRole('button', { name: /^B\b/ }).click();
		} else {
			await tabs.first().click();
		}
		await expect.poll(() => canvas.readPixelAtCenter()).toEqual(painted);
	});
}
