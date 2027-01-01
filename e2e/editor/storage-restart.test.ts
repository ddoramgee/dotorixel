import { chromium, expect, test } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvasHelpers, holdCompletion, waitForSessionRestored } from './fixtures';
import { readDatabase } from './read-database';

test('an identical retry survives a Chromium process restart with its PNG, Cels and sibling', async ({
	baseURL
}) => {
	const profile = await mkdtemp(join(tmpdir(), 'dotorixel-restart-'));
	const launch = () => chromium.launchPersistentContext(profile, { baseURL, headless: true });
	let context = await launch();
	try {
		const page = context.pages()[0];
		await page.goto('/editor');
		await waitForSessionRestored(page);
		const canvas = createCanvasHelpers(page);
		await canvas.clickCanvas();
		await expect
			.poll(async () => (await page.evaluate(readDatabase))?.docs[0]?.layers[0])
			.toMatchObject({ kind: 'pixel' });
		await page.getByRole('button', { name: 'New tab' }).click();
		const png = await page.evaluate(() => {
			const c = document.createElement('canvas');
			c.width = 8;
			c.height = 4;
			const ctx = c.getContext('2d')!;
			ctx.fillStyle = 'red';
			ctx.fillRect(0, 0, 8, 4);
			return c.toDataURL().split(',')[1];
		});
		const picker = page.waitForEvent('filechooser');
		await page.locator('[data-add-reference-layer]').click();
		const buffer = Buffer.from(png, 'base64');
		await (await picker).setFiles({ name: 'red.png', mimeType: 'image/png', buffer });
		const rows = page.locator('[data-layer-row]');
		await expect(rows.last()).toContainText('red.png');
		await rows.first().click();
		await page.getByRole('button', { name: 'Saved Works' }).click();
		await expect(page.getByRole('dialog')).toBeVisible();
		await page.keyboard.press('Escape');
		await page.evaluate(() => {
			const add = IDBObjectStore.prototype.add;
			IDBObjectStore.prototype.add = function (...args) {
				if (this.name !== 'documents') return add.apply(this, args);
				IDBObjectStore.prototype.add = add;
				throw new DOMException('write blocked', 'UnknownError');
			};
		});
		await canvas.clickCanvas();
		const retry = page.getByRole('button', { name: 'Retry save' });
		await expect(retry).toBeVisible();
		await holdCompletion(page);
		await retry.click();
		await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
		await expect(retry).toBeDisabled();
		const committed = (await page.evaluate(readDatabase))!;
		expect(committed.workspace.tabOrder).toHaveLength(2);
		expect(committed.workspace.activeTabIndex).toBe(1);
		const target = committed.docs.find((d) => d.id === committed.workspace.tabOrder[1])!;
		expect(target.bytes).toEqual([...buffer]);
		expect(target.layers[0]).toMatchObject({
			kind: 'reference',
			name: 'red.png',
			placement: { x: 4, y: 6, scale: 1, rotation: 0 }
		});
		for (const doc of committed.docs) {
			const layer = doc.layers.find((l) => l.kind === 'pixel')!;
			expect(layer.cels[0].pixels.filter((b) => b !== 0)).toEqual(new Uint8Array([255]));
		}
		await page.evaluate(() => window.dispatchEvent(new Event('release-write')));
		await expect(retry).toHaveCount(0);
		await context.close();
		context = await launch();
		const reopened = context.pages()[0];
		await reopened.goto('/robots.txt');
		expect(await reopened.evaluate(readDatabase)).toEqual(committed);
		await reopened.goto('/editor');
		await waitForSessionRestored(reopened);
		await expect(reopened.getByRole('tab')).toHaveCount(2);
		await expect(reopened.locator('[data-layer-row]').last()).toContainText('red.png');
		expect(await reopened.evaluate(readDatabase)).toEqual(committed);
	} finally {
		await context.close();
		await rm(profile, { recursive: true, force: true });
	}
});

test('a reference-only drawing survives two restarts beside a painted tab and accepts a new Pixel Layer', async ({ baseURL }) => {
	const profile = await mkdtemp(join(tmpdir(), 'dotorixel-underlay-'));
	const launch = () => chromium.launchPersistentContext(profile, { baseURL, headless: true });
	let context = await launch();
	try {
		let page = context.pages()[0];
		await page.goto('/editor');
		await waitForSessionRestored(page);
		await createCanvasHelpers(page).clickCanvas();
		await page.getByRole('button', { name: 'New tab' }).click();
		const picker = page.waitForEvent('filechooser');
		await page.locator('[data-add-reference-layer]').click();
		const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
		await (await picker).setFiles({ name: 'guide.png', mimeType: 'image/png', buffer });
		const rows = page.locator('[data-layer-row]');
		await expect(rows.last()).toContainText('guide.png');
		await rows.first().locator('[data-remove-layer]').click();
		await expect(rows).toHaveCount(1);
		await page.getByRole('button', { name: 'Saved Works' }).click();
		await expect(page.getByRole('dialog')).toBeVisible();
		await page.keyboard.press('Escape');
		const saved = (await page.evaluate(readDatabase))!;
		const guide = saved.docs.find(d => d.bytes)!;
		expect(guide.layers).toHaveLength(1);
		expect(guide.bytes).toEqual([...buffer]);
		expect(guide.activeLayerId).toBe(guide.layers[0].id);
		for (let restart = 0; restart < 2; restart++) {
			await context.close();
			context = await launch();
			page = context.pages()[0];
			await page.goto('/robots.txt');
			expect(await page.evaluate(readDatabase)).toEqual(saved);
			await page.goto('/editor');
			await waitForSessionRestored(page);
			await expect(page.getByRole('tab')).toHaveCount(2);
			await expect(page.locator('[data-layer-row]')).toContainText('guide.png');
			expect(await page.evaluate(readDatabase)).toEqual(saved);
		}
		await page.locator('[data-add-layer]').click();
		await expect(page.locator('[data-layer-row]')).toHaveCount(2);
		await createCanvasHelpers(page).clickCanvas();
		await expect.poll(async () => (await page.evaluate(readDatabase))?.docs.map(d =>
			d.layers.some(l => l.kind === 'pixel' && l.cels[0].pixels.includes(255))
		)).toEqual([true, true]);
	} finally {
		await context.close();
		await rm(profile, { recursive: true, force: true });
	}
});
