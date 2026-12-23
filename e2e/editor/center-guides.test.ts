import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { test, expect, readArtGeometry, waitForSessionRestored } from './fixtures';

/**
 * Opens a tab whose artwork is fitted to the canvas area. The initial tab keeps
 * 100% zoom, so its artwork can extend past the visible canvas.
 */
async function openFittedTab(page: Page) {
	await page.getByRole('button', { name: 'New tab' }).click();
}

/**
 * Reads the canvas on the vertical and horizontal center lines, halfway between
 * their crossing and the artwork's edge. The artwork must be fully visible.
 */
function readCenterLines(page: Page) {
	return page.evaluate(() => {
		const canvas = document.querySelector<HTMLCanvasElement>('canvas.pixel-canvas')!;
		const ctx = canvas.getContext('2d')!;
		const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
		const xs = new Set<number>();
		const ys = new Set<number>();
		for (let y = 0; y < canvas.height; y++) {
			for (let x = 0; x < canvas.width; x++) {
				if (data[(y * canvas.width + x) * 4 + 3] === 0) continue;
				xs.add(x);
				ys.add(y);
			}
		}
		const [left, top] = [Math.min(...xs), Math.min(...ys)];
		const centerX = left + Math.floor(xs.size / 2);
		const centerY = top + Math.floor(ys.size / 2);
		// A quarter in lands on a grid line of 16×16 artwork; step off it.
		const quarterX = left + Math.floor(xs.size / 4) + 3;
		const quarterY = top + Math.floor(ys.size / 4) + 3;
		const rgb = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)].join();
		return {
			vertical: rgb(centerX, quarterY),
			horizontal: rgb(quarterX, centerY),
			crossingY: canvas.getBoundingClientRect().top + centerY
		};
	});
}

/** Saved documents' modification times by name, read from storage. */
function readSavedUpdatedAt(page: Page) {
	return page.evaluate(
		() =>
			new Promise<Record<string, number>>((resolve, reject) => {
				const req = indexedDB.open('dotorixel');
				req.onerror = () => reject(req.error);
				req.onsuccess = () => {
					const db = req.result;
					const getAll = db.transaction('documents', 'readonly').objectStore('documents').getAll();
					getAll.onerror = () => reject(getAll.error);
					getAll.onsuccess = () => {
						db.close();
						const docs = getAll.result as { name: string; saved: boolean; updatedAt: Date }[];
						resolve(
							Object.fromEntries(
								docs.filter((doc) => doc.saved).map((doc) => [doc.name, doc.updatedAt.getTime()])
							)
						);
					};
				};
			})
	);
}

