// Run from repository root after bun run wasm:build.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'vite';
import { chromium, firefox, webkit } from '@playwright/test';

const out = resolve(process.argv[2]);
const source = '/src/lib/canvas/renderer.ts';
const original = execFileSync('git', ['show', 'a66dd97:' + source.slice(1)], { encoding: 'utf8' });
const server = await createServer({
	logLevel: 'error',
	server: { host: '127.0.0.1', port: 5198, watch: null, hmr: false },
	plugins: [
		{
			name: 'checker-timing',
			enforce: 'pre',
			transform(code, id) {
				if (!id.split('?')[0].endsWith(source)) return;
				const base = id.includes('before');
				const text = base ? original : code;
				return text
					.replace(
						'ctx.clearRect(0, 0, viewportSize.width, viewportSize.height);',
						'const start = performance.now(); $&'
					)
					.replace(
						'renderCheckerboard(ctx, canvas, viewport);',
						'const before = performance.now(); $& const checker = performance.now()-before;'
					)
					.replace(
						'renderCenterGuides(ctx, canvas, viewport, centerGuideAppearance);\n\tctx.restore();',
						`$&
 (window.paints??=[]).push({ms:performance.now()-start,checker,base:${base},scale:effectivePixelSize(viewport),x:viewport.panX,y:viewport.panY,w:canvas.width,h:canvas.height});`
					);
			}
		}
	]
});
const settle = (page) =>
	page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
	);
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function editor(browser, base, fn) {
	const options = {
		viewport: { width: 1280, height: 800 },
		locale: 'en-US',
		deviceScaleFactor: 1
	};
	// WebKit's ephemeral store may reject IndexedDB Blob writes.
	const page =
		browser.browserType() === webkit
			? (await webkit.launchPersistentContext('', options)).pages()[0]
			: await browser.newPage(options);
	page.setDefaultTimeout(8000);
	const errors = [];
	function recordError(message) {
		errors.push(message);
		console.error(message);
	}
	page.on('console', (msg) => {
		if (msg.type() === 'error') recordError(msg.text());
	});
	page.on('pageerror', (e) => recordError(e.message));
	try {
		await page.route('**/camera.html', (route) =>
			route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Camera fixture</title>' })
		);
		await page.route('**/src/lib/canvas/renderer.ts*', async (route) => {
			const result = await server.transformRequest(source + (base ? '?before' : '?after'));
			await route.fulfill({ contentType: 'application/javascript', body: result.code });
		});
		await page.goto('http://127.0.0.1:5198/editor');
		await page.waitForFunction(
			() => document.documentElement.dataset.sessionState === 'restored' && window.paints?.length
		);
		assert.equal(await page.evaluate(() => window.paints.at(-1).base), base);
		const result = await fn(page);
		assert.equal(await page.evaluate(() => window.paints.at(-1).base), base);
		assert.deepEqual(errors, []);
		return result;
	} finally {
		await page.context().close();
	}
}
async function resize(page, n) {
	for (const dim of ['width', 'height']) {
		const input = page.locator('input[title="Canvas ' + dim + '"]');
		await input.fill(String(n));
		await input.press('Enter');
	}
	await page.waitForFunction((n) => window.paints.at(-1).w === n && window.paints.at(-1).h === n, n);
	// Resize preserves the old pixel size. Seed a fresh test context's stored camera
	// at the default for the new size, then restore through the real application.
	await page.waitForFunction(async (n) => {
		const db = await new Promise((resolve) => {
			const q = indexedDB.open('dotorixel');
			q.onsuccess = () => resolve(q.result);
		});
		const q = db.transaction('documents').objectStore('documents').getAll();
		const docs = await new Promise((resolve) => (q.onsuccess = () => resolve(q.result)));
		db.close();
		return docs.some((d) => d.width === n && d.height === n);
	}, n);
	const size = await page.locator('canvas.pixel-canvas').boundingBox();
	await page.goto('http://127.0.0.1:5198/camera.html');
	await page.evaluate(
		async ({ n, size }) => {
			const db = await new Promise((resolve) => {
				const q = indexedDB.open('dotorixel');
				q.onsuccess = () => resolve(q.result);
			});
			const tx = db.transaction('workspace', 'readwrite');
			const store = tx.objectStore('workspace');
			const q = store.get('current');
			q.onsuccess = () => {
				const ws = q.result;
				const pixelSize = Math.floor(512 / n);
				Object.assign(ws.viewports[ws.tabOrder[ws.activeTabIndex]], {
					pixelSize,
					zoom: 1,
					panX: Math.round((size.width - n * pixelSize) / 2),
					panY: Math.round((size.height - n * pixelSize) / 2)
				});
				store.put(ws);
			};
			await new Promise((resolve, reject) => {
				tx.oncomplete = resolve;
				tx.onabort = () => reject(tx.error);
			});
			db.close();
		},
		{ n, size }
	);
	await page.goto('http://127.0.0.1:5198/editor');
	await page.waitForFunction(
		(n) => document.documentElement.dataset.sessionState === 'restored' && window.paints?.at(-1).w === n,
		n
	);
	await settle(page);
}
async function center(page) {
	const b = await page.locator('canvas.pixel-canvas').boundingBox();
	const { x, y, w, h, scale } = await page.evaluate(() => window.paints.at(-1));
	return [
		Math.floor(b.x + (Math.max(0, x) + Math.min(b.width, x + w * scale)) / 2),
		Math.floor(b.y + (Math.max(0, y) + Math.min(b.height, y + h * scale)) / 2)
	];
}
async function speed(page) {
	const results = [];
	for (const n of [64, 256]) {
		await resize(page, n);
		const [x, y] = await center(page);
		await page.mouse.move(x - 80, y);
		await page.mouse.down();
		await settle(page);
		await page.evaluate(() => (window.paints = []));
		for (let i = 1; i <= 16; i++) await page.mouse.move(x - 80 + 10 * i, y + (i % 2) * 20);
		await settle(page);
		const samples = await page.evaluate(() => window.paints);
		assert.equal(samples.length, 16);
		results.push({ n, samples });
		await page.mouse.up();
	}
	return results;
}

