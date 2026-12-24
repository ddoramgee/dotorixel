import { test, expect, waitForSessionRestored } from './fixtures';
import { readStoredSession } from './stored-session';

test.describe('Onion Skin — adjacent-frame ghosts', () => {
	test('ghosts the neighbor frame while enabled, returns to background when disabled, and the toggle survives a reload', async ({
		editorPage
	}) => {
		const { page, canvas } = editorPage;

		const ruler = page.locator('[data-frame-ruler-cell]');
		const onionSkin = page.locator('[data-transport-onion-skin]');

		// Single frame: no neighbors to ghost, so the toggle shares the strip's
		// disabled convention.
		await expect(ruler).toHaveCount(1);
		await expect(onionSkin).toBeDisabled();

		// Author two frames with distinct content: frame 1 drawn at the center,
		// frame 2 blank (and active). The blank center is the background the
		// ghost must appear over — and return to.
		await canvas.clickCanvas();
		const drawn = await canvas.readPixelAtCenter();
		await page.locator('[data-add-frame]').click();
		await expect(ruler).toHaveCount(2);
		await expect(ruler.nth(1)).toHaveAttribute('aria-current', 'true');
		const background = await canvas.readPixelAtCenter();

		// Enable: the previous frame's art shows through as a ghost where only
		// the neighbor has art.
		await onionSkin.click();
		await expect(onionSkin).toHaveAttribute('aria-pressed', 'true');
		await expect
			.poll(async () => canvas.pixelEquals(await canvas.readPixelAtCenter(), background))
			.toBe(false);

		// Disable: the ghost vanishes and the center returns to the background.
		await onionSkin.click();
		await expect(onionSkin).toHaveAttribute('aria-pressed', 'false');
		await expect
			.poll(async () => canvas.pixelEquals(await canvas.readPixelAtCenter(), background))
			.toBe(true);

		await onionSkin.click();
		await expect(onionSkin).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => page.evaluate(readStoredSession)).toMatchObject({
			frames: [
				{ isActive: false, paintedPixels: [drawn] },
				{ isActive: true, paintedPixels: [] }
			],
			showOnionSkin: true
		});

		await page.reload();
		await page.getByRole('application', { name: 'Pixel art canvas' }).waitFor({ state: 'visible' });
		await waitForSessionRestored(page);

		// The toggle state was restored — and so is the ghost on the canvas.
		await expect(page.locator('[data-transport-onion-skin]')).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect
			.poll(async () => canvas.pixelEquals(await canvas.readPixelAtCenter(), background))
			.toBe(false);
	});
});
