import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const Mi = 1048576;
const median = (a) => a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)];
const fmt = (n) => n.toFixed(1);
const lines = [
	'|조건|저장 중앙/최대 ms|작품별 완료 중앙 ms|수명 중앙/최대 ms|동시 일반/종료|RSS MiB (표본 수)|WASM MiB (5회 구간 증가)|3초 후 저장 ms|종료 포함 ms|첫 획 대기 ms|',
	'|---|---|---|---|---|---|---|---|---|---|',
];
const read = (name) => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url)));
const max = (a) => Math.max(...a);
for (const image of ['none', 'ref'])
	for (const n of [1, 2, 4])
		for (const method of ['batch', 'serial']) {
			const name = [method, image, n].join('-');
			const r = read(name);
			assert.equal(r.rounds.length, 7);
			const [debounce, ...rest] = r.rounds;
			const burst = rest.pop();
			const rows = rest.flatMap((x) => x.rows);
			const time = rest.map((x) => x.ms);
			const life = rows.map((x) => x.end - x.start);
			const samples = r.trace.filter((t) => t[1].startsWith('flush'));
			const copy = 24 * Mi + (image === 'ref' ? 36024000 : 0);
			for (const w of r.rounds.flatMap((x) => x.rows)) {
				assert.deepEqual(
					[w.bridge, w.snapshot, w.serialize, w.cells],
					[copy, copy, 24 * Mi, 24 * Mi],
				);
				if (method === 'serial') assert.equal(w.concurrent, 1);
			}
			const pair = (a) => [median(a), max(a)].map(fmt).join('/');
			const last = rest[0].last.map((_, i) => fmt(median(rest.map((x) => x.last[i])))).join(' · ');
			lines.push(
				'|' +
					[
						name,
						pair(time),
						last,
						pair(life),
						max(rows.map((w) => w.concurrent)) + '/' + max(burst.rows.map((w) => w.concurrent)),
						fmt(max(samples.map((t) => t[2])) / 1024) + ' (' + samples.length + ')',
						fmt(rows.at(-1).after / Mi) +
							' (+' +
							fmt((rows.at(-1).after - rows[0].wasm) / Mi) +
							')',
						fmt(debounce.ms),
						fmt(burst.ms),
						fmt(burst.inputs[0].start - burst.start),
					].join('|') +
					'|',
			);
		}
console.log(lines.join('\n'));
for (const method of ['batch', 'serial']) {
	const r = read(method + '-ref-4-inputs');
	const wait = r.rounds.map((x) => x.inputs[0].start - x.start);
	const duration = r.rounds.map((x) => x.ms);
	const handling = r.rounds.flatMap((x) => x.inputs.map((i) => i.end - i.start));
	console.log(
		method,
		[wait, handling, duration].map((a) => [median(a), max(a)].map(fmt)),
	);
}
const files = readdirSync(new URL('.', import.meta.url)).filter((x) => x.endsWith('.json'));
const reports = files.map((f) => read(f.slice(0, -5)));
for (const r of reports) {
	assert(!r.stop && !r.failure && !r.errors.length, r.mode);
}
const trace = reports.flatMap((r) => r.trace);
console.log(
	files.length,
	Math.min(...trace.map((t) => t[3])),
	max(trace.map((t) => t[2])) / 1024,
	max(reports.flatMap((r) => r.samples.map((s) => s.wasm))) / Mi,
);
assert.equal(files.length, 19);
for (const report of reports) {
	const log = report.close ?? report.between ?? report.newRetry;
	const rows = log?.writes ?? [...report.seed, ...report.rounds.flatMap((r) => r.rows)];
	for (const row of rows) {
		assert.equal(row.after, row.wasm);
		if (report.mode.startsWith('serial')) assert.equal(row.concurrent, 1);
	}
	if (!log) continue;
	const exists = new Set();
	for (const tx of log.orders) {
		if (tx.event === 'abort') continue;
		assert.equal(tx.event, 'complete');
		for (const w of rows.filter((w) => w.end === tx.end && w.event === 'complete'))
			exists.add(w.id);
		assert.equal(new Set(tx.order).size, tx.order.length);
		assert(tx.order.every((id) => exists.has(id)));
		assert(tx.active >= 0 && tx.active < tx.order.length);
	}
}
