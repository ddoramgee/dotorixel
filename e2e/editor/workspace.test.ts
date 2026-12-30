import { test, expect } from './fixtures';

test.describe('Workspace (Tabs)', () => {
	test('starts with one tab named Untitled 1', async ({ editorPage }) => {
		const { page } = editorPage;

		const tabs = page.getByRole('tab');
		await expect(tabs).toHaveCount(1);
		await expect(tabs.first()).toContainText('Untitled 1');
		await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
	});

	test('add tab creates a new tab', async ({ editorPage }) => {
		const { page } = editorPage;

		await page.getByRole('button', { name: 'New tab' }).click();

		const tabs = page.getByRole('tab');
		await expect(tabs).toHaveCount(2);
		await expect(tabs.nth(1)).toContainText('Untitled 2');
		await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
	});

	test('switching tabs changes the active tab', async ({ editorPage }) => {
		const { page } = editorPage;

		await page.getByRole('button', { name: 'New tab' }).click();
		const tabs = page.getByRole('tab');

		// Switch to first tab
		await tabs.first().click();
		await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
		await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'false');

		// Switch back to second tab
		await tabs.nth(1).click();
		await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
	});

	test('closing a blank tab does not show save dialog', async ({ editorPage }) => {
		const { page } = editorPage;

		// Add a second tab so we can close one
		await page.getByRole('button', { name: 'New tab' }).click();
		await expect(page.getByRole('tab')).toHaveCount(2);

		// Close the second tab (blank)
		await page.getByRole('button', { name: 'Close Untitled 2' }).click();

		await expect(page.getByRole('tab')).toHaveCount(1);
		await expect(page.getByRole('dialog')).toHaveCount(0);
	});

	test('closing a modified tab shows save dialog', async ({ editorPage }) => {
		const { canvas, page } = editorPage;

		// Draw on the first tab (already loaded and canvas is ready)
		await canvas.clickCanvas();

		// Add a second tab so we can close the first
		await page.getByRole('button', { name: 'New tab' }).click();
		await expect(page.getByRole('tab')).toHaveCount(2);

		// Try to close the first (modified) tab
		await page.getByRole('button', { name: 'Close Untitled 1' }).click();

		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(dialog.locator('#save-dialog-title')).toHaveText('Save your work?');
	});

	test('save dialog — Save closes tab and dialog', async ({ editorPage }) => {
		const { canvas, page } = editorPage;

		await canvas.clickCanvas();
		await page.getByRole('button', { name: 'New tab' }).click();

		await page.getByRole('button', { name: 'Close Untitled 1' }).click();

		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();

		await dialog.locator('#save-dialog-name').fill('My Drawing');
		await dialog.getByRole('button', { name: 'Save' }).click();

		await expect(dialog).not.toBeVisible();
		await expect(page.getByRole('tab')).toHaveCount(1);
	});

	test('save dialog — Delete closes tab without saving', async ({ editorPage }) => {
		const { canvas, page } = editorPage;

		await canvas.clickCanvas();
		await page.getByRole('button', { name: 'New tab' }).click();

		await page.getByRole('button', { name: 'Close Untitled 1' }).click();

		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();

		await dialog.getByRole('button', { name: 'Delete' }).click();

		await expect(dialog).not.toBeVisible();
		await expect(page.getByRole('tab')).toHaveCount(1);
	});

	test('closing an unsaved tab whose drawing sits only on a non-active frame shows save dialog, and saving preserves that frame', async ({
		editorPage
	}) => {
		const { canvas, page } = editorPage;
		const ruler = page.locator('[data-frame-ruler-cell]');
		// Fit the art fully on screen so the center-pixel helper reads the same
		// cell here and after reopening (a reopened tab's viewport may differ).
		const fitToView = page.getByRole('button', { name: 'Fit to View' });
		await fitToView.click();
		const blank = await canvas.readPixelAtCenter();

		// Draw on frame 1, then add a blank frame 2 and leave it active.
		await canvas.clickCanvas();
		await expect
			.poll(async () => canvas.pixelEquals(await canvas.readPixelAtCenter(), blank))
			.toBe(false);
		const drawn = await canvas.readPixelAtCenter();
		await page.locator('[data-add-frame]').click();
		await expect(ruler).toHaveCount(2);
		await expect(ruler.nth(1)).toHaveAttribute('aria-current', 'true');

		await page.getByRole('button', { name: 'New tab' }).click();
		await expect(page.getByRole('tab')).toHaveCount(2);

		await page.getByRole('button', { name: 'Close Untitled 1' }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect(dialog.locator('#save-dialog-title')).toHaveText('Save your work?');

		// Cancel keeps the work, including frame 1's drawing.
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		await expect(dialog).not.toBeVisible();
		await expect(page.getByRole('tab')).toHaveCount(2);
		await page.getByRole('tab').first().click();
		await expect(ruler).toHaveCount(2);
		await ruler.nth(0).click();
		await expect
			.poll(async () => canvas.pixelEquals(await canvas.readPixelAtCenter(), drawn))
			.toBe(true);
		await ruler.nth(1).click();
		await expect
			.poll(async () => canvas.pixelEquals(await canvas.readPixelAtCenter(), blank))
			.toBe(true);

		// Save from the close prompt, then reopen from Saved Works.
		await page.getByRole('button', { name: 'Close Untitled 1' }).click();
		await expect(dialog).toBeVisible();
		await dialog.locator('#save-dialog-name').fill('Two Frames');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await expect(dialog).not.toBeVisible();
		await expect(page.getByRole('tab')).toHaveCount(1);

		await page.getByRole('button', { name: 'Saved Works' }).click();
		await page.getByRole('button', { name: /^Two Frames/ }).click();
		await expect(page.getByRole('tab')).toHaveCount(2);
		await expect(page.getByRole('tab', { selected: true })).toContainText('Two Frames');
		await expect(ruler).toHaveCount(2);
		await ruler.nth(0).click();
		await fitToView.click();
		await expect
			.poll(async () => canvas.pixelEquals(await canvas.readPixelAtCenter(), drawn))
			.toBe(true);
	});

	test('reopening a saved work from Saved Works keeps every saved modification time', async ({
		editorPage
	}) => {
		const { canvas, page } = editorPage;
		const dialog = page.getByRole('dialog');
		const readSavedUpdatedAt = () =>
			page.evaluate(
				() =>
					new Promise<Record<string, number>>((resolve, reject) => {
						const req = indexedDB.open('dotorixel');
						req.onerror = () => reject(req.error);
						req.onsuccess = () => {
							const db = req.result;
							const getAll = db.transaction('documents', 'readonly').objectStore('documents').getAll();
							getAll.onsuccess = () => {
								db.close();
								const docs = getAll.result as { name: string; saved: boolean; updatedAt: Date }[];
								resolve(
									Object.fromEntries(
										docs.filter((doc) => doc.saved).map((doc) => [doc.name, doc.updatedAt.getTime()])
									)
								);
							};
							getAll.onerror = () => reject(getAll.error);
						};
					})
			);
		const flushAutosaveByOpeningSavedWorks = async () => {
			await page.getByRole('button', { name: 'Saved Works' }).click();
			await expect(dialog).toBeVisible();
			await page.keyboard.press('Escape');
		};
		const saveOnClose = async (tabName: string, savedName: string) => {
			await page.getByRole('button', { name: `Close ${tabName}` }).click();
			await expect(dialog).toBeVisible();
			await dialog.locator('#save-dialog-name').fill(savedName);
			await dialog.getByRole('button', { name: 'Save' }).click();
			await expect(dialog).not.toBeVisible();
		};

		await canvas.clickCanvas();
		await page.getByRole('button', { name: 'New tab' }).click();
		await saveOnClose('Untitled 1', 'Older');
		await page.getByRole('button', { name: '#FF8A65' }).click();
		await canvas.clickCanvas();
		await page.getByRole('button', { name: 'New tab' }).click();
		await saveOnClose('Untitled 2', 'Newer');

		const beforeReopen = await readSavedUpdatedAt();
		expect(Object.keys(beforeReopen).sort()).toEqual(['Newer', 'Older']);
		expect(beforeReopen.Older).toBeLessThan(beforeReopen.Newer);

		await page.getByRole('button', { name: 'Saved Works' }).click();
		await page.getByRole('button', { name: /^Older/ }).click();
		await expect(page.getByRole('tab', { selected: true })).toContainText('Older');

		await flushAutosaveByOpeningSavedWorks();

		expect(await readSavedUpdatedAt()).toEqual(beforeReopen);
	});

	test('save dialog — Cancel keeps tab open', async ({ editorPage }) => {
		const { canvas, page } = editorPage;

		await canvas.clickCanvas();
		await page.getByRole('button', { name: 'New tab' }).click();

		await page.getByRole('button', { name: 'Close Untitled 1' }).click();

		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();

		await dialog.getByRole('button', { name: 'Cancel' }).click();

		await expect(dialog).not.toBeVisible();
		await expect(page.getByRole('tab')).toHaveCount(2);
	});
});

for (const action of ['switch', 'close']) {
	test(`Alt release before tab ${action} restores the pencil before pointer up`, async ({ editorPage }) => {
		const { page, canvas } = editorPage;
		await page.getByRole('button', { name: 'New tab' }).click();
		const first = page.getByRole('tab').first();
		await canvas.canvasLocator.hover();
		await page.keyboard.down('Alt');
		await page.mouse.down();
		await page.keyboard.up('Alt');
		await expect(page.locator('.status-tool')).toHaveText('Eyedropper');
		if (action === 'switch') await first.press('Enter');
		else await page.getByRole('button', { name: 'Close Untitled 2' }).press('Enter');
		await expect(first).toHaveAttribute('aria-selected', 'true');
		await expect(page.locator('.status-tool')).toHaveText('Pencil');
		await page.mouse.up();
		await canvas.clickCanvas();
		await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
	});
}
