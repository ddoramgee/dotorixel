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
function pixels(w, h, l, f, mixed, n) {
	const data = new Uint8Array(w * h * 4);
	for (let p = 0; p < w * h; p++) {
		data[p * 4] = (p + f * 3) % 240;
		data[p * 4 + 1] = l * 50 + f;
		data[p * 4 + 2] = p >> 8;
		data[p * 4 + 3] = mixed && l === 2 ? 128 : 255;
	}
	if (l === 1 && f === 12) for (let i = 0; i < n; i++) data.set(ink, i * 4);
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
window.begin = ([w, h, mixed]) => {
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
	t.drawEnd();
	return { start, end: performance.now() };
};
window.check = async ([w, h, mixed, n, db]) => {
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
				b = l === 1 && f === 12 ? pixels(w, h, l, f, mixed, n) : ref.cels[f].pixels;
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
	const a = t.document.cel_pixels_at(1, id(13));
	const b = pixels(t.document.width, t.document.height, 1, 12, true, n);
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) throw Error([action, n, i].join(','));
	return [n, performance.now() - start, t.canUndo, t.canRedo];
};
Object.assign(window, { pixels, id });
