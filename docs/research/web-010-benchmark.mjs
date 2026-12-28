import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const packages = process.argv.slice(2);
assert.equal(packages.length, 2, 'Pass baseline and candidate wasm/pkg directories');
const binaries = packages.map(dir => readFileSync(resolve(dir, 'dotorixel_wasm_bg.wasm')));
assert(!binaries[0].equals(binaries[1]), 'Expected two distinct release builds');
const builds = await Promise.all(packages.map(async (dir, index) => {
	const wasm = await import(pathToFileURL(resolve(dir, 'dotorixel_wasm.js')));
	wasm.initSync({ module: binaries[index] });
	return wasm;
}));

const cases = [
	['Opaque', [[255]]],
	['Mixed', [['mixed']]],
	['Opaque + half', [[255], [128]]],
	['Five layers', [['random'], ['mixed'], [128, 0.15], [128], ['mixed']]],
	['Mixed at 15%', [['mixed', 0.15]]],
	['Half at 15%', [[128, 0.15]]]
];

function makeLayer([alpha, opacity = 1], index) {
	let seed = 0x01000001 + index;
	function next() {
		seed ^= seed << 13;
		seed ^= seed >>> 17;
		seed ^= seed << 5;
		return seed >>> 0;
	}

	const pixels = new Uint8Array(256 * 256 * 4);
	const mixed = [0, 128, 255];
	for (let i = 0; i < pixels.length; i += 4) {
		const rgb = next();
		pixels[i] = rgb;
		pixels[i + 1] = rgb >>> 8;
		pixels[i + 2] = rgb >>> 16;
		if (alpha === 'mixed') pixels[i + 3] = mixed[next() % 3];
		else if (alpha === 'random') pixels[i + 3] = next();
		else pixels[i + 3] = alpha;
	}
	return { id: `00000000-0000-4000-8000-00000000000${index + 1}`, pixels, opacity };
}

const warmups = 5;
const pairs = 25;
const calls = 12;
let checksum = 0;

function batch(doc) {
	const start = performance.now();
	for (let i = 0; i < calls; i++) checksum += doc.composite()[4 * i];
	return (performance.now() - start) / calls;
}

function summarize(samples) {
	samples.sort((a, b) => a - b);
	const percentile = p => samples[Math.ceil(p * samples.length) - 1].toFixed(4);
	return [percentile(0.5), percentile(0.9)];
}

console.log('Input | baseline median | baseline p90 | candidate median | candidate p90 (ms/call)');
for (const [name, specs] of cases) {
	const layers = specs.map(makeLayer);
	const docs = builds.map(({ WasmDocumentBuilder }) => {
		const builder = new WasmDocumentBuilder(256, 256);
		for (const { id, pixels, opacity } of layers) {
			builder.add_layer(id, id, pixels, true, opacity);
		}
		return builder.build(layers.at(-1).id, layers.length + 1, false);
	});

	const [before, after] = docs.map(doc => doc.composite());
	assert.equal(before.length, 256 * 256 * 4);
	assert.deepEqual(after, before, name);

	const samples = [[], []];
	for (let pair = 0; pair < warmups + pairs; pair++) {
		for (const index of pair % 2 === 0 ? [0, 1] : [1, 0]) {
			const elapsed = batch(docs[index]);
			if (pair >= warmups) samples[index].push(elapsed);
		}
	}
	console.log([name, ...samples.flatMap(summarize)].join(' | '));
	for (const doc of docs) doc.free();
}
console.log('Checksum:', checksum);
