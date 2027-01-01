import type { Page } from '@playwright/test';
import { readDatabase } from './read-database';
import { expect, holdCompletion, test, waitForSessionRestored } from './fixtures';

async function importPng(page: Page, color: string, size: number, replace = false) {
	const bytes = await page.evaluate(
		({ color, size }) => {
			const canvas = document.createElement('canvas');
			canvas.width = size;
			canvas.height = size === 8 ? 4 : size;
			const context = canvas.getContext('2d')!;
			context.fillStyle = color;
			context.fillRect(0, 0, size, size);
			return canvas.toDataURL().split(',')[1];
		},
		{ color, size }
	);
	const chooser = page.waitForEvent('filechooser');
	await page.locator('[data-add-reference-layer]').click();
	if (replace) await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click();
	const buffer = Buffer.from(bytes, 'base64');
	await (await chooser).setFiles({ name: color + '.png', mimeType: 'image/png', buffer });
	return [...buffer];
}

async function readWorkspace(page: Page) {
	const {
		workspace: { tabOrder, activeTabIndex },
		docs
	} = (await page.evaluate(readDatabase))!;
	const target = docs.find((doc) => doc.id === tabOrder[activeTabIndex])!;
	const ref = target.layers.find((layer) => layer.kind === 'reference')!;
	const pixel = target.layers.find((layer) => layer.kind === 'pixel')!;
	const pixels = pixel.cels[0].pixels;
	return {
		tabOrder,
		activeTabIndex,
		saved: target.saved,
		activeLayer: target.activeLayerId,
		layers: target.layers.map((layer) => layer.id),
		nextLayerNumber: target.nextLayerNumber,
		automaticNames: target.automaticLayerNames,
		sibling: docs.find((doc) => doc.id !== target.id),
		name: ref.name,
		placement: ref.placement,
		referenceId: ref.id,
		bytes: target.bytes,
		painted: [...pixels].flatMap((value, i) =>
			i % 4 === 3 && value ? [[...pixels.slice(i - 3, i + 1)]] : []
		)
	};
}

for (const replace of [true, false]) {
	for (const exit of ['reload', 'close']) {
		test(`${exit} before ${replace ? 'replacement' : 'import'} acknowledgement keeps the PNG and later stroke`, async ({
			editorPage
		}) => {
			const { page, canvas } = editorPage;
			await canvas.clickCanvas();
			await page.getByRole('button', { name: 'New tab' }).click();
			if (replace) {
				await importPng(page, 'red', 8);
				const rows = page.locator('[data-layer-row]');
				await expect(rows.last()).toHaveText(/red\.png/);
				await rows.first().click();
			}
			await holdCompletion(page);
			const bytes = await importPng(page, 'blue', 4, replace);
			await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
			const committed = await readWorkspace(page);
			expect(committed).toMatchObject({
				name: 'blue.png',
				bytes,
				placement: { x: 6, y: 6, scale: 1, rotation: 0 },
				activeTabIndex: 1,
				saved: false,
				painted: []
			});
			expect(committed.activeLayer).toBe(committed.referenceId);
			expect(committed.layers).toHaveLength(2);
			await expect(page.locator('[data-add-reference-layer]')).toBeDisabled();

			const context = page.context();
			let editor = page;
			await canvas.clickCanvas();
			if (exit === 'reload') {
				await page.reload();
			} else {
				const closed = page.waitForEvent('close');
				await page.close({ runBeforeUnload: true });
				await closed;
				editor = await context.newPage();
				await editor.goto('/editor');
			}
			await waitForSessionRestored(editor);
			const reopened = await readWorkspace(editor);
			expect(reopened.painted).toEqual([[0, 0, 0, 255]]);
			expect(reopened.name).toBe('blue.png');
			expect(reopened).toEqual({ ...committed, painted: reopened.painted });
			await expect(editor.locator('[data-layer-row]').last()).toHaveText(/blue\.png/);
			await expect(editor.locator('[data-layer-row]').last()).toHaveAttribute('aria-current', 'true');
			await editor.getByRole('button', { name: 'Zoom In', exact: true }).click();
			await editor.getByRole('button', { name: 'Saved Works' }).click();
			await expect(editor.getByRole('dialog')).toBeVisible();
			expect(await readWorkspace(editor)).toEqual(reopened);
		});
	}
}

