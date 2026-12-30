// node run.mjs <build output dir> time <round> [headless|gpu]   one serial round, four cases
// node run.mjs <build output dir> verify <off|on>                        pixel and order checks, cases in parallel
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, release, totalmem } from 'node:os';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

const [dir, pass, round = '0', engine = 'headless'] = process.argv.slice(2);
const verify = pass === 'verify';
const probe = readFileSync(new URL('./probe.js', import.meta.url), 'utf8');
const SIZES = [[256, 256], [320, 180]];
const TOOLS = ['pencil', 'eraser', 'line', 'rectangle', 'ellipse'];
const SHAPES = TOOLS.slice(2);
const MOVES = 40;
const KEYS = { pencil: 'p', eraser: 'e', line: 'l', rectangle: 'u', ellipse: 'o' };
const cases = SIZES.flatMap((s) => ['opaque', 'translucent'].map((mode) => ({ w: s[0], h: s[1], mode })));

/** Artwork points: freehand sweeps the whole width and height, shapes grow to the far corner and shrink. */
function points(tool, w, h) {
	return Array.from({ length: MOVES + 1 }, (_, i) => {
		const t = i / MOVES;
		if (tool === 'pencil' || tool === 'eraser')
			return [Math.round(t * (w - 1)), Math.round((h - 1) * (0.5 + 0.48 * Math.sin(t * 14 + (tool === 'eraser' ? 1 : 0))))];
		const g = i <= 28 ? i / 28 : 1 - (i - 28) / 24;
		return [Math.round(g * (w - 1)), Math.round(g * (h - 1))];
	});
}

async function open(browser, size) {
	const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1 });
	const page = await context.newPage();
	page.setDefaultTimeout(15000);
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (e) => e.type() === 'error' && errors.push(e.text()));
	await page.addInitScript({ content: probe });
	await page.route('**/*', (route) => {
		const u = new URL(route.request().url());
		if (u.hostname !== 'localhost') return route.fulfill({ body: '', contentType: 'text/css' });
		return route.fulfill({ path: dir + '/app/build' + (u.pathname === '/editor' ? '/index.html' : u.pathname) });
	});
	return { context, page, errors };
}

