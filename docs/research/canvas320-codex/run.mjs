import { geometry, control } from './geometry.mjs';
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem, release } from 'node:os';
import assert from 'node:assert/strict';
const dir = 'docs/research/canvas320-codex/';
const browser = await chromium.launch({
	args: ['--disable-features=SpareRendererForSitePerProcess'],
});
const cdp = await browser.newBrowserCDPSession();
async function trial(mode) {
	const w = mode.includes('320') ? 320 : 256,
		h = w === 320 ? 180 : 256,
		mixed = mode.includes('mixed');
	const spec = [w, h, mixed];
	const report = {
		mode,
		spec,
		cpu: cpus()[0].model,
		ram: totalmem(),
		os: release(),
		node: process.version,
		browser: browser.version(),
		samples: [],
		checks: [],
		errors: [],
		dots: [],
	};
	const p = await browser.newPage({ viewport: { width: 768, height: 768 } });
	p.setDefaultTimeout(12000);
	p.on('pageerror', (e) => report.errors.push(e.message));
	p.on('console', (e) => {
		if (e.type() === 'error') report.errors.push(e.text().slice(0, 150));
	});
	const ev = (fn, arg) => p.evaluate(fn, arg);
	async function ready() {
		await p.waitForFunction(
			() =>
				document.documentElement.dataset.sessionState === 'restored' &&
				window.ws &&
				document.querySelector('.pixel-canvas'),
		);
	}
	const checkpoint = async (n, db = false) =>
		report.checks.push(await ev((a) => check(a), [...spec, n, db]));
	async function sample(at) {
		const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
		const rssKiB = processInfo
			.filter((x) => x.type === 'renderer')
			.map((x) => Number(execFileSync('ps', ['-o', 'rss=', '-p', String(x.id)])));
		const pressure = execFileSync('memory_pressure', ['-Q'], { encoding: 'utf8' })
			.trim()
			.split('\n')
			.at(-1);
		const row = {
			at,
			rssKiB,
			pressure,
			...(await ev(() => ({
				wasm: window.mem?.buffer.byteLength,
				js: performance.memory.usedJSHeapSize,
				saves: writes.length,
			}))),
		};
		console.log(mode, row);
		report.samples.push(row);
		assert.ok(
			rssKiB.length &&
				Math.max(...rssKiB) < 3300 * 1024 &&
				Number(pressure.match(/(\d+)%/)[1]) >= 15 &&
				row.wasm < 3400 * 1048576,
			'resource stop',
		);
	}
	async function stroke(i, fail = false) {
		const r = await ev(
			([i, fail]) => {
				window.failNext = fail;
				return dot(i);
			},
			[i, fail],
		);
		await p.waitForFunction(
			(start) => writes.some((x) => x.id.endsWith('999') && x.start >= start && x.event),
			r.start,
			{ polling: 10 },
		);
		const write = await ev(
			(start) => writes.find((x) => x.id.endsWith('999') && x.start >= start),
			r.start,
		);
		assert.equal(write.event, fail ? 'abort' : 'complete');
		report.dots.push({ i, ...r, write });
	}
	try {
		await p.addInitScript({ path: dir + 'probe.js' });
		let legacy = false;
		await p.route('**/*', (route) => {
			const u = new URL(route.request().url());
			if (legacy && u.pathname.endsWith('.wasm'))
				return route.fulfill({ path: 'target/canvas320/wasm/legacy/dotorixel_wasm_bg.wasm' });
			return u.origin === 'http://localhost:43827'
				? route.fulfill({
						path:
							'target/canvas320/build' + (u.pathname === '/editor' ? '/index.html' : u.pathname),
					})
				: route.fulfill({ body: '', contentType: 'text/css' });
		});
		await p.goto('http://localhost:43827/editor');
		await ready();
		await ev((a) => begin(a), spec);
		await p.waitForTimeout(200);
		report.layout = await ev(() => ({
			vp: { ...ws.activeTab.viewport },
			size: { ...ws.activeTab.viewportSize },
			tabs: ws.tabs.map((t) => [t.documentId, t.document.width, t.document.height]),
			canvas: [...document.querySelectorAll('canvas')].map((c) => [c.className, c.width, c.height]),
		}));
		await sample(0);
		await checkpoint(0);
		if (mode === 'geometry') return await geometry(p, report, ev, checkpoint, sample);
		if (mode === 'control') return await control(p, report, ev, checkpoint);
		await stroke(0);
		await checkpoint(1);
		await checkpoint(1, true);
		if (mode.startsWith('legacy')) {
			legacy = true;
			await p.reload();
			await p.waitForFunction(() =>
				['restored', 'failed'].includes(document.documentElement.dataset.sessionState),
			);
			await p.waitForTimeout(500);
			report.legacy = await ev(() => ({
				state: document.documentElement.dataset.sessionState,
				alert: document.querySelector('[role=alert]')?.innerText,
				recovery: [...document.querySelectorAll('fieldset legend')].map((x) => x.innerText),
				writes: writes.length,
			}));
			if (report.legacy.state === 'restored') await checkpoint(1);
			legacy = false;
			await p.reload();
			await ready();
			await checkpoint(1, true);
			await checkpoint(1);
			report.tabIds = await ev(() => ws.tabs.map((t) => t.documentId));
			assert.deepEqual(
				report.tabIds,
				report.layout.tabs.map((x) => x[0]),
			);
			return;
		}
		const depth = mode.startsWith('full') ? 100 : 10;

		for (let i = 1; i < 128; i++) {
			await stroke(i);
			if (
				[5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100, 105, 110, 115, 120, 125, 128].includes(
					i + 1,
				)
			)
				await sample(i + 1);
		}
		await checkpoint(128);
		await checkpoint(128, true);
		await stroke(128, true);
		await p.locator('.save-banner').waitFor();
		await checkpoint(129);
		await checkpoint(128, true);
		await stroke(129);
		await p.locator('.save-banner').waitFor({ state: 'hidden' });
		await checkpoint(130, true);
		await sample(130);
		for (const action of ['undo', 'redo']) {
			report[action] = [];
			for (let j = 1; j <= depth; j++) {
				const n = action === 'undo' ? 130 - j : 130 - depth + j;
				const row = await ev((a) => walk(a), [action, n]);
				report[action].push(row);
				assert.equal(row[action === 'undo' ? 2 : 3], j < (action === 'undo' ? 100 : depth));
				if (j % 25 === 0 || j === depth) await sample(action + j);
			}
			await checkpoint(action === 'undo' ? 130 - depth : 130);
		}
		await p.waitForFunction(
			() => writes.at(-1).event === 'complete' && performance.now() - writes.at(-1).end > 3200,
		);
		await checkpoint(130, true);
		report.saves = await ev(() => writes);
		const start = performance.now();
		await p.reload();
		await ready();
		report.reloadMs = performance.now() - start;
		await sample('reload');
		await checkpoint(130);
		await checkpoint(130, true);
		report.restored = await ev(() => ({
			tabs: ws.tabs.map((t) => [t.documentId, t.document.width, t.document.height]),
			index: ws.activeIndex,
		}));
		assert.deepEqual(report.restored.tabs, report.layout.tabs);
		assert.equal(report.restored.index, 2);
		assert.equal(report.checks.at(-1).undo, false);
		assert.equal(report.checks.at(-1).redo, false);
		await p.setViewportSize({ width: 1440, height: 960 });
		await p.locator('[aria-label="Close History"]').click();
		await p.getByRole('button', { name: 'Save', exact: true }).click();
		await p.waitForFunction(() => ws.tabs.length === 2);
		await p.locator('[aria-label="Saved Works"]').click();
		const thumb = p.locator('canvas.card-thumb');
		await thumb.waitFor();
		report.thumb = await thumb.evaluate((c) => [
			c.width,
			c.height,
			c
				.getContext('2d')
				.getImageData(0, 0, c.width, c.height)
				.data.some((x) => x !== 0),
		]);
		await thumb.click();
		await p.waitForFunction(() => ws.tabs.length === 3);
		await checkpoint(130);
	} catch (e) {
		report.failure = e.message;
		throw e;
	} finally {
		writeFileSync(dir + mode + '.json', JSON.stringify(report, null, 2) + '\n');
		await p.close();
	}
}
try {
	for (const mode of process.argv.slice(2)) await trial(mode);
} finally {
	await browser.close();
}
