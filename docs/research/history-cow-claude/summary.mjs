import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
function quantiles(values) {
	if (!values.length) return '—';
	values.sort((a, b) => a - b);
	return [0.5, 0.95].map((p) => values[Math.ceil(p * values.length) - 1].toFixed(1)).join('/');
}
for (const file of readdirSync(import.meta.dirname)
	.filter((name) => name.endsWith('.json'))
	.sort()) {
	const d = JSON.parse(readFileSync(new URL(file, import.meta.url)));
	const ok = d.dots.filter((r) => r.write.event === 'complete');
	if (d.failure) assert.equal(d.failure, 'resource stop');
	else {
		assert.equal(ok.length, 129);
		assert.equal(d.dots[128].write.event, 'abort');
		assert.equal(d.undo.length, 100);
		assert.equal(d.redo.length, 100);
		assert.ok(d.thumb[2] && d.independence.branch && d.allCells.cells === 100);
		assert.equal(d.checks.at(-1).n, 130);
		assert.deepEqual(d.restored.tabs, d.layout.tabs);
	}
	const samples = d.samples.filter((r) => !['reload', 'branch'].includes(r.at));
	const peakWasm = Math.max(...samples.map((r) => r.wasm)) / 1048576;
	const peakRSS = Math.max(...samples.flatMap((r) => r.rssKiB)) / 1024;
	const wasmAt = (n) => (samples.find((r) => r.at === n)?.wasm / 1048576).toFixed(1);
	console.log(
		'| ' +
			[
				d.mode,
				wasmAt(100),
				wasmAt(130),
				peakWasm.toFixed(1),
				peakRSS.toFixed(1),
				quantiles(ok.map((r) => r.end - r.start)),
				quantiles(ok.map((r) => r.write.end - r.start)),
				...['undo', 'redo'].map((action) => quantiles((d[action] ?? []).map((r) => r[1]))),
				d.failure ? samples.at(-1).at : '완료',
			].join(' | ') +
			' |',
	);
}
