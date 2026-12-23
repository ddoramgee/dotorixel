// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressAndHold } from './press-and-hold';

const HOLD_MS = 400;

function setUpButton() {
	const button = document.createElement('button');
	document.body.appendChild(button);
	button.getBoundingClientRect = () => new DOMRect(100, 0, 44, 44);
	const onClick = vi.fn();
	const onHold = vi.fn();
	button.addEventListener('click', onClick);
	const action = pressAndHold(button, onHold) as { destroy(): void };

	const pointer = (type: string, init: PointerEventInit = {}) =>
		button.dispatchEvent(
			new PointerEvent(type, { pointerId: 1, isPrimary: true, button: 0, clientX: 120, clientY: 20, ...init })
		);
	const click = (detail = 1) =>
		button.dispatchEvent(new MouseEvent('click', { detail, bubbles: true, cancelable: true }));
	const cancelable = (type: string) => {
		const event = new Event(type, { cancelable: true });
		button.dispatchEvent(event);
		return event;
	};
	return { button, onClick, onHold, pointer, click, cancelable, action };
}

describe('pressAndHold', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		document.body.replaceChildren();
	});

	it('leaves a short press as one ordinary click', () => {
		const { onClick, onHold, pointer, click, cancelable } = setUpButton();

		pointer('pointerdown');
		pointer('pointerup');
		expect(cancelable('touchend').defaultPrevented).toBe(false);
		click();
		vi.advanceTimersByTime(HOLD_MS * 2);

		expect(onClick).toHaveBeenCalledOnce();
		expect(onHold).not.toHaveBeenCalled();
	});

	it('calls back once per hold and swallows the release, then lets the next press click', () => {
		const { onClick, onHold, pointer, click, cancelable } = setUpButton();

		pointer('pointerdown');
		vi.advanceTimersByTime(HOLD_MS * 5);
		expect(cancelable('contextmenu').defaultPrevented).toBe(true);
		pointer('pointerup');
		expect(cancelable('touchend').defaultPrevented).toBe(true);
		click();
		expect(onHold).toHaveBeenCalledOnce();
		expect(onClick).not.toHaveBeenCalled();

		pointer('pointerdown');
		pointer('pointerup');
		click();
		expect(onClick).toHaveBeenCalledOnce();
		expect(onHold).toHaveBeenCalledOnce();
	});

	it.each([
		['a captured pointer moves off the button', 'pointermove', { clientX: 200 }],
		['the pointer leaves the button', 'pointerleave', {}],
		['the browser cancels the pointer', 'pointercancel', {}]
	] as const)('abandons the press when %s', (_, type, init) => {
		const { onClick, onHold, pointer, click } = setUpButton();

		pointer('pointerdown');
		pointer(type, init);
		pointer('pointermove');
		vi.advanceTimersByTime(HOLD_MS * 2);
		pointer('pointerup');
		click();
		expect(onHold).not.toHaveBeenCalled();
		expect(onClick).not.toHaveBeenCalled();

		pointer('pointerdown');
		pointer('pointerup');
		click();
		expect(onClick).toHaveBeenCalledOnce();
	});

	it('never swallows a keyboard click, even right after a hold', () => {
		const { onClick, pointer, click } = setUpButton();

		pointer('pointerdown');
		vi.advanceTimersByTime(HOLD_MS);
		pointer('pointerup');
		click(0);

		expect(onClick).toHaveBeenCalledOnce();
	});

	it('ignores secondary mouse buttons and additional touches', () => {
		const { onHold, pointer } = setUpButton();

		pointer('pointerdown', { button: 2 });
		pointer('pointerdown', { pointerId: 2, isPrimary: false });
		vi.advanceTimersByTime(HOLD_MS * 2);

		expect(onHold).not.toHaveBeenCalled();
	});

	it('drops a pending hold when the button is removed', () => {
		const { onHold, pointer, action } = setUpButton();

		pointer('pointerdown');
		action.destroy();
		vi.advanceTimersByTime(HOLD_MS * 2);

		expect(onHold).not.toHaveBeenCalled();
	});
});
