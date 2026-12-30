import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	initSync,
	WasmDocument,
	WasmHistoryManager,
	WasmColor,
} from '../../../target/budget/wasm/pkg/dotorixel_wasm.js';
initSync({ module: readFileSync('target/budget/wasm/pkg/dotorixel_wasm_bg.wasm') });
const layer = '10000000-0000-4000-8000-000000000001';
function scenario(limit) {
	const h = new WasmHistoryManager(100);
	if (limit !== undefined) h.set_budget(limit);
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
const large = scenario();
const small = large.stats()[4];
large.edit((d) => d.add_layer('10000000-0000-4000-8000-000000000002', 'second'));
const [, , additional, total, minimum] = large.stats();
assert.equal(minimum, small);
assert.equal(total - small, additional);
large.undo();
assert.deepEqual(large.stats(), [0, 1, additional, total, small]);
large.redo();
assert.deepEqual(large.stats(), [1, 0, additional, total, small]);

// Decision model only. Stage a proposal without touching the live stacks.
function propose(state, next, budget, headroom, consent) {
	assert.ok(next.bytes > budget);
	if (!headroom || !consent) return state;
	return { undo: [state.current], current: next, redo: [] };
}
const live = { undo: [1, 2], current: 3, redo: [4] };
for (const budget of [64, 128]) {
	const next = { bytes: budget * 1048576 + 1 };
	for (const space of [true, false])
		for (const consent of [true, false]) {
			const out = propose(live, next, budget * 1048576, space, consent);
			if (space && consent) assert.deepEqual(out, { undo: [3], current: next, redo: [] });
			else assert.equal(out, live);
			assert.deepEqual(live, { undo: [1, 2], current: 3, redo: [4] });
		}
}
console.log('Variable-size round trip and 8 simulated oversize decisions passed');

// Regression probe: returning to the same pixel value can still detach a shared cel.
large.undo();
const before = large.stats();
assert.equal(
	large.edit((d) => d.set_pixel(0, 0, new WasmColor(0, 0, 0, 0))),
	false,
);
const after = large.stats();
assert.deepEqual(after.slice(0, 2), before.slice(0, 2));
assert.equal(large.pixel(), 0);
large.redo();
assert.equal(large.pixel(), 0);
console.log({ sameValueBefore: before, sameValueAfter: after });
