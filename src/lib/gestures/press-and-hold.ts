import type { Action } from 'svelte/action';
import { createLongPressDetector, type PointerSnapshot } from './long-press';

/**
 * Adds a press-and-hold gesture to a button that keeps its own click handler.
 * Calls the given callback once per hold; the release that ends the hold does
 * not click the button. Dragging off the button abandons the press: neither the
 * callback nor the click runs, even if the pointer returns before release.
 * Keyboard and assistive-technology clicks are never affected.
 */
export const pressAndHold: Action<HTMLElement, () => void> = (node, onHold) => {
	let currentOnHold = onHold;
	let pressedPointerId: number | null = null;
	let shouldSwallowClick = false;

	const detector = createLongPressDetector({
		onFire() {
			shouldSwallowClick = true;
			currentOnHold();
		},
		onMove() {},
		onEnd() {}
	});

	function toSnapshot(event: PointerEvent): PointerSnapshot {
		return { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
	}

	function abandonPress(event: PointerEvent): void {
		if (event.pointerId !== pressedPointerId) return;
		pressedPointerId = null;
		shouldSwallowClick = true;
		detector.pointerCancel(toSnapshot(event));
	}

	function handlePointerDown(event: PointerEvent): void {
		if (!event.isPrimary || event.button !== 0) return;
		pressedPointerId = event.pointerId;
		shouldSwallowClick = false;
		detector.pointerDown(toSnapshot(event));
	}

	// Touch pointers are captured by the pressed element, so they report no
	// pointerleave while down; compare coordinates instead.
	function handlePointerMove(event: PointerEvent): void {
		if (event.pointerId !== pressedPointerId) return;
		const { left, right, top, bottom } = node.getBoundingClientRect();
		const isInside =
			event.clientX >= left &&
			event.clientX <= right &&
			event.clientY >= top &&
			event.clientY <= bottom;
		if (isInside) detector.pointerMove(toSnapshot(event));
		else abandonPress(event);
	}

	function handlePointerUp(event: PointerEvent): void {
		if (event.pointerId !== pressedPointerId) return;
		pressedPointerId = null;
		detector.pointerUp(toSnapshot(event));
	}

	// Touch browsers synthesize mouse events at the release point. By then the
	// callback may have put an overlay there that closes on mousedown.
	function handleTouchEnd(event: TouchEvent): void {
		if (shouldSwallowClick && event.cancelable) event.preventDefault();
	}

	function handleClick(event: MouseEvent): void {
		const isPointerClick = event.detail > 0;
		if (!isPointerClick || !shouldSwallowClick) return;
		shouldSwallowClick = false;
		event.preventDefault();
		event.stopImmediatePropagation();
	}

	// Android opens a context menu on hold, which would cancel the press.
	function handleContextMenu(event: MouseEvent): void {
		if (pressedPointerId !== null) event.preventDefault();
	}

	node.addEventListener('pointerdown', handlePointerDown);
	node.addEventListener('pointermove', handlePointerMove);
	node.addEventListener('pointerup', handlePointerUp);
	node.addEventListener('pointercancel', abandonPress);
	node.addEventListener('pointerleave', abandonPress);
	node.addEventListener('touchend', handleTouchEnd);
	node.addEventListener('contextmenu', handleContextMenu);
	// Capture: must run before the button's own click handler, whether that
	// handler is attached directly or delegated to an ancestor.
	node.addEventListener('click', handleClick, { capture: true });

	return {
		update(newOnHold: () => void) {
			currentOnHold = newOnHold;
		},
		destroy() {
			detector.dispose();
			node.removeEventListener('pointerdown', handlePointerDown);
			node.removeEventListener('pointermove', handlePointerMove);
			node.removeEventListener('pointerup', handlePointerUp);
			node.removeEventListener('pointercancel', abandonPress);
			node.removeEventListener('pointerleave', abandonPress);
			node.removeEventListener('touchend', handleTouchEnd);
			node.removeEventListener('contextmenu', handleContextMenu);
			node.removeEventListener('click', handleClick, { capture: true });
		}
	};
};
