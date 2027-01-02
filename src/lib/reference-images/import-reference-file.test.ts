// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { openReferenceBitmap, sourceChecksum } from './image-bounds';
import { pngHeader } from './image-header-fixture';
import { importReferenceFile } from './import-reference-file';

type ImportedShape = { width: number; height: number };

function installFakeImageDecoding(shapes: ImportedShape[]) {
	const queue = shapes.slice();
	vi.stubGlobal(
		'createImageBitmap',
		vi.fn(async () => {
			const next = queue.shift();
			if (!next) throw new Error('no fake bitmap remaining');
			return {
				width: next.width,
				height: next.height,
				close: () => {}
			} as ImageBitmap;
		})
	);
	vi.stubGlobal(
		'OffscreenCanvas',
		class FakeOffscreenCanvas {
			constructor(
				public width: number,
				public height: number
			) {}
			getContext() {
				return { drawImage: () => {} };
			}
			convertToBlob() {
				return Promise.resolve(new Blob([new Uint8Array([0])], { type: 'image/png' }));
			}
		}
	);
}

function installDecodeFailure() {
	vi.stubGlobal(
		'createImageBitmap',
		vi.fn(async () => {
			throw new Error('boom');
		})
	);
}

function installMissingContext() {
	vi.stubGlobal(
		'createImageBitmap',
		vi.fn(async () => ({ width: 10, height: 10, close: () => {} }) as ImageBitmap)
	);
	vi.stubGlobal(
		'OffscreenCanvas',
		class FakeOffscreenCanvas {
			constructor(
				public width: number,
				public height: number
			) {}
			getContext() {
				return null;
			}
		}
	);
}

function makeFile(name: string, type = 'image/png', size = 1): File {
	return new File([size === 1 ? pngHeader(120, 80) : new Uint8Array(size)], name, { type });
}

describe('importReferenceFile', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('shares the header and checksum across decodes of the same immutable file', async () => {
		installFakeImageDecoding(Array.from({ length: 3 }, () => ({ width: 120, height: 80 })));
		const file = makeFile('source.png');
		const bytes = vi.spyOn(file, 'arrayBuffer');
		const pair = await Promise.all([openReferenceBitmap(file), openReferenceBitmap(file)]);
		const next = await openReferenceBitmap(file);
		for (const bitmap of [...pair, next]) bitmap.close();
		expect(sourceChecksum(file)).toBeTypeOf('number');
		expect(bytes).toHaveBeenCalledOnce();
		expect(createImageBitmap).toHaveBeenCalledTimes(3);
	});

	it('decodes a valid file into a ReferenceImage carrying the source blob and decoded dimensions', async () => {
		installFakeImageDecoding([{ width: 120, height: 80 }]);
		const file = makeFile('a.png');

		const result = await importReferenceFile(file);

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('expected ok');
		const ref = result.reference;
		expect(ref.filename).toBe('a.png');
		expect(ref.blob).toBe(file);
		expect(ref.mimeType).toBe('image/png');
		expect(ref.naturalWidth).toBe(120);
		expect(ref.naturalHeight).toBe(80);
		expect(ref.byteSize).toBe(file.size);
		expect(ref.thumbnail).toBeInstanceOf(Blob);
		expect(typeof ref.id).toBe('string');
		expect(ref.id.length).toBeGreaterThan(0);
		expect(ref.addedAt).toBeInstanceOf(Date);
	});

	it('rejects an unsupported MIME type before touching the decoder', async () => {
		installDecodeFailure();
		const result = await importReferenceFile(makeFile('weird.svg', 'image/svg+xml'));

		expect(result).toEqual({ ok: false, error: { kind: 'unsupported-format' } });
	});

	it('rejects a file over the size limit before touching the decoder', async () => {
		installDecodeFailure();
		const result = await importReferenceFile(
			makeFile('big.png', 'image/png', 10 * 1024 * 1024 + 1)
		);

		expect(result).toEqual({ ok: false, error: { kind: 'too-large' } });
	});

	it.each([
		[0, 1],
		[8193, 1],
		[4097, 4096],
		[0xffffffff, 0xffffffff]
	])('rejects %i × %i before calling the decoder', async (width, height) => {
		installDecodeFailure();
		const file = new File([pngHeader(width, height)], 'large.png', { type: 'image/png' });
		expect((await importReferenceFile(file)).ok).toBe(false);
		expect(createImageBitmap).not.toHaveBeenCalled();
	});

	it('reports decode-failed when the decoder throws', async () => {
		installDecodeFailure();
		const result = await importReferenceFile(makeFile('broken.png'));

		expect(result).toEqual({ ok: false, error: { kind: 'decode-failed' } });
	});

	it('reports decode-failed when the thumbnail 2D context is unavailable', async () => {
		installMissingContext();
		const result = await importReferenceFile(
			new File([pngHeader(10, 10)], 'a.png', { type: 'image/png' })
		);

		expect(result).toEqual({ ok: false, error: { kind: 'decode-failed' } });
	});
});
