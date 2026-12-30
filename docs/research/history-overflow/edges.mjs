import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initSync, WasmDocument, WasmHistoryManager, WasmColor, } from '../../../target/overflow/wasm/pkg/dotorixel_wasm.js';
initSync({ module: readFileSync('target/overflow/wasm/pkg/dotorixel_wasm_bg.wasm') });
const layer = '10000000-0000-4000-8000-000000000001';
function scenario(limit) {
	const h = new WasmHistoryManager(100);
	if (limit !== undefined)
		h.set_budget(limit);
	let doc = new WasmDocument(8, 8, layer, 'test');
	const stats = () => Array.from(h.stats(doc));
	function edit(change) {
		h.begin_edit(doc);
		change(doc);
		return h.end_edit(doc);
	}
	const paint = (n) => edit((d) => d.set_pixel(0, 0, new WasmColor(n, 0, 0, 255)));
	const walk = (action) => {
		const next = h[action](doc);
		assert.ok(next);
		doc.free();
		doc = next;
	};
	return {
		stats,
		paint,
		edit,
		undo: () => walk('undo_document'),
		redo: () => walk('redo_document'),
		pixel: () => doc.cel_pixels_at(0, doc.active_frame_id())[0],
	};
}
const calibration = scenario();
calibration.paint(1);
calibration.paint(2);
const cost = calibration.stats()[2];
for (const delta of [-1, 0, 1]) {
	const t = scenario(cost + delta);
	t.paint(1);
	t.paint(2);
	const expected = delta < 0 ? 1 : 2;
	assert.deepEqual(t.stats().slice(0, 2), [expected, 0]);
	t.undo();
	assert.equal(t.pixel(), 1);
	const before = t.stats();
	assert.equal(t.paint(1), false);
	assert.deepEqual(t.stats(), before);
	t.redo();
	assert.equal(t.pixel(), 2);
	console.log({ cost, delta, expected });
}
const large = scenario(614);
const small = large.stats()[4];
large.edit((d) => d.add_layer('10000000-0000-4000-8000-000000000002', 'second'));
const [, , additional, total, minimum] = large.stats();
assert.equal(minimum, small);
assert.equal(total - small, additional);
large.undo();
assert.deepEqual(large.stats(), [0, 1, additional, total, small]);
large.redo();
assert.deepEqual(large.stats(), [1, 0, additional, total, small]);
large.undo();
const before = large.stats();
assert.equal(large.edit((d) => d.set_pixel(0, 0, new WasmColor(0, 0, 0, 0))), false);
const after = large.stats();
assert.deepEqual(after, before);
assert.equal(large.pixel(), 0);
large.redo();
assert.equal(large.pixel(), 0);
console.log({ sameValueBefore: before, sameValueAfter: after });
// Equal bytes on different allocations must still pay for both sources.
function equalSources(width) {
	const t = scenario(64 * 1048576);
	for (const suffix of [2, 3]) {
		assert.ok(t.edit((doc) => doc.add_reference_layer(layer.slice(0, -1) + suffix, 'same', new Uint8Array(width * 4).fill(255), width, 1)));
	}
	const end = t.stats();
	t.undo();
	assert.deepEqual(t.stats(), [1, 1, ...end.slice(2)]);
	t.redo();
	assert.deepEqual(t.stats(), end);
	return end;
}
const narrow = equalSources(1);
const wide = equalSources(101);
assert.equal(wide[2] - narrow[2], 2 * 100 * 4);
console.log({ narrow, wide });
const step = scenario();
step.paint(1);
const bytes = step.stats()[2];
for (const difference of [-1, 0, 1]) {
	const budget = bytes - difference;
	const t = scenario(budget);
	const before = t.stats();
	assert.equal(t.paint(1), difference <= 0);
	assert.equal(t.pixel(), difference > 0 ? 0 : 1);
	if (difference > 0)
		assert.deepEqual(t.stats(), before);
	console.log({ bytes, budget, difference, after: t.stats() });
}
const cap = scenario();
for (let n = 1; n <= 101; n++)
	assert.ok(cap.paint(n));
for (let n = 100; n >= 1; n--) {
	assert.deepEqual(cap.stats().slice(0, 2), [n, 100 - n]);
	cap.undo();
	assert.equal(cap.pixel(), n);
}
assert.deepEqual(cap.stats().slice(0, 2), [0, 100]);
for (let n = 2; n <= 101; n++) {
	cap.redo();
	assert.equal(cap.pixel(), n);
}
console.log({ after101: cap.stats() });
// A symmetric canvas stages detached but identical pixels. Never prompt or publish.
const blank = new WasmDocument(8, 8, layer, 'blank');
const h = new WasmHistoryManager(100);
h.set_budget(1);
const candidate = h.stage_flip(blank, true);
const addresses = h.addresses(blank);
assert.equal(h.needs_consent(blank, candidate), false);
assert.equal(h.publish(blank, candidate, true, false), false);
assert.deepEqual(h.addresses(blank), addresses);
assert.deepEqual([...h.stats(blank)].slice(0, 3), [0, 0, 0]);
console.log({ unchangedFlip: [...h.stats(blank)] });
