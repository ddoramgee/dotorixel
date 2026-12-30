// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PixelCanvasView from './PixelCanvasView.svelte';
import type { MarqueeRegion } from './canvas-model';
import type { ToolType } from './tool-registry';
import type { RenderableCanvas } from './renderer';
import type { ReferenceLayerUnderlay } from './reference-layer-underlay';
import type { ViewportData } from './viewport';

class FakeImageData {
	constructor(
		readonly data: Uint8ClampedArray,
		readonly width: number,
		readonly height: number
	) {}
}

class FakeOffscreenCanvas {
	constructor(
		readonly width: number,
		readonly height: number
	) {}

	getContext(type: '2d') {
		expect(type).toBe('2d');
		return { putImageData: vi.fn(), fillRect: vi.fn() };
	}
}

function createContext() {
	let alpha = 1;
	return {
		clearRect: vi.fn(),
		createPattern: vi.fn(() => ({})),
		save: vi.fn(),
		restore: vi.fn(),
		translate: vi.fn(),
		fillRect: vi.fn(),
		beginPath: vi.fn(),
		rect: vi.fn(),
		clip: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		stroke: vi.fn(),
		drawImage: vi.fn(),
		set fillStyle(_value: string) {},
		set strokeStyle(_value: string) {},
		set lineWidth(_value: number) {},
		set imageSmoothingEnabled(_value: boolean) {},
		get globalAlpha() {
			return alpha;
		},
		set globalAlpha(value: number) {
			alpha = value;
		}
	};
}

const pixelCanvas: RenderableCanvas = {
	width: 4,
	height: 4,
	pixels: () => new Uint8Array(4 * 4 * 4)
};

const referenceLayerUnderlay: ReferenceLayerUnderlay = {
	sourceKey: 'reference-overlay',
	sourceRgba: new Uint8Array(2 * 1 * 4),
	naturalWidth: 2,
	naturalHeight: 1,
	placement: { x: 0.5, y: 1, scale: 2 },
	projectedBounds: { minX: 0.5, minY: 1, maxX: 4.5, maxY: 3 },
	opacity: 1
};

const squareReferenceLayerUnderlay: ReferenceLayerUnderlay = {
	sourceKey: 'reference-overlay-square',
	sourceRgba: new Uint8Array(4 * 4 * 4),
	naturalWidth: 4,
	naturalHeight: 4,
	placement: { x: 1, y: 1, scale: 2 },
	projectedBounds: { minX: 1, minY: 1, maxX: 9, maxY: 9 },
	opacity: 1
};

const largeSquareReferenceLayerUnderlay: ReferenceLayerUnderlay = {
	...squareReferenceLayerUnderlay,
	sourceKey: 'reference-overlay-large-square',
	placement: { x: 1, y: 1, scale: 3 },
	projectedBounds: { minX: 1, minY: 1, maxX: 13, maxY: 13 }
};

const viewport: ViewportData = {
	pixelSize: 10,
	zoom: 1,
	panX: 3.2,
	panY: 4.6,
	showGrid: false,
	gridColor: '#000000',
	showOnionSkin: false,
	showCenterGuides: false,
	centerGuideAxes: 'both'
};

function marqueeRegion(overrides: Partial<MarqueeRegion> = {}): MarqueeRegion {
	return {
		x: 1,
		y: 1,
		width: 2,
		height: 2,
		contains: () => false,
		translate: () => marqueeRegion(),
		clip_to: () => undefined,
		...overrides
	};
}

