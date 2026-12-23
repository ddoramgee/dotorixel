// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import TopBar from './TopBar.svelte';

function renderTopBar(props: Record<string, unknown> = {}) {
	const merged = {
		zoomPercent: 100,
		showGrid: false,
		showCenterGuides: false,
		pixelPerfect: true,
		pixelPerfectDisabled: false,
		isExportOpen: false,
		canvasWidth: 16,
		canvasHeight: 16,
		onZoomIn: vi.fn(),
		onZoomOut: vi.fn(),
		onZoomReset: vi.fn(),
		onFit: vi.fn(),
		onGridToggle: vi.fn(),
		onCenterGuidesToggle: vi.fn(),
		onPixelPerfectToggle: vi.fn(),
		onExportToggle: vi.fn(),
		onExportConfirm: vi.fn(),
		onBrowseSavedWork: vi.fn(),
		onOpenReferences: vi.fn(),
		onGuideSettingsToggle: vi.fn(),
		guideSettings: createRawSnippet(() => ({ render: () => '<p>settings</p>' })),
		...props
	};
	return { ...render(TopBar, { props: merged }), ...merged };
}

afterEach(() => {
	overwriteGetLocale(() => 'en');
	cleanup();
});

describe('TopBar center guides split button', () => {
	it('toggles from the icon and opens settings from the arrow, never both', async () => {
		const props = renderTopBar();

		await fireEvent.click(screen.getByRole('button', { name: 'Toggle Center Guides' }));
		expect(props.onCenterGuidesToggle).toHaveBeenCalledOnce();
		expect(props.onGuideSettingsToggle).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByRole('button', { name: 'Guide settings' }));
		expect(props.onGuideSettingsToggle).toHaveBeenCalledOnce();
		expect(props.onCenterGuidesToggle).toHaveBeenCalledOnce();
	});

	it('presses the icon for visible guides, independent of the open popover', () => {
		renderTopBar({ showCenterGuides: false, isGuideSettingsOpen: true });

		const toggle = screen.getByRole('button', { name: 'Toggle Center Guides' });
		const arrow = screen.getByRole('button', { name: 'Guide settings' });
		expect(toggle.getAttribute('aria-pressed')).toBe('false');
		expect(arrow.getAttribute('aria-expanded')).toBe('true');
		expect(screen.getByRole('dialog', { name: 'Center guides' })).toBeTruthy();
	});

	it.each([
		['en', 'Toggle Center Guides', 'Guide settings'],
		['ko', '중앙 가이드선 전환', '가이드선 설정'],
		['ja', '中央ガイド切替', 'ガイド設定']
	] as const)('names both halves in %s', (locale, toggle, settings) => {
		overwriteGetLocale(() => locale);
		renderTopBar();

		expect(screen.getByRole('button', { name: toggle })).toBeTruthy();
		expect(screen.getByRole('button', { name: settings })).toBeTruthy();
	});
});
