import { isValidHex } from './color';

/** Which center axes a tab draws. `vertical` divides left from right; `horizontal` divides top from bottom. */
export type CenterGuideAxes = 'both' | 'vertical' | 'horizontal';

export type CenterGuideLineStyle = 'solid' | 'dashed';

/** Line style and color shared by the center guides of every tab. */
export interface CenterGuideAppearance {
	readonly lineStyle: CenterGuideLineStyle;
	/** Uppercase `#RRGGBB`. */
	readonly color: string;
}

export const CENTER_GUIDE_AXES: readonly CenterGuideAxes[] = ['both', 'vertical', 'horizontal'];
export const CENTER_GUIDE_LINE_STYLES: readonly CenterGuideLineStyle[] = ['solid', 'dashed'];

export const DEFAULT_CENTER_GUIDE_AXES: CenterGuideAxes = 'both';
export const DEFAULT_CENTER_GUIDE_APPEARANCE: CenterGuideAppearance = {
	lineStyle: 'solid',
	color: '#008FA6'
};

export const CENTER_GUIDE_OPACITY = 0.8;
export const CENTER_GUIDE_DASH: readonly number[] = [5, 5];

export interface CenterGuideSegment {
	readonly x1: number;
	readonly y1: number;
	readonly x2: number;
	readonly y2: number;
}

// An odd artwork dimension at an odd pixel size puts the exact center on a
// half pixel, where a 1px stroke would blur over two. Snapping to the screen
// pixel that contains the center keeps the line crisp.
function crispCenter(displayLength: number): number {
	return Math.floor(displayLength / 2) + 0.5;
}

/**
 * Guide lines for artwork displayed at `displayWidth` × `displayHeight` screen
 * pixels, relative to the artwork's top-left corner. Each segment spans the
 * artwork exactly and never extends past it.
 */
export function centerGuideSegments(
	axes: CenterGuideAxes,
	displayWidth: number,
	displayHeight: number
): CenterGuideSegment[] {
	const centerX = crispCenter(displayWidth);
	const centerY = crispCenter(displayHeight);
	const vertical = { x1: centerX, y1: 0, x2: centerX, y2: displayHeight };
	const horizontal = { x1: 0, y1: centerY, x2: displayWidth, y2: centerY };
	switch (axes) {
		case 'both':
			return [vertical, horizontal];
		case 'vertical':
			return [vertical];
		case 'horizontal':
			return [horizontal];
	}
}

/**
 * Reads a six-digit hex color, with or without the leading `#`, as uppercase
 * `#RRGGBB`. Returns `null` for anything else.
 */
export function parseCenterGuideColor(input: string): string | null {
	const hex = `#${input.trim().replace(/^#/, '')}`;
	return isValidHex(hex) ? hex.toUpperCase() : null;
}

/** Reads stored axes, falling back to the default when absent or unrecognized. */
export function centerGuideAxesFromStored(stored: string | undefined): CenterGuideAxes {
	return CENTER_GUIDE_AXES.find((axes) => axes === stored) ?? DEFAULT_CENTER_GUIDE_AXES;
}

/** Reads a stored appearance, falling back field by field when absent or unrecognized. */
export function centerGuideAppearanceFromStored(
	stored: { readonly lineStyle?: string; readonly color?: string } | undefined
): CenterGuideAppearance {
	return {
		lineStyle:
			CENTER_GUIDE_LINE_STYLES.find((style) => style === stored?.lineStyle) ??
			DEFAULT_CENTER_GUIDE_APPEARANCE.lineStyle,
		color: parseCenterGuideColor(stored?.color ?? '') ?? DEFAULT_CENTER_GUIDE_APPEARANCE.color
	};
}