async function flushAutosaveByOpeningSavedWorks(page: Page) {
	await page.getByRole('button', { name: 'Saved Works' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');
}

async function exportPng(page: Page): Promise<Buffer> {
	await page.getByRole('button', { name: 'Export' }).click();
	const downloadPromise = page.waitForEvent('download');
	await page.locator('.export-confirm-btn').click();
	return readFile(await (await downloadPromise).path());
}

test.describe('Center guides — docked layout', () => {
	const openSettings = (page: Page) =>
		page.getByRole('button', { name: 'Display settings' }).click();

	test('Shift+G and the axis buttons control the guides of the current tab only', async ({
		editorPage
	}) => {
		const { page } = editorPage;
		const guides = page.getByRole('switch', { name: 'Center guides' });
		await openFittedTab(page);
		const without = await readCenterLines(page);

		await page.keyboard.press('Shift+G');
		await expect.poll(async () => (await readCenterLines(page)).vertical).not.toBe(without.vertical);
		expect((await readCenterLines(page)).horizontal).not.toBe(without.horizontal);

		await openSettings(page);
		await expect(guides).toBeChecked();
		await page.getByRole('button', { name: 'Vertical', exact: true }).click();
		await expect
			.poll(async () => (await readCenterLines(page)).horizontal)
			.toBe(without.horizontal);
		expect((await readCenterLines(page)).vertical).not.toBe(without.vertical);

		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'New tab' }).click();
		await openSettings(page);
		await expect(guides).not.toBeChecked();
		await expect(page.getByRole('button', { name: 'Both axes' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	});

	test('the settings work from the keyboard and Escape keeps the selection', async ({
		editorPage
	}) => {
		const { page, canvas, tools } = editorPage;
		const selection = page.getByTestId('selection-overlay');
		await tools.selectTool('Selection');
		const geo = await page.evaluate(readArtGeometry);
		await canvas.dragCanvas(
			{ x: geo.artLeft + 3.5 * geo.pixelSize, y: geo.artTop + 3.5 * geo.pixelSize },
			{ x: geo.artLeft + 11.5 * geo.pixelSize, y: geo.artTop + 11.5 * geo.pixelSize }
		);
		await expect(selection).toBeVisible();

		await openSettings(page);
		const guides = page.getByRole('switch', { name: 'Center guides' });
		await guides.focus();
		await page.keyboard.press('Space');
		await expect(guides).toBeChecked();
		await page.keyboard.press('Escape');

		await expect(guides).not.toBeVisible();
		await expect(page.getByRole('button', { name: 'Display settings' })).toBeFocused();
		await expect(selection).toBeVisible();
	});

	test('guide settings survive a reload', async ({ editorPage }) => {
		const { page } = editorPage;
		await openSettings(page);
		await page.getByRole('button', { name: 'Horizontal', exact: true }).click();
		await page.getByRole('button', { name: 'Dashed' }).click();
		await page.getByRole('textbox', { name: 'Line color hex code' }).fill('#FF0000');
		await page.keyboard.press('Escape');
		await flushAutosaveByOpeningSavedWorks(page);

		await page.reload();
		await waitForSessionRestored(page);

		await openSettings(page);
		await expect(page.getByRole('switch', { name: 'Center guides' })).toBeChecked();
		for (const name of ['Horizontal', 'Dashed']) {
			await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute(
				'aria-pressed',
				'true'
			);
		}
		await expect(page.getByRole('textbox', { name: 'Line color hex code' })).toHaveValue('#FF0000');
	});

	test('drawing, color picking, and PNG export on a guide use only the artwork', async ({
		editorPage
	}) => {
		const { page, canvas, tools } = editorPage;
		await page.getByRole('button', { name: '#FF8A65' }).click();
		await page.keyboard.press('Shift+G');
		const geo = await page.evaluate(readArtGeometry);
		const onVerticalGuide = {
			x: geo.artLeft + 8 * geo.pixelSize,
			y: geo.artTop + 4.5 * geo.pixelSize
		};

		await canvas.canvasLocator.click({ position: onVerticalGuide });
		const withGuides = await exportPng(page);

		await page.getByRole('button', { name: '#000000' }).first().click();
		await tools.selectTool('Eyedropper');
		await canvas.canvasLocator.click({ position: onVerticalGuide });
		await expect(page.locator('.hex-value')).toHaveText(/FF8A65/i);

		await page.keyboard.press('Shift+G');
		const withoutGuides = await exportPng(page);
		expect(withGuides.equals(withoutGuides)).toBe(true);
	});

	test('guides stay visible during playback', async ({ editorPage }) => {
		const { page } = editorPage;
		await openFittedTab(page);
		await page.locator('[data-add-frame]').click();
		const without = await readCenterLines(page);
		await page.keyboard.press('Shift+G');
		await expect.poll(async () => (await readCenterLines(page)).vertical).not.toBe(without.vertical);
		const shown = await readCenterLines(page);

		await page.getByRole('button', { name: 'Loop' }).click();
		await page.getByRole('button', { name: 'Play', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();

		expect(await readCenterLines(page)).toEqual(shown);
	});

	test('guide edits keep saved modification times, and reopening a saved work turns guides off', async ({
		editorPage
	}) => {
		const { page, canvas } = editorPage;
		const dialog = page.getByRole('dialog');
		const reopenSavedWork = async () => {
			await page.getByRole('button', { name: 'Saved Works' }).click();
			await page.getByRole('button', { name: /^Sprite/ }).click();
			await expect(page.getByRole('tab', { selected: true })).toContainText('Sprite');
		};
		await canvas.clickCanvas();
		await page.getByRole('button', { name: 'New tab' }).click();
		await page.getByRole('button', { name: 'Close Untitled 1' }).click();
		await dialog.locator('#save-dialog-name').fill('Sprite');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await expect(dialog).not.toBeVisible();
		await reopenSavedWork();
		const before = await readSavedUpdatedAt(page);
		expect(Object.keys(before)).toEqual(['Sprite']);

		await openSettings(page);
		await page.getByRole('button', { name: 'Vertical', exact: true }).click();
		await page.getByRole('button', { name: 'Dashed' }).click();
		await page.keyboard.press('Escape');
		await flushAutosaveByOpeningSavedWorks(page);
		expect(await readSavedUpdatedAt(page)).toEqual(before);

		await page.getByRole('button', { name: 'Close Sprite' }).click();
		await reopenSavedWork();
		await openSettings(page);
		await expect(page.getByRole('switch', { name: 'Center guides' })).not.toBeChecked();
		await expect(page.getByRole('button', { name: 'Both axes' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect(page.getByRole('button', { name: 'Dashed' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	});
});

test.describe('Center guides — tab layout', () => {
	for (const viewport of [
		{ width: 320, height: 568 },
		{ width: 390, height: 844 },
		{ width: 744, height: 1133 }
	]) {
		test(`the settings sheet previews on visible artwork at ${viewport.width}px`, async ({
			editorPage
		}) => {
			const { page } = editorPage;
			await page.setViewportSize(viewport);
			await openFittedTab(page);
			await page.getByRole('button', { name: 'SETTINGS', exact: true }).click();
			await page.getByRole('button', { name: 'Guide settings' }).click();

			const sheet = page.getByRole('dialog', { name: 'Display settings' });
			await sheet.getByRole('button', { name: 'Both axes' }).click();
			await expect(sheet.getByRole('switch', { name: 'Center guides' })).toBeChecked();

			// Wait for the slide-in to settle at the bottom edge.
			await expect
				.poll(async () => {
					const box = (await sheet.boundingBox())!;
					return Math.round(box.y + box.height);
				})
				.toBe(viewport.height);
			const sheetTop = (await sheet.boundingBox())!.y;
			const canvasTop = (await page.locator('canvas.pixel-canvas').boundingBox())!.y;
			const before = await readCenterLines(page);
			expect(before.crossingY).toBeLessThan(sheetTop);

			await sheet.getByRole('textbox', { name: 'Line color hex code' }).fill('#FF0000');
			await expect
				.poll(async () => (await readCenterLines(page)).vertical)
				.not.toBe(before.vertical);

			for (const control of await sheet.locator('button, input').all()) {
				const box = (await control.boundingBox())!;
				expect(box.width).toBeGreaterThanOrEqual(44);
				expect(box.height).toBeGreaterThanOrEqual(44);
				expect(box.x).toBeGreaterThanOrEqual(0);
				expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
			}

			await page.mouse.click(viewport.width / 2, canvasTop + 5);
			await expect(sheet).not.toBeVisible();
		});
	}
});