beforeEach(() => {
	vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
	vi.stubGlobal('ImageData', FakeImageData);
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
		createContext() as unknown as CanvasRenderingContext2D
	);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('PixelCanvasView', () => {
	const drawingTools: readonly ToolType[] = [
		'pencil',
		'eraser',
		'floodfill',
		'line',
		'rectangle',
		'ellipse',
		'selection'
	];

	it.each(drawingTools)('uses not-allowed cursor for %s while Reference is active', (activeTool) => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool,
				toolCursor: 'crosshair'
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		expect(canvas.style.cursor).toBe('not-allowed');
	});

	it('mounts the Selection overlay when a Marquee is active', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: {
					x: 1,
					y: 1,
					width: 2,
					height: 2,
					contains: () => false,
					translate: () => null!,
					clip_to: () => undefined
				},
				viewport,
				viewportSize: { width: 100, height: 100 }
			}
		});

		expect(screen.getByTestId('selection-overlay')).toBeTruthy();
	});

	it('mounts the Selection Action Bar for an idle Marquee', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion(),
				viewport,
				viewportSize: { width: 180, height: 180 },
				canPasteSelection: true
			}
		});

		expect(screen.getByRole('group', { name: 'Selection actions' })).toBeTruthy();
	});

	it('hides the Selection Action Bar while a Reference Layer is active', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion(),
				referenceLayerUnderlay,
				isReferenceLayerActive: true,
				viewport,
				viewportSize: { width: 180, height: 180 },
				canPasteSelection: true
			}
		});

		expect(screen.queryByRole('group', { name: 'Selection actions' })).toBeNull();
	});

	it('hides the Marquee outline while a Reference Layer is active', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion(),
				referenceLayerUnderlay,
				isReferenceLayerActive: true,
				viewport,
				viewportSize: { width: 180, height: 180 }
			}
		});

		expect(screen.queryByTestId('selection-overlay')).toBeNull();
	});

	it('mounts the Floating Selection Action Bar during a Floating Selection', async () => {
		const handlers = {
			onCommitFloatingSelection: vi.fn(),
			onClearMarqueeOrFloating: vi.fn(),
			onDuplicateFloatingSelection: vi.fn()
		};

		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion(),
				floatingSelectionOffset: { dx: 1, dy: -1 },
				viewport,
				viewportSize: { width: 180, height: 180 },
				canPasteSelection: true,
				...handlers
			}
		});

		expect(screen.getByRole('group', { name: 'Selection actions' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Cut' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Paste' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Deselect' })).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));

		expect(handlers.onCommitFloatingSelection).toHaveBeenCalledOnce();
		expect(handlers.onClearMarqueeOrFloating).toHaveBeenCalledOnce();
		expect(handlers.onDuplicateFloatingSelection).toHaveBeenCalledOnce();
	});

	it('hides the Selection Action Bar during canvas pointer drag', async () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion({ width: 3, height: 2 }),
				viewport,
				viewportSize: { width: 180, height: 180 },
				activeTool: 'selection'
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 30,
			clientY: 40
		});
		await fireEvent.pointerMove(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 60,
			clientY: 70
		});

		expect(
			screen
				.getByTestId('selection-action-bar')
				.classList.contains('selection-action-bar--hidden')
		).toBe(true);

		await fireEvent.pointerUp(window, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 60,
			clientY: 70
		});

		expect(
			screen
				.getByTestId('selection-action-bar')
				.classList.contains('selection-action-bar--hidden')
		).toBe(false);
	});

	it('passes Floating Selection offset to the Selection overlay', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion(),
				floatingSelectionOffset: { dx: 1, dy: -1 },
				viewport,
				viewportSize: { width: 100, height: 100 }
			}
		});

		const overlay = screen.getByTestId('selection-overlay');

		expect(overlay.style.left).toBe('23px');
		expect(overlay.style.top).toBe('5px');
		expect(overlay.style.width).toBe('20px');
		expect(overlay.style.height).toBe('20px');
	});

	it.each(['mouse', 'pen', 'touch'] as const)(
		'renders Selection drag aids only while defining a Marquee with %s input',
		async (pointerType) => {
			const props = {
				pixelCanvas,
				viewport,
				viewportSize: { width: 100, height: 100 },
				activeTool: 'selection' as const
			};
			const { rerender } = render(PixelCanvasView, {
				props: {
					...props,
					marquee: null
				}
			});

			const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
			await fireEvent.pointerDown(canvas, {
				pointerId: 1,
				pointerType,
				button: 0,
				clientX: 30,
				clientY: 40
			});
			await fireEvent.pointerMove(canvas, {
				pointerId: 1,
				pointerType,
				buttons: 1,
				clientX: 60,
				clientY: 70
			});
			await rerender({
				...props,
				marquee: marqueeRegion({ width: 3, height: 2 })
			});

			expect(screen.getByTestId('selection-drag-tooltip').textContent).toBe('3×2');
			expect(screen.getByTestId('selection-drag-guides').getAttribute('viewBox')).toBe(
				'0 0 100 100'
			);

			await fireEvent.pointerUp(window, {
				pointerId: 1,
				pointerType,
				button: 0,
				clientX: 60,
				clientY: 70
			});
			await rerender({
				...props,
				marquee: marqueeRegion({ width: 3, height: 2 })
			});

			expect(screen.queryByTestId('selection-drag-tooltip')).toBeNull();
			expect(screen.queryByTestId('selection-drag-guides')).toBeNull();
		}
	);

	it('does not render Selection drag aids during LiftAndDrag', async () => {
		const props = {
			pixelCanvas,
			viewport,
			viewportSize: { width: 100, height: 100 },
			activeTool: 'selection' as const,
			selectionDragPhase: 'liftAndDrag' as const
		};
		const { rerender } = render(PixelCanvasView, {
			props: {
				...props,
				marquee: null
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 30,
			clientY: 40
		});
		await fireEvent.pointerMove(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 60,
			clientY: 70
		});
		await rerender({
			...props,
			marquee: marqueeRegion({ width: 3, height: 2 })
		});

		expect(screen.queryByTestId('selection-drag-tooltip')).toBeNull();
		expect(screen.queryByTestId('selection-drag-guides')).toBeNull();
	});

	it('treats an active Floating Selection offset as LiftAndDrag for drag aids', async () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion({ width: 3, height: 2 }),
				floatingSelectionOffset: { dx: 1, dy: 1 },
				viewport,
				viewportSize: { width: 100, height: 100 },
				activeTool: 'selection'
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 30,
			clientY: 40
		});
		await fireEvent.pointerMove(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 60,
			clientY: 70
		});

		expect(screen.queryByTestId('selection-drag-tooltip')).toBeNull();
		expect(screen.queryByTestId('selection-drag-guides')).toBeNull();
	});

	it('uses move and grabbing cursors for Selection move affordances', async () => {
		const selectionViewport = {
			...viewport,
			panX: 0,
			panY: 0,
			pixelSize: 10,
			zoom: 1
		};
		const props = {
			pixelCanvas,
			marquee: marqueeRegion({
				contains: (x, y) => x >= 1 && y >= 1 && x < 3 && y < 3
			}),
			viewport: selectionViewport,
			viewportSize: { width: 100, height: 100 },
			activeTool: 'selection' as const,
			toolCursor: 'crosshair'
		};
		const { rerender } = render(PixelCanvasView, { props });
		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });

		await fireEvent.pointerMove(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			clientX: 15,
			clientY: 15
		});
		await tick();
		expect(canvas.style.cursor).toBe('move');

		await fireEvent.pointerMove(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			clientX: 35,
			clientY: 35
		});
		await tick();
		expect(canvas.style.cursor).toBe('crosshair');

		await rerender({
			...props,
			floatingSelectionOffset: { dx: 1, dy: 0 }
		});
		await tick();
		expect(canvas.style.cursor).toBe('grabbing');
	});

	it('does not render Selection drag aids on pointer down before a drag begins', async () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion({ width: 3, height: 2 }),
				viewport,
				viewportSize: { width: 100, height: 100 },
				activeTool: 'selection'
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 30,
			clientY: 40
		});

		expect(screen.queryByTestId('selection-drag-tooltip')).toBeNull();
		expect(screen.queryByTestId('selection-drag-guides')).toBeNull();
	});

	it('restores the hidden selection UI unchanged after switching back to a Pixel Layer', async () => {
		const { rerender } = render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion(),
				referenceLayerUnderlay,
				isReferenceLayerActive: false,
				viewport,
				viewportSize: { width: 180, height: 180 }
			}
		});
		const pixelOverlay = screen.getByTestId('selection-overlay');
		const pixelGeometry = {
			left: pixelOverlay.style.left,
			top: pixelOverlay.style.top,
			width: pixelOverlay.style.width,
			height: pixelOverlay.style.height
		};
		expect(screen.getByRole('group', { name: 'Selection actions' })).toBeTruthy();

		await rerender({ isReferenceLayerActive: true });
		expect(screen.queryByTestId('selection-overlay')).toBeNull();
		expect(screen.queryByRole('group', { name: 'Selection actions' })).toBeNull();

		await rerender({ isReferenceLayerActive: false });
		const restoredOverlay = screen.getByTestId('selection-overlay');

		expect({
			left: restoredOverlay.style.left,
			top: restoredOverlay.style.top,
			width: restoredOverlay.style.width,
			height: restoredOverlay.style.height
		}).toEqual(pixelGeometry);
		expect(screen.getByRole('group', { name: 'Selection actions' })).toBeTruthy();
	});

	it('uses not-allowed cursor over the Reference image body for drawing tools', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'pencil',
				toolCursor: 'crosshair'
			}
		});

		expect(screen.getByTestId('reference-placement-overlay').style.cursor).toBe('not-allowed');
	});

	it('keeps the Move cursor while Reference is active', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'move',
				toolCursor: 'move'
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		expect(canvas.style.cursor).toBe('move');
		expect(screen.getByTestId('reference-placement-overlay').style.cursor).toBe('move');
	});

	it('keeps the normal drawing cursor after switching back to a Pixel Layer', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: false,
				activeTool: 'pencil',
				toolCursor: 'crosshair'
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		expect(canvas.style.cursor).toBe('crosshair');
	});

	it('keeps the Space-pan cursor over the Reference image body', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'pencil',
				toolCursor: 'crosshair',
				isSpaceHeld: true
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		expect(canvas.style.cursor).toBe('grab');
		expect(screen.getByTestId('reference-placement-overlay').style.cursor).toBe('grab');
	});

	it('does not apply the desktop blocked cursor after touch input reaches the canvas', async () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'pencil',
				toolCursor: 'crosshair'
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerMove(canvas, { pointerType: 'touch', clientX: 1, clientY: 1 });

		expect(canvas.style.cursor).toBe('crosshair');
	});

	it('renders the Reference placement overlay when the Reference Layer is active', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true
			}
		});

		expect(screen.getByTestId('reference-placement-overlay')).not.toBeNull();
	});

	it('does not render the Reference placement overlay while a Pixel Layer is active', () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: false
			}
		});

		expect(screen.queryByTestId('reference-placement-overlay')).toBeNull();
	});

	it('switches the placement handles to touch sizing after a touch pointer reaches the canvas', async () => {
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerMove(canvas, { pointerType: 'touch', clientX: 1, clientY: 1 });

		expect(screen.getByTestId('reference-placement-overlay').style.getPropertyValue('--handle-size')).toBe(
			'16px'
		);
	});

	it('does not treat overlay handle presses as drawing input', async () => {
		const onDrawStart = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onDrawStart
			}
		});

		await fireEvent.pointerDown(screen.getAllByTestId('reference-placement-handle')[0], {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0
		});

		expect(onDrawStart).not.toHaveBeenCalled();
	});

	it('commits a body drag as a translated Reference placement on release', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'move',
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.pointerMove(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 30,
			clientY: 10
		});
		await fireEvent.pointerUp(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 30,
			clientY: 10
		});

		expect(onReferencePlacementCommit).toHaveBeenCalledTimes(1);
		expect(onReferencePlacementCommit).toHaveBeenCalledWith({ x: 2.5, y: 0, scale: 2 });
	});

	it('commits a one-pixel Reference placement nudge from ArrowRight when the canvas is focused', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onReferencePlacementCommit
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.keyDown(canvas, { code: 'ArrowRight', key: 'ArrowRight' });

		expect(onReferencePlacementCommit).toHaveBeenCalledTimes(1);
		expect(onReferencePlacementCommit).toHaveBeenCalledWith({ x: 1.5, y: 1, scale: 2 });
	});

	it('maps every arrow key to a one-pixel Reference placement nudge', async () => {
		const cases = [
			['ArrowUp', { x: 0.5, y: 0, scale: 2 }],
			['ArrowDown', { x: 0.5, y: 2, scale: 2 }],
			['ArrowLeft', { x: -0.5, y: 1, scale: 2 }],
			['ArrowRight', { x: 1.5, y: 1, scale: 2 }]
		] as const;

		for (const [code, expected] of cases) {
			cleanup();
			const onReferencePlacementCommit = vi.fn();
			render(PixelCanvasView, {
				props: {
					pixelCanvas,
					referenceLayerUnderlay,
					viewport,
					viewportSize: { width: 100, height: 100 },
					isReferenceLayerActive: true,
					onReferencePlacementCommit
				}
			});

			const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
			await fireEvent.keyDown(canvas, { code, key: code });

			expect(onReferencePlacementCommit).toHaveBeenCalledWith(expected);
		}
	});

	it('commits a ten-pixel Reference placement nudge from Shift+ArrowUp', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onReferencePlacementCommit
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.keyDown(canvas, { code: 'ArrowUp', key: 'ArrowUp', shiftKey: true });

		expect(onReferencePlacementCommit).toHaveBeenCalledTimes(1);
		expect(onReferencePlacementCommit).toHaveBeenCalledWith({ x: 0.5, y: -9, scale: 2 });
	});

	it('commits repeated Reference placement nudges as separate accumulated placements', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onReferencePlacementCommit
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.keyDown(canvas, { code: 'ArrowRight', key: 'ArrowRight' });
		await fireEvent.keyDown(canvas, { code: 'ArrowRight', key: 'ArrowRight', repeat: true });

		expect(onReferencePlacementCommit).toHaveBeenNthCalledWith(1, { x: 1.5, y: 1, scale: 2 });
		expect(onReferencePlacementCommit).toHaveBeenNthCalledWith(2, { x: 2.5, y: 1, scale: 2 });
	});

	it('keeps accumulating repeated Reference placement nudges across unrelated renderVersion bumps', async () => {
		const onReferencePlacementCommit = vi.fn();
		const { rerender } = render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				renderVersion: 0,
				isReferenceLayerActive: true,
				onReferencePlacementCommit
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.keyDown(canvas, { code: 'ArrowRight', key: 'ArrowRight' });
		await rerender({
			pixelCanvas,
			referenceLayerUnderlay,
			viewport,
			viewportSize: { width: 100, height: 100 },
			renderVersion: 1,
			isReferenceLayerActive: true,
			onReferencePlacementCommit
		});
		await fireEvent.keyDown(canvas, { code: 'ArrowRight', key: 'ArrowRight', repeat: true });

		expect(onReferencePlacementCommit).toHaveBeenNthCalledWith(1, { x: 1.5, y: 1, scale: 2 });
		expect(onReferencePlacementCommit).toHaveBeenNthCalledWith(2, { x: 2.5, y: 1, scale: 2 });
	});

	it('previews the nudged Reference placement in the overlay immediately', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		expect(overlay.style.left).toBe('8px');
		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.keyDown(canvas, { code: 'ArrowRight', key: 'ArrowRight' });
		await tick();

		expect(overlay.style.left).toBe('18px');
		expect(overlay.style.top).toBe('15px');
	});

	it('allows Reference placement nudge after the overlay gives focus back to the canvas', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'pencil',
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.keyDown(document.activeElement ?? document.body, {
			code: 'ArrowRight',
			key: 'ArrowRight'
		});

		expect(onReferencePlacementCommit).toHaveBeenCalledWith({ x: 1.5, y: 1, scale: 2 });
	});

	it('does not nudge Reference placement from a non-canvas keyboard target', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onReferencePlacementCommit
			}
		});

		await fireEvent.keyDown(document.body, { code: 'ArrowRight', key: 'ArrowRight' });

		expect(onReferencePlacementCommit).not.toHaveBeenCalled();
	});

	it('does not nudge Reference placement while a Pixel Layer is active', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: false,
				onReferencePlacementCommit
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.keyDown(canvas, { code: 'ArrowRight', key: 'ArrowRight' });

		expect(onReferencePlacementCommit).not.toHaveBeenCalled();
	});

	it('does not nudge Reference placement during an active placement drag', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'move',
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.keyDown(screen.getByRole('application', { name: 'Pixel art canvas' }), {
			code: 'ArrowRight',
			key: 'ArrowRight'
		});

		expect(onReferencePlacementCommit).not.toHaveBeenCalled();
	});

	it('does not move the Reference placement from the overlay body unless the Move tool is active', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'pencil',
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.pointerMove(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 30,
			clientY: 10
		});
		await fireEvent.pointerUp(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 30,
			clientY: 10
		});

		expect(overlay.style.left).toBe('8px');
		expect(overlay.style.top).toBe('15px');
		expect(onReferencePlacementCommit).not.toHaveBeenCalled();
	});

	it('forwards Eyedropper clicks from the Reference overlay body to the draw lifecycle', async () => {
		const onDrawStart = vi.fn();
		const onDraw = vi.fn();
		const onDrawEnd = vi.fn();
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'eyedropper',
				onDrawStart,
				onDraw,
				onDrawEnd,
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.pointerMove(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 20,
			clientY: 20
		});
		await fireEvent.pointerUp(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 20,
			clientY: 20
		});

		expect(onDrawStart).toHaveBeenCalledWith(0, 'mouse');
		expect(onDraw).toHaveBeenNthCalledWith(1, { x: 0.7, y: 1.5 }, null);
		expect(onDraw).toHaveBeenNthCalledWith(2, { x: 1.7, y: 1.5 }, { x: 0.7, y: 1.5 });
		expect(onDrawEnd).toHaveBeenCalledTimes(1);
		expect(onReferencePlacementCommit).not.toHaveBeenCalled();
	});

	it('forwards canvas pointer cancel to the draw cancel lifecycle', async () => {
		const onDrawStart = vi.fn();
		const onDrawEnd = vi.fn();
		const onDrawCancel = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				viewport,
				viewportSize: { width: 100, height: 100 },
				onDrawStart,
				onDrawEnd,
				onDrawCancel
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 10
		});
		await fireEvent.pointerCancel(canvas, {
			pointerId: 1,
			pointerType: 'mouse'
		});

		expect(onDrawStart).toHaveBeenCalledTimes(1);
		expect(onDrawCancel).toHaveBeenCalledTimes(1);
		expect(onDrawEnd).not.toHaveBeenCalled();
	});

	it('cancels active Floating Selection drawing on Escape and ignores the later pointer up', async () => {
		const onDrawStart = vi.fn();
		const onDrawEnd = vi.fn();
		const onDrawCancel = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				marquee: marqueeRegion(),
				floatingSelectionOffset: { dx: 1, dy: 1 },
				viewport,
				viewportSize: { width: 100, height: 100 },
				activeTool: 'selection',
				onDrawStart,
				onDrawEnd,
				onDrawCancel
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 10
		});
		await fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
		await fireEvent.pointerUp(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 10
		});

		expect(onDrawStart).toHaveBeenCalledTimes(1);
		expect(onDrawCancel).toHaveBeenCalledTimes(1);
		expect(onDrawEnd).not.toHaveBeenCalled();
	});

	it('does not cancel non-selection drawing on Escape', async () => {
		const onDrawStart = vi.fn();
		const onDrawEnd = vi.fn();
		const onDrawCancel = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				viewport,
				viewportSize: { width: 100, height: 100 },
				activeTool: 'pencil',
				onDrawStart,
				onDrawEnd,
				onDrawCancel
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 10
		});
		await fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
		await fireEvent.pointerUp(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 10
		});

		expect(onDrawStart).toHaveBeenCalledTimes(1);
		expect(onDrawCancel).not.toHaveBeenCalled();
		expect(onDrawEnd).toHaveBeenCalledTimes(1);
	});

	it('previews a body drag before committing the Reference placement', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'move',
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.pointerMove(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 30,
			clientY: 10
		});
		await tick();

		expect(overlay.style.left).toBe('28px');
		expect(overlay.style.top).toBe('5px');
		expect(onReferencePlacementCommit).not.toHaveBeenCalled();
	});

	it('commits a corner-handle drag as a uniform Reference scale around the opposite corner', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay: squareReferenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onReferencePlacementCommit
			}
		});

		const southeastHandle = screen.getAllByTestId('reference-placement-handle')[2];
		await fireEvent.pointerDown(southeastHandle, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 45,
			clientY: 30
		});
		await fireEvent.pointerMove(southeastHandle, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 65,
			clientY: 50
		});
		await fireEvent.pointerUp(southeastHandle, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 65,
			clientY: 50
		});

		expect(onReferencePlacementCommit).toHaveBeenCalledTimes(1);
		expect(onReferencePlacementCommit).toHaveBeenCalledWith({ x: 1, y: 1, scale: 2.5 });
	});

	it('clamps corner-handle scaling to an 8x8 document-pixel footprint', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay: largeSquareReferenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onReferencePlacementCommit
			}
		});

		const southeastHandle = screen.getAllByTestId('reference-placement-handle')[2];
		await fireEvent.pointerDown(southeastHandle, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 45,
			clientY: 30
		});
		await fireEvent.pointerMove(southeastHandle, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: -55,
			clientY: -70
		});
		await fireEvent.pointerUp(southeastHandle, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: -55,
			clientY: -70
		});

		expect(onReferencePlacementCommit).toHaveBeenCalledWith({ x: 1, y: 1, scale: 2 });
	});

	it('cancels an in-flight Reference placement drag on Escape without committing', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'move',
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.pointerMove(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 30,
			clientY: 10
		});
		await tick();

		expect(overlay.style.left).toBe('28px');
		expect(overlay.style.top).toBe('5px');

		await fireEvent.keyDown(window, { key: 'Escape' });
		await tick();

		expect(overlay.style.left).toBe('8px');
		expect(overlay.style.top).toBe('15px');
		expect(onReferencePlacementCommit).not.toHaveBeenCalled();
	});

	it('cancels an in-flight Reference placement drag on pointer cancel without committing', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'move',
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.pointerMove(overlay, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 30,
			clientY: 10
		});
		await tick();

		expect(overlay.style.left).toBe('28px');
		expect(overlay.style.top).toBe('5px');

		await fireEvent.pointerCancel(overlay, { pointerId: 1, pointerType: 'mouse' });
		await tick();

		expect(overlay.style.left).toBe('8px');
		expect(overlay.style.top).toBe('15px');
		expect(onReferencePlacementCommit).not.toHaveBeenCalled();
	});

	it('commits a one-touch body drag as a translated Reference placement', async () => {
		const onReferencePlacementCommit = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				activeTool: 'move',
				onReferencePlacementCommit
			}
		});

		const overlay = screen.getByTestId('reference-placement-overlay');
		await fireEvent.pointerDown(overlay, {
			pointerId: 1,
			pointerType: 'touch',
			button: 0,
			clientX: 10,
			clientY: 20
		});
		await fireEvent.pointerMove(overlay, {
			pointerId: 1,
			pointerType: 'touch',
			buttons: 1,
			clientX: 30,
			clientY: 10
		});
		await fireEvent.pointerUp(overlay, {
			pointerId: 1,
			pointerType: 'touch',
			button: 0,
			clientX: 30,
			clientY: 10
		});

		expect(onReferencePlacementCommit).toHaveBeenCalledTimes(1);
		expect(onReferencePlacementCommit).toHaveBeenCalledWith({ x: 2.5, y: 0, scale: 2 });
	});

	it('keeps middle-drag panning available from the read-only overlay', async () => {
		const onDrawStart = vi.fn();
		const onViewportChange = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onDrawStart,
				onViewportChange
			}
		});

		const handle = screen.getAllByTestId('reference-placement-handle')[0];
		await fireEvent.pointerDown(handle, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 1,
			clientX: 10,
			clientY: 10
		});
		await fireEvent.pointerMove(handle, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 4,
			clientX: 20,
			clientY: 25
		});
		await tick();

		expect(onDrawStart).not.toHaveBeenCalled();
		expect(onViewportChange).toHaveBeenCalled();
		expect(screen.getByTestId('reference-placement-overlay').style.cursor).toBe('grabbing');
	});

	it('keeps Space-drag panning available from the read-only overlay', async () => {
		const onDrawStart = vi.fn();
		const onViewportChange = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				isSpaceHeld: true,
				onDrawStart,
				onViewportChange
			}
		});

		const handle = screen.getAllByTestId('reference-placement-handle')[0];
		await fireEvent.pointerDown(handle, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 10
		});
		await fireEvent.pointerMove(handle, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 20,
			clientY: 25
		});

		expect(onDrawStart).not.toHaveBeenCalled();
		expect(onViewportChange).toHaveBeenCalled();
	});

	it('keeps touch pinch zoom available from the read-only overlay', async () => {
		const onDrawStart = vi.fn();
		const onViewportChange = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onDrawStart,
				onViewportChange
			}
		});

		const handle = screen.getAllByTestId('reference-placement-handle')[0];
		await fireEvent.pointerDown(handle, {
			pointerId: 1,
			pointerType: 'touch',
			button: 0,
			clientX: 10,
			clientY: 10
		});
		await fireEvent.pointerDown(handle, {
			pointerId: 2,
			pointerType: 'touch',
			button: 0,
			clientX: 40,
			clientY: 10
		});
		await fireEvent.pointerMove(handle, {
			pointerId: 2,
			pointerType: 'touch',
			clientX: 80,
			clientY: 10
		});

		expect(onDrawStart).not.toHaveBeenCalled();
		expect(onViewportChange).toHaveBeenCalled();
	});

	it('clears pending overlay touches when the Reference overlay unmounts', async () => {
		const onDrawStart = vi.fn();
		const onDraw = vi.fn();
		const { rerender } = render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onDrawStart,
				onDraw
			}
		});

		await fireEvent.pointerDown(screen.getAllByTestId('reference-placement-handle')[0], {
			pointerId: 1,
			pointerType: 'touch',
			button: 0,
			clientX: 10,
			clientY: 10
		});

		await rerender({
			pixelCanvas,
			referenceLayerUnderlay,
			viewport,
			viewportSize: { width: 100, height: 100 },
			isReferenceLayerActive: false,
			onDrawStart,
			onDraw
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 2,
			pointerType: 'touch',
			button: 0,
			clientX: 80,
			clientY: 10
		});
		await fireEvent.pointerMove(canvas, {
			pointerId: 2,
			pointerType: 'touch',
			buttons: 1,
			clientX: 82,
			clientY: 10
		});

		expect(onDrawStart).toHaveBeenCalledTimes(1);
		expect(onDraw).toHaveBeenCalledTimes(1);
	});

	it('ignores unrelated window pointer cancellations during an active canvas draw', async () => {
		const onDrawStart = vi.fn();
		const onDraw = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				viewport,
				viewportSize: { width: 100, height: 100 },
				onDrawStart,
				onDraw
			}
		});

		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		await fireEvent.pointerDown(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			button: 0,
			clientX: 10,
			clientY: 10
		});
		onDraw.mockClear();

		await fireEvent.pointerCancel(window, {
			pointerId: 99,
			pointerType: 'touch'
		});
		await fireEvent.pointerMove(canvas, {
			pointerId: 1,
			pointerType: 'mouse',
			buttons: 1,
			clientX: 20,
			clientY: 10
		});

		expect(onDrawStart).toHaveBeenCalledTimes(1);
		expect(onDraw).toHaveBeenCalledTimes(1);
	});

	it('keeps trackpad panning available from the read-only overlay', () => {
		const onViewportChange = vi.fn();
		render(PixelCanvasView, {
			props: {
				pixelCanvas,
				referenceLayerUnderlay,
				viewport,
				viewportSize: { width: 100, height: 100 },
				isReferenceLayerActive: true,
				onViewportChange
			}
		});

		const event = new WheelEvent('wheel', {
			bubbles: true,
			cancelable: true,
			deltaX: 8,
			deltaY: 2,
			deltaMode: 0,
			clientX: 24,
			clientY: 32
		});
		screen.getByTestId('reference-placement-overlay').dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		expect(onViewportChange).toHaveBeenCalledTimes(1);
	});
});

