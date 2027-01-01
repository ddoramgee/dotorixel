import { checksum } from '$lib/checksum';

const sourceChecksums = new WeakMap<Blob, number>();
const sourceDimensions = new WeakMap<Blob, Promise<number[]>>();

export function sourceChecksum(blob: Blob) {
	return sourceChecksums.get(blob);
}

// Bound the RGBA surface independently of the compressed file limit.
export function checkImageBounds(width: number, height: number) {
	if (
		![width, height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 8192) ||
		width * height > 16 * 1024 * 1024
	)
		throw Error('Reference image exceeds the decoded size limit');
	return width * height * 4;
}

// Read dimensions before handing compressed bytes to the browser decoder.
function dimensions(v: DataView) {
	const u16 = (i: number) => v.getUint16(i, true);
	const u24 = (i: number) => u16(i) + v.getUint8(i + 2) * 65536;
	const signature = v.getUint32(0);
	if (signature === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a && v.getUint32(12) === 0x49484452)
		return [v.getUint32(16), v.getUint32(20)];
	if (signature === 0x47494638) return [u16(6), u16(8)];
	if (signature === 0x52494646 && v.getUint32(8) === 0x57454250) {
		switch (v.getUint32(12)) {
			case 0x56503858:
				return [u24(24) + 1, u24(27) + 1]; // VP8X
			case 0x5650384c:
				return [(u16(21) & 16383) + 1, ((u24(22) >> 6) & 16383) + 1]; // VP8L
			case 0x56503820:
				return [u16(26) & 16383, u16(28) & 16383]; // VP8
		}
	}
	if (v.getUint16(0) === 0xffd8) {
		let i = 2;
		while (i < v.byteLength && v.getUint8(i++) === 255) {
			while (v.getUint8(i) === 255) i++;
			const marker = v.getUint8(i++);
			if (marker === 0xda || marker === 0xd9) break;
			const length = v.getUint16(i);
			if (length < 2 || i + length > v.byteLength) break;
			if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
				return [v.getUint16(i + 5), v.getUint16(i + 3)];
			i += length;
		}
	}
	throw Error('Unsupported reference image header');
}

async function inspectSource(blob: Blob) {
	if (blob.size > 10 * 1024 * 1024) throw Error('Reference file exceeds 10 MiB');
	const bytes = await blob.arrayBuffer();
	const [width, height] = dimensions(new DataView(bytes));
	checkImageBounds(width, height);
	sourceChecksums.set(blob, checksum(new Uint8Array(bytes)));
	return [width, height];
}

export async function openReferenceBitmap(blob: Blob) {
	let bounds = sourceDimensions.get(blob);
	if (!bounds) {
		bounds = inspectSource(blob).catch((error) => {
			sourceDimensions.delete(blob);
			throw error;
		});
		sourceDimensions.set(blob, bounds);
	}
	const [width, height] = await bounds;
	const bitmap = await createImageBitmap(blob);
	// EXIF orientation can swap the axes. Persist and compare the oriented size.
	if (
		!(bitmap.width === width && bitmap.height === height) &&
		!(bitmap.width === height && bitmap.height === width)
	) {
		bitmap.close();
		throw Error('Inconsistent decoded image dimensions');
	}
	return bitmap;
}
