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
		page.getByRole('button', { name: 'Guide settings' }).click();

	test('Shift+G and the axis buttons control the guides of the current tab only', async ({
		editorPage
	}) => {
		const { page } = editorPage;
		const guides = page.getByRole('switch', { name: 'Show guides' });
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
		const guides = page.getByRole('switch', { name: 'Show guides' });
		await guides.focus();
		await page.keyboard.press('Space');
		await expect(guides).toBeChecked();
		await page.keyboard.press('Escape');

		await expect(guides).not.toBeVisible();
		await expect(page.getByRole('button', { name: 'Guide settings' })).toBeFocused();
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
		await expect(page.getByRole('switch', { name: 'Show guides' })).toBeChecked();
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
		await expect(page.getByRole('switch', { name: 'Show guides' })).not.toBeChecked();
		await expect(page.getByRole('button', { name: 'Both axes' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect(page.getByRole('button', { name: 'Dashed' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	});

	test('the split button toggles the current tab; its arrow only opens guide settings', async ({
		editorPage
	}) => {
		const { page } = editorPage;
		const toggle = page.getByRole('button', { name: 'Toggle Center Guides' });
		const popover = page.getByRole('dialog', { name: 'Center guides' });
		await expect(page.getByRole('button', { name: 'Display settings' })).toHaveCount(0);

		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
		await expect(popover).toHaveCount(0);
		await openSettings(page);
		await expect(popover).toBeVisible();
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
		await expect(popover.getByRole('switch')).toHaveCount(1);

		// Toggling beside the open popover updates it in place.
		await toggle.click();
		await expect(popover.getByRole('switch')).not.toBeChecked();
		await page.keyboard.press('Shift+G');
		await expect(popover.getByRole('switch')).toBeChecked();
		await openSettings(page);
		await expect(popover).toHaveCount(0);

		await page.getByRole('button', { name: 'New tab' }).click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
		await page.getByRole('tab').first().click();
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');

		const grid = page.getByRole('button', { name: 'Toggle Grid' });
		const gridBefore = await grid.getAttribute('aria-pressed');
		await page.keyboard.press('g');
		await expect(grid).not.toHaveAttribute('aria-pressed', gridBefore!);
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	});

	test('the split button is described by tooltips and works from the keyboard', async ({
		editorPage
	}) => {
		const { page } = editorPage;
		const toggle = page.getByRole('button', { name: 'Toggle Center Guides' });
		const arrow = page.getByRole('button', { name: 'Guide settings' });
		const popover = page.getByRole('dialog', { name: 'Center guides' });
		const tip = page.locator('[data-dotorixel-tooltip]');
		await toggle.hover();
		await expect(tip).toHaveText('Toggle Center GuidesShift+G');
		await arrow.hover();
		await expect(tip).toHaveText('Guide settings');

		await page.getByRole('button', { name: 'Toggle Grid' }).focus();
		await page.keyboard.press('Tab');
		await expect(toggle).toBeFocused();
		await page.keyboard.press('Space');
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
		await page.keyboard.press('Enter');
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');

		await page.keyboard.press('Tab');
		await expect(arrow).toBeFocused();
		for (const key of ['Space', 'Enter']) {
			await page.keyboard.press(key);
			await expect(popover).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(popover).toHaveCount(0);
			await expect(arrow).toBeFocused();
		}
		await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	});

	test('Space still pans after the guides are toggled with the mouse', async ({ editorPage }) => {
		const { page } = editorPage;
		const toggle = page.getByRole('button', { name: 'Toggle Center Guides' });
		await toggle.click();
		await page.keyboard.press('Space');
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	});

	for (const width of [1024, 1440]) {
		test(`the toolbar and guide popover fit at ${width}px`, async ({ editorPage }) => {
			const { page } = editorPage;
			await page.setViewportSize({ width, height: 800 });
			await openSettings(page);
			const popover = (await page.getByRole('dialog', { name: 'Center guides' }).boundingBox())!;
			expect(popover.x).toBeGreaterThanOrEqual(0);
			expect(popover.x + popover.width).toBeLessThanOrEqual(width);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
		});
	}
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

test.describe('Center guides — app bar button on touch', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

	/** Drives the browser's own touch pipeline, including its synthesized clicks. */
	async function touchDriver(page: Page) {
		const client = await page.context().newCDPSession(page);
		const button = page.getByRole('button', { name: 'Toggle Center Guides' });
		const box = (await button.boundingBox())!;
		const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points = [center]) =>
			client.send('Input.dispatchTouchEvent', {
				type,
				touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : points
			});
		return {
			button,
			center,
			send,
			tap: async () => {
				await send('touchStart');
				await send('touchEnd');
			}
		};
	}

	for (const tab of ['DRAW', 'LAYERS']) {
		test(`tap toggles once and hold opens the sheet once in ${tab}`, async ({ editorPage }) => {
			const { page } = editorPage;
			const tabButton = page.getByRole('button', { name: tab, exact: true });
			await tabButton.tap();
			const { button, send, tap } = await touchDriver(page);
			const sheet = page.getByRole('dialog', { name: 'Display settings' });
			await page.evaluate(() => {
				const counts = { opened: 0 };
				Object.assign(window, { sheetCounts: counts });
				new MutationObserver((records) => {
					for (const node of records.flatMap((record) => [...record.addedNodes])) {
						if (node instanceof Element && node.matches('.bottom-sheet-content')) counts.opened++;
					}
				}).observe(document.body, { childList: true, subtree: true });
			});
			const openedCount = () =>
				page.evaluate(() => (window as unknown as { sheetCounts: { opened: number } }).sheetCounts.opened);

			let holds = 0;
			for (const pressed of ['true', 'false']) {
				await tap();
				await expect(button).toHaveAttribute('aria-pressed', pressed);

				await send('touchStart');
				await expect(sheet).toBeVisible();
				// Past the browser's own long-press time.
				await page.waitForTimeout(700);
				await send('touchEnd');
				await page.waitForTimeout(600);
				await expect(sheet).toBeVisible();
				expect(await openedCount()).toBe(++holds);
				await expect(button).toHaveAttribute('aria-pressed', pressed);
				await expect(sheet.getByRole('button', { name: 'Both axes' })).toHaveAttribute(
					'aria-pressed',
					'true'
				);
				await expect(tabButton).toBeVisible();
				await expect(page.locator('canvas.pixel-canvas')).toBeVisible();
				await expect(page.locator('.tool-strip')).toHaveCount(tab === 'DRAW' ? 1 : 0);

				await page.keyboard.press('Escape');
				await expect(sheet).toHaveCount(0);
			}
		});
	}

	test('releasing right after the sheet opens keeps it open', async ({ editorPage }) => {
		const { page } = editorPage;
		const { button, send } = await touchDriver(page);
		const sheet = page.getByRole('dialog', { name: 'Display settings' });
		await send('touchStart');
		await sheet.waitFor({ state: 'attached' });
		await send('touchEnd');
		await page.waitForTimeout(600);
		await expect(sheet).toBeVisible();
		await expect(button).toHaveAttribute('aria-pressed', 'false');
	});

	test('dragging away or a canceled touch does nothing, and the next tap toggles', async ({
		editorPage
	}) => {
		const { page } = editorPage;
		const { button, center, send, tap } = await touchDriver(page);
		const sheet = page.getByRole('dialog', { name: 'Display settings' });

		await send('touchStart');
		await send('touchMove', [{ x: center.x, y: center.y + 120 }]);
		await page.waitForTimeout(600);
		await send('touchEnd');
		await expect(sheet).toHaveCount(0);
		await expect(button).toHaveAttribute('aria-pressed', 'false');
		await tap();
		await expect(button).toHaveAttribute('aria-pressed', 'true');

		await send('touchStart');
		await send('touchCancel');
		await page.waitForTimeout(600);
		await expect(sheet).toHaveCount(0);
		await expect(button).toHaveAttribute('aria-pressed', 'true');
		await tap();
		await expect(button).toHaveAttribute('aria-pressed', 'false');
	});

	for (const width of [320, 360, 375, 390, 744]) {
		test(`app bar targets are at least 44px without overflow at ${width}px`, async ({
			editorPage
		}) => {
			const { page } = editorPage;
			await page.setViewportSize({ width, height: 844 });
			for (const tab of ['DRAW', 'LAYERS']) {
				await page.getByRole('button', { name: tab, exact: true }).click();
				const targets = await page.locator('.app-bar :is(a, .toolbar-btn)').all();
				expect(targets).toHaveLength(7);
				let previousRight = 0;
				for (const target of targets) {
					const box = (await target.boundingBox())!;
					expect(box.width).toBeGreaterThanOrEqual(44);
					expect(box.height).toBeGreaterThanOrEqual(44);
					expect(box.x).toBeGreaterThanOrEqual(previousRight - 0.01);
					previousRight = box.x + box.width;
				}
				expect(previousRight).toBeLessThanOrEqual(width);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			}
		});
	}
});