test('releasing a replacement after overlapping exits publishes one reversible step', async ({
	editorPage
}) => {
	const { page, canvas, history } = editorPage;
	const rows = page.locator('[data-layer-row]');
	await importPng(page, 'red', 16);
	await expect(rows.last()).toHaveText(/red\.png/);
	await rows.first().click();
	await holdCompletion(page);
	await importPng(page, 'blue', 4, true);
	await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
	await canvas.clickCanvas();
	await page.evaluate(() => {
		window.dispatchEvent(new Event('beforeunload'));
		window.dispatchEvent(new Event('beforeunload'));
	});
	const beforeRelease = await readWorkspace(page);
	expect(beforeRelease.name).toBe('blue.png');
	expect(beforeRelease.painted).toEqual([[0, 0, 0, 255]]);
	await page.evaluate(() => window.dispatchEvent(new Event('release-write')));
	await expect(rows.last()).toHaveText(/blue\.png/);
	await history.undo();
	await expect(rows.last()).toHaveText(/red\.png/);
	await expect.poll(() => canvas.readPixelAtCenter()).toEqual({ r: 0, g: 0, b: 0, a: 255 });
	await history.undo();
	await expect.poll(() => canvas.readPixelAtCenter()).not.toEqual({ r: 0, g: 0, b: 0, a: 255 });
	await history.redo();
	await history.redo();
	await expect(rows.last()).toHaveText(/blue\.png/);
	await page.reload();
	await waitForSessionRestored(page);
	expect(await readWorkspace(page)).toEqual(beforeRelease);
});

test('aborting replacement and recovery keeps the original through retry and reload', async ({
	editorPage
}) => {
	const { page, canvas, history } = editorPage;
	const bytes = await importPng(page, 'red', 16);
	const rows = page.locator('[data-layer-row]');
	await expect(rows.last()).toHaveText(/red\.png/);
	await rows.first().click();
	await canvas.clickCanvas();
	await history.undo();
	await page.evaluate(() => {
		let remaining = 2;
		const commit = IDBTransaction.prototype.commit;
		IDBTransaction.prototype.commit = function () {
			if (!this.objectStoreNames.contains('documents')) return commit.call(this);
			if (--remaining === 0) IDBTransaction.prototype.commit = commit;
			this.abort();
		};
	});
	await importPng(page, 'blue', 4, true);
	await expect(
		page.getByRole('alert').filter({ hasText: 'could not save the Reference Layer' })
	).toBeVisible();
	const retry = page.getByRole('button', { name: 'Retry save' });
	await retry.click();
	await expect(retry).toHaveCount(0);
	await history.redo();
	await page.reload();
	await waitForSessionRestored(page);
	expect(await readWorkspace(page)).toMatchObject({
		name: 'red.png',
		bytes,
		painted: [[0, 0, 0, 255]]
	});
});

test('closing before the database reports the import retains a live stroke and a new tab', async ({
	editorPage
}) => {
	const { page, canvas } = editorPage;
	const context = page.context();
	await importPng(page, 'red', 16);
	await expect(page.locator('[data-layer-row]').last()).toHaveText(/red\.png/);
	await page.locator('[data-layer-row]').first().click();
	await page.evaluate(() => {
		// Gate the real event at the database, before even the storage observer
		// knows the outcome. The normal holdCompletion gates only its delivery
		// to the transaction handlers.
		const transaction = IDBDatabase.prototype.transaction;
		IDBDatabase.prototype.transaction = function (...args) {
			const tx = transaction.apply(this, args);
			if (tx.mode !== 'readwrite') return tx;
			IDBDatabase.prototype.transaction = transaction;
			this.addEventListener(
				'complete',
				function hold(this: IDBDatabase, event) {
					if (event.target !== tx || event.eventPhase !== Event.CAPTURING_PHASE) return;
					event.stopImmediatePropagation();
					document.documentElement.dataset.writeHeld = 'yes';
					this.removeEventListener('complete', hold, true);
				},
				true
			);
			return tx;
		};
	});
	const bytes = await importPng(page, 'blue', 4, true);
	await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
	const committed = await readWorkspace(page);
	expect(committed.bytes).toEqual(bytes);
	await expect(page.locator('[data-add-reference-layer]')).toBeDisabled();

	await page.getByRole('button', { name: 'New tab' }).click();
	await canvas.clickCanvas();
	await page.getByRole('tab').first().click();
	await page.getByRole('button', { name: 'Zoom In', exact: true }).click();
	await expect(page.locator('[data-layer-row]').first()).toHaveAttribute('aria-current', 'true');
	const box = (await canvas.canvasLocator.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2 + 15, box.y + box.height / 2 + 15);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 15);
	await expect.poll(() => canvas.readPixelAtCenter()).toEqual({ r: 0, g: 0, b: 0, a: 255 });
	// The departing page must not need another read callback to submit edits.
	await page.evaluate(() => {
		const get = IDBObjectStore.prototype.get;
		IDBObjectStore.prototype.get = function (...args) {
			const request = get.apply(this, args);
			request.addEventListener('success', (event) => event.stopImmediatePropagation());
			return request;
		};
	});
	const closed = page.waitForEvent('close');
	await page.close({ runBeforeUnload: true });
	await closed;

	const reopened = await context.newPage();
	await reopened.goto('/editor');
	await waitForSessionRestored(reopened);
	await expect(reopened.getByRole('tab')).toHaveText(['Untitled 1', 'Untitled 2']);
	await expect(reopened.locator('[data-layer-row]').last()).toHaveText(/blue\.png/);
	// Round-trip the restored tab through a normal editor save. Only the new
	// page can supply these pixels after the original page has closed.
	await reopened.getByRole('button', { name: 'Zoom In', exact: true }).click();
	await reopened.getByRole('button', { name: 'Saved Works' }).click();
	await expect(reopened.getByRole('dialog')).toBeVisible();
	const restored = await readWorkspace(reopened);
	expect(restored).toMatchObject({
		activeTabIndex: 0,
		activeLayer: committed.referenceId,
		bytes,
		placement: committed.placement,
		painted: [
			[0, 0, 0, 255],
			[0, 0, 0, 255]
		]
	});
	const sibling = restored.sibling!.layers[0];
	expect(sibling.kind === 'pixel' && sibling.cels[0].pixels.some((value) => value > 0)).toBe(true);
});