async function trial(browser, c, size) {
	const { context, page, errors } = await open(browser, size);
	const out = { ...c, errors };
	try {
		const cdp = await context.newCDPSession(page);
		const ready = () =>
			page.waitForFunction(() => document.documentElement.dataset.sessionState === 'restored' && log.renders.length);
		const settle = () =>
			page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
		const phase = (n) => page.evaluate((x) => void (window.phase = x), n);
		const digest = () => page.evaluate(() => digest());
		await page.goto('http://localhost/editor');
		await ready();
		await page.evaluate((c) => {
			phase = 'seed';
			ws.openSnapshot(fixture(c));
			ws.closeTab(0);
			ws.setForegroundColor({ r: 254, g: 13, b: 70, a: c.mode === 'opaque' ? 255 : 128 });
		}, c);
		await settle();
		let box, vp;
		// Both artworks fit whole at two screen pixels per artwork pixel.
		const layout = async () => {
			box = await page.locator('canvas.pixel-canvas').boundingBox();
			vp = await page.evaluate(() => {
				const tab = ws.activeTab, { width, height } = tab.viewportSize;
				tab.setViewport({
					...tab.viewport, pixelSize: 2, zoom: 1,
					panX: Math.floor((width - tab.canvasWidth * 2) / 2), panY: Math.floor((height - tab.canvasHeight * 2) / 2)
				});
				return { ...tab.viewport, size: tab.viewportSize };
			});
			await settle();
		};
		await layout();
		out.layout = { box, vp };
		const at = ([x, y]) => [box.x + vp.panX + x * 2 + 1, box.y + vp.panY + y * 2 + 1];
		const mouse = (type, p, extra = {}) => {
			const [x, y] = at(p);
			return cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1, ...extra });
		};
		const touch = (type, p) => {
			const [x, y] = p ? at(p) : [];
			return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x, y, id: 1 }] : [] });
		};
		const select = async (tool) => {
			await page.keyboard.press(KEYS[tool]);
			assert.equal(await page.evaluate(() => ws.shared.activeTool), tool);
		};
		/** interval null waits for each response, otherwise sends without waiting at a nominal pace. */
		const stroke = async (path, interval, send, end) => {
			await send('down', path[0]);
			const pending = [];
			for (const p of path.slice(1)) {
				if (interval === null) await send('move', p);
				else {
					pending.push(send('move', p));
					await wait(interval);
				}
			}
			await Promise.all(pending);
			await end();
			await settle();
		};
		const byMouse = (path, interval) =>
			stroke(path, interval, (k, p) => mouse(k === 'down' ? 'mousePressed' : 'mouseMoved', p),
				() => mouse('mouseReleased', path.at(-1), { buttons: 0 }));
		const byTouchCancelled = (path, interval, label) =>
			stroke(path, interval, (k, p) => touch(k === 'down' ? 'touchStart' : 'touchMove', p), async () => {
				await settle();
				await phase(label);
				await touch('touchCancel');
			});
		const history = async (action) => {
			await page.keyboard.press(action === 'undo' ? 'ControlOrMeta+z' : 'ControlOrMeta+Shift+z');
			await settle();
		};

		// Real edit → AutoSave → IndexedDB → reload. All later work uses the restored tab.
		await select('pencil');
		await phase('persist');
		await byMouse([[5, 5], [9, 5]], null);
		await page.waitForFunction(() => log.saves.some((s) => s.done) && log.saves.every((s) => s.done));
		await wait(150);
		const stored = await digest();
		await page.reload();
		await ready();
		await settle();
		await layout();
		const start = await digest();
		out.reopenedSame = stored.all === start.all;

		if (verify) out.verify = await checks();
		else if (c.control) await play(5200);
		else await timed();
		Object.assign(out, await page.evaluate(() => ({ log })));
		return out;

		async function onion(on) {
			await phase('toggle');
			await page.locator('[data-transport-onion-skin]').click();
			await settle();
			assert.equal(await page.evaluate(() => ws.activeTab.viewport.showOnionSkin), on);
		}
		async function play(ms) {
			await phase('loop');
			await page.locator('[data-transport-loop]').click();
			await phase('play');
			await page.evaluate(() => tick());
			await page.locator('[data-transport-play]').click();
			await wait(ms);
			await phase('stop');
			await page.locator('[data-transport-play]').click();
			await settle();
			assert.equal(await page.evaluate(() => ws.activeTab.isPlaying), false);
		}
		async function timed() {
			for (const skin of [false, true]) {
				if (skin) await onion(true);
				for (const tool of TOOLS) {
					const key = `${tool}:${skin ? 'on' : 'off'}`, path = points(tool, c.w, c.h);
					await phase('select');
					await select(tool);
					await phase('move:' + key);
					await byMouse(path, 10);
					for (const [n, action] of [['undo', 'undo'], ['redo', 'redo'], ['undo2', 'undo']]) {
						await phase(`${n}:${key}`);
						await history(action);
					}
					if (SHAPES.includes(tool)) {
						await phase('touch:' + key);
						await byTouchCancelled(path, 10, 'cancel:' + key);
					}
				}
				if (!skin) await play(5200);
			}
			out.sameAfterUndo = (await digest()).all === start.all;
		}
		async function checks() {
			const rows = [];
			const cel = async () => Buffer.from(await page.evaluate(() => {
				const px = activeCel();
				let text = '';
				for (let i = 0; i < px.length; i += 32768) text += String.fromCharCode(...px.subarray(i, i + 32768));
				return btoa(text);
			}), 'base64');
			const base = await cel();
			const changedCels = async () => {
				const d = await digest();
				return Object.keys(d.cels).filter((k) => d.cels[k] !== start.cels[k]);
			};
			// Independent geometry: replay every sent point on a copy of the starting Cel.
			const colour = c.mode === 'opaque' ? [254, 13, 70, 255] : [254, 13, 70, 128];
			const expect = (tool, path) => {
				const px = Buffer.from(base);
				const paint = tool === 'eraser' ? [0, 0, 0, 0] : colour;
				const set = (x, y) => paint.forEach((v, k) => (px[(y * c.w + x) * 4 + k] = v));
				const line = ([x0, y0], [x1, y1]) => {
					const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
					let e = dx - dy;
					for (let x = x0, y = y0; ; ) {
						set(x, y);
						if (x === x1 && y === y1) return;
						const d = 2 * e;
						if (d >= -dy) (e -= dy), (x += sx);
						if (d <= dx) (e += dx), (y += sy);
					}
				};
				const a = path[0], b = path.at(-1);
				if (tool === 'line') line(a, b);
				else if (tool === 'rectangle') {
					line(a, [b[0], a[1]]); line([b[0], a[1]], b); line(b, [a[0], b[1]]); line([a[0], b[1]], a);
				} else if (tool === 'ellipse') return null;
				else for (let i = 1; i < path.length; i++) line(path[i - 1], path[i]);
				return px;
			};
			const diff = (a, b) => {
				let n = 0;
				for (let i = 0; i < a.length; i += 4) if ([0, 1, 2, 3].some((k) => a[i + k] !== b[i + k])) n++;
				return n;
			};
			/** Outline must hug the ideal ellipse, touch all four sides and be symmetric. */
			const ellipse = (px, path) => {
				const a = path[0], b = path.at(-1), on = new Set();
				for (let i = 0; i < px.length; i += 4)
					if ([0, 1, 2, 3].some((k) => px[i + k] !== base[i + k])) on.add(i / 4);
				const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2;
				let stray = 0, asym = 0, box = [1e9, 1e9, -1, -1];
				for (const p of on) {
					const x = p % c.w, y = (p - x) / c.w, u = (x - cx) / rx, v = (y - cy) / ry;
					const distance = Math.abs(u * u + v * v - 1) / (2 * Math.hypot(u / rx, v / ry));
					if (distance > 1) stray++;
					if (!on.has((b[1] + a[1] - y) * c.w + (a[0] + b[0] - x))) asym++;
					box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
				}
				return { pixels: on.size, stray, asym, box };
			};
			await page.evaluate(() => {
				if (ws.shared.pixelPerfect) ws.togglePixelPerfect();
				verify = true;
			});
			for (const skin of [c.skin]) {
				if (skin) await onion(true);
				for (const tool of TOOLS) {
					const path = points(tool, c.w, c.h);
					if (SHAPES.includes(tool)) path.push([c.w - 1, c.h - 1]);
					await select(tool);
					const row = { tool, skin, order: [] };
					rows.push(row);
					let first;
					for (const interval of [null, 10, 2]) {
						await phase(`check:${tool}:${skin}:${interval}`);
						const from = await page.evaluate(() => log.events.length);
						await byMouse(path, interval);
						const got = await cel();
						const xy = await page.evaluate((n) => log.events.slice(n).filter((e) => e.type === 'pointermove').flatMap((e) => e.xy), from);
						const sent = path.slice(1).map(at);
						first ??= got;
						row.order.push({
							interval, sent: sent.length, delivered: xy.length,
							inOrder: JSON.stringify(xy) === JSON.stringify(sent), vsSequential: diff(got, first)
						});
						if (interval === null) {
							const want = expect(tool, path);
							row.changed = diff(got, base);
							if (want) row.vsOracle = diff(got, want);
							else row.ellipse = ellipse(got, path);
							row.changedCels = await changedCels();
							await history('undo');
							row.undoLeft = await changedCels();
							await history('redo');
							row.redoDiff = diff(await cel(), got);
						}
						await history('undo');
						assert.deepEqual(await changedCels(), []);
					}
					if (SHAPES.includes(tool)) {
						// A cancelled drag must leave nothing, not even a history entry.
						await phase('cancelCheck');
						await byMouse([[2, 2], [30, 30]], null);
						const mark = await cel();
						await byTouchCancelled(path, null, 'cancelDone');
						row.cancelDiff = diff(await cel(), mark);
						row.cancelTrusted = await page.evaluate(() => log.events.findLast((e) => e.type === 'pointercancel')?.trusted);
						await history('undo');
						row.undoAfterCancel = await changedCels();
					}
				}
			}
			// Pixel perfect corrects earlier pixels, so check grouping separately.
			await page.evaluate(() => ws.togglePixelPerfect());
			await select('pencil');
			const results = [];
			for (const interval of [null, 10, 2]) {
				await byMouse(points('pencil', c.w, c.h), interval);
				results.push(await cel());
				await history('undo');
			}
			const pixelPerfect = { changed: diff(results[0], base), vsSequential: results.slice(1).map((r) => diff(r, results[0])) };
			if (c.skin) await onion(false);
			await play(2600);
			// Leave one far-corner edit, let AutoSave finish and reopen it.
			await phase('final');
			await byMouse([[c.w - 40, c.h - 20], [c.w - 1, c.h - 1]], null);
			await wait(3600);
			await page.waitForFunction(() => log.saves.every((s) => s.done));
			const kept = await page.evaluate(() => log);
			const last = await digest();
			await page.reload();
			await ready();
			await settle();
			const again = await digest();
			await page.evaluate(() => audit(document.querySelector('canvas.pixel-canvas').getContext('2d'), 'reopen'));
			const reopened = await page.evaluate(() => ({ checks: log.checks, fails: [...log.fails] }));
			// Negative controls: the audit must notice one wrong screen pixel and one wrong composite byte.
			const controls = await page.evaluate(() => {
				const ctx = document.querySelector('canvas.pixel-canvas').getContext('2d'), doc = ws.activeTab.document;
				const { panX, panY } = ws.activeTab.viewport, real = doc.composite.bind(doc);
				const count = (n) => (audit(ctx, 'control'), log.fails.length - n);
				doc.composite = () => { const px = real(); px[px.length - 2] ^= 1; return px; };
				const rgba = count(log.fails.length);
				delete doc.composite;
				const clean = count(log.fails.length);
				ctx.fillStyle = '#0f0';
				ctx.fillRect(panX + doc.width * 2 - 1, panY + doc.height * 2 - 1, 1, 1);
				return { rgba, clean, display: count(log.fails.length) };
			});
			return {
				rows, pixelPerfect, edited: last.all !== start.all, reopenSame: last.all === again.all, reopened, controls,
				checks: kept.checks, replays: kept.replays ?? 0, maxDiff: kept.maxDiff, fails: kept.fails, play: kept.renders.filter((r) => r.play).map((r) => r.play)
			};
		}
	} finally {
		await context.close();
	}
}

