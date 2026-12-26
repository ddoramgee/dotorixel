import { test, expect } from './fixtures';

test('automatic names follow the display language after reopening', async ({ page }) => {
	await page.goto('/ko/editor');
	const rows = page.locator('[data-layer-row]');
	await expect(rows.first()).toContainText('레이어 1');
	await page.locator('[data-add-layer]').click();
	await expect(rows.first()).toContainText('레이어 2');
	await expect(page.getByRole('button', { name: '레이어 2 숨기기', exact: true })).toBeVisible();
	await expect(page.getByText('제목 없음 1', { exact: true })).toBeVisible();
	await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'ja'));
	await page.goto('/ja/editor');
	await expect(rows.first()).toContainText('レイヤー 2');
	await expect(rows.last()).toContainText('レイヤー 1');
	await expect(page.getByText('無題 1', { exact: true })).toBeVisible();
});

for (const edited of [false, true]) {
	test(`saved title follows input intent (edited: ${edited})`, async ({ editorPage }) => {
		const { canvas, page } = editorPage;
		await canvas.clickCanvas();
		await page.getByRole('button', { name: 'New tab' }).click();
		await page.getByRole('button', { name: 'Close Untitled 1' }).click();
		const input = page.locator('#save-dialog-name');
		await expect(input).toHaveValue('Untitled 1');
		if (edited) {
			await input.clear();
			await input.fill('Untitled 1');
		}
		await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
		await expect(input).toBeHidden();
		await page.evaluate(() => localStorage.setItem('PARAGLIDE_LOCALE', 'ko'));
		await page.goto('/ko/editor');
		await page.getByRole('button', { name: '저장된 작업' }).click();
		const title = edited ? 'Untitled 1' : '제목 없음 1';
		await page.getByText(title, { exact: true }).click();
		await expect(page.getByRole('tab', { selected: true })).toContainText(title);
		await expect(page.getByRole('button', { name: title + ' 닫기' })).toBeVisible();
	});
}
