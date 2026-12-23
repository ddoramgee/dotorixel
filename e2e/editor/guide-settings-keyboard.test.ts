import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

type Layout = 'sheet' | 'popover';

/** Everything an editing shortcut could change behind the settings. */
function readEditorState(page: Page) {
	return page.evaluate(() => {
		const selection = document.querySelector('[data-testid="selection-overlay"]');
		const { x, y, width, height } = selection?.getBoundingClientRect() ?? new DOMRect();
		return {
			picture: document.querySelector<HTMLCanvasElement>('canvas.pixel-canvas')!.toDataURL(),
			selection: selection && [x, y, width, height].map(Math.round).join(),
			tool: document.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('aria-label')
		};
	});
}

/** Page position and cell size of the 16×16 artwork, which must be fully visible. */
function readArtworkBox(page: Page) {
	return page.evaluate(() => {
		const canvas = document.querySelector<HTMLCanvasElement>('canvas.pixel-canvas')!;
		const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
		const drawn = Array.from({ length: canvas.width * canvas.height }, (_, i) => i).filter(
			(i) => data[i * 4 + 3] > 0
		);
		const { left, top, width } = canvas.getBoundingClientRect();
		const scale = width / canvas.width;
		const [first, last] = [drawn[0], drawn[drawn.length - 1]];
		const artLeft = first % canvas.width;
		return {
			left: left + artLeft * scale,
			top: top + Math.floor(first / canvas.width) * scale,
			cellSize: (((last % canvas.width) - artLeft + 1) / 16) * scale
		};
	});
}

async function dragCells(page: Page, from: [number, number], to: [number, number]) {
	const { left, top, cellSize } = await readArtworkBox(page);
	const at = ([column, row]: [number, number]) =>
		[left + (column + 0.5) * cellSize, top + (row + 0.5) * cellSize] as const;
	await page.mouse.move(...at(from));
	await page.mouse.down();
	await page.mouse.move(...at(to), { steps: 5 });
	await page.mouse.up();
	// Let the frame render before reading the canvas.
	await page.waitForTimeout(100);
}

async function selectTool(page: Page, name: string) {
	await page.getByRole('radio', { name, exact: true }).click();
}

/**
 * Leaves a selection with a stroke inside it as the last edit, and one undone
 * stroke that redo would bring back. Returns the state one undo step earlier.
 */
async function drawSelectedArtwork(page: Page) {
	await selectTool(page, 'Selection');
	await dragCells(page, [2, 3], [10, 9]);
	const beforeLastStroke = await readEditorState(page);
	await selectTool(page, 'Pencil');
	await dragCells(page, [4, 5], [7, 5]);
	await dragCells(page, [4, 7], [7, 7]);
	await page.keyboard.press('ControlOrMeta+z');
	await page.waitForTimeout(100);
	return beforeLastStroke;
}

const settingsDialog = (page: Page) =>
	page.getByRole('dialog', { name: /^(Display settings|Center guides)$/ });

async function openGuideSettings(page: Page, layout: Layout) {
	if (layout === 'popover') {
		await page.getByRole('button', { name: 'Guide settings' }).click();
	} else {
		const box = (await page.getByRole('button', { name: 'Toggle Center Guides' }).boundingBox())!;
		const client = await page.context().newCDPSession(page);
		const touchPoints = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
		await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
		await settingsDialog(page).waitFor();
		await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	}
	await expect(settingsDialog(page)).toBeVisible();
}

