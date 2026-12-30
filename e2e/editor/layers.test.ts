import { test, expect, waitForSessionRestored } from './fixtures';
import { readStoredSession } from './stored-session';
import type { Page } from '@playwright/test';

const TINY_PNG_BUFFER = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64'
);

test.describe('Layer panel — add layer', () => {
	test('clicking the add-layer button appends a new active layer with a localized default name at the top of the panel', async ({
		editorPage
	}) => {
		const { page } = editorPage;

		const rowsBefore = page.locator('[data-layer-row]');
		await expect(rowsBefore).toHaveCount(1);
		await expect(rowsBefore.first()).toHaveText(/Layer 1/);

		await page.locator('[data-add-layer]').click();

		const rowsAfter = page.locator('[data-layer-row]');
		await expect(rowsAfter).toHaveCount(2);
		// New layer is z-top, which the panel renders at the top row.
		await expect(rowsAfter.nth(0)).toHaveAttribute('aria-current', 'true');
		await expect(rowsAfter.nth(0)).toHaveText(/Layer 2/);
		await expect(rowsAfter.nth(1)).toHaveText(/Layer 1/);
	});

	test('the counter advances monotonically — clicking three times yields the panel order Layer 4 / 3 / 2 / 1 (top → bottom)', async ({
		editorPage
	}) => {
		const { page } = editorPage;
		const addBtn = page.locator('[data-add-layer]');

		await addBtn.click();
		await addBtn.click();
		await addBtn.click();

		const rows = page.locator('[data-layer-row]');
		await expect(rows).toHaveCount(4);
		await expect(rows.nth(0)).toHaveText(/Layer 4/);
		await expect(rows.nth(1)).toHaveText(/Layer 3/);
		await expect(rows.nth(2)).toHaveText(/Layer 2/);
		await expect(rows.nth(3)).toHaveText(/Layer 1/);
	});

	test('add is undoable and redoable', async ({ editorPage }) => {
		const { page, history } = editorPage;

		await page.locator('[data-add-layer]').click();
		await expect(page.locator('[data-layer-row]')).toHaveCount(2);

		await history.undo();
		await expect(page.locator('[data-layer-row]')).toHaveCount(1);

		await history.redo();
		await expect(page.locator('[data-layer-row]')).toHaveCount(2);
	});
});

