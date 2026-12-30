import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem, release, loadavg } from 'node:os';
import assert from 'node:assert/strict';
const dir = 'docs/research/reference-sharing/';
const browser = await chromium.launch({
	args: ['--disable-features=SpareRendererForSitePerProcess'],
});
const cdp = await browser.newBrowserCDPSession();
async function trial(mode) {
	const [variant, kind, image, count] = mode.split('-');
	const limit = 64 * 1048576,
		all = kind === 'all',
		ref = image === 'ref',
		tabs = Number(count);
	const spec = [all, ref, tabs];
	let tab = 0;
	const report = {
		mode,
		spec,
		cpu: cpus()[0].model,
		ram: totalmem(),
		os: release(),
		node: process.version,
		browser: browser.version(),
		startedAt: new Date().toISOString(),
		load: loadavg(),
		swap: execFileSync('sysctl', ['-n', 'vm.swapusage'], { encoding: 'utf8' }).trim(),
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
		report.checks.push(await ev((a) => check(a), [256, 256, false, n, db, all, ref]));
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
			tab,
			rssKiB,
			pressure,
			...(await ev(() => ({
				wasm: window.mem?.buffer.byteLength,
				js: performance.memory.usedJSHeapSize,
				saves: writes.length,
				stats: ws.tabs.map((t) => t.stats()),
			}))),
		};
		console.log(mode, tab, at, row.wasm, row.rssKiB, row.pressure);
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
			(start) =>
				writes.some((x) => x.id === ws.activeTab.documentId && x.start >= start && x.event),
			r.start,
			{ polling: 10 },
		);
		const write = await ev(
			(start) => writes.find((x) => x.id === ws.activeTab.documentId && x.start >= start),
			r.start,
		);
		assert.equal(write.event, fail ? 'abort' : 'complete');
		report.dots.push({ tab, i, ...r, write });
	}
	try {
		await p.addInitScript({ path: dir + 'probe.js' });
		await p.addInitScript((x) => (window.limit = x), limit);
		await p.route('**/*', (route) => {
			const u = new URL(route.request().url());
			return u.origin === 'http://localhost:43827'
				? route.fulfill({
						path:
							'target/ref-' +
							variant +
							'/build' +
							(u.pathname === '/editor' ? '/index.html' : u.pathname),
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
		assert.equal(report.layout.tabs.length, tabs);
		const select = async (i) => {
			tab = i;
			await ev((i) => ws.setActiveTab(i), i);
		};
		const stats = () => ev(() => ws.activeTab.stats());
		report.tabs = [];
		await sample(0);
		if (kind === 'replace' || kind === 'remove') {
			const { lifecycle } = await import('./lifecycle.mjs');
			await lifecycle({ p, ev, report, sample, ready, select, stroke, kind, variant });
			return;
		}
		for (let start = 0; start < 130; start += 10) {
			for (let i = 0; i < tabs; i++) {
				await select(i);
				for (let j = start; j < start + 10; j++) {
					await stroke(j, j === 128);
					if (j === 128) {
						await p.locator('.save-banner').waitFor();
						await checkpoint(129);
						await checkpoint(128, true);
					}
					if (j === 129) {
						await p.locator('.save-banner').waitFor({ state: 'hidden' });
						await checkpoint(130, true);
					}
					if (j === 0 || j % 5 === 4) await sample(j + 1);
				}
			}
		}
		for (let i = 0; i < tabs; i++) {
			await select(i);
			await checkpoint(130);
			const end = await stats(),
				[depth, redo, bytes, union, solo] = end;
			assert.ok(
				depth === (variant === 'deep' ? 1 : all ? 2 : 100) &&
					redo === 0 &&
					bytes <= limit &&
					union - solo === bytes,
			);
			const result = { end, undo: [], redo: [] };
			report.tabs.push(result);
			for (const action of ['undo', 'redo']) {
				for (let j = 1; j <= depth; j++) {
					const n = action === 'undo' ? 130 - j : 130 - depth + j;
					const row = await ev((a) => walk(a), [action, n]);
					const counts = await stats(),
						u = action === 'undo' ? depth - j : j;
					assert.deepEqual(counts, [u, depth - u, bytes, union, solo]);
					assert.deepEqual(row.slice(2), [u > 0, u < depth]);
					result[action].push([...row, counts]);
					if (j % 5 === 0 || j === depth) await sample(action + j);
				}
				await checkpoint(action === 'undo' ? 130 - depth : 130);
			}
			result.branch = await ev(() => {
				const t = ws.activeTab;
				t.undo();
				const before = t.stats();
				t.drawStart(0, 'mouse');
				t.drawEnd();
				const noop = t.stats();
				t.drawStart(0, 'mouse');
				t.drawCancel();
				const cancel = t.stats();
				dot(150);
				const branch = t.stats();
				const actual = t.document.cel_pixels_at(2, id(13));
				const expected = pixels(256, 256, 1, 12, false, 130);
				const base = window.allCells ? 255 * 256 : 0;
				expected.set(
					pixels(256, 256, 1, 12, false, 0).slice((base + 129) * 4, (base + 130) * 4),
					(base + 129) * 4,
				);
				expected.set(ink, (base + 150) * 4);
				if (actual.some((v, i) => v !== expected[i])) throw Error('branch pixels');
				t.undo();
				dot(129);
				return { before, noop, cancel, branch, restored: t.stats() };
			});
			const b = result.branch;
			assert.deepEqual(b.before, b.noop);
			assert.deepEqual(b.before, b.cancel);
			assert.deepEqual(b.branch, end);
			assert.deepEqual(b.restored, end);
			await checkpoint(130);
			await sample('branch');
		}
		await p.waitForFunction(
			() => writes.at(-1).event === 'complete' && performance.now() - writes.at(-1).end > 3200,
		);
		report.saves = await ev(() => writes);
		await p.reload();
		await ready();
		await sample('reload');
		assert.deepEqual(
			await ev(() => ws.tabs.map((t) => [t.documentId, t.document.width, t.document.height])),
			report.layout.tabs,
		);
		for (let i = 0; i < tabs; i++) {
			await select(i);
			await checkpoint(130);
			await checkpoint(130, true);
			assert.deepEqual((await stats()).slice(0, 3), [0, 0, 0]);
		}
		assert.equal(report.errors.length, tabs);
		for (const err of report.errors) assert.match(err, /Auto-save failed.*AbortError/);
	} catch (e) {
		report.failure = e.message;
		if (e.message !== 'resource stop') throw e;
		process.exitCode = 2;
	} finally {
		writeFileSync(dir + mode + '.json', JSON.stringify(report, null, 2) + '\n');
		await p.close();
	}
}
try {
	for (const mode of process.argv.slice(2)) {
		await trial(mode);
		if (process.exitCode) break;
	}
} finally {
	await browser.close();
}
