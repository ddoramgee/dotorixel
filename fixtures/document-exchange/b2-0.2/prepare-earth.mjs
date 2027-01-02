// Reproduce the WEB-005 input PNG from the pinned public-domain source JPEG.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const [jpegPath, pngPath] = process.argv.slice(2);
if (!jpegPath || !pngPath) throw new Error('Usage: node prepare-earth.mjs earth.jpg earth.png');
const jpeg = await readFile(jpegPath);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
if (sha256(jpeg) !== '51049ed4e34514880bfbe39d34e2dd2c56e31f55919e7f4f0b34ef1698cb9f50')
	throw new Error('Unexpected Apollo 17 JPEG');

const browser = await chromium.launch();
try {
	const page = await browser.newPage();
	await page.route('https://fixture.invalid/', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<input type="file">' })
	);
	await page.goto('https://fixture.invalid/');
	await page.locator('input').setInputFiles(jpegPath);
	const downloadEvent = page.waitForEvent('download');
	await page.evaluate(async () => {
		const bitmap = await createImageBitmap(document.querySelector('input').files[0]);
		const { width, height } = bitmap;
		if (width !== 3000 || height !== 3002) throw new Error('Unexpected Earth size');
		const decoded = new OffscreenCanvas(width, height);
		const context = decoded.getContext('2d');
		context.drawImage(bitmap, 0, 0);
		bitmap.close();
		const image = context.getImageData(0, 0, width, height);
		const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', image.data));
		const rgbaHash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
		if (rgbaHash !== 'e649484690443ac29726af5580915a5aedbb7f7698e5ace50f456ad9db2ac331')
			throw new Error('Decoded photo differs from WEB-005: ' + rgbaHash);
		const encoded = new OffscreenCanvas(width, height);
		encoded.getContext('2d').putImageData(image, 0, 0);
		const url = URL.createObjectURL(await encoded.convertToBlob({ type: 'image/png' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = 'earth.png';
		link.click();
	});
	const download = await downloadEvent;
	await download.saveAs(pngPath);
	console.log(browser.version(), sha256(await readFile(pngPath)));
} finally {
	await browser.close();
}