async function visual(page) {
	const states = {};
	async function capture(name) {
		await settle(page);
		const state = await page.evaluate(async () => {
			const c = document.querySelector('canvas.pixel-canvas');
			const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
			const hash = await crypto.subtle.digest('SHA-256', data);
			const { scale, x, y, w, h } = window.paints.at(-1);
			return {
				scale,
				x,
				y,
				w,
				h,
				width: c.width,
				height: c.height,
				hash: Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
			};
		});
		states[name] = state;
		console.log(name, state.w, state.scale, state.x, state.y, state.hash.slice(0, 6));
	}
	await capture('start');
	await button(page, 'Toggle Grid').click();
	await capture('plain');
	for (let i = 0; i < 4; i++) await button(page, 'Zoom In').click();
	await capture('maximum');
	await button(page, 'Reset zoom to 100%').click();
	await capture('reset');
	const [x, y] = await center(page);
	await page.mouse.click(x + 4, y + 4);
	await capture('drawn');
	assert.notEqual(states.drawn.hash, states.reset.hash);
	await button(page, 'Undo').click();
	await capture('undo');
	assert.equal(states.undo.hash, states.reset.hash);
	await button(page, 'Redo').click();
	await capture('redo');
	assert.equal(states.redo.hash, states.drawn.hash);
	await page.locator('[data-add-frame]').click();
	await capture('blank');
	assert.equal(states.blank.hash, states.reset.hash);
	await page.locator('[data-transport-loop]').click();
	const play = page.locator('[data-transport-play]');
	await play.click();
	await page.locator('[data-playhead-ordinal="2"]').waitFor();
	await page.locator('[data-playhead-ordinal="1"]').waitFor();
	await page.waitForFunction(async (expected) => {
		const c = document.querySelector('canvas.pixel-canvas');
		const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
		const hash = await crypto.subtle.digest('SHA-256', d);
		return (
			Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('') === expected
		);
	}, states.drawn.hash);
	await play.click();
	await capture('paused');
	assert.equal(states.paused.hash, states.blank.hash);
	for (const n of [72, 64, 56, 256]) await resize(page, n).then(() => capture('size' + n));
	for (let i = 1; i <= 4; i++) {
		await button(page, 'Zoom In').click();
		await capture('in' + i);
	}
	await page.keyboard.down('Space');
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x - 43, y + 29, { steps: 4 });
	await page.mouse.up();
	await page.keyboard.up('Space');
	await capture('pan');
	assert.notEqual(states.pan.x, states.in4.x);
	await button(page, 'Zoom Out').click();
	await capture('out');
	await button(page, 'Toggle Grid').click();
	await capture('grid');
	await page.keyboard.press('Shift+G');
	await capture('guides');
	assert.notEqual(states.grid.hash, states.guides.hash);
	await page.getByRole('radio', { name: 'Selection', exact: true }).click();
	await page.mouse.move(x - 50, y - 50);
	await page.mouse.down();
	await page.mouse.move(x + 50, y + 50, { steps: 4 });
	await page.mouse.up();
	await page.getByTestId('selection-overlay').waitFor();
	await capture('selection');
	await page.mouse.move(5, 5);
	const shot = await page.locator('canvas.pixel-canvas').screenshot({ animations: 'disabled' });
	states.selection.overlay = createHash('sha256').update(shot).digest('hex');
	await page.keyboard.press('Escape');
	await capture('clear');
	assert.equal(states.clear.hash, states.guides.hash);
	const png = await page.evaluate(() => {
		const c = document.createElement('canvas');
		c.width = 64;
		c.height = 64;
		const ctx = c.getContext('2d');
		ctx.fillStyle = 'rgba(45,99,197,0.5)';
		ctx.fillRect(0, 0, 64, 64);
		return c.toDataURL().split(',')[1];
	});
	const chooser = page.waitForEvent('filechooser');
	await page.locator('[data-add-reference-layer]').click();
	const picker = await chooser;
	await picker.setFiles({
		name: 'study.png',
		mimeType: 'image/png',
		buffer: Buffer.from(png, 'base64')
	});
	await page.locator('[data-layer-row]').nth(1).waitFor();
	await capture('reference');
	assert.notEqual(states.reference.hash, states.clear.hash);
	return states;
}

try {
	await server.listen();
	for (const engine of [chromium, firefox, webkit]) {
		if (process.argv[3] && engine.name() !== process.argv[3]) continue;
		const browser = await engine.launch();
		try {
			console.log(engine.name(), browser.version());
			const before = await editor(browser, true, visual);
			const after = await editor(browser, false, visual);
			assert.deepEqual(after, before);
			const record = { browser: browser.version(), before, after, trials: [] };
			console.log('matched', Object.keys(before).length);
			const save = () =>
				writeFileSync(resolve(out, engine.name() + '.json'), JSON.stringify(record, null, 2) + '\n');
			save();
			if (engine === chromium) {
				for (let round = 0; round <= 6; round++) {
					for (const base of round % 2 ? [false, true] : [true, false]) {
						console.log(round, base);
						record.trials.push({ round, base, cases: await editor(browser, base, speed) });
						save();
					}
				}
			}
		} finally {
			await browser.close();
		}
	}
} finally {
	await server.close();
}