describe('freehand pointer samples', () => {
	function setup(activeTool: ToolType = 'pencil') {
		const points: number[][] = [];
		const onDrawEnd = vi.fn();
		const onDrawCancel = vi.fn();
		const view = render(PixelCanvasView, {
			props: {
				pixelCanvas,
				viewport,
				activeTool,
				onDrawEnd,
				onDrawCancel,
				onDraw: ({ x, y }) => points.push([x, y])
			}
		});
		const canvas = screen.getByRole('application', { name: 'Pixel art canvas' });
		function pointer(type: string, x: number, y: number, init: PointerEventInit = {}) {
			return new PointerEvent(type, {
				bubbles: true,
				pointerId: 7,
				pointerType: 'mouse',
				buttons: type === 'pointerup' ? 0 : 1,
				clientX: 8 + 10 * x,
				clientY: 9 + 10 * y,
				...init
			});
		}
		function move(group: number[][], init: PointerEventInit = {}) {
			const samples = group.map(([x, y]) => pointer('pointermove', x, y, init));
			const event = samples.at(-1)!;
			Object.defineProperty(event, 'getCoalescedEvents', { value: () => samples });
			canvas.dispatchEvent(event);
		}
		return { canvas, pointer, move, points, onDrawEnd, onDrawCancel, view };
	}

	it('ends a live stroke once on unmount without adding a release sample', () => {
		const { canvas, pointer, move, points, onDrawEnd, onDrawCancel, view } = setup();
		canvas.dispatchEvent(pointer('pointerdown', 0, 0));
		move([[1, 0], [2, 0]]);
		view.unmount();
		expect(onDrawEnd).toHaveBeenCalledOnce();
		window.dispatchEvent(pointer('pointerup', 3, 1));
		window.dispatchEvent(pointer('pointercancel', 3, 1));
		expect(onDrawEnd).toHaveBeenCalledOnce();
		expect(onDrawCancel).not.toHaveBeenCalled();
		expect(points).toEqual([[0, 0], [1, 0], [2, 0]]);
	});

	it.each(['pencil', 'eraser'] as const)('preserves turns and returns in a %s move', (tool) => {
		const { canvas, pointer, move, points } = setup(tool);
		canvas.dispatchEvent(pointer('pointerdown', 0, 0));
		move([
			[1, 0],
			[1, 1],
			[1, 1],
			[2, 1],
			[1, 1]
		]);
		expect(points).toEqual([
			[0, 0],
			[1, 0],
			[1, 1],
			[2, 1],
			[1, 1]
		]);
	});

	it.each(['pencil', 'eraser'] as const)(
		'does not extend a stationary %s release after the viewport pans',
		async (tool) => {
			const { canvas, pointer, move, points, view, onDrawEnd } = setup(tool);
			canvas.dispatchEvent(pointer('pointerdown', 0, 0));
			move([[1, 0], [1, 1]]);
			await view.rerender({ viewport: { ...viewport, panX: viewport.panX - 10 } });
			window.dispatchEvent(pointer('pointerup', 1, 1));
			expect(points).toEqual([[0, 0], [1, 0], [1, 1]]);
			expect(onDrawEnd).toHaveBeenCalledOnce();
		}
	);

	it.each([
		{ button: 0, held: 1, other: 2 },
		{ button: 2, held: 2, other: 1 }
	])('ends without extending on exit after releasing button $button', ({ button, held, other }) => {
		const { canvas, pointer, points, onDrawEnd } = setup('eraser');
		canvas.dispatchEvent(pointer('pointerdown', 0, 0, { button, buttons: held }));
		canvas.dispatchEvent(pointer('pointermove', 1, 0, { buttons: 3 }));
		canvas.dispatchEvent(pointer('pointermove', 1, 0, { button, buttons: other }));
		canvas.dispatchEvent(pointer('pointermove', 2, 0, { buttons: other }));
		expect(points).toEqual([[0, 0], [1, 0]]);
		canvas.dispatchEvent(pointer('pointerleave', 4, 0, { buttons: other }));
		expect(onDrawEnd).toHaveBeenCalledOnce();
		window.dispatchEvent(pointer('pointerup', 4, 0, { button: button === 0 ? 2 : 0 }));
		expect(points).toEqual([[0, 0], [1, 0]]);
		expect(onDrawEnd).toHaveBeenCalledOnce();
	});

	it('extends to the exit while the drawing button remains held', () => {
		const { canvas, pointer, points, onDrawEnd } = setup();
		canvas.dispatchEvent(pointer('pointerdown', 0, 0));
		canvas.dispatchEvent(pointer('pointerleave', 4, 0, { buttons: 3 }));
		expect(points).toEqual([[0, 0], [4, 0]]);
		expect(onDrawEnd).toHaveBeenCalledOnce();
	});

	it('protects the originating pen and includes a distinct release point before ending', () => {
		const { canvas, pointer, move, points, onDrawEnd, onDrawCancel } = setup();
		const pen = { pointerType: 'pen' };
		canvas.dispatchEvent(pointer('pointerdown', 0, 0, pen));
		const other = { pointerId: 9, pointerType: 'touch' };
		canvas.dispatchEvent(pointer('pointerdown', 2, 2, other));
		canvas.dispatchEvent(pointer('pointerdown', 3, 1, { ...other, pointerId: 10 }));
		move(
			[
				[2, 1],
				[2, 2]
			],
			other
		);
		window.dispatchEvent(pointer('pointerup', 2, 3, other));
		canvas.dispatchEvent(pointer('pointercancel', 2, 2, other));
		canvas.dispatchEvent(pointer('pointerleave', 2, 2, other));
		expect(onDrawEnd).not.toHaveBeenCalled();
		expect(onDrawCancel).not.toHaveBeenCalled();
		move(
			[
				[1, 0],
				[2, 0]
			],
			pen
		);
		window.dispatchEvent(pointer('pointerup', 2, 1, pen));
		expect(points).toEqual([
			[0, 0],
			[1, 0],
			[2, 0],
			[2, 1]
		]);
		expect(onDrawEnd).toHaveBeenCalledOnce();
	});

	it.each(['empty', 'missing'])(
		'uses one parent for %s samples and deduplicates release',
		(kind) => {
			const { canvas, pointer, points } = setup();
			canvas.dispatchEvent(pointer('pointerdown', 0, 0));
			const event = pointer('pointermove', 2, 0);
			Object.defineProperty(event, 'getCoalescedEvents', {
				value: kind === 'empty' ? () => [] : undefined
			});
			canvas.dispatchEvent(event);
			window.dispatchEvent(pointer('pointerup', 2, 0));
			expect(points).toEqual([
				[0, 0],
				[2, 0]
			]);
		}
	);

	it('keeps the original tool and secondary button through a tool change', async () => {
		const { canvas, pointer, move, points, view } = setup();
		canvas.dispatchEvent(pointer('pointerdown', 0, 0, { button: 2, buttons: 2 }));
		await view.rerender({ activeTool: 'line' });
		move(
			[
				[1, 0],
				[2, 0]
			],
			{ buttons: 2 }
		);
		move(
			[
				[2, 1],
				[2, 2]
			],
			{ buttons: 1 }
		);
		window.dispatchEvent(pointer('pointerup', 3, 0, { button: 2 }));
		expect(points).toEqual([
			[0, 0],
			[1, 0],
			[2, 0],
			[3, 0]
		]);
	});

	it.each(['line', 'selection', 'eyedropper'] as const)(
		'keeps %s on the original single-move path',
		async (tool) => {
			const { canvas, pointer, move, points, view } = setup(tool);
			canvas.dispatchEvent(pointer('pointerdown', 0, 0));
			await view.rerender({ activeTool: 'pencil' });
			move([
				[1, 0],
				[2, 0]
			]);
			window.dispatchEvent(pointer('pointerup', 3, 0));
			expect(points).toEqual([
				[0, 0],
				[2, 0]
			]);
		}
	);

	it('does not extend an interrupted touch stroke on release', () => {
		const { canvas, pointer, move, points, onDrawCancel, onDrawEnd } = setup();
		const touch = { pointerType: 'touch' };
		canvas.dispatchEvent(pointer('pointerdown', 0, 0, touch));
		expect(points).toEqual([]);
		move(
			[
				[1, 0],
				[2, 0]
			],
			touch
		);
		canvas.dispatchEvent(pointer('pointercancel', 2, 1, touch));
		window.dispatchEvent(pointer('pointerup', 3, 0, touch));
		expect(points).toEqual([
			[0, 0],
			[1, 0],
			[2, 0]
		]);
		expect(onDrawCancel).toHaveBeenCalledOnce();
		expect(onDrawEnd).not.toHaveBeenCalled();
	});

	it('ignores a hover, middle-button pan and out-of-art release', () => {
		const { canvas, pointer, move, points } = setup();
		move(
			[
				[1, 0],
				[1, 1]
			],
			{ buttons: 0 }
		);
		canvas.dispatchEvent(pointer('pointerdown', 0, 0, { button: 1, buttons: 4 }));
		move(
			[
				[1, 1],
				[2, 1]
			],
			{ buttons: 4 }
		);
		window.dispatchEvent(pointer('pointerup', 2, 1, { button: 1 }));
		canvas.dispatchEvent(pointer('pointerdown', 0, 0));
		window.dispatchEvent(pointer('pointerup', 4, 0));
		expect(points).toEqual([[0, 0]]);
	});
});
