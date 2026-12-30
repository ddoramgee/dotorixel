import assert from 'node:assert/strict';

export async function lifecycle({ p, ev, report, sample, ready, select, stroke, kind, variant }) {
	const original = {
		id: '10000000-0000-4000-8000-000000000105',
		placement: { x: 0, y: 0, scale: Math.fround(0.08), rotation: 0 },
		red: 255,
	};
	const scale = Math.fround(256 / 3002);
	const center = (n) => (256 - Math.fround(n * scale)) / 2;
	const fit = { x: center(3000), y: center(3002), scale, rotation: 0 };
	for (const i of [1, 0]) {
		await select(i);
		await stroke(0);
	}
	const peer = await ev(() => ws.tabs[1].stats());
	async function inspect(at, expected) {
		await sample(at);
		const rows = await ev(
			async (expected) => {
				const db = await new Promise((resolve, reject) => {
					const req = indexedDB.open('dotorixel');
					req.onsuccess = () => resolve(req.result);
					req.onerror = () => reject(req.error);
				});
				const rows = [];
				for (const [i, t] of ws.tabs.entries()) {
					const stored = await new Promise((resolve, reject) => {
						const req = db.transaction('documents').objectStore('documents').get(t.documentId);
						req.onsuccess = () => resolve(req.result);
						req.onerror = () => reject(req.error);
					});
					for (const [source, doc] of [
						['live', t.toSnapshot()],
						['stored', stored],
					]) {
						const refs = doc.layers.filter((l) => l.kind === 'reference');
						if (refs.length !== Number(!!expected[i])) throw Error('reference count');
						const cel = doc.layers.find((l) => l.id === id(101)).cels[12].pixels;
						const pattern = pixels(256, 256, 1, 12, false, 1, false);
						if (cel.length !== pattern.length || cel.some((v, j) => v !== pattern[j]))
							throw Error('cel');
						const r = refs[0];
						let ref = null;
						if (r) {
							if (r.sourceBlob.type !== 'image/png') throw Error('missing PNG');
							const bitmap = await createImageBitmap(r.sourceBlob);
							const c = new OffscreenCanvas(bitmap.width, bitmap.height);
							const ctx = c.getContext('2d');
							ctx.drawImage(bitmap, 0, 0);
							bitmap.close();
							const raw = ctx.getImageData(0, 0, c.width, c.height).data;
							if (
								c.width !== 3000 ||
								c.height !== 3002 ||
								r.naturalWidth !== c.width ||
								r.naturalHeight !== c.height
							)
								throw Error('reference dimensions');
							for (let j = 0; j < raw.length; j++) {
								if (
									raw[j] !== (j % 4 === 0 ? expected[i].red : 255) ||
									(source === 'live' && r.sourceRgba[j] !== raw[j])
								)
									throw Error('source mismatch');
							}
							ref = { id: r.id, placement: r.placement, red: raw[0] };
						}
						rows.push({ i, source, ref, documentId: t.documentId, stats: t.stats() });
					}
				}
				db.close();
				return rows;
			},
			[expected, original],
		);
		assert.equal(rows.length, 4);
		for (const row of rows) {
			assert.deepEqual(row.ref, row.i ? original : expected);
			assert.equal(row.documentId, report.layout.tabs[row.i][0]);
			if (at === 'reload') assert.deepEqual(row.stats.slice(0, 3), [0, 0, 0]);
			else if (row.i) assert.deepEqual(row.stats, peer);
		}
		report.checks.push({ at, rows });
		return rows[0].stats;
	}
	async function change(action) {
		const { start, key } = await ev(
			async ([action, original]) => {
				const t = ws.activeTab;
				const start = writes.length;
				let key;
				if (action === 'replace') {
					const c = new OffscreenCanvas(3000, 3002);
					const ctx = c.getContext('2d');
					ctx.fillStyle = 'cyan';
					ctx.fillRect(0, 0, 3000, 3002);
					key = t.setReferenceLayer({
						name: 'Cyan',
						sourceBlob: await c.convertToBlob(),
						sourceRgba: ctx.getImageData(0, 0, 3000, 3002).data,
						naturalWidth: 3000,
						naturalHeight: 3002,
					});
				} else if (action === 'remove') t.removeLayer(original.id);
				else t[action]();
				return { start, key };
			},
			[action, original],
		);
		await p.waitForFunction(
			(start) =>
				writes.slice(start).some((w) => w.id === ws.activeTab.documentId && w.event === 'complete'),
			start,
		);
		return key;
	}
	await inspect('before', original);
	const key = await change(kind);
	if (kind === 'replace') assert.ok(key && key !== original.id);
	const changed = key ? { id: key, placement: fit, red: 0 } : null;
	const end = await inspect(kind, changed);
	const depth = variant === 'shared' ? 2 : 1;
	assert.deepEqual(end.slice(0, 2), [depth, 0]);
	assert.ok(end[2] >= 36024000 && end[2] <= 64 * 1048576);
	await change('undo');
	assert.deepEqual(await inspect('undo', original), [depth - 1, 1, ...end.slice(2)]);
	await change('redo');
	assert.deepEqual(await inspect('redo', changed), end);
	await p.waitForTimeout(3200);
	report.saves = await ev(() => writes);
	await p.reload();
	await ready();
	await inspect('reload', changed);
	assert.deepEqual(report.errors, []);
}
