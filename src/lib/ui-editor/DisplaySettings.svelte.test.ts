// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import DisplaySettings from './DisplaySettings.svelte';
import { overwriteGetLocale } from '$lib/paraglide/runtime';

function renderDisplaySettings(props: Record<string, unknown> = {}) {
	const merged = {
		showGrid: true,
		showCenterGuides: false,
		centerGuideAxes: 'vertical' as const,
		centerGuideAppearance: { lineStyle: 'solid' as const, color: '#008FA6' },
		onGridToggle: vi.fn(),
		onCenterGuidesToggle: vi.fn(),
		onCenterGuideAxesChange: vi.fn(),
		onCenterGuideLineStyleChange: vi.fn(),
		onCenterGuideColorChange: vi.fn(),
		onCenterGuideAppearanceReset: vi.fn(),
		...props
	};
	return { ...render(DisplaySettings, { props: merged }), ...merged };
}

const hexField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Line color hex code' });

afterEach(() => {
	overwriteGetLocale(() => 'en');
	cleanup();
	vi.restoreAllMocks();
});

describe('DisplaySettings', () => {
	it('leaves the grid to the toolbar when docked', () => {
		renderDisplaySettings();

		expect(screen.getAllByRole('switch')).toHaveLength(1);
		expect(screen.getByRole('switch', { name: 'Show guides' })).toBeTruthy();
	});

	it('shows grid and guide visibility separately, and the chosen axis while guides are off', () => {
		renderDisplaySettings({ variant: 'touch' });

		expect(screen.getByRole('switch', { name: 'Show Grid' }).getAttribute('aria-checked')).toBe('true');
		expect(screen.getByRole('switch', { name: 'Center guides' }).getAttribute('aria-checked')).toBe('false');
		expect(screen.getByRole('button', { name: 'Vertical' }).getAttribute('aria-pressed')).toBe('true');
		expect(screen.getByRole('button', { name: 'Both axes' }).getAttribute('aria-pressed')).toBe('false');
	});

	it('reports each choice through its own handler', async () => {
		const props = renderDisplaySettings();

		await fireEvent.click(screen.getByRole('switch', { name: 'Show guides' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Horizontal' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Dashed' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Restore defaults' }));

		expect(props.onCenterGuidesToggle).toHaveBeenCalledOnce();
		expect(props.onCenterGuideAxesChange).toHaveBeenCalledExactlyOnceWith('horizontal');
		expect(props.onCenterGuideLineStyleChange).toHaveBeenCalledExactlyOnceWith('dashed');
		expect(props.onCenterGuideAppearanceReset).toHaveBeenCalledOnce();
		expect(props.onGridToggle).not.toHaveBeenCalled();
	});

	it('applies a picker color while it is being chosen', async () => {
		const { onCenterGuideColorChange } = renderDisplaySettings();

		await fireEvent.input(screen.getByLabelText('Line color'), { target: { value: '#ff8800' } });

		expect(onCenterGuideColorChange).toHaveBeenCalledExactlyOnceWith('#FF8800');
	});

	it('flags an invalid hex code without changing the color, then returns to the last valid one', async () => {
		const { onCenterGuideColorChange } = renderDisplaySettings();

		await fireEvent.input(hexField(), { target: { value: '#12' } });
		expect(hexField().getAttribute('aria-invalid')).toBe('true');
		expect(screen.getByText(/six-digit color code/)).toBeTruthy();

		await fireEvent.blur(hexField());
		expect(hexField().value).toBe('#008FA6');
		expect(hexField().getAttribute('aria-invalid')).toBe('false');
		expect(onCenterGuideColorChange).not.toHaveBeenCalled();
	});

	it('applies a six-digit hex code typed without the leading #', async () => {
		const { onCenterGuideColorChange } = renderDisplaySettings();

		await fireEvent.input(hexField(), { target: { value: 'abc123' } });

		expect(onCenterGuideColorChange).toHaveBeenCalledExactlyOnceWith('#ABC123');
	});

	it('keeps keys that operate its controls from reaching editor shortcuts, but lets G through', async () => {
		const editorKeyDown = vi.fn();
		window.addEventListener('keydown', editorKeyDown);
		try {
			renderDisplaySettings();
			const axis = screen.getByRole('button', { name: 'Horizontal' });
			for (const key of [' ', 'Enter', 'Delete', 'ArrowLeft']) await fireEvent.keyDown(axis, { key });
			expect(editorKeyDown).not.toHaveBeenCalled();

			await fireEvent.keyDown(axis, { key: 'G', shiftKey: true });
			expect(editorKeyDown).toHaveBeenCalledOnce();
		} finally {
			window.removeEventListener('keydown', editorKeyDown);
		}
	});

	it.each([
		['en', 'Center guides', 'Show guides', 'Both axes', 'Dashed', 'Restore defaults'],
		['ko', '중앙 가이드선', '가이드선 표시', '두 축', '점선', '기본값 복원'],
		['ja', '中央ガイド', 'ガイドを表示', '両方の軸', '破線', '既定値に戻す']
	] as const)('renders localized labels for %s', (locale, touchGuides, dockedGuides, both, dashed, reset) => {
		overwriteGetLocale(() => locale);
		const { unmount } = renderDisplaySettings({ variant: 'touch' });
		expect(screen.getByRole('switch', { name: touchGuides })).toBeTruthy();
		unmount();

		renderDisplaySettings();
		expect(screen.getByRole('switch', { name: dockedGuides })).toBeTruthy();
		for (const name of [both, dashed, reset]) {
			expect(screen.getByRole('button', { name })).toBeTruthy();
		}
	});
});
