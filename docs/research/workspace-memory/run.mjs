import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem, release, loadavg } from 'node:os';
import assert from 'node:assert/strict';
const dir = 'docs/research/workspace-memory/';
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
	let phase = 'init',
		timer,
		pid;
	const trace = [];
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
		trace,
		switches: [],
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
			phase,
			swap: execFileSync('sysctl', ['-n', 'vm.swapusage'], { encoding: 'utf8' }).trim(),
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
		pid = processInfo.filter((x) => x.type === 'renderer').map((x) => x.id);
		if (!timer)
			timer = setInterval(() => {
				try {
					const rss = Math.max(
						...execFileSync('ps', ['-o', 'rss=', '-p', pid.join(',')], { encoding: 'utf8' })
							.trim()
							.split(/\s+/)
							.map(Number),
					);
					trace.push([Date.now(), phase, rss]);
					if (rss >= 3300 * 1024) {
						report.stop = 'RSS';
						void p.close();
					}
				} catch {}
			}, 65);
		if (typeof at === 'string') console.log(mode, at, row.wasm, rssKiB, pressure);
		report.samples.push(row);
		assert.ok(
			rssKiB.length &&
				Math.max(...rssKiB) < 2700 * 1024 &&
				Number(pressure.match(/(\d+)%/)[1]) >= 22 &&
				row.wasm < 2800 * 1048576,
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

		await sample('blank');
		const add = async (i) => {
			tab = i;
			phase = 'add';
			await ev((a) => begin(a), [all, ref, i]);
			await p.waitForTimeout(120);
			await sample('add' + i);
		};
		for (let i = 0; i < tabs; i++) await add(i);
		const identities = () => ev(() => ws.tabs.map((t) => t.documentId));
		report.ids = await identities();
		assert.equal(new Set(report.ids).size, tabs);
		const select = async (i) => {
			tab = i;
			phase = 'switch';
			const result = await ev(async (i) => {
				window.art = i;
				const before = ws.activeIndex,
					start = performance.now();
				ws.setActiveTab(i);
				const sync = performance.now() - start;
				await new Promise(requestAnimationFrame);
				return [before, i, sync, performance.now() - start];
			}, i);
			report.switches.push(result);
			await sample(i);
		};
		const stats = () => ev(() => ws.tabs.map((t) => t.stats()));
		const steps = all ? 10 : 110;
		const batch = all && tabs > 1 ? 2 : 10;
		report.batch = batch;
		for (let start = 0; start < steps; start += batch) {
			for (let i = 0; i < tabs; i++) {
				await select(i);
				const before = await stats();
				for (let j = start; j < start + batch; j++) {
					phase = 'edit';
					const fail = j === steps - 1;
					await stroke(j, fail);
					if (j % 5 === 4 || all || j === 0) await sample(j + 1);
					if (fail) {
						phase = 'abort';
						await p.locator('.save-banner').waitFor();
						await checkpoint(steps);
						await checkpoint(steps - 1, true);
						await sample('failed');
						phase = 'retry';
						await p.locator('.retry-save').click();
						await p.locator('.save-banner').waitFor({ state: 'hidden' });
						assert.equal(await ev(() => writes.at(-1).event), 'complete');
						await checkpoint(steps, true);
						await sample('retried');
					}
				}
				const after = await stats();
				before.forEach((b, k) => {
					if (k !== i) assert.deepEqual(after[k], b);
				});
			}
		}
		report.full = await stats();
		report.tabs = [];
		for (let i = 0; i < tabs; i++) {
			await select(i);
			await checkpoint(steps);
			const [depth, redo, bytes, union, solo] = report.full[i];
			assert.ok(
				depth === (all ? 2 : 100) && redo === 0 && bytes <= limit && union - solo === bytes,
			);
			const result = { undo: [], redo: [] };
			report.tabs.push(result);
			for (const action of ['undo', 'redo']) {
				phase = action;
				for (let j = 1; j <= depth; j++) {
					const n = action === 'undo' ? steps - j : steps - depth + j;
					const row = await ev((a) => walk(a), [action, n]);
					const u = action === 'undo' ? depth - j : j;
					assert.deepEqual(row.slice(2), [u > 0, u < depth]);
					result[action].push(row);
					if (j % 10 === 0 || j === depth) {
						const expected = structuredClone(report.full);
						expected[i] = [u, depth - u, bytes, union, solo];
						assert.deepEqual(await stats(), expected);
						await sample(j);
					}
				}
				phase = 'check';
				await checkpoint(action === 'undo' ? steps - depth : steps);
				await sample(action + 'Check');
			}
		}
		phase = 'settle';
		await p.waitForTimeout(3300);
		report.saves = await ev(() => writes);
		await sample('saved');
		phase = 'reload';
		const start = Date.now();
		await p.reload();
		await ready();
		report.reloadMs = Date.now() - start;
		await sample('reload');
		assert.deepEqual(await identities(), report.ids);
		for (let i = 0; i < tabs; i++) {
			await select(i);
			phase = 'verify';
			await checkpoint(steps);
			await checkpoint(steps, true);
			assert.deepEqual((await stats())[i].slice(0, 3), [0, 0, 0]);
			await sample('verified');
		}
		assert.equal(report.errors.length, tabs);
		for (const err of report.errors) assert.match(err, /Auto-save failed.*AbortError/);
		phase = 'close';
		await ev(() => {
			ws.addTab();
		});
		for (let i = tabs - 1; i >= 0; i--) {
			await ev((i) => ws.closeTab(i), i);
			await p.waitForTimeout(100);
			await sample('close' + i);
		}
		await p.waitForTimeout(1200);
		await sample('idle');
		phase = 'reuse';
		await ev((a) => begin(a), [all, ref, 0]);
		await p.waitForTimeout(300);
		await sample('reuse');
	} catch (e) {
		report.failure = e.message;
		if (e.message !== 'resource stop') throw e;
		process.exitCode = 2;
	} finally {
		clearInterval(timer);
		writeFileSync(dir + mode + '.json', JSON.stringify(report) + '\n');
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
