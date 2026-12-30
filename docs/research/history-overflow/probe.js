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
		if (r.instance?.exports.memory)
			window.mem = r.instance.exports.memory;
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
		for (let i = 0; i < n; i++)
			data.set(ink, (i + (all && (n - i) % 2 ? w * (h - 1) : 0)) * 4);
	return data;
}
function fixture(w, h, mixed) {
	const frames = Array.from({ length: 24 }, (_, i) => ({ id: id(i + 1), durationMs: 50 }));
	return {
		id: id(999 - ws.activeIndex),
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
window.begin = async ([all, ref, tabs]) => {
	window.allCells = all;
	for (let i = 0; i < tabs; i++) {
		const snap = fixture(8, 8, false);
		snap.id = id(999 - i);
		if (ref) {
			const c = document.createElement('canvas');
			c.width = 10;
			c.height = 12;
			const ctx = c.getContext('2d');
			ctx.fillStyle = 'white';
			ctx.fillRect(0, 0, c.width, c.height);
			const sourceBlob = await new Promise((resolve) => c.toBlob(resolve));
			snap.layers.push({
				kind: 'reference',
				id: id(105),
				name: 'Earth size',
				visible: true,
				opacity: 1,
				sourceBlob,
				sourceRgba: new Uint8Array(480).fill(255),
				naturalWidth: 10,
				naturalHeight: 12,
				placement: { x: 0, y: 0, scale: 0.08, rotation: 0 },
			});
		}
		ws.openSnapshot(snap);
		if (!i)
			ws.closeTab(0);
		ws.activeTab.zoomFit();
	}
	ws.shared.activeTool = 'pencil';
	ws.shared.foregroundColor = { r: 254, g: 13, b: 70, a: 255 };
};
window.dot = (i) => {
	const t = ws.activeTab;
	const start = performance.now();
	t.drawStart(0, 'mouse');
	t.draw({ x: i, y: 0 }, null);
	if (window.allCells)
		t.document.flip_canvas_vertical();
	t.drawEnd();
	return { start, end: performance.now() };
};
window.state = () => ({
	saver: saver.probe(), writes: writes.length,
	tabs: ws.tabs.map(t => ({
		id: t.documentId, stats: t.stats(), addresses: [...t.probe().addresses(t.document)],
		data: JSON.stringify(t.toSnapshot())
	}))
});
window.stored = async () => {
	const db = await new Promise(resolve => {
		const r = indexedDB.open('dotorixel');
		r.onsuccess = () => resolve(r.result);
	});
	const rows = await new Promise(resolve => {
		const r = db.transaction('documents').objectStore('documents').getAll();
		r.onsuccess = () => resolve(r.result);
	});
	db.close();
	return Promise.all(rows.map(async (row) => {
		const blob = row.layers[0].sourceBlob;
		return { id: row.id, data: JSON.stringify(row), png: [...new Uint8Array(await blob.arrayBuffer())] };
	}));
};
window.verify = async (index, n, flip, extra = -1, db = false) => {
	const t = ws.tabs[index];
	const doc = db ? JSON.parse((await stored()).find(x => x.id === t.documentId).data) : t.toSnapshot();
	const ref = doc.layers[0];
	if (ref.id !== id(105) || doc.layers.length !== 5 || ref.naturalWidth !== 10 || ref.naturalHeight !== 12)
		throw Error('reference');
	if (!db && (ref.sourceRgba.length !== 480 || ref.sourceRgba.some(x => x !== 255)))
		throw Error('decoded reference');
	let count = 0;
	for (const [l, layer] of doc.layers.slice(1).entries()) {
		for (const [f, cel] of layer.cels.entries()) {
			const expected = pixels(8, 8, l, f, false, n, false);
			if (extra >= 0 && l === 1 && f === 12)
				expected.set(ink, (extra + (flip ? 56 : 0)) * 4);
			for (let j = 0; j < 256; j++) {
				const source = flip ? (7 - Math.floor(j / 32)) * 32 + j % 32 : j;
				if (cel.pixels[j] !== expected[source])
					throw Error([index, n, flip, extra, db, l, f, j, cel.pixels[j], expected[source]].join(','));
			}
			count++;
		}
	}
	if (count !== 96)
		throw Error('cel count');
	return [index, n, flip, extra, db, count, t.stats()];
};
window.attempt = async ([space, answer, fail, accepted]) => {
	const db = await stored();
	const baseline = state();
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
	let notice = null;
	window.policy = { space, fail };
	if (answer !== 'missing')
		policy.confirm = (text, choice) => {
			if (!same(state(), baseline))
				throw Error('changed before confirmation');
			notice = [text, choice];
			return answer;
		};
	ws.activeTab.flipCanvasVertical();
	const after = state();
	if (!same(after.tabs[1], baseline.tabs[1]))
		throw Error('second tab changed');
	if (!accepted && !same(after, baseline))
		throw Error('rollback ' + JSON.stringify([baseline.saver, after.saver]));
	if (!same(await stored(), db))
		throw Error('storage changed');
	return { space, answer, fail, notice, before: baseline.tabs.map(t => t.stats), after: after.tabs.map(t => t.stats),
		saves: [baseline.saver, after.saver], writes: [baseline.writes, after.writes],
		distinct: after.tabs.map(t => new Set(t.addresses).size) };
};