test.describe('Layer panel — Reference Layer import', () => {
	async function importReferenceLayer(page: Page, name: string) {
		const chooserPromise = page.waitForEvent('filechooser');
		await page.locator('[data-add-reference-layer]').click();
		const chooser = await chooserPromise;
		await chooser.setFiles({
			name,
			mimeType: 'image/png',
			buffer: TINY_PNG_BUFFER
		});
	}

	for (const destination of ['COLORS', 'SETTINGS', 'docked']) {
		test(`leaving the canvas for ${destination} finishes the stroke before importing`, async ({
			editorPage
		}) => {
			const { page, canvas } = editorPage;
			const button = (name: string) => page.getByRole('button', { name, exact: true });
			await page.setViewportSize({ width: 1023, height: 800 });
			await expect(button('DRAW')).toBeVisible();
			const surface = canvas.canvasLocator;
			await surface.hover();
			await page.mouse.down();
			if (destination === 'docked') {
				await page.setViewportSize({ width: 1024, height: 800 });
				await expect(page.locator('.editor-docked')).toBeVisible();
			} else {
				await button(destination).press('Enter');
				await expect(surface).toHaveCount(0);
			}
			await page.mouse.up();
			if (destination !== 'docked') await button('LAYERS').click();
			await importReferenceLayer(page, 'after.png');
			await expect(page.locator('[data-layer-row]').last()).toContainText('after.png');
			await page.keyboard.press('Control+z');
			await expect(page.locator('[data-layer-row]')).toHaveCount(1);
			if (destination !== 'docked') await button('DRAW').click();
			await expect(button('Undo')).toBeEnabled();
			await button('Undo').click();
			await expect(button('Undo')).toBeDisabled();
		});
	}

	test('redo restores the undone stroke after a reference import fails to save', async ({
		editorPage
	}) => {
		const { page, canvas, history } = editorPage;
		const storedPixels = async () => (await page.evaluate(readStoredSession))?.frames[0].paintedPixels;
		await canvas.clickCanvas();
		const drawn = await canvas.readPixelAtCenter();
		await expect.poll(storedPixels).toHaveLength(1);
		await history.undo();
		await expect.poll(storedPixels).toHaveLength(0);
		await page.evaluate(() => {
			const commit = IDBTransaction.prototype.commit;
			IDBTransaction.prototype.commit = function () {
				if (!this.objectStoreNames.contains('documents')) return commit.call(this);
				IDBTransaction.prototype.commit = commit;
				this.abort();
			};
		});

		await importReferenceLayer(page, 'rejected.png');
		await expect(
			page.getByRole('alert').filter({ hasText: 'could not save the Reference Layer' })
		).toBeVisible();
		await history.redo();
		await expect(page.locator('[data-layer-row]')).toHaveCount(1);
		expect(await canvas.readPixelAtCenter()).toEqual(drawn);
		await expect.poll(storedPixels).toHaveLength(1);
		await page.reload();
		await waitForSessionRestored(page);
		await expect(page.locator('[data-layer-row]')).toHaveCount(1);
		expect(await canvas.readPixelAtCenter()).toEqual(drawn);
	});

	test('skips a literal reference filename and keeps the next number after deletion and reload', async ({ editorPage }) => {
		const { page } = editorPage;
		await importReferenceLayer(page, 'レイヤー 3');
		const rows = page.locator('[data-layer-row]');
		await expect(rows.last()).toContainText('レイヤー 3');
		await page.locator('[data-add-layer]').click();
		await page.getByRole('button', { name: 'Delete Layer 4', exact: true }).click();
		await expect(rows).toHaveCount(2);
		await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'ko'));
		await page.goto('/ko/editor');
		await expect(rows.last()).toContainText('レイヤー 3');
		await page.locator('[data-add-layer]').click();
		await expect(rows.locator('[aria-label="레이어 5 숨기기"]')).toBeVisible();
	});

	for (const filename of ['', 'Reference', '  sketch.png  ']) {
		test(`only unnamed references follow locale changes (${JSON.stringify(filename)})`, async ({ editorPage }) => {
			const { page } = editorPage;
			await importReferenceLayer(page, filename);
			const name = page.locator('[data-layer-row]').last().locator('.name');
			await expect(name).toHaveJSProperty('textContent', filename || 'Reference');
			await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'ko'));
			await page.goto('/ko/editor');
			await expect(name).toHaveJSProperty('textContent', filename || '참조');
		});
	}

	test('imports a Reference Layer as the active fixed-bottom row without changing the Pixel add flow', async ({
		editorPage
	}) => {
		const { page } = editorPage;

		await importReferenceLayer(page, 'sketch.png');

		const rows = page.locator('[data-layer-row]');
		await expect(rows).toHaveCount(2);
		await expect(rows.nth(0)).toHaveText(/Layer 1/);
		await expect(rows.nth(0).locator('[data-layer-kind-icon]')).toHaveAttribute(
			'data-layer-kind',
			'pixel'
		);
		await expect(rows.nth(1)).toHaveText(/sketch\.png/);
		await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
		await expect(rows.nth(1).locator('[data-layer-kind-icon]')).toHaveAttribute(
			'data-layer-kind',
			'reference'
		);
		await expect(rows.nth(1).locator('[data-reorder-handle]')).toHaveCount(0);

		await page.locator('[data-add-layer]').click();
		await expect(rows).toHaveCount(3);
		await expect(rows.nth(0)).toHaveText(/Layer 1/);
		await expect(rows.nth(1)).toHaveText(/Layer \d+/);
		await expect(rows.nth(1).locator('[data-layer-kind-icon]')).toHaveAttribute(
			'data-layer-kind',
			'pixel'
		);
		await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
		await expect(rows.nth(2)).toHaveText(/sketch\.png/);
	});

	test('asks before replacing an existing Reference Layer and keeps the document singleton', async ({
		editorPage
	}) => {
		const { page } = editorPage;

		await importReferenceLayer(page, 'first.png');

		await page.locator('[data-add-reference-layer]').click();
		const dialog = page.getByRole('alertdialog', { name: 'Replace Reference Layer?' });
		await expect(dialog).toBeVisible();
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		await expect(dialog).not.toBeVisible();
		await expect(page.locator('[data-layer-row]')).toHaveCount(2);
		await expect(page.locator('[data-layer-row]').nth(1)).toHaveText(/first\.png/);

		await page.locator('[data-add-reference-layer]').click();
		await expect(dialog).toBeVisible();
		const chooserPromise = page.waitForEvent('filechooser');
		await dialog.getByRole('button', { name: 'Replace' }).click();
		const chooser = await chooserPromise;
		await chooser.setFiles({
			name: 'second.png',
			mimeType: 'image/png',
			buffer: TINY_PNG_BUFFER
		});

		const rows = page.locator('[data-layer-row]');
		await expect(rows).toHaveCount(2);
		await expect(rows.nth(1)).toHaveText(/second\.png/);
		await expect(rows.nth(1)).not.toHaveText(/first\.png/);
		await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
	});

	test('fit-to-canvas updates the visible Reference placement immediately', async ({
		editorPage
	}) => {
		const { page } = editorPage;

		await importReferenceLayer(page, 'sketch.png');

		const overlay = page.getByTestId('reference-placement-overlay');
		await expect(overlay).toBeVisible();
		const before = await overlay.boundingBox();
		if (!before) throw new Error('Reference placement overlay has no bounding box');

		await page.locator('[data-fit-reference-layer-to-canvas]').click();

		await expect
			.poll(async () => {
				const after = await overlay.boundingBox();
				return Math.round(after?.width ?? 0);
			})
			.toBeGreaterThan(Math.round(before.width * 8));
	});
});

