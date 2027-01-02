import { test, expect, holdCompletion, waitForSessionRestored } from './fixtures';

import type { Page } from '@playwright/test';
import { readDatabase } from './read-database';

async function readStoredTabs(page: Page) {
	const { workspace, docs } = (await page.evaluate(readDatabase))!;
	return {
		order: workspace.tabOrder,
		docs: docs.map(({ id, saved, layers }) => {
			if (layers[0].kind !== 'pixel') throw Error('Missing paint layer');
			return { id, saved, pixels: [...layers[0].cels[0].pixels] };
		})
	};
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
			await readStoredTabs(page);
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
		const before = await readStoredTabs(page);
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
		const after = await readStoredTabs(page);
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

test('a kept tab includes a layer added while its close waits for storage', async ({ editorPage }) => {
	const { page, canvas } = editorPage;
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	await canvas.clickCanvas();
	await button('New tab').click();
	await button('Close Untitled 1').click();
	await page.locator('#save-dialog-name').fill('A');
	await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
	await button('Saved Works').click();
	await page.getByRole('button', { name: /^A\b/ }).click();
	await holdCompletion(page);
	await page.locator('[data-add-layer]').click();
	await button('Close A').click();
	await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
	await page.locator('[data-add-layer]').click();
	await expect(page.locator('[data-layer-row]')).toHaveCount(3);
	await page.evaluate(() => window.dispatchEvent(new Event('release-write')));
	await expect(button('Close A')).toHaveCount(0);
	await button('Saved Works').click();
	await page.getByRole('button', { name: /^A\b/ }).click();
	await expect(page.locator('[data-layer-row]')).toHaveCount(3);
});
