import { describe, it, expect } from 'vitest';
import type { ViewportSize } from '../viewport';
import { TabViewportLayout } from './tab-viewport-layout';

function makeRecordingTab() {
	const calls: string[] = [];
	return {
		calls,
		setViewportSize(size: ViewportSize) {
			calls.push(`size ${size.width}x${size.height}`);
		},
		fitToLayout(maxZoom?: number) {
			calls.push(`fit ${maxZoom}`);
		}
	};
}

describe('TabViewportLayout', () => {
	it('records the size and fits a tab, capped at 100%, the first time it is shown', () => {
		const layout = new TabViewportLayout();
		const tab = makeRecordingTab();

		layout.show(tab, { width: 800, height: 600 });

		expect(tab.calls).toEqual(['size 800x600', 'fit 1']);
	});

	it('only records the size when the same tab is shown again', () => {
		const layout = new TabViewportLayout();
		const tab = makeRecordingTab();
		layout.show(tab, { width: 800, height: 600 });
		tab.calls.length = 0;

		layout.show(tab, { width: 640, height: 480 });

		expect(tab.calls).toEqual(['size 640x480']);
	});

	it('keeps the persisted viewport of a tab marked with skipFirstFit', () => {
		const layout = new TabViewportLayout();
		const restoredTab = makeRecordingTab();
		layout.skipFirstFit(restoredTab);

		layout.show(restoredTab, { width: 800, height: 600 });

		expect(restoredTab.calls).toEqual(['size 800x600']);
	});

	it('fits each newly shown tab independently', () => {
		const layout = new TabViewportLayout();
		const first = makeRecordingTab();
		const second = makeRecordingTab();
		layout.show(first, { width: 800, height: 600 });

		layout.show(second, { width: 800, height: 600 });

		expect(second.calls).toEqual(['size 800x600', 'fit 1']);
	});
});