test.describe('Layer panel — remove layer', () => {
	test('remove button is disabled when only one layer remains', async ({ editorPage }) => {
		const { page } = editorPage;

		const rows = page.locator('[data-layer-row]');
		await expect(rows).toHaveCount(1);
		const removeBtn = rows.first().locator('[data-remove-layer]');
		await expect(removeBtn).toBeDisabled();
	});

	test('clicking remove drops that row and the panel reflects the new stack', async ({
		editorPage
	}) => {
		const { page } = editorPage;

		await page.locator('[data-add-layer]').click();
		await page.locator('[data-add-layer]').click();
		const rowsAfterAdd = page.locator('[data-layer-row]');
		await expect(rowsAfterAdd).toHaveCount(3);
		// Panel order is z-top → z-bottom: Layer 3 / 2 / 1
		await expect(rowsAfterAdd.nth(0)).toHaveText(/Layer 3/);
		await expect(rowsAfterAdd.nth(1)).toHaveText(/Layer 2/);
		await expect(rowsAfterAdd.nth(2)).toHaveText(/Layer 1/);

		// Remove the middle row (Layer 2).
		await rowsAfterAdd.nth(1).locator('[data-remove-layer]').click();

		const rowsAfterRemove = page.locator('[data-layer-row]');
		await expect(rowsAfterRemove).toHaveCount(2);
		await expect(rowsAfterRemove.nth(0)).toHaveText(/Layer 3/);
		await expect(rowsAfterRemove.nth(1)).toHaveText(/Layer 1/);
	});

	test('removing the active layer reassigns active to an adjacent layer', async ({
		editorPage
	}) => {
		const { page } = editorPage;

		await page.locator('[data-add-layer]').click();
		const rows = page.locator('[data-layer-row]');
		await expect(rows).toHaveCount(2);
		// Newly-added Layer 2 is active and sits at the top row.
		await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');

		await rows.nth(0).locator('[data-remove-layer]').click();

		const remaining = page.locator('[data-layer-row]');
		await expect(remaining).toHaveCount(1);
		await expect(remaining.first()).toHaveAttribute('aria-current', 'true');
		await expect(remaining.first()).toHaveText(/Layer 1/);
	});

	test('clicking the remove button does not activate the row underneath', async ({
		editorPage
	}) => {
		const { page } = editorPage;

		await page.locator('[data-add-layer]').click();
		const rows = page.locator('[data-layer-row]');
		await expect(rows).toHaveCount(2);
		// Active starts on the newly-added Layer 2 (top row).
		await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');

		// Remove the non-active bottom row; active must stay on Layer 2 (top).
		await rows.nth(1).locator('[data-remove-layer]').click();

		const remaining = page.locator('[data-layer-row]');
		await expect(remaining).toHaveCount(1);
		await expect(remaining.first()).toHaveText(/Layer 2/);
		await expect(remaining.first()).toHaveAttribute('aria-current', 'true');
	});

	test('remove is undoable and redoable', async ({ editorPage }) => {
		const { page, history } = editorPage;

		await page.locator('[data-add-layer]').click();
		await expect(page.locator('[data-layer-row]')).toHaveCount(2);

		await page
			.locator('[data-layer-row]')
			.nth(1)
			.locator('[data-remove-layer]')
			.click();
		await expect(page.locator('[data-layer-row]')).toHaveCount(1);

		await history.undo();
		await expect(page.locator('[data-layer-row]')).toHaveCount(2);

		await history.redo();
		await expect(page.locator('[data-layer-row]')).toHaveCount(1);
	});
});

