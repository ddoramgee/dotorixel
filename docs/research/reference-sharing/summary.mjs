import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const dir = 'docs/research/reference-sharing/';
const mib = 1048576;
const pair = (values) => {
	values.sort((a, b) => a - b);
	return [0.5, 0.95].map((q) => values[Math.ceil(values.length * q) - 1].toFixed(1)).join('/');
};
console.log('# Per-tab results\n');
console.log(
	'Memory columns show whole-page sampled peaks repeated for both tabs. Latencies are p50/p95 in ms. Each row has 130 strokes and 129 successful saves. Undo and redo each have as many samples as the retained depth.\n',
);
console.log(
	'| Run | Tab | Undo+redo at end → oldest | Extra B | WASM MiB | RSS MiB | Stroke | Save | Stroke to saved | Undo | Redo |',
);
console.log('|---|---:|---|---:|---:|---:|---|---|---|---|---|');
for (const count of [1, 2])
	for (const image of ['ref'])
		for (const kind of ['one', 'all'])
			for (const variant of ['deep', 'shared']) {
				const mode = [variant, kind, image, count].join('-');
				const r = JSON.parse(readFileSync(dir + mode + '.json'));
				assert.ok(!r.failure);
				assert.equal(r.tabs.length, count);
				assert.equal(r.errors.length, count);
				assert.equal(r.checks.length, 9 * count);
				const peak = (fn) => Math.max(...r.samples.map(fn)).toFixed(1);
				for (const row of r.samples) {
					assert.ok(
						row.rssKiB.length === 1 &&
							row.rssKiB[0] < 3300 * 1024 &&
							row.wasm < 3400 * mib &&
							Number(row.pressure.match(/(\d+)%/)[1]) >= 15,
					);
					for (const [u, v, b, total, min] of row.stats)
						assert.ok(u + v <= 100 && b === total - min && b <= 64 * mib);
				}
				for (const [i, t] of r.tabs.entries()) {
					const dots = r.dots.filter((x) => x.tab === i);
					const saves = dots.filter((x) => x.write.event === 'complete');
					assert.equal(dots.length, 130);
					assert.equal(saves.length, 129);
					assert.equal(dots[128].write.event, 'abort');
					const [u, v, b] = t.end;
					const first = r.samples.find((x) => x.tab === i && x.at === 1).stats[i][2];
					assert.equal(u, Math.min(100, Math.floor((64 * mib) / first)));
					assert.equal(b, first * u);
					assert.equal(v, 0);
					assert.equal(t.undo.length, u);
					assert.equal(t.redo.length, u);
					assert.deepEqual(t.undo.at(-1)[4].slice(0, 3), [0, u, b]);
					assert.deepEqual(t.redo.at(-1)[4], t.end);
					assert.deepEqual(t.branch.before, t.branch.noop);
					assert.deepEqual(t.branch.before, t.branch.cancel);
					assert.deepEqual(t.branch.branch, t.end);
					const fields = [
						mode,
						i + 1,
						u + '+0 → 0+' + u,
						b,
						peak((x) => x.wasm / mib),
						peak((x) => x.rssKiB[0] / 1024),
						pair(dots.map((x) => x.end - x.start)),
						pair(saves.map((x) => x.write.end - x.write.start)),
						pair(saves.map((x) => x.write.end - x.start)),
						pair(t.undo.map((x) => x[1])),
						pair(t.redo.map((x) => x[1])),
					];
					console.log('| ' + fields.join(' | ') + ' |');
				}
			}

console.log('\n## Reference changes after one pencil stroke\n');
console.log('| Run | Depth | Extra B | Union B | Minimum B | WASM MiB | RSS MiB |');
console.log('|---|---:|---:|---:|---:|---:|---:|');
for (const kind of ['replace', 'remove']) {
	for (const variant of ['deep', 'shared']) {
		const mode = [variant, kind, 'ref', 2].join('-');
		const r = JSON.parse(readFileSync(dir + mode + '.json'));
		assert.ok(!r.failure && !r.errors.length);
		assert.deepEqual(
			r.checks.map((c) => c.at),
			['before', kind, 'undo', 'redo', 'reload'],
		);
		const [before, after, undo, redo, reload] = r.checks.map((c) => c.rows);
		const [depth, v, b, total, min] = after[0].stats;
		assert.equal(depth, variant === 'deep' ? 1 : 2);
		assert.equal(v, 0);
		assert.equal(b, total - min);
		assert.ok(b > 36024000 && b <= 64 * mib);
		assert.deepEqual(undo[0].stats, [depth - 1, 1, b, total, min]);
		assert.deepEqual(redo[0].stats, after[0].stats);
		for (const { rows } of r.checks) {
			assert.equal(rows.length, 4);
			assert.deepEqual(rows[0].ref, rows[1].ref);
			for (const peer of rows.slice(2)) assert.deepEqual(peer.ref, before[2].ref);
		}
		assert.deepEqual(undo[0].ref, before[0].ref);
		assert.deepEqual(redo[0].ref, after[0].ref);
		assert.deepEqual(reload[0].ref, after[0].ref);
		assert.equal(after[0].ref?.red, kind === 'remove' ? undefined : 0);
		const peak = (fn) => Math.max(...r.samples.map(fn)).toFixed(1);
		console.log(
			'| ' +
				[
					mode,
					depth,
					b,
					total,
					min,
					peak((x) => x.wasm / mib),
					peak((x) => x.rssKiB[0] / 1024),
				].join(' | ') +
				' |',
		);
	}
}