for (const layout of ['sheet', 'popover'] as const) {
	test.describe(`Guide settings keyboard — ${layout}`, () => {
		test.use(
			layout === 'sheet'
				? { viewport: { width: 390, height: 844 }, hasTouch: true }
				: { viewport: { width: 1280, height: 900 } }
		);

		test.beforeEach(async ({ editorPage }) => {
			// A new tab fits its artwork to the canvas area.
			await editorPage.page.getByRole('button', { name: 'New tab' }).click();
		});

		for (const focus of ['just opened', 'switch focused'] as const) {
			for (const [group, keys] of [
				['clear', ['Delete', 'Backspace']],
				['undo', ['Control+z', 'Meta+z']],
				['redo', ['Control+y', 'Control+Shift+z', 'Meta+Shift+z']],
				['other', ['Control+x', 'Control+v', 'ArrowRight', 'Shift+ArrowDown', 'e', 'x']]
			] as const) {
				test(`${group} keys leave the artwork alone, ${focus}`, async ({ editorPage }) => {
					const { page } = editorPage;
					const undone = await drawSelectedArtwork(page);
					const before = await readEditorState(page);
					expect(before.selection).not.toBeNull();
					expect(before.picture).not.toBe(undone.picture);

					await openGuideSettings(page, layout);
					if (focus === 'switch focused') {
						await settingsDialog(page).getByRole('switch').last().focus();
					}
					for (const key of keys) {
						await page.keyboard.press(key);
						await page.waitForTimeout(100);
						expect(await readEditorState(page), key).toEqual(before);
					}
					await page.keyboard.press('Escape');
					await expect(settingsDialog(page)).toHaveCount(0);
					expect(await readEditorState(page)).toEqual(before);

					// Shortcuts are back, and undo steps from an untouched history.
					await page.keyboard.press('ControlOrMeta+z');
					await expect
						.poll(async () => (await readEditorState(page)).picture)
						.toBe(undone.picture);
					await page.keyboard.press('ControlOrMeta+Shift+z');
					await expect
						.poll(async () => (await readEditorState(page)).picture)
						.toBe(before.picture);
					await page.keyboard.press('Delete');
					await expect
						.poll(async () => (await readEditorState(page)).picture)
						.toBe(undone.picture);
				});
			}
		}

		test('G and Shift+G still toggle the grid and guides', async ({ editorPage }) => {
			const { page } = editorPage;
			await openGuideSettings(page, layout);
			const guides = settingsDialog(page).getByRole('switch').last();
			const grid = page.getByRole('button', { name: 'Toggle Grid', includeHidden: true });
			const gridBefore = await grid.getAttribute('aria-pressed');

			await page.keyboard.press('Shift+G');
			await expect(guides).toBeChecked();
			await guides.focus();
			await page.keyboard.press('g');
			await expect(grid).not.toHaveAttribute('aria-pressed', gridBefore!);
			await page.keyboard.press('Space');
			await expect(guides).not.toBeChecked();
		});

		test('the hex field keeps native text editing', async ({ editorPage }) => {
			const { page } = editorPage;
			await drawSelectedArtwork(page);
			const before = await readEditorState(page);
			await openGuideSettings(page, layout);
			const hex = settingsDialog(page).getByRole('textbox', { name: 'Line color hex code' });

			await hex.click();
			await page.keyboard.press('ControlOrMeta+a');
			await page.keyboard.type('#FF8800');
			await expect(hex).toHaveValue('#FF8800');
			await page.keyboard.press('Backspace');
			await page.keyboard.press('ArrowLeft');
			await page.keyboard.press('Delete');
			await expect(hex).toHaveValue('#FF88');
			await page.keyboard.press('ControlOrMeta+z');
			await expect(hex).toHaveValue('#FF880');
			await page.keyboard.press('Escape');

			await expect(settingsDialog(page)).toHaveCount(0);
			expect(await readEditorState(page)).toEqual(before);
		});

		test('modifiers held across opening or closing do not stick', async ({ editorPage }) => {
			const { page } = editorPage;
			await selectTool(page, 'Rectangle');
			const blank = await readEditorState(page);
			await dragCells(page, [3, 3], [9, 6]);
			const drawn = await readEditorState(page);
			expect(drawn.picture).not.toBe(blank.picture);

			for (const modifier of ['Shift', 'Alt', 'Space']) {
				for (const pressed of ['before opening', 'while open']) {
					await page.keyboard.press('ControlOrMeta+z');
					await expect.poll(() => readEditorState(page)).toEqual(blank);
					await page.locator('canvas.pixel-canvas').focus();

					if (pressed === 'before opening') await page.keyboard.down(modifier);
					await openGuideSettings(page, layout);
					if (pressed === 'before opening') await page.keyboard.up(modifier);
					else await page.keyboard.down(modifier);
					await page.keyboard.press('Escape');
					if (pressed === 'while open') await page.keyboard.up(modifier);
					await expect(settingsDialog(page)).toHaveCount(0);

					await dragCells(page, [3, 3], [9, 6]);
					expect(await readEditorState(page), `${modifier} ${pressed}`).toEqual(drawn);
				}
			}
		});
	});
}

test.describe('Guide settings keyboard — popover focus elsewhere', () => {
	test('editing shortcuts keep working while another control has focus', async ({ editorPage }) => {
		const { page } = editorPage;
		await page.getByRole('button', { name: 'New tab' }).click();
		const undone = await drawSelectedArtwork(page);
		await openGuideSettings(page, 'popover');
		await page.getByRole('button', { name: 'Toggle Grid' }).focus();

		await page.keyboard.press('ControlOrMeta+z');

		await expect.poll(async () => (await readEditorState(page)).picture).toBe(undone.picture);
		await expect(settingsDialog(page)).toBeVisible();
	});
});