const browser = await chromium.launch(engine === 'gpu' ? { channel: 'chromium' } : {});
const report = {
	pass, round, engine, browser: browser.version(), node: process.version, cpu: cpus()[0].model, memory: totalmem(),
	os: release(), at: new Date().toISOString(), load: loadavg(), trials: []
};
try {
	const info = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo');
	report.gpu = { devices: info.gpu.devices, canvas: info.gpu.featureStatus?.['2d_canvas'], compositing: info.gpu.featureStatus?.gpu_compositing };
	const size = { width: 1024, height: 1100 };
	if (verify) report.trials = await Promise.all(cases.map((c) => trial(browser, { ...c, skin: round === 'on' }, size)));
	else {
		const k = +round % cases.length;
		// A 16×16 drawing shows how the playback clock behaves when rendering costs almost nothing.
		const control = { w: 16, h: 16, mode: 'opaque', control: true };
		for (const c of [...cases.slice(k), ...cases.slice(0, k), control]) report.trials.push(await trial(browser, c, size));
	}
	report.loadEnd = loadavg();
} finally {
	await browser.close();
}
const name = verify ? `verify-${round}` : `time-${engine}-${round}`;
writeFileSync(`${dir}/${name}.json`, JSON.stringify(report));
for (const t of report.trials)
	console.log(t.w, t.h, t.mode, JSON.stringify(t.layout), 'reopen', t.reopenedSame, 'undo', t.sameAfterUndo, 'errors', t.errors.length, t.errors[0] ?? '');
