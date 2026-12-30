import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const mib = 1048576;
const fixed = (n) => n.toFixed(1);
const range = (a) => [Math.min(...a), Math.max(...a)].join('–');
const latency = (a) => {
	a.sort((a, b) => a - b);
	return a.length ? [0.5, 0.95].map((q) => fixed(a[Math.ceil(a.length * q) - 1])).join('/') : '—';
};
const table = (header, rows) =>
	[header, header.map(() => '---'), ...rows].map((a) => '| ' + a.join(' | ') + ' |').join('\n');
const memory = [],
	timings = [],
	stages = [],
	system = [];
const phases = [
	'init',
	'add',
	'switch',
	'edit',
	'abort',
	'retry',
	'undo',
	'redo',
	'check',
	'settle',
	'reload',
	'verify',
	'close',
	'reuse',
];
for (const n of [1, 2, 4])
	for (const image of ['none', 'ref'])
		for (const kind of ['one', 'all']) {
			const mode = ['shared', kind, image, n].join('-');
			const r = JSON.parse(readFileSync(new URL(mode + '.json', import.meta.url)));
			const key = [n, image, kind].join(' ');
			const all = kind === 'all',
				depth = all ? 2 : 100,
				steps = all ? 10 : 110;
			assert.ok(!r.failure && !r.stop);
			assert.equal(r.full.length, n);
			assert.equal(r.checks.length, n * 8);
			assert.equal(r.dots.length, steps * n);
			assert.equal(r.errors.length, n);
			assert.equal(r.saves.filter((w) => w.event === 'abort').length, n);
			assert.ok(r.saves.every((w) => w.cells === 24 * mib && !!w.blob === (image === 'ref')));
			for (const [i, b] of r.full.entries()) {
				assert.deepEqual(b, r.full[0]);
				assert.equal(b[0], depth);
				assert.equal(r.tabs[i].undo.length, depth);
				assert.equal(r.tabs[i].redo.length, depth);
				assert.equal(r.dots.filter((d) => d.tab === i && d.write.id === r.ids[i]).length, steps);
			}
			if (all && n > 1) assert.equal(r.batch, 2);
			const s = r.samples;
			const delayed = r.saves.slice(s.findLast((x) => x.at === 'redoCheck').saves);
			assert.deepEqual(delayed.map((w) => w.id).sort(), [...r.ids].sort());
			assert.ok(delayed.every((w) => w.event === 'complete'));
			assert.equal(s.find((x) => x.at === 'idle').stats.length, 1);
			assert.equal(s.find((x) => x.at === 'reuse').stats[0][4], r.full[0][4]);
			const pair = (phase) => {
				const a = s.filter((x) => !phase || x.phase === phase);
				const rss = Math.max(
					...a.flatMap((x) => x.rssKiB),
					...r.trace.filter((x) => !phase || x[1] === phase).map((x) => x[2]),
				);
				const wasm = Math.max(
					...a.map((x) => x.wasm),
					...(!phase || phase === 'edit' ? r.dots.map((d) => d.write.wasm) : []),
				);
				return fixed(wasm / mib) + '/' + fixed(rss / 1024);
			};
			const point = (at) => {
				const x = s.find((x) => x.at === at);
				return fixed(x.wasm / mib) + '/' + fixed(Math.max(...x.rssKiB) / 1024);
			};
			const sum = (i) => r.full.reduce((a, b) => a + b[i], 0);
			memory.push([
				key,
				r.full.map((b) => b[0]).join('/'),
				sum(4),
				sum(2),
				sum(3),
				pair(),
				point('reload'),
				point('idle'),
				point('reuse'),
			]);
			stages.push([key, ...phases.map(pair)]);
			const ok = r.dots.filter((d) => d.write.event === 'complete');
			const sw = r.switches.filter(([a, b]) => a !== b);
			timings.push([
				key,
				latency(ok.map((d) => d.end - d.start)),
				latency(ok.map((d) => d.write.end - d.write.start)),
				latency(ok.map((d) => d.write.end - d.start)),
				...['undo', 'redo'].map((k) => latency(r.tabs.flatMap((t) => t[k].map((a) => a[1])))),
				latency(sw.map((x) => x[3])),
				fixed(delayed.at(-1).end - delayed[0].start),
				r.reloadMs,
			]);
			system.push([
				key,
				range(s.map((x) => Number(x.pressure.match(/(\d+)%/)[1]))),
				range(s.map((x) => Number(x.swap.match(/used = ([.\d]+)/)[1]))),
				range(r.saves.map((w) => w.blob)),
				s.length,
				r.trace.length,
			]);
		}
writeFileSync(
	new URL('results.md', import.meta.url),
	[
		'# Workspace samples',
		'See [protocol and interpretation](README.md). Memory pairs are WASM/RSS in MiB. Columns ending in B are byte estimates across artworks.',
		table(
			[
				'Tabs image edit',
				'Depth by tab',
				'Current B',
				'Extra B',
				'Union B',
				'Peak',
				'Restored',
				'Idle',
				'Re-added',
			],
			memory,
		),
		'## Phase maxima',
		table(['Run', ...phases], stages),
		'## Latency in ms',
		'P50/p95 pooled across tabs except one delayed batch and reload per run.',
		table(
			[
				'Run',
				'Stroke',
				'Save',
				'Through save',
				'Undo',
				'Redo',
				'Switch to rAF',
				'Delayed batch',
				'Reload',
			],
			timings,
		),
		'## Host and writes',
		table(['Run', 'Free %', 'Swap used M', 'PNG bytes', 'Checkpoints', 'RSS polls'], system),
	].join('\n\n') + '\n',
);
