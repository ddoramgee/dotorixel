// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import CenterGuidesPopover from './CenterGuidesPopover.svelte';
import DisplaySettingsSheet from './DisplaySettingsSheet.svelte';

const children = createRawSnippet(() => ({ render: () => '<button>Control</button>' }));

const HELD_BACK = [
	{ code: 'Delete' },
	{ code: 'Backspace' },
	{ code: 'KeyZ', ctrlKey: true },
	{ code: 'KeyZ', metaKey: true },
	{ code: 'ArrowLeft' },
	{ code: 'Space' },
	{ code: 'AltLeft' },
	{ code: 'KeyE' }
];

describe('guide settings keyboard isolation', () => {
	const onWindowKeyDown = vi.fn();
	const onWindowKeyUp = vi.fn();

	beforeEach(() => {
		vi.clearAllMocks();
		window.addEventListener('keydown', onWindowKeyDown);
		window.addEventListener('keyup', onWindowKeyUp);
	});

	afterEach(() => {
		cleanup();
		window.removeEventListener('keydown', onWindowKeyDown);
		window.removeEventListener('keyup', onWindowKeyUp);
	});

	/** Fires each key and returns the codes that reached window listeners. */
	async function codesReachingWindow(target: Element, keys: KeyboardEventInit[]) {
		onWindowKeyDown.mockClear();
		for (const key of keys) {
			const isUncanceled = await fireEvent.keyDown(target, key);
			expect(isUncanceled, `${key.code} keeps its native behavior`).toBe(true);
		}
		return onWindowKeyDown.mock.calls.map(([event]) => event.code);
	}

	it.each(['dialog', 'button'] as const)(
		'the popover holds back shortcuts from its %s but passes on the toggles',
		async (role) => {
			render(CenterGuidesPopover, { props: { onClose: vi.fn(), children } });
			const target = screen.getByRole(role);

			expect(await codesReachingWindow(target, HELD_BACK)).toEqual([]);
			expect(
				await codesReachingWindow(target, [{ code: 'KeyG' }, { code: 'KeyG', shiftKey: true }])
			).toEqual(['KeyG', 'KeyG']);
			expect(await codesReachingWindow(document.body, HELD_BACK)).toHaveLength(HELD_BACK.length);
		}
	);

	it('the open sheet holds back shortcuts wherever focus is, and stops once closed', async () => {
		const { rerender } = render(DisplaySettingsSheet, {
			props: { open: true, onClose: vi.fn(), children }
		});

		for (const target of [document.body, screen.getByRole('button')]) {
			expect(await codesReachingWindow(target, HELD_BACK)).toEqual([]);
			expect(await codesReachingWindow(target, [{ code: 'KeyG' }])).toEqual(['KeyG']);
		}

		await rerender({ open: false });
		expect(await codesReachingWindow(document.body, HELD_BACK)).toHaveLength(HELD_BACK.length);
	});

	it('passes on keyup so modifiers held before opening are released', async () => {
		render(DisplaySettingsSheet, { props: { open: true, onClose: vi.fn(), children } });

		await fireEvent.keyUp(document.body, { code: 'AltLeft' });

		expect(onWindowKeyUp).toHaveBeenCalledOnce();
	});
});
