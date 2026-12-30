window.writes = [];
window.orders = [];
let current,
	stage,
	outstanding = 0;
const now = () => performance.now();
window.captureStart = (id) => {
	current = {
		id,
		start: now(),
		wasm: mem.buffer.byteLength,
		concurrent: ++outstanding,
		bridge: 0,
		snapshot: 0,
		serialize: 0,
	};
	stage = 'snapshot';
	writes.push(current);
};
window.captured = () => {
	current.prepared = now();
	stage = 'serialize';
};
window.serialized = () => {
	current.ready = now();
	current.after = mem.buffer.byteLength;
	stage = null;
	if (current.after >= 3400 * 1048576) throw Error('WASM stop');
};
const slice = Uint8Array.prototype.slice;
Uint8Array.prototype.slice = function (...args) {
	const result = slice.apply(this, args);
	if (stage) current[this.buffer === mem.buffer ? 'bridge' : stage] += result.byteLength;
	return result;
};
window.countOutstanding = () => outstanding;
const transactions = new WeakMap();
const transaction = IDBDatabase.prototype.transaction;
IDBDatabase.prototype.transaction = function (...args) {
	const tx = transaction.apply(this, args);
	const rows = [];
	transactions.set(tx, rows);
	// Register before idb's tx.done handler can resume the next snapshot.
	for (const event of ['complete', 'abort'])
		tx.addEventListener(event, () => {
			const end = now();
			for (const row of rows) {
				if (row.put) outstanding--;
				Object.assign(row, { event, end });
			}
		});
	return tx;
};
const put = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function (value, ...args) {
	if (this.name === 'workspace' && value.id === 'current') {
		const row = { order: value.tabOrder, active: value.activeTabIndex };
		orders.push(row);
		transactions.get(this.transaction).push(row);
	}
	if (this.name === 'documents') {
		const row = writes.find((r) => r.id === value.id && !r.put);
		if (!row) return put.call(this, value, ...args);
		Object.assign(row, {
			put: now(),
			updated: value.updatedAt,
			wasm: mem.buffer.byteLength,
			cells: value.layers.reduce(
				(n, l) => n + (l.cels?.reduce((a, c) => a + c.pixels.byteLength, 0) ?? 0),
				0,
			),
			blob: value.layers.find((l) => l.kind === 'reference')?.sourceBlob.size ?? 0,
		});
		transactions.get(this.transaction).push(row);
	}
	return put.call(this, value, ...args);
};
const commit = IDBTransaction.prototype.commit;
IDBTransaction.prototype.commit = function () {
	if (this.objectStoreNames.contains('documents') && window.failNext && --window.failNext === 0) {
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
		data[p * 4 + 1] = l * 50 + f + window.art;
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
		id: id(999 - window.art),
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
window.begin = async ([all, ref, i, prepare]) => {
	window.allCells = all;
	{
		window.art = i;
		const snap = fixture(256, 256, false);
		snap.id = id(999 - i);
		if (ref) {
			const c = document.createElement('canvas');
			c.width = 3000;
			c.height = 3002;
			const ctx = c.getContext('2d');
			ctx.fillStyle = 'rgb(' + [255 - i, 255 - i, 255 - i].join(',') + ')';
			ctx.fillRect(0, 0, c.width, c.height);
			const rgba = new Uint8Array(36024000).fill(255);
			for (let j = 0; j < rgba.length; j++) if (j % 4 !== 3) rgba[j] -= i;
			const sourceBlob = await new Promise((resolve) => c.toBlob(resolve));
			snap.layers.push({
				kind: 'reference',
				id: id(105),
				name: 'Earth size',
				visible: true,
				opacity: 1,
				sourceBlob,
				sourceRgba: rgba,
				naturalWidth: 3000,
				naturalHeight: 3002,
				placement: { x: 0, y: 0, scale: 0.08, rotation: 0 },
			});
		}
		if (prepare) return snap;
		ws.openSnapshot(snap);
		if (!i) ws.closeTab(0);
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
	if (window.allCells) t.document.flip_canvas_vertical();
	t.drawEnd();
	return { start, end: performance.now() };
};
window.check = async ([w, h, mixed, n, db, all, refImage]) => {
	const t = ws.tabs.find((t) => t.documentId === id(999 - window.art)) ?? ws.activeTab;
	const doc = db
		? await new Promise((resolve) => {
				const request = indexedDB.open('dotorixel');
				request.onsuccess = () => {
					const read = request.result
						.transaction('documents')
						.objectStore('documents')
						.get(id(999 - window.art));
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
	eq(doc.layers.length, refImage ? 5 : 4, 'layers');
	if (refImage) {
		const layer = doc.layers[0];
		eq(
			[layer.kind, layer.naturalWidth, layer.naturalHeight],
			['reference', 3000, 3002],
			'reference',
		);
		if (!layer.sourceBlob.size) throw Error('PNG missing');
		if (
			!db &&
			(layer.sourceRgba.length !== 36024000 ||
				layer.sourceRgba.some((v, j) => v !== (j % 4 === 3 ? 255 : 255 - window.art)))
		)
			throw Error('reference pixels');
	}
	for (const [l, layer] of doc.layers.slice(refImage ? 1 : 0).entries()) {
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
	return { tab: ws.activeIndex, n, db, bytes: 96 * w * h * 4, undo: t.canUndo, redo: t.canRedo };
};
Object.assign(window, { id, ink, pixels });
window.ids = () => ws.tabs.map((t) => t.documentId);
window.editAll = (i) => {
	// Keep the actual stroke and journal but route this burst through debounce.
	const commit = queue.commitStroke;
	queue.commitStroke = (key) => {
		queue.discardStroke(key);
		queue.markDirty(key);
	};
	try {
		for (let k = 0; k < ws.tabs.length; k++) {
			ws.setActiveTab(k);
			dot(Array.isArray(i) ? i[k] : i);
		}
	} finally {
		queue.commitStroke = commit;
	}
};
window.readOrder = async () =>
	new Promise((resolve) => {
		const request = indexedDB.open('dotorixel');
		request.onsuccess = () => {
			const read = request.result.transaction('workspace').objectStore('workspace').get('current');
			read.onsuccess = () => resolve([read.result.tabOrder, read.result.activeTabIndex]);
			request.result.close();
		};
	});
window.round = async (i, kind) => {
	const startIndex = writes.length;
	editAll(i);
	if (Array.isArray(i)) i = i.at(-1);
	const start = now();
	const delays = [];
	let due = start + 8;
	const timer = setInterval(() => {
		delays.push(now() - due);
		due = now() + 8;
	}, 8);
	const inputs = [];
	if (kind === 'debounce') {
		while (writes.length === startIndex && now() - start < 5000)
			await new Promise((r) => setTimeout(r, 10));
	} else if (kind === 'burst') {
		const input = new Promise((resolve) =>
			setTimeout(() => {
				for (let k = 0; k < 3; k++) inputs.push(dot(i + k + 1));
				resolve(queue.flush('exit'));
			}, 0),
		);
		await Promise.all([queue.flush(), input]);
	} else await queue.flush();
	await queue.whenIdle();
	await new Promise((r) => setTimeout(r, 12));
	clearInterval(timer);
	const rows = writes.slice(startIndex);
	if (!rows.length || rows.some((r) => r.event !== 'complete') || pending().length || outstanding)
		throw Error('incomplete');
	return {
		kind,
		start,
		inputs,
		delays,
		rows,
		ms: rows.at(-1).end - rows[0].start,
		last: ids().map((id) => rows.findLast((r) => r.id === id).end - rows[0].start),
	};
};
