import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const expectedStates = [
	'start', 'plain', 'maximum', 'reset', 'drawn', 'undo', 'redo', 'blank', 'paused',
	'size72', 'size64', 'size56', 'size256', 'in1', 'in2', 'in3', 'in4',
	'pan', 'out', 'grid', 'guides', 'selection', 'clear', 'reference'
].sort();

function summarize(samples, key) {
	const values = samples.map((s) => s[key]).sort((a, b) => a - b);
	const median = (values[47] + values[48]) / 2;
	return [median, values[Math.ceil(0.9 * values.length) - 1]].map((t) => t.toFixed(2)).join(' / ');
}

for (const engine of ['chromium', 'firefox', 'webkit']) {
	const { browser, before, after, trials } = JSON.parse(
		readFileSync(resolve(process.argv[2], engine + '.json'))
	);
	for (const [version, states] of Object.entries({ before, after })) {
		assert.deepEqual(Object.keys(states).sort(), expectedStates, `${engine} ${version} capture names`);
	}
	assert.deepEqual(after, before);
	assert.deepEqual(
		[after.size72.scale, after.size64.scale, after.size56.scale, after.maximum.scale],
		[7, 8, 9, 512]
	);
	console.log(engine, browser, expectedStates.length, 'matches');
	if (engine !== 'chromium') continue;
	assert.equal(trials.length, 14);
	for (const n of [64, 256]) {
		for (const base of [true, false]) {
			const samples = [];
			for (const trial of trials.filter((t) => t.base === base)) {
				const group = trial.cases.find((c) => c.n === n).samples;
				assert.equal(group.length, 16);
				assert(
					group.every(
						(s) => s.w === n && s.h === n && s.scale === 512 / n && s.base === base && s.ms >= s.checker
					)
				);
				if (trial.round > 0) samples.push(...group);
			}
			assert.equal(samples.length, 96);
			console.log(
				n,
				base ? 'original' : 'tile',
				summarize(samples, 'checker'),
				summarize(samples, 'ms')
			);
		}
	}
}
