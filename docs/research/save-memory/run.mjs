import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem, release } from 'node:os';
import assert from 'node:assert/strict';
const dir = 'docs/research/save-memory/';
const command = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const free = () => Number(command('memory_pressure', '-Q').match(/(\d+)%/)[1]);
async function trial(mode) {
	const [method, image, count, kind] = mode.split('-'),
		serial = method === 'serial',
		ref = image === 'ref',
		tabs = Number(count);
	assert(free() >= 22);
	const browser = await chromium.launch({
		args: ['--disable-features=SpareRendererForSitePerProcess'],
	});
	const report = {
		mode,
		cpu: cpus()[0].model,
		ram: totalmem(),
		os: release(),
		browser: browser.version(),
		at: new Date(),
		trace: [],
		samples: [],
		rounds: [],
		checks: [],
		errors: [],
	};
	let timer,
		phase = 'seed',
		pid;
	try {
		const cdp = await browser.newBrowserCDPSession();
		const p = await browser.newPage({ viewport: { width: 768, height: 768 } });
		p.setDefaultTimeout(12000);
		p.on('pageerror', (e) => report.errors.push(e.message));
		p.on('console', (e) => {
			if (e.type() === 'error') report.errors.push(e.text().slice(0, 150));
		});
		const ev = (fn, arg) => p.evaluate(fn, arg);
		await p.addInitScript({ path: dir + 'probe.js' });
		await p.addInitScript((s) => {
			window.limit = 67108864;
			window.serial = s;
		}, serial);
		await p.route('**/*', (route) => {
			const u = new URL(route.request().url());
			return u.origin === 'http://localhost:43827'
				? route.fulfill({
						path:
							'target/save-study/build' + (u.pathname === '/editor' ? '/index.html' : u.pathname),
					})
				: route.fulfill({ body: '', contentType: 'text/css' });
		});
		const watch = () => {
			const rss = Number(command('ps', '-o', 'rss=', '-p', String(pid)));
			const pressure = free();
			report.trace.push([Date.now(), phase, rss, pressure]);
			if (!(rss > 0 && rss < 3300 * 1024 && pressure >= 15)) {
				report.stop = 'resource';
				void p.close();
			}
			return [rss, pressure];
		};
		const sample = async () => {
			const [rss, pressure] = watch();
			const row = await ev(() => ({
				wasm: mem.buffer.byteLength,
				js: performance.memory.usedJSHeapSize,
				stats: ws.tabs.map((t) => t.stats()),
			}));
			report.samples.push({ phase, rss, pressure, ...row });
			assert(
				rss < 2700 * 1024 &&
					pressure >= 22 &&
					row.wasm < 2800 * 1048576 &&
					row.stats.every(([a, b, c]) => a + b <= 100 && c <= 67108864),
				'resource or history',
			);
		};
		const open = async () => {
			clearInterval(timer);
			await p.goto('http://localhost:43827/editor');
			await p.waitForFunction(
				() =>
					document.documentElement.dataset.sessionState === 'restored' &&
					window.ws &&
					window.queue &&
					document.querySelector('.pixel-canvas'),
			);
			const processes = (await cdp.send('SystemInfo.getProcessInfo')).processInfo.filter(
				(x) => x.type === 'renderer',
			);
			assert.equal(processes.length, 1);
			pid = processes[0].id;
			timer = setInterval(() => {
				try {
					watch();
				} catch {
					report.stop = 'monitor';
					void p.close();
				}
			}, 40);
			await sample();
		};
		const keys = Array.from(
			{ length: tabs + 1 },
			(_, i) => '10000000-0000-4000-8000-' + String(999 - i).padStart(12, '0'),
		);
		const order = async (indices) => {
			const stored = await ev(() => readOrder());
			report.checks.push({ phase, stored });
			assert.deepEqual(
				stored[0],
				indices.map((i) => keys[i]),
			);
			assert(stored[1] >= 0 && stored[1] < indices.length);
		};
		const verify = async (i, n, db) => {
			const result = await ev(
				([i, n, db, ref]) => {
					window.art = i;
					return check([256, 256, false, n, db, false, ref]);
				},
				[i, n, db, ref],
			);
			report.checks.push({ phase, i, ...result });
			await sample();
		};
		await open();
		const initial = Array.from({ length: tabs }, (_, i) => i);
		for (const i of initial) {
			await ev(
				async (a) => {
					await begin(a);
					queue.markDirty(ws.activeTab.documentId);
					await queue.flush();
				},
				[false, ref, i],
			);
			await sample();
		}
		await order(initial);
		report.seed = await ev(() => writes);
		if (kind === 'inputs') {
			for (let j = 0; j < 5; j++) {
				phase = 'inputs' + j;
				const row = await ev((j) => round([j, j, j, j * 4], 'burst'), j);
				report.rounds.push(row);
				if (serial) assert(row.rows.every((r) => r.concurrent === 1));
				assert.equal(row.rows.length, 5);
				await sample();
			}
			phase = 'verify';
			await order(initial);
			for (const i of initial) await verify(i, i === 3 ? 20 : 5, true);
			assert.deepEqual(report.errors, []);
		} else if (!kind) {
			for (const [i, label] of [
				'debounce',
				'flush',
				'flush',
				'flush',
				'flush',
				'flush',
				'burst',
			].entries()) {
				phase = label + i;
				const row = await ev(([i, label]) => round(i, label), [i, label]);
				report.rounds.push(row);
				if (serial) assert(row.rows.every((r) => r.concurrent === 1));
				assert.equal(row.rows.length, label === 'burst' ? tabs + 1 : tabs);
				await sample();
			}
			phase = 'verify';
			await order(initial);
			for (const i of initial) await verify(i, i === tabs - 1 ? 10 : 7, true);
			assert.deepEqual(report.errors, []);
		} else {
			assert.equal(tabs, 4);
			const log = async () => {
				report[phase] = await ev(() => ({
					writes,
					orders,
					pending: pending(),
					ids: ids(),
					active: ws.activeIndex,
					outstanding: countOutstanding(),
				}));
			};
			const restored = async (indices, versions) => {
				await open();
				assert.deepEqual(
					await ev(() => ids()),
					indices.map((i) => keys[i]),
				);
				await order(indices);
				assert.equal(await ev(() => ws.activeIndex), report.checks.at(-1).stored[1]);
				for (const i of indices) await verify(i, versions[i], false);
			};
			if (kind === 'dependency') {
				phase = 'newAbort';
				const failure = await ev(async (serial) => {
					const snap = await begin([false, true, 4, true]);
					ws.openSnapshot(snap);
					ws.tabs.reverse();
					ws.setActiveTab(0);
					queue.markDirty(ids()[0]);
					queue.markDirty(ids()[4]);
					window.failNext = serial ? 2 : 1;
					try {
						await queue.flush();
					} catch (e) {
						return e.name;
					}
				}, serial);
				assert.equal(failure, 'AbortError');
				await log();
				await order(initial);
				assert.deepEqual(report.newAbort.pending, [keys[4], keys[0]]);
				assert.deepEqual(report.newAbort.ids, [...keys].reverse());
				assert.equal(
					await ev(
						(key) =>
							new Promise((resolve) => {
								const req = indexedDB.open('dotorixel');
								req.onsuccess = () => {
									const get = req.result
										.transaction('documents')
										.objectStore('documents')
										.getKey(key);
									get.onsuccess = () => resolve(get.result === undefined);
									req.result.close();
								};
							}),
						keys[4],
					),
					true,
				);
				await verify(4, 0, false);
				phase = 'newRetry';
				await ev(() => queue.flush());
				await log();
				await order([4, 3, 2, 1, 0]);
				assert.deepEqual(report.newRetry.pending, []);
				if (serial) assert(report.newRetry.writes.every((w) => w.concurrent === 1));
				phase = 'reopened';
				await restored([4, 3, 2, 1, 0], [0, 0, 0, 0, 0]);
				assert.deepEqual(report.errors, []);
			} else if (kind === 'interrupt') {
				assert(serial);
				phase = 'between';
				await ev(() => {
					editAll(0);
					window.pauseAfter = ids()[0];
					void queue.flush();
				});
				await p.waitForFunction(() => !!window.resumeStudy);
				await log();
				await order(initial);
				for (const i of initial) await verify(i, i === 0 ? 1 : 0, true);
				phase = 'reopened';
				await restored(initial, [1, 0, 0, 0]);
				assert.deepEqual(report.errors, []);
			} else {
				phase = 'aborted';
				const failure = await ev(async (serial) => {
					editAll(0);
					window.failNext = serial ? 2 : 1;
					try {
						await queue.flush();
					} catch (e) {
						return e.name;
					}
				}, serial);
				assert.equal(failure, 'AbortError');
				await p.locator('.save-banner').waitFor();
				await log();
				assert.deepEqual(report.aborted.pending, keys.slice(0, 4));
				assert.equal(report.aborted.outstanding, 0);
				await order(initial);
				for (const i of initial) {
					await verify(i, 1, false);
					await verify(i, serial && i === 0 ? 1 : 0, true);
				}
				phase = 'retryExit';
				report.inputs = await ev(async () => {
					const start = performance.now();
					const retry = queue.flush();
					ws.setActiveTab(0);
					const inputs = [dot(1), dot(2), dot(3)];
					await Promise.all([retry, queue.flush('exit')]);
					await queue.whenIdle();
					return { start, inputs };
				});
				await p.locator('.save-banner').waitFor({ state: 'hidden' });
				await log();
				assert.deepEqual(report.retryExit.pending, []);
				assert.equal(report.retryExit.outstanding, 0);
				for (const i of initial) await verify(i, i === 0 ? 4 : 1, true);
				phase = 'structure';
				await ev(async () => {
					await storageStudy.saveDocumentAs(ids()[1]);
					const snap = await begin([false, true, 4, true]);
					ws.setActiveTab(2);
					queue.markDirty(ids()[0]);
					queue.markDirty(ids()[2]);
					const running = queue.flush();
					dot(1);
					if (!countOutstanding()) throw Error('no overlap');
					ws.openSnapshot(snap);
					queue.markDirty(ws.activeTab.documentId);
					const active = ws.activeTab;
					ws.tabs.reverse();
					ws.setActiveTab(ws.tabs.indexOf(active));
					queue.markWorkspaceDirty();
					await Promise.all([running, queue.flush()]);
				});
				await log();
				await order([4, 3, 2, 1, 0]);
				phase = 'close';
				await ev(async () => {
					queue.markDirty(ids()[0]);
					queue.markDirty(ids()[4]);
					const running = queue.flush();
					if (!countOutstanding()) throw Error('no close overlap');
					const key = ids()[3];
					await queue.flush();
					ws.closeTab(ids().indexOf(key));
					await running;
					await queue.flush();
					await queue.whenIdle();
				});
				await log();
				const remaining = [4, 3, 2, 0];
				await order(remaining);
				const versions = [4, 1, 2, 1, 0];
				for (const i of [...initial, 4]) await verify(i, versions[i], true);
				assert(await ev((key) => storageStudy.isDocumentSaved(key), keys[1]));
				assert.deepEqual(report.close.pending, []);
				assert.equal(report.close.outstanding, 0);
				if (serial) assert(report.close.writes.every((r) => r.concurrent === 1));
				phase = 'reopened';
				await restored(remaining, versions);
				await verify(1, 1, true);
				assert(await ev((key) => storageStudy.isDocumentSaved(key), keys[1]));
				assert.deepEqual(report.errors, []);
			}
		}
		assert(!report.stop);
		console.log(mode, 'ok', Math.round(Math.max(...report.trace.map((t) => t[2])) / 1024));
	} catch (e) {
		report.failure = e.message;
		throw e;
	} finally {
		clearInterval(timer);
		writeFileSync(dir + mode + '.json', JSON.stringify(report) + '\n');
		await browser.close();
	}
}
for (const mode of process.argv.slice(2)) await trial(mode);
