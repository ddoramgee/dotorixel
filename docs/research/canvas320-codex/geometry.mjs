import assert from 'node:assert/strict';
export async function geometry(p, report, ev, checkpoint, sample) {
	await p.setViewportSize({ width: 1440, height: 960 });
	report.steps = [];
	async function state(action, w, h) {
		const result = await ev(
			([w, h]) => {
				const t = ws.activeTab,
					d = t.document;
				if (d.width !== w || d.height !== h) throw Error([d.width, d.height, w, h].join(','));
				const snapshot = t.toSnapshot();
				for (const [l, layer] of snapshot.layers.entries())
					for (const [f, c] of layer.cels.entries()) {
						const ref = pixels(256, 256, l, f, false, 0);
						const a = new Uint32Array(c.pixels.buffer, c.pixels.byteOffset, w * h),
							b = new Uint32Array(ref.buffer);
						for (let y = 0; y < h; y++)
							for (let x = 0; x < w; x++)
								if (a[y * w + x] !== (x < 256 ? b[y * 256 + x] : 0))
									throw Error([l, f, x, y].join(','));
					}
				return { w, h, undo: t.canUndo, redo: t.canRedo };
			},
			[w, h],
		);
		report.steps.push({ action, ...result });
	}
	async function input(axis, value, w, h) {
		const field = p.getByTitle('Canvas ' + axis, { exact: true });
		await field.fill(String(value));
		await field.press('Tab');
		await state(axis + value, w, h);
	}
	async function command(name, w, h) {
		await ev((name) => ws.activeTab[name](), name);
		await state(name, w, h);
	}
	await input('width', 320, 320, 256);
	await p.waitForFunction(() => writes.some((x) => x.id.endsWith('999') && x.event === 'complete'));
	report.intermediate = await ev(
		() =>
			new Promise((resolve) => {
				const r = indexedDB.open('dotorixel');
				r.onsuccess = () => {
					const q = r.result.transaction('documents').objectStore('documents').get(id(999));
					q.onsuccess = () => resolve([q.result.width, q.result.height]);
					r.result.close();
				};
			}),
	);
	await input('height', 180, 320, 180);
	await command('undo', 320, 256);
	await command('undo', 256, 256);
	await checkpoint(0);
	await input('height', 180, 256, 180);
	await input('width', 320, 320, 180);
	await command('undo', 256, 180);
	await command('undo', 256, 256);
	await checkpoint(0);
	await command('redo', 256, 180);
	await command('redo', 320, 180);
	await input('width', 321, 320, 180);
	report.invalid = await p.getByTitle('Canvas width', { exact: true }).getAttribute('aria-invalid');
	await input('width', 320, 320, 180);
	report.views = [];
	for (const portrait of [false, true]) {
		if (portrait) await ev(() => ws.activeTab.rotateCanvasCw());
		for (const [width, height] of [
			[768, 768],
			[390, 844],
			[320, 568],
			[280, 600],
			[568, 320],
		]) {
			await p.setViewportSize({ width, height });
			await p.waitForTimeout(200);
			await ev(() => ws.activeTab.zoomFit());
			await p.waitForTimeout(100);
			const view = await ev(() => {
				const t = ws.activeTab,
					v = t.viewport,
					d = t.document,
					k = Math.round(v.zoom * v.pixelSize);
				const r = document.querySelector('.pixel-canvas').getBoundingClientRect();
				const x = Math.round(v.panX),
					y = Math.round(v.panY);
				return {
					w: d.width,
					h: d.height,
					k,
					x,
					y,
					zoom: v.zoom,
					box: r.toJSON(),
					fits:
						k > 0 && x >= 0 && y >= 0 && x + d.width * k <= r.width && y + d.height * k <= r.height,
				};
			});
			const { w, h, k, x, y, box } = view;
			const points = [];
			report.views.push({ width, height, ...view, points });
			for (const [cx, cy] of [
				[0, 0],
				[Math.floor(w / 2), Math.floor(h / 2)],
				[w - 1, h - 1],
			]) {
				const px = box.x + x + cx * k + Math.floor(k / 2),
					py = box.y + y + cy * k + Math.floor(k / 2);
				const hit = await ev(
					([x, y]) => document.elementFromPoint(x, y)?.matches('canvas.pixel-canvas'),
					[px, py],
				);
				if (!hit || !k) {
					points.push({ cx, cy, px, py, hit });
					continue;
				}
				const get = () =>
					ev(() =>
						Array.from(
							new Uint32Array(ws.activeTab.document.cel_pixels_at(1, id(13)).slice().buffer),
						),
					);
				const before = await get();
				await p.mouse.click(px, py);
				const after = await get();
				const changes = after.flatMap((v, i) => (v !== before[i] ? [i] : []));
				points.push({
					cx,
					cy,
					px,
					py,
					hit,
					changes,
					match: changes.length === 1 && changes[0] === cy * w + cx,
				});
				if (changes.length) await ev(() => ws.activeTab.undo());
			}
		}
	}
	await ev(() => ws.activeTab.undo());
	await state('undo rotation', 320, 180);
	await sample('geometry');
	report.rejection = await ev(async () => {
		const t = ws.activeTab;
		t.startPlayback();
		await new Promise((resolve) => setTimeout(resolve, 120));
		const s = t.toSnapshot();
		try {
			ws.openSnapshot({ ...s, activeLayerId: crypto.randomUUID() });
		} catch (e) {
			return {
				error: String(e),
				same: t === ws.activeTab,
				count: ws.tabs.length,
				playing: t.isPlaying,
				undo: t.canUndo,
				redo: t.canRedo,
			};
		}
	});
	assert.ok(report.rejection?.same);
	await state('rejected active layer', 320, 180);
}

export async function control(p, report, ev, checkpoint) {
	report.control = [];
	for (const [width, height] of [
		[510, 800],
		[510, 801],
		[320, 568],
		[320, 560],
		[768, 768],
		[768, 769],
	]) {
		await p.setViewportSize({ width, height });
		await p.waitForTimeout(250);
		await ev(() => ws.activeTab.zoomFit());
		await p.waitForTimeout(100);
		const view = await ev(() => {
			const t = ws.activeTab,
				v = t.viewport,
				d = t.document,
				k = Math.round(v.zoom * v.pixelSize);
			const box = document.querySelector('.pixel-canvas').getBoundingClientRect();
			const px = box.x + Math.round(v.panX) + 128 * k + Math.floor(k / 2);
			const py = box.y + Math.round(v.panY) + 128 * k + Math.floor(k / 2);
			return { k, panY: v.panY, panX: v.panX, box: box.toJSON(), px, py };
		});
		await p.mouse.click(view.px, view.py);
		const changed = await ev(() => {
			const a = ws.activeTab.document.cel_pixels_at(1, id(13));
			const out = [];
			for (let i = 0; i < a.length; i += 4)
				if (a[i] === 254) out.push([(i / 4) % 256, Math.floor(i / 4 / 256)]);
			return out;
		});
		report.control.push({ width, height, ...view, changed });
		if (changed.length) await ev(() => ws.activeTab.undo());
		await checkpoint(0);
	}
}
