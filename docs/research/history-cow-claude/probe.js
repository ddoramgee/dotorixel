window.writes = [];
const put = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function (value, ...args) {
	if (this.name === 'documents') {
		const row = { id: value.id, start: performance.now() };
		writes.push(row);
		const tx = this.transaction;
		for (const event of ['complete', 'abort'])
			tx.addEventListener(event, () => Object.assign(row, { event, end: performance.now() }));
	}
	return put.call(this, value, ...args);
};
const commit = IDBTransaction.prototype.commit;
IDBTransaction.prototype.commit = function () {
	if (window.failNext && this.objectStoreNames.contains('documents')) {
		window.failNext = false;
		return this.abort();
	}
	return commit.call(this);
};
for (const name of ['instantiateStreaming', 'instantiate']) {
	const instantiate = WebAssembly[name];
	WebAssembly[name] = async (...args) => {
		const r = await instantiate(...args);
		if (r.instance?.exports.memory) window.mem = r.instance.exports.memory;
		return r;
	};
}
const id = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const ink = [254, 13, 70, 255];
function pixels(w, h, l, f, mixed, n, all = window.allCells) {
	const data = new Uint8Array(w * h * 4);
	for (let p = 0; p < w * h; p++) {
		const source = all && n % 2 ? (h - 1 - Math.floor(p / w)) * w + (p % w) : p;
		data[p * 4] = (source + f * 3) % 240;
		data[p * 4 + 1] = l * 50 + f;
		data[p * 4 + 2] = source >> 8;
		data[p * 4 + 3] = mixed && l === 2 ? 128 : 255;
	}
	if (l === 1 && f === 12)
		for (let i = 0; i < n; i++) data.set(ink, (i + (all && (n - i) % 2 ? w * (h - 1) : 0)) * 4);
	return data;
}
function fixture(w, h, mixed) {
	const frames = Array.from({ length: 24 }, (_, i) => ({ id: id(i + 1), durationMs: 50 }));
	return {
		id: id(999),
		name: 'History',
		width: w,
		height: h,
		frames,
		activeFrameId: id(13),
		activeLayerId: id(101),
		nextLayerNumber: 5,
		automaticLayerNames: {},
		timelinePanelCollapsed: false,
		viewport: {
			pixelSize: 1,
			zoom: 1,
			panX: 0,
			panY: 0,
			showGrid: false,
			showOnionSkin: false,
			showCenterGuides: false,
		},
		layers: [0, 1, 2, 3].map((l) => ({
			kind: 'pixel',
			id: id(100 + l),
			name: 'Plane ' + l,
			visible: l !== 3,
			opacity: mixed && l === 1 ? Math.fround(0.15) : 1,
			cels: frames.map(({ id: frameId }, f) => ({ frameId, pixels: pixels(w, h, l, f, mixed, 0) })),
		})),
	};
}
window.begin = ([w, h, mixed, all]) => {
	window.allCells = all;
	ws.addTab();
	ws.openSnapshot(fixture(w, h, mixed));
	ws.shared.activeTool = 'pencil';
	ws.shared.foregroundColor = { r: 254, g: 13, b: 70, a: 255 };
	ws.activeTab.zoomFit();
};
window.dot = (i) => {
	const t = ws.activeTab;
	const start = performance.now();
	t.drawStart(0, 'mouse');
	t.draw({ x: i, y: 0 }, null);
	if (window.allCells) t.document.flip_canvas_vertical();
	t.drawEnd();
	return { start, end: performance.now() };
};
window.check = async ([w, h, mixed, n, db, all]) => {
	const t = ws.activeTab;
	const doc = db
		? await new Promise((resolve) => {
				const request = indexedDB.open('dotorixel');
				request.onsuccess = () => {
					const read = request.result
						.transaction('documents')
						.objectStore('documents')
						.get(id(999));
					read.onsuccess = () => resolve(read.result);
					request.result.close();
				};
			})
		: t.toSnapshot();
	const expected = fixture(w, h, mixed);
	function eq(x, y, label) {
		if (JSON.stringify(x) !== JSON.stringify(y))
			throw Error(label + ' ' + JSON.stringify([x, y]).slice(0, 150));
	}
	for (const k of [
		'width',
		'height',
		'name',
		'id',
		'activeFrameId',
		'activeLayerId',
		'nextLayerNumber',
	])
		eq(doc[k], expected[k], k);
	eq(
		doc.frames.map((f) => [f.id, f.durationMs]),
		expected.frames.map((f) => [f.id, f.durationMs]),
		'frames',
	);
	eq(doc.layers.length, 4, 'layers');
	for (const [l, layer] of doc.layers.entries()) {
		const ref = expected.layers[l];
		for (const k of ['id', 'visible', 'opacity', 'name']) eq(layer[k], ref[k], k);
		eq(layer.cels.length, 24, 'cels');
		for (const [f, c] of layer.cels.entries()) {
			eq(c.frameId, ref.cels[f].frameId, 'id');
			const a = c.pixels,
				b = all || (l === 1 && f === 12) ? pixels(w, h, l, f, mixed, n, all) : ref.cels[f].pixels;
			eq(a.length, b.length, 'bytes');
			for (let i = 0; i < a.length; i++)
				if (a[i] !== b[i]) throw Error([l, f, i, a[i], b[i]].join(','));
		}
	}
	return { n, db, bytes: 96 * w * h * 4, undo: t.canUndo, redo: t.canRedo };
};
window.walk = ([action, n]) => {
	const t = ws.activeTab;
	const start = performance.now();
	t[action]();
	const elapsed = performance.now() - start;
	const a = t.document.cel_pixels_at(1, id(13));
	const b = pixels(t.document.width, t.document.height, 1, 12, true, n);
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) throw Error([action, n, i].join(','));
	return [n, elapsed, t.canUndo, t.canRedo];
};
Object.assign(window, { pixels, id });
window.verifyBranch = () => {
	window.allCells = false;
	const t = ws.activeTab;
	const original = id(13);
	const read = (frame) => t.document.cel_pixels_at(1, frame);
	const before = read(original);
	t.duplicateFrame();
	const copy = t.toSnapshot().activeFrameId;
	if (copy === original) throw Error('copy not selected');
	function verify(index) {
		const expected = before.slice();
		if (index !== null) expected.set(ink, index * 4);
		for (const [frame, data] of [
			[original, before],
			[copy, expected],
		]) {
			const actual = read(frame);
			if (actual.length !== data.length || actual.some((x, i) => x !== data[i]))
				throw Error('duplicate or branch mismatch');
		}
	}
	verify(null);
	dot(150);
	verify(150);
	t.undo();
	if (!t.canRedo) throw Error('missing redo');
	verify(null);
	dot(151);
	if (t.canRedo) throw Error('stale redo');
	verify(151);
	t.undo();
	verify(null);
	t.redo();
	verify(151);
	return { original, copy, branch: true };
};
// Runs after verifyBranch: edits the original instead of the copy, then the whole document,
// comparing every cel of every layer, including the duplicated frame.
window.verifyAllCells = () => {
	const t = ws.activeTab;
	const { width, height } = t.document;
	const frames = t.toSnapshot().frames.map((f) => f.id);
	const read = () =>
		[0, 1, 2, 3].flatMap((l) =>
			frames.map((frame) => ({ l, frame, data: t.document.cel_pixels_at(l, frame) })),
		);
	const base = read();
	const flipped = (data) => {
		const out = new Uint8Array(data.length);
		const row = width * 4;
		for (let y = 0; y < height; y++)
			out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
		return out;
	};
	const inked = (index) => (cel) => {
		if (cel.l !== 1 || cel.frame !== id(13)) return cel.data;
		const out = cel.data.slice();
		out.set(ink, index * 4);
		return out;
	};
	const same = (cel) => cel.data;
	const mirrored = (cel) => flipped(cel.data);
	function verify(expect, step) {
		read().forEach((cel, i) => {
			const expected = expect(base[i]);
			if (cel.data.length !== expected.length || cel.data.some((x, j) => x !== expected[j]))
				throw Error([step, cel.l, cel.frame].join(' '));
		});
	}
	window.allCells = false;
	t.setActiveFrame(id(13));
	dot(152);
	verify(inked(152), 'edit original');
	t.undo();
	verify(same, 'undo original');
	t.flipCanvasVertical();
	verify(mirrored, 'flip');
	t.undo();
	verify(same, 'undo flip');
	t.redo();
	verify(mirrored, 'redo flip');
	t.undo();
	dot(153);
	if (t.canRedo) throw Error('stale redo after flip');
	verify(inked(153), 'branch after flip');
	return { cells: base.length };
};
