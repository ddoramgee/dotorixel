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

const bottomId = crypto.randomUUID();
const topId = crypto.randomUUID();
const bottom = new Uint8Array(256 * 256 * 4);
const top = new Uint8Array(bottom.length);
for (let s = 0; s < 256; s++) {
	for (let d = 0; d < 256; d++) {
		const offset = 4 * (256 * s + d);
		bottom.set([d, 255 - d, d ^ 51, 0], offset);
		top.set([s, 255 - s, s ^ 90, 0], offset);
	}
}

for (const opaqueSource of [true, false]) {
	const sweep = opaqueSource ? 'opaque source' : 'rounded-zero destination';
	let bytes = 0;
	for (let a = 0; a < 256; a++) {
		for (let i = 3; i < top.length; i += 4) {
			bottom[i] = opaqueSource ? a : 1;
			top[i] = opaqueSource ? 255 : a;
		}
		const [before, after] = builds.map(({ WasmDocumentBuilder }) => {
			const builder = new WasmDocumentBuilder(256, 256);
			builder.add_layer(bottomId, 'B', bottom, true, opaqueSource ? 1 : 0.15);
			builder.add_layer(topId, 'T', top, true, 1);
			const doc = builder.build(topId, 3, false);
			const rgba = doc.composite();
			doc.free();
			assert.equal(rgba.length, top.length);
			return rgba;
		});
		const mismatch = before.findIndex((byte, i) => byte !== after[i]);
		assert.equal(mismatch, -1, `${sweep}, a=${a}, byte ${mismatch}: ${before[mismatch]} vs ${after[mismatch]}`);
		bytes += before.length;
	}
	console.log(`${sweep}: ${bytes / 4} pixels, ${bytes} bytes, 0 differences`);
}
