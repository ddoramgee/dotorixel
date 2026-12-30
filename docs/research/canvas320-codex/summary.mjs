import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
for (const name of ['opaque256', 'opaque320', 'mixed256', 'mixed320', 'full256', 'full320']) {
	const d = JSON.parse(readFileSync(new URL('./' + name + '.json', import.meta.url)));
	const ok = d.dots.filter((r) => r.write.event === 'complete');
	assert.equal(ok.length, 129);
	assert.equal(d.dots[128].write.event, 'abort');
	const depth = name.startsWith('full') ? 100 : 10;
	assert.equal(d.undo.length, depth);
	assert.equal(d.redo.length, depth);
	if (name === 'full256' && d.failure) assert.match(d.failure, /resource stop/);
	else {
		assert.ok(!d.failure && d.thumb[2]);
		assert.equal(d.restored.index, 2);
	}
	const q = (fn) => {
		const a = ok.map(fn).sort((a, b) => a - b);
		return [0.5, 0.95].map((p) => a[Math.ceil(a.length * p) - 1].toFixed(1)).join('/');
	};
	const memory = (at) => (d.samples.find((r) => r.at === at).wasm / 1048576).toFixed(1);
	const peak = Math.max(...d.samples.flatMap((r) => r.rssKiB)) / 1024;
	console.log(
		[
			name,
			q((r) => r.end - r.start),
			q((r) => r.write.end - r.start),
			memory(100),
			memory(130),
			memory('redo' + depth),
			peak.toFixed(1),
			d.reloadMs?.toFixed(1),
		].join(' | '),
	);
}