test('quota failure rejects the import and retry saves only the live tab', async ({ editorPage }) => {
	const { page } = editorPage;
	const cdp = await page.context().newCDPSession(page);
	const origin = new URL(page.url()).origin;
	await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 });
	try {
		await importPng(page, 'blue', 4);
		await expect(
			page.getByRole('alert').filter({ hasText: 'could not save the Reference Layer' })
		).toBeVisible();
		await expect(page.getByRole('alert').filter({ hasText: 'Storage is full' })).toBeVisible();
	} finally {
		await cdp.send('Storage.overrideQuotaForOrigin', { origin });
	}
	const retry = page.getByRole('button', { name: 'Retry save' });
	await retry.click();
	await expect(retry).toHaveCount(0);
	await page.reload();
	await waitForSessionRestored(page);
	await expect(page.locator('[data-layer-row]')).toHaveCount(1);
	await expect(page.locator('[data-layer-row]')).toHaveText(/Layer 1/);
});

test('redo during an unacknowledged import survives immediate close with the new PNG', async ({
	editorPage
}) => {
	const { page, canvas, history } = editorPage;
	const context = page.context();
	const black = { r: 0, g: 0, b: 0, a: 255 };
	await canvas.clickCanvas();
	await page.getByRole('button', { name: 'Saved Works' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');
	const [saved] = (await page.evaluate(readDatabase))!.docs;
	const layer = saved.layers[0];
	if (layer.kind !== 'pixel') throw Error('Expected a painted Pixel Layer');
	const savedPixels = layer.cels[0].pixels;
	expect([...savedPixels].filter((v) => v !== 0)).toEqual([255]);
	await history.undo();
	await expect.poll(() => canvas.readPixelAtCenter()).not.toEqual(black);
	await holdCompletion(page);
	const bytes = await importPng(page, 'blue', 4);
	await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
	expect(await readWorkspace(page)).toMatchObject({ bytes, painted: [] });
	await expect(page.locator('[data-add-reference-layer]')).toBeDisabled();
	await history.redo();
	await expect.poll(() => canvas.readPixelAtCenter()).toEqual(black);
	const closed = page.waitForEvent('close');
	await page.close({ runBeforeUnload: true });
	await closed;
	const reopened = await context.newPage();
	await reopened.goto('/editor');
	await waitForSessionRestored(reopened);
	await expect(reopened.locator('[data-layer-row]').last()).toHaveText(/blue\.png/);
	expect(await readWorkspace(reopened)).toMatchObject({
		bytes, name: 'blue.png', painted: [[0, 0, 0, 255]]
	});
	const [doc] = (await reopened.evaluate(readDatabase))!.docs;
	const restored = doc.layers.find((l) => l.kind === 'pixel')!;
	expect(restored.cels[0].pixels).toEqual(savedPixels);
});

for (const fault of ['Cel', 'receipt', 'proof', 'lifetime'] as const) {
	test(`independent reader rejects a damaged ${fault} after a conditional import`, async ({ editorPage }) => {
		const { page, canvas } = editorPage;
		await holdCompletion(page);
		const bytes = await importPng(page, 'blue', 4);
		await page.waitForFunction(() => document.documentElement.dataset.writeHeld === 'yes');
		await canvas.clickCanvas();
		await page.evaluate(() => window.dispatchEvent(new Event('beforeunload')));
		expect(await readWorkspace(page)).toMatchObject({ bytes, painted: [[0, 0, 0, 255]] });
		await page.evaluate(async (fault) => {
			const open = indexedDB.open('dotorixel-studio');
			await new Promise<void>((resolve, reject) => {
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const tx = open.result.transaction(['documents', 'workspace', 'imports', 'cels'], 'readwrite');
					open.result.close();
					tx.oncomplete = () => resolve();
					tx.onabort = () => reject(tx.error);
					const rows = tx.objectStore('documents').getAll();
					rows.onsuccess = () => {
						const row = rows.result.find((r) => r.conditional);
						if (!row) return tx.abort();
						const { life, conditional } = row;
						if (fault === 'lifetime') {
							conditional.sourceLife = 'foreign';
							tx.objectStore('documents').put(row);
							return;
						}
						const store = tx.objectStore(fault === 'Cel' ? 'cels' : fault === 'receipt' ? 'imports' : 'workspace');
						const get = store.get(fault === 'Cel' ? [life, row.layers[0].cels[0].key]
							: fault === 'receipt' ? [life, conditional.key] : 'import/' + life + '/' + conditional.key);
						get.onsuccess = () => {
							if (!get.result) return tx.abort();
							if (fault === 'Cel') get.result.pixels[0] ^= 1;
							else get.result.layerId = 'foreign';
							store.put(get.result);
						};
					};
				};
			});
		}, fault);
		await expect(page.evaluate(readDatabase)).rejects.toThrow(fault === 'Cel' ? 'Cel' : 'import');
	});
}

test('switching Recovery comparisons redraws the new work and ignores an old decode failure', async ({
	editorPage
}) => {
	const { page } = editorPage;
	const add = page.getByRole('button', { name: 'New tab' });
	await add.click();
	await add.click();
	await page.getByRole('button', { name: 'Saved Works' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');
	const peer = await page.context().newPage();
	await peer.goto('/editor');
	await waitForSessionRestored(peer);
	await expect(peer.getByRole('tab')).toHaveCount(3);
	for (const n of [3, 2]) {
		await peer.getByRole('button', { name: 'Close Untitled ' + n }).click();
		await expect(peer.getByRole('tab')).toHaveCount(n - 1);
	}
	await peer.getByRole('button', { name: 'Saved Works' }).click();
	await expect(peer.getByRole('dialog')).toBeVisible();
	await peer.close();
	await importPng(page, 'red', 16);
	await expect(page.locator('[data-layer-row]').last()).toHaveText(/red\.png/);
	await page.getByRole('tab').nth(1).click();
	await importPng(page, 'blue', 16);
	await expect(page.locator('[data-layer-row]').last()).toHaveText(/blue\.png/);
	await page.reload();
	await waitForSessionRestored(page);
	await page.getByRole('button', { name: /My Works · Recovery \(2\)/ }).click();
	const dialog = page.getByRole('dialog');
	const compare = (n: number) => dialog.getByRole('button', { name: new RegExp('Compare .*Untitled ' + n) }).click();
	const back = () => dialog.getByRole('button', { name: 'Back', exact: true }).click();
	const pixel = () => dialog.locator('canvas').evaluate((c: HTMLCanvasElement) =>
		[...c.getContext('2d')!.getImageData(8, 8, 1, 1).data]);
	await compare(3);
	await expect.poll(pixel).toEqual([255, 0, 0, 255]);
	const old = await dialog.locator('canvas').elementHandle();
	await back();
	await compare(2);
	await expect.poll(pixel).toEqual([0, 0, 255, 255]);
	expect(await old!.evaluate((c) => c.isConnected)).toBe(false);
	await back();
	await page.evaluate(() => {
		const decode = window.createImageBitmap;
		window.createImageBitmap = () => new Promise<ImageBitmap>((_, reject) => {
			window.createImageBitmap = decode;
			document.documentElement.dataset.previewHeld = 'yes';
			window.addEventListener('reject-preview', () => reject(Error('late failure')), { once: true });
		});
	});
	await compare(3);
	await page.waitForFunction(() => document.documentElement.dataset.previewHeld === 'yes');
	await back();
	await compare(2);
	await expect.poll(pixel).toEqual([0, 0, 255, 255]);
	await page.evaluate(() => window.dispatchEvent(new Event('reject-preview')));
	await expect(dialog.getByRole('button', { name: 'Save and open copy' })).toBeEnabled();
	await expect(dialog.getByRole('alert')).toHaveCount(0);
	const toggle = dialog.getByRole('button', { name: 'With Reference Layer' });
	await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await expect.poll(pixel).toEqual([0, 0, 0, 0]);
});
