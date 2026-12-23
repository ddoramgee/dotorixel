import type { ViewportSize } from '../viewport';
import type { TabState } from './tab-state.svelte';

const FIRST_SHOW_MAX_ZOOM = 1.0;

type LaidOutTab = Pick<TabState, 'setViewportSize' | 'fitToLayout'>;

/**
 * Applies the editor's measured canvas area to tabs as they are shown. Every
 * show records the viewport size; the first show of a tab also fits it to
 * that area. Both are layout adjustments, so they never mark the document
 * edited. Tabs restored from a session keep their persisted viewport — call
 * `skipFirstFit` for them before they are shown.
 */
export class TabViewportLayout {
	readonly #fittedTabs = new WeakSet<LaidOutTab>();

	show(tab: LaidOutTab, size: ViewportSize): void {
		tab.setViewportSize(size);
		if (this.#fittedTabs.has(tab)) return;
		this.#fittedTabs.add(tab);
		tab.fitToLayout(FIRST_SHOW_MAX_ZOOM);
	}

	skipFirstFit(tab: LaidOutTab): void {
		this.#fittedTabs.add(tab);
	}
}
