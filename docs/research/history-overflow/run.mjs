import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem, release, loadavg } from 'node:os';
import assert from 'node:assert/strict';
const dir = 'docs/research/history-overflow/';
const browser = await chromium.launch({
	args: ['--disable-features=SpareRendererForSitePerProcess'],
});
const cdp = await browser.newBrowserCDPSession();
async function trial(mode) {
	const tabs = 2, spec = [false, true, tabs], oversized = mode === 'over' || mode === 'retry';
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
		if (e.type() === 'error')
			report.errors.push(e.text().slice(0, 150));
	});
	const ev = (fn, arg) => p.evaluate(fn, arg);
	async function ready() {
		await p.waitForFunction(() => document.documentElement.dataset.sessionState === 'restored' &&
			window.ws &&
			document.querySelector('.pixel-canvas'));
	}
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
		assert.ok(rssKiB.length &&
			Math.max(...rssKiB) < 3300 * 1024 &&
			Number(pressure.match(/(\d+)%/)[1]) >= 15 &&
			row.wasm < 3400 * 1048576, 'resource stop');
	}
	async function stroke(i, fail = false) {
		const r = await ev(([i, fail]) => {
			window.failNext = fail;
			return dot(i);
		}, [i, fail]);
		await p.waitForFunction((start) => writes.some((x) => x.id === ws.activeTab.documentId && x.start >= start && x.event), r.start, { polling: 10 });
		const write = await ev((start) => writes.find((x) => x.id === ws.activeTab.documentId && x.start >= start), r.start);
		assert.equal(write.event, fail ? 'abort' : 'complete');
		report.dots.push({ tab, i, ...r, write });
	}
	try {
		await p.addInitScript({ path: dir + 'probe.js' });
		await p.route('**/*', (route) => {
			const u = new URL(route.request().url());
			return u.origin === 'http://localhost:43827'
				? route.fulfill({
					path: 'target/overflow' +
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
		const verify = async (i, n, flip, extra = -1, db = false) => report.checks.push(await ev(a => verify(...a), [i, n, flip, extra, db]));
		const flush = () => ev(async () => { await saver.flush(); await saver.whenIdle(); });
		await select(1);
		await ev(() => { window.policy = { space: 'enough' }; ws.activeTab.flipCanvasVertical(); });
		const cost = (await stats())[2];
		assert.ok(cost > 0);
		await verify(1, 0, true);
		await flush();
		await select(0);
		const limit = cost + ({ below: 1, equal: 0, over: -1, retry: -1 })[mode];
		report.cost = cost;
		report.limit = limit;
		await ev(n => ws.activeTab.probe().set_budget(n), limit);
		for (let i = 0; i < 3; i++)
			await stroke(i);
		await ev(() => saver.whenIdle());
		await verify(0, 3, false, -1, true);
		const attempt = async (space, answer, fail = false, accepted = false) => {
			const result = await ev(a => attempt(a), [space, answer, fail, accepted]);
			report.tabs.push(result);
			assert.equal(!!result.notice, oversized && space === 'enough' && answer !== 'missing');
			if (result.notice) {
				assert.match(result.notice[0], /이전 실행 취소 및 다시 실행 기록을 모두 삭제/);
				assert.equal(result.notice[1], 'cancel');
			}
			assert.deepEqual(result.before[0].slice(0, 2), [2, 1]);
			assert.deepEqual(result.distinct, [accepted ? 193 : 100, 193]);
			assert.equal(result.writes[0], result.writes[1]);
			return result;
		};
		await ev(() => ws.activeTab.undo());
		if (mode === 'over') {
			for (const args of [['enough', 'missing'], ['enough', undefined], ['enough', false], ['low', true], ['unknown', true], ['enough', true, true]]) {
				const result = await attempt(...args);
				assert.ok(result.saves[0][2]);
			}
			await verify(0, 3, false, -1, true);
			await sample('pending');
			await p.waitForFunction(() => writes.at(-1).event === 'complete' && !saver.probe()[0] && !saver.probe()[5]);
			await verify(0, 2, false, -1, true);
			await ev(() => ws.activeTab.redo());
			await verify(0, 3, false);
			for (const n of [2, 1, 0]) {
				await ev(() => ws.activeTab.undo());
				await verify(0, n, false);
			}
			for (const n of [1, 2]) {
				await ev(() => ws.activeTab.redo());
				await verify(0, n, false);
			}
		}
		await flush();
		await verify(0, 2, false, -1, true);
		if (oversized) {
			const idle = await attempt('enough', false);
			assert.equal(idle.saves[0][2], null);
			await ev(() => window.failNext = true);
		}
		await attempt('enough', true, false, true);
		assert.deepEqual((await stats()).slice(0, 3), [1, 0, cost]);
		await verify(0, 2, true);
		if (oversized) {
			await p.locator('.save-banner').waitFor();
			await verify(0, 2, false, -1, true);
			await verify(0, 2, true);
			report.failed = await ev(() => saver.probe());
			assert.equal(await ev(() => writes.at(-1).event), 'abort');
		}
		await flush();
		await p.locator('.save-banner').waitFor({ state: 'hidden' });
		await verify(0, 2, true, -1, true);
		await sample('saved');
		if (mode !== 'retry') {
			for (const action of ['undo', 'redo']) {
				await ev(a => ws.activeTab[a](), action);
				const undo = action === 'undo';
				assert.deepEqual((await stats()).slice(0, 3), [+!undo, +undo, cost]);
				await verify(0, 2, !undo);
			}
			await stroke(3);
			assert.deepEqual((await stats()).slice(0, 2), [1, 0]);
			await verify(0, 2, true, 3);
			await ev(() => ws.activeTab.undo());
			await verify(0, 2, true);
			await flush();
			report.empty = await ev(async () => {
				const before = state();
				const t = ws.activeTab;
				t.drawStart(0, 'mouse');
				t.drawEnd();
				const after = state();
				await saver.flush();
				if (JSON.stringify(before.tabs) !== JSON.stringify(state().tabs) || writes.length !== before.writes)
					throw Error('empty stroke changed document, history or writes');
				return [before.saver, after.saver, saver.probe(), writes.length];
			});
			await stroke(4);
			assert.deepEqual((await stats()).slice(0, 2), [1, 0]);
			await flush();
			for (const db of [true, false]) {
				await verify(0, 2, true, 4, db);
				await verify(1, 0, true, -1, db);
			}
		}
		assert.deepEqual(await ev(() => ws.tabs[1].stats().slice(0, 3)), [1, 0, cost]);
		report.saves = await ev(() => writes);
		await p.reload();
		await ready();
		await sample('reload');
		assert.deepEqual(await ev(() => ws.tabs.map(t => [t.documentId, t.document.width, t.document.height])), report.layout.tabs);
		await verify(0, 2, true, mode === 'retry' ? -1 : 4);
		await verify(1, 0, true);
		assert.deepEqual(await ev(() => ws.tabs.map(t => t.stats().slice(0, 3))), [[0, 0, 0], [0, 0, 0]]);
		assert.equal(report.errors.length, oversized ? 1 : 0);
		for (const err of report.errors)
			assert.match(err, /Auto-save failed.*AbortError/);
	}
	catch (e) {
		report.failure = e.message;
		if (e.message !== 'resource stop')
			throw e;
		process.exitCode = 2;
	}
	finally {
		writeFileSync(dir + mode + '.json', JSON.stringify(report, null, 2) + '\n');
		await p.close();
	}
}
try {
	for (const mode of ['below', 'equal', 'over', 'retry']) {
		await trial(mode);
		if (process.exitCode)
			break;
	}
}
finally {
	await browser.close();
}
