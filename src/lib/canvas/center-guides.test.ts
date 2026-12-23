import { describe, expect, it } from 'vitest';
import {
	DEFAULT_CENTER_GUIDE_APPEARANCE,
	centerGuideAppearanceFromStored,
	centerGuideAxesFromStored,
	centerGuideSegments,
	parseCenterGuideColor
} from './center-guides';

describe('centerGuideSegments', () => {
	const EVEN_PIXEL_SIZE = 10;

	it.each([
		// Even dimension: the grid line after column/row 8. Odd: the middle of column/row 8.
		{ width: 16, height: 15, centerX: 80.5, centerY: 75.5 },
		{ width: 15, height: 16, centerX: 75.5, centerY: 80.5 },
		{ width: 15, height: 15, centerX: 75.5, centerY: 75.5 },
		{ width: 16, height: 16, centerX: 80.5, centerY: 80.5 }
	])('centers both guides on $width×$height artwork', ({ width, height, centerX, centerY }) => {
		const displayWidth = width * EVEN_PIXEL_SIZE;
		const displayHeight = height * EVEN_PIXEL_SIZE;

		expect(centerGuideSegments('both', displayWidth, displayHeight)).toEqual([
			{ x1: centerX, y1: 0, x2: centerX, y2: displayHeight },
			{ x1: 0, y1: centerY, x2: displayWidth, y2: centerY }
		]);
	});

	it('keeps the line on one screen pixel when an odd dimension meets an odd pixel size', () => {
		const oddPixelSize = 11;
		const [vertical] = centerGuideSegments('vertical', 15 * oddPixelSize, 16 * oddPixelSize);

		// The exact center is 82.5, inside the screen pixel spanning 82–83.
		expect(vertical.x1).toBe(82.5);
	});

	it('stays inside artwork displayed at a single screen pixel', () => {
		expect(centerGuideSegments('both', 1, 1)).toEqual([
			{ x1: 0.5, y1: 0, x2: 0.5, y2: 1 },
			{ x1: 0, y1: 0.5, x2: 1, y2: 0.5 }
		]);
	});

	it('returns only the chosen axis', () => {
		expect(centerGuideSegments('vertical', 160, 150)).toEqual([
			{ x1: 80.5, y1: 0, x2: 80.5, y2: 150 }
		]);
		expect(centerGuideSegments('horizontal', 160, 150)).toEqual([
			{ x1: 0, y1: 75.5, x2: 160, y2: 75.5 }
		]);
	});
});

describe('parseCenterGuideColor', () => {
	it.each([
		['#008fa6', '#008FA6'],
		['008FA6', '#008FA6'],
		['  #abcdef ', '#ABCDEF']
	])('reads %j as %s', (input, expected) => {
		expect(parseCenterGuideColor(input)).toBe(expected);
	});

	it.each(['', '#', '#12345', '#1234567', '#GGGGGG', '##12345', 'red'])('rejects %j', (input) => {
		expect(parseCenterGuideColor(input)).toBeNull();
	});
});

describe('reading stored guide settings', () => {
	it('defaults absent or unrecognized axes to both', () => {
		expect(centerGuideAxesFromStored(undefined)).toBe('both');
		expect(centerGuideAxesFromStored('diagonal')).toBe('both');
		expect(centerGuideAxesFromStored('vertical')).toBe('vertical');
	});

	it('defaults absent appearance and replaces only the unrecognized field', () => {
		expect(centerGuideAppearanceFromStored(undefined)).toEqual(DEFAULT_CENTER_GUIDE_APPEARANCE);
		expect(centerGuideAppearanceFromStored({ lineStyle: 'contrast', color: '#112233' })).toEqual({
			lineStyle: 'solid',
			color: '#112233'
		});
		expect(centerGuideAppearanceFromStored({ lineStyle: 'dashed', color: 'teal' })).toEqual({
			lineStyle: 'dashed',
			color: '#008FA6'
		});
	});
});