test.describe('Layer panel — reorder drag feedback', () => {
	test('dragging a reorder handle previews the moving row and displaced rows before drop', async ({
		editorPage
	}) => {
		const { page } = editorPage;

		await page.locator('[data-add-layer]').click();
		await page.locator('[data-add-layer]').click();

		const rows = page.locator('[data-layer-row]');
		await expect(rows).toHaveCount(3);
		await expect(rows.nth(0)).toHaveText(/Layer 3/);
		await expect(rows.nth(1)).toHaveText(/Layer 2/);
		await expect(rows.nth(2)).toHaveText(/Layer 1/);

		const sourceRow = rows.nth(0);
		const middleRow = rows.nth(1);
		const targetRow = rows.nth(2);
		const handle = sourceRow.locator('[data-reorder-handle]');
		const sourceBox = await sourceRow.boundingBox();
		const handleBox = await handle.boundingBox();
		if (!sourceBox || !handleBox) throw new Error('Layer row drag handle not found');

		const rowHeight = Math.round(sourceBox.height);
		const start = {
			x: handleBox.x + handleBox.width / 2,
			y: handleBox.y + handleBox.height / 2
		};

		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(start.x, start.y + rowHeight * 2, { steps: 4 });

		await expect(sourceRow).toHaveAttribute('data-dragging', 'true');
		await expect(targetRow).toHaveAttribute('data-drag-target', 'true');
		await expect
			.poll(() => sourceRow.evaluate((row) => row.style.getPropertyValue('--layer-drag-y')))
			.toBe(`${rowHeight * 2}px`);
		await expect
			.poll(() => middleRow.evaluate((row) => row.style.getPropertyValue('--layer-drag-y')))
			.toBe(`-${rowHeight}px`);
		await expect
			.poll(() => targetRow.evaluate((row) => row.style.getPropertyValue('--layer-drag-y')))
			.toBe(`-${rowHeight}px`);

		await page.mouse.up();

		await expect(rows.nth(0)).toHaveText(/Layer 2/);
		await expect(rows.nth(1)).toHaveText(/Layer 1/);
		await expect(rows.nth(2)).toHaveText(/Layer 3/);
	});
});

test.describe('Layer panel — activate layer on row click', () => {
	test('clicking a non-active row makes it active, and the activation is not in history', async ({
		editorPage
	}) => {
		const { page, history } = editorPage;

		await page.locator('[data-add-layer]').click();
		const rows = page.locator('[data-layer-row]');
		await expect(rows).toHaveCount(2);
		await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');

		await rows.nth(1).click();

		await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
		await expect(rows.nth(0)).not.toHaveAttribute('aria-current', 'true');

		await history.undo();
		await expect(page.locator('[data-layer-row]')).toHaveCount(1);
	});
});
